//! What a view is given, read from the document of its catalog: the types of `packages/a2ui/src/build/read.ts`, which
//! the page's table is written from. A shape that a view cannot draw is refused here, as it is there.

use std::sync::Arc;

use serde_json::{Map, Value};

use super::address::Media;
use crate::catalog::ENVELOPE_KEYS;
use crate::eval::{Field, Kind};
use crate::evaluator::{is_uri, Pattern, COMMON_TYPES};

/// A declared type, before a page says where media may come from.
#[derive(Debug, Clone)]
pub(super) enum Declared {
    Text {
        /// What a text has to match, or it is absent: the `pattern` of its schema.
        pattern: Option<Pattern>,
        /// It is held to the form of an address: `format: uri`.
        uri: bool,
        /// It is an address that a browser loads.
        media: bool,
    },
    Number,
    Integer,
    Boolean,
    Choice(Vec<Value>),
    List(Box<Declared>),
    Rows {
        key: Option<String>,
        fields: Vec<Named>,
    },
    Object(Vec<Named>),
    /// A child position: one component, or several.
    Child {
        several: bool,
    },
}

/// A named value with its type and what stands in when it is absent.
#[derive(Debug, Clone)]
pub(super) struct Named {
    pub(super) name: String,
    pub(super) kind: Declared,
    pub(super) default: Option<Value>,
}

/// Where the value of a setting comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Source {
    /// The setting of that name. With `true`, not when it holds an object: then the fields of the object are settings.
    Own(bool),
    /// The field of that name in the object that another setting holds.
    Inside(String),
    /// Whether the agent set it: it holds an action.
    Action,
}

/// One value that a view reads.
#[derive(Debug, Clone)]
pub(super) struct Setting {
    pub(super) named: Named,
    pub(super) source: Source,
}

/// The settings of one component, and whether it has check rules.
#[derive(Debug, Clone)]
pub(super) struct Shape {
    pub(super) settings: Vec<Setting>,
    pub(super) checks: bool,
}

impl Named {
    /// The field that the evaluator fits a value to.
    pub(super) fn field(&self, media: &Arc<Media>) -> Field {
        Field {
            name: self.name.clone(),
            kind: self.kind.kind(media),
            default: self.default.clone(),
        }
    }
}

impl Declared {
    fn kind(&self, media: &Arc<Media>) -> Kind {
        let fields = |fields: &[Named]| fields.iter().map(|field| field.field(media)).collect();
        match self {
            Self::Text {
                pattern: None,
                uri: false,
                media: false,
            } => Kind::Text,
            Self::Text {
                pattern,
                uri,
                media: is_media,
            } => {
                let (pattern, uri) = (pattern.clone(), *uri);
                let allowed = is_media.then(|| Arc::clone(media));
                Kind::TextThat(Box::new(move |text| {
                    pattern.as_ref().is_none_or(|pattern| pattern.matches(text))
                        && (!uri || is_uri(text))
                        && allowed.as_ref().is_none_or(|media| media.allows(text))
                }))
            }
            Self::Number => Kind::Number,
            Self::Integer => Kind::Integer,
            Self::Boolean => Kind::Boolean,
            Self::Choice(values) => Kind::Choice(values.clone()),
            Self::List(item) => Kind::List(Box::new(item.kind(media))),
            Self::Rows { key, fields: own } => Kind::Rows {
                key: key.clone(),
                fields: fields(own),
            },
            Self::Object(own) => Kind::Object(fields(own)),
            Self::Child { .. } => Kind::Child,
        }
    }
}

/// What a schema may be in a union.
enum Form<'d> {
    /// A path or a call.
    Binding,
    /// A value as it is written.
    Literal(&'d Value),
    /// The literal of one of the standard's own bindable types.
    Standard(Declared),
}

/// A value as a view gets it, and the fields of a second form that is an object.
struct Read {
    kind: Declared,
    beside: Vec<Named>,
    action: bool,
}

impl From<Declared> for Read {
    fn from(kind: Declared) -> Self {
        Self {
            kind,
            beside: Vec::new(),
            action: false,
        }
    }
}

type Refused<T> = Result<T, String>;

const TEXT: Declared = Declared::Text {
    pattern: None,
    uri: false,
    media: false,
};

struct Reader<'d> {
    definitions: Option<&'d Map<String, Value>>,
    /// For each list of objects, the field that tells its rows apart: `keys` of `server.json`.
    keys: Option<&'d Map<String, Value>>,
    /// The definitions that are being read, from the outermost in.
    reading: Vec<&'d str>,
}

/// Reads the settings of a component from its schema in the document. `own_keys` are the older bare keys that are
/// its own, and `notes` its entry in `server.json`.
pub(super) fn shape(
    document: &Value,
    schema: &Value,
    own_keys: &[&str],
    notes: &Value,
) -> Refused<Shape> {
    let mut reader = Reader {
        definitions: document.get("$defs").and_then(Value::as_object),
        keys: notes.get("keys").and_then(Value::as_object),
        reading: Vec::new(),
    };
    let parts: Vec<&Value> = std::iter::once(schema)
        .chain(
            schema
                .get("allOf")
                .and_then(Value::as_array)
                .into_iter()
                .flatten(),
        )
        .collect();
    let checks = parts.iter().any(|part| common(part) == Some("Checkable"));
    let mut settings = Vec::new();
    for part in parts {
        let properties = part.get("properties").and_then(Value::as_object);
        for (name, schema) in properties.into_iter().flatten() {
            let envelope = ENVELOPE_KEYS
                .iter()
                .any(|(bare, _)| bare == name && !own_keys.contains(&name.as_str()));
            if name == "id" || name == "component" || name.starts_with('@') || envelope {
                continue;
            }
            if settings
                .iter()
                .any(|known: &Setting| known.named.name == *name)
            {
                return Err(format!("{name:?} is declared twice"));
            }
            let read = reader.value(schema, name, false)?;
            let holds = !read.beside.is_empty();
            let source = if read.action {
                Source::Action
            } else {
                Source::Own(holds)
            };
            settings.push(Setting {
                named: Named {
                    name: name.clone(),
                    kind: read.kind,
                    default: default_of(schema),
                },
                source,
            });
            for field in read.beside {
                if settings.iter().any(|known| known.named.name == field.name) {
                    return Err(format!("{:?} is declared twice", field.name));
                }
                settings.push(Setting {
                    named: field,
                    source: Source::Inside(name.clone()),
                });
            }
        }
    }
    Ok(Shape { settings, checks })
}

/// The name of one of the standard's common types, if the schema refers to one.
fn common(schema: &Value) -> Option<&str> {
    let reference = schema.get("$ref")?.as_str()?;
    COMMON_TYPES
        .iter()
        .find_map(|file| reference.strip_prefix(file))
}

/// What a view gets for a setting that the agent left out: a text, a number or a boolean.
fn default_of(schema: &Value) -> Option<Value> {
    let default = schema.get("default")?;
    matches!(
        default,
        Value::String(_) | Value::Number(_) | Value::Bool(_)
    )
    .then(|| default.clone())
}

fn is_media(schema: &Value) -> bool {
    schema.get("x-a2ui-url-context").is_some()
}

impl<'d> Reader<'d> {
    /// `media`: something around the schema says that it is an address a browser loads.
    fn value(&mut self, schema: &'d Value, path: &str, media: bool) -> Refused<Read> {
        let media = media || is_media(schema);
        if let Some(name) = common(schema) {
            return match name {
                "Child" | "ComponentId" => Ok(Declared::Child { several: false }.into()),
                "ChildList" => Ok(Declared::Child { several: true }.into()),
                "Action" => Ok(Read {
                    kind: Declared::Boolean,
                    beside: Vec::new(),
                    action: true,
                }),
                _ => match standard(name, media) {
                    Some(kind) => Ok(kind.into()),
                    None => Err(any_shape(path)),
                },
            };
        }
        if let Some(reference) = schema.get("$ref").and_then(Value::as_str) {
            let name = reference.strip_prefix("#/$defs/");
            let found = name.and_then(|name| Some((name, self.definitions?.get(name)?)));
            let Some((name, definition)) = found else {
                return Err(format!(
                    "{path:?} refers to {reference:?}, which is not here"
                ));
            };
            if self.reading.contains(&name) {
                return Err(format!(
                    "{path:?} is of the shared type {name:?} and inside it, so it has no end"
                ));
            }
            self.reading.push(name);
            let read = self.value(definition, path, media);
            self.reading.pop();
            return read;
        }
        if let Some(parts) = schema.get("allOf").and_then(Value::as_array) {
            // What only narrows a value says nothing about its shape: a format that follows an `if`.
            let narrows = |part: &&Value| {
                let keys = part.as_object().map(|part| part.keys());
                keys.is_some_and(|mut keys| {
                    keys.all(|key| ["if", "then", "else", "description"].contains(&key.as_str()))
                })
            };
            let mut shaped = parts.iter().filter(|part| !narrows(part));
            return match (shaped.next(), shaped.next()) {
                (Some(only), None) => self.value(only, path, media),
                _ => Err(any_shape(path)),
            };
        }
        for union in ["oneOf", "anyOf"] {
            if let Some(members) = schema.get(union).and_then(Value::as_array) {
                return self.union(members, path, media);
            }
        }
        if let Some(values) = values_of(schema) {
            return match values {
                Some(values) => Ok(Declared::Choice(values).into()),
                None => Err(any_shape(path)),
            };
        }
        match schema.get("type").and_then(Value::as_str) {
            Some("string") => {
                let pattern =
                    match schema.get("pattern").and_then(Value::as_str) {
                        Some(source) => Some(Pattern::new(source).ok_or_else(|| {
                            format!("{path:?} has a pattern that is not read here")
                        })?),
                        None => None,
                    };
                let uri = schema.get("format").and_then(Value::as_str) == Some("uri");
                Ok(Declared::Text {
                    pattern,
                    uri,
                    media,
                }
                .into())
            }
            Some("number") => Ok(Declared::Number.into()),
            Some("integer") => Ok(Declared::Integer.into()),
            Some("boolean") => Ok(Declared::Boolean.into()),
            Some("array") => {
                let items = schema.get("items").ok_or_else(|| any_shape(path))?;
                Ok(self.list(items, path, media)?.into())
            }
            Some("object") if schema.get("properties").is_some() => {
                Ok(Declared::Object(self.fields(schema, path)?).into())
            }
            _ => Err(any_shape(path)),
        }
    }

    /// One literal form, or one and an object beside it, with or without a binding.
    fn union(&mut self, members: &'d [Value], path: &str, media: bool) -> Refused<Read> {
        let mut forms = Vec::new();
        self.forms(members, media, &mut forms)?;
        let is_object = |form: &Form<'d>| match form {
            Form::Literal(schema) => schema.get("type").and_then(Value::as_str) == Some("object"),
            _ => false,
        };
        let mut plain = Vec::new();
        let mut objects = Vec::new();
        for form in forms {
            match form {
                Form::Binding => {}
                form if is_object(&form) => objects.push(form),
                form => plain.push(form),
            }
        }
        if plain.len() > 1 || objects.len() > 1 || plain.len() + objects.len() == 0 {
            return Err(any_shape(path));
        }
        let read = |form: Form<'d>, reader: &mut Self| match form {
            Form::Literal(schema) => reader.value(schema, path, media),
            Form::Standard(kind) => Ok(kind.into()),
            Form::Binding => Err(any_shape(path)),
        };
        match (plain.pop(), objects.pop()) {
            (Some(first), Some(Form::Literal(group))) => Ok(Read {
                kind: read(first, self)?.kind,
                beside: self.fields(group, path)?,
                action: false,
            }),
            (Some(only), _) | (None, Some(only)) => read(only, self),
            (None, None) => Err(any_shape(path)),
        }
    }

    /// The members of a union, with those of a union inside it as its own.
    fn forms(
        &mut self,
        members: &'d [Value],
        media: bool,
        into: &mut Vec<Form<'d>>,
    ) -> Refused<()> {
        for member in members {
            let media = media || is_media(member);
            match common(member) {
                Some("DataBinding" | "FunctionCall") => into.push(Form::Binding),
                Some(name) => match standard(name, media) {
                    Some(kind) => {
                        into.push(Form::Standard(kind));
                        into.push(Form::Binding);
                    }
                    None => into.push(Form::Literal(member)),
                },
                None => {
                    let own = member.get("$ref").and_then(Value::as_str);
                    let own = own.and_then(|reference| reference.strip_prefix("#/$defs/"));
                    let definition = own.and_then(|name| self.definitions?.get(name));
                    let inner = definition.unwrap_or(member);
                    let nested = ["oneOf", "anyOf"]
                        .iter()
                        .find_map(|union| inner.get(*union)?.as_array());
                    match nested {
                        Some(nested) if self.reading.len() < 8 => {
                            self.reading.push("");
                            let read = self.forms(nested, media, into);
                            self.reading.pop();
                            read?;
                        }
                        _ => into.push(Form::Literal(member)),
                    }
                }
            }
        }
        Ok(())
    }

    fn list(&mut self, items: &'d Value, path: &str, media: bool) -> Refused<Declared> {
        let item = self.value(items, path, media)?.kind;
        match item {
            Declared::List(_) | Declared::Rows { .. } => Err(format!(
                "{path:?} is a list of lists, which a view cannot draw"
            )),
            // Several components are drawn as one is: the view places them, and does not go through them.
            Declared::Child { .. } => Ok(Declared::Child { several: true }),
            Declared::Object(fields) => {
                let key = self.keys.and_then(|keys| keys.get(path)?.as_str());
                let key = key.ok_or_else(|| {
                    format!("{path:?} is a list of objects, and the notes for the server name no key for it")
                })?;
                if key == "@index" {
                    if fields.iter().any(|field| field.name == "key") {
                        return Err(format!(
                            "{path:?} is keyed by position, which gives each row a field \"key\", and it has one already"
                        ));
                    }
                    return Ok(Declared::Rows { key: None, fields });
                }
                let named = fields.iter().find(|field| field.name == key);
                if !named.is_some_and(|field| matches!(field.kind, Declared::Text { .. })) {
                    return Err(format!(
                        "the key of {path:?} is {key:?}, which is not a text field of its rows"
                    ));
                }
                Ok(Declared::Rows {
                    key: Some(key.to_owned()),
                    fields,
                })
            }
            item => Ok(Declared::List(Box::new(item))),
        }
    }

    fn fields(&mut self, schema: &'d Value, path: &str) -> Refused<Vec<Named>> {
        let properties = schema.get("properties").and_then(Value::as_object);
        let mut fields = Vec::new();
        for (name, schema) in properties.into_iter().flatten() {
            if name.contains('.') {
                return Err(format!(
                    "{name:?} has a dot in it, which stands between a list and a field of its rows"
                ));
            }
            let read = self.value(schema, &format!("{path}.{name}"), false)?;
            if read.action || !read.beside.is_empty() {
                return Err(any_shape(&format!("{path}.{name}")));
            }
            fields.push(Named {
                name: name.clone(),
                kind: read.kind,
                default: default_of(schema),
            });
        }
        Ok(fields)
    }
}

/// The literal of one of the standard's types that may be bound.
fn standard(name: &str, media: bool) -> Option<Declared> {
    Some(match name {
        "DynamicString" => Declared::Text {
            pattern: None,
            uri: false,
            media,
        },
        "DynamicNumber" => Declared::Number,
        "DynamicBoolean" => Declared::Boolean,
        "DynamicStringList" => Declared::List(Box::new(TEXT)),
        _ => return None,
    })
}

/// The only values that a schema allows, if it lists them. `Some(None)`: it lists values of several types.
fn values_of(schema: &Value) -> Option<Option<Vec<Value>>> {
    let values = match (schema.get("const"), schema.get("enum")) {
        (Some(only), _) => vec![only.clone()],
        (None, Some(Value::Array(values))) => values.clone(),
        _ => return None,
    };
    let kind = |value: &Value| match value {
        Value::String(_) => Some(0),
        Value::Number(_) => Some(1),
        Value::Bool(_) => Some(2),
        _ => None,
    };
    let first = values.first().and_then(kind);
    let same = first.is_some() && values.iter().all(|value| kind(value) == first);
    Some(same.then_some(values))
}

fn any_shape(path: &str) -> String {
    format!("{path:?} can hold any value or one of several shapes, so a view cannot draw it")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn read(component: Value, notes: Value) -> Refused<Shape> {
        let document =
            json!({ "$defs": { "Tone": { "type": "string", "enum": ["good", "bad"] } } });
        shape(&document, &component, &[], &notes)
    }

    fn kinds(shape: &Shape) -> Vec<String> {
        let all = shape.settings.iter();
        all.map(|each| {
            format!(
                "{} {:?} {:?}",
                each.named.name, each.named.kind, each.source
            )
        })
        .collect()
    }

    #[test]
    fn a_setting_has_the_type_of_its_one_literal_form() {
        let text = json!({ "$ref": "common_types.json#/$defs/DynamicString" });
        let shape = read(
            json!({ "allOf": [{ "$ref": "common_types.json#/$defs/Checkable" }, { "properties": {
                "component": { "const": "Any" },
                "label": text,
                "tone": { "$ref": "#/$defs/Tone", "default": "good" },
                "when": { "oneOf": [{ "type": "string", "format": "date" }, { "$ref": "common_types.json#/$defs/DataBinding" }] },
                "press": { "$ref": "common_types.json#/$defs/Action" },
                "child": { "$ref": "common_types.json#/$defs/Child" },
                "all": { "type": "array", "items": { "$ref": "common_types.json#/$defs/ComponentId" } },
                "@checks": {},
            } }] }),
            json!({}),
        )
        .expect("a shape");
        assert!(shape.checks);
        assert_eq!(
            kinds(&shape),
            [
                "all Child { several: true } Own(false)",
                "child Child { several: false } Own(false)",
                "label Text { pattern: None, uri: false, media: false } Own(false)",
                "press Boolean Action",
                "tone Choice([String(\"good\"), String(\"bad\")]) Own(false)",
                "when Text { pattern: None, uri: false, media: false } Own(false)",
            ]
        );
        assert_eq!(shape.settings[4].named.default, Some(json!("good")));
    }

    #[test]
    fn the_fields_of_an_object_form_are_settings_beside_the_one_that_holds_them() {
        let shape = read(
            json!({ "properties": { "name": { "oneOf": [
                { "type": "string", "enum": ["add", "close"] },
                { "type": "object", "properties": { "svgPath": { "$ref": "common_types.json#/$defs/DynamicString" } } },
                { "$ref": "common_types.json#/$defs/DataBinding" },
            ] } } }),
            json!({}),
        )
        .expect("a shape");
        assert_eq!(shape.settings[0].source, Source::Own(true));
        assert_eq!(shape.settings[1].named.name, "svgPath");
        assert_eq!(shape.settings[1].source, Source::Inside("name".to_owned()));
    }

    #[test]
    fn rows_need_a_key_and_what_no_view_can_draw_is_refused() {
        let rows = json!({ "properties": { "rows": { "type": "array", "items": {
            "type": "object", "properties": { "id": { "type": "string" }, "child": { "$ref": "common_types.json#/$defs/Child" } },
        } } } });
        let refusal = read(rows.clone(), json!({})).expect_err("no key");
        assert!(refusal.contains("name no key"), "{refusal}");
        let by_child = read(rows.clone(), json!({ "keys": { "rows": "child" } }));
        assert!(by_child
            .expect_err("a child is no key")
            .contains("not a text field"));
        let shape = read(rows.clone(), json!({ "keys": { "rows": "id" } })).expect("keyed");
        assert!(
            matches!(&shape.settings[0].named.kind, Declared::Rows { key: Some(key), .. } if key == "id")
        );
        let shape = read(rows, json!({ "keys": { "rows": "@index" } })).expect("by position");
        assert!(matches!(
            &shape.settings[0].named.kind,
            Declared::Rows { key: None, .. }
        ));

        for any in [
            json!({ "$ref": "common_types.json#/$defs/DynamicValue" }),
            json!({ "oneOf": [{ "type": "string" }, { "type": "number" }] }),
            json!({ "type": "object" }),
            json!({ "description": "Anything." }),
            json!({ "enum": ["a", 1] }),
        ] {
            let refusal = read(json!({ "properties": { "points": any } }), json!({}));
            assert!(refusal
                .expect_err("any shape")
                .contains("a view cannot draw it"));
        }
    }

    #[test]
    fn an_address_is_marked_wherever_the_mark_stands() {
        let shape = read(
            json!({ "properties": {
                "url": { "$ref": "common_types.json#/$defs/DynamicString", "x-a2ui-url-context": "media" },
                "poster": { "oneOf": [{ "type": "string", "x-a2ui-url-context": "media" }, { "$ref": "common_types.json#/$defs/DataBinding" }] },
                "site": { "type": "string", "format": "uri" },
            } }),
            json!({}),
        )
        .expect("a shape");
        let marked: Vec<_> = shape
            .settings
            .iter()
            .map(|each| match each.named.kind {
                Declared::Text { media, uri, .. } => (media, uri),
                _ => (false, false),
            })
            .collect();
        assert_eq!(marked, [(true, false), (false, true), (true, false)]);
    }
}
