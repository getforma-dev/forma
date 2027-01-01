//! A message as a newer 1.x peer would send it, and as a broken one would. Where PROFILE.md ("Validation, rule
//! by rule" and "Metadata and extensions") says a thing is survived, the decorated message has to do what the
//! plain one does. Where it, or BRIDGE.md section 6, says a thing is refused, it has to be refused. The places
//! are written out here and not read from our own tables, which are what is being tested.

use std::sync::Arc;

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{
    read_message, read_renderer_capabilities, Catalog, Problem, ServedCatalogs, ValidationConfig,
    Validator,
};
use serde_json::{json, Map, Value};

use crate::catalogs::load;
use crate::suites::{upstream, Case};
use crate::surfaces::{as_read, calls, catalogs, each, turn_messages};

/// An extension nobody knows, and a later version of one of Forma's own.
const PLANTED: [&str; 2] = ["future_vendor", "dev_getforma_key"];

/// The kinds of message that 1.0 has for a page.
const KINDS: [&str; 6] = [
    "createSurface",
    "updateComponents",
    "updateDataModel",
    "deleteSurface",
    "callRendererFunction",
    "agentFunctionResponse",
];

fn future() -> Value {
    json!({ "deleteSurface": { "surfaceId": "nobody reads this" } })
}

/// The one key of a message beside its version.
fn operation_of(message: &Value) -> &str {
    let keys = message.as_object().into_iter().flat_map(Map::keys);
    let mut keys = keys.filter(|key| *key != "version");
    keys.next().map(String::as_str).unwrap_or_default()
}

/// The message with one place set.
fn with(message: &Value, path: &[&str], value: Value) -> Value {
    let mut changed = message.clone();
    let mut at = &mut changed;
    for key in path {
        at = match key.parse::<usize>() {
            Ok(index) => &mut at[index],
            Err(_) => &mut at[*key],
        };
    }
    *at = value;
    changed
}

fn extended(metadata: &Value) -> Value {
    let mut metadata = metadata.as_object().cloned().unwrap_or_default();
    let extensions = metadata.entry("extensions").or_insert_with(|| json!({}));
    let [vendor, ours] = PLANTED;
    extensions[vendor] = json!({ "note": "nobody reads this" });
    extensions[ours] = json!({ "version": 2, "key": "x" });
    Value::Object(metadata)
}

/// Metadata with a key beside its extensions.
fn sibling(metadata: &Value) -> Value {
    let mut metadata = extended(metadata);
    metadata["futureMember"] = future();
    metadata
}

fn components(message: &Value) -> &[Value] {
    let components = message[operation_of(message)]["components"].as_array();
    components.map(Vec::as_slice).unwrap_or_default()
}

/// With extensions on every component and on the surface, and with unknown properties if `properties`.
fn decorate(message: &Value, properties: bool) -> Value {
    let kind = operation_of(message).to_owned();
    let mut changed = message.clone();
    let body = &mut changed[&kind];
    if kind == "createSurface" {
        body["metadata"] = extended(&body["metadata"]);
    }
    let components = body.get_mut("components").and_then(Value::as_array_mut);
    for component in components.into_iter().flatten() {
        component["@metadata"] = extended(&component["@metadata"]);
    }
    if properties {
        body["futureMember"] = future();
        changed["futureEnvelopeMember"] = future();
    }
    changed
}

/// What no settings of a Forma page let through, by what says so.
fn always_refused(message: &Value) -> Vec<(&'static str, Value)> {
    let kind = operation_of(message);
    let mut all = vec![(
        "a newer version (BRIDGE.md 6)",
        with(message, &["version"], json!("1.1")),
    )];
    if kind == "createSurface" {
        let metadata = sibling(&message[kind]["metadata"]);
        all.push((
            "a key beside extensions in metadata (PROFILE.md)",
            with(message, &[kind, "metadata"], metadata),
        ));
    }
    if let Some(first) = components(message).first() {
        let path = [kind, "components", "0", "@metadata"];
        all.push((
            "a key beside extensions in @metadata (PROFILE.md)",
            with(message, &path, sibling(&first["@metadata"])),
        ));
        all.push((
            "a setting the catalog does not give (PROFILE.md)",
            with(
                message,
                &[kind, "components", "0", "futureSetting"],
                future(),
            ),
        ));
    }
    all
}

/// A message of a kind this version does not know, for the surface of the one beside it.
fn unknown_kind(beside: &Value) -> Value {
    let surface = &beside[operation_of(beside)]["surfaceId"];
    json!({ "version": "1.0", "futureSurfaceOperation": { "surfaceId": surface, "nested": future() } })
}

/// The messages of a case that sends some to surfaces, with the catalogs it sends them to.
struct Scenario {
    name: String,
    catalogs: Vec<Arc<Catalog>>,
    messages: Vec<Value>,
}

fn scenario(case: &Case) -> Result<Option<Scenario>, String> {
    let action = case.fields.get("action").and_then(Value::as_str);
    let schema = case.suite.get("schema").and_then(Value::as_str);
    let (catalogs, messages) = match (action, schema) {
        (Some("validate" | "process_messages"), None) => {
            let sent = calls(case)?.into_iter().flat_map(|call| {
                let messages = call.get("messages").or_else(|| call.get("payload"));
                messages.map(|it| each(it).to_vec()).unwrap_or_default()
            });
            (catalogs(case)?, sent.collect())
        }
        (Some("renderer_state_turns"), None) => {
            let turns = case.fields.get("turns").and_then(Value::as_array);
            let mut sent = Vec::new();
            for turn in turns.into_iter().flatten() {
                sent.extend_from_slice(each(&turn_messages(turn)?));
            }
            (catalogs(case)?, sent)
        }
        (None, Some("agent_to_renderer.json")) => {
            let catalog = crate::messages::catalog(case)?;
            let mut data = case.fields.get("data").ok_or("no data")?.clone();
            let update = data.get("updateComponents").or(data.get("updateDataModel"));
            let before = update.map(|update| {
                json!({ "version": "1.0",
                    "createSurface": { "surfaceId": update["surfaceId"], "catalogId": catalog.id() } })
            });
            // A surface that names no catalog has the one of the file.
            let surface = data.get_mut("createSurface").and_then(Value::as_object_mut);
            if let Some(surface) = surface {
                surface
                    .entry("catalogId")
                    .or_insert_with(|| json!(catalog.id()));
            }
            let sent = before.into_iter().chain([data]).collect();
            (vec![Arc::new(catalog)], sent)
        }
        _ => return Ok(None),
    };
    Ok(Some(Scenario {
        name: case.name.clone(),
        catalogs,
        messages,
    }))
}

/// Whether a message was refused for what it is, and not for what is on the surface.
fn refused<T: std::fmt::Debug>(outcome: Result<T, Vec<Problem>>, what: &str) {
    let about_the_message = |problem: &Problem| {
        matches!(
            problem.code,
            ErrorCode::ValidationFailed | ErrorCode::InvalidReservedKey
        )
    };
    match outcome {
        Err(problems) if problems.iter().all(about_the_message) => {}
        other => panic!("{what} is not refused: {other:?}"),
    }
}

/// Each surface with its components and data, without the planted extensions.
fn seen(validator: &mut Validator) -> (Value, Vec<Problem>) {
    let ids: Vec<String> = validator.surface_ids().map(str::to_owned).collect();
    let open = ids.iter().filter_map(|id| validator.complete(id).err());
    let open: Vec<Problem> = open.flatten().collect();
    let surfaces = ids.iter().map(|id| {
        let surface = validator.surface(id).expect("a surface");
        let mut names: Vec<&str> = surface.component_ids().collect();
        names.sort_unstable();
        let components = names.iter().map(|name| {
            let mut component = surface.component(name).expect("a component").clone();
            undecorate(&mut component);
            component
        });
        json!([
            id,
            surface.catalog_id(),
            components.collect::<Vec<_>>(),
            surface.data()
        ])
    });
    (surfaces.collect(), open)
}

/// Takes the planted extensions out of a component, and the places that only they made.
fn undecorate(component: &mut Value) {
    let Some(metadata) = component
        .get_mut("@metadata")
        .and_then(Value::as_object_mut)
    else {
        return;
    };
    if let Some(extensions) = metadata
        .get_mut("extensions")
        .and_then(Value::as_object_mut)
    {
        extensions.retain(|name, _| !PLANTED.contains(&name.as_str()));
        if extensions.is_empty() {
            metadata.remove("extensions");
        }
    }
    if metadata.is_empty() {
        component
            .as_object_mut()
            .expect("a component")
            .remove("@metadata");
    }
}

/// What one settings of the validator survive, written out from PROFILE.md: reading it from them would test
/// nothing. There is no permissive mode on this side.
struct Settings {
    label: &'static str,
    config: ValidationConfig,
    kinds: bool,
    properties: bool,
}

fn settings() -> [Settings; 3] {
    let preset = |label, config, survives| Settings {
        label,
        config,
        kinds: survives,
        properties: survives,
    };
    [
        preset(
            "a gateway, with Forma's default",
            ValidationConfig::forma(),
            true,
        ),
        preset("our own server", ValidationConfig::outgoing(), false),
        preset("strict", ValidationConfig::strict(), false),
    ]
}

/// Sends every message of a scenario twice, plain and decorated. Returns the valid ones and the refusals.
fn compare(scenario: &Scenario, settings: &Settings) -> (Vec<String>, usize) {
    let Scenario {
        name,
        catalogs,
        messages,
    } = scenario;
    let at = format!("{}: {name}", settings.label);
    let mut plain = Validator::new(catalogs.clone(), settings.config);
    let mut decorated = plain.clone();
    let (mut valid, mut refusals) = (Vec::new(), 0);
    for message in messages {
        let message = as_read(&plain, catalogs, message);
        let expected = plain.check(&message);
        let kind = operation_of(&message);
        // Only a valid message is decorated. Any other goes as it is, and must be refused in the same words.
        if expected.is_err() || !KINDS.contains(&kind) {
            assert_eq!(decorated.check(&message), expected, "{at}");
            continue;
        }
        valid.push(kind.to_owned());
        for (what, each) in always_refused(&message) {
            refused(decorated.check(&each), &format!("{at}: {what}"));
            refusals += 1;
        }
        if !settings.properties {
            let each = decorate(&message, true);
            refused(
                decorated.check(&each),
                &format!("{at}: an unknown property"),
            );
            refusals += 1;
        }
        let beside = unknown_kind(&message);
        if settings.kinds {
            assert_eq!(decorated.check(&beside), Ok(()), "{at}: an unknown kind");
        } else {
            refused(decorated.check(&beside), &format!("{at}: an unknown kind"));
            refusals += 1;
        }
        let each = decorate(&message, settings.properties);
        assert_eq!(decorated.check(&each), Ok(()), "{at}: {each}");
    }
    // What is unknown in an extension point is kept.
    let ids: Vec<String> = decorated.surface_ids().map(str::to_owned).collect();
    for id in ids {
        let surface = decorated.surface(&id).expect("a surface");
        for component in surface.component_ids() {
            let extensions =
                &surface.component(component).expect("a component")["@metadata"]["extensions"];
            for planted in PLANTED {
                assert!(
                    extensions.get(planted).is_some(),
                    "{at}: {component} lost {planted}"
                );
            }
        }
    }
    assert_eq!(seen(&mut decorated), seen(&mut plain), "{at}");
    (valid, refusals)
}

/// The messages to surfaces. Returns one line for each settings.
pub(crate) fn surfaces(cases: &[Case]) -> Vec<String> {
    let scenarios = cases
        .iter()
        .filter_map(|case| scenario(case).expect(&case.name));
    let scenarios: Vec<Scenario> = scenarios.collect();
    let lines = settings().map(|settings| {
        let (mut kinds, mut refusals) = (Vec::new(), 0);
        for scenario in &scenarios {
            let (valid, refused) = compare(scenario, &settings);
            kinds.extend(valid);
            refusals += refused;
        }
        for kind in [
            "createSurface",
            "deleteSurface",
            "updateComponents",
            "updateDataModel",
        ] {
            assert!(
                kinds.iter().any(|it| it == kind),
                "{}: no {kind}",
                settings.label
            );
        }
        format!(
            "  {}: {} valid messages of {} cases decorated, {refusals} refusals held",
            settings.label,
            kinds.len(),
            scenarios.len()
        )
    });
    lines.into()
}

/// The valid messages that a page sends, from the cases that hold one.
fn sent_by_a_page(cases: &[Case]) -> impl Iterator<Item = &Value> {
    cases.iter().filter_map(|case| {
        let action = case.fields.get("action").and_then(Value::as_str);
        match (action, case.suite.get("schema").and_then(Value::as_str)) {
            (None, Some("renderer_to_agent.json")) => {
                let valid = case.fields.get("valid") == Some(&json!(true));
                case.fields.get("data").filter(|_| valid)
            }
            (Some("process_renderer_message"), None) => {
                let valid = !case.fields.contains_key("expect_error");
                case.fields.get("args")?.get("message").filter(|_| valid)
            }
            _ => None,
        }
    })
}

/// What a page sends to a server. The published schema closes the envelope and the body of an action, and the
/// profile gives a server no leave to pass over what is unknown there. Returns how many messages it took.
pub(crate) fn from_a_page(cases: &[Case]) -> usize {
    let mut count = 0;
    for message in sent_by_a_page(cases) {
        count += 1;
        let plain = read_message(message).expect("a valid message");
        let mut all = vec![
            (
                "an unknown property",
                with(message, &["futureEnvelopeMember"], future()),
            ),
            ("a newer version", with(message, &["version"], json!("1.1"))),
            (
                "an unknown kind",
                json!({ "version": "1.0", "futureMessage": future() }),
            ),
        ];
        if operation_of(message) == "action" {
            all.push((
                "an unknown property of an action",
                with(message, &["action", "futureMember"], future()),
            ));
            let metadata = sibling(&message["action"]["metadata"]);
            all.push((
                "a key beside extensions",
                with(message, &["action", "metadata"], metadata),
            ));
            // What is unknown in an extension point is kept.
            let metadata = extended(&message["action"]["metadata"]);
            let decorated = with(message, &["action", "metadata"], metadata);
            let read = json!(read_message(&decorated).expect("an extension"));
            assert_eq!(read, decorated, "what is read");
            let mut plain = json!(plain);
            plain["action"]["metadata"] = read["action"]["metadata"].clone();
            assert_eq!(read, plain, "nothing else changes");
        }
        for (what, each) in all {
            refused(read_message(&each), &format!("{message}: {what}"));
        }
    }
    count
}

/// What a page declares it can draw. A newer page declares more, and a server still agrees with it on a
/// catalog. The reader alone is strict about the entry for this version, as upstream's is. Returns how many
/// declarations it took.
pub(crate) fn declarations(cases: &[Case]) -> usize {
    let mut count = 0;
    for case in cases {
        let action = case.fields.get("action").and_then(Value::as_str);
        let metadata = case
            .fields
            .get("args")
            .and_then(|args| args.get("metadata"));
        let (Some("read_renderer_capabilities"), Some(metadata)) = (action, metadata) else {
            continue;
        };
        let Ok(Some(plain)) = read_renderer_capabilities(metadata) else {
            continue;
        };
        count += 1;
        let at = &case.name;
        let mut newer = with(metadata, &["a2uiRendererCapabilities", "1.1"], future());
        newer["futureMember"] = future();
        let read = read_renderer_capabilities(&newer).expect("a newer page is read");
        assert_eq!(read.map(|it| json!(it)), Some(json!(plain)), "{at}");

        let path = ["a2uiRendererCapabilities", "1.0", "futureMember"];
        let inside = with(&newer, &path, future());
        let error = read_renderer_capabilities(&inside).expect_err("the reader is strict");
        assert_eq!(error.code, ErrorCode::CatalogError, "{at}");

        let registered = plain.v1_0.supported_catalog_ids.iter().map(|id| {
            let mut document = upstream("catalogs/basic/v1/catalog.json");
            document["catalogId"] = json!(id);
            Arc::new(load(&document).expect("the Basic Catalog"))
        });
        let served = ServedCatalogs::new(registered.collect());
        let agree = |declared: &Value| -> Result<Vec<String>, ErrorCode> {
            let declared = declared.get("a2uiRendererCapabilities");
            let agreed = served.agree(declared, std::time::SystemTime::now());
            let agreed = agreed.map_err(|error| error.code)?;
            Ok(agreed.iter().map(|it| it.id().to_owned()).collect())
        };
        assert_eq!(agree(&inside), agree(metadata), "{at}");
    }
    count
}
