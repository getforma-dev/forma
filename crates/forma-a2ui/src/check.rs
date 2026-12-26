//! One message, one component or one call, held to the protocol and to the catalog it names.
//!
//! Every public check is strict: this crate judges what a server is about to send. What takes the
//! state of a surface to judge is in `validate.rs`: duplicate and missing ids, cycles, who may sit in
//! whom, and `@index` outside a list template.

use std::fmt;
use std::sync::Arc;

use serde_json::{Map, Value};

use crate::catalog::{
    is_identifier, is_unicode_identifier, Catalog, ComponentEntry, ENVELOPE_KEYS,
};
use crate::evaluator::{
    about_a_name, is_date_time, words, Outcome, Reference, Steps, MAX_PROBLEMS,
};
use crate::generated::check::{check, Issue, Kind};
use crate::generated::schema::{
    AGENT_TO_RENDERER_MESSAGE, COMPONENT, DATA_BINDING, FUNCTION_CALL, RENDERER_DATA_MODEL,
    RENDERER_TO_AGENT_MESSAGE, SCHEMA,
};
use crate::pointer::{self, is_prototype_key, join, past_limit, Limit, PointerError, MAX_PATH};
use crate::types::{ErrorCode, FunctionDefinitionAllowedCallers};

/// How deep a message may nest, counted from the message itself: `a2ui_protocol.md`,
/// `RECURSION_LIMIT_EXCEEDED`.
pub(crate) const MAX_DEPTH: usize = 50;

/// The work one check may take. A visit to a schema is one step. 9,000 text fields with a call and a check
/// each, 1.7 MB of JSON, take a quarter of it.
const MAX_STEPS: usize = 2_000_000;

const COMPONENT_ENVELOPE: [&str; 5] = [
    "id",
    "component",
    "@catalogId",
    "@accessibility",
    "@metadata",
];
/// The keys with one `@` that a component may have. Whether it takes checks, its catalog says.
const COMPONENT_KEYS: [&str; 4] = ["@catalogId", "@accessibility", "@metadata", "@checks"];
const CALL_ENVELOPE: [&str; 3] = ["@call", "catalogId", "args"];
const MESSAGE_KINDS: [&str; 6] = [
    "createSurface",
    "updateComponents",
    "updateDataModel",
    "deleteSurface",
    "callRendererFunction",
    "agentFunctionResponse",
];

/// The messages of a page.
const ANSWER_KINDS: [&str; 4] = [
    "action",
    "callAgentFunction",
    "rendererFunctionResponse",
    "error",
];
/// A timestamp is kept with an action that counts once. A browser writes 24 bytes.
const MAX_TIMESTAMP: usize = 64;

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
    pub(crate) fn inside(self, kind: &str, body: &'a Value) -> Self {
        match body.get("catalogId") {
            Some(Value::String(id)) if kind == "createSurface" => Self {
                default: Some(id),
                ..self
            },
            _ => self,
        }
    }

    fn find(&self, id: &str) -> Option<&'a Catalog> {
        self.shared(id).map(Arc::as_ref)
    }

    fn shared(&self, id: &str) -> Option<&'a Arc<Catalog>> {
        self.catalogs.iter().find(|catalog| catalog.id() == id)
    }

    /// The catalog of that id, or the default when none is given.
    #[cfg(feature = "eval")]
    pub(crate) fn catalog(&self, id: Option<&str>) -> Option<&'a Catalog> {
        self.find(id.or(self.default)?)
    }

    /// The catalog of a component: the one it names, else the default.
    pub(crate) fn catalog_of(&self, component: &Value) -> Option<&'a Arc<Catalog>> {
        let named = component.get("@catalogId");
        self.shared(named.map_or(self.default, Value::as_str)?)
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
    judge(message, Some(*scope), Newer::default()).problems
}

/// What passes although this version of the standard does not know it, so that a newer 1.x peer still works.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Newer {
    /// A message of an unknown kind.
    pub(crate) messages: bool,
    /// An unknown property outside the components.
    pub(crate) properties: bool,
}

/// What a check of one message found.
pub(crate) struct Judged {
    pub(crate) problems: Vec<Problem>,
    /// The children each component names, by its place in the message. Complete when there is no problem.
    pub(crate) references: Vec<(usize, Vec<Reference>)>,
}

impl From<Found<'_>> for Judged {
    fn from(found: Found<'_>) -> Self {
        Self {
            problems: found.problems,
            references: found.references,
        }
    }
}

/// The one key of a message that says what it is, and what stands under it.
pub(crate) fn operation(message: &Value) -> Option<(&'static str, &Value)> {
    let mut kinds = MESSAGE_KINDS.into_iter();
    kinds.find_map(|kind| Some((kind, message.get(kind)?)))
}

/// Without a scope only the protocol is held: nothing can be said of the components of a surface that is
/// not there.
pub(crate) fn judge(message: &Value, scope: Option<Scope<'_>>, newer: Newer) -> Judged {
    let (kind, body) = operation(message).unzip();
    let body = body.unwrap_or(&Value::Null);
    let mut found = Found::about(body);
    found.surface_id = surface_of(message).unwrap_or_default();
    if let Some(limit) = past_limit(message, MAX_DEPTH) {
        found.add_limit(of_body(&limit.path, kind), &limit);
        return found.into();
    }
    let mut issues = check(SCHEMA, AGENT_TO_RENDERER_MESSAGE, message);
    // A body may hold a `version` too, and its path is the same. The message's own comes first and is kept.
    issues.sort_by_key(|issue| issue.path != "/version");
    for issue in issues {
        let path = of_body(&issue.path, kind);
        let passes = match issue.kind {
            // What this version does not know has its place in `extensions`, so nothing else goes into metadata.
            Kind::Unknown => {
                newer.properties
                    && !["/components/", "/metadata/"]
                        .iter()
                        .any(|closed| path.starts_with(closed))
            }
            Kind::Variant => newer.messages && path.is_empty() && holds_another_key(message),
            _ => false,
        };
        // Where the table stops for too many issues it says so with one of its own, which never passes.
        if !passes {
            found.add_issue(path.to_owned(), &issue);
        }
    }
    let Some(kind) = kind else {
        return found.into();
    };

    found.id(body.get("surfaceId"), "/surfaceId");
    let path = body.get("path").and_then(Value::as_str);
    if let ("updateDataModel", Some(Err(error))) = (kind, path.map(pointer::parse)) {
        // What a path may name is a matter of the data, and without a surface there is none.
        if error == PointerError::Syntax || scope.is_some() {
            found.add_pointer("/path".to_owned(), error);
        }
    }
    let Some(scope) = scope else {
        return found.into();
    };
    match kind {
        "createSurface" => {
            let scope = scope.inside(kind, body);
            if let Some(id) = body.get("catalogId").and_then(Value::as_str) {
                if let Resolved::Missing(says) = Catalogs::Of(scope).resolve(Some(id)) {
                    found.add(ErrorCode::CatalogNotFound, "/catalogId".to_owned(), says);
                    return found.into();
                }
            }
            found.data(body.get("dataModel"), "/dataModel");
            found.components(body, Catalogs::Of(scope));
        }
        "updateComponents" => found.components(body, Catalogs::Of(scope)),
        "updateDataModel" => found.data(body.get("value"), "/value"),
        _ => {}
    }
    found.into()
}

/// Every reason a message of a page is not one of the standard's.
pub(crate) fn judge_answer(message: &Value) -> Vec<Problem> {
    let mut kinds = ANSWER_KINDS.into_iter();
    let (kind, body) = kinds
        .find_map(|kind| Some((kind, message.get(kind)?)))
        .unzip();
    let body = body.unwrap_or(&Value::Null);
    let mut found = Found::about(body);
    if let Some(limit) = past_limit(message, MAX_DEPTH) {
        found.add_limit(of_body(&limit.path, kind), &limit);
        return found.problems;
    }
    for issue in check(SCHEMA, RENDERER_TO_AGENT_MESSAGE, message) {
        found.add_issue(of_body(&issue.path, kind).to_owned(), &issue);
    }
    found.id(body.get("surfaceId"), "/surfaceId");
    if kind == Some("action") {
        found.data(body.get("context"), "/context");
        let timestamp = body.get("timestamp").and_then(Value::as_str);
        if timestamp.is_some_and(|text| text.len() > MAX_TIMESTAMP || !is_date_time(text)) {
            let says = "must be a date and a time";
            found.add(ErrorCode::ValidationFailed, "/timestamp".to_owned(), says);
        }
    }
    found.problems
}

/// Every reason the data models a page returns are not what the standard describes.
pub(crate) fn judge_returned_data(returned: &Value) -> Vec<Problem> {
    let mut found = Found::about(&Value::Null);
    // The two levels around a model are not the model's own.
    if let Some(limit) = past_limit(returned, MAX_DEPTH + 2) {
        found.add_limit(&limit.path, &limit);
        return found.problems;
    }
    found.table(RENDERER_DATA_MODEL, returned, "");
    found.data(returned.get("surfaces"), "/surfaces");
    found.problems
}

/// The surface a message is for, when it names one and only one.
fn surface_of(message: &Value) -> Option<String> {
    let bodies = message.as_object()?.values();
    let mut ids = bodies.filter_map(|body| body.get("surfaceId").filter(|id| id.is_string()));
    let id = ids.next();
    short(id).filter(|_| ids.next().is_none())
}

/// Whether a message without an operation of this version names something else.
fn holds_another_key(message: &Value) -> bool {
    let mut keys = message.as_object().into_iter().flat_map(Map::keys);
    keys.any(|key| key != "version")
}

/// The one error to report for a message, as the page would report it.
///
/// It has the code and the sentence of the first problem. When a component has several, its path is the
/// place that holds them all. `None` for an empty list.
#[must_use]
pub fn refusal_of(problems: &[Problem]) -> Option<Problem> {
    let first = problems.first()?;
    let segments =
        |problem: &Problem| -> Vec<String> { problem.path.split('/').map(str::to_owned).collect() };
    // `/components/0` is three segments, the first one empty.
    let mut place = segments(first);
    let Some([_, list, index]) = place
        .get(..3)
        .and_then(|part| <&[_; 3]>::try_from(part).ok())
    else {
        return Some(first.clone());
    };
    if list != "components" {
        return Some(first.clone());
    }
    let component = [list.clone(), index.clone()];
    for problem in problems {
        let other = segments(problem);
        if other.get(1..3) == Some(component.as_slice()) {
            let shared = place.iter().zip(&other).take_while(|(one, two)| one == two);
            place.truncate(shared.count());
        }
    }
    Some(Problem {
        path: place.join("/"),
        ..first.clone()
    })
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
    if let Some(limit) = past_limit(call, MAX_DEPTH) {
        found.add_limit(&limit.path, &limit);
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

impl Catalog {
    /// Whether a value may be this part of the context of an action, as far as the catalog declares it.
    /// `setting` is the JSON Pointer to the action.
    pub(crate) fn context_fits(
        &self,
        component: &str,
        setting: &str,
        part: &str,
        value: &Value,
    ) -> bool {
        let declared = |entry: &ComponentEntry| {
            let action = entry.actions.get(setting.strip_prefix('/')?)?;
            action.get(part).copied()
        };
        let Some(at) = self.components().get(component).and_then(declared) else {
            return true;
        };
        let mut steps = Steps::new(MAX_STEPS);
        let value = Value::Array(vec![value.clone()]);
        let fits = self.schemas.run(at, &value, &[], &mut steps);
        !steps.exhausted() && fits.issues.is_empty()
    }
}

fn one_component(component: &Value, catalogs: Catalogs<'_>) -> Vec<Problem> {
    let mut found = Found::about(&Value::Null);
    found.component_id = short(component.get("id"));
    if let Some(limit) = past_limit(component, MAX_DEPTH) {
        found.add_limit(&limit.path, &limit);
        return found.problems;
    }
    found.table(COMPONENT, component, "");
    found.component(component, "", catalogs);
    found.problems
}

/// The components this one names as its children, found by the types its catalog gives its properties.
/// Empty when the catalog does not have the component, and for a component that is refused because it is
/// past a limit.
#[must_use]
pub fn references(component: &Value, scope: &Scope<'_>) -> Vec<Reference> {
    read(component, scope).references
}

/// The JSON Pointer to each action of a component, found as [`references`] finds its children.
pub(crate) fn actions(component: &Value, scope: &Scope<'_>) -> Vec<String> {
    read(component, scope).actions
}

fn read(component: &Value, scope: &Scope<'_>) -> Outcome {
    let catalog = scope.catalog_of(component);
    let entry = scope.entry(component.get("@catalogId"), component);
    let (Some(catalog), Some(entry)) = (catalog, entry) else {
        return Outcome::default();
    };
    if past_limit(component, MAX_DEPTH).is_some() {
        return Outcome::default();
    }
    let mut steps = Steps::new(MAX_STEPS);
    let envelope = &COMPONENT_ENVELOPE;
    let outcome = catalog
        .schemas
        .run(entry.schema, component, envelope, &mut steps);
    if steps.exhausted() {
        return Outcome::default();
    }
    outcome
}

/// Every call written as `{"@call": ...}` in a component, with its JSON Pointer from the component.
/// An outer call comes before the calls in its arguments.
#[must_use]
pub fn nested_calls(component: &Value) -> Vec<(String, &Value)> {
    let mut calls = Vec::new();
    if past_limit(component, MAX_DEPTH).is_none() {
        walk(component, &mut String::new(), &mut |path, object, value| {
            if object.contains_key("@call") {
                calls.push((path.to_owned(), value));
            }
        });
    }
    calls
}

/// Whether a binding or a call is anywhere in a value, which has passed the depth cap.
pub(crate) fn holds_binding(value: &Value) -> bool {
    match value {
        Value::Array(items) => items.iter().any(holds_binding),
        Value::Object(object) => {
            object.contains_key("@path")
                || object.contains_key("@call")
                || object.values().any(holds_binding)
        }
        _ => false,
    }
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

/// An id to repeat in every problem. One past the limit is a problem itself.
fn short(id: Option<&Value>) -> Option<String> {
    let id = id?.as_str()?;
    (id.len() <= MAX_PATH).then(|| id.to_owned())
}

/// The standard's paths start at the body of a message. What is wrong outside it keeps its own path.
fn of_body<'a>(path: &'a str, kind: Option<&str>) -> &'a str {
    let inside = kind.and_then(|kind| path.strip_prefix('/')?.strip_prefix(kind));
    match inside {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => rest,
        _ => path,
    }
}

/// A property whose name starts with one `@` and stands where the standard has no such key has a code
/// of its own.
fn code_of(path: &str, about_a_name: bool) -> ErrorCode {
    let name = path.rsplit('/').next().unwrap_or_default();
    if about_a_name && name.starts_with('@') && !name.starts_with("@@") {
        ErrorCode::InvalidReservedKey
    } else {
        ErrorCode::ValidationFailed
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
    references: Vec<(usize, Vec<Reference>)>,
}

impl<'a> Found<'a> {
    fn about(body: &'a Value) -> Self {
        Self {
            problems: Vec::new(),
            surface_id: short(body.get("surfaceId")).unwrap_or_default(),
            component_id: None,
            body,
            steps: Steps::new(MAX_STEPS),
            references: Vec::new(),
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
        short(component.get("id"))
    }

    fn add_limit(&mut self, path: &str, limit: &Limit) {
        let code = if limit.deep {
            ErrorCode::RecursionLimitExceeded
        } else {
            ErrorCode::ValidationFailed
        };
        self.add(code, path.to_owned(), &limit.says);
    }

    /// Whether more checking would add nothing: the report is full, or the work is used up.
    fn done(&self) -> bool {
        self.problems.len() >= MAX_PROBLEMS || self.steps.exhausted()
    }

    /// What the table does not hold an id to.
    fn id(&mut self, id: Option<&Value>, path: &str) {
        let Some(Value::String(id)) = id else { return };
        let code = ErrorCode::ValidationFailed;
        if is_prototype_key(id) {
            self.add(code, path.to_owned(), "is a prototype key");
        } else if id.len() > MAX_PATH {
            let says = format!("is longer than {MAX_PATH} bytes");
            self.add(code, path.to_owned(), says);
        }
    }

    fn add_pointer(&mut self, path: String, error: PointerError) {
        let code = match error {
            PointerError::Syntax => ErrorCode::ValidationFailed,
            PointerError::PrototypeKey => ErrorCode::DataError,
        };
        self.add(code, path, error.to_string());
    }

    fn add_issue(&mut self, path: String, issue: &Issue) {
        self.add(code_of(&path, about_a_name(issue)), path, words(issue));
    }

    fn table(&mut self, at: usize, value: &Value, prefix: &str) {
        for issue in check(SCHEMA, at, value) {
            self.add_issue(format!("{prefix}{}", issue.path), &issue);
        }
    }

    /// Adds what a catalog's schema found, and gives back the references.
    fn outcome(&mut self, outcome: Outcome, prefix: &str) -> Vec<Reference> {
        if self.steps.exhausted() {
            let says = "takes too much work to check";
            self.add(ErrorCode::RecursionLimitExceeded, prefix.to_owned(), says);
            return Vec::new();
        }
        for finding in outcome.issues {
            let path = format!("{prefix}{}", finding.path);
            self.add(code_of(&path, finding.names), path, finding.says);
        }
        outcome.references
    }

    fn data(&mut self, value: Option<&Value>, at: &str) {
        let Some(value) = value else { return };
        walk(value, &mut at.to_owned(), &mut |path, object, _| {
            for name in object.keys().filter(|name| is_prototype_key(name)) {
                self.add_pointer(join(path, name), PointerError::PrototypeKey);
            }
        });
    }

    fn components(&mut self, body: &Value, catalogs: Catalogs<'_>) {
        let components = body.get("components").and_then(Value::as_array);
        for (index, component) in components.into_iter().flatten().enumerate() {
            if self.done() {
                return;
            }
            let references = self.component(component, &format!("/components/{index}"), catalogs);
            self.references.push((index, references));
        }
    }

    /// Holds a component to its catalog, and gives back the children it names. The envelope has been held
    /// to the table before.
    fn component(
        &mut self,
        component: &Value,
        prefix: &str,
        catalogs: Catalogs<'_>,
    ) -> Vec<Reference> {
        self.id(component.get("id"), &format!("{prefix}/id"));
        let references = self.settings(component, prefix, catalogs);
        if let Value::Object(object) = component {
            self.reserved(object, prefix, &COMPONENT_KEYS);
            for (name, value) in object.iter().filter(|(name, _)| *name != "@metadata") {
                self.dynamic(value, &join(prefix, name), catalogs);
            }
        }
        references
    }

    /// Holds the settings of a component to the schema its catalog gives them.
    fn settings(
        &mut self,
        component: &Value,
        prefix: &str,
        catalogs: Catalogs<'_>,
    ) -> Vec<Reference> {
        let named = component.get("@catalogId");
        let Some(name) = component.get("component").and_then(Value::as_str) else {
            return Vec::new();
        };
        if named.is_some_and(|named| !named.is_string()) {
            return Vec::new();
        }
        let catalog = match catalogs.resolve(named.and_then(Value::as_str)) {
            Resolved::Found(catalog) => catalog,
            Resolved::Elsewhere => return Vec::new(),
            Resolved::Missing(says) => {
                let path = if named.is_some() {
                    format!("{prefix}/@catalogId")
                } else {
                    prefix.to_owned()
                };
                self.add(ErrorCode::CatalogNotFound, path, says);
                return Vec::new();
            }
        };
        let Some(entry) = catalog.components().get(name) else {
            let says = format!("names the component {name:?}, which its catalog does not have");
            let path = format!("{prefix}/component");
            self.add(ErrorCode::ValidationFailed, path, says);
            return Vec::new();
        };
        let envelope = &COMPONENT_ENVELOPE;
        let outcome = catalog
            .schemas
            .run(entry.schema, component, envelope, &mut self.steps);
        let references = self.outcome(outcome, prefix);
        for reference in &references {
            let list = reference.path.trim_end_matches("/componentId");
            let path = reference.template.as_deref();
            if let Some(Err(error)) = path.map(pointer::check_binding) {
                self.add_pointer(format!("{prefix}{list}/path"), error);
            }
        }
        references
    }

    /// Holds every call, binding and reserved key in a value, itself included, to the rules it can be
    /// judged by before it runs.
    fn dynamic(&mut self, value: &Value, prefix: &str, catalogs: Catalogs<'_>) {
        walk(value, &mut String::new(), &mut |path, object, whole| {
            if self.done() {
                return;
            }
            let place = || format!("{prefix}{path}");
            if object.contains_key("@call") {
                self.call(object, whole, &place(), catalogs);
            } else if object.contains_key("@path") {
                let place = place();
                // Where the catalog has said that a binding is wrong, its members add nothing.
                if !self.problems.iter().any(|problem| problem.path == place) {
                    self.table(DATA_BINDING, whole, &place);
                }
            }
            if let Some(Value::String(bound)) = object.get("@path") {
                if let Err(error) = pointer::check_binding(bound) {
                    self.add_pointer(format!("{prefix}{path}/@path"), error);
                }
            }
            self.reserved(object, &place(), &["@call", "@path"]);
        });
    }

    /// Refuses the keys that start with one `@` and are not the standard's own for this place.
    fn reserved(&mut self, object: &Map<String, Value>, place: &str, known: &[&str]) {
        for name in object.keys() {
            let kept = name.starts_with('@') && !name.starts_with("@@");
            if kept && !known.contains(&name.as_str()) {
                let says = format!("is a reserved key. Write \"@{name}\" for data");
                self.add(ErrorCode::InvalidReservedKey, join(place, name), says);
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
            // A page keeps an argument named `__proto__` as an ordinary member, and so does this crate.
            if !is_unicode_identifier(argument) {
                let says = "is not a Unicode identifier (UAX #31)";
                let path = join(&format!("{prefix}/args"), argument);
                // `@call` has its place in a call, so it is only a name that does not fit here.
                self.add(code_of(&path, argument != "@call"), path, says);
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
                // `args` is a property like any other, unless the catalog does not describe the call at all.
                let known = if function.undescribed { 3 } else { 2 };
                let envelope = CALL_ENVELOPE.get(..known).unwrap_or_default();
                let outcome =
                    catalog
                        .schemas
                        .run(function.schema, whole, envelope, &mut self.steps);
                self.outcome(outcome, prefix);
            }
        }
    }
}
