//! What each way in which a request can end takes from the application's ledger: the table of `RunBudget`, row by
//! row, with a ledger that counts (FORMA-664).

mod support;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{FromRef, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::types::Interrupt;
use forma_ag_ui::{
    BoxFuture, Limits, MemoryThreadStore, Rejection, RunBudget, RunEndpoint, RunRequest, RunStream,
    StoreError, Stored, Thread, ThreadStore,
};
use serde::Deserialize;
use serde_json::{json, Value};
use support::http::{ask, events, refused, replay, request, with, Server, User};
use tokio::sync::{Notify, Semaphore};
use tower::ServiceExt;

/// A ledger that counts how often it is asked, and says yes while it has runs left.
#[derive(Clone)]
struct Ledger {
    asked: Arc<AtomicUsize>,
    left: Arc<Mutex<usize>>,
}

impl Ledger {
    fn with(left: usize) -> Self {
        Self {
            asked: Arc::default(),
            left: Arc::new(Mutex::new(left)),
        }
    }

    fn asked(&self) -> usize {
        self.asked.load(Ordering::SeqCst)
    }

    fn left(&self) -> usize {
        *self.left.lock().unwrap()
    }
}

impl RunBudget for Ledger {
    fn allow<'a>(&'a self, _owner: &'a str, _thread_id: &'a str) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            self.asked.fetch_add(1, Ordering::SeqCst);
            // As a ledger that is somewhere else: the answer comes later.
            tokio::task::yield_now().await;
            let mut left = self.left.lock().unwrap();
            let has_one = *left > 0;
            *left -= usize::from(has_one);
            has_one
        })
    }
}

fn endpoint(store: &Arc<MemoryThreadStore>, ledger: &Ledger) -> RunEndpoint {
    RunEndpoint::new(Arc::clone(store)).budget(ledger.clone())
}

#[tokio::test]
async fn a_request_that_is_refused_while_it_is_read_takes_nothing_from_the_ledger() {
    let store = Arc::new(MemoryThreadStore::new());
    let ledger = Ledger::with(100);
    let permits = Arc::new(Semaphore::new(0));
    let waits = Arc::clone(&permits);
    let server = Server::new(endpoint(&store, &ledger), move |input, run| {
        let waits = Arc::clone(&waits);
        async move {
            if input.thread_id() == "slow" {
                waits.acquire().await.unwrap().forget();
            }
            if input.thread_id() == "asks" {
                run.interrupt(vec![question()]).await.unwrap();
            } else {
                run.complete().await.unwrap();
            }
        }
    });
    let first = ask("t", "first");
    server.run("ada", &first).await;
    assert_eq!((ledger.asked(), server.runs()), (1, 1));

    // The site, the body, the policy, a run id that was used.
    let mut elsewhere = request("ada", ask("t", "hi").to_string());
    let site = "cross-site".parse().unwrap();
    elsewhere.headers_mut().insert("sec-fetch-site", site);
    refused(server.send(elsewhere).await, 403, "CROSS_SITE").await;
    let broken = server.send(request("ada", "{")).await;
    refused(broken, 400, "MALFORMED_JSON").await;
    let state = with(ask("t", "hi"), json!({"state": {"x": 1}}));
    refused(server.post("ada", &state).await, 422, "STATE_REFUSED").await;
    let used = with(ask("t", "hi"), json!({"runId": first["runId"]}));
    refused(server.post("ada", &used).await, 409, "RUN_ID_USED").await;
    // An answer to another question than the one that is open.
    server.run("ada", &ask("asks", "send it")).await;
    let answer = json!([{"interruptId": "another", "status": "resolved"}]);
    let answer = with(ask("asks", ""), json!({"messages": [], "resume": answer}));
    refused(
        server.post("ada", &answer).await,
        409,
        "INTERRUPT_NOT_PENDING",
    )
    .await;
    assert_eq!(ledger.asked(), 2);
    // A thread with an open run.
    let open = server.post("ada", &ask("slow", "hi")).await;
    refused(
        server.post("ada", &ask("slow", "hi")).await,
        409,
        "THREAD_BUSY",
    )
    .await;
    permits.add_permits(1);
    events(open).await;

    assert_eq!((ledger.asked(), ledger.left(), server.runs()), (3, 97, 3));
}

fn question() -> Interrupt {
    Interrupt {
        id: "send-it".into(),
        reason: "approval".into(),
        ..Default::default()
    }
}

#[derive(Clone)]
struct Shared(RunEndpoint, Arc<AtomicUsize>);

impl FromRef<Shared> for RunEndpoint {
    fn from_ref(shared: &Shared) -> Self {
        shared.0.clone()
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct List {
    #[allow(dead_code)] // read by the test only as a type that the state has to fit
    items: Vec<String>,
}

/// A handler that refuses as what stands on an endpoint does, after the request was read: a thread of somebody
/// else, a state that it cannot read, and a rule of its own.
#[allow(clippy::result_large_err)] // as Axum takes it: once for a request that is refused
async fn careful(
    State(Shared(_, runs)): State<Shared>,
    request: RunRequest<User>,
) -> Result<Response, Response> {
    let request = request
        .owning(|user, thread_id| thread_id.starts_with(&user.0))
        .map_err(IntoResponse::into_response)?;
    let _list: List = request.state().map_err(IntoResponse::into_response)?;
    if request.input().thread_id().ends_with("closed") {
        return Err(StatusCode::GONE.into_response());
    }
    let respond = request.respond(move |_, run| async move {
        runs.fetch_add(1, Ordering::SeqCst);
        run.complete().await.unwrap();
    });
    let stream = respond.await.map_err(IntoResponse::into_response)?;
    Ok(stream.into_response())
}

#[tokio::test]
async fn a_request_that_a_handler_refuses_before_it_responds_takes_nothing_from_the_ledger() {
    let store = Arc::new(MemoryThreadStore::new());
    let ledger = Ledger::with(100);
    let runs = Arc::new(AtomicUsize::new(0));
    let endpoint = endpoint(&store, &ledger).state_from_thread();
    let router = Router::new()
        .route("/agent", post(careful))
        .with_state(Shared(endpoint, Arc::clone(&runs)));
    let post = |user: &'static str, input: Value| {
        let router = router.clone();
        async move {
            let request = request(user, input.to_string());
            router.oneshot(request).await.unwrap()
        }
    };
    let later = json!({ "lists": [{ "name": "Party" }] });
    let thread: Thread = serde_json::from_value(json!({ "state": later })).unwrap();
    store.save("ada", "ada-party", None, &thread).await.unwrap();

    // The thread of somebody else, a state of another release, and the handler's own no.
    refused(
        post("bob", ask("ada-list", "Milk")).await,
        403,
        "THREAD_NOT_YOURS",
    )
    .await;
    refused(
        post("ada", ask("ada-party", "Milk")).await,
        500,
        "STATE_UNREADABLE",
    )
    .await;
    let gone = post("ada", ask("ada-closed", "Milk")).await;
    assert_eq!(gone.status(), StatusCode::GONE);
    assert_eq!(
        (ledger.asked(), ledger.left(), runs.load(Ordering::SeqCst)),
        (0, 100, 0),
        "a request that started no run was counted"
    );
    // None of them keeps the thread either.
    assert!(store.load("ada", "ada-closed").await.unwrap().is_none());

    // The run that does start is asked for, once.
    events(post("ada", ask("ada-list", "Milk")).await).await;
    assert_eq!(
        (ledger.asked(), ledger.left(), runs.load(Ordering::SeqCst)),
        (1, 99, 1)
    );
}

#[tokio::test]
async fn a_request_for_the_thread_and_a_question_that_is_asked_once_more_take_nothing_from_the_ledger(
) {
    let store = Arc::new(MemoryThreadStore::new());
    let ledger = Ledger::with(100);
    let server = Server::new(endpoint(&store, &ledger), |input, run| async move {
        if input.answers().is_empty() {
            run.interrupt(vec![question()]).await.unwrap();
        } else {
            run.complete().await.unwrap();
        }
    });
    let asked = server.run("ada", &ask("t", "send the report")).await;
    assert_eq!(asked.last().unwrap()["outcome"]["type"], "interrupt");
    assert_eq!((ledger.asked(), server.runs()), (1, 1));

    // A page that was just opened asks for the thread alone.
    let thread = server.run("ada", &replay("t")).await;
    assert_eq!(thread.last().unwrap()["outcome"]["type"], "interrupt");
    // A page that names none of the open questions is asked them once more.
    let again = server.run("ada", &ask("t", "hello?")).await;
    assert_eq!(
        again.last().unwrap()["outcome"]["interrupts"][0]["id"],
        "send-it"
    );
    assert_eq!(
        (ledger.asked(), ledger.left(), server.runs()),
        (1, 99, 1),
        "a response that is no run of the agent's was counted"
    );

    // The answer starts a run, which is asked for.
    let answer = json!([{"interruptId": "send-it", "status": "cancelled"}]);
    let answer = with(ask("t", ""), json!({"messages": [], "resume": answer}));
    let done = server.run("ada", &answer).await;
    assert_eq!(done.last().unwrap()["type"], "RUN_FINISHED");
    assert_eq!((ledger.asked(), ledger.left(), server.runs()), (2, 98, 2));
}

/// A handler that opens every run without the ledger.
async fn free(
    State(Waits(_, go_on)): State<Waits>,
    request: RunRequest<User>,
) -> Result<RunStream, Rejection> {
    let request = request.owning(|_, _| true)?.without_budget();
    request
        .respond(move |_, run| async move {
            if let Some(go_on) = go_on {
                go_on.acquire().await.unwrap().forget();
            }
            run.complete().await.unwrap();
        })
        .await
}

#[derive(Clone)]
struct Waits(RunEndpoint, Option<Arc<Semaphore>>);

impl FromRef<Waits> for RunEndpoint {
    fn from_ref(waits: &Waits) -> Self {
        waits.0.clone()
    }
}

/// Sends requests to `free` behind this endpoint.
fn to_free(
    endpoint: RunEndpoint,
    go_on: Option<Arc<Semaphore>>,
) -> impl AsyncFn(Value) -> Response {
    let router = Router::new()
        .route("/agent", post(free))
        .with_state(Waits(endpoint, go_on));
    async move |input: Value| {
        let request = request("ada", input.to_string());
        router.clone().oneshot(request).await.unwrap()
    }
}

#[tokio::test]
async fn a_run_that_is_opened_without_the_ledger_takes_nothing_and_an_empty_ledger_does_not_stop_it(
) {
    let store = Arc::new(MemoryThreadStore::new());
    for left in [100, 0] {
        let ledger = Ledger::with(left);
        let post = to_free(endpoint(&store, &ledger), None);
        let ran = events(post(ask("t", "the screen")).await).await;
        assert_eq!(ran.last().unwrap()["type"], "RUN_FINISHED");
        assert_eq!((ledger.asked(), ledger.left()), (0, left));
    }
    // It is a run all the same, and is saved as one.
    let kept = store.load("ada", "t").await.unwrap().unwrap().thread;
    assert_eq!(kept.entries().len(), 2);
    // One whose thread cannot be saved has taken nothing either.
    let ledger = Ledger::with(100);
    let store = ReadOnly(MemoryThreadStore::new());
    let post = to_free(RunEndpoint::new(store).budget(ledger.clone()), None);
    refused(post(ask("t", "the screen")).await, 503, "STORE_FAILED").await;
    assert_eq!(ledger.asked(), 0);
}

#[tokio::test]
async fn a_run_without_the_ledger_is_held_to_every_other_limit() {
    let store = Arc::new(MemoryThreadStore::new());
    let limits = Limits {
        requests_per_minute: 6,
        runs_per_owner: 2,
        ..Limits::default()
    };
    let ledger = Ledger::with(100);
    let go_on = Arc::new(Semaphore::new(0));
    let endpoint = endpoint(&store, &ledger).limits(limits);
    let post = to_free(endpoint, Some(Arc::clone(&go_on)));
    let one = post(ask("one", "")).await;
    refused(post(ask("one", "")).await, 409, "THREAD_BUSY").await;
    let other = post(ask("other", "")).await;
    refused(post(ask("third", "")).await, 429, "TOO_MANY_RUNS").await;

    // Both end. A response that costs nothing counts until its last event is handed to the connection, so that nobody
    // collects responses that he does not read.
    go_on.add_permits(2);
    tokio::time::sleep(Duration::from_millis(50)).await;
    refused(post(ask("third", "")).await, 429, "TOO_MANY_RUNS").await;
    for response in [one, other] {
        events(response).await;
    }
    go_on.add_permits(1);
    events(post(ask("third", "")).await).await;
    refused(post(ask("third", "")).await, 429, "TOO_MANY_REQUESTS").await;
    assert_eq!(ledger.asked(), 0);
}

#[tokio::test]
async fn a_ledger_that_says_no_is_asked_once_and_the_request_leaves_nothing() {
    let store = Arc::new(MemoryThreadStore::new());
    let ledger = Ledger::with(0);
    let server = Server::answering(endpoint(&store, &ledger));
    let response = server.post("ada", &ask("t", "hi")).await;
    refused(response, 429, "BUDGET_SPENT").await;
    assert_eq!((ledger.asked(), server.runs()), (1, 0));
    assert!(store.load("ada", "t").await.unwrap().is_none());
    // The thread is free: the same person is asked for again, and not told that a run is open.
    refused(
        server.post("ada", &ask("t", "hi")).await,
        429,
        "BUDGET_SPENT",
    )
    .await;
    assert_eq!(ledger.asked(), 2);
}

#[tokio::test]
async fn a_run_takes_one_from_the_ledger_however_it_ends() {
    let store = Arc::new(MemoryThreadStore::new());
    let ledger = Ledger::with(100);
    let server = Server::new(endpoint(&store, &ledger), |input, run| async move {
        match input.thread_id() {
            "done" => drop(run.complete().await.unwrap()),
            "failed" => drop(run.fail("No.", "NO").await.unwrap()),
            "stopped" => drop(run.cancel().await.unwrap()),
            // Dropped: the page hears that the run was abandoned.
            _ => {}
        }
    });
    let ends = [
        ("done", "RUN_FINISHED", Value::Null),
        ("failed", "RUN_ERROR", json!("NO")),
        ("stopped", "RUN_FINISHED", Value::Null),
        ("dropped", "RUN_ERROR", json!("RUN_ABANDONED")),
    ];
    for (nth, (thread, kind, code)) in ends.into_iter().enumerate() {
        let events = server.run("ada", &ask(thread, "hi")).await;
        let last = events.last().unwrap();
        assert_eq!((&last["type"], &last["code"]), (&json!(kind), &code));
        assert_eq!((ledger.asked(), ledger.left()), (nth + 1, 99 - nth));
    }
}

/// A store that reads, and fails to save.
struct ReadOnly(MemoryThreadStore);

impl ThreadStore for ReadOnly {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.0.load(owner, id)
    }
    fn save<'a>(
        &'a self,
        _: &'a str,
        _: &'a str,
        _: Option<u64>,
        _: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async { Err(StoreError::Failed("the disk is full".into())) })
    }
    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete(owner, id)
    }
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete_owner(owner)
    }
}

#[tokio::test]
async fn a_run_that_was_allowed_and_whose_thread_cannot_be_saved_has_taken_one() {
    let ledger = Ledger::with(100);
    let store = ReadOnly(MemoryThreadStore::new());
    let server = Server::answering(RunEndpoint::new(store).budget(ledger.clone()));
    let response = server.post("ada", &ask("t", "hi")).await;
    refused(response, 503, "STORE_FAILED").await;
    // The ledger was asked before anything was saved, and nobody gives the run back.
    assert_eq!((ledger.asked(), ledger.left(), server.runs()), (1, 99, 0));
}

#[tokio::test]
async fn of_two_requests_at_the_same_moment_with_one_run_left_one_runs() {
    let store = Arc::new(MemoryThreadStore::new());
    let ledger = Ledger::with(1);
    let server = Server::answering(endpoint(&store, &ledger));
    // Two threads: on one thread the second would be told that a run is open.
    let (one, other) = (ask("one", "hi"), ask("other", "hi"));
    let (one, other) = tokio::join!(server.post("ada", &one), server.post("ada", &other));
    let mut statuses = [one.status().as_u16(), other.status().as_u16()];
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 429]);
    // Both were asked, and the ledger gave its one run once.
    assert_eq!((ledger.asked(), ledger.left(), server.runs()), (2, 0, 1));
}

/// A ledger that never answers, and says when it was asked.
struct Silent(Arc<Notify>);

impl RunBudget for Silent {
    fn allow<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, bool> {
        self.0.notify_one();
        Box::pin(std::future::pending())
    }
}

#[tokio::test]
async fn a_ledger_that_hangs_goes_with_its_request_and_the_thread_is_free_again() {
    let store = Arc::new(MemoryThreadStore::new());
    let asked = Arc::new(Notify::new());
    let silent = RunEndpoint::new(Arc::clone(&store)).budget(Silent(Arc::clone(&asked)));
    let server = Server::answering(silent);
    // The connection goes while the ledger is asked: the request is dropped there. Twice, so the second one finds
    // the thread free. A thread that was still held would answer at once, with `THREAD_BUSY`.
    for nth in 1..=2 {
        let input = ask("t", "hi");
        tokio::select! {
            biased;
            response = server.post("ada", &input) => panic!("request {nth} was answered: {}", response.status()),
            () = asked.notified() => {}
        }
        assert_eq!(server.runs(), 0);
        assert!(store.load("ada", "t").await.unwrap().is_none());
    }
}

/// A ledger that takes one, and whose yes is still on its way then.
struct Late(Ledger, Arc<Notify>);

impl RunBudget for Late {
    fn allow<'a>(&'a self, owner: &'a str, thread_id: &'a str) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            let _taken = self.0.allow(owner, thread_id).await;
            self.1.notify_one();
            std::future::pending().await
        })
    }
}

/// A store that waits before its first save, and says when each save begins and ends.
struct Slow {
    store: Arc<MemoryThreadStore>,
    begins: Arc<Notify>,
    may_save: Arc<Semaphore>,
    saved: Arc<Semaphore>,
}

impl ThreadStore for Slow {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.store.load(owner, id)
    }
    fn save<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
        revision: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            self.begins.notify_one();
            let _may = self.may_save.acquire().await.unwrap();
            let result = self.store.save(owner, id, revision, thread).await;
            self.saved.add_permits(1);
            result
        })
    }
    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.store.delete(owner, id)
    }
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.store.delete_owner(owner)
    }
}

#[tokio::test]
async fn a_page_that_leaves_before_its_run_has_begun_may_have_taken_one_and_nothing_gives_it_back()
{
    let input = ask("t", "hi");
    // While the ledger is asked: this one has taken one by then.
    let ledger = Ledger::with(100);
    let taken = Arc::new(Notify::new());
    let store = Arc::new(MemoryThreadStore::new());
    let late = Late(ledger.clone(), Arc::clone(&taken));
    let server = Server::answering(RunEndpoint::new(Arc::clone(&store)).budget(late));
    tokio::select! {
        response = server.post("ada", &input) => panic!("it was answered: {}", response.status()),
        () = taken.notified() => {}
    }
    assert_eq!((ledger.asked(), ledger.left(), server.runs()), (1, 99, 0));
    assert!(store.load("ada", "t").await.unwrap().is_none());

    // After the yes, while the thread is saved.
    let ledger = Ledger::with(100);
    let begins = Arc::new(Notify::new());
    let (may_save, saved) = (Arc::new(Semaphore::new(0)), Arc::new(Semaphore::new(0)));
    let slow = Slow {
        store: Arc::clone(&store),
        begins: Arc::clone(&begins),
        may_save: Arc::clone(&may_save),
        saved: Arc::clone(&saved),
    };
    let server = Server::answering(RunEndpoint::new(slow).budget(ledger.clone()));
    tokio::select! {
        response = server.post("ada", &input) => panic!("it was answered: {}", response.status()),
        () = begins.notified() => {}
    }
    may_save.add_permits(1);
    // What the page brought, and then the end of a run that nobody waits for.
    let _both = saved.acquire_many(2).await.unwrap();
    assert!(store.load("ada", "t").await.unwrap().is_some());
    assert_eq!((ledger.asked(), ledger.left(), server.runs()), (1, 99, 0));
}
