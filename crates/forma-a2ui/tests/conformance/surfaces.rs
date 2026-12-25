//! Cases that send messages to surfaces: `validate`, `process_messages` and `renderer_state_turns`.

use std::sync::Arc;

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{
    read_older_keys, refusal_of, Catalog, Problem, Scope, SurfaceState, ValidationConfig, Validator,
};
use serde_json::{json, Map, Value};

use crate::catalogs::load;
use crate::run::Verdict;
use crate::suites::{only_keys, upstream, Case, Rules};

pub(crate) type Fields = Map<String, Value>;

const BASIC: &str = "catalogs/basic/v1/catalog.json";
/// Upstream does not vendor the Basic Catalog of 0.9, and its case only wants a catalog of another
/// version. This crate loads none, so a server cannot have it.
const NOT_VENDORED: &str = "catalogs/basic/v0_9/catalog.json";

/// Cases that a refusal for another cause would satisfy, because upstream gives them no path. In each
/// the component names its catalog, and it is a call inside it that cannot be resolved.
const REFUSES_THE_CALL: [&str; 4] = [
    "test_v10_function_call_without_catalog_id_on_surface_without_default_errors",
    "test_v10_nested_call_in_args_on_surface_without_default_errors",
    "test_v10_call_in_index_args_on_surface_without_default_errors",
    "test_v10_call_without_catalog_id_on_surface_without_default_errors_without_strict_mode",
];

/// Upstream's wording for an error, where the case gives nothing else, and this crate's for the same cause.
const CAUSES: [(&str, &str); 14] = [
    ("Missing required version field", "/version is required"),
    (
        "Unsupported protocol version 'v99.0'",
        "/version must be \"1.0\"",
    ),
    (
        "Message contains multiple conflicting update actions",
        "this has more than one of",
    ),
    (
        "action 'beginRendering' is not supported in protocol version 1.0",
        "this must be, or have, one of",
    ),
    ("surfaceId must be a string", "/surfaceId must be string"),
    (
        "Global recursion limit exceeded",
        "is nested deeper than 50",
    ),
    ("Invalid path syntax", "is not a JSON Pointer"),
    ("Catalog not found", "names the catalog \"\""),
    (
        "Catalog not found: missing-catalog",
        "names the catalog \"missing-catalog\"",
    ),
    (
        "Unrecognized function 'notAFunction'",
        "calls the function \"notAFunction\"",
    ),
    (
        "Unrecognized function 'shout'",
        "calls the function \"shout\"",
    ),
    ("'Badge'", "names the component \"Badge\""),
    (
        "valid UAX #31 identifier",
        "/text/@call must be a function name",
    ),
    ("@foo", "/text/@call must be a function name"),
];

/// Upstream's language-neutral categories. Its harness guide makes integrity and recursion failures
/// kinds of validation failure.
fn codes(category: &str) -> Result<&'static [ErrorCode], String> {
    Ok(match category {
        "DataError" => &[ErrorCode::DataError],
        "CatalogError" => &[ErrorCode::CatalogNotFound],
        "RecursionError" => &[ErrorCode::RecursionLimitExceeded],
        "IntegrityError" => &[ErrorCode::IntegrityError, ErrorCode::RecursionLimitExceeded],
        "ValidationError" => &[
            ErrorCode::ValidationFailed,
            ErrorCode::UnallowedParent,
            ErrorCode::UnallowedChild,
            ErrorCode::InvalidReservedKey,
            ErrorCode::IntegrityError,
            ErrorCode::RecursionLimitExceeded,
        ],
        other => return Err(format!("the harness knows no error category {other:?}")),
    })
}

fn list<'a>(fields: &'a Fields, key: &str) -> &'a [Value] {
    let value = fields.get(key).and_then(Value::as_array);
    value.map(Vec::as_slice).unwrap_or_default()
}

fn object<'a>(value: &'a Value, what: &str) -> Result<&'a Fields, String> {
    value
        .as_object()
        .ok_or_else(|| format!("{what} is no object"))
}

/// `composition_constraints.yaml` writes the common type `ChildList` as if each of its catalogs had it
/// under `$defs`. No catalog there does, and a published one refers to `common_types.json`. So the
/// harness reads the reference as one to that file. The vendored suite stays as it is.
fn common_child_lists(value: &mut Value) {
    match value {
        Value::String(text) if text == "#/$defs/ChildList" => {
            *text = "common_types.json#/$defs/ChildList".to_owned();
        }
        Value::Array(items) => items.iter_mut().for_each(common_child_lists),
        Value::Object(object) => object.values_mut().for_each(common_child_lists),
        _ => {}
    }
}

fn catalog(document: &Value) -> Result<Arc<Catalog>, String> {
    let mut document = document.clone();
    if document["$defs"].get("ChildList").is_none() {
        common_child_lists(&mut document);
    }
    let loaded = load(&document).map_err(|error| format!("{}: {error}", document["catalogId"]))?;
    Ok(Arc::new(loaded))
}

/// Every catalog id that a `createSurface` in a case names.
fn ids_in(value: &Value, ids: &mut Vec<String>) {
    if let Some(id) = value["createSurface"]["catalogId"].as_str() {
        ids.push(id.to_owned());
    }
    match value {
        Value::Array(items) => items.iter().for_each(|item| ids_in(item, ids)),
        Value::Object(object) => object.values().for_each(|item| ids_in(item, ids)),
        _ => {}
    }
}

/// What the case declares. A `createSurface` that names an id nobody declared gets the Basic Catalog
/// under that id, because upstream writes placeholders there, unless the case is about a catalog that is
/// not found.
pub(crate) fn catalogs(case: &Case) -> Result<Vec<Arc<Catalog>>, String> {
    let mut catalogs: Vec<Arc<Catalog>> = Vec::new();
    for path in list(&case.fields, "catalogPaths") {
        match path.as_str().ok_or("a catalog path is no text")? {
            NOT_VENDORED => {}
            path => catalogs.push(catalog(&upstream(path))?),
        }
    }
    let one = case.fields.get("catalog").into_iter();
    for declared in one.chain(list(&case.fields, "catalogs")) {
        let document = match declared {
            Value::String(path) => upstream(&format!("conformance/{path}")),
            document => {
                let mut document = object(document, "a catalog")?.clone();
                if let Some(Value::Object(schema)) = document.remove("catalogSchema") {
                    document.extend(schema);
                }
                Value::Object(document)
            }
        };
        // Some cases say only which version they are for.
        if document.get("catalogId").is_none() {
            only_keys(object(&document, "a catalog")?, &["protocolVersion"])?;
            continue;
        }
        match document.get("protocolVersion").and_then(Value::as_str) {
            None | Some("1.0" | "v1.0") => catalogs.push(catalog(&document)?),
            // The page has a catalog of another version. Here none can be loaded.
            Some(_) => {
                if catalog(&document).is_ok() {
                    return Err("a catalog of another version was loaded".to_owned());
                }
            }
        }
    }

    let steps = list(&case.fields, "steps");
    let errors = steps.iter().map(|step| &step["expectError"]["category"]);
    let own = case
        .fields
        .get("expectError")
        .map(|error| &error["category"]);
    if !errors.chain(own).any(|category| category == "CatalogError") {
        let mut ids = Vec::new();
        ids_in(&Value::Object(case.fields.clone()), &mut ids);
        for id in ids {
            if !catalogs.iter().any(|catalog| catalog.id() == id) {
                let mut basic = upstream(BASIC);
                basic["catalogId"] = json!(id);
                catalogs.push(catalog(&basic)?);
            }
        }
    }
    Ok(catalogs)
}

/// The settings of a step. The run is closed after it, unless the case leaves it open or has settings of
/// its own: those are for the tree after every message, and a rule they leave out is strict.
struct Settings {
    config: ValidationConfig,
    closes: bool,
}

fn settings(rules: Rules, own: Option<&Value>) -> Result<Settings, String> {
    if let Some(own) = own {
        let own = object(own, "validationConfig")?;
        only_keys(own, &["allowDanglingReferences", "allowOrphanComponents"])?;
        let is = |key: &str| own.get(key) == Some(&Value::Bool(true));
        let mut config = ValidationConfig::strict();
        config.allow_dangling_references = is("allowDanglingReferences");
        config.allow_orphan_components = is("allowOrphanComponents");
        return Ok(Settings {
            config,
            closes: false,
        });
    }
    match rules {
        Rules::None => Err("the case has no rules".to_owned()),
        rules => Ok(Settings {
            config: ValidationConfig::outgoing(),
            closes: rules == Rules::Strict,
        }),
    }
}

/// What went wrong in a step.
enum Errors {
    /// One for each refused message.
    Refused(Vec<Problem>),
    /// What the end of the run found.
    Open(Vec<Problem>),
}

impl Errors {
    fn all(&self) -> &[Problem] {
        match self {
            Self::Refused(errors) | Self::Open(errors) => errors,
        }
    }
}

/// A message as it is checked: with the older keys of its components read.
pub(crate) fn as_read(validator: &Validator, catalogs: &[Arc<Catalog>], message: &Value) -> Value {
    let mut message = message.clone();
    let id = message["updateComponents"]["surfaceId"].as_str();
    let surface = id.and_then(|id| validator.surface(id));
    let default = surface.and_then(SurfaceState::catalog_id);
    read_older_keys(&mut message, &Scope::new(catalogs, default));
    message
}

/// Sends the messages of one step, and closes the run if none was refused.
fn send(
    validator: &mut Validator,
    catalogs: &[Arc<Catalog>],
    messages: &Value,
    closes: bool,
) -> Errors {
    let mut errors = Vec::new();
    for message in each(messages) {
        let message = as_read(validator, catalogs, message);
        if let Err(problems) = validator.check(&message) {
            errors.push(refusal_of(&problems).expect("a refusal has a reason"));
        }
    }
    if !closes || !errors.is_empty() {
        return Errors::Refused(errors);
    }
    let ids: Vec<String> = validator.surface_ids().map(str::to_owned).collect();
    let open = ids.iter().filter_map(|id| validator.complete(id).err());
    Errors::Open(open.flatten().collect())
}

/// A refusal must be the only one: a second one means that something else is wrong too. The end of a run
/// names every component that is left open, and the expected error is one of them.
fn expect_error(case: &Case, expected: &Value, errors: &Errors) -> Result<(), String> {
    match errors {
        Errors::Refused(errors) if errors.len() == 1 => expect_one(case, expected, &errors[0]),
        Errors::Open(errors) if !errors.is_empty() => {
            let all = errors.iter().map(|error| expect_one(case, expected, error));
            let wrong: Vec<String> = all.filter_map(Result::err).collect();
            if wrong.len() < errors.len() {
                Ok(())
            } else {
                Err(wrong.join("\n"))
            }
        }
        _ => Err(format!("expected one error, got {:?}", errors.all())),
    }
}

fn expect_one(case: &Case, expected: &Value, error: &Problem) -> Result<(), String> {
    let wrong = |what: &str| Err(format!("{what}: expected {expected}, got {error:?}"));
    let text = Value::Object(Map::from_iter([("message".to_owned(), expected.clone())]));
    let expected = if expected.is_string() {
        &text
    } else {
        expected
    };
    let fields = object(expected, "an expected error")?;
    let known = [
        "category",
        "code",
        "path",
        "surfaceId",
        "message",
        "details",
        "rendererError",
    ];
    only_keys(fields, &known)?;
    let sent = &expected["rendererError"];
    if let Some(sent) = sent.as_object() {
        only_keys(sent, &["version", "error"])?;
        only_keys(
            object(&sent["error"], "a renderer error")?,
            &["code", "surfaceId", "path", "message"],
        )?;
    }

    let mut pinned = false;
    if let Some(category) = fields.get("category").and_then(Value::as_str) {
        if !codes(category)?.contains(&error.code) {
            return wrong("the category");
        }
        // Nothing but the kind is given. In the mirror's cases a surface or a child is not there. In all
        // others that must not pass for a value that is wrong.
        let bare = category == "ValidationError" && fields.keys().all(|key| key == "category");
        let absent = error.code == ErrorCode::IntegrityError;
        let deep = error.code == ErrorCode::RecursionLimitExceeded;
        if bare && (deep || absent != case.fields.contains_key("turns")) {
            return wrong("another cause");
        }
    }
    for place in [expected, &sent["error"]] {
        if let Some(code) = place.get("code") {
            pinned = true;
            if json!(error.code) != *code {
                return wrong("the code");
            }
        }
        if let Some(path) = place.get("path") {
            pinned = true;
            if error.path != *path {
                return wrong("the path");
            }
        }
        if place
            .get("surfaceId")
            .is_some_and(|id| error.surface_id != *id)
        {
            return wrong("the surface");
        }
    }
    let message = fields.get("message").and_then(Value::as_str);
    if let Some(message) = message.filter(|_| !pinned) {
        let ours = CAUSES.iter().find(|(upstream, _)| *upstream == message);
        let ours = ours.is_some_and(|(_, ours)| error.message.contains(ours));
        if !error.message.contains(message) && !ours {
            return wrong("the cause");
        }
    }
    let into_component = |path: &str| path.matches('/').count() > 2;
    if REFUSES_THE_CALL.contains(&case.name.as_str()) && !into_component(&error.path) {
        return wrong("the call is refused, not the component");
    }
    Ok(())
}

/// Compares some properties of a component as it was sent. `null` stands for one that is not there.
fn expect_component(surface: &SurfaceState, id: &str, expected: &Value) -> Result<(), String> {
    let component = surface.component(id).ok_or(format!("no component {id}"))?;
    for (name, value) in object(expected, "an expected component")? {
        if component.get(name).unwrap_or(&Value::Null) != value {
            return Err(format!("component {id}, {name}: {component}, not {value}"));
        }
    }
    Ok(())
}

/// A list, or in a mirror of the page, names every component of a surface.
fn expect_ids(surface: &SurfaceState, mut expected: Vec<&str>) -> Result<(), String> {
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable();
    expected.sort_unstable();
    if ids == expected {
        Ok(())
    } else {
        Err(format!("the components are {ids:?}, not {expected:?}"))
    }
}

fn expect_surfaces(expected: &Value, validator: &Validator) -> Result<(), String> {
    only_keys(object(expected, "expect")?, &["surfaces"])?;
    for (id, expected) in object(&expected["surfaces"], "expect.surfaces")? {
        // `sendDataModel` and `metadata` tell the page something. They judge no message, so they are not held.
        let known = [
            "exists",
            "sendDataModel",
            "dataModel",
            "metadata",
            "components",
        ];
        only_keys(object(expected, "an expected surface")?, &known)?;
        let surface = validator.surface(id);
        let exists = expected.get("exists").is_none_or(|exists| *exists == true);
        if surface.is_some() != exists {
            return Err(format!("surface {id}: exists is not {exists}"));
        }
        let Some(surface) = surface else { continue };
        if let Some(data) = expected.get("dataModel") {
            if surface.data() != *data {
                return Err(format!("surface {id}: {}, not {data}", surface.data()));
            }
        }
        match expected.get("components") {
            Some(Value::Array(components)) => {
                let ids = components.iter().filter_map(|it| it["id"].as_str());
                expect_ids(surface, ids.collect())?;
                for component in components {
                    let id = component["id"].as_str().ok_or("a component has no id")?;
                    expect_component(surface, id, component)?;
                }
            }
            Some(components) => {
                for (id, component) in object(components, "components")? {
                    expect_component(surface, id, component)?;
                }
            }
            None => {}
        }
    }
    Ok(())
}

/// A component that names a catalog by the older bare `catalogId` belongs to that catalog, and does not
/// keep the key as a property. Where the case expects the component to have it, its schema declares one.
fn expect_routes(messages: &Value, expected: &Value, validator: &Validator) -> Result<(), String> {
    for message in each(messages) {
        let body = message.get("updateComponents");
        let Some(body) = body.or_else(|| message.get("createSurface")) else {
            continue;
        };
        let surface_id = body["surfaceId"].as_str().unwrap_or_default();
        let held = &expected["surfaces"][surface_id]["components"];
        for component in list(object(body, "a body")?, "components") {
            let id = component["id"].as_str().unwrap_or_default();
            let mut own = held.as_array().into_iter().flatten();
            let own = own
                .find(|it| it["id"] == id)
                .or_else(|| held.get(id))
                .is_some_and(|it| it.get("catalogId").is_some());
            let Some(named) = component.get("catalogId").filter(|_| !own) else {
                continue;
            };
            let surface = validator.surface(surface_id);
            let stored = surface.and_then(|surface| surface.component(id));
            let stored = stored.ok_or(format!("component {id} was not stored"))?;
            if stored.get("@catalogId") != Some(named) || stored.get("catalogId").is_some() {
                return Err(format!("component {id} is not in {named}: {stored}"));
            }
        }
    }
    Ok(())
}

/// The calls of a case that sends messages, each with its messages and what it expects.
pub(crate) fn calls(case: &Case) -> Result<Vec<Fields>, String> {
    let steps = list(&case.fields, "steps").iter();
    let mut calls: Vec<Fields> = steps
        .map(|step| object(step, "a step").cloned())
        .collect::<Result<_, _>>()?;
    // What stands at the top of a case is a step of its own if there are messages, else the end of the last one.
    if ["messages", "payload"]
        .iter()
        .any(|key| case.fields.contains_key(*key))
    {
        calls.push(Fields::new());
    }
    let last = calls.last_mut().ok_or("the case sends nothing")?;
    for key in ["messages", "payload", "expect", "expectError"] {
        if let Some(value) = case.fields.get(key) {
            last.insert(key.to_owned(), value.clone());
        }
    }
    Ok(calls)
}

/// The messages of one call: a list, or one.
pub(crate) fn each(messages: &Value) -> &[Value] {
    messages
        .as_array()
        .map_or(std::slice::from_ref(messages), Vec::as_slice)
}

/// The messages of one turn of `renderer_state.yaml`.
pub(crate) fn turn_messages(turn: &Value) -> Result<Value, String> {
    match (turn.get("payload"), turn.get("response")) {
        (Some(payload), None) => Ok(payload.clone()),
        (None, Some(Value::String(text))) if turn["format"] == "direct_json" => {
            let inside = text.split_once("<a2ui-json>").ok_or("no tag")?.1;
            let inside = inside.split_once("</a2ui-json>").ok_or("no end tag")?.0;
            serde_json::from_str(inside).map_err(|error| error.to_string())
        }
        _ => Err("the harness does not know this turn".to_owned()),
    }
}

pub(crate) fn messages(case: &Case) -> Verdict {
    let known = [
        "name",
        "features",
        "description",
        "action",
        "protocolVersion",
        "strictMode",
        "catalog",
        "catalogs",
        "catalogPaths",
        "messages",
        "payload",
        "steps",
        "expect",
        "expectError",
        "validationConfig",
    ];
    only_keys(&case.fields, &known)?;
    let calls = calls(case)?;

    let catalogs = catalogs(case)?;
    let Settings { config, closes } = settings(case.rules, case.fields.get("validationConfig"))?;
    let mut validator = Validator::new(catalogs.clone(), config);
    for (index, call) in calls.iter().enumerate() {
        only_keys(call, &["messages", "payload", "expect", "expectError"])?;
        let messages = call.get("messages").or_else(|| call.get("payload"));
        let messages = messages.ok_or(format!("step {index} sends nothing"))?;
        let errors = send(&mut validator, &catalogs, messages, closes);
        let expected = call.get("expect");
        let outcome = match call.get("expectError") {
            Some(error) => expect_error(case, error, &errors),
            None if errors.all().is_empty() => {
                expect_routes(messages, expected.unwrap_or(&Value::Null), &validator)
            }
            None => Err(format!("no error was expected: {:?}", errors.all())),
        };
        let outcome = outcome.and_then(|()| match expected {
            Some(expected) => expect_surfaces(expected, &validator),
            None => Ok(()),
        });
        outcome.map_err(|reason| format!("step {index}: {reason}"))?;
    }
    Ok(())
}

/// Each turn is one run whose messages stand or fall together.
pub(crate) fn turns(case: &Case) -> Verdict {
    only_keys(
        &case.fields,
        &["name", "description", "action", "catalogs", "turns"],
    )?;
    let catalogs = catalogs(case)?;
    let mut validator = Validator::new(catalogs.clone(), ValidationConfig::outgoing());
    for (index, turn) in list(&case.fields, "turns").iter().enumerate() {
        let known = [
            "format",
            "response",
            "payload",
            "expect_surfaces",
            "expect_error",
        ];
        only_keys(object(turn, "a turn")?, &known)?;
        let messages = turn_messages(turn)?;
        let before = validator.clone();
        let errors = send(&mut validator, &catalogs, &messages, true);
        let outcome = match (turn.get("expect_error"), turn.get("expect_surfaces")) {
            (Some(expected), None) => {
                validator = before;
                expect_error(case, expected, &errors)
            }
            (None, Some(_)) if !errors.all().is_empty() => {
                Err(format!("no error was expected: {:?}", errors.all()))
            }
            (None, Some(expected)) => expect_mirror(expected, &validator),
            _ => Err("a turn expects one thing".to_owned()),
        };
        outcome.map_err(|reason| format!("turn {index}: {reason}"))?;
    }
    Ok(())
}

/// Every surface, with every component, and its data where the turn gives it.
fn expect_mirror(expected: &Value, validator: &Validator) -> Result<(), String> {
    let expected = object(expected, "expect_surfaces")?;
    let ids: Vec<&str> = validator.surface_ids().collect();
    let mut known: Vec<&str> = expected.keys().map(String::as_str).collect();
    known.sort_unstable();
    if ids != known {
        return Err(format!("the surfaces are {ids:?}, not {known:?}"));
    }
    for (id, expected) in expected {
        only_keys(object(expected, "a surface")?, &["components", "data"])?;
        let surface = validator.surface(id).ok_or("no surface")?;
        let components = object(&expected["components"], "components")?;
        expect_ids(surface, components.keys().map(String::as_str).collect())?;
        for (id, component) in components {
            expect_component(surface, id, component)?;
        }
        if expected
            .get("data")
            .is_some_and(|data| surface.data() != *data)
        {
            return Err(format!("surface {id}: the data is {}", surface.data()));
        }
    }
    Ok(())
}

/// Each check on its own. The gate changes everything a case expects at once, so there another check may
/// fail the case for one that does not look.
#[cfg(test)]
mod tests {
    use super::*;

    fn case() -> Case {
        Case {
            name: "x".to_owned(),
            rules: Rules::Strict,
            fields: Fields::new(),
            suite: Fields::new(),
        }
    }

    fn basic(id: &str) -> Arc<Catalog> {
        let mut document = upstream(BASIC);
        document["catalogId"] = json!(id);
        catalog(&document).expect("a catalog")
    }

    /// A surface `s` with a `Text` as its root and some data.
    fn surface() -> Validator {
        let catalogs = vec![basic("basic"), basic("other")];
        let mut validator = Validator::new(catalogs.clone(), ValidationConfig::strict());
        let root =
            json!({ "id": "root", "component": "Text", "text": "Hello", "catalogId": "other" });
        let message = json!({ "version": "1.0", "createSurface": {
            "surfaceId": "s", "catalogId": "basic", "components": [root], "dataModel": { "a": 1 },
        } });
        let errors = send(&mut validator, &catalogs, &message, true);
        assert_eq!(errors.all(), []);
        validator
    }

    fn refusal() -> Problem {
        let mut validator = surface();
        let message = json!({ "version": "1.0", "updateComponents": {
            "surfaceId": "s", "components": [{ "id": "root", "component": "Text", "text": 1 }],
        } });
        let errors = send(&mut validator, &[], &message, true);
        assert_eq!(errors.all().len(), 1);
        errors.all()[0].clone()
    }

    #[test]
    fn an_expected_error_is_the_only_one_and_for_the_right_reason() {
        let error = refusal();
        let expected = |more: Value| {
            let mut expected = json!({
                "category": "ValidationError", "code": "VALIDATION_FAILED", "surfaceId": "s",
                "path": "/components/0/text",
            });
            let more = more.as_object().expect("members").clone();
            expected.as_object_mut().expect("an error").extend(more);
            expected
        };
        assert_eq!(expect_one(&case(), &expected(json!({})), &error), Ok(()));
        for (wrong, what) in [
            (json!({ "category": "DataError" }), "the category"),
            (json!({ "code": "DATA_ERROR" }), "the code"),
            (json!({ "path": "/components/0" }), "the path"),
            (json!({ "surfaceId": "t" }), "the surface"),
            (
                json!({ "rendererError": { "error": { "code": "DATA_ERROR" } } }),
                "the code",
            ),
            (
                json!({ "rendererError": { "error": { "path": "/" } } }),
                "the path",
            ),
            (json!({ "category": "OddError" }), "knows no error category"),
            (json!({ "hint": "x" }), "does not know the key"),
        ] {
            let got = expect_one(&case(), &expected(wrong.clone()), &error);
            assert!(got.is_err_and(|got| got.contains(what)), "{wrong}");
        }
        let said = |message: &str| expect_one(&case(), &json!(message), &error);
        assert_eq!(said(&error.message), Ok(()));
        assert!(said("is not reachable").is_err_and(|got| got.contains("the cause")));
        // Nothing but the kind is given, and a surface is not there.
        let mut absent = error.clone();
        absent.code = ErrorCode::IntegrityError;
        let kind = json!({ "category": "ValidationError" });
        assert_eq!(expect_one(&case(), &kind, &error), Ok(()));
        assert!(expect_one(&case(), &kind, &absent).is_err());

        let mut other = error.clone();
        other.path = "/components/1/text".to_owned();
        let step = |errors: Errors| expect_error(&case(), &expected(json!({})), &errors);
        assert_eq!(step(Errors::Refused(vec![error.clone()])), Ok(()));
        assert!(step(Errors::Refused(vec![])).is_err());
        assert!(step(Errors::Refused(vec![error.clone(), error.clone()])).is_err());
        assert!(step(Errors::Refused(vec![other.clone()])).is_err());
        // The end of a run names all that is open, and one of them is the expected one.
        assert_eq!(step(Errors::Open(vec![other.clone(), error])), Ok(()));
        assert!(step(Errors::Open(vec![other])).is_err());
        assert!(step(Errors::Open(vec![])).is_err());
    }

    #[test]
    fn a_component_that_names_a_catalog_by_the_older_key_belongs_to_it() {
        let validator = surface();
        let message = |id: &str, catalog: &str| {
            json!({ "updateComponents": {
                "surfaceId": "s", "components": [{ "id": id, "catalogId": catalog }],
            } })
        };
        let routes =
            |messages: &Value, expected: &Value| expect_routes(messages, expected, &validator);
        for wrong in [message("root", "basic"), message("gone", "other")] {
            assert!(routes(&json!([wrong]), &Value::Null).is_err());
            assert!(
                routes(&wrong, &Value::Null).is_err(),
                "one message, without a list"
            );
        }
        assert_eq!(
            routes(&json!([message("root", "other")]), &Value::Null),
            Ok(())
        );
        // Where the case expects the key as a property, it names no catalog.
        for components in [
            json!({ "root": { "catalogId": "basic" } }),
            json!([{ "id": "root", "catalogId": "basic" }]),
        ] {
            let expected = json!({ "surfaces": { "s": { "components": components } } });
            assert_eq!(
                routes(&json!([message("root", "basic")]), &expected),
                Ok(())
            );
        }
    }

    #[test]
    fn a_surface_is_compared_in_each_part() {
        let validator = surface();
        let held = validator.surface("s").expect("the surface");
        assert_eq!(expect_ids(held, vec!["root"]), Ok(()));
        for wrong in [vec![], vec!["other"], vec!["root", "other"]] {
            assert!(expect_ids(held, wrong.clone()).is_err(), "{wrong:?}");
        }

        let step = |it: Value| expect_surfaces(&json!({ "surfaces": { "s": it } }), &validator);
        let root = json!({ "id": "root", "text": "Hello", "@metadata": null });
        for right in [
            json!({ "exists": true, "dataModel": { "a": 1 }, "components": [root] }),
            json!({ "components": { "root": root } }),
        ] {
            assert_eq!(step(right.clone()), Ok(()), "{right}");
        }
        for wrong in [
            json!({ "exists": false }),
            json!({ "dataModel": {} }),
            json!({ "components": [] }),
            json!({ "components": [{ "id": "root", "text": "Bye" }] }),
            json!({ "components": { "root": { "text": "Bye" } } }),
            json!({ "components": { "root": { "text": null } } }),
            json!({ "components": { "other": {} } }),
        ] {
            assert!(step(wrong.clone()).is_err(), "{wrong}");
        }

        let mirror = |expected: Value| expect_mirror(&expected, &validator);
        let components = json!({ "root": root });
        let right = json!({ "s": { "components": components, "data": { "a": 1 } } });
        assert_eq!(mirror(right), Ok(()));
        for wrong in [
            json!({}),
            json!({ "s": { "components": components }, "t": { "components": {} } }),
            json!({ "s": { "components": components, "data": {} } }),
            json!({ "s": { "components": {} } }),
            json!({ "s": { "components": { "root": { "text": "Bye" } } } }),
        ] {
            assert!(mirror(wrong.clone()).is_err(), "{wrong}");
        }
    }
}
