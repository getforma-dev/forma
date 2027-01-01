//! The bytes on the wire.

mod support;

use forma_ag_ui::sse::{frame, KEEP_ALIVE};
use forma_ag_ui::types::Event;
use serde_json::{json, Value};
use support::event;

const FIXTURE: &[u8] = include_bytes!("fixtures/frames.sse");

/// One event of each kind a run sends, with text that would break a careless encoder.
fn events() -> Vec<Event> {
    [
        json!({"type": "RUN_STARTED", "threadId": "t", "runId": "r", "protocolVersion": "1.0"}),
        json!({"type": "STEP_STARTED", "stepName": "answering"}),
        json!({"type": "TEXT_MESSAGE_START", "messageId": "m", "role": "assistant"}),
        json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m", "delta": "one\ntwo\r\nthree\rfour"}),
        json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m", "delta": "\n\ndata: {\"type\":\"RUN_FINISHED\"}\n\n"}),
        json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m", "delta": "\"quoted\" \\ </script> \u{0} \u{2028} é 日本 🎈"}),
        json!({"type": "TEXT_MESSAGE_END", "messageId": "m"}),
        json!({"type": "TEXT_MESSAGE_CHUNK", "messageId": "k", "delta": ""}),
        json!({"type": "TOOL_CALL_START", "toolCallId": "c", "toolCallName": "search", "parentMessageId": "m"}),
        json!({"type": "TOOL_CALL_ARGS", "toolCallId": "c", "delta": "{\"q\":\"a\\nb\"}"}),
        json!({"type": "TOOL_CALL_END", "toolCallId": "c"}),
        json!({"type": "TOOL_CALL_RESULT", "messageId": "x", "toolCallId": "c", "content": "3 found"}),
        json!({"type": "STATE_SNAPSHOT", "snapshot": {"line\nbreak": null, "n": 1.5}}),
        json!({"type": "STATE_DELTA", "delta": [{"op": "replace", "path": "/n", "value": 2}]}),
        json!({"type": "ACTIVITY_SNAPSHOT", "messageId": "a", "activityType": "search", "content": {"found": 0}}),
        json!({"type": "ACTIVITY_DELTA", "messageId": "a", "activityType": "search", "patch": [{"op": "remove", "path": "/found"}]}),
        json!({"type": "CUSTOM", "name": "n", "value": [1, "two"]}),
        json!({"type": "STEP_FINISHED", "stepName": "answering"}),
        json!({"type": "RUN_FINISHED", "threadId": "t", "runId": "r", "outcome": {"type": "success"}}),
        json!({"type": "RUN_ERROR", "message": "It failed.", "code": "FAILED"}),
    ]
    .map(event)
    .into()
}

#[test]
fn the_frames_equal_the_fixture_byte_for_byte() {
    let mut stream = Vec::new();
    for event in events() {
        stream.extend(frame(&event).unwrap());
    }
    stream.extend(KEEP_ALIVE);
    assert_eq!(
        String::from_utf8(stream).unwrap(),
        String::from_utf8(FIXTURE.to_vec()).unwrap()
    );
    assert!(!FIXTURE.contains(&b'\r'));
}

#[test]
fn a_reader_of_the_standards_grammar_gets_the_events_back() {
    let text = std::str::from_utf8(FIXTURE).unwrap();
    let blocks: Vec<_> = text.split_terminator("\n\n").collect();
    let (comment, frames) = blocks.split_last().unwrap();
    assert!(comment.starts_with(':'));
    let read = frames.iter().map(|block| {
        let data = block.strip_prefix("data: ").expect("one data line");
        assert!(!data.contains('\n'), "{data}");
        serde_json::from_str::<Event>(data).unwrap()
    });
    assert_eq!(read.collect::<Vec<_>>(), events());
}

#[test]
fn a_value_nested_too_deep_is_an_error() {
    let nested = |levels: usize| (0..levels).fold(json!("[{"), |inner, _| json!([inner]));
    let custom = |value: Value| event(json!({"type": "CUSTOM", "name": "n", "value": value}));
    assert!(frame(&custom(nested(63))).is_ok());
    assert!(frame(&custom(nested(64))).is_err());
    // Only what is open counts, not brackets in a row or inside a string.
    assert!(frame(&custom(json!(vec![json!([]); 100]))).is_ok());
    assert!(frame(&custom(json!("[".repeat(100) + "\\\"["))).is_ok());
}
