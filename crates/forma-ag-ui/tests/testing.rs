//! The page of the testing kit, as somebody uses it who wrote a handler, and what it says when the handler is wrong.

mod support;

use axum::response::IntoResponse;
use axum::routing::post;
use axum::Router;
use forma_ag_ui::testing::{Refused, TestPage};
use forma_ag_ui::types::{Event, Interrupt, ResumeEntryStatus, RunFinishedOutcome, Tool};
use forma_ag_ui::{result_reads_as, DefaultTrustPolicy, MemoryThreadStore, RunEndpoint};
use serde_json::{json, Value};
use support::http::Server;

/// An agent that counts what it is told in its state, asks before "delete", and has the page add for "add".
fn router() -> Router {
    let add = Tool {
        name: "add".into(),
        ..Default::default()
    };
    let policy = DefaultTrustPolicy::new()
        .allow_state(|_| true)
        .allow_page_tool(add, result_reads_as::<Value>);
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).policy(policy);
    Server::new(endpoint, |input, mut run| async move {
        let id = |what: &str| format!("{}/{what}", input.run_id());
        let words = support::http::history(&input).pop().unwrap_or_default();
        let heard = input.state()["heard"].as_u64().unwrap_or(0) + 1;
        run.state_snapshot(json!({ "heard": heard })).await.unwrap();
        if let Some(answer) = input.answers().first() {
            let status = serde_json::to_value(&answer.entry).unwrap();
            let text = format!("{}: {}", answer.interrupt.id, status["status"]);
            run.text(id("answer"), text).await.unwrap();
        } else if let Some(result) = input.results().first() {
            let result = serde_json::to_value(result).unwrap();
            let text = format!("It is {}, {}.", result["content"], result["error"]);
            run.text(id("answer"), text).await.unwrap();
        } else if words == "user:delete" {
            let interrupt = Interrupt {
                id: id("delete"),
                reason: "approval".into(),
                ..Default::default()
            };
            run.interrupt(vec![interrupt]).await.unwrap();
            return;
        } else if words == "user:add" {
            run.tool_call_start(id("add"), "add").await.unwrap();
            run.tool_call_args(id("add"), "[1,2]").await.unwrap();
        } else {
            run.text(id("answer"), "Hello.").await.unwrap();
        }
        run.complete().await.unwrap();
    })
    .into_router()
}

fn page() -> TestPage {
    TestPage::new(router(), "/agent").header("x-test-user", "ada")
}

#[tokio::test]
async fn a_conversation_goes_on_with_its_state_its_answers_and_its_results() {
    let mut page = page().tool("add").with_state(json!({"heard": 0}));
    let events = page.run(page.saying("hello")).await.unwrap();
    assert!(matches!(events[0], Event::RunStarted(_)));
    assert_eq!(page.last_words(), "Hello.");
    assert_eq!(page.state(), Some(&json!({"heard": 1})));

    page.run(page.saying("delete")).await.unwrap();
    assert_eq!(page.questions().len(), 1);
    let asked = page.questions()[0].id.clone();
    page.run(page.answering(&ResumeEntryStatus::Cancelled, None))
        .await
        .unwrap();
    assert_eq!(page.last_words(), format!("{asked}: \"cancelled\""));
    assert_eq!(page.questions(), []);

    page.run(page.saying("add")).await.unwrap();
    assert_eq!(page.calls().len(), 1);
    let sum = |call: &forma_ag_ui::types::ToolCall| {
        assert_eq!(call.function.arguments, "[1,2]");
        Ok(json!(3))
    };
    page.run(page.returning(sum)).await.unwrap();
    assert_eq!(page.last_words(), "It is \"3\", null.");
    assert!(page.calls().is_empty());

    page.run(page.saying("add")).await.unwrap();
    page.run(page.returning(|_| Err("Nobody is here.".into())))
        .await
        .unwrap();
    // The reason is the error, and the endpoint takes no other words of the page beside it.
    assert_eq!(page.last_words(), "It is \"\", \"Nobody is here.\".");
    assert_eq!(page.state(), Some(&json!({"heard": 7})));
    // What was said on both sides, with the calls and their results.
    assert_eq!(page.messages().count(), 12);
}

#[tokio::test]
async fn a_page_that_is_loaded_again_gets_its_thread_and_another_page_does_not() {
    let router = router();
    let ada = || TestPage::new(router.clone(), "/agent").header("x-test-user", "ada");
    let mut page = ada();
    page.run(page.saying("hello")).await.unwrap();
    let before: Vec<_> = page.messages().cloned().collect();
    page.reload().await.unwrap();
    assert_eq!(page.messages().cloned().collect::<Vec<_>>(), before);

    let thread = page.request().thread_id;
    let mut tab = ada().on_thread(&thread);
    tab.reload().await.unwrap();
    assert_eq!(tab.messages().cloned().collect::<Vec<_>>(), before);
    // Two pages of one person have a thread each, and may be open at once.
    let mut other = ada();
    other.reload().await.unwrap();
    assert_eq!(other.messages().count(), 0);
}

#[tokio::test]
async fn a_refusal_has_its_status_code_and_sentence_and_changes_nothing_on_the_page() {
    let mut stranger = TestPage::new(router(), "/agent");
    let refused = stranger.run(stranger.saying("hello")).await.unwrap_err();
    assert_eq!((refused.status, refused.code.as_str()), (401, ""));

    let mut page = page();
    page.run(page.saying("hello")).await.unwrap();
    let mut again = page.saying("hello");
    again.run_id = "x".repeat(300);
    let refused = page.run(again).await.unwrap_err();
    assert_eq!((refused.status, refused.code.is_empty()), (400, false));
    assert!(refused.error.ends_with('.'), "{refused:?}");
    assert_eq!(page.messages().count(), 2);

    let html = Router::new().route("/agent", post(|| async { "<h1>Hello</h1>" }));
    let mut page = TestPage::new(html, "/agent");
    let refused = page.run(page.request()).await.unwrap_err();
    let expected = Refused {
        status: 200,
        code: String::new(),
        error: "the answer is no text/event-stream".into(),
    };
    assert_eq!(refused, expected);
}

/// A page whose handler writes its stream by hand.
fn by_hand(stream: impl Fn(&str) -> String + Clone + Send + Sync + 'static) -> TestPage {
    let answer = move |body: String| async move {
        let input: Value = serde_json::from_str(&body).unwrap();
        let head = [("content-type", "text/event-stream")];
        (head, stream(input["runId"].as_str().unwrap())).into_response()
    };
    TestPage::new(Router::new().route("/agent", post(answer)), "/agent")
}

/// What the kit says of a handler that sends these events.
async fn said_of(events: fn(&str) -> Vec<Value>) -> String {
    let frame = |event: &Value| format!("data: {event}\n\n");
    said_of_stream(move |run| {
        ": hello\n\n".to_owned() + &events(run).iter().map(frame).collect::<String>()
    })
    .await
}

async fn said_of_stream(stream: impl Fn(&str) -> String + Clone + Send + Sync + 'static) -> String {
    let mut page = by_hand(stream).tool("add");
    let input = page.saying("hello");
    let run = input.run_id.clone();
    let result = tokio::spawn(async move { drop(page.run(input).await) }).await;
    let panic = result.expect_err("the kit found nothing").into_panic();
    let text = panic.downcast::<String>().expect("a message");
    text.replace(&run, "RUN")
}

fn started(run: &str) -> Value {
    json!({"type": "RUN_STARTED", "threadId": "t", "runId": run, "protocolVersion": "1.0"})
}
fn finished(run: &str) -> Value {
    json!({"type": "RUN_FINISHED", "threadId": "t", "runId": run})
}

#[tokio::test]
async fn a_breach_of_the_protocol_names_the_event() {
    let text = said_of(|run| {
        let content = json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m", "delta": "Hi"});
        vec![started(run), content, finished(run)]
    });
    let text = text.await;
    let mut lines = text.lines();
    assert_eq!(
        lines.next(),
        Some("event 2 of the answer to RUN breaks the protocol: the message `m` is not open")
    );
    assert!(lines.next().unwrap().contains("TEXT_MESSAGE_CONTENT"));
    assert_eq!(lines.next(), Some("before it:"));
    assert!(lines
        .next()
        .unwrap()
        .starts_with("  1 {\"type\":\"RUN_STARTED\""));

    let start = "event 1 of the answer to RUN breaks the protocol: ";
    assert!(said_of(|run| vec![finished(run)]).await.starts_with(start));
    assert!(said_of(|_| vec![json!({"kind": "x"})])
        .await
        .starts_with(start));

    let text = said_of(|run| {
        let call = json!({"type": "TOOL_CALL_START", "toolCallId": "c", "toolCallName": "add"});
        let end = json!({"type": "TOOL_CALL_END", "toolCallId": "c"});
        let result = json!({"type": "TOOL_CALL_RESULT", "messageId": "r", "toolCallId": "c", "content": "3"});
        vec![started(run), call, end, result, finished(run)]
    });
    let text = text.await;
    assert!(
        text.starts_with("event 4 of the answer to RUN breaks the protocol: the call `c` is to a tool the page runs"),
        "{text}"
    );
}

#[tokio::test]
async fn an_answer_that_ends_too_early_or_is_for_another_run_fails() {
    let text = said_of(|run| vec![started(run)]).await;
    assert!(
        text.starts_with("the answer to RUN ends in the middle of the run\nbefore it:\n  1 {"),
        "{text}"
    );
    let text = said_of(|_| Vec::new()).await;
    assert_eq!(
        text,
        "the answer to RUN ends in the middle of the run\nbefore it: nothing"
    );
    let text = said_of(|_| vec![started("other"), finished("other")]).await;
    assert_eq!(text, "the answer to RUN has a run called \"other\"");
}

#[tokio::test]
async fn a_stream_is_framed_as_a_page_frames_it() {
    // Each line end of the standard, a byte order mark, an event over two lines, and what is no data.
    for (name, stream) in [
        ("LF", "data: START\n\ndata: FINISH\n\n"),
        ("CRLF", "data: START\r\n\r\ndata: FINISH\r\n\r\n"),
        ("CR", "data: START\r\rdata: FINISH\r\r"),
        ("a mix", "data: START\r\n\ndata: FINISH\n\r\n"),
        ("a mark", "\u{feff}data: START\n\ndata: FINISH\n\n"),
        ("no space", "data:START\n\n\n\ndata:FINISH\n\n: bye"),
        (
            "other fields",
            "event: a\nid: 1\ndata: START\nretry: 5\n\ndatabase: x\n\n: hi\ndata: FINISH\n\n",
        ),
        ("two lines", "data: START\n\ndata\ndata: FINISH\ndata: \n\n"),
    ] {
        let mut page = by_hand(move |run| written(stream, run));
        let events = page.run(page.request()).await.unwrap();
        assert_eq!(events.len(), 2, "{name}");
    }
    // A page waits for the blank line, also after the event that ends the run, and calls each of these truncated.
    for stream in [
        "data: START\n\ndata: FINISH\n",
        "data: START\n\ndata: FINISH",
        "data: START\r\n\r\ndata: FINISH\r\n",
        "data: START\n\ndata: FINISH\n\ndata: more\n",
        "data: START\n\ndata: FINISH\n\neve",
    ] {
        let text = said_of_stream(move |run| written(stream, run)).await;
        assert!(
            text.starts_with(
                "the answer to RUN ends in the middle of an event: each one ends with a blank line\nbefore it:\n  1 {"
            ),
            "{stream:?}: {text}"
        );
    }
}

fn written(stream: &str, run: &str) -> String {
    let start = stream.replace("START", &started(run).to_string());
    start.replace("FINISH", &finished(run).to_string())
}

#[tokio::test(start_paused = true)]
async fn an_answer_that_never_ends_fails_when_a_page_would_give_up() {
    let router = Server::new(
        RunEndpoint::new(MemoryThreadStore::new()),
        |input, mut run| async move {
            let id = format!("{}/answer", input.run_id());
            run.text(id, "One moment.").await.unwrap();
            // The keep-alive of the endpoint goes on, and is no answer.
            std::future::pending::<()>().await;
            drop(run);
        },
    )
    .into_router();
    let mut page = TestPage::new(router, "/agent").header("x-test-user", "ada");
    let result = tokio::spawn(async move { drop(page.run(page.saying("hello")).await) }).await;
    let panic = result.expect_err("it ended").into_panic();
    let text = panic.downcast::<String>().expect("a message");
    assert!(
        text.contains(" had not ended after 300 seconds, and a page waits no longer\nbefore it:\n"),
        "{text}"
    );
    assert!(text.contains("One moment."), "{text}");
}

/// The file that the inspector writes for a page that made these requests and got these answers.
fn file(runs: &[(Value, &str, Vec<Value>)]) -> String {
    let runs = runs.iter().map(|(request, status, events)| {
        let events: Vec<_> = events.iter().map(|it| json!({"at": 1, "event": it})).collect();
        let failure = match *status {
            "rejected" => json!({"kind": "http", "status": 409, "code": "THREAD_BUSY", "message": "Busy."}),
            _ => Value::Null,
        };
        json!({"id": "r", "at": 0, "status": status, "failure": failure, "warnings": [], "request": request, "bytes": 1, "events": events, "missing": 0})
    });
    let runs: Vec<_> = runs.collect();
    json!({"format": "forma-a2ui-recording", "version": 1, "runs": runs}).to_string()
}

fn request(run: &str, messages: &Value, more: &Value) -> Value {
    let input = json!({
        "threadId": "t", "runId": run, "protocolVersion": "1.0", "messages": messages,
        "tools": [{"name": "add", "description": ""}],
    });
    support::http::with(input, more.clone())
}

#[tokio::test]
async fn a_recording_is_sent_again_with_the_ids_of_this_conversation() {
    let said = |id: &str, words: &str| json!({"id": id, "role": "user", "content": words});
    let asked = |run: &str| {
        let mut end = finished(run);
        end["outcome"] =
            json!({"type": "interrupt", "interrupts": [{"id": "old", "reason": "approval"}]});
        end
    };
    let mut waits = finished("r3");
    waits["outcome"] = json!({"type": "success", "pendingToolCallIds": ["old-call"]});
    let call = json!({"type": "TOOL_CALL_CHUNK", "toolCallId": "old-call", "toolCallName": "add", "delta": "[1,2]"});
    let result =
        json!({"id": "old-result", "role": "tool", "toolCallId": "old-call", "content": "3"});
    let made = json!({"id": "old-call", "role": "assistant", "toolCalls": [{"id": "old-call", "type": "function", "function": {"name": "add", "arguments": "[1,2]"}}]});
    let yes = json!({"resume": [{"interruptId": "old", "status": "resolved"}]});
    let whole = [
        (
            request("r1", &json!([said("m1", "delete")]), &json!({})),
            "finished",
            vec![started("r1"), asked("r1")],
        ),
        (
            request("r2", &json!([said("m1", "delete")]), &yes),
            "finished",
            vec![started("r2"), finished("r2")],
        ),
        (
            request(
                "r3",
                &json!([said("m1", "delete"), said("m2", "add")]),
                &json!({}),
            ),
            "finished",
            vec![started("r3"), call, waits],
        ),
        (
            request(
                "r4",
                &json!([said("m1", "delete"), said("m2", "add"), made, result]),
                &json!({}),
            ),
            "truncated",
            vec![started("r4")],
        ),
    ];
    let mut page = page();
    let answers = page.replay(&file(&whole)).await;
    assert_eq!(answers.len(), 4);
    let Some(Event::RunFinished(end)) = answers[0].last() else {
        panic!("{answers:?}")
    };
    assert!(matches!(
        end.outcome,
        Some(RunFinishedOutcome::Interrupt(_))
    ));
    assert_eq!(page.last_words(), "It is \"3\", null.");
}

#[tokio::test]
async fn a_recording_that_ends_otherwise_now_fails_and_says_how() {
    async fn said(file: String) -> String {
        let mut page = page();
        let result = tokio::spawn(async move { drop(page.replay(&file).await) }).await;
        let panic = result.expect_err("it ended the same").into_panic();
        *panic.downcast::<String>().expect("a message")
    }
    let ask = |words: &str| {
        let messages = json!([{"id": "m1", "role": "user", "content": words}]);
        request("r1", &messages, &json!({}))
    };
    let ended = vec![started("r1"), finished("r1")];
    let text = said(file(&[(ask("delete"), "finished", ended.clone())])).await;
    assert!(
        text.starts_with(
            "run 0 of the recording ended as Finished, and now as Asked(1)\nbefore it:"
        ),
        "{text}"
    );
    let text = said(file(&[(ask("hello"), "rejected", Vec::new())])).await;
    assert!(text.starts_with("run 0 of the recording ended as Refused, and now as Finished"));
    let text = said("{}".into()).await;
    assert!(text.starts_with("this is no recording that can be read: missing field `format`"));
    let lost = file(&[(ask("hello"), "finished", ended)]).replace("\"missing\":0", "\"missing\":3");
    assert_eq!(
        said(lost).await,
        "this recording is not whole: 3 events of run 0 were not kept"
    );
}
