//! What one client may ask of the server. Every refusal is an HTTP error.

mod support;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use forma_ag_ui::{BoxFuture, Limits, MemoryThreadStore, RunBudget, RunEndpoint, ThreadStore};
use serde_json::{json, Value};
use support::http::{ask, events, history, refused, request, with, Server, Untouched};
use tokio::sync::Semaphore;

fn endpoint() -> RunEndpoint {
    RunEndpoint::new(MemoryThreadStore::new())
}

/// A valid request of exactly this many bytes.
fn sized(bytes: usize) -> String {
    let empty = ask("t", "").to_string().len();
    let input = ask("t", &"x".repeat(bytes - empty)).to_string();
    // The ids of the second one may be a digit longer.
    let over = input.len() - bytes;
    input.replacen(&"x".repeat(over + 1), "x", 1)
}

#[tokio::test]
async fn a_body_one_byte_over_the_cap_gets_413_and_no_stream() {
    const CAP: usize = 2_097_152;
    let server = Server::answering(endpoint());
    let (fits, over) = (sized(CAP), sized(CAP + 1));
    assert_eq!((fits.len(), over.len()), (CAP, CAP + 1));
    events(server.send(request("ada", fits)).await).await;
    refused(
        server.send(request("ada", over.clone())).await,
        413,
        "BODY_TOO_LARGE",
    )
    .await;

    // Declared too large: not read.
    let body = Untouched::default();
    let mut declared = request("ada", body.body());
    let length = (CAP + 1).to_string().parse().unwrap();
    declared.headers_mut().insert("content-length", length);
    refused(server.send(declared).await, 413, "BODY_TOO_LARGE").await;
    assert!(!body.was_read());
    // Not declared: read up to the cap and no further.
    let read = Arc::new(AtomicUsize::new(0));
    let body = Body::from_stream(Endless(Arc::clone(&read)));
    refused(
        server.send(request("ada", body)).await,
        413,
        "BODY_TOO_LARGE",
    )
    .await;
    assert_eq!(read.load(Ordering::SeqCst), CAP / CHUNK + 1);
    assert_eq!(server.runs(), 1);
}

const CHUNK: usize = 65_536;

/// Spaces without end, in chunks it counts. It gives up long after the cap, so
/// that a server without one fails and does not hang.
struct Endless(Arc<AtomicUsize>);

impl futures_core::Stream for Endless {
    type Item = Result<Vec<u8>, std::convert::Infallible>;
    fn poll_next(
        self: std::pin::Pin<&mut Self>,
        _: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        let read = self.0.fetch_add(1, Ordering::SeqCst);
        std::task::Poll::Ready((read < 200).then(|| Ok(vec![b' '; CHUNK])))
    }
}

#[tokio::test(start_paused = true)]
async fn a_body_that_does_not_arrive_is_given_up() {
    let server = Server::answering(endpoint());
    let begun = tokio::time::Instant::now();
    let slow = Untouched::default();
    let response = server.send(request("ada", slow.body())).await;
    refused(response, 408, "BODY_TOO_SLOW").await;
    assert!(slow.was_read());
    assert_eq!(begun.elapsed().as_secs(), 30);
}

#[tokio::test]
async fn a_conversation_longer_than_the_kept_history_is_served() {
    let store = Arc::new(MemoryThreadStore::new());
    let limits = Limits {
        requests_per_minute: usize::MAX,
        ..Limits::default()
    };
    let server = Server::answering(RunEndpoint::new(Arc::clone(&store)).limits(limits));
    // The page keeps and sends everything, as a standard client does.
    let mut page = Vec::new();
    for turn in 0..150 {
        let input = ask("t", &format!("question {turn}"));
        page.push(input["messages"][0].clone());
        let events = server
            .run("ada", &with(input, json!({"messages": page})))
            .await;
        assert_eq!(
            events[1]["type"], "TEXT_MESSAGE_START",
            "turn {turn}: {}",
            events[1]
        );
        page.push(json!({"id": events[1]["messageId"], "role": "assistant", "content": "ours"}));
    }
    assert_eq!(page.len(), 300);
    let kept = store.load("ada", "t").await.unwrap().unwrap().thread;
    assert_eq!(kept.entries().len(), 200);
    let seen = history(&server.last_input());
    assert_eq!(seen.last().unwrap(), "user:question 149");
    assert_eq!(seen.len(), 200);
    assert_eq!(seen[199 - 2], "user:question 148");
}

fn nested(levels: usize) -> String {
    let deep = format!("{}{}", "[".repeat(levels), "]".repeat(levels));
    // The request itself is one level, and `forwardedProps` holds the rest.
    ask("t", "]]}} \\\" [[[")
        .to_string()
        .replacen('{', &format!("{{\"forwardedProps\":{deep},"), 1)
}

#[tokio::test]
async fn json_nested_65_deep_is_refused_without_a_panic() {
    let server = Server::answering(endpoint());
    events(server.send(request("ada", nested(63))).await).await;
    for levels in [64, 200, 1_000_000] {
        let response = server.send(request("ada", nested(levels))).await;
        refused(response, 400, "TOO_COMPLEX").await;
    }
    // Never closed, so it is no JSON either.
    let open = "[".repeat(1_000_000);
    refused(server.send(request("ada", open)).await, 400, "TOO_COMPLEX").await;
    // Small values cost far more in memory than in the body.
    let many = |count: usize| with(ask("t", "hi"), json!({"forwardedProps": vec![0; count]}));
    events(server.post("ada", &many(99_000)).await).await;
    refused(server.post("ada", &many(100_000)).await, 400, "TOO_COMPLEX").await;
    // Ids are kept, so they are short.
    for id in ["threadId", "runId", "parentRunId"] {
        let input = with(ask("t", "hi"), json!({id: "x".repeat(257)}));
        refused(server.post("ada", &input).await, 400, "TOO_COMPLEX").await;
    }
    let mut input = ask("t", "hi");
    input["messages"][0]["id"] = json!("x".repeat(257));
    refused(server.post("ada", &input).await, 400, "TOO_COMPLEX").await;
    assert_eq!(server.runs(), 2);
}

#[tokio::test(start_paused = true)]
async fn the_61st_request_in_a_minute_for_one_owner_gets_429_and_no_stream() {
    let server = Server::answering(endpoint());
    for _ in 0..30 {
        server.run("ada", &ask("t", "hi")).await;
    }
    tokio::time::advance(Duration::from_secs(40)).await;
    for n in 0..30 {
        // A request that is refused later counts too.
        let input = if n % 2 == 0 {
            json!({})
        } else {
            ask("t", "hi")
        };
        assert_ne!(server.post("ada", &input).await.status(), 429);
    }
    let body = Untouched::default();
    let response = server.send(request("ada", body.body())).await;
    refused(response, 429, "TOO_MANY_REQUESTS").await;
    assert!(!body.was_read());
    // Nobody else pays for it.
    server.run("ben", &ask("t", "hi")).await;
    // The first 30 are a minute old, and the others are not.
    tokio::time::advance(Duration::from_secs(21)).await;
    for _ in 0..30 {
        server.run("ada", &ask("t", "hi")).await;
    }
    refused(
        server.post("ada", &ask("t", "hi")).await,
        429,
        "TOO_MANY_REQUESTS",
    )
    .await;
}

/// An agent that waits for a permit before it ends its run.
fn waiting(endpoint: RunEndpoint) -> (Server, Arc<Semaphore>) {
    let permits = Arc::new(Semaphore::new(0));
    let given = Arc::clone(&permits);
    let server = Server::new(endpoint, move |_, run| {
        let given = Arc::clone(&given);
        async move {
            given.acquire().await.unwrap().forget();
            run.complete().await.unwrap();
        }
    });
    (server, permits)
}

#[tokio::test]
async fn a_fifth_open_run_for_one_owner_is_refused() {
    let (server, permits) = waiting(endpoint());
    let mut open = Vec::new();
    for thread in ["a", "b", "c", "d"] {
        let response = server.post("ada", &ask(thread, "hi")).await;
        assert_eq!(response.status(), 200);
        open.push(response);
    }
    refused(
        server.post("ada", &ask("e", "hi")).await,
        429,
        "TOO_MANY_RUNS",
    )
    .await;
    assert_eq!(server.post("ben", &ask("e", "hi")).await.status(), 200);

    // One that ends makes room, and so does one whose page went away.
    permits.add_permits(1);
    let mut ended = events(open.remove(0)).await;
    assert_eq!(ended.pop().unwrap()["type"], "RUN_FINISHED");
    open.push(server.post("ada", &ask("e", "hi")).await);
    assert_eq!(open[3].status(), 200);
    refused(
        server.post("ada", &ask("f", "hi")).await,
        429,
        "TOO_MANY_RUNS",
    )
    .await;
    drop(open.remove(0));
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(server.post("ada", &ask("f", "hi")).await.status(), 200);
}

#[tokio::test]
async fn a_second_run_on_a_thread_with_an_open_run_is_refused() {
    let (server, permits) = waiting(endpoint());
    for _ in 0..3 {
        let open = server.post("ada", &ask("t", "hi")).await;
        assert_eq!(open.status(), 200);
        refused(
            server.post("ada", &ask("t", "hi")).await,
            409,
            "THREAD_BUSY",
        )
        .await;
        // The same id under another owner is another thread.
        drop(server.post("ben", &ask("t", "hi")).await);
        permits.add_permits(1);
        events(open).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    // A request that is refused later does not keep the thread.
    let input = with(ask("t", "hi"), json!({"state": {"x": 1}}));
    refused(server.post("ada", &input).await, 422, "STATE_REFUSED").await;
    assert_eq!(server.post("ada", &ask("t", "hi")).await.status(), 200);
}

/// How many runs may still start.
struct Ledger(Arc<Mutex<usize>>);

impl RunBudget for Ledger {
    fn allow<'a>(&'a self, owner: &'a str, thread_id: &'a str) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            assert_eq!((owner, thread_id), ("ada", "t"));
            tokio::task::yield_now().await;
            let mut left = self.0.lock().unwrap();
            let allowed = *left > 0;
            *left = left.saturating_sub(1);
            allowed
        })
    }
}

#[tokio::test]
async fn a_budget_hook_that_says_no_stops_the_run_before_any_model_call() {
    let credit = Arc::new(Mutex::new(1));
    let store = Arc::new(MemoryThreadStore::new());
    let endpoint = RunEndpoint::new(Arc::clone(&store)).budget(Ledger(Arc::clone(&credit)));
    let server = Server::answering(endpoint);
    let first = ask("t", "first");
    server.run("ada", &first).await;
    let second = ask("t", "second");
    let before = store.load("ada", "t").await.unwrap();
    refused(server.post("ada", &second).await, 429, "BUDGET_SPENT").await;
    assert_eq!(server.runs(), 1);
    assert_eq!(
        store.load("ada", "t").await.unwrap(),
        before,
        "a refused run left something"
    );
    // It is asked last: a request that is refused anyway costs nothing.
    *credit.lock().unwrap() = 1;
    let bad = with(second.clone(), json!({"state": {"x": 1}}));
    refused(server.post("ada", &bad).await, 422, "STATE_REFUSED").await;
    let used = with(second.clone(), json!({"runId": first["runId"]}));
    refused(server.post("ada", &used).await, 409, "RUN_ID_USED").await;
    assert_eq!(*credit.lock().unwrap(), 1);
    // The very same request passes once there is credit.
    let events: Vec<Value> = server.run("ada", &second).await;
    assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
}
