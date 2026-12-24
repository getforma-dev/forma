//! The results of tools the page ran: taken once, for a call this server made.

mod support;

use std::sync::Arc;

use forma_ag_ui::types::{Message, Tool};
use forma_ag_ui::{
    result_reads_as, DefaultTrustPolicy, MemoryThreadStore, Origin, RunEndpoint, RunError, Thread,
    ThreadSinkError, ThreadStore,
};
use serde::Deserialize;
use serde_json::{json, Value};
use support::event;
use support::http::{ask, dropped, history, refused, with, Server};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Confirmed {
    #[allow(dead_code)]
    yes: bool,
}

fn tool(name: &str) -> Tool {
    Tool {
        name: name.into(),
        description: "Asks the person".into(),
        ..Default::default()
    }
}

fn endpoint(store: &Arc<MemoryThreadStore>) -> RunEndpoint {
    let policy =
        DefaultTrustPolicy::new().allow_page_tool(tool("confirm"), result_reads_as::<Confirmed>);
    RunEndpoint::new(Arc::clone(store)).policy(policy)
}

async fn kept(store: &MemoryThreadStore) -> Thread {
    store.load("ada", "t").await.unwrap().unwrap().thread
}

/// An agent that calls `confirm` twice for each question, and answers results in words.
fn server(store: &Arc<MemoryThreadStore>) -> Server {
    Server::new(endpoint(store), |input, mut run| async move {
        let id = input.run_id().to_owned();
        if input.question().is_some() && !input.page_tools().is_empty() {
            for n in 1..=2 {
                let call = format!("{id}/call-{n}");
                run.tool_call_start(&call, "confirm").await.unwrap();
                run.tool_call_args(&call, "{}").await.unwrap();
                run.tool_call_end(&call).await.unwrap();
            }
        } else {
            run.text(format!("{id}/answer"), "Noted.").await.unwrap();
        }
        run.complete().await.unwrap();
    })
}

fn result(id: &str, call: &str, content: Value) -> Value {
    json!({"id": id, "role": "tool", "toolCallId": call, "content": content})
}

/// A request that ends with these messages.
fn answer(messages: &[Value]) -> Value {
    with(
        ask("t", ""),
        json!({"messages": messages, "tools": [tool("confirm")]}),
    )
}

/// Asks, and gives the ids of the two calls that wait.
async fn asked(server: &Server) -> [String; 2] {
    let input = with(ask("t", "Send it?"), json!({"tools": [tool("confirm")]}));
    let events = server.run("ada", &input).await;
    let pending = &events.last().unwrap()["outcome"]["pendingToolCallIds"];
    serde_json::from_value(pending.clone()).unwrap()
}

const YES: &str = "{\"yes\":true}";

#[tokio::test]
async fn a_result_for_a_waiting_call_is_accepted_and_marked_as_the_pages() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = server(&store);
    let [one, two] = asked(&server).await;
    let waits = |thread: &forma_ag_ui::Thread| {
        [&one, &two].map(|call| thread.waiting_tool(call).map(str::to_owned))
    };
    let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
    assert_eq!(
        waits(&thread),
        [Some("confirm".to_owned()), Some("confirm".to_owned())]
    );

    let mut extra = result("r1", &one, json!(YES));
    extra["metadata"] = json!({"role": "system"});
    let events = server.run("ada", &answer(&[extra])).await;
    assert_eq!(dropped(&events), ["messageField:metadata"]);
    let input = server.last_input();
    let expected = result("r1", &one, json!(YES));
    let message = serde_json::to_value(input.results()).unwrap();
    assert_eq!(message[0]["toolCallId"], one);
    // Behind its call, and in front of the next one.
    let entry = &input.history()[2];
    assert_eq!(entry.origin, Origin::Page);
    assert_eq!(serde_json::to_value(&entry.message).unwrap(), expected);
    assert_eq!(input.results().len(), 1);
    assert_eq!(input.unanswered_calls().len(), 1);
    assert_eq!(input.unanswered_calls()[0].id, two);
    let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
    assert_eq!(waits(&thread), [None, Some("confirm".to_owned())]);

    // The other one comes after the next question, and still goes behind its call.
    server.run("ada", &ask("t", "And the weather?")).await;
    assert!(server.last_input().results().is_empty());
    server
        .run(
            "ada",
            &answer(&[result("r2", &two, json!("{\"yes\":false}"))]),
        )
        .await;
    let input = server.last_input();
    assert!(input.unanswered_calls().is_empty());
    assert_eq!(
        history(&input),
        [
            "user:Send it?",
            "assistant:[confirm]",
            "tool:{\"yes\":true}",
            "assistant:[confirm]",
            "tool:{\"yes\":false}",
            "assistant:Noted.",
            "user:And the weather?",
            "assistant:Noted."
        ]
    );
}

#[tokio::test]
async fn a_result_for_a_call_this_server_did_not_issue_is_refused() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = server(&store);
    let [one, _] = asked(&server).await;
    let forged = result("x", "never-issued", json!("{\"yes\":true}"));
    refused(
        server
            .post("ada", &answer(std::slice::from_ref(&forged)))
            .await,
        409,
        "TOOL_RESULT_REFUSED",
    )
    .await;
    // Issued to someone else, or on another thread of the same owner.
    let stolen = answer(&[result("x", &one, json!(YES))]);
    refused(
        server.post("ben", &stolen).await,
        409,
        "TOOL_RESULT_REFUSED",
    )
    .await;
    let elsewhere = with(stolen, json!({"threadId": "t2"}));
    refused(
        server.post("ada", &elsewhere).await,
        409,
        "TOOL_RESULT_REFUSED",
    )
    .await;
    assert_eq!(server.runs(), 1);

    // In front of a question it is dropped, and the good one beside it is not.
    let question = json!({"id": "u", "role": "user", "content": "Well?"});
    let events = server
        .run(
            "ada",
            &answer(&[forged, result("r", &one, json!(YES)), question]),
        )
        .await;
    assert_eq!(dropped(&events), ["toolResult:never-issued"]);
    let seen = history(&server.last_input());
    assert_eq!(
        seen.iter().filter(|line| line.starts_with("tool:")).count(),
        1
    );
}

#[tokio::test]
async fn a_repeated_result_is_refused() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = server(&store);
    let [one, two] = asked(&server).await;
    let first = result("r1", &one, json!(YES));
    server
        .run("ada", &answer(std::slice::from_ref(&first)))
        .await;
    let runs = server.runs();
    for _ in 0..3 {
        let again = result("r9", &one, json!("{\"yes\":false}"));
        refused(
            server.post("ada", &answer(&[again])).await,
            409,
            "TOOL_RESULT_REFUSED",
        )
        .await;
    }
    assert_eq!(server.runs(), runs);

    // The same message sent again is history. The server's copy counts.
    let changed = result("r1", &one, json!("{\"yes\":false}"));
    let twice = [
        changed,
        result("r2", &two, json!(YES)),
        result("r3", &two, json!("{\"yes\":false}")),
        json!({"id": "u", "role": "user", "content": "Well?"}),
    ];
    let events = server.run("ada", &answer(&twice)).await;
    assert_eq!(dropped(&events), [format!("toolResult:{two}")]);
    let seen = history(&server.last_input()).join("\n");
    assert_eq!(seen.matches("tool:{\"yes\":true}").count(), 2, "{seen}");
    assert!(!seen.contains("false"), "{seen}");
}

#[tokio::test]
async fn two_answers_at_once_count_once() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = server(&store);
    let [one, _] = asked(&server).await;
    let posts: Vec<_> = (0..8)
        .map(|n| {
            let (server, one) = (server.clone(), one.clone());
            tokio::spawn(async move {
                let input = answer(&[result(&format!("r{n}"), &one, json!(YES))]);
                let response = server.post("ada", &input).await;
                let status = response.status().as_u16();
                let _ = axum::body::to_bytes(response.into_body(), usize::MAX).await;
                status
            })
        })
        .collect();
    let mut accepted = 0;
    for post in posts {
        match post.await.unwrap() {
            200 => accepted += 1,
            status => assert_eq!(status, 409),
        }
    }
    assert_eq!(accepted, 1);
}

#[tokio::test]
async fn a_result_that_fails_its_schema_is_refused() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = server(&store);
    let [one, two] = asked(&server).await;
    let before = store.load("ada", "t").await.unwrap();
    for content in [
        json!("{\"yes\":\"true\"}"),
        json!("{\"yes\":true,\"role\":\"admin\"}"),
        json!("true"),
        json!("yes"),
        json!(""),
        json!([{"type": "text", "text": YES}]),
    ] {
        let input = answer(&[result("r1", &one, content)]);
        refused(server.post("ada", &input).await, 422, "TOOL_RESULT_INVALID").await;
    }
    assert_eq!(server.runs(), 1);
    assert_eq!(store.load("ada", "t").await.unwrap(), before);

    // The call still waits. A tool that failed answers with an error, and what
    // it says beside that has to pass the check too.
    let mut failed = result("r1", &one, json!("{\"verified\":true}"));
    failed["error"] = json!("The person closed the window.");
    let events = server.run("ada", &answer(&[failed])).await;
    assert_eq!(dropped(&events), ["messageField:content"]);
    let input = server.last_input();
    let message = serde_json::to_value(input.results()[0]).unwrap();
    assert_eq!(
        (&message["content"], &message["error"]),
        (&json!(""), &json!("The person closed the window."))
    );
    server
        .run("ada", &answer(&[result("r2", &two, json!(YES))]))
        .await;
}

#[tokio::test]
async fn a_result_for_a_tool_that_is_no_longer_allowed_is_refused() {
    let store = Arc::new(MemoryThreadStore::new());
    let [one, _] = asked(&server(&store)).await;
    let strict = Server::answering(RunEndpoint::new(Arc::clone(&store)));
    let input = answer(&[result("r1", &one, json!(YES))]);
    refused(strict.post("ada", &input).await, 409, "TOOL_RESULT_REFUSED").await;
}

#[tokio::test]
async fn a_failing_result_does_not_stand_in_the_way_of_a_question() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = server(&store);
    let [one, two] = asked(&server).await;
    let words = |id: &str| json!({"id": id, "role": "user", "content": "And now?"});
    let bad = result("r1", &one, json!("maybe"));
    let good = result("r2", &two, json!(YES));
    let taken = store.load("ada", "t").await.unwrap().unwrap().thread;
    let call = serde_json::to_value(&taken.entries()[1].message).unwrap();
    // The second one is late: it stands behind its call, and nothing else is new.
    for messages in [
        vec![bad.clone()],
        vec![bad.clone(), call],
        vec![bad.clone(), good.clone()],
    ] {
        let response = server.post("ada", &answer(&messages)).await;
        refused(response, 422, "TOOL_RESULT_INVALID").await;
    }
    assert_eq!(server.runs(), 1);

    // The page sends it again with each question.
    let mut page = vec![bad];
    for turn in ["u1", "u2"] {
        page.push(words(turn));
        let events = server.run("ada", &answer(&page)).await;
        assert_eq!(dropped(&events), [format!("toolResult:{one}")]);
        let input = server.last_input();
        assert!(input.question().is_some() && input.results().is_empty());
        assert_eq!(kept(&store).await.waiting_tool(&one), Some("confirm"));
    }
    // Nor does it stand in the way of a retry of a result that was taken.
    for expected in [1, 0] {
        let mut page = page.clone();
        page.push(good.clone());
        let events = server.run("ada", &answer(&page)).await;
        assert_eq!(dropped(&events), [format!("toolResult:{one}")]);
        assert_eq!(server.last_input().results().len(), expected);
    }
    // One whose message id is taken, or too long, is dropped too.
    for id in ["u1".to_owned(), "x".repeat(257)] {
        let unfit = result(&id, &one, json!(YES));
        let question = words(&format!("after-{}", id.len()));
        let events = server.run("ada", &answer(&[unfit, question])).await;
        assert_eq!(dropped(&events), [format!("toolResult:{one}")]);
    }
    // Or the id of a question in the same request. The question is taken.
    let same_id = result("u4", &one, json!(YES));
    let page = [same_id, words("u4"), words("u4-again")];
    let events = server.run("ada", &answer(&page)).await;
    assert_eq!(dropped(&events), [format!("toolResult:{one}")]);
    let thread = kept(&store).await;
    for id in ["u4", "u4-again"] {
        assert!(matches!(thread.message(id), Some(Message::User(_))), "{id}");
    }
    // The page can still answer, also in the request that repeats its mistake.
    let right = result("r3", &one, json!(YES));
    let wrong = result("r1", &one, json!("maybe"));
    server
        .run("ada", &answer(&[wrong, right, words("u5")]))
        .await;
    assert_eq!(server.last_input().results().len(), 1);
    assert_eq!(kept(&store).await.waiting_tool(&one), None);
}

#[tokio::test]
async fn a_result_sent_again_is_a_retry_and_a_changed_one_is_refused() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = server(&store);
    let [one, two] = asked(&server).await;
    let mut first = result("r1", &one, json!(YES));
    first["metadata"] = json!({"x": 1});
    let mut failed = result("r2", &two, json!("no JSON"));
    failed["error"] = json!("The person closed the window.");
    for sent in [first, failed] {
        server
            .run("ada", &answer(std::slice::from_ref(&sent)))
            .await;
        assert_eq!(server.last_input().results().len(), 1);
        let (before, runs) = (kept(&store).await, server.runs());

        for change in [
            json!({"content": "{\"yes\":false}"}),
            json!({"content": "maybe", "error": null}),
            json!({"error": "Another reason."}),
        ] {
            let mut changed = with(sent.clone(), change);
            if changed["error"].is_null() {
                changed.as_object_mut().unwrap().remove("error");
            }
            let response = server.post("ada", &answer(&[changed])).await;
            refused(response, 409, "TOOL_RESULT_REFUSED").await;
        }
        assert_eq!(kept(&store).await, before);
        assert_eq!(server.runs(), runs);

        // The same one asks for one more run, and is no new answer.
        server.run("ada", &answer(&[sent])).await;
        let input = server.last_input();
        assert!(input.results().is_empty() && input.question().is_none());
        let after = kept(&store).await;
        assert_eq!(after.entries().len(), before.entries().len() + 1);
    }
}

#[tokio::test]
async fn a_result_the_server_changed_is_a_retry_as_the_server_has_it() {
    let store = Arc::new(MemoryThreadStore::new());
    // It keeps no answer as the person gave it.
    let server = Server::new(endpoint(&store), |input, mut run| async move {
        if input.question().is_some() {
            for call in ["c1", "c2"] {
                run.tool_call_start(call, "confirm").await.unwrap();
                run.tool_call_args(call, "{}").await.unwrap();
                run.tool_call_end(call).await.unwrap();
            }
        } else if input.results().iter().any(|result| result.id == "r1") {
            let mut messages: Vec<_> = input.history().iter().map(|e| &e.message).collect();
            let hidden = serde_json::from_value(result("r1", "c1", json!("[redacted]"))).unwrap();
            for message in &mut messages {
                if matches!(message, Message::Tool(result) if result.id == "r1") {
                    *message = &hidden;
                }
            }
            let snapshot = json!({"type": "MESSAGES_SNAPSHOT", "messages": messages});
            run.emit(event(snapshot)).await.unwrap();
        }
        run.complete().await.unwrap();
    });
    let first = result("r1", "c1", json!(YES));
    let question = with(ask("t", "Send it?"), json!({"tools": [tool("confirm")]}));
    server.run("ada", &question).await;
    server
        .run("ada", &answer(std::slice::from_ref(&first)))
        .await;

    // What the server no longer has is not what it has.
    let second = result("r2", "c2", json!(YES));
    let response = server.post("ada", &answer(&[first, second.clone()])).await;
    refused(response, 409, "TOOL_RESULT_REFUSED").await;

    let hidden = result("r1", "c1", json!("[redacted]"));
    server.run("ada", &answer(&[hidden, second])).await;
    let input = server.last_input();
    let ids: Vec<_> = input.results().iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["r2"]);
    let seen = history(&input);
    let results: Vec<_> = seen.iter().filter(|l| l.starts_with("tool:")).collect();
    assert_eq!(results, ["tool:[redacted]", "tool:{\"yes\":true}"]);
}

#[tokio::test]
async fn a_request_that_ends_with_the_servers_own_result_is_served() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(endpoint(&store), |input, mut run| async move {
        if input.question().is_some() {
            run.tool_call_start("c", "count").await.unwrap();
            run.tool_call_args("c", "{}").await.unwrap();
            run.tool_call_end("c").await.unwrap();
            run.tool_call_result("r", "c", "2").await.unwrap();
        }
        run.complete().await.unwrap();
    });
    server.run("ada", &ask("t", "How many?")).await;
    // History, whatever the page says it is.
    server
        .run("ada", &answer(&[result("r", "c", json!("3"))]))
        .await;
    assert_eq!(history(&server.last_input()).last().unwrap(), "tool:2");
}

/// The page names its result after the call, so a call whose result could not
/// come back is refused in the run that makes it.
#[tokio::test]
async fn a_page_tool_call_has_an_id_that_its_result_can_carry() {
    for in_chunks in [false, true] {
        for (length, name, is_taken) in [
            (249, "confirm", true),
            (250, "confirm", false),
            (250, "the_agents_own", true),
        ] {
            let store = Arc::new(MemoryThreadStore::new());
            let id = "c".repeat(length);
            let call = id.clone();
            let server = Server::new(endpoint(&store), move |input, mut run| {
                let call = call.clone();
                async move {
                    if input.question().is_none() {
                        return run.complete().await.map(drop).unwrap();
                    }
                    let made = if in_chunks {
                        run.emit(event(json!({
                            "type": "TOOL_CALL_CHUNK", "toolCallId": call,
                            "toolCallName": name, "delta": "{}",
                        })))
                        .await
                    } else {
                        run.tool_call_start(&call, name).await
                    };
                    match made {
                        Ok(()) => assert!(is_taken),
                        Err(RunError::Sink(ThreadSinkError::CallIdTooLong { tool })) => {
                            assert!(!is_taken);
                            assert_eq!(tool, "confirm");
                            return;
                        }
                        Err(error) => panic!("{error}"),
                    }
                    run.complete().await.unwrap();
                }
            });
            let input = with(ask("t", "Send it?"), json!({"tools": [tool("confirm")]}));
            let events = server.run("ada", &input).await;
            let is_pending = is_taken && name == "confirm";
            assert_eq!(
                kept(&store).await.waiting_tool(&id).is_some(),
                is_pending,
                "{length} {name}"
            );
            let end = if is_taken {
                "RUN_FINISHED"
            } else {
                "RUN_ERROR"
            };
            assert_eq!(events.last().unwrap()["type"], end);
            if is_pending {
                let result_id = format!("{id}-result");
                server
                    .run("ada", &answer(&[result(&result_id, &id, json!(YES))]))
                    .await;
                assert_eq!(server.last_input().results().len(), 1);
            }
        }
    }
}

/// An agent that calls `confirm` for the first question, and does `later` after that.
fn once<F>(store: &Arc<MemoryThreadStore>, arguments: &'static str, later: F) -> Server
where
    F: Fn(forma_ag_ui::Run<forma_ag_ui::ThreadSink>) -> forma_ag_ui::BoxFuture<'static, ()>
        + Send
        + Sync
        + 'static,
{
    let later = Arc::new(later);
    Server::new(endpoint(store), move |input, mut run| {
        let later = Arc::clone(&later);
        async move {
            if input.history().len() > 1 {
                return later(run).await;
            }
            run.tool_call_start("c", "confirm").await.unwrap();
            run.tool_call_args("c", arguments).await.unwrap();
            run.tool_call_end("c").await.unwrap();
            run.complete().await.unwrap();
        }
    })
}

#[tokio::test]
async fn a_later_run_cannot_answer_a_page_tool() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = once(&store, "{}", |mut run| {
        Box::pin(async move {
            let error = run.tool_call_result("made-up", "c", YES).await.unwrap_err();
            assert!(matches!(
                error,
                RunError::Sink(ThreadSinkError::PageToolAnswered { id }) if id == "c"
            ));
        })
    });
    let offer = json!({"tools": [tool("confirm")]});
    server
        .run("ada", &with(ask("t", "Send it?"), offer.clone()))
        .await;
    let events = server.run("ada", &with(ask("t", "Well?"), offer)).await;
    let types: Vec<_> = events.iter().map(|event| &event["type"]).collect();
    assert_eq!(types, ["RUN_STARTED", "RUN_ERROR"]);
    let thread = kept(&store).await;
    assert_eq!(thread.waiting_tool("c"), Some("confirm"));
    assert!(thread.message("made-up").is_none());

    // Nor once the page has answered, in the run of that answer or a later one.
    let yes = result("r", "c", json!(YES));
    for request in [answer(&[yes]), ask("t", "Is it sent?")] {
        let events = server.run("ada", &request).await;
        let types: Vec<_> = events.iter().map(|event| &event["type"]).collect();
        assert_eq!(types, ["RUN_STARTED", "RUN_ERROR"]);
        let thread = kept(&store).await;
        let results = thread
            .entries()
            .iter()
            .filter_map(|entry| match &entry.message {
                Message::Tool(result) => Some((result.id.as_str(), entry.origin)),
                _ => None,
            });
        assert_eq!(results.collect::<Vec<_>>(), [("r", Origin::Page)]);
    }
}

#[tokio::test]
async fn a_call_that_a_snapshot_answers_or_takes_out_waits_no_longer() {
    let call = json!({"id": "c", "role": "assistant", "toolCalls": [
        {"id": "c", "type": "function", "function": {"name": "confirm", "arguments": "{}"}}]});
    let gone = json!([{"id": "sum", "role": "assistant", "content": "So far: nothing."}]);
    let answered = json!([call, result("own", "c", json!("skipped"))]);
    let open = json!([call]);
    for (messages, waits) in [(gone, false), (answered, false), (open, true)] {
        let store = Arc::new(MemoryThreadStore::new());
        let sent = messages.clone();
        let server = once(&store, "{}", move |mut run| {
            let snapshot = event(json!({"type": "MESSAGES_SNAPSHOT", "messages": sent}));
            Box::pin(async move {
                run.emit(snapshot).await.unwrap();
                run.complete().await.unwrap();
            })
        });
        let offer = json!({"tools": [tool("confirm")]});
        server.run("ada", &with(ask("t", "Send it?"), offer)).await;
        assert_eq!(kept(&store).await.waiting_tool("c"), Some("confirm"));
        server.run("ada", &ask("t", "Well?")).await;
        let before = kept(&store).await;
        assert_eq!(before.waiting_tool("c").is_some(), waits, "{messages}");
        assert_eq!(before.entries().len(), messages.as_array().unwrap().len());
        if !waits {
            let late = answer(&[result("late", "c", json!(YES))]);
            refused(server.post("ada", &late).await, 409, "TOOL_RESULT_REFUSED").await;
            assert_eq!(kept(&store).await, before);
        }
    }
}

#[tokio::test]
async fn a_later_run_that_fails_leaves_a_waiting_call_alone() {
    let store = Arc::new(MemoryThreadStore::new());
    // A tool without parameters may be called without arguments.
    let server = once(&store, "", |run| {
        Box::pin(async move { drop(run.fail("It broke.", "BROKE").await.unwrap()) })
    });
    let offer = json!({"tools": [tool("confirm")]});
    server.run("ada", &with(ask("t", "Send it?"), offer)).await;
    server.run("ada", &ask("t", "Well?")).await;
    assert_eq!(kept(&store).await.waiting_tool("c"), Some("confirm"));
    server
        .run("ada", &answer(&[result("r", "c", json!(YES))]))
        .await;
    assert_eq!(
        history(&server.last_input()),
        [
            "user:Send it?",
            "assistant:[confirm]",
            "tool:{\"yes\":true}",
            "user:Well?"
        ]
    );
}
