//! The inputs each target starts from, read from the fixtures that the tests use.
//!
//! Nothing of it is committed a second time: the tests ask for it, and `cargo run --example seed` writes it to
//! `corpus/` for libFuzzer.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

/// The inputs of one target.
pub type Seeds = Vec<Vec<u8>>;

/// Every target with its seeds.
pub fn all() -> [(&'static str, Seeds); 9] {
    [
        ("pointer", pointers()),
        ("pattern", patterns()),
        ("catalog", catalogs()),
        ("messages", messages()),
        ("page", pages()),
        ("differ", surfaces()),
        ("request", requests()),
        ("patch", patches()),
        ("thread", threads()),
    ]
}

const BASIC: &str = "spec/vendor/a2ui/upstream/catalogs/basic/v1";
const AG_UI: &str = "spec/vendor/ag-ui/upstream/spec/1.0";

/// The root of the repository. This crate and the two it tests are as deep in it.
fn repository(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(path)
}

fn read(path: &Path) -> Value {
    let text =
        fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// Every JSON file of a folder, in the order of the names.
fn folder(path: &str) -> Vec<Value> {
    let entries = fs::read_dir(repository(path)).unwrap_or_else(|error| panic!("{path}: {error}"));
    let paths = entries.map(|entry| entry.expect("a readable entry").path());
    let is_input = |path: &PathBuf| {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        name.ends_with(".json")
            && !name.ends_with(".expect.json")
            && name != "catalog_malformed.json"
    };
    let mut paths: Vec<_> = paths.filter(is_input).collect();
    paths.sort();
    paths.iter().map(|path| read(path)).collect()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn bytes(inputs: impl IntoIterator<Item = Value>) -> Seeds {
    let inputs = inputs
        .into_iter()
        .map(|input| input.to_string().into_bytes());
    let inputs: Vec<_> = inputs.collect();
    assert!(!inputs.is_empty(), "the fixtures are gone");
    inputs
}

fn basic_id() -> Value {
    read(&repository(&format!("{BASIC}/catalog.json")))["catalogId"].clone()
}

/// The messages of every example of the Basic Catalog.
fn gallery() -> Vec<Vec<Value>> {
    let examples = folder(&format!("{BASIC}/examples"));
    examples
        .iter()
        .map(|example| list(&example["messages"]).to_vec())
        .collect()
}

/// Calls `see` with every value inside.
fn walk(value: &Value, see: &mut impl FnMut(&Value)) {
    see(value);
    match value {
        Value::Array(items) => items.iter().for_each(|item| walk(item, see)),
        Value::Object(object) => object.values().for_each(|member| walk(member, see)),
        _ => {}
    }
}

pub fn pointers() -> Seeds {
    let mut paths = [
        "",
        "/",
        "/a~1b/~01",
        "//a///b//",
        "/10000",
        "/10001",
        "/rows/10000",
        "/rows/10001",
        "/__proto__/x",
        "/a~",
        "a/b",
    ]
    .map(str::to_owned)
    .to_vec();
    for messages in gallery() {
        walk(&Value::Array(messages), &mut |value| {
            paths.extend(value["@path"].as_str().map(str::to_owned));
            paths.extend(value["path"].as_str().map(str::to_owned));
        });
    }
    paths.sort();
    paths.dedup();
    paths.into_iter().map(String::into_bytes).collect()
}

pub fn patterns() -> Seeds {
    let mut patterns = Vec::new();
    walk(
        &read(&repository("packages/a2ui/tests/fixtures/regex.json")),
        &mut |value| {
            for name in ["pattern", "inside", "outside"] {
                patterns.extend(value[name].as_str().map(|text| text.as_bytes().to_vec()));
            }
        },
    );
    patterns
}

/// The cases that the page and the server share, with the catalogs of each.
fn shared_cases() -> Vec<(Vec<Value>, Vec<Value>)> {
    let mut found = Vec::new();
    for file in folder("spec/agent-ui/corpus/validation") {
        let documents = file["catalogs"]
            .as_object()
            .into_iter()
            .flat_map(Map::values);
        let documents = documents.map(|document| match document {
            Value::String(path) => read(&repository(path)),
            document => document.clone(),
        });
        let documents: Vec<Value> = documents.collect();
        for case in list(&file["cases"]) {
            found.push((documents.clone(), list(&case["messages"]).to_vec()));
        }
    }
    found
}

pub fn catalogs() -> Seeds {
    let mut documents = folder("spec/vendor/a2ui/upstream/conformance/test_data/catalogs");
    let basic = read(&repository(&format!("{BASIC}/catalog.json")));
    documents.push(basic.clone());
    documents.extend(
        shared_cases()
            .into_iter()
            .flat_map(|(documents, _)| documents),
    );
    // Its components one by one: a change to the whole of it is lost in its size.
    let mut one_by_one = Vec::new();
    for group in ["components", "functions"] {
        for (name, entry) in basic[group].as_object().into_iter().flatten() {
            let mut one = json!({ "protocolVersion": "1.0", "catalogId": "one", "components": {} });
            one[group] = json!({ name.as_str(): entry });
            one["$defs"] = basic["$defs"].clone();
            if let Some(defs) = one["$defs"].as_object_mut() {
                defs.retain(|name, _| !["anyComponent", "anyFunction"].contains(&name.as_str()));
            }
            one_by_one.push(one);
        }
    }
    documents.extend(one_by_one);
    // Names that no entry of a catalog may have.
    for name in ["constructor", "a b"] {
        for group in ["components", "functions"] {
            let entry = match group {
                "components" => {
                    json!({ "type": "object", "properties": { "component": { "const": name } } })
                }
                _ => json!({ "type": "object", "returnType": "string" }),
            };
            let mut one = json!({ "protocolVersion": "1.0", "catalogId": "one", "components": {} });
            one[group] = json!({ name: entry });
            documents.push(one);
        }
    }
    let mut documents = bytes(documents);
    documents.sort();
    documents.dedup();
    documents
}

pub fn messages() -> Seeds {
    let gallery = gallery()
        .into_iter()
        .map(|messages| json!({ "messages": messages }));
    let shared = shared_cases().into_iter().map(|(documents, messages)| {
        // The target knows the Basic Catalog by its id. The whole of it is more than an input may have.
        let known = basic_id();
        let documents = documents.into_iter().map(|document| {
            let is_basic = document["catalogId"] == known;
            if is_basic {
                known.clone()
            } else {
                document
            }
        });
        json!({ "catalogs": documents.collect::<Vec<_>>(), "messages": messages })
    });
    // Ids of one byte more than they may have, for a surface and for a component.
    let long = "i".repeat(1_025);
    let ids = [(long.as_str(), "root"), ("s", long.as_str())].map(|(surface, component)| {
        json!({ "messages": [
            { "version": "1.0", "createSurface": { "surfaceId": surface, "catalogId": basic_id() } },
            { "version": "1.0", "updateComponents": { "surfaceId": surface, "components": [
                { "id": "root", "component": "Column", "children": [component] },
                { "id": component, "component": "Text", "text": "" },
            ] } },
        ] })
    });
    // More components with something wrong than a list of problems holds.
    let wrong: Vec<Value> = (0..120)
        .map(|at| json!({ "id": format!("c{at}"), "component": "None" }))
        .collect();
    let wrong = json!({ "messages": [
        { "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": basic_id(), "components": wrong } },
    ] });
    let mut all = bytes(gallery.chain(shared).chain(ids).chain([wrong]));
    all.retain(|input| input.len() < 60_000);
    all
}

/// Each surface of the gallery with a press of each of its buttons, its data, and what a page can draw.
pub fn pages() -> Seeds {
    let mut found = Vec::new();
    for messages in gallery() {
        let id = messages[0]["createSurface"]["surfaceId"].clone();
        let components = messages
            .iter()
            .flat_map(|message| list(&message["updateComponents"]["components"]));
        for component in components {
            let event = &component["action"]["event"];
            if event.is_null() {
                continue;
            }
            // What is bound may come back as anything, and what is written out as it was.
            let context = event["context"].as_object().into_iter().flatten();
            let context = context.map(|(name, value)| {
                let is_bound = value.get("@path").is_some() || value.get("@call").is_some();
                (
                    name.clone(),
                    if is_bound {
                        json!("typed")
                    } else {
                        value.clone()
                    },
                )
            });
            let action = json!({
                "name": event["name"], "surfaceId": id, "sourceComponentId": component["id"],
                "timestamp": "2026-12-24T10:00:00.000Z", "context": context.collect::<Map<_, _>>(),
            });
            let id = id.as_str().unwrap_or_default();
            // Once with a surface that was asked for its data, and once with one that was not.
            for asked in [json!([id]), json!([])] {
                found.push(json!({
                    "messages": messages, "action": action, "asked": asked,
                    "data": { "version": "1.0", "surfaces": { id: { "note": "typed", "rows": [1, 2.5, null] } } },
                    "capabilities": { "1.0": { "supportedCatalogIds": [basic_id()] } },
                }));
            }
        }
    }
    bytes(found)
}

/// Two surfaces that a server could paint one after the other: a surface of the gallery as it is, and with
/// its data gone, or that of another one.
pub fn surfaces() -> Seeds {
    let mut all = Vec::new();
    for messages in gallery() {
        let mut components = Map::new();
        let mut data = json!({});
        for message in &messages {
            for body in ["createSurface", "updateComponents"] {
                for component in list(&message[body]["components"]) {
                    let id = component["id"].as_str().unwrap_or_default();
                    components.insert(id.to_owned(), component.clone());
                }
            }
            if let Some(first) = message["createSurface"].get("dataModel") {
                data = first.clone();
            }
            let write = &message["updateDataModel"];
            if write["path"].as_str().is_none_or(|path| path == "/") && write["value"].is_object() {
                data = write["value"].clone();
            }
        }
        let components: Vec<Value> = components
            .into_iter()
            .map(|(_, component)| component)
            .collect();
        all.push(json!({ "components": components, "data": data }));
    }
    let mut found = Vec::new();
    for (index, surface) in all.iter().enumerate() {
        let mut without = surface.clone();
        without["data"] = json!({});
        found.push(json!({ "old": without, "new": surface }));
        found.push(json!({ "old": surface, "new": all[(index + 1) % all.len()] }));
        found.push(json!({ "old": surface, "new": surface }));
    }
    let row = |id: u32, text: &str| json!({ "id": id, "text": text });
    let table = |rows: Value| {
        let row = json!({ "id": "row", "component": "Text", "text": { "@path": "text" } });
        let list = json!({ "id": "root", "component": "List", "children": { "componentId": "row", "path": "/rows" } });
        json!({ "components": [list, row], "data": { "rows": rows, "note": "", "more": { "a": 1 } } })
    };
    found.push(json!({ "old": table(json!([row(1, "one"), row(2, "two")])), "new": table(json!([row(1, "one"), row(2, "2"), row(3, "three")])) }));
    found.push(json!({ "old": table(json!([row(1, "one"), row(2, "two")])), "new": table(json!([row(2, "two")])) }));
    // One number in each of more rows than there may be changes. The text beside it makes writing it alone worth it.
    let rows = |n: u32| {
        let rows = (0..210).map(|id| json!({ "n": n, "text": format!("{id:0100}") }));
        table(rows.collect())
    };
    found.push(json!({ "old": rows(1), "new": rows(2) }));
    bytes(found)
}

/// Whole requests, good and broken.
fn run_inputs(kind: &str) -> Vec<Value> {
    folder(&format!("{AG_UI}/fixtures/RunAgentInput/{kind}"))
}

pub fn requests() -> Seeds {
    let mut found = bytes(run_inputs("valid").into_iter().chain(run_inputs("invalid")));
    found.push(b"{\"threadId\":\"t\",".to_vec());
    // One byte more than an id may have, and one message more than a request.
    let input = json!({ "threadId": "t", "runId": "r", "messages": [] });
    for (name, value) in [
        ("threadId", json!("i".repeat(257))),
        ("runId", json!("i".repeat(257))),
        (
            "messages",
            (0..201)
                .map(|id| json!({ "id": id.to_string(), "role": "user", "content": "" }))
                .collect(),
        ),
    ] {
        let mut input = input.clone();
        input[name] = value;
        found.push(input.to_string().into_bytes());
    }
    found
}

pub fn patches() -> Seeds {
    let vectors = ["tests", "spec_tests"].map(|name| {
        read(&repository(&format!(
            "packages/ag-ui/tests/fixtures/json-patch/{name}.json"
        )))
    });
    // What one operation made, the next ones copy, move and change.
    let made = json!({ "doc": { "a": { "b": [0] } }, "patch": [
        { "op": "add", "path": "/a/b/-", "value": { "c": 1 } }, { "op": "copy", "from": "/a", "path": "/d" },
        { "op": "add", "path": "/d/b/-", "value": 2 }, { "op": "move", "from": "/d/b/1", "path": "/a/e" },
        { "op": "replace", "path": "/a/e/c", "value": [] }, { "op": "remove", "path": "/a/b/0" },
    ] });
    // Its parent is there, so nothing but the rule about these names refuses it.
    let prototype = json!({ "doc": { "a": { "b": 1 } }, "patch": [{ "op": "add", "path": "/a/constructor", "value": 1 }] });
    // 20 lists of 4,999 numbers are 100,001 values with the object around them, one too many.
    let copies = (0..19).map(|to| json!({ "op": "copy", "from": "/a", "path": format!("/{to}") }));
    let large = json!({ "doc": { "a": vec![1; 4_999] }, "patch": copies.collect::<Vec<_>>() });
    let vectors = vectors
        .iter()
        .flat_map(list)
        .chain([&made, &prototype, &large]);
    bytes(vectors.map(|vector| json!({ "state": vector["doc"], "patch": vector["patch"] })))
}

/// Requests of one page on one thread, each with what the agent does in its run and how that ends.
pub fn threads() -> Seeds {
    let ask = |run: &str, more: Value| {
        let words = json!({ "id": format!("m-{run}"), "role": "user", "content": "What is open?" });
        let mut input =
            json!({ "threadId": "t", "runId": run, "messages": [words], "state": { "n": 1 } });
        for (name, value) in more.as_object().into_iter().flatten() {
            input[name] = value.clone();
        }
        input
    };
    let mut found = Vec::new();
    for stream in folder(&format!("{AG_UI}/conformance/streams")) {
        let ends = ["RUN_STARTED", "RUN_FINISHED", "RUN_ERROR"];
        let events = list(&stream["stream"]).iter();
        let events = events.filter(|event| {
            event["type"]
                .as_str()
                .is_none_or(|name| !ends.contains(&name))
        });
        let events: Vec<&Value> = events.collect();
        found.push(json!([
            { "input": ask("r-1", json!({})), "events": events, "end": "complete" },
            { "input": ask("r-2", json!({})), "events": events, "end": "drop" },
            { "input": ask("r-3", json!({})), "events": [], "end": "complete" },
        ]));
    }
    for input in run_inputs("valid") {
        found.push(json!([{ "input": input, "events": [], "end": "complete" }]));
    }
    // More messages, and more activities, than a thread keeps.
    let messages = (0..210).map(
        |id| json!({ "type": "TEXT_MESSAGE_CHUNK", "messageId": format!("a-{id}"), "delta": "x" }),
    );
    let activities = (0..70).map(|id| {
        json!({ "type": "ACTIVITY_SNAPSHOT", "messageId": format!("s-{id}"), "activityType": "x", "content": {} })
    });
    for events in [messages.collect::<Value>(), activities.collect()] {
        found
            .push(json!([{ "input": ask("r-1", json!({})), "events": events, "end": "complete" }]));
    }
    // Activities that change, in the run that sent them and in the next one.
    let paint = |id: &str, rows: Value| json!({ "type": "ACTIVITY_SNAPSHOT", "messageId": id, "activityType": "x", "content": { "rows": rows }, "replace": false });
    let change = json!({ "type": "ACTIVITY_DELTA", "messageId": "s", "activityType": "x", "patch": [
        { "op": "add", "path": "/rows/-", "value": 3 },
        { "op": "remove", "path": "/rows/0" },
    ] });
    found.push(json!([
        { "input": ask("r-1", json!({})), "events": [paint("s", json!([1, 2])), change], "end": "complete" },
        { "input": ask("r-2", json!({})), "events": [change, paint("s", json!([])), paint("s-2", json!([]))], "end": "complete" },
    ]));
    // Ids that are there twice, and a result and a call that no message can hold.
    let said = |id: &str, role: &str, more: Value| {
        let mut message = json!({ "id": id, "role": role, "content": "x" });
        for (name, value) in more.as_object().into_iter().flatten() {
            message[name] = value.clone();
        }
        message
    };
    let calls = json!({ "toolCalls": [{ "id": "c", "type": "function", "function": { "name": "look", "arguments": "{}" } }] });
    let messages = json!([
        said("a", "assistant", calls),
        said(
            "s",
            "activity",
            json!({ "activityType": "x", "content": {} })
        ),
        said("a", "assistant", json!({})),
        said("s", "user", json!({})),
        said("r", "tool", json!({ "toolCallId": "nobody's" })),
        said("s-2", "assistant", json!({})),
        said(
            "s-2",
            "activity",
            json!({ "activityType": "x", "content": {} })
        ),
    ]);
    let in_its_place =
        json!({ "type": "MESSAGES_SNAPSHOT", "messages": [said("p", "assistant", json!({}))] });
    let events = json!([
        paint("s", json!([])),
        { "type": "MESSAGES_SNAPSHOT", "messages": messages },
        { "type": "TOOL_CALL_CHUNK", "toolCallId": "s", "toolCallName": "look", "delta": "{}" },
    ]);
    found.push(json!([
        { "input": ask("r-1", json!({})), "events": events, "end": "complete" },
        { "input": ask("r-2", json!({})), "events": [paint("p", json!([])), in_its_place], "end": "complete" },
    ]));
    let tools =
        json!([{ "name": "confirm", "description": "Asks.", "parameters": { "type": "object" } }]);
    let call = json!([
        { "type": "TOOL_CALL_START", "toolCallId": "c", "toolCallName": "confirm", "parentMessageId": "a" },
        { "type": "TOOL_CALL_ARGS", "toolCallId": "c", "delta": "{}" },
        { "type": "TOOL_CALL_END", "toolCallId": "c" },
    ]);
    let result = json!([{ "id": "c-result", "role": "tool", "toolCallId": "c", "content": "yes" }]);
    found.push(json!([
        { "input": ask("r-1", json!({ "tools": tools })), "events": call, "end": "complete" },
        { "input": ask("r-2", json!({ "tools": tools, "messages": result })), "events": [], "end": "complete" },
        { "input": ask("r-3", json!({ "tools": tools, "messages": result })), "events": [], "end": "complete" },
        { "input": ask("r-4", json!({ "messages": [], "forwardedProps": { "forma": { "replay": { "version": 1 } } } })), "events": [], "end": "complete" },
    ]));
    let question = json!([{ "id": "q", "reason": "confirmation", "message": "Send it?" }]);
    let answer =
        |status: &str| json!([{ "interruptId": "q", "status": status, "payload": { "ok": true } }]);
    found.push(json!([
        { "input": ask("r-1", json!({})), "events": [], "end": "interrupt", "interrupts": question },
        { "input": ask("r-2", json!({})), "events": [], "end": "complete" },
        { "input": ask("r-3", json!({ "resume": answer("resolved") })), "events": [], "end": "complete" },
        { "input": ask("r-4", json!({ "resume": answer("resolved") })), "events": [], "end": "fail" },
        { "input": ask("r-5", json!({ "resume": answer("cancelled") })), "events": [], "end": "cancel" },
    ]));
    bytes(found)
}
