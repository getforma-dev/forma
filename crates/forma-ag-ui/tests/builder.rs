//! `Run` and `Sequencer`: a legal stream is easy, and an illegal one is refused.
//! The names are the ones the acceptance matrix gives (rows P-01 to P-30).

mod support;

use std::collections::{BTreeMap, BTreeSet};

use forma_ag_ui::types::{Event, Message, RunFinishedOutcome, TokenUsage};
use forma_ag_ui::{
    count_values, Run, RunError, RunIds, SequenceError, Sequencer, PROTOCOL_VERSION, RUN_ABANDONED,
};
use serde_json::{json, Value};
use support::reader::Reader;
use support::{abandon, event, refused, run, send, Page};

fn started() -> Value {
    json!({"type": "RUN_STARTED", "threadId": "t", "runId": "r", "protocolVersion": "1.0"})
}
fn finished() -> Value {
    json!({"type": "RUN_FINISHED", "threadId": "t", "runId": "r"})
}
fn text_start(id: &str) -> Value {
    json!({"type": "TEXT_MESSAGE_START", "messageId": id})
}
fn text_content(id: &str) -> Value {
    json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": id, "delta": "d"})
}
fn text_end(id: &str) -> Value {
    json!({"type": "TEXT_MESSAGE_END", "messageId": id})
}
fn text_chunk(id: &str) -> Value {
    json!({"type": "TEXT_MESSAGE_CHUNK", "messageId": id, "delta": "d"})
}
fn call_start(id: &str, tool: &str) -> Value {
    json!({"type": "TOOL_CALL_START", "toolCallId": id, "toolCallName": tool})
}
fn call_args(id: &str) -> Value {
    json!({"type": "TOOL_CALL_ARGS", "toolCallId": id, "delta": "{}"})
}
fn call_end(id: &str) -> Value {
    json!({"type": "TOOL_CALL_END", "toolCallId": id})
}
fn call_chunk(id: &str, tool: &str) -> Value {
    json!({"type": "TOOL_CALL_CHUNK", "toolCallId": id, "toolCallName": tool, "delta": "{}"})
}
fn call_result(id: &str) -> Value {
    json!({"type": "TOOL_CALL_RESULT", "messageId": format!("result-{id}"), "toolCallId": id, "content": "ok"})
}
fn step_started(name: &str) -> Value {
    json!({"type": "STEP_STARTED", "stepName": name})
}
fn step_finished(name: &str) -> Value {
    json!({"type": "STEP_FINISHED", "stepName": name})
}
fn state_delta(patch: Value) -> Value {
    json!({"type": "STATE_DELTA", "delta": patch})
}
fn activity(id: &str) -> Value {
    json!({"type": "ACTIVITY_SNAPSHOT", "messageId": id, "activityType": "search", "content": {"found": 0}})
}
fn activity_delta(id: &str, patch: Value) -> Value {
    json!({"type": "ACTIVITY_DELTA", "messageId": id, "activityType": "search", "patch": patch})
}
/// The same event with more members.
fn with(mut value: Value, more: Value) -> Value {
    let more = more.as_object().expect("members").clone();
    value.as_object_mut().expect("an event").extend(more);
    value
}
fn by(value: Value, subagent: &str) -> Value {
    with(value, json!({"subagentRunId": subagent}))
}
fn outcome(value: Value) -> RunFinishedOutcome {
    serde_json::from_value(value).expect("an outcome")
}
fn interrupted() -> RunFinishedOutcome {
    outcome(json!({"type": "interrupt", "interrupts": [{"id": "i", "reason": "approval"}]}))
}
fn already(kind: &'static str, id: &str) -> SequenceError {
    SequenceError::AlreadyOpen {
        kind,
        id: id.into(),
    }
}
fn not_open(kind: &'static str, id: &str) -> SequenceError {
    SequenceError::NotOpen {
        kind,
        id: id.into(),
    }
}
fn contradicts(id: &str, field: &'static str) -> SequenceError {
    SequenceError::Contradicts {
        id: id.into(),
        field,
    }
}

/// Feeds a sequencer a whole stream and gives its answer to the last event.
fn answer(stream: &[Value]) -> Result<(), SequenceError> {
    let mut sequencer = Sequencer::new(&["confirm".into()], Some(json!({}))).expect("a sequencer");
    let (last, prefix) = stream.split_last().expect("an event");
    for value in prefix {
        let taken = sequencer.check(&event(value.clone()));
        assert_eq!(taken, Ok(()), "{value}");
    }
    sequencer.check(&event(last.clone()))
}

#[tokio::test]
async fn a_run_in_a_few_lines_is_a_whole_legal_stream() {
    let page = Page::default();
    let mut run = Run::start(page.clone(), RunIds::new("t", "r"), &[], None)
        .await
        .unwrap();
    run.step_start("answering").await.unwrap();
    run.text_start("m").await.unwrap();
    run.text_content("m", "Hello.").await.unwrap();
    // The step and the message are left open.
    run.complete().await.unwrap();
    assert_eq!(
        page.events(),
        [
            started(),
            step_started("answering"),
            with(text_start("m"), json!({"role": "assistant"})),
            with(text_content("m"), json!({"delta": "Hello."})),
            text_end("m"),
            step_finished("answering"),
            with(finished(), json!({"outcome": {"type": "success"}})),
        ]
    );
}

#[tokio::test]
async fn an_event_type_or_outcome_the_schema_does_not_describe_is_refused() {
    let described = |path: &str, error: SequenceError| {
        assert!(
            matches!(&error, SequenceError::NotDescribed { path: at, .. } if at == path),
            "{error:?}"
        );
    };
    described(
        "/type",
        refused([], json!({"type": "THINKING_START"})).await,
    );
    described(
        "/role",
        refused([], with(text_start("m"), json!({"role": "robot"}))).await,
    );
    let part = json!({"content": [{"type": "tool-call"}]});
    described(
        "/content/0/type",
        refused([], with(call_result("c"), part)).await,
    );
    let operation = json!([{"op": "merge", "path": "/n", "value": 1}]);
    described("/delta/0/op", refused([], state_delta(operation)).await);
    let pointer = json!([{"op": "remove", "path": "n"}]);
    described("/delta/0/path", refused([], state_delta(pointer)).await);

    // A known type inside `Unknown` would pass the schema and miss the rules.
    let hidden = Event::Unknown(serde_json::from_value(text_start("m")).unwrap());
    let (mut run, page) = support::run().await;
    match run.emit(hidden).await {
        Err(RunError::Sequence(error)) => described("/type", error),
        other => panic!("not refused: {other:?}"),
    }
    assert_eq!(page.types(), ["RUN_STARTED"]);

    // The same member twice in one object: readers differ on which one counts.
    let mut twice = event(state_delta(
        json!([{"op": "replace", "path": "/n", "value": 2}]),
    ));
    if let Event::StateDelta(event) = &mut twice {
        if let forma_ag_ui::types::JsonPatchOperation::Replace(operation) = &mut event.delta[0] {
            operation.additional.insert("path".into(), json!("/other"));
        }
    }
    let error = run.emit(twice).await;
    assert!(
        matches!(error, Err(RunError::Sequence(SequenceError::NotDescribed { path, .. })) if path == "/delta/0/path")
    );

    for unknown in [json!({"type": "paused"}), json!({"type": "success"})] {
        let (run, page) = support::run().await;
        let map: BTreeMap<String, Value> = serde_json::from_value(unknown).unwrap();
        let error = run.finish(RunFinishedOutcome::Unknown(map)).await;
        assert!(matches!(
            error,
            Err(RunError::Sequence(SequenceError::NotDescribed { .. }))
        ));
        assert_eq!(page.types(), ["RUN_STARTED", "RUN_ERROR"]);
    }
}

#[tokio::test]
async fn an_event_nested_too_deep_is_an_error_and_not_a_stack_overflow() {
    let nested = |levels: usize| (0..levels).fold(json!(1), |inner, _| json!([inner]));
    let (mut run, page) = run().await;
    run.custom("deep", nested(63)).await.unwrap();
    let refused = run.custom("deeper", nested(64)).await;
    assert_eq!(refused, Err(SequenceError::TooDeep.into()));
    // Deep enough to overflow a test thread if anything recursed into it.
    let mut bottomless = json!(1);
    for _ in 0..200_000 {
        bottomless = Value::Array(vec![bottomless]);
    }
    let event = Event::Custom(forma_ag_ui::types::CustomEvent {
        value: bottomless,
        ..Default::default()
    });
    let mut sequencer = Sequencer::default();
    assert_eq!(sequencer.check(&event), Err(SequenceError::TooDeep));
    std::mem::forget(event); // freeing it recurses, which is serde_json's
    assert_eq!(page.types(), ["RUN_STARTED", "CUSTOM"]);
    let start = Run::start(Vec::new(), RunIds::new("t", "r"), &[], Some(nested(65))).await;
    assert_eq!(start.err(), Some(SequenceError::TooDeep.into()));
}

#[test]
fn nothing_can_be_sent_before_run_started_except_run_error() {
    for value in [
        text_start("m"),
        text_chunk("m"),
        call_start("c", "search"),
        step_started("s"),
        state_delta(json!([])),
        activity("a"),
        json!({"type": "RAW", "event": {}}),
        json!({"type": "CUSTOM", "name": "n", "value": 1}),
        json!({"type": "MESSAGES_SNAPSHOT", "messages": []}),
        finished(),
    ] {
        assert_eq!(
            answer(std::slice::from_ref(&value)),
            Err(SequenceError::NotStarted),
            "{value}"
        );
    }
    assert_eq!(answer(&[started()]), Ok(()));
    assert_eq!(
        answer(&[json!({"type": "RUN_ERROR", "message": "m"})]),
        Ok(())
    );
}

#[tokio::test]
async fn both_boundary_events_carry_the_ids_the_run_was_opened_with() {
    let page = Page::default();
    let ids = RunIds {
        parent_run_id: Some("parent".into()),
        ..RunIds::new("thread-7", "run-9")
    };
    let run = Run::start(page.clone(), ids, &[], None).await.unwrap();
    run.complete().await.unwrap();
    let events = page.events();
    assert_eq!(events.len(), 2);
    for event in &events {
        assert_eq!(
            (&event["threadId"], &event["runId"]),
            (&json!("thread-7"), &json!("run-9"))
        );
    }
    assert_eq!(events[0]["parentRunId"], "parent");

    for other in [json!({"threadId": "x"}), json!({"runId": "x"})] {
        let stream = [started(), with(finished(), other)];
        assert_eq!(answer(&stream), Err(SequenceError::OtherRun));
    }
}

#[tokio::test]
async fn run_started_declares_protocol_version_1_0() {
    let (_run, page) = run().await;
    assert_eq!(PROTOCOL_VERSION, "1.0");
    assert_eq!(page.events(), [started()]);
    let mut silent = started();
    silent.as_object_mut().unwrap().remove("protocolVersion");
    for wrong in [silent, with(started(), json!({"protocolVersion": "1.1"}))] {
        assert_eq!(answer(&[wrong]), Err(SequenceError::Version));
    }
}

#[tokio::test]
async fn the_three_run_events_are_not_for_emit() {
    for value in [
        started(),
        finished(),
        json!({"type": "RUN_ERROR", "message": "m"}),
    ] {
        assert_eq!(refused([], value).await, SequenceError::RunEvent);
    }
}

#[tokio::test]
async fn an_item_cannot_be_opened_twice() {
    assert_eq!(
        refused([text_start("m")], text_start("m")).await,
        already("message", "m")
    );
    let call = call_start("c", "search");
    assert_eq!(
        refused([call.clone()], call).await,
        already("tool call", "c")
    );
    // Another id is another item, and a closed one may be opened again.
    let (mut run, page) = run().await;
    send(
        &mut run,
        [
            text_start("m"),
            text_start("n"),
            text_end("m"),
            text_start("m"),
        ],
    )
    .await;
    run.complete().await.unwrap();
    assert_eq!(page.types().len(), 8);
}

#[tokio::test]
async fn content_or_end_without_a_start_is_refused() {
    for value in [text_content("m"), text_end("m")] {
        assert_eq!(refused([], value.clone()).await, not_open("message", "m"));
        let closed = [text_start("m"), text_content("m"), text_end("m")];
        assert_eq!(refused(closed, value).await, not_open("message", "m"));
    }
    for value in [call_args("c"), call_end("c")] {
        assert_eq!(refused([], value.clone()).await, not_open("tool call", "c"));
        let closed = [call_start("c", "search"), call_args("c"), call_end("c")];
        assert_eq!(refused(closed, value).await, not_open("tool call", "c"));
    }
}

#[tokio::test]
async fn finish_is_refused_while_anything_is_open_for_every_outcome() {
    let outcomes = || {
        [
            outcome(json!({"type": "success"})),
            interrupted(),
            outcome(json!({"type": "cancelled"})),
        ]
    };
    for (open, kind, id) in [
        (text_start("m"), "message", "m"),
        (call_start("c", "search"), "tool call", "c"),
        (step_started("s"), "step", "s"),
    ] {
        for outcome in outcomes() {
            let (mut run, page) = run().await;
            send(&mut run, [open.clone()]).await;
            let error = run.finish(outcome).await.expect_err("refused");
            assert_eq!(
                error,
                SequenceError::LeftOpen {
                    kind,
                    id: id.into()
                }
                .into()
            );
            // The run is gone, and its stream still ended.
            assert_eq!(page.types().last().unwrap(), "RUN_ERROR");
        }
    }
    for outcome in outcomes() {
        let (mut run, page) = run().await;
        send(
            &mut run,
            [
                text_start("m"),
                text_end("m"),
                step_started("s"),
                step_finished("s"),
            ],
        )
        .await;
        run.finish(outcome).await.expect("nothing is open");
        assert_eq!(page.types().last().unwrap(), "RUN_FINISHED");
    }
}

#[tokio::test]
async fn a_step_cannot_be_opened_twice_or_closed_unopened() {
    assert_eq!(
        refused([step_started("s")], step_started("s")).await,
        already("step", "s")
    );
    assert_eq!(refused([], step_finished("s")).await, not_open("step", "s"));
    let once = [step_started("s"), step_finished("s")];
    assert_eq!(
        refused(once, step_finished("s")).await,
        not_open("step", "s")
    );
    // Steps belong to who opened them: each agent may have one of the name.
    let two = [step_started("s"), by(step_started("s"), "a")];
    assert_eq!(
        refused(two, by(step_finished("s"), "b")).await,
        not_open("step", "s")
    );
}

#[tokio::test]
async fn a_reopened_item_that_changes_what_its_opener_said_is_refused() {
    let first = with(
        text_start("m"),
        json!({"role": "user", "name": "Ada", "subagentRunId": "a"}),
    );
    let closed = [first.clone(), text_end("m")];
    for (field, change) in [
        ("role", json!({"role": "assistant"})),
        ("name", json!({"name": "Bob"})),
        ("subagentRunId", json!({"subagentRunId": "b"})),
    ] {
        let again = with(first.clone(), change);
        assert_eq!(
            refused(closed.clone(), again).await,
            contradicts("m", field)
        );
    }
    // Leaving a field out says something too: no role is the assistant's.
    let silent = json!({"type": "TEXT_MESSAGE_START", "messageId": "m", "name": "Ada", "subagentRunId": "a"});
    assert_eq!(
        refused(closed.clone(), silent).await,
        contradicts("m", "role")
    );

    let first = with(call_start("c", "search"), json!({"parentMessageId": "p"}));
    let closed_call = [first.clone(), call_end("c")];
    for (field, change) in [
        ("toolCallName", json!({"toolCallName": "find"})),
        ("parentMessageId", json!({"parentMessageId": "n"})),
        ("subagentRunId", json!({"subagentRunId": "a"})),
    ] {
        let again = with(first.clone(), change);
        assert_eq!(
            refused(closed_call.clone(), again).await,
            contradicts("c", field)
        );
    }

    // A message the page has from a snapshot is as fixed as one it saw opened.
    let snapshot = json!({"type": "MESSAGES_SNAPSHOT", "messages": [
        {"role": "user", "id": "u", "content": "Hi"},
        {"role": "assistant", "id": "h", "toolCalls": [{"id": "k", "type": "function", "function": {"name": "search", "arguments": "{}"}}]},
    ]});
    assert_eq!(
        refused([snapshot.clone()], text_start("u")).await,
        contradicts("u", "role")
    );
    let call = with(call_start("k", "find"), json!({"parentMessageId": "h"}));
    assert_eq!(
        refused([snapshot], call).await,
        contradicts("k", "toolCallName")
    );

    let (mut run, page) = run().await;
    send(&mut run, closed.into_iter().chain(closed_call)).await;
    let user = json!({"role": "user", "name": "Ada", "subagentRunId": "a"});
    send(&mut run, [with(text_start("m"), user)]).await;
    run.complete().await.unwrap();
    assert_eq!(page.types().len(), 8);
}

#[tokio::test]
async fn an_event_that_names_another_owner_than_the_opener_is_refused() {
    let opened = [by(text_start("m"), "a")];
    let error = refused(opened, by(text_content("m"), "b")).await;
    assert_eq!(error, contradicts("m", "subagentRunId"));
    let error = refused([call_start("c", "search")], by(call_args("c"), "a")).await;
    assert_eq!(error, contradicts("c", "subagentRunId"));
    let error = refused(
        [by(activity("x"), "a")],
        by(activity_delta("x", json!([])), "b"),
    )
    .await;
    assert_eq!(error, contradicts("x", "subagentRunId"));
    let kept = with(activity("x"), json!({"replace": false}));
    assert_eq!(
        refused([by(activity("x"), "a")], kept).await,
        contradicts("x", "subagentRunId")
    );
    let parent = with(call_start("c", "search"), json!({"parentMessageId": "m"}));
    let error = refused([by(text_start("m"), "a")], parent).await;
    assert_eq!(error, contradicts("c", "subagentRunId"));

    // Leaving the owner out is no contradiction.
    let (mut run, _page) = run().await;
    send(
        &mut run,
        [
            by(text_start("m"), "a"),
            text_content("m"),
            by(text_end("m"), "a"),
        ],
    )
    .await;
}

#[tokio::test]
async fn a_call_and_the_message_that_carries_it_have_one_owner_in_either_order() {
    let call = |event: Value| with(event, json!({"parentMessageId": "m"}));
    for message in [text_start("m"), text_chunk("m")] {
        for call in [
            call(call_start("c", "search")),
            call(call_chunk("c", "search")),
        ] {
            for (one, other) in [(&message, &call), (&call, &message)] {
                let id = |event: &Value| {
                    let own = event["toolCallId"].as_str();
                    own.unwrap_or("m").to_owned()
                };
                let two = contradicts(&id(other), "subagentRunId");
                let (tagged, named) = (by(other.clone(), "a"), by(one.clone(), "a"));
                assert_eq!(refused([one.clone()], tagged.clone()).await, two);
                assert_eq!(refused([named.clone()], other.clone()).await, two);
                assert_eq!(answer(&[started(), named, tagged]), Ok(()));
            }
        }
    }
}

#[tokio::test]
async fn a_first_chunk_without_what_opening_needs_is_refused() {
    let missing = |missing| SequenceError::FirstChunk { missing };
    let text = json!({"type": "TEXT_MESSAGE_CHUNK", "delta": "d"});
    let nameless = json!({"type": "TOOL_CALL_CHUNK", "toolCallId": "c", "delta": "{}"});
    let call = json!({"type": "TOOL_CALL_CHUNK", "toolCallName": "search", "delta": "{}"});
    assert_eq!(refused([], text.clone()).await, missing("messageId"));
    assert_eq!(refused([], call).await, missing("toolCallId"));
    assert_eq!(refused([], nameless).await, missing("toolCallName"));

    // What ends the stream of chunks, ends what a chunk without an id continues.
    for ending in [
        call_chunk("c", "search"),
        text_start("n"),
        step_started("s"),
        call_result("c"),
        json!({"type": "STATE_SNAPSHOT", "snapshot": 1}),
        state_delta(json!([])),
        json!({"type": "CUSTOM", "name": "n", "value": 1}),
        json!({"type": "MESSAGES_SNAPSHOT", "messages": []}),
    ] {
        let error = refused([text_chunk("m"), ending.clone()], text.clone()).await;
        assert_eq!(error, missing("messageId"), "{ending}");
    }
    // These stand aside, and so does the other agent's work.
    let (mut run, page) = run().await;
    send(
        &mut run,
        [
            text_chunk("m"),
            json!({"type": "RAW", "event": {}}),
            activity("a"),
            activity_delta("a", json!([])),
            by(text_chunk("n"), "a"),
            by(step_started("s"), "a"),
            text.clone(),
        ],
    )
    .await;
    // The subagent's own stream ended with its step.
    let error = run.emit(event(by(text, "a"))).await;
    assert_eq!(error, Err(missing("messageId").into()));
    run.complete().await.unwrap();
    assert_eq!(page.types().len(), 10);
}

#[tokio::test]
async fn a_chunk_that_contradicts_its_opener_is_refused() {
    let first = with(text_chunk("m"), json!({"role": "user"}));
    for (field, change) in [
        ("role", json!({"role": "system"})),
        ("name", json!({"name": "Ada"})),
        ("subagentRunId", json!({"subagentRunId": "a"})),
    ] {
        let later = with(text_chunk("m"), change);
        assert_eq!(
            refused([first.clone()], later).await,
            contradicts("m", field)
        );
    }
    // A first chunk without a role said `assistant`.
    let later = with(text_chunk("m"), json!({"role": "user"}));
    assert_eq!(
        refused([text_chunk("m")], later).await,
        contradicts("m", "role")
    );
    let error = refused([call_chunk("c", "search")], call_chunk("c", "find")).await;
    assert_eq!(error, contradicts("c", "toolCallName"));
    let parent = with(call_chunk("c", "search"), json!({"parentMessageId": "m"}));
    let error = refused([call_chunk("c", "search")], parent).await;
    assert_eq!(error, contradicts("c", "parentMessageId"));

    let (mut run, page) = run().await;
    let bare = json!({"type": "TEXT_MESSAGE_CHUNK", "delta": "d"});
    send(&mut run, [first.clone(), first, bare, text_chunk("m")]).await;
    run.complete().await.unwrap();
    assert_eq!(page.types().len(), 6);
}

#[tokio::test]
async fn mixing_chunks_and_explicit_events_in_one_item_is_refused() {
    let mixed = |id: &str| SequenceError::MixedForms { id: id.into() };
    for value in [text_start("m"), text_content("m"), text_end("m")] {
        assert_eq!(refused([text_chunk("m")], value).await, mixed("m"));
    }
    for value in [call_start("c", "search"), call_args("c"), call_end("c")] {
        assert_eq!(
            refused([call_chunk("c", "search")], value).await,
            mixed("c")
        );
    }
    assert_eq!(
        refused([text_start("m")], text_chunk("m")).await,
        mixed("m")
    );
    let error = refused([call_start("c", "search")], call_chunk("c", "search")).await;
    assert_eq!(error, mixed("c"));
    // A snapshot that restates the message does not change its form.
    let restated = json!({"type": "MESSAGES_SNAPSHOT", "messages": [
        {"role": "assistant", "id": "m", "content": "d"}
    ]});
    let error = refused([text_chunk("m"), restated], text_start("m")).await;
    assert_eq!(error, mixed("m"));
    // Two items may each have their form.
    let (mut run, _page) = run().await;
    send(
        &mut run,
        [text_start("m"), text_chunk("n"), text_content("m")],
    )
    .await;
}

#[tokio::test]
async fn a_stopped_run_ends_cancelled() {
    let work = || {
        [
            step_started("s"),
            text_start("m"),
            call_start("c", "search"),
            call_args("c"),
        ]
    };
    let closed = [
        call_end("c"),
        text_end("m"),
        step_finished("s"),
        with(
            finished(),
            json!({"outcome": {"type": "cancelled"}, "usage": [{"inputTokens": 5}]}),
        ),
    ];
    let usage = || serde_json::from_value(json!([{"inputTokens": 5}])).unwrap();

    // Stopped by the code that writes it.
    let (mut run, page) = run().await;
    send(&mut run, work()).await;
    run.set_usage(usage()).unwrap();
    run.set_result(json!("half an answer"));
    run.cancel().await.unwrap();
    assert_eq!(page.events()[5..], closed);

    // Stopped from outside: the work is dropped where it stands.
    let (mut run, page) = support::run().await;
    send(&mut run, work()).await;
    run.set_usage(usage()).unwrap();
    page.stop();
    drop(run);
    assert_eq!(page.events()[5..], closed);

    // Stopped while its ending waits for room: the page never had that ending.
    for ending in [outcome(json!({"type": "success"})), interrupted()] {
        let (mut run, page) = support::run().await;
        run.set_result(json!("an answer"));
        page.hold(true);
        page.stop();
        assert!(abandon(run.finish(ending)).await.is_none());
        let end = with(finished(), json!({"outcome": {"type": "cancelled"}}));
        assert_eq!(page.events()[1..], [end]);
    }
    // A failure stays a failure.
    let (run, page) = support::run().await;
    page.hold(true);
    page.stop();
    assert!(abandon(run.fail("It failed.", "FAILED")).await.is_none());
    assert_eq!(page.types(), ["RUN_STARTED", "RUN_ERROR"]);
}

#[tokio::test]
async fn a_run_that_is_dropped_still_ends_its_stream() {
    let (mut run, page) = run().await;
    send(&mut run, [text_start("m")]).await;
    run.set_usage(serde_json::from_value(json!([{"outputTokens": 2}])).unwrap())
        .unwrap();
    drop(run);
    let last = json!({
        "type": "RUN_ERROR",
        "message": "The run ended before it was finished.",
        "code": RUN_ABANDONED,
        "usage": [{"outputTokens": 2}],
    });
    assert_eq!(page.events()[2..], [last]);

    // A run that ended does not end again.
    let (run, page) = support::run().await;
    drop(run.complete().await.unwrap());
    assert_eq!(page.types(), ["RUN_STARTED", "RUN_FINISHED"]);
}

fn too_many() -> TokenUsage {
    TokenUsage {
        input_tokens: Some(u64::MAX),
        ..Default::default()
    }
}

#[tokio::test]
async fn usage_the_schema_refuses_does_not_reach_the_last_event_of_a_dropped_run() {
    for (stopped, end) in [(false, "RUN_ERROR"), (true, "RUN_FINISHED")] {
        let (mut run, page) = run().await;
        send(&mut run, [text_start("m")]).await;
        let error = run.set_usage(vec![too_many()]);
        assert!(
            matches!(&error, Err(SequenceError::NotDescribed { path, .. }) if path == "/usage/0/inputTokens"),
            "{error:?}"
        );
        if stopped {
            page.stop();
        }
        drop(run);
        let mut reader = Reader::new(&["confirm"], json!({"n": 1}));
        for event in page.events() {
            assert_eq!(reader.read(&event), Ok(()), "{event}");
        }
        assert_eq!(page.types().last().unwrap(), end);
    }
}

#[tokio::test]
async fn the_tokens_of_a_run_are_reported_however_it_ends() {
    let usage = json!([{"inputTokens": 5}]);
    let known = || serde_json::from_value(usage.clone()).unwrap();

    // A refused ending is not the last event, so the one after it has them.
    let (mut run, page) = run().await;
    send(&mut run, [text_start("m")]).await;
    run.set_usage(known()).unwrap();
    let left_open = outcome(json!({"type": "success"}));
    run.finish(left_open).await.expect_err("refused");
    let last = page.events().pop().unwrap();
    assert_eq!(
        (&last["code"], &last["usage"]),
        (&json!(RUN_ABANDONED), &usage)
    );

    // Usage that is refused costs neither what was known nor the ending.
    let (mut run, page) = support::run().await;
    run.set_usage(known()).unwrap();
    run.set_usage(vec![too_many()]).expect_err("refused");
    run.fail("The report failed.", "REPORT_FAILED")
        .await
        .unwrap();
    let last = page.events().pop().unwrap();
    assert_eq!(
        (&last["code"], &last["usage"]),
        (&json!("REPORT_FAILED"), &usage)
    );
}

#[tokio::test]
async fn a_write_that_is_dropped_halfway_loses_nothing_and_breaks_nothing() {
    let (mut run, page) = run().await;
    page.hold(true);
    assert!(abandon(run.text_start("m")).await.is_none());
    page.hold(false);
    assert_eq!(page.types(), ["RUN_STARTED"]);
    // The start was accepted, so the next write sends it first.
    run.text_content("m", "d").await.unwrap();
    page.hold(true);
    assert!(abandon(run.text_end("m")).await.is_none());
    page.stop();
    drop(run);
    assert_eq!(
        page.types(),
        [
            "RUN_STARTED",
            "TEXT_MESSAGE_START",
            "TEXT_MESSAGE_CONTENT",
            "TEXT_MESSAGE_END",
            "RUN_FINISHED"
        ]
    );

    // Dropped inside its first and inside its last write.
    let page = Page::default();
    page.hold(true);
    let start = Run::start(page.clone(), RunIds::new("t", "r"), &[], None);
    assert!(abandon(start).await.is_none());
    assert_eq!(page.types(), ["RUN_STARTED", "RUN_ERROR"]);
    let (run, page) = support::run().await;
    page.hold(true);
    assert!(abandon(run.complete()).await.is_none());
    assert_eq!(page.types(), ["RUN_STARTED", "RUN_FINISHED"]);
}

#[tokio::test]
async fn usage_and_a_result_travel_on_the_last_event() {
    let usage = json!([{"model": "m", "inputTokens": 5}]);
    let (mut run, page) = run().await;
    run.set_usage(serde_json::from_value(usage.clone()).unwrap())
        .unwrap();
    run.set_result(json!({"rows": 3}));
    run.complete().await.unwrap();
    let last = json!({"outcome": {"type": "success"}, "usage": usage, "result": {"rows": 3}});
    assert_eq!(page.events()[1..], [with(finished(), last)]);
}

#[tokio::test]
async fn while_a_dropped_write_waits_another_dropped_one_is_not_taken() {
    let (mut run, page) = run().await;
    send(&mut run, [text_start("m")]).await;
    page.hold(true);
    assert!(abandon(run.text_content("m", "one ")).await.is_none());
    assert!(abandon(run.text_content("m", "two ")).await.is_none());
    page.hold(false);
    run.text_content("m", "three").await.unwrap();
    let events = page.events();
    let text: Vec<_> = events.iter().filter_map(|e| e["delta"].as_str()).collect();
    assert_eq!(text, ["one ", "three"]);
}

#[test]
fn what_a_run_called_and_answered_ends_with_it() {
    let call = [call_start("c", "search"), call_end("c")];
    let none = json!({"outcome": {"type": "success", "pendingToolCallIds": []}});
    // The first run leaves its call unanswered. The second has made none.
    let first = [vec![started()], call.to_vec(), vec![finished(), started()]].concat();
    let second = [first, vec![with(finished(), none.clone())]].concat();
    assert_eq!(answer(&second), Ok(()));
    // The first run's answer is not one to the second run's call.
    let first = [vec![started()], call.to_vec(), vec![call_result("c")]].concat();
    let again = [vec![finished(), started()], call.to_vec()].concat();
    let second = [first, again, vec![with(finished(), none)]].concat();
    assert_eq!(
        answer(&second),
        Err(SequenceError::PendingCalls {
            expected: vec!["c".into()]
        })
    );
}

#[test]
fn a_second_run_cannot_start_while_one_is_open() {
    let error = json!({"type": "RUN_ERROR", "message": "m"});
    assert_eq!(
        answer(&[started(), started()]),
        Err(SequenceError::StillRunning)
    );
    assert_eq!(
        answer(&[started(), text_start("m"), started()]),
        Err(SequenceError::StillRunning)
    );
    assert_eq!(answer(&[started(), finished(), started()]), Ok(()));
    // An error ends what was open, so the next run may open it again.
    assert_eq!(
        answer(&[
            started(),
            text_start("m"),
            error.clone(),
            started(),
            text_start("m")
        ]),
        Ok(())
    );

    // What else may follow the end of a run.
    assert_eq!(answer(&[started(), finished(), error.clone()]), Ok(()));
    for ended in [vec![started(), finished()], vec![started(), error.clone()]] {
        for late in [text_start("m"), finished()] {
            let stream = [ended.clone(), vec![late]].concat();
            assert_eq!(answer(&stream), Err(SequenceError::RunOver));
        }
    }
    assert_eq!(
        answer(&[started(), error.clone(), error]),
        Err(SequenceError::RunOver)
    );
}

#[tokio::test]
async fn a_state_delta_without_a_baseline_is_refused() {
    let page = Page::default();
    let mut run = Run::start(page.clone(), RunIds::new("t", "r"), &[], None)
        .await
        .unwrap();
    let change = event(state_delta(
        json!([{"op": "add", "path": "/a", "value": 1}]),
    ));
    assert_eq!(
        run.emit(change.clone()).await,
        Err(SequenceError::NoState.into())
    );
    run.state_snapshot(json!({})).await.unwrap();
    run.emit(change).await.unwrap();
    assert_eq!(
        page.types(),
        ["RUN_STARTED", "STATE_SNAPSHOT", "STATE_DELTA"]
    );
}

#[tokio::test]
async fn a_state_delta_is_computed_against_the_admitted_input_state() {
    // `run` starts from `{"n": 1}`.
    let fails = |path: &str| state_delta(json!([{"op": "replace", "path": path, "value": 2}]));
    let error = refused([], fails("/other")).await;
    assert!(
        matches!(error, SequenceError::PatchDoesNotApply { operation: 0, .. }),
        "{error:?}"
    );
    let was = |value: i64| json!({"op": "test", "path": "/n", "value": value});
    let set = |value: i64| json!({"op": "replace", "path": "/n", "value": value});
    let (mut run, _page) = run().await;
    // Each change is made against the one before, until a snapshot replaces it.
    send(
        &mut run,
        [
            state_delta(json!([was(1), set(2)])),
            state_delta(json!([was(2), set(3)])),
        ],
    )
    .await;
    let half = event(state_delta(json!([set(9), was(1)])));
    assert!(run.emit(half).await.is_err());
    send(&mut run, [state_delta(json!([was(3)]))]).await;
    run.state_snapshot(json!({"n": 7})).await.unwrap();
    send(&mut run, [state_delta(json!([was(7)]))]).await;
}

#[tokio::test]
async fn a_state_that_no_page_takes_is_refused_and_the_run_goes_on_with_the_one_before() {
    let (mut run, page) = run().await;
    let refused = || Err(SequenceError::StateTooLarge.into());
    // The object, the list and 99,998 numbers. Then a text, which is two values from 16 characters on.
    let full = |more: usize| json!({"list": vec![0; 99_998 + more]});
    assert_eq!(run.state_snapshot(full(1)).await, refused());
    let text = |length: usize| json!([vec![0; 99_997], "é".repeat(length)]);
    assert_eq!(run.state_snapshot(text(16)).await, refused());
    run.state_snapshot(text(15)).await.unwrap();
    run.state_snapshot(full(0)).await.unwrap();
    let add = json!({"op": "add", "path": "/list/-", "value": 1});
    let copy = json!({"op": "copy", "path": "/list/-", "from": "/list/0"});
    let remove = json!({"op": "remove", "path": "/list/0"});
    let before = page.types().len();
    for patch in [json!([add]), json!([copy]), json!([remove, add, add])] {
        assert_eq!(run.emit(event(state_delta(patch))).await, refused());
    }
    assert_eq!(page.types().len(), before);
    // What was refused left nothing behind, and there is room for one when one goes.
    for patch in [json!([remove, add]), json!([remove]), json!([copy])] {
        run.emit(event(state_delta(patch))).await.unwrap();
    }
    assert_eq!(run.emit(event(state_delta(json!([copy])))).await, refused());
    // A small change can copy a large part.
    let half = json!({"list": vec![0; 60_000]});
    run.state_snapshot(half).await.unwrap();
    let copy = json!([{"op": "copy", "path": "/more", "from": "/list"}]);
    assert_eq!(run.emit(event(state_delta(copy))).await, refused());
}

/// "is counted as the server counts it" in packages/ag-ui/tests/state/patch-caps.test.ts has the same value.
#[test]
fn values_are_counted_as_a_page_counts_them() {
    let texts = ["x".repeat(15), "é".repeat(16), "\u{1F600}".repeat(8)];
    let value = json!({"a": [texts[0], texts[1], texts[2], null, true, 1.5], "k".repeat(99): {}});
    assert_eq!(count_values(&value), 11);
}

#[tokio::test]
async fn an_activity_delta_without_its_snapshot_is_refused() {
    let missing = |id: &str| SequenceError::NoActivity { id: id.into() };
    let found = json!([{"op": "replace", "path": "/found", "value": 3}]);
    assert_eq!(
        refused([], activity_delta("a", found.clone())).await,
        missing("a")
    );
    assert_eq!(
        refused([activity("b")], activity_delta("a", found.clone())).await,
        missing("a")
    );
    // A snapshot of the messages that lists activities lists all of them.
    let only_b = json!({"type": "MESSAGES_SNAPSHOT", "messages": [
        {"role": "activity", "id": "b", "activityType": "search", "content": {"found": 1}}
    ]});
    let error = refused(
        [activity("a"), only_b.clone()],
        activity_delta("a", found.clone()),
    )
    .await;
    assert_eq!(error, missing("a"));
    // Also when the role hides in `Unknown`, which passes the schema.
    let mut hidden = event(only_b.clone());
    if let Event::MessagesSnapshot(snapshot) = &mut hidden {
        let message = serde_json::from_value(only_b["messages"][0].clone()).unwrap();
        snapshot.messages = vec![Message::Unknown(message)];
    }
    let mut sequencer = Sequencer::new(&[], None).unwrap();
    for taken in [event(started()), event(activity("a")), hidden] {
        assert_eq!(sequencer.check(&taken), Ok(()));
    }
    let change = event(activity_delta("a", found.clone()));
    assert_eq!(sequencer.check(&change), Err(missing("a")));
    // Nor does an activity outlive a text message that takes its id.
    let text = json!({"type": "MESSAGES_SNAPSHOT", "messages": [
        {"role": "user", "id": "a", "content": "Hi"}
    ]});
    let error = refused([activity("a"), text], activity_delta("a", found.clone())).await;
    assert_eq!(error, missing("a"));
    let (mut run, _page) = run().await;
    send(
        &mut run,
        [activity("a"), activity_delta("a", found.clone())],
    )
    .await;
    send(&mut run, [only_b, activity_delta("b", found)]).await;
}

/// Activities stay on the page between runs, and a run knows only what it was told.
#[tokio::test]
async fn a_run_may_change_an_activity_of_an_earlier_run_once_it_is_told_of_it() {
    let held = |found: i64| BTreeMap::from([("found".to_owned(), json!(found))]);
    let only_from = |was: i64, now: i64| {
        let patch = json!([{"op": "test", "path": "/found", "value": was}, {"op": "replace", "path": "/found", "value": now}]);
        activity_delta("a", patch)
    };
    let (mut run, page) = run().await;
    run.continue_activity("a", held(1));
    send(&mut run, [only_from(1, 2), only_from(2, 3)]).await;
    // What this run has sent counts, also when it is told again.
    run.continue_activity("a", held(1));
    send(&mut run, [only_from(3, 4)]).await;
    // It stands for this activity and no other, and the rules of a patch hold for it.
    for wrong in [activity_delta("b", json!([])), only_from(1, 2)] {
        assert!(run.emit(event(wrong.clone())).await.is_err(), "{wrong}");
    }
    run.complete().await.unwrap();
    let sent = page.events();
    let sent: Vec<&Value> = sent.iter().map(|event| &event["type"]).collect();
    let delta = "ACTIVITY_DELTA";
    assert_eq!(sent, ["RUN_STARTED", delta, delta, delta, "RUN_FINISHED"]);
}

#[tokio::test]
async fn an_activity_patch_that_replaces_the_root_with_another_kind_of_value_is_refused() {
    for patch in [
        json!([{"op": "replace", "path": "", "value": [1]}]),
        json!([{"op": "add", "path": "", "value": null}]),
        json!([{"op": "copy", "from": "/found", "path": ""}]),
        json!([{"op": "move", "from": "/found", "path": ""}]),
    ] {
        let error = refused([activity("a")], activity_delta("a", patch)).await;
        assert_eq!(error, SequenceError::ActivityNotAnObject { id: "a".into() });
    }
    // Another object is fine, and state may be any value.
    let (mut run, _page) = run().await;
    let object = json!([{"op": "replace", "path": "", "value": {"done": true}}]);
    let done = json!([{"op": "test", "path": "/done", "value": true}]);
    send(
        &mut run,
        [
            activity("a"),
            activity_delta("a", object),
            activity_delta("a", done),
        ],
    )
    .await;
    send(
        &mut run,
        [state_delta(
            json!([{"op": "replace", "path": "", "value": 5}]),
        )],
    )
    .await;
}

#[tokio::test]
async fn a_result_for_a_page_tool_is_refused() {
    let answered = SequenceError::PageToolAnswered { id: "c".into() };
    let call = [call_start("c", "confirm"), call_end("c")];
    assert_eq!(refused(call.clone(), call_result("c")).await, answered);
    assert_eq!(
        refused([call_chunk("c", "confirm")], call_result("c")).await,
        answered
    );
    // Nor a result before the call, nor one inside a snapshot.
    assert_eq!(
        refused([call_result("c")], call_start("c", "confirm")).await,
        answered
    );
    let made_up = json!({"type": "MESSAGES_SNAPSHOT", "messages": [
        {"role": "tool", "id": "x", "toolCallId": "c", "content": "yes"}
    ]});
    assert_eq!(refused(call, made_up.clone()).await, answered);
    // The server answers its own tools, and may restate an earlier run's answer.
    let (mut run, _page) = run().await;
    send(
        &mut run,
        [
            made_up,
            call_start("d", "search"),
            call_end("d"),
            call_result("d"),
        ],
    )
    .await;
}

#[tokio::test]
async fn a_run_that_leaves_a_page_tool_pending_does_not_end_interrupted() {
    let (mut run, page) = run().await;
    send(&mut run, [call_start("c", "confirm"), call_end("c")]).await;
    let error = run.finish(interrupted()).await.expect_err("refused");
    assert_eq!(
        error,
        SequenceError::PageToolInterrupted { id: "c".into() }.into()
    );
    assert_eq!(page.types().last().unwrap(), "RUN_ERROR");
    // A call to the server's own tool may wait for an approval.
    let (mut run, page) = support::run().await;
    send(&mut run, [call_start("c", "delete"), call_end("c")]).await;
    run.finish(interrupted()).await.unwrap();
    assert_eq!(page.types().last().unwrap(), "RUN_FINISHED");
}

#[tokio::test]
async fn the_pending_list_is_exactly_the_calls_without_a_result() {
    let calls = || {
        [
            call_start("z", "confirm"),
            call_end("z"),
            call_start("b", "search"),
            call_end("b"),
            call_result("b"),
            call_chunk("a", "confirm"),
        ]
    };
    let expected = vec!["z".to_owned(), "a".to_owned()];
    for wrong in [
        json!([]),
        json!(["z"]),
        json!(["a", "z"]),
        json!(["z", "b", "a"]),
    ] {
        let (mut run, _page) = run().await;
        send(&mut run, calls()).await;
        let listed = outcome(json!({"type": "success", "pendingToolCallIds": wrong}));
        let error = run.finish(listed).await.expect_err("refused");
        assert_eq!(
            error,
            SequenceError::PendingCalls {
                expected: expected.clone()
            }
            .into()
        );
    }
    let (mut run, page) = run().await;
    send(&mut run, calls()).await;
    run.complete().await.unwrap();
    let last = page.events().pop().unwrap();
    assert_eq!(
        last["outcome"],
        json!({"type": "success", "pendingToolCallIds": expected})
    );
}

#[tokio::test]
async fn families_whose_order_is_not_checked_yet_are_refused() {
    for value in [
        json!({"type": "REASONING_START", "messageId": "m"}),
        json!({"type": "REASONING_MESSAGE_CHUNK", "messageId": "m", "delta": "d"}),
        json!({"type": "SUBAGENT_STARTED", "subagentRunId": "a", "name": "n"}),
        json!({"type": "SUBAGENT_FINISHED", "subagentRunId": "a"}),
    ] {
        assert_eq!(refused([], value).await, SequenceError::Unsupported);
    }
}

/// A small generator with a printed seed. Its choices are few on purpose, so
/// that ids, owners and forms collide often.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) % sides
    }

    fn pick<'a>(&mut self, of: &[&'a str]) -> &'a str {
        of[self.roll(of.len() as u64) as usize]
    }

    /// Adds a member, half of the time.
    fn maybe(&mut self, value: &mut Value, name: &str, of: &[&str]) {
        if self.roll(2) == 0 {
            value[name] = json!(self.pick(of));
        }
    }

    fn patch(&mut self) -> Value {
        let operations = (0..self.roll(3)).map(|_| {
            let op = self.pick(&["add", "add", "replace", "remove", "test"]);
            let path = self.pick(&["/n", "/found", "/x", "/x/y", ""]);
            let value = match self.roll(3) {
                0 => json!(1),
                1 => json!({"y": 2}),
                _ => json!({"n": 1, "found": 0}),
            };
            match op {
                "remove" => json!({"op": op, "path": path}),
                _ => json!({"op": op, "path": path, "value": value}),
            }
        });
        operations.collect()
    }

    fn event(&mut self) -> Value {
        let mut value = match self.roll(20) {
            0 | 1 => text_start(self.pick(&["m1", "m2"])),
            2 | 3 => text_content(self.pick(&["m1", "m2"])),
            4 => text_end(self.pick(&["m1", "m2"])),
            5 => call_start(
                self.pick(&["c1", "c2", "c3"]),
                self.pick(&["search", "confirm"]),
            ),
            6 => call_args(self.pick(&["c1", "c2", "c3"])),
            7 => call_end(self.pick(&["c1", "c2", "c3"])),
            8 => call_result(self.pick(&["c1", "c2", "c3"])),
            9 | 10 => {
                let mut chunk = json!({"type": "TEXT_MESSAGE_CHUNK", "delta": "d"});
                self.maybe(&mut chunk, "messageId", &["m1", "m3", "m4"]);
                chunk
            }
            11 | 12 => {
                let mut chunk = json!({"type": "TOOL_CALL_CHUNK", "delta": "{}"});
                self.maybe(&mut chunk, "toolCallId", &["c1", "c4", "c5"]);
                self.maybe(&mut chunk, "toolCallName", &["search", "confirm"]);
                chunk
            }
            13 => step_started(self.pick(&["s1", "s2"])),
            14 => step_finished(self.pick(&["s1", "s2"])),
            15 => state_delta(self.patch()),
            16 => activity_delta(self.pick(&["a1", "a2"]), self.patch()),
            17 => {
                let mut value = activity(self.pick(&["a1", "a2"]));
                if self.roll(2) == 0 {
                    value["replace"] = json!(self.roll(2) == 0);
                }
                value
            }
            18 => match self.roll(4) {
                0 => json!({"type": "RAW", "event": {"any": 1}}),
                1 => json!({"type": "CUSTOM", "name": "n", "value": null}),
                2 => json!({"type": "STATE_SNAPSHOT", "snapshot": {"n": 2}}),
                _ => json!({"type": "REASONING_START", "messageId": "m1"}),
            },
            _ => {
                let messages = [
                    json!({"role": "user", "id": "m1", "content": "Hi"}),
                    json!({"role": "assistant", "id": "m2", "content": "Hello"}),
                    json!({"role": "tool", "id": "x", "toolCallId": "c1", "content": "ok"}),
                    json!({"role": "activity", "id": "a1", "activityType": "t", "content": {"x": {}}}),
                ];
                let some = messages.into_iter().filter(|_| self.roll(2) == 0);
                return json!({"type": "MESSAGES_SNAPSHOT", "messages": some.collect::<Vec<_>>()});
            }
        };
        let kind = value["type"].as_str().unwrap().to_owned();
        if ["TEXT_MESSAGE_START", "TEXT_MESSAGE_CHUNK"].contains(&&*kind) && self.roll(4) == 0 {
            self.maybe(&mut value, "role", &["assistant", "user"]);
            self.maybe(&mut value, "name", &["Ada"]);
        }
        if ["TOOL_CALL_START", "TOOL_CALL_CHUNK"].contains(&&*kind) && self.roll(4) == 0 {
            self.maybe(&mut value, "parentMessageId", &["m1", "m2"]);
        }
        if self.roll(4) == 0 {
            value["subagentRunId"] = json!(self.pick(&["s", "t"]));
        }
        value
    }

    fn outcome(&mut self) -> RunFinishedOutcome {
        match self.roll(4) {
            0 => outcome(json!({"type": "success"})),
            1 => outcome(json!({"type": "success", "pendingToolCallIds": ["c1"]})),
            2 => outcome(json!({"type": "cancelled"})),
            _ => interrupted(),
        }
    }
}

fn readers() -> [Reader; 2] {
    [false, true].map(|opener_lane_too| {
        let mut reader = Reader::new(&["confirm"], json!({"n": 1}));
        reader.opener_lane_too = opener_lane_too;
        reader
    })
}

/// The places where the builder refuses what a reader would still take. They
/// are the ones its documentation names.
fn is_stricter(error: &SequenceError) -> bool {
    matches!(
        error,
        SequenceError::MixedForms { .. }
            | SequenceError::FirstChunk {
                missing: "messageId" | "toolCallId"
            }
    )
}

#[tokio::test]
async fn every_sequence_the_builder_allows_validates_against_the_official_schema() {
    let mut sent = BTreeSet::new();
    let mut refusals = BTreeSet::new();
    for seed in 1..=3000_u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let (mut run, page) = run().await;
        // `ahead` has read what the run accepted, `log` is what was tried. Where
        // the standard can be read in two ways, a stream has to pass both.
        let mut ahead = readers();
        for reader in &mut ahead {
            reader.read(&started()).unwrap();
        }
        let mut log = Vec::new();
        for _ in 0..dice.roll(60) {
            let value = dice.event();
            log.push(value.clone());
            let context = || format!("seed {seed}: {log:#?}");
            let mut next = ahead.clone();
            let verdict = next.iter_mut().try_for_each(|reader| reader.read(&value));
            // Sometimes the page is slow and the caller gives up waiting.
            page.hold(dice.roll(10) == 0);
            let written = abandon(run.emit(event(value.clone()))).await;
            page.hold(false);
            match written {
                Some(Err(RunError::Sequence(error))) => {
                    let name = format!("{error:?}");
                    refusals.insert(name.split([' ', '{']).next().unwrap().to_owned());
                    assert!(
                        verdict.is_err() || is_stricter(&error),
                        "{error}\n{}",
                        context()
                    );
                }
                Some(Err(error)) => panic!("{error}"),
                Some(Ok(())) => {
                    assert_eq!(verdict, Ok(()), "{}", context());
                    ahead = next;
                }
                // Held back: the write either offers the event later, or is an
                // earlier one that waits, and then this event was never judged.
                None => break,
            }
        }
        let ending = dice.roll(6);
        if ending == 0 {
            page.stop();
        }
        match ending {
            0 | 1 => drop(run),
            2 => drop(run.complete().await.unwrap()),
            3 => drop(run.cancel().await.unwrap()),
            4 => drop(run.fail("It failed.", "FAILED").await.unwrap()),
            _ => drop(run.finish(dice.outcome()).await),
        }

        for mut reader in readers() {
            for event in page.events() {
                let read = reader.read(&event);
                assert_eq!(read, Ok(()), "seed {seed}: {event}\n{log:#?}");
                sent.insert(event["type"].as_str().unwrap().to_owned());
            }
            assert!(reader.is_over(), "seed {seed}: the stream has no end");
        }
    }

    // The property holds for nothing if the generator reaches nothing.
    let every = [
        "ACTIVITY_DELTA",
        "ACTIVITY_SNAPSHOT",
        "CUSTOM",
        "MESSAGES_SNAPSHOT",
        "RAW",
        "RUN_ERROR",
        "RUN_FINISHED",
        "RUN_STARTED",
        "STATE_DELTA",
        "STATE_SNAPSHOT",
        "STEP_FINISHED",
        "STEP_STARTED",
        "TEXT_MESSAGE_CHUNK",
        "TEXT_MESSAGE_CONTENT",
        "TEXT_MESSAGE_END",
        "TEXT_MESSAGE_START",
        "TOOL_CALL_ARGS",
        "TOOL_CALL_CHUNK",
        "TOOL_CALL_END",
        "TOOL_CALL_RESULT",
        "TOOL_CALL_START",
    ];
    assert_eq!(sent.iter().collect::<Vec<_>>(), every);
    let rules = [
        "ActivityNotAnObject",
        "AlreadyOpen",
        "Contradicts",
        "FirstChunk",
        "MixedForms",
        "NoActivity",
        "NotOpen",
        "PageToolAnswered",
        "PatchDoesNotApply",
        "Unsupported",
    ];
    assert_eq!(refusals.iter().collect::<Vec<_>>(), rules);
}
