//! What has to hold for any input of the parsers of this crate. libFuzzer calls these through
//! `fuzz/agent-ui/`, and `tests/fuzz.rs` calls them for a moment in each run of the tests.
//!
//! Each one reads its input, gives whether the crate took it, and panics when a property does not hold.

use std::collections::BTreeMap;
use std::sync::{Arc, LazyLock};
use std::time::SystemTime;

use forma_a2ui::types::{AgentToRendererMessage, ErrorCode};
use forma_a2ui::{
    check_component, check_message, check_pattern, decode_action, diff, pointer, read_data_model,
    read_message, read_older_keys, read_renderer_capabilities, refusal_of, ActionError, Catalog,
    DecodedAction, Difference, IssuedActions, PatternRefusal, Problem, Scope, ServedCatalogs,
    Surface, ValidationConfig, Validator,
};
use serde_json::{json, Value};

/// `docs/design/agent-ui/SECURITY.md`, section 6.
const MAX_DEPTH: usize = 50;
const MAX_CATALOG_DEPTH: usize = 64;
const MAX_LIST: usize = 10_001; // its last index is 10,000
const MAX_ID: usize = 1_024;
const MAX_SURFACES: usize = 32;
const MAX_PROBLEMS: usize = 100;
const MAX_CHANGES: usize = 200;

static BASIC: LazyLock<Arc<Catalog>> = LazyLock::new(|| {
    let text = include_str!("../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
    let document = serde_json::from_str(text).expect("the Basic Catalog is JSON");
    Arc::new(Catalog::from_json(&document).expect("the Basic Catalog is a catalog"))
});

fn depth(value: &Value) -> usize {
    match value {
        Value::Array(items) => items.iter().map(|item| 1 + depth(item)).max().unwrap_or(0),
        Value::Object(object) => object
            .values()
            .map(|member| 1 + depth(member))
            .max()
            .unwrap_or(0),
        _ => 0,
    }
}

fn longest_list(value: &Value) -> usize {
    match value {
        Value::Array(items) => items.iter().map(longest_list).fold(items.len(), usize::max),
        Value::Object(object) => object.values().map(longest_list).max().unwrap_or(0),
        _ => 0,
    }
}

/// Whether a path leads to a value, or to a member that could stand in one.
fn is_place(path: &str, value: &Value) -> bool {
    let around = path.rsplit_once('/').map_or("", |(around, _)| around);
    value.pointer(path).is_some()
        || (path.starts_with('/')
            && value
                .pointer(around)
                .is_some_and(|it| it.is_object() || it.is_array()))
}

/// What holds for every list of problems, whoever found them.
fn are_reasons(problems: &[Problem]) {
    assert!(!problems.is_empty(), "refused without a reason");
    assert!(
        problems.len() <= MAX_PROBLEMS,
        "{} problems",
        problems.len()
    );
    assert!(
        refusal_of(problems).is_some(),
        "no problem stands for the rest"
    );
    for problem in problems {
        assert!(!problem.message.is_empty(), "{problem:?} says nothing");
    }
}

pub fn exercise_pointer(input: &[u8]) -> bool {
    let Ok(path) = std::str::from_utf8(input) else {
        return false;
    };
    let written = |value: Value| {
        let mut page = Validator::new(vec![Arc::clone(&BASIC)], ValidationConfig::strict());
        page.check(&json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": BASIC.id() } })).expect("an empty surface");
        let write = json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "path": path, "value": value } });
        page.check(&write)
            .map(|()| page.surface("s").expect("the surface").data())
    };
    let segments = match pointer::parse(path) {
        Ok(segments) => segments,
        Err(error) => {
            let is_malformed = (!path.is_empty() && !path.starts_with('/'))
                || path
                    .split('~')
                    .skip(1)
                    .any(|rest| !rest.starts_with(['0', '1']));
            assert_eq!(
                error == pointer::PointerError::Syntax,
                is_malformed,
                "{error}"
            );
            if !is_malformed {
                let problems = written(json!(1)).expect_err("a refused path is written");
                are_reasons(&problems);
            }
            return false;
        }
    };
    assert!(
        !segments.iter().any(|name| pointer::is_prototype_key(name)),
        "a prototype key passes"
    );
    let escaped = |name: &String| format!("/{}", name.replace('~', "~0").replace('/', "~1"));
    let canonical: String = segments.iter().map(escaped).collect();
    // `serde_json` reads each segment the same.
    let raw = path.split('/').filter(|segment| !segment.is_empty());
    for (raw, name) in raw.zip(&segments) {
        let object = json!({ name.as_str(): true });
        assert!(
            object.pointer(&format!("/{raw}")).is_some(),
            "{raw} is read as {name}"
        );
    }
    assert_eq!(
        pointer::parse(&canonical).as_ref(),
        Ok(&segments),
        "the same path, written again"
    );

    // What is written at a path is what stands there.
    match written(json!({ "there": 1 })) {
        Ok(data) => {
            assert_eq!(
                data.pointer(&canonical),
                Some(&json!({ "there": 1 })),
                "{data}"
            );
            assert!(depth(&data) <= MAX_DEPTH);
            assert!(longest_list(&data) <= MAX_LIST, "a list past its cap");
        }
        Err(problems) => are_reasons(&problems),
    }
    true
}

pub fn exercise_pattern(input: &[u8]) -> bool {
    let Ok(pattern) = std::str::from_utf8(input) else {
        return false;
    };
    let answer = check_pattern(pattern);
    let length = pattern.chars().count();
    assert_eq!(
        answer == Err(PatternRefusal::TooLong),
        length > 256,
        "the cap on its length"
    );
    // A group that nothing repeats changes nothing, unless there is no group without it: "a)(b".
    if length <= 252 && answer != Err(PatternRefusal::UnsupportedSyntax) {
        assert_eq!(
            check_pattern(&format!("(?:{pattern})")),
            answer,
            "the same pattern in a group"
        );
    }
    // A surface takes what the check takes.
    let mut surface = Surface::new("s", &[Arc::clone(&BASIC)]).expect("an empty surface");
    let call = json!({ "@call": "regex", "args": { "value": "a", "pattern": pattern } });
    let settings = json!({ "label": "l", "value": { "@path": "/v" }, "@checks": [{ "condition": call, "message": "m" }] });
    let taken = surface.component("root", "TextField", settings).map(drop);
    assert_eq!(taken.is_ok(), answer.is_ok(), "{taken:?}");
    answer.is_ok()
}

/// What is plain to see of a name in a catalog. Which letters beyond ASCII are none is not judged here.
fn is_name(name: &str) -> bool {
    let is_part = |it: char| it == '_' || it.is_ascii_alphanumeric() || !it.is_ascii();
    !name.is_empty()
        && !name.starts_with(|first: char| first.is_ascii_digit())
        && name.chars().all(is_part)
        && !pointer::is_prototype_key(name)
}

pub fn exercise_catalog(input: &[u8]) -> bool {
    let Ok(document) = serde_json::from_slice::<Value>(input) else {
        return false;
    };
    let catalog = match Catalog::from_json(&document) {
        Ok(catalog) => catalog,
        Err(error) => {
            assert!(!error.message.is_empty());
            assert!(
                is_place(&error.path, &document) || error.path.is_empty(),
                "{error} names no place in the document"
            );
            return false;
        }
    };
    assert_eq!(json!(catalog.id()), document["catalogId"]);
    assert!(depth(&document) <= MAX_CATALOG_DEPTH);
    let again = serde_json::from_str(&document.to_string()).expect("what was written is JSON");
    let again = Catalog::from_json(&again).expect("a catalog that was taken is taken again");
    assert!(again.components().keys().eq(catalog.components().keys()));
    assert!(again.functions().keys().eq(catalog.functions().keys()));
    let mut names = catalog
        .components()
        .keys()
        .chain(catalog.functions().keys());
    if let Some(name) = names.find(|name| !is_name(name)) {
        panic!("{name:?} is the name of something");
    }
    for name in catalog.components().keys() {
        assert!(
            document["components"].get(name).is_some(),
            "{name} is not in the document"
        );
        // Any answer is right, and an answer comes.
        let component =
            json!({ "id": "root", "component": name, "text": 1, "child": "a", "children": ["b"] });
        let one = catalog.check_component(&component);
        let catalogs = [Arc::new(catalog.clone())];
        let other = check_component(&component, &Scope::new(&catalogs, Some(catalog.id())));
        assert_eq!(one.is_empty(), other.is_empty(), "{one:?} and {other:?}");
    }
    true
}

/// The catalogs that an input brings, where the id of the Basic Catalog stands for it, or that one alone.
fn catalogs_of(input: &Value) -> Option<Vec<Arc<Catalog>>> {
    let Some(documents) = input.get("catalogs").and_then(Value::as_array) else {
        return Some(vec![Arc::clone(&BASIC)]);
    };
    let read = documents.iter().map(|document| match document {
        Value::String(id) => (id == BASIC.id()).then(|| Arc::clone(&BASIC)),
        document => Catalog::from_json(document).ok().map(Arc::new),
    });
    read.collect()
}

/// Everything that can be read from the surfaces.
type Contents = BTreeMap<String, (Option<String>, BTreeMap<String, Value>, Value)>;

fn contents(page: &Validator) -> Contents {
    let surface = |id: &str| {
        let surface = page.surface(id).expect("an id of its own");
        let components = surface.component_ids().map(|id| {
            (
                id.to_owned(),
                surface.component(id).expect("an id of its own").clone(),
            )
        });
        (
            surface.catalog_id().map(str::to_owned),
            components.collect(),
            surface.data(),
        )
    };
    page.surface_ids()
        .map(|id| (id.to_owned(), surface(id)))
        .collect()
}

/// The catalog that a message is judged with, as the page knows it before the message.
fn default_of(message: &Value, page: &Validator) -> Option<String> {
    let body = message
        .as_object()?
        .values()
        .find(|body| body.is_object())?;
    let surface = page.surface(body["surfaceId"].as_str()?)?;
    surface.catalog_id().map(str::to_owned)
}

pub fn exercise_messages(input: &[u8]) -> bool {
    let Ok(input) = serde_json::from_slice::<Value>(input) else {
        return false;
    };
    let (Some(catalogs), Some(messages)) = (catalogs_of(&input), input["messages"].as_array())
    else {
        return false;
    };
    let page = |config| Validator::new(catalogs.clone(), config);
    let configs = [
        ValidationConfig::strict(),
        ValidationConfig::outgoing(),
        ValidationConfig::forma(),
    ];
    let mut pages = configs.map(page);
    // Pages that get only what the strict one takes, so that they hold the same.
    let mut others = configs.map(page);
    let mut all_taken = true;
    for message in messages {
        for (index, page) in pages.iter_mut().enumerate() {
            let before = contents(page);
            let mut again = page.clone();
            let default = default_of(message, page);
            match page.check(message) {
                Err(problems) => {
                    all_taken = false;
                    are_reasons(&problems);
                    assert_eq!(
                        contents(page),
                        before,
                        "a message that was refused changed something"
                    );
                }
                Ok(()) => {
                    let after = contents(page);
                    assert!(depth(message) <= MAX_DEPTH, "a message past its depth");
                    assert!(after.len() <= MAX_SURFACES, "{} surfaces", after.len());
                    for (id, (_, components, data)) in &after {
                        assert!(depth(data) <= MAX_DEPTH && longest_list(data) <= MAX_LIST);
                        let mut ids = components.keys().chain([id]);
                        assert!(ids.all(|id| id.len() <= MAX_ID), "an id past its length");
                    }
                    if index == 2 {
                        continue; // it lets through what the types do not hold
                    }
                    let alone = check_message(message, &Scope::new(&catalogs, default.as_deref()));
                    assert_eq!(
                        alone,
                        [],
                        "the check of one message refuses what the validator takes"
                    );
                    let typed: AgentToRendererMessage = serde_json::from_value(message.clone())
                        .expect("a message that was taken has its type");
                    let written = serde_json::to_value(typed).expect("a message is JSON");
                    assert_eq!(
                        again.check(&written),
                        Ok(()),
                        "the same message, written from its type"
                    );
                    assert_eq!(contents(&again), after, "the same message does the same");
                }
            }
        }
        let mut read = message.clone();
        let default = default_of(message, &pages[0]);
        let scope = Scope::new(&catalogs, default.as_deref());
        read_older_keys(&mut read, &scope);
        let once = read.clone();
        read_older_keys(&mut read, &scope);
        assert_eq!(read, once, "older names are read once");
        for problem in check_message(message, &scope) {
            let mut around = message.as_object().into_iter().flat_map(|it| it.values());
            let place = problem.path.as_str();
            assert!(
                place.is_empty()
                    || is_place(place, message)
                    || around.any(|body| is_place(place, body)),
                "{problem:?} names no place"
            );
        }

        let [strict, more @ ..] = &mut others;
        if strict.check(message).is_ok() {
            for page in more {
                assert_eq!(
                    page.check(message),
                    Ok(()),
                    "what the strict settings take, the others take"
                );
                assert_eq!(contents(page), contents(strict));
            }
        }
    }
    all_taken
}

/// Every event that a component names, wherever it stands in it.
fn events(value: &Value) -> Vec<&Value> {
    let inside: Vec<&Value> = match value {
        Value::Array(items) => items.iter().collect(),
        Value::Object(object) => object.values().collect(),
        _ => Vec::new(),
    };
    let own = value.get("event");
    own.into_iter()
        .chain(inside.into_iter().flat_map(events))
        .collect()
}

fn holds_binding(value: &Value) -> bool {
    match value {
        Value::Array(items) => items.iter().any(holds_binding),
        Value::Object(object) => object.iter().any(|(name, member)| {
            ["@path", "@call"].contains(&name.as_str()) || holds_binding(member)
        }),
        _ => false,
    }
}

/// Whether a value that was handed on is what the server wrote, and a plain value where it wrote a binding.
fn is_as_offered(offered: &Value, got: Option<&Value>) -> bool {
    match (offered, got) {
        (Value::Object(object), _)
            if object.contains_key("@path") || object.contains_key("@call") =>
        {
            !got.is_some_and(holds_binding)
        }
        (Value::Object(object), Some(Value::Object(got))) => {
            // A name that starts with an `@` is written with two.
            let plain = |name: &String| match name.strip_prefix("@@") {
                Some(rest) => format!("@{rest}"),
                None => name.clone(),
            };
            let names: Vec<String> = object.keys().map(plain).collect();
            got.keys().all(|name| names.contains(name))
                && names
                    .iter()
                    .zip(object.values())
                    .all(|(name, offered)| is_as_offered(offered, got.get(name)))
        }
        (Value::Array(items), Some(Value::Array(got))) => {
            items.len() == got.len()
                && items
                    .iter()
                    .zip(got)
                    .all(|(offered, got)| is_as_offered(offered, Some(got)))
        }
        _ => got == Some(offered),
    }
}

/// Whether a surface offers what was decoded.
fn is_offered(decoded: &DecodedAction, page: &Validator) -> bool {
    let surface = page.surface(&decoded.surface_id);
    let component = surface.and_then(|surface| surface.component(&decoded.component_id));
    let context = Value::Object(decoded.context.clone());
    let said = decoded.user_message.as_ref().map(|said| json!(said));
    component.into_iter().flat_map(events).any(|event| {
        let offered = event.get("context").cloned().unwrap_or(json!({}));
        event["name"] == json!(decoded.name)
            && is_as_offered(&offered, Some(&context))
            && (said.is_none() || is_as_offered(&event["userMessage"], said.as_ref()))
    })
}

pub fn exercise_page(input: &[u8]) -> bool {
    let Ok(input) = serde_json::from_slice::<Value>(input) else {
        return false;
    };
    let catalogs = [Arc::clone(&BASIC)];
    let mut page = Validator::new(catalogs.to_vec(), ValidationConfig::outgoing());
    for message in input["messages"].as_array().into_iter().flatten() {
        let _ = page.check(message);
    }
    let mut issued = IssuedActions::default();
    let ids: Vec<String> = page.surface_ids().map(str::to_owned).collect();
    // The surfaces that the application asks for their data.
    let asked: Vec<&str> = input["asked"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let returns_data = |id: &str| asked.contains(&id);
    for id in &ids {
        let state = page.surface(id).expect("an id of its own");
        issued.issue_state(id, state, returns_data(id));
    }
    let kept = serde_json::to_string(&issued).expect("the record is JSON");
    assert_eq!(
        serde_json::from_str::<IssuedActions>(&kept).ok().as_ref(),
        Some(&issued),
        "the record comes back from a store as it was"
    );

    let action = &input["action"];
    let is_action = match decode_action(action, &issued, &catalogs) {
        Ok(decoded) => {
            assert!(
                ids.contains(&decoded.surface_id),
                "an action on a surface that is not there"
            );
            assert!(is_offered(&decoded, &page), "nobody offered {decoded:?}");
            let sent = action["context"]
                .as_object()
                .expect("an action has a context");
            assert!(
                decoded.context.keys().eq(sent.keys()),
                "another context than was sent"
            );
            // What was decided is what the page sends when it sends that.
            let mut again = action.clone();
            again["context"] = Value::Object(decoded.context.clone());
            assert_eq!(
                decode_action(&again, &issued, &catalogs).as_ref(),
                Ok(&decoded)
            );
            assert_eq!(issued.take_once(&decoded), Ok(()));
            assert_eq!(issued.take_once(&decoded), Err(ActionError::Repeated));
            issued.withdraw(&decoded.surface_id);
            assert_eq!(
                decode_action(action, &issued, &catalogs),
                Err(ActionError::NotIssued)
            );
            issued.issue_state(
                &decoded.surface_id,
                page.surface(&decoded.surface_id).expect("it is there"),
                returns_data(&decoded.surface_id),
            );
            true
        }
        Err(ActionError::Malformed(problems)) => {
            are_reasons(&problems);
            false
        }
        Err(error) => {
            assert!(!error.to_string().is_empty());
            false
        }
    };

    let message = json!({ "version": "1.0", "action": action });
    match read_message(&message) {
        Ok(read) => {
            let written = serde_json::to_value(&read).expect("a message is JSON");
            assert_eq!(
                read_message(&written),
                Ok(read),
                "the same message, written from its type"
            );
        }
        Err(problems) => {
            are_reasons(&problems);
            assert!(!is_action, "an action that is no message was taken");
        }
    }

    match read_data_model(&input["data"], &issued) {
        Ok(model) => {
            assert!(
                model
                    .surfaces
                    .keys()
                    .all(|id| ids.contains(id) && returns_data(id)),
                "data of a surface that is not there, or was not asked for it"
            );
            let written = serde_json::to_value(&model).expect("the data is JSON");
            assert!(depth(&input["data"]) <= MAX_DEPTH + 2);
            assert_eq!(
                read_data_model(&written, &issued),
                Ok(model),
                "the same data, written from its type"
            );
        }
        Err(problems) => are_reasons(&problems),
    }

    let capabilities = &input["capabilities"];
    let served = ServedCatalogs::new(catalogs.to_vec());
    let now = SystemTime::now();
    match read_renderer_capabilities(&json!({ "a2uiRendererCapabilities": capabilities })) {
        Ok(None) => assert!(capabilities.is_null()),
        Ok(Some(read)) => {
            let written = json!({ "a2uiRendererCapabilities": read });
            assert_eq!(
                read_renderer_capabilities(&written),
                Ok(Some(read.clone())),
                "the same page, written from its type"
            );
            let names_ours = read
                .v1_0
                .supported_catalog_ids
                .iter()
                .any(|id| id == BASIC.id());
            match served.agree(Some(capabilities), now) {
                Ok(agreed) => assert!(names_ours && agreed.len() == 1),
                Err(error) => assert!(
                    !names_ours && error.code == ErrorCode::CatalogNotFound,
                    "{error}"
                ),
            }
        }
        Err(error) => assert!(
            error.path.is_empty() || is_place(&error.path, capabilities),
            "{error}"
        ),
    }
    is_action
}

/// A surface with those components and data that the crate takes.
fn surface(input: &Value) -> Surface {
    let mut surface = Surface::new("s", &[Arc::clone(&BASIC)]).expect("an empty surface");
    for component in input["components"].as_array().into_iter().flatten() {
        let mut settings = component.clone();
        let Some(members) = settings.as_object_mut() else {
            continue;
        };
        let (Some(Value::String(id)), Some(Value::String(name))) =
            (members.remove("id"), members.remove("component"))
        else {
            continue;
        };
        let _ = surface.component(&id, &name, settings);
    }
    let _ = surface.data("/", input["data"].clone());
    surface
}

pub fn exercise_differ(input: &[u8]) -> bool {
    let Ok(input) = serde_json::from_slice::<Value>(input) else {
        return false;
    };
    let (old, new) = (surface(&input["old"]), surface(&input["new"]));
    let paint = match new.paint() {
        Ok(paint) => json!(paint),
        Err(problems) => {
            are_reasons(&problems);
            assert_eq!(diff(&old, &new), Err(problems));
            return false;
        }
    };
    assert_eq!(
        diff(&new, &new),
        Ok(Difference::Changes(Vec::new())),
        "a surface differs from itself"
    );
    let changes = match diff(&old, &new).expect("what can be painted can be compared") {
        Difference::FullPaint(whole) => {
            assert_eq!(json!(whole), paint);
            return true;
        }
        Difference::Changes(changes) => changes,
    };
    assert!(changes.len() <= MAX_CHANGES);
    let changes: Vec<Value> = changes.iter().map(|message| json!(message)).collect();
    let size = |message: &Value| message.to_string().len();
    assert!(
        changes.iter().map(size).sum::<usize>() <= size(&paint),
        "the changes are longer than the paint"
    );
    // A page that starts from the paint of the old one, as it came over the wire.
    let Ok(first) = old.paint() else { return true };
    let mut page = Validator::new(vec![Arc::clone(&BASIC)], ValidationConfig::forma());
    for message in std::iter::once(&json!(first)).chain(&changes) {
        assert_eq!(page.check(message), Ok(()), "the page refuses {message}");
    }
    let mut fresh = Validator::new(vec![Arc::clone(&BASIC)], ValidationConfig::strict());
    fresh.check(&paint).expect("the paint is taken");
    let (page, fresh) = (
        page.surface("s").expect("a surface"),
        fresh.surface("s").expect("a surface"),
    );
    assert_eq!(page.data(), fresh.data(), "the data after {changes:?}");
    for id in fresh.component_ids() {
        assert_eq!(
            page.component(id),
            fresh.component(id),
            "{id} after {changes:?}"
        );
    }
    true
}
