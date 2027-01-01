//! How much a run keeps with its thread under one name, and what becomes of a run that keeps more (FORMA-664).

mod support;

use std::io::{self, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use forma_ag_ui::types::TokenUsage;
use forma_ag_ui::{
    Audit, JsonLines, MemoryThreadStore, RunEndpoint, RunError, Stored, ThreadSinkError,
    ThreadStore,
};
use serde_json::{json, Value};
use support::http::{ask, Server};

/// The most values under one name, as a state counts them, and the most bytes of JSON.
const VALUES: usize = 400_000;
const BYTES: usize = 4_194_304;

/// A list of so many values as a state counts them: itself, and each entry.
fn list_of(values: usize) -> Value {
    json!(vec![0; values - 1])
}

/// A text that is so many bytes of JSON, with its quotes.
fn text_of(bytes: usize) -> Value {
    json!("x".repeat(bytes - 2))
}

/// A value that is nested so many levels deep.
fn nested(levels: usize) -> Value {
    (0..levels).fold(json!(0), |inner, _| json!([inner]))
}

/// A file in memory, for the audit log.
#[derive(Clone, Default)]
struct File(Arc<Mutex<Vec<u8>>>);

impl Write for File {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// What the store has of Ada's thread `t`.
async fn stored(store: &MemoryThreadStore) -> Stored {
    store.load("ada", "t").await.unwrap().expect("a thread")
}

#[tokio::test]
async fn a_name_that_is_kept_with_more_than_its_cap_ends_the_run_with_a_code_and_the_thread_is_as_it_was(
) {
    let store = Arc::new(MemoryThreadStore::new());
    let file = File::default();
    let audit = Audit::new(JsonLines::new(file.clone()));
    let found = Arc::new(Mutex::new(None));
    let (threads, as_found) = (Arc::clone(&store), Arc::clone(&found));
    let endpoint = RunEndpoint::new(Arc::clone(&store)).audit(audit.clone());
    let server = Server::new(endpoint, move |input, mut run| {
        let (threads, as_found) = (Arc::clone(&threads), Arc::clone(&as_found));
        async move {
            let said = input.question().map(|question| json!(question.content));
            if said != Some(json!("too much")) {
                run.keep("notes", json!("small"));
                run.text(format!("answer-{}", input.run_id()), "Kept.")
                    .await
                    .unwrap();
                run.complete().await.unwrap();
                return;
            }
            *as_found.lock().unwrap() = Some(stored(&threads).await);
            let usage: TokenUsage =
                serde_json::from_value(json!({"inputTokens": 7, "outputTokens": 1})).unwrap();
            run.set_usage(vec![usage]).unwrap();
            run.text("before", "This the page has.").await.unwrap();
            run.keep("notes", list_of(VALUES + 1));
            // What is kept after that is not kept either: the run is over.
            run.keep("other", json!("small"));
            let refused = run.text("after", "This nobody has.").await;
            let Err(RunError::Sink(ThreadSinkError::KeptTooLarge { name })) = &refused else {
                panic!("{refused:?}")
            };
            assert_eq!(name, "notes");
            let told = refused.unwrap_err().to_string();
            assert!(told.contains("`notes`"), "{told}");
            // An agent that goes on all the same sends nothing, and saves nothing.
            assert!(run.save_state(json!({"n": 1})).await.is_err());
            assert!(run.complete().await.is_err());
        }
    });
    server.run("ada", &ask("t", "keep this")).await;
    let before = stored(&store).await;
    assert_eq!(before.thread.kept("notes"), Some(&json!("small")));

    let events = server.run("ada", &ask("t", "too much")).await;
    let kinds: Vec<_> = events.iter().map(|event| &event["type"]).collect();
    assert_eq!(
        kinds,
        [
            "RUN_STARTED",
            "TEXT_MESSAGE_START",
            "TEXT_MESSAGE_CONTENT",
            "TEXT_MESSAGE_END",
            "RUN_ERROR"
        ]
    );
    let end = events.last().unwrap();
    assert_eq!(end["code"], "KEPT_TOO_LARGE");
    assert_eq!(end["usage"][0]["inputTokens"], 7);
    let sent = json!(events).to_string();
    assert!(!sent.contains("This nobody has."), "{sent}");

    // The thread is as the run found it: what the page brought, as a run that was cut, and nothing of the run.
    let after = stored(&store).await;
    let as_found = found.lock().unwrap().take().expect("the run began");
    assert_eq!(after, as_found);
    assert!(after.thread.is_cut());
    assert_eq!(after.thread.kept("notes"), Some(&json!("small")));
    assert_eq!(after.thread.kept("other"), None);
    let said = json!(after.thread.entries()).to_string();
    assert!(said.contains("too much") && !said.contains("This the page has."));
    // And the run before it is all there.
    assert!(said.contains("keep this") && said.contains("Kept."));

    // The log has the end with its code.
    assert!(audit.flush(Duration::from_secs(20)));
    let log = String::from_utf8(file.0.lock().unwrap().clone()).unwrap();
    let ended: Vec<Value> = log
        .lines()
        .filter(|line| !line.is_empty())
        .map(|line| serde_json::from_str(line).unwrap())
        .filter(|record: &Value| record["event"] == "run.ended")
        .collect();
    assert_eq!(ended.len(), 2, "{log}");
    assert_eq!(
        (&ended[1]["outcome"], &ended[1]["code"]),
        (&json!("error"), &json!("KEPT_TOO_LARGE"))
    );

    // The thread is free, and its next run has what was kept before.
    let events = server.run("ada", &ask("t", "once more")).await;
    assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
    assert_eq!(server.last_input().kept("notes"), Some(&json!("small")));
    assert!(!stored(&store).await.thread.is_cut());
}

/// What a run keeps under the name `large`, and whether a thread keeps that.
type Case = (&'static str, fn() -> Value, bool);

#[tokio::test]
async fn what_is_at_the_cap_of_a_name_is_kept_and_one_more_value_byte_or_level_is_not() {
    let cases: [Case; 7] = [
        ("as many values as a name takes", || list_of(VALUES), true),
        ("one value more", || list_of(VALUES + 1), false),
        ("as many bytes as a name takes", || text_of(BYTES), true),
        ("one byte more", || text_of(BYTES + 1), false),
        ("as deep as a state may be", || nested(64), true),
        ("one level deeper", || nested(65), false),
        // A text counts one more for every 16 characters, as in a state.
        (
            "texts that count as more values than a name takes",
            || json!(vec!["0123456789abcdef"; VALUES / 2]),
            false,
        ),
    ];
    for (what, value, is_kept) in cases {
        let store = Arc::new(MemoryThreadStore::new());
        let server = Server::new(RunEndpoint::new(Arc::clone(&store)), move |_, mut run| {
            let value = value();
            async move {
                run.keep("first", json!(1));
                run.keep("large", value);
                let _ = run.complete().await;
            }
        });
        let events = server.run("ada", &ask("t", "hello")).await;
        let end = events.last().unwrap();
        let thread = stored(&store).await.thread;
        if is_kept {
            assert_eq!(end["type"], "RUN_FINISHED", "{what}");
            assert!(thread.kept("large").is_some(), "{what}");
            assert_eq!(thread.kept("first"), Some(&json!(1)), "{what}");
        } else {
            assert_eq!(end["code"], "KEPT_TOO_LARGE", "{what}");
            // Nothing of the run is saved, also what it kept before under another name.
            assert_eq!(
                (thread.kept("large"), thread.kept("first")),
                (None, None),
                "{what}"
            );
        }
    }
}

#[tokio::test]
async fn each_name_has_the_cap_for_itself_and_null_takes_a_name_away() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::new(RunEndpoint::new(Arc::clone(&store)), |input, mut run| {
        async move {
            if input.kept("a").is_none() {
                // Three names that are each at the cap.
                for name in ["a", "b", "c"] {
                    run.keep(name, list_of(VALUES));
                }
            } else {
                run.keep("a", Value::Null);
            }
            run.complete().await.unwrap();
        }
    });
    let events = server.run("ada", &ask("t", "hello")).await;
    assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
    let thread = stored(&store).await.thread;
    assert!(["a", "b", "c"]
        .iter()
        .all(|name| thread.kept(name).is_some()));
    server.run("ada", &ask("t", "again")).await;
    let thread = stored(&store).await.thread;
    assert_eq!(thread.kept("a"), None);
    assert!(thread.kept("b").is_some());
}
