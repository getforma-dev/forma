//! What the server keeps of a conversation, for whom, and for how long.

mod support;

use std::future::poll_fn;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use forma_ag_ui::types::{Message, UserMessage, UserMessageContent};
use forma_ag_ui::{
    BoxFuture, MemoryThreadStore, RunEndpoint, RunError, StoreError, Stored, Thread,
    ThreadSinkError, ThreadStore,
};
use futures_core::Stream;
use serde_json::{json, Value};
use support::event;
use support::http::{ask, events, history, refused, replay, with, Server};

/// A store that takes its time, as a database does.
struct Slow(MemoryThreadStore, Duration);

impl ThreadStore for Slow {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        Box::pin(async move {
            tokio::time::sleep(self.1).await;
            self.0.load(owner, thread_id).await
        })
    }
    fn save<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            tokio::time::sleep(self.1).await;
            self.0.save(owner, thread_id, over, thread).await
        })
    }
    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete(owner, id)
    }
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete_owner(owner)
    }
}

/// The messages of a stored thread, as `role:text`.
async fn kept(store: &impl ThreadStore, owner: &str, thread_id: &str) -> Vec<String> {
    let Some(stored) = store.load(owner, thread_id).await.unwrap() else {
        return Vec::new();
    };
    let entries = stored.thread.entries().iter();
    entries
        .map(|entry| {
            let message = serde_json::to_value(&entry.message).unwrap();
            let text = message["content"].as_str().unwrap_or_default();
            format!("{}:{text}", message["role"].as_str().unwrap())
        })
        .collect()
}

fn thread(run_id: &str, text: &str) -> Thread {
    let mut thread = Thread::default();
    let message = Message::User(UserMessage {
        id: format!("message of {run_id}"),
        content: UserMessageContent::String(text.to_owned()),
        subagent_run_id: None,
        name: None,
        encrypted_value: None,
        metadata: None,
    });
    thread.begin(run_id, vec![message]).unwrap();
    thread
}

#[tokio::test]
async fn a_thread_id_from_another_owner_reads_no_history() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::answering(RunEndpoint::new(Arc::clone(&store)));
    server.run("ada", &ask("t", "my secret")).await;

    // Ben asks with Ada's thread id and Ada's run id. He gets what he would get
    // for an id that nobody has, but for the ids he sent himself.
    let used = ask("t", "what did I say?");
    let stolen = server.run("ben", &used).await;
    let fresh = server
        .run("ben", &with(used, json!({"threadId": "new"})))
        .await;
    let renamed = serde_json::to_string(&stolen)
        .unwrap()
        .replace("\"threadId\":\"t\"", "\"threadId\":\"new\"");
    assert_eq!(renamed, serde_json::to_string(&fresh).unwrap());
    assert_eq!(history(&server.last_input()), ["user:what did I say?"]);
    assert_eq!(server.inputs.lock().unwrap()[1].history().len(), 1);

    assert_eq!(
        kept(&store, "ada", "t").await,
        ["user:my secret", "assistant:Two changes went out today."]
    );
    // An owner and an id that run together into the same text are two threads.
    server.run("a", &ask("bc", "one")).await;
    server.run("ab", &ask("c", "two")).await;
    assert_eq!(kept(&store, "a", "bc").await[0], "user:one");
    assert_eq!(kept(&store, "ab", "c").await[0], "user:two");
    // The key of an owner stays in the server.
    assert!(!renamed.contains("ben"));
}

#[tokio::test]
async fn an_endpoint_without_an_owner_serves_nobody() {
    let server = Server::answering(RunEndpoint::new(MemoryThreadStore::new()));
    refused(server.post("", &ask("t", "hi")).await, 401, "NO_OWNER").await;
    let mut request = support::http::request("ada", ask("t", "hi").to_string());
    request.headers_mut().remove("x-test-user");
    // The answer of the application's own sign-in.
    assert_eq!(server.send(request).await.status(), 401);
    assert_eq!(server.runs(), 0);
}

#[tokio::test]
async fn a_new_message_never_takes_an_id_the_thread_already_holds() {
    let store = Arc::new(MemoryThreadStore::new());
    let refusals = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&refusals);
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        move |input, mut run| {
            let seen = Arc::clone(&seen);
            async move {
                let said = match input.question() {
                    Some(UserMessage {
                        content: UserMessageContent::String(text),
                        ..
                    }) => text.clone(),
                    _ => String::new(),
                };
                let reused: Value = match said.as_str() {
                    "text" => json!({"type": "TEXT_MESSAGE_START", "messageId": "answer"}),
                    "chunk" => {
                        json!({"type": "TEXT_MESSAGE_CHUNK", "messageId": "answer", "delta": "x"})
                    }
                    "call" => {
                        json!({"type": "TOOL_CALL_START", "toolCallId": "answer", "toolCallName": "x"})
                    }
                    "person" => json!({"type": "TEXT_MESSAGE_START", "messageId": "first"}),
                    _ => {
                        run.text("answer", "Hello.").await.unwrap();
                        return drop(run.complete().await.unwrap());
                    }
                };
                match run.emit(event(reused)).await {
                    Err(RunError::Sink(ThreadSinkError::IdUsed { id })) => {
                        seen.lock().unwrap().push(id)
                    }
                    other => panic!("{said}: {other:?}"),
                }
            }
        },
    );
    let mut first = ask("t", "hello");
    first["messages"][0]["id"] = json!("first");
    server.run("ada", &first).await;
    for how in ["text", "chunk", "call", "person"] {
        let types: Vec<_> = server.run("ada", &ask("t", how)).await;
        let types: Vec<_> = types
            .iter()
            .map(|event| event["type"].as_str().unwrap())
            .collect();
        assert_eq!(types, ["RUN_STARTED", "RUN_ERROR"], "{how}");
    }
    assert_eq!(
        *refusals.lock().unwrap(),
        ["answer", "answer", "answer", "first"]
    );

    // The same for the page. The same message again is no new one: the person
    // asks once more after a run that failed.
    let mut other = ask("t", "something else");
    other["messages"][0]["id"] = json!("first");
    refused(server.post("ada", &other).await, 409, "MESSAGE_ID_USED").await;
    let again = with(ask("t", ""), json!({"messages": first["messages"]}));
    let before = kept(&store, "ada", "t").await;
    assert!(!before.contains(&"user:something else".to_owned()));
    assert_eq!(server.post("ada", &again).await.status(), 200);
    assert_eq!(kept(&store, "ada", "t").await, before);
}

#[tokio::test]
async fn the_thread_holds_what_the_page_was_sent() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        |input, mut run| async move {
            let sent = [
                json!({"type": "TEXT_MESSAGE_START", "messageId": "a"}),
                json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "a", "delta": "Look"}),
                json!({"type": "TOOL_CALL_START", "toolCallId": "c1", "toolCallName": "find", "parentMessageId": "a"}),
                json!({"type": "TOOL_CALL_ARGS", "toolCallId": "c1", "delta": "{\"q\":"}),
                json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "a", "delta": "ing."}),
                json!({"type": "TOOL_CALL_ARGS", "toolCallId": "c1", "delta": "1}"}),
                json!({"type": "TOOL_CALL_END", "toolCallId": "c1"}),
                json!({"type": "TEXT_MESSAGE_END", "messageId": "a"}),
                json!({"type": "TOOL_CALL_CHUNK", "toolCallId": "c2", "toolCallName": "find", "delta": "{"}),
                json!({"type": "TOOL_CALL_CHUNK", "delta": "}"}),
                json!({"type": "TOOL_CALL_RESULT", "messageId": "r1", "toolCallId": "c1", "content": "one"}),
                json!({"type": "TOOL_CALL_RESULT", "messageId": "r2", "toolCallId": "c2", "content": [{"type": "text", "text": "two"}]}),
                json!({"type": "TEXT_MESSAGE_CHUNK", "messageId": "b", "delta": "Do"}),
                json!({"type": "TEXT_MESSAGE_CHUNK", "delta": "ne."}),
                json!({"type": "ACTIVITY_SNAPSHOT", "messageId": "x", "activityType": "y", "content": {}}),
                json!({"type": "TEXT_MESSAGE_START", "messageId": "empty"}),
                json!({"type": "TEXT_MESSAGE_END", "messageId": "empty"}),
            ];
            for value in sent {
                run.emit(event(value)).await.unwrap();
            }
            assert_eq!(input.history().len(), 1);
            run.complete().await.unwrap();
        },
    );
    let question = ask("t", "find it");
    server.run("ada", &question).await;
    let call = |id: &str, args: &str| json!({"id": id, "type": "function", "function": {"name": "find", "arguments": args}});
    let expected = [
        json!({"origin": "page", "message": question["messages"][0]}),
        json!({"origin": "server", "message": {"id": "a", "role": "assistant", "content": "Looking.", "toolCalls": [call("c1", "{\"q\":1}")]}}),
        json!({"origin": "server", "message": {"id": "r1", "role": "tool", "toolCallId": "c1", "content": "one"}}),
        json!({"origin": "server", "message": {"id": "c2", "role": "assistant", "toolCalls": [call("c2", "{}")]}}),
        json!({"origin": "server", "message": {"id": "r2", "role": "tool", "toolCallId": "c2", "content": [{"type": "text", "text": "two"}]}}),
        json!({"origin": "server", "message": {"id": "b", "role": "assistant", "content": "Done."}}),
    ];
    let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
    let json = serde_json::to_value(&thread).unwrap();
    assert_eq!(json["entries"], json!(expected));
    // A store can keep it as JSON.
    assert_eq!(serde_json::from_value::<Thread>(json).unwrap(), thread);
}

#[tokio::test]
async fn a_message_snapshot_replaces_the_conversation() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        |input, mut run| async move {
            let question = serde_json::to_value(&input.history().last().unwrap().message).unwrap();
            let messages = json!([
                {"id": "sum", "role": "assistant", "content": "So far: nothing."},
                question,
                {"id": "act", "role": "activity", "activityType": "y", "content": {}},
            ]);
            run.emit(event(
                json!({"type": "MESSAGES_SNAPSHOT", "messages": messages}),
            ))
            .await
            .unwrap();
            run.complete().await.unwrap();
        },
    );
    server.run("ada", &ask("t", "hello")).await;
    let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
    let origins: Vec<_> = thread
        .entries()
        .iter()
        .map(|entry| serde_json::to_value(entry.origin).unwrap())
        .collect();
    assert_eq!(
        kept(&store, "ada", "t").await,
        ["assistant:So far: nothing.", "user:hello"]
    );
    assert_eq!(origins, ["server", "page"]);
}

#[tokio::test]
async fn a_run_that_does_not_finish_is_kept_as_far_as_it_came() {
    let store = Arc::new(MemoryThreadStore::new());
    let (begun_in, mut begun) = tokio::sync::mpsc::unbounded_channel();
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        move |input, mut run| {
            let begun = begun_in.clone();
            async move {
                let id = input.run_id().to_owned();
                run.text_start(format!("{id}/text")).await.unwrap();
                run.text_content(format!("{id}/text"), "Half an ans")
                    .await
                    .unwrap();
                run.tool_call_start(format!("{id}/call"), "find")
                    .await
                    .unwrap();
                run.tool_call_args(format!("{id}/call"), "{\"q\":")
                    .await
                    .unwrap();
                begun.send(()).unwrap();
                match input.thread_id() {
                    "fails" => drop(run.fail("It broke.", "BROKE").await),
                    "cancels" => drop(run.cancel().await),
                    "gives up" => drop(run),
                    _ => std::future::pending().await,
                }
            }
        },
    );
    let expected = ["user:hi", "assistant:Half an ans"];
    for how in ["fails", "cancels", "gives up"] {
        server.run("ada", &ask(how, "hi")).await;
        // Saved before the page saw the end, so there is nothing to wait for.
        assert_eq!(kept(&store, "ada", how).await, expected, "{how}");
        begun.recv().await.unwrap();
    }
    let response = server.post("ada", &ask("leaves", "hi")).await;
    begun.recv().await.unwrap();
    drop(response);
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(kept(&store, "ada", "leaves").await, expected);
    // The thread is free again.
    let next = server.post("ada", &ask("leaves", "again")).await;
    assert_eq!(next.status(), 200);
    begun.recv().await.unwrap();
    let last = history(&server.last_input());
    assert_eq!(last, ["user:hi", "assistant:Half an ans", "user:again"]);
}

#[tokio::test]
async fn the_page_can_ask_again_the_moment_a_run_ends() {
    let store = Slow(MemoryThreadStore::new(), Duration::from_millis(3));
    // The agent goes on after the run, and holds the sink all the time.
    let server = Server::new(RunEndpoint::new(store), |input, mut run| async move {
        let id = format!("{}/answer", input.run_id());
        run.text(id, "Hello.").await.unwrap();
        let _sink = run.complete().await.unwrap();
        std::future::pending().await
    });
    let mut open = Vec::new();
    for turn in 0..20 {
        let response = server.post("ada", &ask("t", &turn.to_string())).await;
        assert_eq!(response.status(), 200, "turn {turn}");
        let mut body = Box::pin(response.into_body().into_data_stream());
        loop {
            let chunk = poll_fn(|cx| body.as_mut().poll_next(cx)).await;
            let text = String::from_utf8(chunk.unwrap().unwrap().to_vec()).unwrap();
            if text.contains("RUN_FINISHED") {
                break;
            }
        }
        open.push(body);
        assert_eq!(server.last_input().history().len(), 2 * turn + 1);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn runs_at_once_on_one_thread_lose_and_mix_nothing() {
    let store = Arc::new(Slow(MemoryThreadStore::new(), Duration::from_micros(200)));
    let limits = forma_ag_ui::Limits {
        requests_per_minute: usize::MAX,
        ..Default::default()
    };
    let server = Server::answering(RunEndpoint::new(Arc::clone(&store)).limits(limits));
    let mut served = 0;
    for _ in 0..25 {
        let posts: Vec<_> = (0..4)
            .map(|_| {
                let server = server.clone();
                tokio::spawn(async move {
                    let response = server.post("ada", &ask("t", "hi")).await;
                    if response.status() != 200 {
                        refused(response, 409, "THREAD_BUSY").await;
                        return 0;
                    }
                    let events = events(response).await;
                    assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
                    1
                })
            })
            .collect();
        for post in posts {
            served += post.await.unwrap();
        }
    }
    assert!((25..100).contains(&served), "{served}");
    // Each question stands before its own answer.
    let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
    let ids: Vec<_> = thread
        .entries()
        .iter()
        .map(|entry| {
            serde_json::to_value(&entry.message).unwrap()["id"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect();
    assert_eq!(ids.len(), 2 * served);
    for pair in ids.chunks(2) {
        assert_eq!(
            pair[1].strip_prefix("answer-to-run-"),
            pair[0].strip_prefix("user-")
        );
    }
}

#[tokio::test]
async fn two_servers_with_one_store_do_not_overwrite_each_other() {
    let store = Arc::new(MemoryThreadStore::new());
    let permit = Arc::new(tokio::sync::Semaphore::new(0));
    let gate = Arc::clone(&permit);
    let slow = Server::new(RunEndpoint::new(Arc::clone(&store)), move |_, mut run| {
        let gate = Arc::clone(&gate);
        async move {
            run.text("slow", "Late.").await.unwrap();
            gate.acquire().await.unwrap().forget();
            let error = run.complete().await.unwrap_err();
            assert!(matches!(
                error,
                RunError::Sink(ThreadSinkError::NotSaved(StoreError::Conflict))
            ));
        }
    });
    let quick = Server::answering(RunEndpoint::new(Arc::clone(&store)));
    let open = slow.post("ada", &ask("t", "one")).await;
    quick.run("ada", &ask("t", "two")).await;
    permit.add_permits(1);
    // The page is told: this answer is not in the conversation.
    let last = events(open).await.pop().unwrap();
    assert_eq!(
        (&last["type"], &last["code"]),
        (&json!("RUN_ERROR"), &json!("THREAD_NOT_SAVED"))
    );
    assert_eq!(
        kept(&store, "ada", "t").await,
        [
            "user:one",
            "user:two",
            "assistant:Two changes went out today."
        ]
    );
}

#[tokio::test]
async fn a_thread_deleted_during_a_run_does_not_come_back() {
    let store = Arc::new(MemoryThreadStore::new());
    let deleting = Arc::clone(&store);
    let server = Server::new(RunEndpoint::new(Arc::clone(&store)), move |_, mut run| {
        let store = Arc::clone(&deleting);
        async move {
            run.text("a", "Too late.").await.unwrap();
            store.delete("ada", "t").await.unwrap();
            // Made again meanwhile, as another device might.
            store
                .save("ada", "t", None, &thread("other", "new"))
                .await
                .unwrap();
            let _ = run.complete().await;
        }
    });
    let last = server.run("ada", &ask("t", "old")).await.pop().unwrap();
    assert_eq!(last["code"], "THREAD_NOT_SAVED");
    assert_eq!(kept(&store, "ada", "t").await, ["user:new"]);
}

#[tokio::test]
async fn a_store_that_fails_gives_an_error_and_not_a_stream() {
    struct Broken;
    fn broken<'a, T>() -> BoxFuture<'a, Result<T, StoreError>> {
        Box::pin(async { Err(StoreError::Failed("password=hunter2".into())) })
    }
    impl ThreadStore for Broken {
        fn load<'a>(
            &'a self,
            _: &'a str,
            id: &'a str,
        ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
            if id == "t" {
                broken()
            } else {
                Box::pin(async { Ok(None) })
            }
        }
        fn save<'a>(
            &'a self,
            _: &'a str,
            _: &'a str,
            _: Option<u64>,
            _: &'a Thread,
        ) -> BoxFuture<'a, Result<u64, StoreError>> {
            broken()
        }
        fn delete<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
            broken()
        }
        fn delete_owner<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
            broken()
        }
    }
    let server = Server::answering(RunEndpoint::new(Broken));
    refused(
        server.post("ada", &ask("t", "hi")).await,
        503,
        "STORE_FAILED",
    )
    .await;
    refused(
        server.post("ada", &ask("saves", "hi")).await,
        503,
        "STORE_FAILED",
    )
    .await;
    assert_eq!(server.runs(), 0);
    assert!(StoreError::Failed("the reason".into())
        .to_string()
        .contains("the reason"));
}

#[tokio::test]
async fn a_save_over_an_old_revision_is_refused() {
    let store = MemoryThreadStore::new();
    let conflict = |saved| matches!(saved, Err(StoreError::Conflict));
    let first = store
        .save("ada", "t", None, &thread("1", "one"))
        .await
        .unwrap();
    assert!(conflict(
        store.save("ada", "t", None, &thread("2", "two")).await
    ));
    let second = store
        .save("ada", "t", Some(first), &thread("3", "three"))
        .await
        .unwrap();
    assert!(conflict(
        store
            .save("ada", "t", Some(first), &thread("4", "four"))
            .await
    ));
    assert!(conflict(
        store
            .save("ben", "t", Some(second), &thread("5", "five"))
            .await
    ));
    assert_eq!(kept(&store, "ada", "t").await, ["user:three"]);
    store.delete("ada", "t").await.unwrap();
    assert!(conflict(
        store
            .save("ada", "t", Some(second), &thread("6", "six"))
            .await
    ));
    let again = store
        .save("ada", "t", None, &thread("7", "seven"))
        .await
        .unwrap();
    assert!(![first, second].contains(&again));
}

#[tokio::test]
async fn a_replayed_thread_arrives_as_snapshots() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::answering(RunEndpoint::new(Arc::clone(&store)));
    server.run("ada", &ask("t", "one")).await;
    server.run("ada", &ask("t", "two")).await;

    let events = server.run("ada", &replay("t")).await;
    let types: Vec<_> = events.iter().map(|event| &event["type"]).collect();
    assert_eq!(
        types,
        [
            "RUN_STARTED",
            "STATE_SNAPSHOT",
            "MESSAGES_SNAPSHOT",
            "RUN_FINISHED"
        ]
    );
    let messages = events[2]["messages"].as_array().unwrap();
    let said: Vec<_> = messages.iter().map(|it| it["content"].clone()).collect();
    let answer = "Two changes went out today.";
    assert_eq!(said, ["one", answer, "two", answer]);
    assert!(events[2].get("metadata").is_none(), "nothing is missing");
    assert_eq!(server.runs(), 2, "the agent does not run for it");
}

#[tokio::test]
async fn a_deleted_thread_replays_nothing() {
    let store = Arc::new(MemoryThreadStore::new());
    let deleting = Arc::clone(&store);
    let server = Server::new(RunEndpoint::new(Arc::clone(&store)), move |_, mut run| {
        let store = Arc::clone(&deleting);
        async move {
            run.keep("notes", json!("my notes"));
            run.text("a", "my secret").await.unwrap();
            run.state_snapshot(json!({"it": "my secret"}))
                .await
                .unwrap();
            let content = [("it".to_owned(), json!("my secret"))].into();
            run.activity_snapshot("b", "x", content).await.unwrap();
            // The person has it deleted while the agent still writes.
            store.delete("ada", "open").await.unwrap();
            let _ = run.complete().await;
        }
    });
    server.run("ada", &ask("t", "my secret")).await;
    let whole = json!(server.run("ada", &replay("t")).await).to_string();
    assert_eq!(whole.matches("my secret").count(), 4);
    assert!(!whole.contains("my notes"), "the page never gets those");

    store.delete("ada", "t").await.unwrap();
    let last = server.run("ada", &ask("open", "my secret")).await;
    assert_eq!(last.last().unwrap()["code"], "THREAD_NOT_SAVED");
    for thread_id in ["t", "open", "never"] {
        let events = server.run("ada", &replay(thread_id)).await;
        assert_eq!(events.len(), 3, "{events:?}");
        assert_eq!(events[1]["type"], "MESSAGES_SNAPSHOT");
        assert_eq!(events[1]["messages"], json!([]));
        assert!(!json!(events).to_string().contains("secret"));
        // To ask did not make it.
        assert_eq!(store.load("ada", thread_id).await.unwrap(), None);
    }
    // A later run on the same id starts from nothing.
    server.run("ada", &ask("t", "again")).await;
    let input = server.last_input();
    assert_eq!(history(&input), ["user:again"]);
    assert_eq!((input.kept("notes"), input.activities().len()), (None, 0));
}

#[tokio::test]
async fn the_log_stays_under_its_bound_after_10_000_updates() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        |input, mut run| async move {
            let run_id = input.run_id().to_owned();
            for n in 0..1_000 {
                let content = [("n".to_owned(), json!([n, "x".repeat(1_000)]))].into();
                let id = format!("activity {}", n % 100);
                run.activity_snapshot(&id, "x", content).await.unwrap();
                let patch = json!([{"op": "add", "path": "/n/-", "value": n}]);
                let change = json!({"type": "ACTIVITY_DELTA", "messageId": id, "activityType": "x", "patch": patch});
                run.emit(event(change)).await.unwrap();
                run.text(format!("{run_id}/{n}"), "x".repeat(100))
                    .await
                    .unwrap();
            }
            run.complete().await.unwrap();
        },
    );
    let mut sizes = Vec::new();
    for _ in 0..5 {
        server.run("ada", &ask("t", "go on")).await;
        let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
        assert_eq!(thread.entries().len(), 200);
        assert_eq!(thread.activities().count(), 64);
        let last = thread.activities().find(|it| it.id == "activity 99");
        assert_eq!(
            json!(last.unwrap().content)["n"],
            json!([999, "x".repeat(1_000), 999])
        );
        assert_eq!(thread.activities().find(|it| it.id == "activity 0"), None);
        sizes.push(serde_json::to_string(&thread).unwrap().len());
    }
    // 10,000 updates of activities and 5,000 messages, and each run leaves as much as the first.
    let (least, most) = (sizes.iter().min().unwrap(), sizes.iter().max().unwrap());
    assert!(most - least < 2_000 && *most < 200_000, "{sizes:?}");
}

#[tokio::test]
async fn deleting_an_owner_removes_every_thread_of_theirs() {
    let store = MemoryThreadStore::new();
    for (owner, id) in [("ada", "1"), ("ada", "2"), ("ada", "3"), ("ben", "1")] {
        store.save(owner, id, None, &thread("r", id)).await.unwrap();
    }
    store.delete("ada", "2").await.unwrap();
    store.delete("ada", "none").await.unwrap();
    store.delete("ben", "2").await.unwrap();
    assert_eq!(store.load("ada", "2").await.unwrap(), None);
    assert_eq!(kept(&store, "ada", "1").await, ["user:1"]);
    store.delete_owner("ada").await.unwrap();
    for id in ["1", "2", "3"] {
        assert_eq!(store.load("ada", id).await.unwrap(), None);
    }
    assert_eq!(kept(&store, "ben", "1").await, ["user:1"]);
}

#[tokio::test(start_paused = true)]
async fn an_idle_thread_expires() {
    let store = MemoryThreadStore::new().idle(Duration::from_millis(400));
    let revision = store
        .save("ada", "used", None, &thread("1", "used"))
        .await
        .unwrap();
    store
        .save("ada", "idle", None, &thread("2", "idle"))
        .await
        .unwrap();
    for _ in 0..6 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(store.load("ada", "used").await.unwrap().is_some());
    }
    assert_eq!(store.load("ada", "idle").await.unwrap(), None);
    tokio::time::sleep(Duration::from_millis(450)).await;
    let late = store
        .save("ada", "used", Some(revision), &thread("3", "late"))
        .await;
    assert!(matches!(late, Err(StoreError::Conflict)));
}

#[tokio::test]
async fn a_full_store_takes_from_the_one_who_holds_most() {
    // Room for ten small threads.
    let store = MemoryThreadStore::new().bytes(10 * 16_384);
    store
        .save("ben", "1", None, &thread("r", "ben"))
        .await
        .unwrap();
    for n in 0..1_000 {
        store
            .save("ada", &n.to_string(), None, &thread("r", "ada"))
            .await
            .unwrap();
    }
    assert_eq!(kept(&store, "ben", "1").await, ["user:ben"]);
    let mut left = Vec::new();
    for n in 0..1_000 {
        if store.load("ada", &n.to_string()).await.unwrap().is_some() {
            left.push(n);
        }
    }
    assert_eq!(left, (991..1_000).collect::<Vec<_>>());
}

#[test]
fn a_thread_keeps_a_bounded_history() {
    let message = |id: String, text: String| {
        serde_json::from_value::<Message>(json!({"id": id, "role": "user", "content": text}))
            .unwrap()
    };
    let mut long = Thread::default();
    for n in 0..1_500 {
        let run = format!("run-{n}");
        long.begin(&run, vec![message(format!("m-{n}"), "x".into())])
            .unwrap();
    }
    assert_eq!(long.entries().len(), 200);
    assert!(long.message("m-1499").is_some() && long.message("m-1299").is_none());
    assert!(long.has_run("run-1499") && long.has_run("run-500") && !long.has_run("run-499"));

    let mut heavy = Thread::default();
    for n in 0..10 {
        let text = "x".repeat(1_000_000);
        heavy
            .begin(&format!("run-{n}"), vec![message(format!("m-{n}"), text)])
            .unwrap();
    }
    assert_eq!(heavy.entries().len(), 4);
    assert!(heavy.message("m-9").is_some());

    // A result does not stay when its call went.
    let entry = |message: Value| json!({"origin": "server", "message": message});
    let mut entries = vec![entry(json!({"id": "a", "role": "assistant", "toolCalls": [
        {"id": "c", "type": "function", "function": {"name": "f", "arguments": "{}"}},
        {"id": "w", "type": "function", "function": {"name": "confirm", "arguments": "{}"}}]}))];
    entries.push(entry(
        json!({"id": "r", "role": "tool", "toolCallId": "c", "content": ""}),
    ));
    entries.extend(
        (0..198).map(|n| entry(json!({"id": format!("u{n}"), "role": "user", "content": ""}))),
    );
    let stored = json!({"entries": entries, "waiting": [{"id": "w", "tool": "confirm"}]});
    let mut thread: Thread = serde_json::from_value(stored).unwrap();
    assert_eq!(thread.waiting_tool("w"), Some("confirm"));
    let mut answered = thread.clone();
    thread
        .begin("next", vec![message("new".into(), "x".into())])
        .unwrap();
    assert_eq!(thread.entries().len(), 199);
    assert!(thread.message("r").is_none() && thread.message("u0").is_some());
    assert_eq!(thread.waiting_tool("w"), None);

    // A result that is taken is there for its run, also when its call is the
    // oldest message, and is the next to go after that.
    let result = json!({"id": "late", "role": "tool", "toolCallId": "w", "content": "yes"});
    let result: Message = serde_json::from_value(result).unwrap();
    answered.begin("next", vec![result]).unwrap();
    assert_eq!(answered.entries().len(), 201);
    let ids: Vec<_> = ["a", "r", "late", "u0", "u197"]
        .map(|id| answered.message(id).is_some())
        .into();
    assert_eq!(ids, [true; 5]);
    assert_eq!(answered.waiting_tool("w"), None);
    answered
        .begin("after", vec![message("new".into(), "x".into())])
        .unwrap();
    assert_eq!(answered.entries().len(), 199);
    assert!(answered.message("late").is_none() && answered.message("u0").is_some());
}

#[tokio::test]
async fn a_question_asked_again_after_a_run_that_failed_is_still_the_question() {
    let store = Arc::new(MemoryThreadStore::new());
    let tries = std::sync::atomic::AtomicUsize::new(0);
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        move |input, mut run| {
            let first = tries.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0;
            async move {
                let id = format!("{}/text", input.run_id());
                if first {
                    run.text(id, "Half").await.unwrap();
                    run.fail("It broke.", "BROKE").await.unwrap();
                } else {
                    run.text(id, "Whole").await.unwrap();
                    run.complete().await.unwrap();
                }
            }
        },
    );
    let question = ask("t", "hello");
    server.run("ada", &question).await;
    let mut page = vec![question["messages"][0].clone()];
    server
        .run("ada", &with(ask("t", ""), json!({"messages": page})))
        .await;
    let input = server.last_input();
    assert_eq!(history(&input), ["user:hello", "assistant:Half"]);
    let asked = serde_json::to_value(input.question().expect("the question")).unwrap();
    assert_eq!(asked, page[0]);

    // A new one is the question, and not the one before.
    page.push(ask("t", "and now?")["messages"][0].clone());
    server
        .run("ada", &with(ask("t", ""), json!({"messages": page})))
        .await;
    let input = server.last_input();
    let asked = serde_json::to_value(input.question().unwrap()).unwrap();
    assert_eq!(asked["content"], "and now?");
    // A request that brings nothing goes on from a history that has its answer.
    server
        .run("ada", &with(ask("t", ""), json!({"messages": []})))
        .await;
    assert!(server.last_input().question().is_none());
}

#[tokio::test]
async fn a_request_without_words_asks_nothing_also_where_the_history_ends_with_some() {
    // The agent had no time to say anything.
    let server = Server::new(
        RunEndpoint::new(Arc::new(MemoryThreadStore::new()) as Arc<dyn ThreadStore>),
        |_, run| async move {
            run.complete().await.unwrap();
        },
    );
    server.run("ada", &ask("t", "delete it")).await;
    for messages in [
        json!([]),
        json!([{"id": "x", "role": "assistant", "content": "Done"}]),
    ] {
        server
            .run("ada", &with(ask("t", ""), json!({"messages": messages})))
            .await;
        let input = server.last_input();
        assert_eq!(history(&input), ["user:delete it"]);
        assert!(input.question().is_none() && !input.is_question_new());
    }
}

/// How the save at the end of a run goes.
#[derive(Clone, Copy, PartialEq, Debug)]
enum End {
    Fails,
    Panics,
    Hangs,
    /// The database has it, and its answer takes a moment.
    AnswersLate,
}

/// A store that saves the start of a run and then does as it is told.
struct Ends(MemoryThreadStore, End);

impl ThreadStore for Ends {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.0.load(owner, id)
    }
    fn save<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            // The start of a run, without its answer.
            if thread.message("a").is_none() {
                return self.0.save(owner, id, over, thread).await;
            }
            match self.1 {
                End::Fails => Err(StoreError::Failed("db down".into())),
                End::Panics => panic!("a bug in the store"),
                End::Hangs => std::future::pending().await,
                End::AnswersLate => {
                    let saved = self.0.save(owner, id, over, thread).await;
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    saved
                }
            }
        })
    }
    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete(owner, id)
    }
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete_owner(owner)
    }
}

/// An agent that says something and ends its run the way the thread id says.
fn ending(store: &Arc<Ends>) -> Server {
    Server::new(
        RunEndpoint::new(Arc::clone(store)),
        |input, mut run| async move {
            run.text("a", "Whole answer").await.unwrap();
            let usage = json!([{"inputTokens": 7, "outputTokens": 1}]);
            run.set_usage(serde_json::from_value(usage).unwrap())
                .unwrap();
            let not_saved = |error| {
                assert!(matches!(
                    error,
                    RunError::Sink(ThreadSinkError::NotSaved(StoreError::Failed(_)))
                ))
            };
            match input.thread_id() {
                "completes" => not_saved(run.complete().await.unwrap_err()),
                "fails" => not_saved(run.fail("It broke.", "BROKE").await.unwrap_err()),
                "cancels" => not_saved(run.cancel().await.unwrap_err()),
                "gives up" => drop(run),
                _ => {
                    let brief = Duration::from_millis(30);
                    let ended = tokio::time::timeout(brief, run.complete()).await;
                    assert!(ended.is_err(), "it was not dropped");
                }
            }
        },
    )
}

#[tokio::test(start_paused = true)]
async fn the_page_is_told_that_a_run_was_not_saved_however_it_ended() {
    let hears = |events: Vec<Value>, what: &str| {
        let last = events.last().unwrap();
        assert_eq!(last["code"], "THREAD_NOT_SAVED", "{what}");
        assert_eq!(last["usage"][0]["inputTokens"], 7, "{what}");
        assert!(!format!("{events:?}").contains("db down"), "{what}");
    };
    for how in [End::Fails, End::Panics] {
        let store = Arc::new(Ends(MemoryThreadStore::new(), how));
        let server = ending(&store);
        for thread in ["completes", "fails", "cancels", "gives up"] {
            hears(server.run("ada", &ask(thread, "hi")).await, thread);
        }
    }
    let store = Arc::new(Ends(MemoryThreadStore::new(), End::Hangs));
    let server = ending(&store);
    for (thread, seconds) in [("gives up", 10.0), ("runs late", 10.03)] {
        let begun = tokio::time::Instant::now();
        hears(server.run("ada", &ask(thread, "hi")).await, thread);
        let took = begun.elapsed().as_secs_f64();
        assert!((took - seconds).abs() < 0.02, "{thread}: {took}");
        // The thread is free again.
        let next = server.post("ada", &ask(thread, "again")).await;
        assert_eq!(next.status(), 200, "{thread}");
    }
}

#[tokio::test(start_paused = true)]
async fn a_save_that_has_begun_goes_on_when_its_ending_is_dropped() {
    let store = Arc::new(Ends(MemoryThreadStore::new(), End::AnswersLate));
    let server = ending(&store);
    let last = server.run("ada", &ask("t", "hi")).await.pop().unwrap();
    assert_eq!(
        (&last["type"], &last["outcome"]["type"]),
        (&json!("RUN_FINISHED"), &json!("success"))
    );
    assert_eq!(
        kept(&store, "ada", "t").await,
        ["user:hi", "assistant:Whole answer"]
    );
}

#[tokio::test]
async fn many_small_values_count_for_what_they_take() {
    let thread = |content: &Value| {
        let run = "r";
        let message = json!({"id": run, "role": "user", "content": content});
        let mut thread = Thread::default();
        thread
            .begin(run, vec![serde_json::from_value(message).unwrap()])
            .unwrap();
        thread
    };
    // Less than 1 MB of JSON each. The first two take 4 and 30 MB of memory.
    let parts = json!(vec![json!({"type": "text", "text": ""}); 33_000]);
    let objects = vec![json!({"a": 0}); 45_000];
    let objects = json!([{"type": "text", "text": "", "metadata": objects}]);
    let text = json!("x".repeat(900_000));
    for (content, room, fit) in [
        (parts, 20_000_000, 1),
        (objects, 30_000_000, 1),
        (text, 2_000_000, 2),
    ] {
        let thread = thread(&content);
        assert!(serde_json::to_string(&thread).unwrap().len() < 1_000_000);
        let store = MemoryThreadStore::new().bytes(room);
        let mut left = 0;
        for id in ["1", "2"] {
            store.save("ada", id, None, &thread).await.unwrap();
        }
        for id in ["1", "2"] {
            left += usize::from(store.load("ada", id).await.unwrap().is_some());
        }
        assert_eq!(left, fit, "with room for {room}");
    }
}

/// Found by the fuzz target `thread`: JSON has one word for a state that is null and for none.
#[tokio::test]
async fn a_state_that_is_null_is_not_none_after_a_store_wrote_it_as_json() {
    for state in [json!(null), json!({"n": 1})] {
        let store = Arc::new(MemoryThreadStore::new());
        let sent = state.clone();
        let server = Server::new(RunEndpoint::new(Arc::clone(&store)), move |_, mut run| {
            let sent = sent.clone();
            async move {
                run.state_snapshot(sent).await.unwrap();
                run.complete().await.unwrap();
            }
        });
        server.run("ada", &ask("t", "Clear it.")).await;
        let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
        let text = serde_json::to_string(&thread).unwrap();
        let back: Thread = serde_json::from_str(&text).unwrap();
        assert_eq!((back.state(), &back), (Some(&state), &thread));
    }
    let new = serde_json::to_string(&Thread::default()).unwrap();
    let back: Thread = serde_json::from_str(&new).unwrap();
    assert_eq!((back.state(), back.clone()), (None, Thread::default()));
}

/// Found by the fuzz target `thread`.
#[tokio::test]
async fn a_result_whose_call_nobody_made_is_not_kept() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        |_, mut run| async move {
            for value in [
                json!({"type": "TOOL_CALL_RESULT", "messageId": "r-0", "toolCallId": "none", "content": "lost"}),
                json!({"type": "TOOL_CALL_START", "toolCallId": "c", "toolCallName": "look"}),
                json!({"type": "TOOL_CALL_ARGS", "toolCallId": "c", "delta": "{}"}),
                json!({"type": "TOOL_CALL_END", "toolCallId": "c"}),
                json!({"type": "TOOL_CALL_RESULT", "messageId": "r-1", "toolCallId": "c", "content": "found"}),
            ] {
                run.emit(event(value)).await.unwrap();
            }
            run.complete().await.unwrap();
        },
    );
    server.run("ada", &ask("t", "Look.")).await;
    assert_eq!(
        kept(&store, "ada", "t").await,
        ["user:Look.", "assistant:", "tool:found"]
    );
}

/// Found by the fuzz target `thread`. `packages/ag-ui/src/families/snapshots.ts` does the same on the page.
#[tokio::test]
async fn of_two_messages_with_one_id_in_a_snapshot_the_last_is_kept_in_the_place_of_the_first() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        |_, mut run| async move {
            let messages = json!([
                {"id": "a", "role": "assistant", "content": "first"},
                {"id": "s", "role": "activity", "activityType": "x", "content": {"n": 1}},
                {"id": "b", "role": "assistant", "content": "between"},
                {"id": "a", "role": "assistant", "content": "last"},
                {"id": "s", "role": "activity", "activityType": "x", "content": {"n": 2}},
            ]);
            let snapshot = json!({"type": "MESSAGES_SNAPSHOT", "messages": messages});
            run.emit(event(snapshot)).await.unwrap();
            run.complete().await.unwrap();
        },
    );
    server.run("ada", &ask("t", "Again.")).await;
    assert_eq!(
        kept(&store, "ada", "t").await,
        ["assistant:last", "assistant:between"]
    );
    let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
    let contents: Vec<_> = thread.activities().map(|it| json!(it.content)).collect();
    assert_eq!(contents, [json!({"n": 2})]);
}

/// Found by the fuzz target `thread`. The reader of `@getforma/ag-ui` has the same three rules.
#[tokio::test]
async fn a_call_is_answered_once_and_no_result_takes_the_place_of_another_message() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        |_, mut run| async move {
            for call in ["one", "two"] {
                run.tool_call_start(call, "look").await.unwrap();
                run.tool_call_end(call).await.unwrap();
            }
            for (id, call, content) in [
                ("r", "one", "first"),
                ("r", "one", "the same, again"),
                ("other", "one", "a second answer"),
                ("r", "two", "in the place of the first"),
            ] {
                let result = json!({"type": "TOOL_CALL_RESULT", "messageId": id, "toolCallId": call, "content": content});
                run.emit(event(result)).await.unwrap();
            }
            run.complete().await.unwrap();
        },
    );
    server.run("ada", &ask("t", "Look twice.")).await;
    assert_eq!(
        kept(&store, "ada", "t").await,
        [
            "user:Look twice.",
            "assistant:",
            "tool:the same, again",
            "assistant:"
        ]
    );
}

/// Found by the fuzz target `thread`. On a page an activity is a message, so of two with one id a reload
/// would show one.
#[tokio::test]
async fn a_message_and_an_activity_never_have_the_same_id() {
    let store = Arc::new(MemoryThreadStore::new());
    let script = Arc::new(Mutex::new(Vec::new()));
    let next = Arc::clone(&script);
    let server = Server::new(RunEndpoint::new(Arc::clone(&store)), move |_, mut run| {
        let events: Vec<Value> = std::mem::take(&mut *next.lock().unwrap());
        async move {
            for value in events {
                let is_refused = value["refused"] == true;
                match run.emit(event(value["event"].clone())).await {
                    Ok(()) => assert!(!is_refused, "{value}"),
                    Err(RunError::Sink(ThreadSinkError::IdUsed { id })) => {
                        assert!(is_refused, "{value}");
                        assert_eq!(id, value["event"]["messageId"].as_str().unwrap());
                        return;
                    }
                    Err(error) => panic!("{value}: {error}"),
                }
            }
            run.complete().await.unwrap();
        }
    });
    let sends = |event: Value| json!({"event": event});
    let refuses = |event: Value| json!({"event": event, "refused": true});
    let paint = |id: &str| json!({"type": "ACTIVITY_SNAPSHOT", "messageId": id, "activityType": "x", "content": {}});
    let say = |id: &str| json!({"type": "TEXT_MESSAGE_CHUNK", "messageId": id, "delta": "Hello."});
    let call = json!({"type": "TOOL_CALL_CHUNK", "toolCallId": "c", "toolCallName": "look", "parentMessageId": "s", "delta": "{}"});
    let runs = [
        // Sent again it is the same activity. A call that names it as its message gets one of its own.
        vec![sends(paint("s")), sends(paint("s")), sends(call)],
        vec![refuses(say("s"))],
        vec![sends(paint("s-2")), refuses(say("s-2"))],
        vec![sends(say("a")), refuses(paint("a"))],
        vec![refuses(paint("a"))],
    ];
    for events in runs {
        *script.lock().unwrap() = events;
        server.run("ada", &ask("t", "Go on.")).await;
    }
    let mut taken = ask("t", "Mine.");
    taken["messages"][0]["id"] = json!("s");
    refused(server.post("ada", &taken).await, 409, "MESSAGE_ID_USED").await;

    let activities = || async {
        let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
        let ids = thread.activities().map(|it| it.id.clone());
        ids.collect::<Vec<_>>()
    };
    assert_eq!(activities().await, ["s", "s-2"]);
    let said = kept(&store, "ada", "t").await;
    let said: Vec<_> = said.iter().filter(|it| *it != "user:Go on.").collect();
    assert_eq!(said, ["assistant:", "assistant:Hello."]);

    // A snapshot of the messages may put a message there, and then the activity is gone.
    let messages = json!([{"id": "s", "role": "assistant", "content": "In its place."}]);
    let snapshot = json!({"type": "MESSAGES_SNAPSHOT", "messages": messages});
    *script.lock().unwrap() = vec![sends(snapshot)];
    server.run("ada", &ask("t", "Go on.")).await;
    assert_eq!(kept(&store, "ada", "t").await, ["assistant:In its place."]);
    assert_eq!(activities().await, ["s-2"]);
}

/// Found by the fuzz target `thread`. A page does not add text to such a message, so the words were lost.
#[tokio::test]
async fn no_text_is_written_into_a_message_that_has_none() {
    let start = json!({"type": "TEXT_MESSAGE_START", "messageId": "r"});
    let chunk = json!({"type": "TEXT_MESSAGE_CHUNK", "messageId": "r", "delta": "Hello."});
    let result =
        json!({"type": "TOOL_CALL_RESULT", "messageId": "r", "toolCallId": "c", "content": "7"});
    let parts =
        json!([{"id": "r", "role": "user", "content": [{"type": "text", "text": "Look."}]}]);
    let parts = json!({"type": "MESSAGES_SNAPSHOT", "messages": parts});
    for before in [result, parts] {
        for again in [&start, &chunk] {
            let events = [event(before.clone()), event(again.clone())];
            let store = MemoryThreadStore::new();
            let server = Server::new(RunEndpoint::new(store), move |_, mut run| {
                let [before, again] = events.clone();
                async move {
                    run.emit(before).await.unwrap();
                    let refused = run.emit(again).await;
                    assert!(
                        matches!(&refused, Err(RunError::Sink(ThreadSinkError::IdUsed { id })) if id == "r"),
                        "{refused:?}"
                    );
                }
            });
            let events = server.run("ada", &ask("t", "Go on.")).await;
            assert_eq!(events.last().unwrap()["type"], "RUN_ERROR", "{before}");
            assert_eq!(events.len(), 3, "{before} and {again}");
        }
    }
}
