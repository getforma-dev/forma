//! What has to hold for any input of the parsers of this crate. libFuzzer calls these through
//! `fuzz/agent-ui/`, and `tests/fuzz.rs` calls them for a moment in each run of the tests.
//!
//! Each one reads its input, gives whether the crate took it, and panics when a property does not hold.

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

use axum::body::to_bytes;
use axum::http::StatusCode;
use forma_ag_ui::types::{Event, Interrupt, Message, Tool};
use forma_ag_ui::{
    count_values, parse_input, DefaultTrustPolicy, Limits, MemoryThreadStore, Run, RunEndpoint,
    Sequencer, Stored, Thread, ThreadSink, ThreadStore,
};
use serde_json::{json, Value};

use crate::support::http::{replay, request, Server};
use crate::support::reader::{patched, Reader};

/// `docs/design/agent-ui/SECURITY.md`, section 6.
const MAX_DEPTH: usize = 64;
const MAX_ID: usize = 256;
const MAX_STATE: usize = 100_000;
const KEPT_MESSAGES: usize = 200;
const KEPT_ACTIVITIES: usize = 64;

/// Levels of objects and lists, as the reader of a request counts them.
fn depth(value: &Value) -> usize {
    match value {
        Value::Array(items) => 1 + items.iter().map(depth).max().unwrap_or(0),
        Value::Object(object) => 1 + object.values().map(depth).max().unwrap_or(0),
        _ => 0,
    }
}

pub(crate) fn exercise_request(input: &[u8]) -> bool {
    let limits = Limits::default();
    let read = match parse_input(input, &limits) {
        Ok(read) => read,
        Err(refusal) => {
            assert!([400, 413, 422].contains(&refusal.status()), "{refusal:?}");
            if refusal.code() == "MALFORMED_JSON" {
                assert!(
                    serde_json::from_slice::<Value>(input).is_err(),
                    "JSON is said not to be"
                );
            }
            return false;
        }
    };
    assert!(
        std::str::from_utf8(input).is_ok(),
        "a request that is no text"
    );
    // Half a character, written as an escape, is JSON and no `Value`. It passes where nobody reads it.
    let deepest = serde_json::from_slice(input).map_or(0, |value| depth(&value));
    assert!(deepest <= MAX_DEPTH, "nested {deepest} deep");
    assert!(read.messages.len() <= limits.messages);
    assert!(read.thread_id.len() <= MAX_ID && read.run_id.len() <= MAX_ID);
    let written = serde_json::to_vec(&read).expect("a request is JSON");
    assert_eq!(
        parse_input(&written, &limits),
        Ok(read),
        "the same request, written from its type"
    );
    true
}

/// A run whose state is `state`.
fn run_with(state: &Value) -> Option<Sequencer> {
    let mut run = Sequencer::new(&[], Some(state.clone())).ok()?;
    let started =
        json!({ "type": "RUN_STARTED", "threadId": "t", "runId": "r", "protocolVersion": "1.0" });
    run.check(&serde_json::from_value(started).expect("an event"))
        .expect("a run begins");
    Some(run)
}

/// Whether the run takes this change of its state.
fn takes(run: &mut Sequencer, operations: &Value) -> bool {
    let event = json!({ "type": "STATE_DELTA", "delta": operations });
    serde_json::from_value::<Event>(event).is_ok_and(|event| run.check(&event).is_ok())
}

/// Whether the state of the run is this one. RFC 6902 has an operation that asks, and it changes nothing.
fn holds(run: &mut Sequencer, state: &Value) -> bool {
    takes(run, &json!([{ "op": "test", "path": "", "value": state }]))
}

pub(crate) fn exercise_patch(input: &[u8]) -> bool {
    let Ok(input) = serde_json::from_slice::<Value>(input) else {
        return false;
    };
    let (state, patch) = (&input["state"], &input["patch"]);
    let (Some(mut whole), Some(mut one_by_one)) = (run_with(state), run_with(state)) else {
        return false;
    };
    // A state that no event can carry cannot be asked for.
    let (true, Some(operations)) = (holds(&mut whole, state), patch.as_array()) else {
        return false;
    };

    let is_taken = takes(&mut whole, patch);
    // One operation at a time goes another way through the code.
    let each = operations
        .iter()
        .all(|operation| takes(&mut one_by_one, &json!([operation])));
    if !is_taken {
        assert!(
            holds(&mut whole, state),
            "a patch that was refused changed the state"
        );
        return false;
    }
    assert!(each, "a patch is taken whose operations are not");
    let result = patched(state, patch).expect("the plain reading of RFC 6902 takes it too");
    assert!(depth(&result) < MAX_DEPTH && count_values(&result) <= MAX_STATE);
    // The event and the operation around it are three levels.
    if depth(&result) + 3 <= MAX_DEPTH {
        assert!(holds(&mut whole, &result), "the state is not {result}");
        assert!(
            holds(&mut one_by_one, &result),
            "one by one the state is not {result}"
        );
        assert!(
            !holds(&mut whole, &json!([result])),
            "a test that cannot hold passes"
        );
    }
    true
}

/// What the agent does in the run that is open.
async fn work(script: Value, mut run: Run<ThreadSink>) {
    for event in script["events"].as_array().into_iter().flatten() {
        // What the guard refuses is not sent, and the agent goes on.
        if let Ok(event) = serde_json::from_value::<Event>(event.clone()) {
            let _ = run.emit(event).await;
        }
    }
    let _ = match script["end"].as_str() {
        Some("complete") => run.complete().await.map(drop),
        Some("cancel") => run.cancel().await.map(drop),
        Some("fail") => run.fail("FAILED", "It did not work.").await.map(drop),
        Some("interrupt") => {
            let asked = serde_json::from_value::<Vec<Interrupt>>(script["interrupts"].clone());
            run.interrupt(asked.unwrap_or_default()).await.map(drop)
        }
        _ => return, // dropped, which ends it
    };
}

/// What holds for every thread that is kept.
fn is_kept_right(thread: &Thread) {
    let kept = serde_json::to_string(thread).expect("a thread is JSON");
    assert_eq!(
        serde_json::from_str::<Thread>(&kept).ok().as_ref(),
        Some(thread),
        "a thread comes back from a store as it was"
    );
    let (messages, activities) = (thread.entries().len(), thread.activities().count());
    assert!(messages <= KEPT_MESSAGES, "{messages} messages are kept");
    assert!(
        activities <= KEPT_ACTIVITIES,
        "{activities} activities are kept"
    );
    assert!(thread
        .state()
        .is_none_or(|state| count_values(state) <= MAX_STATE));
    let mut calls = BTreeSet::new();
    let mut ids = BTreeSet::new();
    for entry in thread.entries() {
        let message = serde_json::to_value(&entry.message).expect("a message is JSON");
        let id = message["id"].as_str().unwrap_or_default().to_owned();
        assert!(ids.insert(id.clone()), "two messages have the id {id:?}");
        for call in message["toolCalls"].as_array().into_iter().flatten() {
            calls.insert(call["id"].as_str().unwrap_or_default().to_owned());
        }
        if let Message::Tool(result) = &entry.message {
            assert!(
                calls.contains(&result.tool_call_id),
                "a result without its call: {result:?}"
            );
        }
    }
}

/// The thread keeps what the page was shown, or a reload would show the person something else.
fn is_as_shown(thread: &Thread, page: &Reader) {
    match thread.state() {
        Some(state) => assert_eq!(state, page.state(), "another state than the page has"),
        // One that no single event brings is not kept.
        None => {
            let state = page.state();
            let is_large = count_values(state) > MAX_STATE || state.to_string().len() > 1_000_000;
            assert!(
                is_large || depth(state) + 1 > MAX_DEPTH,
                "the state is not kept: {state}"
            );
        }
    }
    for entry in thread.entries() {
        let message = serde_json::to_value(&entry.message).expect("a message is JSON");
        let mut texts = vec![(
            format!("text/{}", text(&message["id"])),
            &message["content"],
        )];
        for call in message["toolCalls"].as_array().into_iter().flatten() {
            let arguments = &call["function"]["arguments"];
            texts.push((format!("call/{}", text(&call["id"])), arguments));
        }
        for (key, kept) in texts {
            if let Some(shown) = page.shown(&key) {
                assert_eq!(text(kept), shown, "another text of {key} than the page has");
            }
        }
    }
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

pub(crate) fn exercise_thread(input: &[u8]) -> bool {
    let Ok(input) = serde_json::from_slice::<Value>(input) else {
        return false;
    };
    let Some(turns) = input.as_array().filter(|turns| turns.len() <= 20) else {
        return false;
    };
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .start_paused(true)
        .build();
    runtime.expect("a runtime").block_on(conversation(turns))
}

async fn conversation(turns: &[Value]) -> bool {
    let store = Arc::new(MemoryThreadStore::new());
    let tool: Tool = serde_json::from_value(
        json!({ "name": "confirm", "description": "Asks.", "parameters": {} }),
    )
    .expect("a tool");
    let policy = DefaultTrustPolicy::new()
        .allow_state(|_| true)
        .allow_page_tool(tool, |_| true)
        .allow_context("page")
        .allow_forwarded_prop("view");
    let limits = Limits {
        requests_per_minute: usize::MAX,
        ..Limits::default()
    };
    let endpoint = RunEndpoint::new(Arc::clone(&store))
        .policy(policy)
        .limits(limits);
    // What the agent does next.
    let script = Arc::new(Mutex::new(Value::Null));
    let shared = Arc::clone(&script);
    let server = Server::new(endpoint, move |_, run| {
        work(shared.lock().unwrap().clone(), run)
    });

    let load = |thread_id: String| {
        let store = Arc::clone(&store);
        async move {
            store
                .load("ada", &thread_id)
                .await
                .expect("the store works")
        }
    };
    let mut all_taken = !turns.is_empty();
    for turn in turns {
        script.lock().unwrap().clone_from(turn);
        let thread_id = turn["input"]["threadId"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let before = load(thread_id.clone()).await;
        let runs = server.runs();
        let response = server.send(request("ada", turn["input"].to_string())).await;
        let status = response.status();
        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("a body");
        let after = load(thread_id.clone()).await;
        if status != StatusCode::OK {
            all_taken = false;
            assert!(status.is_client_error(), "{status}");
            let says: Value = serde_json::from_slice(&body).expect("a refusal is JSON");
            assert!(
                says["code"].is_string() && says["error"].is_string(),
                "{says}"
            );
            assert_eq!(
                server.runs(),
                runs,
                "a request that was refused reached the agent"
            );
            assert_eq!(
                is_same(before.as_ref(), after.as_ref()),
                Ok(()),
                "a request that was refused changed the thread"
            );
            continue;
        }
        let is_run = server.runs() > runs;
        let page_tools = if is_run {
            server
                .last_input()
                .page_tools()
                .iter()
                .map(|tool| tool.name.clone())
                .collect()
        } else {
            Vec::new()
        };
        let state = if is_run {
            server.last_input().state().clone()
        } else {
            turn["input"]["state"].clone()
        };
        let page = reads(&body, &page_tools, state);
        if let Some(stored) = &after {
            is_kept_right(&stored.thread);
            // Without a run of the agent the thread has its own state still, and the page what it sent.
            if is_run {
                is_as_shown(&stored.thread, &page);
            }
        }
        // A page that is loaded again gets the conversation, and that changes nothing.
        let response = server
            .send(request("ada", replay(&thread_id).to_string()))
            .await;
        if response.status() == StatusCode::OK {
            let body = to_bytes(response.into_body(), usize::MAX)
                .await
                .expect("a body");
            let page = reads(&body, &[], json!({}));
            if let Some(Stored { thread, .. }) = &after {
                if thread.state().is_some() {
                    is_as_shown(thread, &page);
                }
                // What does not fit into one event is left out, and the snapshot says so.
                let size = json!(thread).to_string().len();
                if size < 1_000_000 && !String::from_utf8_lossy(&body).contains("leftOut") {
                    for entry in thread.entries() {
                        let id = json!(entry.message)["id"].clone();
                        let shown = page.shown(&format!("text/{}", text(&id)));
                        assert!(shown.is_some(), "a page is not told of the message {id}");
                    }
                }
            }
        }
        let last = load(thread_id).await;
        assert_eq!(
            is_same(after.as_ref(), last.as_ref()),
            Ok(()),
            "a replay changed the thread"
        );
    }
    all_taken
}

fn is_same(one: Option<&Stored>, other: Option<&Stored>) -> Result<(), String> {
    let thread =
        |stored: Option<&Stored>| stored.map(|stored| (stored.revision, stored.thread.clone()));
    if thread(one) == thread(other) {
        Ok(())
    } else {
        Err(format!("{:?} and {:?}", thread(one), thread(other)))
    }
}

/// Reads a response as the standard asks a page to, and gives the page as it is then.
fn reads(body: &[u8], page_tools: &[String], state: Value) -> Reader {
    let names: Vec<&str> = page_tools.iter().map(String::as_str).collect();
    let mut page = Reader::new(&names, state);
    let text = std::str::from_utf8(body).expect("a stream is UTF-8");
    let mut events = 0;
    for block in text.split_terminator("\n\n") {
        let Some(data) = block.strip_prefix("data: ") else {
            assert!(
                block.starts_with(": "),
                "{block:?} is no event and no comment"
            );
            continue;
        };
        assert!(
            !data.contains(['\n', '\r']),
            "{data:?} is more than one line"
        );
        let event: Value = serde_json::from_str(data).expect("an event is JSON");
        if let Err(error) = page.read(&event) {
            panic!("{error}: {event}");
        }
        events += 1;
    }
    assert!(
        events > 1 && page.is_over(),
        "a stream that does not end: {text}"
    );
    page
}
