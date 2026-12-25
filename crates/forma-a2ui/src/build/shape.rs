//! What the types of a catalog are in Rust: one builder for each component, function, object and declared
//! event, one enum for each choice, and one type for each setting that takes values of several kinds.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value};

use super::names::{camel, part_name, snake, type_name};
use crate::catalog::{Catalog, CatalogError, ENVELOPE_KEYS};
use crate::evaluator::{ANNOTATIONS, COMMON_TYPES};
use crate::pointer::join;
use crate::types::FunctionDefinitionAllowedCallers;

type Read<T> = Result<T, CatalogError>;

/// Where a type stands in the file. A component and a function may have the same name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Module {
    Top,
    Call,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Name {
    pub(super) module: Module,
    pub(super) ident: String,
}

impl Name {
    fn of(&self, part: &str, path: &str) -> Read<Self> {
        let part = camel(part).ok_or_else(|| nameless(path))?;
        Ok(self.with(&part))
    }

    fn with(&self, part: &str) -> Self {
        Self {
            module: self.module,
            ident: part_name(&self.ident, part),
        }
    }
}

/// What a setting takes.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Kind {
    Text,
    Number,
    Integer,
    Boolean,
    /// Any value. Also what no type can say: then only the check of the surface holds it to its schema.
    Json,
    Path,
    Call,
    Children,
    Action,
    Check,
    Accessibility,
    List(Box<Kind>),
    /// The kind, a path or a call.
    Dynamic(Box<Kind>),
    /// One of [`Shapes::types`].
    Own(Name),
}

pub(super) struct Setting<'a> {
    /// Its name in the catalog.
    pub(super) name: String,
    pub(super) method: String,
    pub(super) kind: Kind,
    pub(super) required: bool,
    /// Its schema, and that of the definition it refers to.
    pub(super) about: Vec<&'a Value>,
}

impl<'a> Setting<'a> {
    /// What it is when it is left out.
    pub(super) fn default(&self) -> Option<&'a Value> {
        self.about.iter().find_map(|it| it.get("default"))
    }
}

/// A part of the context of an event that is the value of a setting.
pub(super) struct Carried {
    pub(super) action: String,
    pub(super) entry: String,
    pub(super) setting: String,
    pub(super) default: Option<Value>,
}

pub(super) enum Form {
    Component {
        checks: bool,
        carried: Vec<Carried>,
    },
    Function {
        arguments: bool,
        open: bool,
    },
    Object,
    /// Each part of its context that is the value of a setting, with the name of that.
    Event(Vec<(String, String)>),
    Choice(Vec<(String, String)>),
    Union(Vec<Kind>),
}

pub(super) struct Type<'a> {
    pub(super) name: Name,
    /// The name of the component, the function or the event, or else the place in the document.
    pub(super) called: String,
    pub(super) about: &'a Value,
    pub(super) form: Form,
    /// The required ones first, each half in the order of their names: how a document is laid out is no change.
    pub(super) settings: Vec<Setting<'a>>,
}

/// The members of an object, together from its `allOf` and what those refer to.
#[derive(Default)]
struct Members<'a> {
    settings: BTreeMap<String, (&'a Value, String)>,
    required: BTreeSet<String>,
    checks: bool,
    /// The names in each of its `oneOf` and `anyOf`, and in what follows its `if`.
    perhaps: Vec<BTreeSet<&'a str>>,
    /// The definitions that were read into this. Twice adds nothing, and could take forever.
    read: BTreeSet<&'a str>,
}

impl Members<'_> {
    /// Whether which members there are depends on a choice. No builder can say that.
    fn vary(&self) -> bool {
        let known =
            |name: &&str| self.settings.contains_key(*name) || self.required.contains(*name);
        self.perhaps.iter().any(|names| !names.iter().all(known))
    }

    /// Whether no type has all of these members. Without one that is always there, one choice is a type of its
    /// own. Two are not: a value has a part of each.
    fn open(&self) -> bool {
        if self.settings.is_empty() {
            self.perhaps.iter().filter(|it| !it.is_empty()).count() > 1
        } else {
            self.vary()
        }
    }
}

pub(super) struct Shapes<'a> {
    definitions: Option<&'a Map<String, Value>>,
    /// The kind of each definition that was read. `None` while it is.
    read: BTreeMap<String, Option<Kind>>,
    /// The objects whose members are being read, with their names. One can hold itself.
    within: Vec<(&'a Value, Name)>,
    /// Where each Rust name comes from.
    names: BTreeMap<Name, String>,
    pub(super) types: Vec<Type<'a>>,
    /// Those that stand in a [`Kind::Dynamic`].
    pub(super) bound: BTreeSet<Name>,
}

static ANYTHING: Value = Value::Bool(true);

impl<'a> Shapes<'a> {
    /// Reads a document that `catalog` was made from.
    pub(super) fn of(document: &'a Value, catalog: &Catalog) -> Read<Self> {
        let mut shapes = Self {
            definitions: document.get("$defs").and_then(Value::as_object),
            read: BTreeMap::new(),
            within: Vec::new(),
            names: BTreeMap::new(),
            types: Vec::new(),
            bound: BTreeSet::new(),
        };
        // Their names come first, so that a clash is reported where the name can be changed.
        for (group, module) in [("components", Module::Top), ("functions", Module::Call)] {
            let names: Vec<&String> = match module {
                Module::Top => catalog.components().keys().collect(),
                Module::Call => callable(catalog).collect(),
            };
            for name in names {
                let path = join(&format!("/{group}"), name);
                let ident = named(name, &path)?;
                shapes.claim(Name { module, ident }, &path)?;
            }
        }
        for name in catalog.components().keys() {
            shapes.component(name, &document["components"][name], catalog)?;
        }
        for name in callable(catalog) {
            shapes.function(name, &document["functions"][name])?;
        }
        shapes.types.sort_by(|one, two| one.name.cmp(&two.name));
        Ok(shapes)
    }

    fn component(&mut self, wire: &str, schema: &'a Value, catalog: &Catalog) -> Read<()> {
        let path = join("/components", wire);
        let name = Name {
            module: Module::Top,
            ident: named(wire, &path)?,
        };
        let mut members = Members::default();
        self.gather(schema, &path, &mut members);
        let checks = members.checks || members.settings.contains_key("@checks");
        // What the standard writes on every component is not a setting of this one, unless the catalog has its own.
        let own = catalog
            .components()
            .get(wire)
            .map(|entry| entry.own_keys.as_slice());
        let own = own.unwrap_or_default();
        let standard = |name: &str| {
            let bare = ENVELOPE_KEYS.iter().any(|(bare, _)| *bare == name) && !own.contains(&name);
            bare || name.starts_with('@') || name == "id" || name == "component"
        };
        members.settings.retain(|name, _| !standard(name));
        members.required.retain(|name| !standard(name));

        let mut settings =
            self.settings(&members, &name, &path, &["new", "accessibility", "checks"])?;
        let mut carried = Vec::new();
        let declared = schema.pointer("/metadata/extensions/dev_getforma_actions");
        let declared = declared.filter(|declared| declared["version"] == 1);
        let actions = declared.and_then(|it| it["actions"].as_object());
        let defaults: BTreeMap<String, Value> = settings
            .iter()
            .filter_map(|it| Some((it.name.clone(), it.default()?.clone())))
            .collect();
        for (action, event) in actions.into_iter().flatten() {
            let Some(setting) = settings
                .iter_mut()
                .find(|it| it.name == *action && it.kind == Kind::Action)
            else {
                continue;
            };
            let path = join(
                &format!("{path}/metadata/extensions/dev_getforma_actions/actions"),
                action,
            );
            let mut filled = Members::default();
            let mut carries = Vec::new();
            for (entry, from) in event["context"].as_object().into_iter().flatten() {
                match from.get("setting").and_then(Value::as_str) {
                    Some(setting) => {
                        carries.push((entry.clone(), setting.to_owned()));
                        carried.push(Carried {
                            action: action.clone(),
                            entry: entry.clone(),
                            setting: setting.to_owned(),
                            default: defaults.get(setting).filter(|it| !it.is_null()).cloned(),
                        });
                    }
                    None => {
                        let path = join(&format!("{path}/context"), entry);
                        filled.settings.insert(entry.clone(), (from, path));
                        filled.required.insert(entry.clone());
                    }
                }
            }
            // A map of serde_json keeps the document's order when another crate asks it to.
            carries.sort();
            let of_event = name.of(action, &path)?;
            self.claim(of_event.clone(), &path)?;
            let mut entries = self.settings(&filled, &of_event, &path, &["new", "user_message"])?;
            // The standard lets every part of a context be bound.
            for entry in &mut entries {
                entry.kind = self.dynamic(entry.kind.clone());
            }
            setting.kind = Kind::Own(of_event.clone());
            self.types.push(Type {
                name: of_event,
                called: event["event"].as_str().unwrap_or_default().to_owned(),
                about: &ANYTHING,
                form: Form::Event(carries),
                settings: entries,
            });
        }
        carried.sort_by(|one, two| (&one.action, &one.entry).cmp(&(&two.action, &two.entry)));
        self.types.push(Type {
            name,
            called: wire.to_owned(),
            about: schema,
            form: Form::Component { checks, carried },
            settings,
        });
        Ok(())
    }

    fn function(&mut self, wire: &str, schema: &'a Value) -> Read<()> {
        let path = join("/functions", wire);
        let name = Name {
            module: Module::Call,
            ident: named(wire, &path)?,
        };
        let arguments = schema.pointer("/properties/args");
        let mut members = Members::default();
        if let Some(arguments) = arguments {
            self.gather(arguments, &format!("{path}/properties/args"), &mut members);
        }
        let open = schema.get("properties").is_none() || members.vary();
        let taken: &[&str] = if open { &["new", "arg"] } else { &["new"] };
        let settings = self.settings(&members, &name, &format!("{path}/properties/args"), taken)?;
        self.types.push(Type {
            name,
            called: wire.to_owned(),
            about: schema,
            form: Form::Function {
                arguments: arguments.is_some() || open,
                open,
            },
            settings,
        });
        Ok(())
    }

    /// Takes a Rust name, or says who has it.
    fn claim(&mut self, name: Name, path: &str) -> Read<()> {
        let ident = name.ident.clone();
        match self.names.insert(name, path.to_owned()) {
            Some(other) => Err(clash(path, &ident, &other)),
            None => Ok(()),
        }
    }

    fn gather(&self, schema: &'a Value, path: &str, into: &mut Members<'a>) {
        for (name, setting) in schema
            .get("properties")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            let place = join(&format!("{path}/properties"), name);
            // A setting that may never be there is none.
            if *setting != Value::Bool(false) {
                into.settings
                    .entry(name.clone())
                    .or_insert((setting, place));
            }
        }
        let required = schema
            .get("required")
            .and_then(Value::as_array)
            .into_iter()
            .flatten();
        into.required
            .extend(required.filter_map(Value::as_str).map(str::to_owned));
        for (at, part) in schema
            .get("allOf")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
        {
            self.gather(part, &format!("{path}/allOf/{at}"), into);
        }
        for choice in choices_of_members(schema) {
            let (mut names, mut read) = (BTreeSet::new(), BTreeSet::new());
            for part in choice {
                self.names_in(part, &mut names, &mut read);
            }
            into.perhaps.push(names);
        }
        // A catalog in which one of these leads back to itself was refused before.
        match schema.get("$ref").and_then(Value::as_str) {
            Some(reference) if standard(reference) == Some("Checkable") => into.checks = true,
            Some(reference) => {
                let name = reference.strip_prefix("#/$defs/");
                if let Some((name, schema)) =
                    name.and_then(|name| self.definitions?.get_key_value(name))
                {
                    if into.read.insert(name) {
                        self.gather(schema, &join("/$defs", name), into);
                    }
                }
            }
            None => {}
        }
    }

    /// Every name that a schema has for a member, wherever in it that stands.
    fn names_in(
        &self,
        schema: &'a Value,
        names: &mut BTreeSet<&'a str>,
        read: &mut BTreeSet<&'a str>,
    ) {
        let properties = schema.get("properties").and_then(Value::as_object);
        let properties = properties.into_iter().flatten();
        let there = properties.filter(|(_, setting)| **setting != Value::Bool(false));
        names.extend(there.map(|(name, _)| name.as_str()));
        let required = schema.get("required").and_then(Value::as_array);
        names.extend(required.into_iter().flatten().filter_map(Value::as_str));
        let parts = schema.get("allOf").and_then(Value::as_array);
        for part in choices_of_members(schema)
            .chain([parts.into_iter().flatten().collect()])
            .flatten()
        {
            self.names_in(part, names, read);
        }
        let name = reference(schema).and_then(|it| it.strip_prefix("#/$defs/"));
        if let Some((name, schema)) = name.and_then(|it| self.definitions?.get_key_value(it)) {
            if read.insert(name) {
                self.names_in(schema, names, read);
            }
        }
    }

    fn settings(
        &mut self,
        members: &Members<'a>,
        of: &Name,
        path: &str,
        taken: &[&str],
    ) -> Read<Vec<Setting<'a>>> {
        let mut settings = Vec::new();
        let mut methods: BTreeMap<String, String> = BTreeMap::new();
        let undescribed = members
            .required
            .iter()
            .filter(|name| !members.settings.contains_key(*name));
        let undescribed = undescribed.map(|name| (name, (&ANYTHING, format!("{path}/required"))));
        let described = members
            .settings
            .iter()
            .map(|(name, (schema, path))| (name, (*schema, path.clone())));
        for (name, (schema, path)) in described.chain(undescribed) {
            let method = snake(name, taken).ok_or_else(|| nameless(&path))?;
            if let Some(other) = methods.insert(method.clone(), path.clone()) {
                return Err(clash(&path, &method, &other));
            }
            let mut about = vec![schema];
            let reference = schema.get("$ref").and_then(Value::as_str);
            let definition =
                reference.and_then(|it| self.definitions?.get(it.strip_prefix("#/$defs/")?));
            about.extend(definition);
            settings.push(Setting {
                name: name.clone(),
                method,
                kind: self.kind(schema, &of.of(name, &path)?, &path)?,
                required: members.required.contains(name),
                about,
            });
        }
        settings.sort_by(|one, two| (!one.required, &one.name).cmp(&(!two.required, &two.name)));
        Ok(settings)
    }

    /// What a value of this schema is in Rust. A type that has to be made for it gets `name`.
    fn kind(&mut self, schema: &'a Value, name: &Name, path: &str) -> Read<Kind> {
        // A page resolves a binding wherever its catalog says nothing against one.
        if says_nothing(schema) {
            return Ok(self.dynamic(Kind::Json));
        }
        if let Some(common) = reference(schema).and_then(standard) {
            return Ok(common_type(common));
        }
        let members = self.members(schema, path);
        if members.open() {
            return Ok(Kind::Json);
        }
        if let Some(definition) = alias(schema) {
            return self.definition(definition);
        }
        if !members.settings.is_empty() {
            if let Some((_, name)) = self.within.iter().find(|(it, _)| std::ptr::eq(*it, schema)) {
                return Ok(Kind::Own(name.clone()));
            }
            self.claim(name.clone(), path)?;
            self.within.push((schema, name.clone()));
            let settings = self.settings(&members, name, path, &["new"])?;
            self.within.pop();
            self.types.push(Type {
                name: name.clone(),
                called: path.to_owned(),
                about: schema,
                form: Form::Object,
                settings,
            });
            return Ok(Kind::Own(name.clone()));
        }
        // What stands beside the reference adds no member.
        if let Some(definition) = reference(schema).and_then(|it| it.strip_prefix("#/$defs/")) {
            return self.definition(definition);
        }
        if let Some(choices) = choices(schema) {
            return self.choice(schema, &choices, name, path);
        }
        // Beside another type its members only narrow that.
        if schema.get("type").is_none_or(|it| it == "object") {
            if let Some((keyword, members)) = alternatives(schema).next() {
                return self.union(schema, members, name, &format!("{path}/{keyword}"));
            }
        }
        // The first part that says what it is. The others only narrow it.
        for (at, part) in schema
            .get("allOf")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
        {
            if says_nothing(part) {
                continue;
            }
            let kind = self.kind(part, name, &format!("{path}/allOf/{at}"))?;
            if kind != Kind::Json {
                return Ok(kind);
            }
        }
        Ok(match schema.get("type").and_then(Value::as_str) {
            Some("string") => Kind::Text,
            Some("number") => Kind::Number,
            Some("integer") => Kind::Integer,
            Some("boolean") => Kind::Boolean,
            Some("array") => {
                let items = schema.get("items").unwrap_or(&ANYTHING);
                Kind::List(Box::new(self.kind(
                    items,
                    name,
                    &format!("{path}/items"),
                )?))
            }
            _ => Kind::Json,
        })
    }

    /// The members of a value of this schema. One of a list of choices has none.
    fn members(&self, schema: &'a Value, path: &str) -> Members<'a> {
        let mut members = Members::default();
        if choices(schema).is_none() {
            self.gather(schema, path, &mut members);
        }
        members
    }

    fn definition(&mut self, wire: &str) -> Read<Kind> {
        let Some((wire, schema)) = self.definitions.and_then(|all| all.get_key_value(wire)) else {
            return Ok(Kind::Json);
        };
        let path = join("/$defs", wire);
        let name = Name {
            module: Module::Top,
            ident: named(wire, &path)?,
        };
        match self.read.get(wire) {
            Some(Some(kind)) => return Ok(kind.clone()),
            // It holds itself, such as a menu in a menu. Only an object has a name to be called by.
            Some(None) => {
                if let Some(other) = alias(schema) {
                    return self.definition(other);
                }
                let members = self.members(schema, &path);
                let object = !members.settings.is_empty() && !members.open();
                return Ok(if object { Kind::Own(name) } else { Kind::Json });
            }
            None => {}
        }
        self.read.insert(wire.clone(), None);
        // Its types are its own, whatever refers to it.
        let outside = std::mem::take(&mut self.within);
        let kind = self.kind(schema, &name, &path)?;
        self.within = outside;
        self.read.insert(wire.clone(), Some(kind.clone()));
        Ok(kind)
    }

    fn choice(
        &mut self,
        schema: &'a Value,
        choices: &[&str],
        name: &Name,
        path: &str,
    ) -> Read<Kind> {
        self.claim(name.clone(), path)?;
        let mut variants: BTreeMap<String, usize> = BTreeMap::new();
        let mut form = Vec::new();
        for (at, choice) in choices.iter().enumerate() {
            let place = |at: usize| match schema.get("enum") {
                Some(_) => format!("{path}/enum/{at}"),
                None => format!("{path}/const"),
            };
            if choices.iter().take(at).any(|earlier| earlier == choice) {
                continue;
            }
            let variant = camel(choice).ok_or_else(|| nameless(&place(at)))?;
            if let Some(other) = variants.insert(variant.clone(), at) {
                return Err(clash(&place(at), &variant, &place(other)));
            }
            form.push(((*choice).to_owned(), variant));
        }
        self.types.push(Type {
            name: name.clone(),
            called: path.to_owned(),
            about: schema,
            form: Form::Choice(form),
            settings: Vec::new(),
        });
        Ok(Kind::Own(name.clone()))
    }

    fn union(
        &mut self,
        schema: &'a Value,
        members: &'a [Value],
        name: &Name,
        path: &str,
    ) -> Read<Kind> {
        let refers = |member: &&Value, to: &str| {
            let reference = member.get("$ref").and_then(Value::as_str);
            reference.and_then(standard) == Some(to)
        };
        let some = |to| members.iter().filter(|it| refers(it, to)).count();
        let (paths, calls) = (some("DataBinding"), some("FunctionCall"));
        // Else the one member that is a value has the name, and `Dynamic` says the rest.
        let several = members.len() - paths - calls > 1 || (paths > 0) != (calls > 0);
        let (mut kinds, mut path_too, mut call_too) = (Vec::new(), false, false);
        for (at, member) in members.iter().enumerate() {
            let path = format!("{path}/{at}");
            let mut own = name.clone();
            if several {
                own = own.with(if choices(member).is_some() {
                    "Choice"
                } else {
                    "Object"
                });
                if self.names.contains_key(&own) {
                    own = own.with(&(at + 1).to_string());
                }
            }
            let kind = match self.kind(member, &own, &path)? {
                Kind::Path => {
                    path_too = true;
                    continue;
                }
                Kind::Call => {
                    call_too = true;
                    continue;
                }
                Kind::Dynamic(kind) => {
                    (path_too, call_too) = (true, true);
                    *kind
                }
                kind => kind,
            };
            if !kinds.contains(&kind) {
                kinds.push(kind);
            }
        }
        match (kinds.as_slice(), path_too, call_too) {
            ([], true, false) => return Ok(Kind::Path),
            ([], false, true) => return Ok(Kind::Call),
            ([kind], false, false) => return Ok(kind.clone()),
            ([kind], true, true) => return Ok(self.dynamic(kind.clone())),
            _ => {}
        }
        kinds.extend(path_too.then_some(Kind::Path));
        kinds.extend(call_too.then_some(Kind::Call));
        self.claim(name.clone(), path)?;
        self.types.push(Type {
            name: name.clone(),
            called: path.to_owned(),
            about: schema,
            form: Form::Union(kinds),
            settings: Vec::new(),
        });
        Ok(Kind::Own(name.clone()))
    }

    /// The kind, or a path, or a call.
    fn dynamic(&mut self, kind: Kind) -> Kind {
        match kind {
            Kind::Dynamic(_) | Kind::Path | Kind::Call => return kind,
            Kind::Own(ref name) => {
                self.bound.insert(name.clone());
            }
            _ => {}
        }
        Kind::Dynamic(Box::new(kind))
    }
}

/// The functions that a component may call.
fn callable(catalog: &Catalog) -> impl Iterator<Item = &String> {
    let functions = catalog.functions().iter();
    let functions = functions
        .filter(|(_, it)| it.allowed_callers != FunctionDefinitionAllowedCallers::AgentOnly);
    functions.map(|(name, _)| name)
}

fn standard(reference: &str) -> Option<&str> {
    COMMON_TYPES
        .iter()
        .find_map(|file| reference.strip_prefix(file))
}

fn common_type(name: &str) -> Kind {
    let dynamic = |kind| Kind::Dynamic(Box::new(kind));
    match name {
        "ComponentId" | "Child" => Kind::Text,
        "ChildList" => Kind::Children,
        "DynamicString" => dynamic(Kind::Text),
        "DynamicNumber" => dynamic(Kind::Number),
        "DynamicBoolean" => dynamic(Kind::Boolean),
        "DynamicStringList" => dynamic(Kind::List(Box::new(Kind::Text))),
        "DynamicValue" => dynamic(Kind::Json),
        "AccessibilityAttributes" => Kind::Accessibility,
        "CheckRule" => Kind::Check,
        "Action" => Kind::Action,
        "DataBinding" => Kind::Path,
        "FunctionCall" => Kind::Call,
        _ => Kind::Json,
    }
}

/// The values of a schema that allows only these texts.
fn choices(schema: &Value) -> Option<Vec<&str>> {
    let listed = schema.get("enum").and_then(Value::as_array);
    let listed = listed.map(|choices| choices.iter().collect());
    let choices: Vec<&Value> = listed.or_else(|| Some(vec![schema.get("const")?]))?;
    choices.into_iter().map(Value::as_str).collect()
}

fn says_nothing(schema: &Value) -> bool {
    let silent =
        |keyword: &String| ANNOTATIONS.contains(&keyword.as_str()) || keyword.starts_with("x-");
    *schema == Value::Bool(true) || schema.as_object().is_some_and(|it| it.keys().all(silent))
}

fn reference(schema: &Value) -> Option<&str> {
    schema.get("$ref").and_then(Value::as_str)
}

/// The definition that a schema is, when nothing beside the reference has a member that is always there.
/// [`Members::open`] tells of the others.
fn alias(schema: &Value) -> Option<&str> {
    let more = ["properties", "required", "allOf"];
    if more.iter().any(|keyword| schema.get(keyword).is_some()) {
        return None;
    }
    reference(schema)?.strip_prefix("#/$defs/")
}

/// The schemas of which some hold for a value: each list of them, and the two sides of an `if`.
fn choices_of_members(schema: &Value) -> impl Iterator<Item = Vec<&Value>> {
    let sides: Vec<&Value> = ["then", "else"]
        .iter()
        .filter_map(|it| schema.get(it))
        .collect();
    let lists = alternatives(schema).map(|(_, all)| all.iter().collect());
    lists.chain((!sides.is_empty()).then_some(sides))
}

fn alternatives(schema: &Value) -> impl Iterator<Item = (&'static str, &Vec<Value>)> {
    let of = |keyword| Some((keyword, schema.get(keyword)?.as_array()?));
    ["oneOf", "anyOf"].into_iter().filter_map(of)
}

fn named(name: &str, path: &str) -> Read<String> {
    type_name(name).ok_or_else(|| nameless(path))
}

fn nameless(path: &str) -> CatalogError {
    CatalogError::new(path, "has nothing in its name that a Rust name can hold")
}

fn clash(path: &str, ident: &str, other: &str) -> CatalogError {
    CatalogError::new(
        path,
        format!("gets the Rust name `{ident}`, which {other} has"),
    )
}
