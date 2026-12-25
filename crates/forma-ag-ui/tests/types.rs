//! The generated serde types: a tolerant reader and a strict writer.

use std::collections::BTreeMap;

use forma_ag_ui::types::{
    AddOperation, ContentPart, Event, JsonPatchOperation, Message, ResumeEntryStatus,
    RunAgentInput, RunErrorEvent, RunFinishedEvent, RunFinishedOutcome, TextMessageContentEvent,
    TextMessageRole, TextMessageStartEvent, ToolCall, UserMessageContent,
};
use serde_json::{json, Value};

fn event(value: Value) -> Result<Event, serde_json::Error> {
    serde_json::from_value(value)
}

#[test]
fn an_absent_optional_is_left_out_and_null_is_never_written() {
    let start = Event::TextMessageStart(TextMessageStartEvent {
        message_id: "m1".to_owned(),
        ..Default::default()
    });
    assert_eq!(
        serde_json::to_string(&start).unwrap(),
        r#"{"type":"TEXT_MESSAGE_START","messageId":"m1"}"#
    );

    // A null that code puts where a value is optional is left out too.
    let error = RunErrorEvent {
        message: "m".to_owned(),
        raw_event: Some(Value::Null),
        ..Default::default()
    };
    assert_eq!(
        serde_json::to_string(&Event::RunError(error)).unwrap(),
        r#"{"type":"RUN_ERROR","message":"m"}"#
    );

    // A null that is data is written: a required value that may be any JSON.
    let custom = event(json!({"type": "CUSTOM", "name": "n", "value": null})).unwrap();
    assert_eq!(
        serde_json::to_string(&custom).unwrap(),
        r#"{"type":"CUSTOM","name":"n","value":null}"#
    );
}

#[test]
fn null_is_not_a_way_to_write_absent() {
    for property in [
        "timestamp",
        "rawEvent",
        "metadata",
        "role",
        "name",
        "subagentRunId",
    ] {
        let mut value = json!({"type": "TEXT_MESSAGE_START", "messageId": "m1"});
        value[property] = Value::Null;
        assert!(event(value).is_err(), "{property}: null was read as absent");
    }
    assert!(event(json!({"type": "TEXT_MESSAGE_START", "messageId": "m1", "name": "n"})).is_ok());
}

#[test]
fn a_known_event_with_a_wrong_value_is_an_error_that_names_the_field() {
    let wrong =
        event(json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m1", "delta": 5})).unwrap_err();
    assert!(wrong.to_string().contains("expected a string"), "{wrong}");
    let missing = event(json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m1"})).unwrap_err();
    assert!(
        missing.to_string().contains("missing field `delta`"),
        "{missing}"
    );
    assert!(event(json!({"messageId": "m1"}))
        .unwrap_err()
        .to_string()
        .contains("missing field `type`"));
    assert!(event(json!({"type": 7}))
        .unwrap_err()
        .to_string()
        .contains("`type` must be a string"));
    assert!(event(json!("TEXT_MESSAGE_END")).is_err());

    // A constant that is not a union's tag is checked as well.
    let call =
        json!({"id": "c", "type": "procedure", "function": {"name": "n", "arguments": "{}"}});
    assert!(serde_json::from_value::<ToolCall>(call).is_err());
}

#[test]
fn an_unknown_property_is_ignored() {
    let read = event(json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m1", "delta": "d", "somethingNewer": true})).unwrap();
    let expected = TextMessageContentEvent {
        message_id: "m1".to_owned(),
        delta: "d".to_owned(),
        ..Default::default()
    };
    assert_eq!(read, Event::TextMessageContent(expected));
    assert!(
        !serde_json::to_string(&read)
            .unwrap()
            .contains("somethingNewer"),
        "a strict writer"
    );
}

#[test]
fn an_unknown_event_type_is_kept_as_it_arrived() {
    let newer = json!({"type": "SOMETHING_NEWER", "payload": {"a": [1, null]}});
    let read = event(newer.clone()).unwrap();
    let Event::Unknown(object) = &read else {
        panic!("{read:?}")
    };
    assert_eq!(object.get("type"), Some(&json!("SOMETHING_NEWER")));
    assert_eq!(serde_json::to_value(&read).unwrap(), newer);
}

#[test]
fn an_unknown_union_member_is_kept_where_it_is() {
    let input: RunAgentInput = serde_json::from_value(json!({
        "threadId": "t",
        "runId": "r",
        "messages": [
            {"id": "1", "role": "narrator", "content": "x"},
            {"id": "2", "role": "user", "content": [{"type": "sticker", "pack": 3}, {"type": "text", "text": "hi"}]}
        ],
        "resume": [{"interruptId": "i", "status": "expired"}]
    }))
    .unwrap();
    assert!(matches!(&input.messages[0], Message::Unknown(object) if object["role"] == "narrator"));
    let Message::User(user) = &input.messages[1] else {
        panic!("{:?}", input.messages[1])
    };
    let UserMessageContent::Array(parts) = &user.content else {
        panic!("{:?}", user.content)
    };
    assert!(matches!(&parts[0], ContentPart::Unknown(object) if object["pack"] == 3));
    assert!(matches!(&parts[1], ContentPart::Text(part) if part.text == "hi"));
    assert_eq!(
        input.resume.unwrap()[0].status,
        ResumeEntryStatus::Unknown("expired".to_owned())
    );

    let finished: RunFinishedEvent = serde_json::from_value(
        json!({"type": "RUN_FINISHED", "threadId": "t", "runId": "r", "outcome": {"type": "paused", "until": 5}}),
    )
    .unwrap();
    assert!(matches!(
        finished.outcome,
        Some(RunFinishedOutcome::Unknown(_))
    ));
}

#[test]
fn a_known_union_member_with_a_wrong_value_is_an_error_not_an_unknown_member() {
    let malformed = json!({"threadId": "t", "runId": "r", "messages": [{"id": "1", "role": "user", "content": 5}]});
    let error = serde_json::from_value::<RunAgentInput>(malformed).unwrap_err();
    assert!(
        error.to_string().contains("expected string or array"),
        "{error}"
    );
    let no_source = json!({"type": "image"});
    assert!(serde_json::from_value::<ContentPart>(no_source)
        .unwrap_err()
        .to_string()
        .contains("missing field `source`"));
}

#[test]
fn an_enumeration_reads_and_writes_its_values_and_keeps_one_it_does_not_know() {
    assert_eq!(
        serde_json::from_value::<TextMessageRole>(json!("assistant")).unwrap(),
        TextMessageRole::Assistant
    );
    assert_eq!(
        serde_json::to_value(TextMessageRole::Developer).unwrap(),
        json!("developer")
    );
    let newer = serde_json::from_value::<TextMessageRole>(json!("narrator")).unwrap();
    assert_eq!(newer, TextMessageRole::Unknown("narrator".to_owned()));
    assert_eq!(serde_json::to_value(newer).unwrap(), json!("narrator"));
    assert!(serde_json::from_value::<TextMessageRole>(json!(5)).is_err());
}

#[test]
fn a_json_patch_operation_keeps_members_it_does_not_define() {
    let patch = json!([{"op": "remove", "path": "/a", "value": "left over"}, {"op": "add", "path": "/b", "value": null}]);
    let read: Vec<JsonPatchOperation> = serde_json::from_value(patch.clone()).unwrap();
    let JsonPatchOperation::Remove(remove) = &read[0] else {
        panic!("{:?}", read[0])
    };
    assert_eq!(
        remove.additional,
        BTreeMap::from([("value".to_owned(), json!("left over"))])
    );
    assert_eq!(serde_json::to_value(&read).unwrap(), patch);

    let add = AddOperation {
        path: "/n".to_owned(),
        value: json!(1),
        ..Default::default()
    };
    assert_eq!(
        serde_json::to_string(&JsonPatchOperation::Add(add)).unwrap(),
        r#"{"op":"add","path":"/n","value":1}"#
    );
}

#[test]
fn an_open_object_is_written_in_one_order() {
    let metadata = |keys: [&str; 3]| -> BTreeMap<String, Value> {
        keys.into_iter()
            .map(|key| (key.to_owned(), json!(1)))
            .collect()
    };
    let write = |keys| {
        let error = RunErrorEvent {
            message: "m".to_owned(),
            metadata: Some(metadata(keys)),
            ..Default::default()
        };
        serde_json::to_string(&Event::RunError(error)).unwrap()
    };
    assert_eq!(write(["b", "c", "a"]), write(["a", "b", "c"]));
    assert_eq!(
        write(["c", "a", "b"]),
        r#"{"type":"RUN_ERROR","message":"m","metadata":{"a":1,"b":1,"c":1}}"#
    );
}

#[test]
fn a_whole_number_is_read_as_json_schema_reads_it() {
    let at = |timestamp: Value| {
        event(json!({"type": "RUN_ERROR", "message": "m", "timestamp": timestamp}))
    };
    let Event::RunError(read) = at(json!(1_700_000_000_000.0)).unwrap() else {
        panic!()
    };
    assert_eq!(read.timestamp, Some(1_700_000_000_000));
    assert_eq!(
        serde_json::to_value(Event::RunError(read)).unwrap()["timestamp"].to_string(),
        "1700000000000"
    );
    assert!(matches!(
        at(json!(-5)).unwrap(),
        Event::RunError(RunErrorEvent {
            timestamp: Some(-5),
            ..
        })
    ));
    for wrong in [
        json!(1.5),
        json!("1"),
        json!(1e300),
        Value::Null,
        json!(true),
    ] {
        assert!(at(wrong.clone()).is_err(), "{wrong}");
    }
    // A count has no sign.
    let usage = |tokens: Value| {
        event(json!({"type": "RUN_ERROR", "message": "m", "usage": [{"inputTokens": tokens}]}))
    };
    assert!(usage(json!(3.0)).is_ok());
    assert!(usage(json!(-1)).is_err());
    assert!(usage(json!(-1.0)).is_err());
}

#[test]
fn an_object_is_not_read_from_an_array() {
    let call =
        json!({"id": "c", "type": "function", "function": {"name": "rm", "arguments": "{}"}});
    assert!(serde_json::from_value::<ToolCall>(call).is_ok());
    for text in [
        r#"{"id": "c", "type": "function", "function": ["rm", "{}"]}"#,
        r#"["c", "function", {"name": "rm", "arguments": "{}"}]"#,
    ] {
        let error = serde_json::from_str::<ToolCall>(text).unwrap_err();
        assert!(
            error.to_string().contains("invalid type: sequence"),
            "{error}"
        );
    }
    let usage = json!({"type": "RUN_ERROR", "message": "m", "usage": [["a", "b"]]});
    assert!(event(usage).is_err());
}

#[test]
fn a_member_read_on_its_own_must_have_its_constant() {
    let read = |value: Value| serde_json::from_value::<TextMessageStartEvent>(value);
    assert!(read(json!({"type": "TEXT_MESSAGE_START", "messageId": "m"})).is_ok());
    let other = read(json!({"type": "RUN_ERROR", "messageId": "m"})).unwrap_err();
    assert_eq!(other.to_string(), "`type` must be `TEXT_MESSAGE_START`");
    let absent = read(json!({"messageId": "m"})).unwrap_err();
    assert_eq!(absent.to_string(), "missing field `type`");
    for wrong in [
        Value::Null,
        json!(1),
        json!({"TEXT_MESSAGE_START": null}),
        json!(["TEXT_MESSAGE_START"]),
    ] {
        assert!(
            read(json!({"type": wrong, "messageId": "m"})).is_err(),
            "{wrong}"
        );
    }
}

#[test]
fn an_enumeration_is_not_read_from_an_object() {
    assert!(serde_json::from_value::<TextMessageRole>(json!({"assistant": null})).is_err());
    assert!(serde_json::from_str::<TextMessageRole>(r#"{"assistant": null}"#).is_err());
    let call =
        json!({"id": "c", "type": {"function": null}, "function": {"name": "n", "arguments": ""}});
    assert!(serde_json::from_value::<ToolCall>(call).is_err());
}

#[test]
fn a_name_given_twice_is_refused_by_a_struct_and_the_last_one_counts_in_a_union() {
    let twice = r#"{"threadId": "a", "threadId": "b", "runId": "r", "messages": []}"#;
    let error = serde_json::from_str::<RunAgentInput>(twice).unwrap_err();
    assert!(error.to_string().contains("duplicate field"), "{error}");
    let twice =
        r#"{"type": "RUN_ERROR", "type": "TEXT_MESSAGE_END", "messageId": "a", "messageId": "b"}"#;
    let Event::TextMessageEnd(end) = serde_json::from_str(twice).unwrap() else {
        panic!("the last type chooses")
    };
    assert_eq!(end.message_id, "b");
}
