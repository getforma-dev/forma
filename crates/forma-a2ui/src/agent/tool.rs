//! The one tool a model is offered, with a JSON Schema made from the catalog's document.
//!
//! The schema says which messages, components and settings there are, and leaves the sentences about
//! them to the catalog's instructions. It is a guide for the model and never the judge: wherever JSON
//! Schema has a rule that providers read differently, the schema takes more than the catalog does, and
//! [`Validator`](crate::Validator) refuses the rest.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::catalog::Catalog;
use crate::evaluator::{COMMON_TYPES, REFERENCES};
use crate::generated::check::{JsonType, Node, Property};
use crate::generated::schema::{place, FUNCTION_CALL, SCHEMA};
use crate::types::FunctionDefinitionAllowedCallers;
use crate::PROTOCOL_VERSION;

/// The tool a model draws with.
pub(super) const TOOL: &str = "draw_surface";

const DESCRIPTION: &str = "Draws or changes one screen. The messages are checked, and either all of them are drawn or none.";

/// The keywords that are copied. Of the rest, `oneOf` becomes `anyOf`, `allOf` is folded into the
/// schema it stands in, and `not`, `if`, `then` and `else` are left to the check.
const COPIED: [&str; 14] = [
    "type",
    "const",
    "enum",
    "required",
    "minItems",
    "maxItems",
    "minLength",
    "maxLength",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "pattern",
    "format",
];

/// The keywords through which `unevaluatedProperties` sees properties that do not stand beside it.
const SEEN_THROUGH: [&str; 5] = ["$ref", "anyOf", "oneOf", "if", "additionalProperties"];

/// What the standard gives every component and a model does not write.
const NOT_FOR_A_MODEL: [&str; 2] = ["@catalogId", "@metadata"];

/// A tool as every provider takes one: a name, a sentence, and a JSON Schema for its arguments.
#[derive(Clone, PartialEq, Serialize)]
#[non_exhaustive]
pub struct ToolDefinition {
    /// `draw_surface`.
    pub name: &'static str,
    /// What the tool does, for the model.
    pub description: &'static str,
    /// The JSON Schema (2020-12) of the arguments: `{"messages": [...]}`. Its references lead to its own `$defs`.
    pub parameters: Value,
}

impl fmt::Debug for ToolDefinition {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "ToolDefinition({:?})", self.name)
    }
}

impl ToolDefinition {
    /// The document is the one `catalog` was read from.
    pub(super) fn new(document: &Value, catalog: &Catalog) -> Self {
        let mut schemas = Schemas {
            document,
            catalog,
            definitions: BTreeMap::new(),
            waiting: Vec::new(),
        };
        let components = catalog.components().keys();
        let components: Vec<Value> = components.map(|name| schemas.component(name)).collect();
        schemas
            .definitions
            .insert("Component".to_owned(), json!({ "anyOf": components }));
        while let Some((key, reference)) = schemas.waiting.pop() {
            let schema = schemas.definition(&reference);
            schemas.definitions.insert(key, schema);
        }

        let list =
            json!({ "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/Component" } });
        let text = json!({ "type": "string" });
        let messages = [
            message(
                "createSurface",
                json!({ "surfaceId": text, "catalogId": { "const": catalog.id() }, "components": list, "dataModel": { "type": "object" } }),
                &["surfaceId", "catalogId"],
            ),
            message(
                "updateComponents",
                json!({ "surfaceId": text, "components": list }),
                &["surfaceId", "components"],
            ),
            message(
                "updateDataModel",
                json!({ "surfaceId": text, "path": text, "value": {} }),
                &["surfaceId", "value"],
            ),
        ];
        let mut parameters = object(
            json!({ "messages": { "type": "array", "minItems": 1, "items": { "anyOf": messages } } }),
            &["messages"],
        );
        parameters["$defs"] = json!(schemas.definitions);
        Self {
            name: TOOL,
            description: DESCRIPTION,
            parameters,
        }
    }
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({ "type": "object", "properties": properties, "required": required, "additionalProperties": false })
}

fn message(kind: &str, body: Value, required: &[&str]) -> Value {
    let properties =
        json!({ "version": { "const": PROTOCOL_VERSION }, kind: object(body, required) });
    object(properties, &["version", kind])
}

struct Schemas<'a> {
    document: &'a Value,
    catalog: &'a Catalog,
    /// What stands under `$defs`, by name.
    definitions: BTreeMap<String, Value>,
    /// The definitions that are referred to and not written yet: their name there, and the reference. A
    /// data type may hold itself, or a long row of others, so none is written while another one is.
    waiting: Vec<(String, String)>,
}

/// A component's schema, while its parts are put together.
#[derive(Default)]
struct Whole<'a> {
    schema: Map<String, Value>,
    /// The definitions that are in it. A second time they would add nothing.
    followed: BTreeSet<&'a str>,
    /// Whether the catalog may take a setting that `schema` does not name.
    open: bool,
}

impl<'a> Schemas<'a> {
    fn component(&mut self, name: &str) -> Value {
        let mut whole = Whole::default();
        self.expand(&self.document["components"][name], &mut whole);
        let common = self.common("ComponentCommon");
        let Whole {
            schema: mut whole,
            open,
            ..
        } = whole;
        fold(common, &mut whole);
        let mut properties = match whole.remove("properties") {
            Some(Value::Object(properties)) => properties,
            _ => Map::new(),
        };
        properties.retain(|name, _| !NOT_FOR_A_MODEL.contains(&name.as_str()));
        properties.insert("component".to_owned(), json!({ "const": name }));
        let required = whole.get("required").and_then(Value::as_array);
        let required = required.into_iter().flatten().filter_map(Value::as_str);
        let mut required: Vec<&str> = required.chain(["id", "component"]).collect();
        required.sort_unstable();
        required.dedup();
        let mut component = object(Value::Object(properties), &required);
        if open {
            component["additionalProperties"] = json!(true);
        }
        component
    }

    /// Folds a schema, what it refers to and its `allOf` into one object, whose properties can then be
    /// closed. They all apply to the same value, and the loader refused a document where such references
    /// lead back to themselves.
    fn expand(&mut self, schema: &'a Value, whole: &mut Whole<'a>) {
        for part in schema
            .get("allOf")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            self.expand(part, whole);
        }
        if let Some(reference) = schema.get("$ref").and_then(Value::as_str) {
            if let Some(name) = reference.strip_prefix("#/$defs/") {
                if whole.followed.insert(name) {
                    self.expand(&self.document["$defs"][name], whole);
                }
            } else if let Some(name) = common_name(reference) {
                let common = self.common(name);
                fold(common, &mut whole.schema);
            }
        }
        let others = ["additionalProperties", "unevaluatedProperties"];
        whole.open |= ["anyOf", "oneOf", "if"]
            .iter()
            .any(|keyword| schema.get(keyword).is_some())
            || others.iter().any(|keyword| {
                schema
                    .get(keyword)
                    .is_some_and(|rule| *rule != json!(false))
            });
        fold(self.own_keywords(schema), &mut whole.schema);
    }

    /// A schema inside a component.
    fn inner(&mut self, schema: &Value) -> Value {
        if !schema.is_object() {
            return schema.clone();
        }
        let mut whole = Map::new();
        for part in schema
            .get("allOf")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            fold(self.inner(part), &mut whole);
        }
        fold(self.own_keywords(schema), &mut whole);
        if let Some(reference) = schema.get("$ref").and_then(Value::as_str) {
            let to = self.refer(reference);
            whole.entry("$ref").or_insert(json!(to));
        }
        Value::Object(whole)
    }

    /// Everything a schema says itself, without `$ref` and `allOf`.
    fn own_keywords(&mut self, schema: &Value) -> Value {
        let mut own = Map::new();
        for (keyword, value) in schema.as_object().into_iter().flatten() {
            match (keyword.as_str(), value) {
                ("type" | "required", Value::Array(names)) => {
                    let mut once = Vec::new();
                    add(&mut once, names);
                    own.insert(keyword.clone(), Value::Array(once));
                }
                (name, _) if COPIED.contains(&name) => {
                    own.insert(keyword.clone(), value.clone());
                }
                ("properties", Value::Object(properties)) => {
                    let properties = properties.iter();
                    let properties =
                        properties.map(|(name, inner)| (name.clone(), self.inner(inner)));
                    own.insert(keyword.clone(), Value::Object(properties.collect()));
                }
                ("anyOf" | "oneOf", Value::Array(members)) => {
                    let members: Vec<Value> =
                        members.iter().map(|member| self.inner(member)).collect();
                    // A member that lost all it says takes anything, and then so does the union.
                    if members.iter().all(|member| *member != json!({})) {
                        own.insert("anyOf".to_owned(), Value::Array(members));
                    }
                }
                ("items" | "additionalProperties", _) => {
                    own.insert(keyword.clone(), self.inner(value));
                }
                ("unevaluatedProperties", Value::Bool(false)) if !sees_more(schema) => {
                    own.insert("additionalProperties".to_owned(), json!(false));
                }
                _ => {}
            }
        }
        Value::Object(own)
    }

    /// Has what a reference of the document leads to put under `$defs`, and gives the reference to that.
    fn refer(&mut self, reference: &str) -> String {
        let local = reference.strip_prefix("#/$defs/");
        let name = local.or(common_name(reference)).unwrap_or(reference);
        // The document may have a leaf definition with the name of a common type, or of the union here.
        let taken = local.is_some() && (REFERENCES.contains(&name) || name == "Component");
        // No name in a catalog has a hyphen, so this one is free.
        let key = if taken {
            format!("{name}-own")
        } else {
            name.to_owned()
        };
        if !self.definitions.contains_key(&key) {
            self.definitions.insert(key.clone(), Value::Null);
            self.waiting.push((key.clone(), reference.to_owned()));
        }
        format!("#/$defs/{key}")
    }

    /// What a reference of the document leads to.
    fn definition(&mut self, reference: &str) -> Value {
        match reference.strip_prefix("#/$defs/") {
            Some(name) => self.inner(&self.document["$defs"][name]),
            None => self.common(common_name(reference).unwrap_or(reference)),
        }
    }

    /// One of the standard's common types, from the generated table.
    fn common(&mut self, name: &str) -> Value {
        place(name).map_or(json!({}), |at| self.row(at))
    }

    fn row(&mut self, at: usize) -> Value {
        if at == FUNCTION_CALL {
            return self.function_call();
        }
        let Some(node) = SCHEMA.get(at) else {
            return json!({});
        };
        let choices = node
            .by_type
            .iter()
            .chain(node.members.iter().map(|(_, at)| at));
        let mut any_of = Vec::new();
        for at in choices.chain(&node.otherwise) {
            match self.to(*at) {
                Value::Object(mut inner) if inner.len() == 1 && inner.contains_key("anyOf") => {
                    if let Some(Value::Array(more)) = inner.remove("anyOf") {
                        any_of.extend(more);
                    }
                }
                choice => any_of.push(choice),
            }
        }
        if !any_of.is_empty() {
            return json!({ "anyOf": any_of });
        }
        self.plain(node)
    }

    fn plain(&mut self, node: &Node) -> Value {
        let mut schema = Map::new();
        if let Some(kind) = node.kind {
            schema.insert("type".to_owned(), json!(type_name(kind)));
        }
        if !node.values.is_empty() {
            schema.insert("enum".to_owned(), json!(node.values));
        }
        if let Some(items) = node.items {
            schema.insert("items".to_owned(), self.to(items));
        }
        if !node.properties.is_empty() {
            let properties = node.properties.iter().map(|(name, property)| {
                let schema = match property {
                    Property::At(at) => self.to(*at),
                    Property::Is(text) => json!({ "const": text }),
                };
                ((*name).to_owned(), schema)
            });
            let properties: Map<_, _> = properties.collect();
            schema.insert("properties".to_owned(), Value::Object(properties));
            let required = node.properties.iter().take(node.required);
            let required: Vec<&str> = required.map(|(name, _)| *name).collect();
            schema.insert("required".to_owned(), json!(required));
        }
        if let Some(rest) = node.rest {
            schema.insert("additionalProperties".to_owned(), self.to(rest));
        } else if node.closed {
            schema.insert("additionalProperties".to_owned(), json!(false));
        }
        Value::Object(schema)
    }

    /// The row in place, or a reference to it when it is a common type with a name.
    fn to(&mut self, at: usize) -> Value {
        let named = REFERENCES.iter().find(|name| place(name) == Some(at));
        match named {
            Some(name) => json!({ "$ref": self.refer(&format!("{}{name}", COMMON_TYPES[0])) }),
            None => self.row(at),
        }
    }

    /// The functions this catalog lets a page call. Their arguments are in the instructions: written
    /// out here, they would be there for every setting that takes a call.
    fn function_call(&self) -> Value {
        let functions = self.catalog.functions().iter();
        let functions = functions.filter(|(_, function)| {
            function.allowed_callers != FunctionDefinitionAllowedCallers::AgentOnly
        });
        let names = functions.map(|(name, _)| name.as_str()).chain(["@index"]);
        let names: Vec<&str> = names.collect();
        object(
            json!({ "@call": { "enum": names }, "args": { "type": "object" } }),
            &["@call"],
        )
    }
}

/// Whether `unevaluatedProperties` of this schema sees properties that the folded schema does not name.
/// `additionalProperties: false` in its place would refuse them.
fn sees_more(schema: &Value) -> bool {
    let has = |schema: &Value, keyword: &str| schema.get(keyword).is_some();
    let mut parts = schema
        .get("allOf")
        .and_then(Value::as_array)
        .into_iter()
        .flatten();
    SEEN_THROUGH.iter().any(|keyword| has(schema, keyword))
        || parts.any(|part| has(part, "unevaluatedProperties") || sees_more(part))
}

/// The name of a common type, from a reference to it.
fn common_name(reference: &str) -> Option<&str> {
    let mut files = COMMON_TYPES.iter();
    files.find_map(|file| reference.strip_prefix(file))
}

fn type_name(kind: JsonType) -> &'static str {
    match kind {
        JsonType::Boolean => "boolean",
        JsonType::String => "string",
        JsonType::Integer => "integer",
        JsonType::Number => "number",
        JsonType::Array => "array",
        JsonType::Object => "object",
    }
}

/// Adds the names that are not there yet. JSON Schema refuses a list with a name in it twice, and the
/// loader takes one.
fn add(known: &mut Vec<Value>, more: &[Value]) {
    for name in more {
        if !known.contains(name) {
            known.push(name.clone());
        }
    }
}

/// Adds what one more schema says of the same value. Of two that say it differently the first counts.
fn fold(part: Value, whole: &mut Map<String, Value>) {
    let Value::Object(part) = part else {
        return;
    };
    for (keyword, value) in part {
        match (whole.get_mut(&keyword), value) {
            (Some(Value::Object(known)), Value::Object(more)) if keyword == "properties" => {
                for (name, schema) in more {
                    known.entry(name).or_insert(schema);
                }
            }
            (Some(Value::Array(known)), Value::Array(more)) if keyword == "required" => {
                add(known, &more);
            }
            (Some(_), _) => {}
            (None, value) => {
                whole.insert(keyword, value);
            }
        }
    }
}
