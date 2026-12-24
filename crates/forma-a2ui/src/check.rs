//! One message, one component or one call, held to the protocol and to the catalog it names.
//!
//! Every check is strict: this crate judges what a server is about to send. What takes the state of
//! a surface to judge is not here: duplicate and missing ids, cycles, who may sit in whom, and
//! `@index` outside a list template.

use std::fmt;
use std::sync::Arc;

use serde_json::{Map, Value};

use crate::catalog::{is_identifier, Catalog, ComponentEntry, ENVELOPE_KEYS};
use crate::evaluator::{words, Outcome, Reference, Steps, MAX_PROBLEMS, NOT_DESCRIBED};
use crate::generated::check::{check, Issue, Kind};
use crate::generated::schema::{AGENT_TO_RENDERER_MESSAGE, COMPONENT, FUNCTION_CALL, SCHEMA};
use crate::pointer::{self, is_prototype_key, join, PointerError};
use crate::types::{ErrorCode, FunctionDefinitionAllowedCallers};

/// How deep a message may nest, counted from the message itself: `a2ui_protocol.md`,
/// `RECURSION_LIMIT_EXCEEDED`.
pub(crate) const MAX_DEPTH: usize = 50;

/// The work one check may take. The largest message a page reads, 1 MiB, needs about a third of it.
const MAX_STEPS: usize = 5_000_000;

const COMPONENT_ENVELOPE: [&str; 5] = [
    "id",
    "component",
    "@catalogId",
    "@accessibility",
    "@metadata",
];
const CALL_ENVELOPE: [&str; 2] = ["@call", "catalogId"];
const MESSAGE_KINDS: [&str; 6] = [
    "createSurface",
    "updateComponents",
    "updateDataModel",
    "deleteSurface",
    "callRendererFunction",
    "agentFunctionResponse",
];

/// One reason a message may not be sent.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Problem {
    /// The standard's code.
    pub code: ErrorCode,
    /// The surface the message is for, empty when it names none.
    pub surface_id: String,
    /// The component it is about, when that has an id.
    pub component_id: Option<String>,
    /// A JSON Pointer from the body of the message, as the standard writes it: `/components/0/text`.
    pub path: String,
    /// One sentence. It holds names and paths, never a value from the data.
    pub message: String,
}

impl fmt::Display for Problem {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

/// The catalogs of a surface, and which of them a component or a call uses when it names none.
#[derive(Debug, Clone, Copy)]
pub struct Scope<'a> {
    catalogs: &'a [Arc<Catalog>],
    default: Option<&'a str>,
}

impl<'a> Scope<'a> {
    /// The catalogs this server holds, and the `catalogId` the surface was created with.
    #[must_use]
    pub fn new(catalogs: &'a [Arc<Catalog>], default: Option<&'a str>) -> Self {
        Self { catalogs, default }
    }

    /// The scope inside a message: a `createSurface` names its own default.
    fn inside(self, kind: &str, body: &'a Value) -> Self {
        match body.get("catalogId") {
            Some(Value::String(id)) if kind == "createSurface" => Self {
                default: Some(id),
                ..self
            },
            _ => self,
        }
    }

    fn find(&self, id: &str) -> Option<&'a Catalog> {
        self.catalogs
            .iter()
            .find(|catalog| catalog.id() == id)
            .map(Arc::as_ref)
    }

    fn entry(&self, catalog: Option<&Value>, component: &Value) -> Option<&'a ComponentEntry> {
        let id = match catalog {
            Some(named) => named.as_str(),
            None => self.default,
        };
        let name = component.get("component")?.as_str()?;
        self.find(id?)?.components().get(name)
    }
}

/// Where the catalog of a component or a call is looked for.
#[derive(Clone, Copy)]
enum Catalogs<'a> {
    Of(Scope<'a>),
    /// One catalog, judged by itself: what names another cannot be judged.
    Alone(&'a Catalog),
}

enum Resolved<'a> {
    Found(&'a Catalog),
    Elsewhere,
    Missing(String),
}

impl<'a> Catalogs<'a> {
    fn resolve(self, named: Option<&str>) -> Resolved<'a> {
        match (self, named) {
            (Self::Alone(catalog), Some(id)) if catalog.id() != id => Resolved::Elsewhere,
            (Self::Alone(catalog), _) => Resolved::Found(catalog),
            (Self::Of(scope), named) => match named.or(scope.default) {
                Some(id) => match scope.find(id) {
                    Some(catalog) => Resolved::Found(catalog),
                    None => {
                        Resolved::Missing(format!("names the catalog {id:?}, which is not here"))
                    }
                },
                None => Resolved::Missing(
                    "names no catalog, and the surface has no default catalogId".to_owned(),
                ),
            },
        }
    }
}

/// Every reason `message` may not be sent on a surface with these catalogs. An empty list lets it go.
///
/// For the two messages about function calls only the protocol's own schema is held.
#[must_use]
pub fn check_message(message: &Value, scope: &Scope<'_>) -> Vec<Problem> {
    let kind = MESSAGE_KINDS
        .into_iter()
        .find(|kind| message.get(kind).is_some());
    let body = kind
        .and_then(|kind| message.get(kind))
        .unwrap_or(&Value::Null);
    let mut found = Found::about(body);
    if let Some(path) = too_deep(message, &mut String::new(), 0) {
        found.add_too_deep(of_body(&path, kind));
        return found.problems;
    }
    for issue in check(SCHEMA, AGENT_TO_RENDERER_MESSAGE, message) {
        found.add_issue(of_body(&issue.path, kind).to_owned(), &issue);
    }
    let Some(kind) = kind else {
        return found.problems;
    };

    if is_prototype_key(&found.surface_id) {
        let code = ErrorCode::ValidationFailed;
        found.add(code, "/surfaceId".to_owned(), "is a prototype key");
    }
    match kind {
        "createSurface" => {
            let scope = scope.inside(kind, body);
            if let Some(id) = body.get("catalogId").and_then(Value::as_str) {
                if let Resolved::Missing(says) = Catalogs::Of(scope).resolve(Some(id)) {
                    found.add(ErrorCode::CatalogNotFound, "/catalogId".to_owned(), says);
                    return found.problems;
                }
            }
            found.data(body.get("dataModel"), "/dataModel");
            found.components(body, Catalogs::Of(scope));
        }
        "updateComponents" => found.components(body, Catalogs::Of(*scope)),
        "updateDataModel" => {
            if let Some(Err(error)) = body.get("path").and_then(Value::as_str).map(pointer::parse) {
                found.add_pointer("/path".to_owned(), error);
            }
            found.data(body.get("value"), "/value");
        }
        _ => {}
    }
    found.problems
}

/// Every reason a component may not be used on a surface with these catalogs, with paths from the
/// component.
#[must_use]
pub fn check_component(component: &Value, scope: &Scope<'_>) -> Vec<Problem> {
    one_component(component, Catalogs::Of(*scope))
}

/// Every reason a call written as `{"@call": ...}` may not stand on a surface with these catalogs,
/// with paths from the call. The calls in its arguments are checked too.
#[must_use]
pub fn check_call(call: &Value, scope: &Scope<'_>) -> Vec<Problem> {
    let mut found = Found::about(&Value::Null);
    if let Some(path) = too_deep(call, &mut String::new(), 0) {
        found.add_too_deep(&path);
        return found.problems;
    }
    if call.get("@call").is_none() {
        found.table(FUNCTION_CALL, call, "");
    }
    found.dynamic(call, "", Catalogs::Of(*scope));
    found.problems
}

impl Catalog {
    /// Holds a component to this catalog by itself. A call that names another catalog is held only to
    /// the rules every call follows, because this catalog cannot judge it.
    #[must_use]
    pub fn check_component(&self, component: &Value) -> Vec<Problem> {
        one_component(component, Catalogs::Alone(self))
    }
}

fn one_component(component: &Value, catalogs: Catalogs<'_>) -> Vec<Problem> {
    let mut found = Found::about(&Value::Null);
    found.component_id = component
        .get("id")
        .and_then(Value::as_str)
        .map(str::to_owned);
    if let Some(path) = too_deep(component, &mut String::new(), 0) {
        found.add_too_deep(&path);
        return found.problems;
    }
    found.table(COMPONENT, component, "");
    found.component(component, "", catalogs);
    found.problems
}

/// The components this one names as its children, found by the types its catalog gives its properties.
/// Empty when the catalog does not have the component.
#[must_use]
pub fn references(component: &Value, scope: &Scope<'_>) -> Vec<Reference> {
    let named = component.get("@catalogId");
    let id = named.map_or(scope.default, Value::as_str);
    let Some(catalog) = id.and_then(|id| scope.find(id)) else {
        return Vec::new();
    };
    if too_deep(component, &mut String::new(), 0).is_some() {
        return Vec::new();
    }
    match scope.entry(named, component) {
        Some(entry) => {
            let mut steps = Steps(MAX_STEPS);
            catalog
                .schemas
                .run(entry.schema, component, &COMPONENT_ENVELOPE, &mut steps)
                .references
        }
        None => Vec::new(),
    }
}

/// Every call written as `{"@call": ...}` in a component, with its JSON Pointer from the component.
/// An outer call comes before the calls in its arguments.
#[must_use]
pub fn nested_calls(component: &Value) -> Vec<(String, &Value)> {
    let mut calls = Vec::new();
    if too_deep(component, &mut String::new(), 0).is_none() {
        walk(component, &mut String::new(), &mut |path, object, value| {
            if object.contains_key("@call") {
                calls.push((path.to_owned(), value));
            }
        });
    }
    calls
}

/// Gives the bare `catalogId`, `metadata`, `accessibility` and `checks` of early 1.0 drafts their
/// present names, on each component whose catalog does not declare a property of that name.
///
/// A component that has both forms is left as it is, and a check then refuses the bare one. Our own
/// messages never need this: it is for reading what another agent wrote.
pub fn read_older_keys(message: &mut Value, scope: &Scope<'_>) {
    let Some(kind) = ["createSurface", "updateComponents"]
        .into_iter()
        .find(|kind| message.get(kind).is_some())
    else {
        return;
    };
    let default = message[kind]
        .get("catalogId")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let scope = match &default {
        Some(id) if kind == "createSurface" => Scope {
            default: Some(id),
            ..*scope
        },
        _ => *scope,
    };
    let Some(components) = message[kind]
        .get_mut("components")
        .and_then(Value::as_array_mut)
    else {
        return;
    };
    for component in components {
        // `catalogId` comes first, read by the default catalog. It then says which catalog reads the others.
        for (bare, key) in ENVELOPE_KEYS {
            let named = component.get("@catalogId").filter(|_| bare != "catalogId");
            let entry = scope.entry(named, component);
            let own = entry.is_some_and(|entry| entry.own_keys.contains(&bare));
            if let (false, Value::Object(object)) = (own, &mut *component) {
                if !object.contains_key(key) {
                    if let Some(value) = object.remove(bare) {
                        object.insert(key.to_owned(), value);
                    }
                }
            }
        }
    }
}

/// The path of the first value past the depth limit.
fn too_deep(value: &Value, path: &mut String, depth: usize) -> Option<String> {
    if depth > MAX_DEPTH {
        return Some(path.clone());
    }
    let length = path.len();
    let mut inside = |name: &str, child: &Value| {
        if !child.is_object() && !child.is_array() && depth < MAX_DEPTH {
            return None;
        }
        pointer::push(path, name);
        let found = too_deep(child, path, depth + 1);
        path.truncate(length);
        found
    };
    match value {
        Value::Array(items) => {
            let mut items = items.iter().enumerate();
            items.find_map(|(index, item)| inside(&index.to_string(), item))
        }
        Value::Object(object) => object.iter().find_map(|(name, child)| inside(name, child)),
        _ => None,
    }
}

/// Visits every object of a component or a call, but not the metadata, which belongs to extensions.
fn walk<'a>(
    value: &'a Value,
    path: &mut String,
    visit: &mut impl FnMut(&str, &'a Map<String, Value>, &'a Value),
) {
    let length = path.len();
    match value {
        Value::Array(items) => {
            for (index, item) in items.iter().enumerate() {
                pointer::push(path, &index.to_string());
                walk(item, path, visit);
                path.truncate(length);
            }
        }
        Value::Object(object) => {
            visit(path, object, value);
            for (name, child) in object {
                if !(length == 0 && name == "@metadata") {
                    pointer::push(path, name);
                    walk(child, path, visit);
                    path.truncate(length);
                }
            }
        }
        _ => {}
    }
}

/// The standard's paths start at the body of a message. What is wrong outside it keeps its own path.
fn of_body<'a>(path: &'a str, kind: Option<&str>) -> &'a str {
    let inside = kind.and_then(|kind| path.strip_prefix('/')?.strip_prefix(kind));
    match inside {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => rest,
        _ => path,
    }
}

/// The problems of one check, at most one for each code and place.
struct Found<'a> {
    problems: Vec<Problem>,
    surface_id: String,
    /// The component every problem is about, when only one is checked.
    component_id: Option<String>,
    body: &'a Value,
    steps: Steps,
}

impl<'a> Found<'a> {
    fn about(body: &'a Value) -> Self {
        let surface_id = body.get("surfaceId").and_then(Value::as_str);
        Self {
            problems: Vec::new(),
            surface_id: surface_id.unwrap_or_default().to_owned(),
            component_id: None,
            body,
            steps: Steps(MAX_STEPS),
        }
    }

    fn add(&mut self, code: ErrorCode, path: String, says: impl AsRef<str>) {
        let known = |problem: &Problem| problem.code == code && problem.path == path;
        if self.problems.len() >= MAX_PROBLEMS || self.problems.iter().any(known) {
            return;
        }
        let place = if path.is_empty() { "this" } else { &path };
        self.problems.push(Problem {
            message: format!("{place} {}", says.as_ref()),
            surface_id: self.surface_id.clone(),
            component_id: self
                .component_id
                .clone()
                .or_else(|| self.component_at(&path)),
            code,
            path,
        });
    }

    fn component_at(&self, path: &str) -> Option<String> {
        let index = path.strip_prefix("/components/")?.split('/').next()?;
        let component = self
            .body
            .get("components")?
            .get(index.parse::<usize>().ok()?)?;
        component.get("id")?.as_str().map(str::to_owned)
    }

    fn add_too_deep(&mut self, path: &str) {
        let says = format!("is nested deeper than {MAX_DEPTH}");
        self.add(ErrorCode::RecursionLimitExceeded, path.to_owned(), says);
    }

    fn add_pointer(&mut self, path: String, error: PointerError) {
        let code = match error {
            PointerError::Syntax => ErrorCode::ValidationFailed,
            PointerError::PrototypeKey => ErrorCode::DataError,
        };
        self.add(code, path, error.to_string());
    }

    fn add_issue(&mut self, path: String, issue: &Issue) {
        let named = path.rsplit('/').next().unwrap_or_default();
        let reserved = named.starts_with('@') && !named.starts_with("@@");
        let about_a_name = match issue.kind {
            Kind::Unknown => true,
            // The value of `@call` breaks a pattern too, but there the key itself is right.
            Kind::Pattern => named != "@call",
            _ => false,
        };
        let code = if reserved && about_a_name {
            ErrorCode::InvalidReservedKey
        } else {
            ErrorCode::ValidationFailed
        };
        self.add(code, path, words(issue));
    }

    fn table(&mut self, at: usize, value: &Value, prefix: &str) {
        for issue in check(SCHEMA, at, value) {
            self.add_issue(format!("{prefix}{}", issue.path), &issue);
        }
    }

    /// Adds what a catalog's schema found. A property nothing describes is a misplaced reserved key
    /// when its name starts with `@`.
    fn outcome(&mut self, outcome: Outcome, prefix: &str) -> Vec<Reference> {
        for (path, says) in outcome.issues {
            let reserved = ENVELOPE_KEYS
                .iter()
                .any(|(_, key)| path.strip_prefix('/') == Some(key));
            let code = if reserved && says == NOT_DESCRIBED {
                ErrorCode::InvalidReservedKey
            } else {
                ErrorCode::ValidationFailed
            };
            self.add(code, format!("{prefix}{path}"), says);
        }
        if self.steps.exhausted() {
            let says = "takes too much work to check";
            self.add(ErrorCode::RecursionLimitExceeded, prefix.to_owned(), says);
        }
        outcome.references
    }

    fn data(&mut self, value: Option<&Value>, at: &str) {
        let mut keys = Vec::new();
        if let Some(value) = value {
            walk(value, &mut at.to_owned(), &mut |path, object, _| {
                for name in object.keys().filter(|name| is_prototype_key(name)) {
                    keys.push(join(path, name));
                }
            });
        }
        for path in keys {
            self.add_pointer(path, PointerError::PrototypeKey);
        }
    }

    fn components(&mut self, body: &Value, catalogs: Catalogs<'_>) {
        let components = body.get("components").and_then(Value::as_array);
        for (index, component) in components.into_iter().flatten().enumerate() {
            self.component(component, &format!("/components/{index}"), catalogs);
        }
    }

    /// Holds a component to its catalog. The envelope has been held to the table before.
    fn component(&mut self, component: &Value, prefix: &str, catalogs: Catalogs<'_>) {
        if component
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(is_prototype_key)
        {
            let says = "is a prototype key";
            self.add(ErrorCode::ValidationFailed, format!("{prefix}/id"), says);
        }
        self.dynamic(component, prefix, catalogs);

        let named = component.get("@catalogId");
        let Some(name) = component.get("component").and_then(Value::as_str) else {
            return;
        };
        if named.is_some_and(|named| !named.is_string()) {
            return;
        }
        match catalogs.resolve(named.and_then(Value::as_str)) {
            Resolved::Elsewhere => {}
            Resolved::Missing(says) => {
                let path = if named.is_some() {
                    format!("{prefix}/@catalogId")
                } else {
                    prefix.to_owned()
                };
                self.add(ErrorCode::CatalogNotFound, path, says);
            }
            Resolved::Found(catalog) => {
                let Some(entry) = catalog.components().get(name) else {
                    let says =
                        format!("names the component {name:?}, which its catalog does not have");
                    return self.add(
                        ErrorCode::ValidationFailed,
                        format!("{prefix}/component"),
                        says,
                    );
                };
                let envelope = &COMPONENT_ENVELOPE;
                let outcome =
                    catalog
                        .schemas
                        .run(entry.schema, component, envelope, &mut self.steps);
                for reference in self.outcome(outcome, prefix) {
                    let Some(path) = reference.template else {
                        continue;
                    };
                    if let Err(error) = pointer::check_binding(&path) {
                        let list = reference.path.trim_end_matches("/componentId");
                        self.add_pointer(format!("{prefix}{list}/path"), error);
                    }
                }
            }
        }
    }

    /// Holds every call and every binding inside a value to the rules it can be judged by before it runs.
    fn dynamic(&mut self, value: &Value, prefix: &str, catalogs: Catalogs<'_>) {
        let mut calls = Vec::new();
        let mut bindings = Vec::new();
        walk(value, &mut String::new(), &mut |path, object, whole| {
            if object.contains_key("@call") {
                calls.push((path.to_owned(), object, whole));
            }
            if let Some(Value::String(bound)) = object.get("@path") {
                bindings.push((path.to_owned(), bound));
            }
        });
        for (path, call, whole) in calls {
            self.call(call, whole, &format!("{prefix}{path}"), catalogs);
        }
        for (path, bound) in bindings {
            if let Err(error) = pointer::check_binding(bound) {
                self.add_pointer(format!("{prefix}{path}/@path"), error);
            }
        }
    }

    fn call(
        &mut self,
        call: &Map<String, Value>,
        whole: &Value,
        prefix: &str,
        catalogs: Catalogs<'_>,
    ) {
        self.table(FUNCTION_CALL, whole, prefix);
        let Some(Value::String(name)) = call.get("@call") else {
            return;
        };
        // A system function belongs to no catalog, and the table knows the only one.
        if name.starts_with('@') {
            return;
        }
        if !is_identifier(name) {
            let says = "is not a Unicode identifier (UAX #31)";
            return self.add(ErrorCode::ValidationFailed, format!("{prefix}/@call"), says);
        }
        for argument in call
            .get("args")
            .and_then(Value::as_object)
            .into_iter()
            .flat_map(Map::keys)
        {
            if !is_identifier(argument) {
                let says = "is not a Unicode identifier (UAX #31)";
                let path = join(&format!("{prefix}/args"), argument);
                self.add(ErrorCode::ValidationFailed, path, says);
            }
        }
        let named = call.get("catalogId");
        if named.is_some_and(|named| !named.is_string()) {
            return;
        }
        match catalogs.resolve(named.and_then(Value::as_str)) {
            Resolved::Elsewhere => {}
            Resolved::Missing(says) => {
                let path = if named.is_some() {
                    format!("{prefix}/catalogId")
                } else {
                    prefix.to_owned()
                };
                self.add(ErrorCode::CatalogNotFound, path, says);
            }
            Resolved::Found(catalog) => {
                let Some(function) = catalog.functions().get(name) else {
                    let says =
                        format!("calls the function {name:?}, which its catalog does not have");
                    return self.add(ErrorCode::ValidationFailed, prefix.to_owned(), says);
                };
                if function.allowed_callers == FunctionDefinitionAllowedCallers::AgentOnly {
                    let says = format!("calls the function {name:?}, which is agentOnly");
                    return self.add(ErrorCode::ValidationFailed, prefix.to_owned(), says);
                }
                let envelope = &CALL_ENVELOPE;
                let outcome =
                    catalog
                        .schemas
                        .run(function.schema, whole, envelope, &mut self.steps);
                self.outcome(outcome, prefix);
            }
        }
    }
}
