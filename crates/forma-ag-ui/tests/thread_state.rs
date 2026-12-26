//! A state that is the server's, whose thread it is, and a job that has no thread (FORMA-600).

mod support;

use std::sync::{Arc, Mutex};

use axum::extract::{FromRef, State};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::{
    DefaultTrustPolicy, MemoryThreadStore, NoThreadStore, Rejection, RunEndpoint, RunRequest,
    RunStream, Thread, ThreadStore, Unreadable,
};
use serde::Deserialize;
use serde_json::{json, Value};
use support::http::{ask, events, refused, replay, request, with, Server, User};
use tower::ServiceExt;

#[derive(Debug, Default, PartialEq, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct List {
    items: Vec<String>,
}

/// An agent that puts what was said on the list of the thread.
fn listing(store: Arc<MemoryThreadStore>) -> Server {
    let endpoint = RunEndpoint::new(store).state_from_thread();
    Server::new(endpoint, |input, mut run| async move {
        let mut list = input.state().clone();
        if list["items"].is_null() {
            list = json!({ "items": [] });
        }
        let said = input.question().map(|question| json!(question.content));
        list["items"].as_array_mut().unwrap().extend(said);
        run.state_snapshot(list).await.unwrap();
        run.complete().await.unwrap();
    })
}

async fn kept(store: &MemoryThreadStore, thread_id: &str) -> Value {
    let stored = store.load("ada", thread_id).await.unwrap().unwrap();
    stored.thread.state().cloned().unwrap()
}

#[tokio::test]
async fn what_a_request_carries_as_state_is_not_read_when_the_state_is_the_servers() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = listing(Arc::clone(&store));
    server.run("ada", &ask("t", "Milk")).await;
    assert_eq!(kept(&store, "t").await, json!({ "items": ["Milk"] }));

    // An older tab, somebody else's list, a state that no application would take, and none at all.
    let huge: Vec<String> = (0..20_000).map(|n| format!("item {n}")).collect();
    let sent = [
        json!({ "items": [] }),
        json!({ "items": ["A secret of somebody else"] }),
        json!({ "items": huge }),
        json!("not a list"),
        json!({}),
    ];
    let mut expected = vec![json!("Milk")];
    for (n, state) in sent.into_iter().enumerate() {
        let word = format!("word {n}");
        let events = server
            .run("ada", &with(ask("t", &word), json!({ "state": state })))
            .await;
        assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
        // The run started from the thread's own state, whatever the page sent.
        let before = json!({ "items": expected });
        assert_eq!(*server.last_input().state(), before);
        expected.push(json!(word));
        assert_eq!(kept(&store, "t").await, json!({ "items": expected }));
    }

    // Without it the strict policy refuses a state, as before.
    let strict = Server::answering(RunEndpoint::new(MemoryThreadStore::new()));
    let with_state = with(ask("t", "Milk"), json!({ "state": { "items": [] } }));
    refused(strict.post("ada", &with_state).await, 422, "STATE_REFUSED").await;
}

#[tokio::test]
async fn a_page_has_what_the_thread_sent_last_only_when_it_names_the_last_run() {
    let server = listing(Arc::new(MemoryThreadStore::new()));
    let shows = |server: &Server| {
        let input = server.last_input();
        input.page_shows(input.state())
    };
    let first = ask("t", "Milk");
    server.run("ada", &first).await;
    assert!(!shows(&server), "a thread without a run has sent nothing");

    // The page that had the first run names it.
    let after = |run_id: &Value| json!({ "forwardedProps": { "forma": { "follows": { "version": 1, "runId": run_id } } } });
    let second = with(ask("t", "Eggs"), after(&first["runId"]));
    server.run("ada", &second).await;
    assert!(shows(&server));

    // An older tab still names the first one, and a client that names none never has it.
    let old = with(ask("t", "Tea"), after(&first["runId"]));
    server.run("ada", &old).await;
    assert!(!shows(&server));
    server.run("ada", &ask("t", "Jam")).await;
    assert!(!shows(&server));
    // A run that this thread never had, and one of another thread.
    server.run("ada", &ask("other", "Salt")).await;
    let of_another_thread = server.last_input().run_id().to_owned();
    for parent in ["no-such-run", "", of_another_thread.as_str()] {
        server
            .run("ada", &with(ask("t", "x"), after(&json!(parent))))
            .await;
        assert!(!shows(&server), "{parent}");
    }
    // A replay is no run of the thread, so the page still names the one before it.
    let last = server.last_input().run_id().to_owned();
    let events = events(server.post("ada", &replay("t")).await).await;
    assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
    server
        .run("ada", &with(ask("t", "y"), after(&json!(last))))
        .await;
    assert!(shows(&server));

    // Where the state is the page's, nothing of this is asked: the state says it.
    let policy = DefaultTrustPolicy::new().allow_state(|_| true);
    let classic = Server::answering(RunEndpoint::new(MemoryThreadStore::new()).policy(policy));
    classic.run("ada", &ask("t", "Milk")).await;
    classic.run("ada", &ask("t", "Eggs")).await;
    assert!(shows(&classic));
}

#[derive(Clone)]
struct Shared(RunEndpoint, Arc<Mutex<Vec<String>>>);

impl FromRef<Shared> for RunEndpoint {
    fn from_ref(shared: &Shared) -> Self {
        shared.0.clone()
    }
}

/// A handler that says whose thread it is: a thread is the owner's when its id begins with their name.
async fn theirs(
    State(Shared(_, seen)): State<Shared>,
    request: RunRequest<User>,
) -> Result<RunStream, Rejection> {
    let request = request.owning(|user, thread_id| thread_id.starts_with(&user.0))?;
    let list: List = request.state()?;
    request
        .respond_as(move |user, input, run| async move {
            let line = format!("{} {} {:?}", user.0, input.thread_id(), list.items);
            seen.lock().unwrap().push(line);
            run.complete().await.unwrap();
        })
        .await
}

#[tokio::test]
async fn a_thread_of_somebody_else_is_refused_and_a_state_that_does_not_read_is_no_empty_one() {
    let store = Arc::new(MemoryThreadStore::new());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let endpoint = RunEndpoint::new(Arc::clone(&store)).state_from_thread();
    let router = Router::new()
        .route("/agent", post(theirs))
        .with_state(Shared(endpoint, Arc::clone(&seen)));
    let post = |user: &'static str, input: Value| {
        let router = router.clone();
        async move {
            router
                .oneshot(request(user, input.to_string()))
                .await
                .unwrap()
        }
    };

    // The thread of another person: nothing ran, and nothing was kept under either name.
    refused(
        post("bob", ask("ada-list", "Milk")).await,
        403,
        "THREAD_NOT_YOURS",
    )
    .await;
    assert!(seen.lock().unwrap().is_empty());
    assert!(store.load("bob", "ada-list").await.unwrap().is_none());

    // A thread without a state starts from the default, and the work knows who asked.
    events(post("ada", ask("ada-list", "Milk")).await).await;
    assert_eq!(*seen.lock().unwrap(), ["ada ada-list []"]);

    // A state of another release. It is not read as an empty list, and it stays as it is.
    let later = json!({ "lists": [{ "name": "Party" }] });
    let thread: Thread = serde_json::from_value(json!({ "state": later })).unwrap();
    store.save("ada", "ada-party", None, &thread).await.unwrap();
    refused(
        post("ada", ask("ada-party", "Milk")).await,
        500,
        "STATE_UNREADABLE",
    )
    .await;
    assert_eq!(seen.lock().unwrap().len(), 1);
    let stored = store.load("ada", "ada-party").await.unwrap().unwrap();
    assert_eq!(stored.thread.state(), Some(&later));
    assert_eq!(stored.thread.state_as::<List>(), Err(Unreadable));
    assert_eq!(Thread::default().state_as::<List>(), Ok(List::default()));
}

#[tokio::test]
async fn a_job_without_a_thread_has_the_checks_of_a_request_and_keeps_nothing() {
    let jobs = Server::new(
        RunEndpoint::new(NoThreadStore),
        |input, mut run| async move {
            // Nothing of an earlier job is here.
            assert!(input.history().len() <= 1, "{:?}", input.history());
            let id = format!("done-{}", input.run_id());
            run.text(id, "Imported 3 rows.").await.unwrap();
            run.complete().await.unwrap();
        },
    );
    // The same thread id twice, and the same run id twice: each is a job of its own.
    let job = ask("import", "start");
    for _ in 0..2 {
        let events = jobs.run("ada", &job).await;
        assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
        assert_eq!(jobs.last_input().history().len(), 1);
    }
    assert_eq!(jobs.runs(), 2);
    // A page that asks for the thread gets an empty one.
    let events = events(jobs.post("ada", &replay("import")).await).await;
    assert!(
        events
            .iter()
            .all(|event| event["type"] != "TEXT_MESSAGE_CONTENT"),
        "{events:?}"
    );

    // The refusals are the ones of every endpoint.
    let cross = request("ada", job.to_string());
    let (mut parts, body) = cross.into_parts();
    parts
        .headers
        .insert("sec-fetch-site", "cross-site".parse().unwrap());
    let cross = axum::http::Request::from_parts(parts, body);
    refused(jobs.send(cross).await, 403, "CROSS_SITE").await;
    let no_owner = axum::http::Request::post("/agent")
        .header("host", "app.example")
        .header("origin", "https://app.example")
        .header("sec-fetch-site", "same-origin")
        .header("content-type", "application/json")
        .body(axum::body::Body::from(job.to_string()))
        .unwrap();
    assert_eq!(jobs.send(no_owner).await.status(), 401);
    refused(
        jobs.post("ada", &json!({ "threadId": 7 })).await,
        422,
        "INVALID_INPUT",
    )
    .await;
    let with_state = with(ask("import", "start"), json!({ "state": { "rows": 3 } }));
    refused(jobs.post("ada", &with_state).await, 422, "STATE_REFUSED").await;
}

#[tokio::test]
async fn a_job_that_fails_before_its_first_event_is_an_http_error_and_no_stream() {
    const NO_FILE: Rejection = Rejection::ByApplication {
        status: 422,
        code: "NO_FILE",
        message: "There is no such file to import.",
    };
    async fn import(request: RunRequest<User>) -> Result<RunStream, Rejection> {
        // What can fail before anything is sent is done before `respond`.
        let file = request.input().question().and_then(|question| {
            let name = json!(question.content);
            (name == "orders.csv").then_some(name)
        });
        let file = file.ok_or(NO_FILE)?;
        request
            .respond(move |_, mut run| async move {
                run.text("done", format!("Imported {file}.")).await.unwrap();
                run.complete().await.unwrap();
            })
            .await
    }
    let router = Router::new()
        .route("/import", post(import))
        .with_state(RunEndpoint::new(NoThreadStore));
    let send = |file: &'static str| {
        let router = router.clone();
        let mut job = request("ada", ask("import", file).to_string());
        *job.uri_mut() = "/import".parse().unwrap();
        async move { router.oneshot(job).await.unwrap() }
    };
    refused(send("nothing.csv").await, 422, "NO_FILE").await;
    let events = events(send("orders.csv").await).await;
    assert_eq!(events.last().unwrap()["type"], "RUN_FINISHED");
}
