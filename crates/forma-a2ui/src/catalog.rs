//! A catalog document, read once into what a check needs.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use serde::de::DeserializeOwned;
use serde_json::{json, Value};

use crate::evaluator::{words, Compiler, Place, Schemas};
use crate::generated::check::{check, Issue, Kind};
use crate::generated::schema::{CATALOG_DEFINITION, SCHEMA};
use crate::pointer::{is_prototype_key, join, past_limit};
use crate::types::{
    ErrorCode, FunctionDefinitionAllowedCallers, FunctionDefinitionReturnType, Metadata,
};

/// How deep a catalog document may nest.
const MAX_DEPTH: usize = 64;

/// What a component carries for the standard and not for its catalog: the older bare key, and the key.
pub(crate) const ENVELOPE_KEYS: [(&str, &str); 4] = [
    ("catalogId", "@catalogId"),
    ("accessibility", "@accessibility"),
    ("metadata", "@metadata"),
    ("checks", "@checks"),
];

/// Why a catalog document was refused, and where in it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct CatalogError {
    /// A JSON Pointer into the document.
    pub path: String,
    /// What is wrong there.
    pub message: String,
}

impl CatalogError {
    pub(crate) fn new(path: &str, message: impl Into<String>) -> Self {
        Self {
            path: path.to_owned(),
            message: message.into(),
        }
    }

    /// The standard's code for it: always `CATALOG_ERROR`.
    #[must_use]
    pub fn code(&self) -> ErrorCode {
        ErrorCode::CatalogError
    }
}

impl fmt::Display for CatalogError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let place = if self.path.is_empty() {
            "the document"
        } else {
            &self.path
        };
        write!(formatter, "{place} {}", self.message)
    }
}

impl std::error::Error for CatalogError {}

/// A component of a catalog.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub struct ComponentEntry {
    /// The components it may sit in, `Surface` for the top of a surface. `None` allows every one.
    pub allowed_parents: Option<Vec<String>>,
    /// The components it may hold. `None` allows every one.
    pub allowed_children: Option<Vec<String>>,
    /// What the catalog says about it beside its schema.
    pub metadata: Option<Metadata>,
    pub(crate) schema: usize,
    /// The older bare keys that are properties of its own.
    pub(crate) own_keys: Vec<&'static str>,
    /// For each setting that holds an action, the schema of each part of its context in a list, where the
    /// catalog says it: `docs/design/agent-ui/DEFINITION.md`, section 8.
    pub(crate) actions: BTreeMap<String, BTreeMap<String, usize>>,
}

/// A function of a catalog.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub struct FunctionEntry {
    /// The type of what it returns.
    pub return_type: FunctionDefinitionReturnType,
    /// Who may call it.
    pub allowed_callers: FunctionDefinitionAllowedCallers,
    /// Whether it runs only inside a person's gesture.
    pub requires_user_activation: bool,
    pub(crate) schema: usize,
    /// The document gives no schema for a call, so its arguments cannot be judged.
    pub(crate) undescribed: bool,
}

/// A catalog: the components and functions a surface may use, compiled from its JSON Schema document.
///
/// Reading one never touches the network. A reference leads to a leaf definition of the document or
/// to one of the standard's common types, which are part of this crate, or the document is refused.
#[derive(Debug, Clone)]
pub struct Catalog {
    id: String,
    metadata: Option<Metadata>,
    components: BTreeMap<String, ComponentEntry>,
    functions: BTreeMap<String, FunctionEntry>,
    pub(crate) schemas: Schemas,
    /// The document, for whoever reads the types of the settings from it.
    #[cfg(feature = "ssr")]
    pub(crate) document: std::sync::Arc<Value>,
}

impl Catalog {
    /// Reads and compiles a catalog document of protocol version 1.0.
    ///
    /// When the document has `$defs.anyComponent` or `$defs.anyFunction`, only what they list is in
    /// the catalog. A function may leave out its call schema, and then any arguments are accepted.
    ///
    /// # Errors
    ///
    /// The first thing in the document that breaks the standard's rules for catalogs, or that a value
    /// could not be held to: an unknown reference, keyword or format.
    pub fn from_json(document: &Value) -> Result<Self, CatalogError> {
        if let Some(limit) = past_limit(document, MAX_DEPTH) {
            return Err(CatalogError::new(&limit.path, limit.says));
        }
        conforms(document)?;
        version(document)?;

        let leaves = entries(document, "$defs");
        let leaves =
            leaves.filter(|(name, _)| !["anyComponent", "anyFunction"].contains(&name.as_str()));
        let leaves: Vec<_> = leaves.collect();
        for (name, schema) in &leaves {
            let path = join("/$defs", name);
            named(name, &path)?;
            if parts(schema).any(is_component) {
                return Err(CatalogError::new(
                    &path,
                    "defines a component, which belongs under components",
                ));
            }
        }
        let mut compiler = Compiler::new(leaves)?;

        let mut components = BTreeMap::new();
        for (name, schema) in entries(document, "components") {
            let path = join("/components", name);
            components.insert(name.clone(), component(name, schema, &path, &mut compiler)?);
        }
        let mut functions = BTreeMap::new();
        for (name, schema) in entries(document, "functions") {
            let path = join("/functions", name);
            functions.insert(name.clone(), function(name, schema, &path, &mut compiler)?);
        }
        listed(document, "anyComponent", "#/components/", &mut components)?;
        listed(document, "anyFunction", "#/functions/", &mut functions)?;

        Ok(Self {
            id: document["catalogId"]
                .as_str()
                .unwrap_or_default()
                .to_owned(),
            metadata: typed(document, "metadata", "")?,
            components,
            functions,
            schemas: compiler.finish()?,
            #[cfg(feature = "ssr")]
            document: std::sync::Arc::new(document.clone()),
        })
    }

    /// The id a surface, a component or a call names it by.
    #[must_use]
    pub fn id(&self) -> &str {
        &self.id
    }

    /// The catalog's own metadata.
    #[must_use]
    pub fn metadata(&self) -> Option<&Metadata> {
        self.metadata.as_ref()
    }

    /// Its components by name, in the order of their names.
    #[must_use]
    pub fn components(&self) -> &BTreeMap<String, ComponentEntry> {
        &self.components
    }

    /// Its functions by name, in the order of their names.
    #[must_use]
    pub fn functions(&self) -> &BTreeMap<String, FunctionEntry> {
        &self.functions
    }
}

/// Whether a name may stand in a catalog or be an id: a Unicode identifier that no JavaScript object inherits.
pub(crate) fn is_identifier(name: &str) -> bool {
    is_unicode_identifier(name) && !is_prototype_key(name)
}

/// UAX #31, as the standard has it for every name. `__proto__` is one.
pub(crate) fn is_unicode_identifier(name: &str) -> bool {
    let mut characters = name.chars();
    characters
        .next()
        .is_some_and(|first| first == '_' || unicode_ident::is_xid_start(first))
        && characters.all(unicode_ident::is_xid_continue)
}

fn named(name: &str, path: &str) -> Result<(), CatalogError> {
    if is_identifier(name) {
        return Ok(());
    }
    Err(CatalogError::new(
        path,
        "is not a Unicode identifier (UAX #31)",
    ))
}

fn entries<'a>(document: &'a Value, group: &str) -> impl Iterator<Item = (&'a String, &'a Value)> {
    let group = document.get(group).and_then(Value::as_object);
    group.into_iter().flatten()
}

/// The rules of `catalog_definition.json` that the generated table holds.
fn conforms(document: &Value) -> Result<(), CatalogError> {
    let issues = check(SCHEMA, CATALOG_DEFINITION, document);
    match issues.iter().find(|issue| !tolerated(issue)) {
        Some(issue) => Err(CatalogError::new(&issue.path, words(issue))),
        None => Ok(()),
    }
}

/// Upstream's loader cases leave out the unions, and the call schema of a function, which
/// `catalog_definition.json` requires.
fn tolerated(issue: &Issue) -> bool {
    let segments: Vec<&str> = issue.path.split('/').skip(1).collect();
    issue.kind == Kind::Missing
        && matches!(
            segments.as_slice(),
            ["$defs", "anyComponent" | "anyFunction"]
                | ["functions", _, "type" | "properties" | "required"]
        )
}

fn version(document: &Value) -> Result<(), CatalogError> {
    let version = document.get("protocolVersion").and_then(Value::as_str);
    // The standard reads a document that does not say as 0.9.
    let version = version.unwrap_or("0.9");
    let numbers = version.split(['-', '+']).next().unwrap_or_default();
    let mut numbers = numbers.split('.');
    if (numbers.next(), numbers.next()) == (Some("1"), Some("0")) {
        return Ok(());
    }
    let says = "must be 1.0. A document without it is read as 0.9";
    Err(CatalogError::new("/protocolVersion", says))
}

/// A schema and the members of its `allOf`: together they describe one object.
fn parts(schema: &Value) -> impl Iterator<Item = &Value> {
    let all_of = schema.get("allOf").and_then(Value::as_array);
    std::iter::once(schema).chain(all_of.into_iter().flatten())
}

fn constant<'a>(schema: &'a Value, property: &str) -> Option<&'a Value> {
    schema.get("properties")?.get(property)?.get("const")
}

fn is_component(schema: &Value) -> bool {
    constant(schema, "component").is_some()
}

fn component(
    name: &str,
    schema: &Value,
    path: &str,
    compiler: &mut Compiler,
) -> Result<ComponentEntry, CatalogError> {
    named(name, path)?;
    for union in ["oneOf", "anyOf"] {
        if schema.get(union).is_some() {
            return Err(CatalogError::new(
                &join(path, union),
                "is not allowed: a component is one object",
            ));
        }
    }
    let mut constants = parts(schema).filter_map(|part| constant(part, "component"));
    if constants.any(|constant| constant != name) {
        return Err(CatalogError::new(
            path,
            "names another component in its component property",
        ));
    }
    Ok(ComponentEntry {
        allowed_parents: typed(schema, "allowedParents", path)?,
        allowed_children: typed(schema, "allowedChildren", path)?,
        metadata: typed(schema, "metadata", path)?,
        actions: declared_actions(schema, path, compiler)?,
        schema: compiler.add(schema, path, Place::Component)?,
        own_keys: ENVELOPE_KEYS
            .into_iter()
            .filter(|(bare, _)| parts(schema).any(|part| declares(part, bare)))
            .map(|(bare, _)| bare)
            .collect(),
    })
}

/// What `metadata.extensions.dev_getforma_actions` says the context of each action carries: the value of a
/// setting, or a value with a schema of its own. Another version of it is ignored, as an extension is.
fn declared_actions(
    schema: &Value,
    path: &str,
    compiler: &mut Compiler,
) -> Result<BTreeMap<String, BTreeMap<String, usize>>, CatalogError> {
    let path = format!("{path}/metadata/extensions/dev_getforma_actions");
    let declared = schema.pointer("/metadata/extensions/dev_getforma_actions");
    let declared = declared.filter(|declared| declared["version"] == 1);
    let mut actions = BTreeMap::new();
    for (setting, action) in declared.into_iter().flat_map(|it| entries(it, "actions")) {
        let path = join(&format!("{path}/actions"), setting) + "/context";
        let mut context = BTreeMap::new();
        for (part, carried) in entries(action, "context") {
            let path = join(&path, part);
            let schema = match carried.get("setting").and_then(Value::as_str) {
                Some(name) => {
                    let mut own =
                        parts(schema).filter_map(|part| part.get("properties")?.get(name));
                    own.next().ok_or_else(|| {
                        CatalogError::new(&path, "names a setting that the component does not have")
                    })?
                }
                None => carried,
            };
            // As an item of a list, it is held to its schema as any value inside a component is.
            let items = json!({ "type": "array", "items": schema });
            context.insert(part.clone(), compiler.add(&items, &path, Place::Inner)?);
        }
        actions.insert(setting.clone(), context);
    }
    Ok(actions)
}

/// Whether these properties hold a component's own `catalogId`, `metadata`, `accessibility` or `checks`.
///
/// Early 1.0 catalogs wrote the standard's `catalogId` and `metadata` out, beside `id`. Those two are
/// not the component's own.
fn declares(schema: &Value, name: &str) -> bool {
    let Some(properties) = schema.get("properties") else {
        return false;
    };
    let Some(property) = properties.get(name) else {
        return false;
    };
    let written_out = match name {
        "catalogId" => property["type"] == "string",
        "metadata" => {
            let inner = property["properties"].as_object();
            property["type"] == "object"
                && inner.is_some_and(|inner| inner.len() == 1 && inner.contains_key("extensions"))
        }
        _ => false,
    };
    !(written_out && properties.get("id").is_some())
}

fn function(
    name: &str,
    schema: &Value,
    path: &str,
    compiler: &mut Compiler,
) -> Result<FunctionEntry, CatalogError> {
    named(name, path)?;
    if constant(schema, "@call").is_some_and(|constant| constant != name) {
        return Err(CatalogError::new(
            path,
            "names another function in its @call property",
        ));
    }
    if let Some(required) = schema.get("required").and_then(Value::as_array) {
        if !required.iter().any(|name| name == "@call") {
            return Err(CatalogError::new(
                &join(path, "required"),
                "must hold @call",
            ));
        }
    }
    let allowed_callers = typed(schema, "allowedCallers", path)?;
    let entry = FunctionEntry {
        return_type: typed(schema, "returnType", path)?
            .unwrap_or(FunctionDefinitionReturnType::Any),
        allowed_callers: allowed_callers.unwrap_or(FunctionDefinitionAllowedCallers::RendererOnly),
        requires_user_activation: schema["requiresUserActivation"] == true,
        schema: compiler.add(schema, path, Place::Function)?,
        undescribed: schema.get("properties").is_none(),
    };
    let for_renderer = entry.allowed_callers == FunctionDefinitionAllowedCallers::RendererOnly;
    if entry.requires_user_activation && !for_renderer {
        let says = "is only for a function that the renderer alone may call";
        return Err(CatalogError::new(
            &join(path, "requiresUserActivation"),
            says,
        ));
    }
    Ok(entry)
}

/// Keeps only the entries that a union of the document lists.
fn listed<T>(
    document: &Value,
    union: &str,
    prefix: &str,
    entries: &mut BTreeMap<String, T>,
) -> Result<(), CatalogError> {
    let Some(schema) = document.get("$defs").and_then(|defs| defs.get(union)) else {
        return Ok(());
    };
    // A catalog without functions has to say so: the standard requires both unions.
    if *schema == Value::Bool(false) || *schema == json!({ "not": {} }) {
        entries.clear();
        return Ok(());
    }
    let path = join("/$defs", union);
    let Some(members) = schema.get("oneOf").and_then(Value::as_array) else {
        return Err(CatalogError::new(
            &path,
            "must list its members under oneOf",
        ));
    };
    let mut names = BTreeSet::new();
    for (index, member) in members.iter().enumerate() {
        let reference = member.get("$ref").and_then(Value::as_str);
        let name = reference.and_then(|reference| reference.strip_prefix(prefix));
        match name.filter(|name| entries.contains_key(*name)) {
            Some(name) => names.insert(name),
            None => {
                let path = format!("{path}/oneOf/{index}");
                return Err(CatalogError::new(
                    &path,
                    format!("must refer to an entry under {prefix}"),
                ));
            }
        };
    }
    entries.retain(|name, _| names.contains(name.as_str()));
    Ok(())
}

/// Reads a member of the document into its generated type. The check table has accepted it before.
fn typed<T: DeserializeOwned>(
    schema: &Value,
    member: &str,
    path: &str,
) -> Result<Option<T>, CatalogError> {
    let Some(value) = schema.get(member) else {
        return Ok(None);
    };
    let read = serde_json::from_value(value.clone());
    read.map(Some)
        .map_err(|_| CatalogError::new(&join(path, member), "is malformed"))
}
