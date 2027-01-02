//! What a browser cannot bring about here, or not say of the server: a thread that another release of the application
//! wrote, what a thread has after a page was loaded in the middle of a run, a state that a page sends, and how much a
//! list holds.

use std::future::poll_fn;
use std::pin::Pin;

use axum::body::{to_bytes, Body, HttpBody};
use axum::http::header::{CONTENT_TYPE, COOKIE, ORIGIN, SET_COOKIE};
use axum::http::Request;
use forma_a2ui::conversation::{ThreadId, REFUSED};
use forma_ag_ui::{Owner, Thread, ThreadStore};
use serde_json::{json, Value};
use tower::ServiceExt;

use super::agent::{CLEAR, MAX_ITEMS, MAX_NAME};
use super::*;

const HERE: &str = "http://127.0.0.1:1";

fn ann() -> Visitor {
    Visitor::with("ann")
}

/// A server whose visitor `ann` has a thread with this state, and the id of that thread.
async fn server_with(state: &Value) -> (App, String) {
    let app = start(HERE, MemoryThreadStore::new()).expect("the build is right");
    let id = ThreadId::of(&ann(), "shopping").to_string();
    let thread: Thread = serde_json::from_value(json!({ "state": state })).expect("a thread");
    let store = app.talk.endpoint().store();
    let saved = store.save(&ann().owner_key(), &id, None, &thread).await;
    saved.expect("the store has room");
    (app, id)
}

async fn send(app: &App, request: Request<Body>) -> (StatusCode, String) {
    let response = routes(app.clone()).oneshot(request).await;
    let (parts, body) = response.expect("infallible").into_parts();
    let bytes = to_bytes(body, 4 * 1024 * 1024).await.expect("a body");
    (
        parts.status,
        String::from_utf8(bytes.to_vec()).expect("UTF-8"),
    )
}

async fn list(app: &App) -> (StatusCode, String) {
    let request = Request::get("/list").header(COOKIE, "visitor=ann");
    send(app, request.body(Body::empty()).expect("a request")).await
}

/// `ann` says `words`. `state` is what the page sends as its state, which a page of this application never does.
/// A page that has all of the run `after`, and shows the surface of it, asks for changes.
fn says(
    app: &App,
    thread_id: &str,
    state: Option<Value>,
    words: &str,
    after: Option<&str>,
) -> Request<Body> {
    let catalog = app.talk.catalogs()[0].id();
    let mut body = json!({
        "threadId": thread_id, "runId": format!("run-{words}"), "tools": [], "context": [],
        "messages": [{ "id": format!("message-{words}"), "role": "user", "content": words }],
        "forwardedProps": {
            "forma": {
                "a2ui": { "version": 1, "a2uiRendererCapabilities": { "1.0": { "supportedCatalogIds": [catalog] } } },
            },
        },
    });
    if let Some(state) = state {
        body["state"] = state;
    }
    if let Some(after) = after {
        body["forwardedProps"]["forma"]["follows"] =
            json!({ "version": 1, "runId": format!("run-{after}") });
        body["forwardedProps"]["forma"]["surface"] =
            json!({ "version": 1, "surfaceId": "shopping" });
    }
    let request = Request::post("/agent")
        .header(COOKIE, "visitor=ann")
        .header(ORIGIN, HERE)
        .header("host", "127.0.0.1:1")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()));
    request.expect("a request")
}

async fn say(app: &App, thread_id: &str, words: &str) -> (StatusCode, String) {
    send(app, says(app, thread_id, None, words, None)).await
}

/// A run whose page is still reading it.
struct Open(Body, String);

impl Open {
    async fn begin(app: &App, request: Request<Body>) -> Self {
        let response = routes(app.clone()).oneshot(request).await;
        let response = response.expect("infallible");
        assert_eq!(response.status(), StatusCode::OK);
        Self(response.into_body(), String::new())
    }

    /// Reads until this was said, and gives all that was.
    async fn until(&mut self, said: &str) -> &str {
        while !self.1.contains(said) {
            let frame = poll_fn(|cx| Pin::new(&mut self.0).poll_frame(cx)).await;
            let frame = frame.unwrap_or_else(|| panic!("no {said} in {}", self.1));
            if let Ok(data) = frame.expect("the body goes on").into_data() {
                self.1.push_str(std::str::from_utf8(&data).expect("UTF-8"));
            }
        }
        &self.1
    }
}

/// The place says that the thread has more than the document shows, and the page asks for it.
const MORE: &str = " data-more></template>";
/// A place that the server left without its surface.
const NO_SURFACE: &str = r#"<div data-forma-place="list"><template data-forma-thread="#;

async fn stored(app: &App, id: &str) -> Value {
    let store = app.talk.endpoint().store();
    let stored = store
        .load(&ann().owner_key(), id)
        .await
        .expect("the store works");
    let thread = stored.expect("the thread is there").thread;
    thread.state().expect("it has a state").clone()
}

#[tokio::test]
async fn a_stored_list_that_this_version_cannot_read_is_not_shown_as_empty_and_not_saved_over() {
    let later = json!({ "lists": [{ "name": "Party", "items": ["Milk"] }] });
    let (app, id) = server_with(&later).await;

    // The page is sent without a surface, and so without an empty list that a press would add to.
    let (status, html) = list(&app).await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains(NO_SURFACE) && html.contains(MORE), "{html}");

    // Neither a page without a state nor one that sends a list of its own gets to the list.
    for state in [None, Some(json!({})), Some(json!({ "items": ["Eggs"] }))] {
        let (status, answer) = send(&app, says(&app, &id, state, "Bread", None)).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{answer}");
        assert!(answer.contains("STATE_UNREADABLE"), "{answer}");
        assert!(!answer.contains("Party"), "{answer}");
    }
    assert_eq!(stored(&app, &id).await, later);
}

#[tokio::test]
async fn a_request_goes_on_from_the_list_of_the_thread_whatever_state_its_page_sends() {
    let (app, id) = server_with(&json!({ "items": ["Milk"] })).await;
    let (status, html) = list(&app).await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Milk") && !html.contains(MORE), "{html}");
    // The list is in the document as text, and not once more as a state for the page to send back.
    assert!(!html.contains(r#""shows""#), "{html}");

    // No state, as a page of this application, and then the states of pages that it does not have: an older tab,
    // somebody else's list, more than any list holds, and no list at all. None is refused, and none is read.
    let long = "x".repeat(MAX_NAME + 1);
    let states = [
        None,
        Some(json!({})),
        Some(json!({ "items": [] })),
        Some(json!({ "items": ["A secret of somebody else"] })),
        Some(json!({ "items": vec!["x"; MAX_ITEMS + 1] })),
        Some(json!({ "items": [long] })),
        Some(json!("no list")),
    ];
    let mut items = vec!["Milk".to_owned()];
    for (n, state) in states.into_iter().enumerate() {
        let words = format!("thing {n}");
        let (status, answer) = send(&app, says(&app, &id, state, &words, None)).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
        items.push(words);
        assert_eq!(stored(&app, &id).await, json!({ "items": items }));
    }
}

#[tokio::test]
async fn a_page_that_is_loaded_in_the_middle_of_a_run_costs_the_run_nothing() {
    let (app, id) = server_with(&json!({ "items": [] })).await;
    let steps = Arc::new(Semaphore::new(2));
    assert!(app.talk.app().steps.set(Arc::clone(&steps)).is_ok());
    // The first page records what the surface offers, and the first run paints.
    let (_, html) = list(&app).await;
    assert!(!html.contains(MORE) && !html.contains(NO_SURFACE));
    let (_, answer) = say(&app, &id, "Milk").await;
    assert!(answer.contains("ACTIVITY_SNAPSHOT"), "{answer}");

    // Two runs that send changes, to a page that has the run before each.
    let mut items = vec!["Milk"];
    for words in ["Eggs", "Bread"] {
        let request = says(&app, &id, None, words, items.last().copied());
        let mut run = Open::begin(&app, request).await;
        run.until("RUN_STARTED").await;
        for sent in ["", "ACTIVITY_DELTA"] {
            if !sent.is_empty() {
                steps.add_permits(1);
                run.until(sent).await;
            }
            // Another tab. It shows what the thread has, and says that this is not all.
            let (status, html) = list(&app).await;
            assert_eq!(status, StatusCode::OK);
            assert!(html.contains(MORE), "{html}");
            assert!(html.contains("Milk"), "{html}");
            // The list was saved before the page of the run was sent it, so whatever one page shows, the other has.
            assert_eq!(html.contains(words), !sent.is_empty(), "{html}");
        }
        steps.add_permits(1);
        run.until("RUN_FINISHED").await;
        items.push(words);
        assert_eq!(stored(&app, &id).await, json!({ "items": items }));
        // The end of the run is the last that was saved, also after one more load. Words were said on this thread,
        // so its page asks for them.
        let store = app.talk.endpoint().store();
        let saved = store.load(&ann().owner_key(), &id).await.expect("it works");
        let (_, html) = list(&app).await;
        assert!(html.contains(words) && html.contains(MORE), "{html}");
        let after = store.load(&ann().owner_key(), &id).await.expect("it works");
        assert_eq!(
            after.map(|stored| stored.revision),
            saved.map(|stored| stored.revision)
        );
    }
}

/// Stands for an application that takes the value of the cookie itself as the key.
struct ByTheCookie(String);

impl Owner for ByTheCookie {
    fn owner_key(&self) -> String {
        self.0.clone()
    }
}

#[tokio::test]
async fn a_new_visitor_has_a_cookie_of_128_random_bits_and_nothing_in_the_page_is_made_of_it_alone()
{
    let (app, _) = server_with(&json!({ "items": [] })).await;
    let mut values = Vec::new();
    for _ in 0..2 {
        let request = Request::get("/list").body(Body::empty());
        let response = routes(app.clone()).oneshot(request.expect("a request"));
        let response = response.await.expect("infallible");
        let cookie = response.headers().get(SET_COOKIE).expect("a cookie");
        let cookie = cookie.to_str().expect("text").to_owned();
        let bytes = to_bytes(response.into_body(), 4 * 1024 * 1024).await;
        let html = String::from_utf8(bytes.expect("a body").to_vec()).expect("UTF-8");

        let value = cookie.strip_prefix("visitor=").expect("the cookie");
        let (value, rest) = value.split_once("; ").expect("its attributes");
        assert_eq!(rest, "Path=/; HttpOnly; SameSite=Strict");
        assert_eq!(value.len(), 32);
        assert!(value.bytes().all(|byte| byte.is_ascii_hexdigit()));
        // The page names the thread of this visitor, by an id that nobody can hold against a cookie as it is.
        let own = ThreadId::of(&Visitor::with(value), "shopping");
        let by_the_cookie = ThreadId::of(&ByTheCookie(value.to_owned()), "shopping");
        assert!(html.contains(own.as_str()), "{html}");
        assert!(!html.contains(by_the_cookie.as_str()) && !html.contains(value));
        values.push(value.to_owned());
    }
    assert_ne!(values[0], values[1]);
}

#[tokio::test]
async fn a_page_that_would_offer_something_new_while_a_run_is_open_leaves_without_its_surface() {
    // The thread is of a release that offered nothing.
    let (app, id) = server_with(&json!({ "items": ["Milk"] })).await;
    let steps = Arc::new(Semaphore::new(0));
    assert!(app.talk.app().steps.set(Arc::clone(&steps)).is_ok());
    let mut run = Open::begin(&app, says(&app, &id, None, "Eggs", None)).await;
    run.until("RUN_STARTED").await;

    let (status, html) = list(&app).await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains(NO_SURFACE) && html.contains(MORE), "{html}");

    steps.add_permits(2);
    run.until("RUN_FINISHED").await;
    let both = json!({ "items": ["Milk", "Eggs"] });
    assert_eq!(stored(&app, &id).await, both);
    let (_, html) = list(&app).await;
    assert!(
        html.contains("Eggs") && !html.contains(NO_SURFACE),
        "{html}"
    );
}

#[tokio::test]
async fn the_agent_keeps_to_its_own_bounds_and_a_full_list_says_so_and_can_still_be_cleared() {
    let (app, id) = server_with(&json!({ "items": ["Milk"] })).await;
    // A name is cut to its length.
    let long = "x".repeat(MAX_NAME + 1);
    let (status, answer) = say(&app, &id, &long).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let last = stored(&app, &id).await["items"][1].clone();
    assert_eq!(last, json!("x".repeat(MAX_NAME)));

    // A list that is full takes nothing more. The run ends in order, and tells the page why with a code.
    let full = json!({ "items": vec!["x"; MAX_ITEMS] });
    let (app, id) = server_with(&full).await;
    let (status, answer) = say(&app, &id, "Tea").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        answer.contains(REFUSED) && answer.contains(r#""code":"LIST_FULL""#),
        "{answer}"
    );
    assert!(
        answer.contains("RUN_FINISHED") && !answer.contains(r#""name":"Tea""#),
        "{answer}"
    );
    assert_eq!(stored(&app, &id).await, full);
    // It can still be cleared.
    let (status, answer) = say(&app, &id, CLEAR).await;
    assert_eq!(status, StatusCode::OK);
    assert!(answer.contains("Clear the list?"), "{answer}");
}
