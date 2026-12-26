//! What a browser cannot bring about here, or not say of the server: a thread that another release of the application
//! wrote, what a thread has after a page was loaded in the middle of a run, and how much a list may hold.

use std::future::poll_fn;
use std::pin::Pin;

use axum::body::{to_bytes, Body, HttpBody};
use axum::http::header::{CONTENT_TYPE, COOKIE, ORIGIN};
use axum::http::Request;
use tower::ServiceExt;

use super::*;

const HERE: &str = "http://127.0.0.1:1";

/// A server whose visitor `ann` has a thread with this state, and the id of that thread.
async fn server_with(state: &Value) -> (App, String) {
    let app = start(HERE).expect("the build is right");
    let id = app.ids.of(&Visitor("ann".to_owned()));
    let thread: Thread = serde_json::from_value(json!({ "state": state })).expect("a thread");
    let saved = app.threads.save("ann", &id, None, &thread).await;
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

/// `ann` says `words` on a page that has this state. A page without a state sends `{}`. One that has had a run and
/// shows the surface of it `asks_for_changes`.
fn says(
    app: &App,
    thread_id: &str,
    state: Value,
    words: &str,
    asks_for_changes: bool,
) -> Request<Body> {
    let catalog = app.catalogs[0].id();
    let mut body = json!({
        "threadId": thread_id, "runId": format!("run-{words}"), "tools": [], "context": [], "state": state,
        "messages": [{ "id": format!("message-{words}"), "role": "user", "content": words }],
        "forwardedProps": {
            "forma": {
                "a2ui": { "version": 1, "a2uiRendererCapabilities": { "1.0": { "supportedCatalogIds": [catalog] } } },
            },
        },
    });
    if asks_for_changes {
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

async fn say(app: &App, thread_id: &str, state: Value, words: &str) -> (StatusCode, String) {
    send(app, says(app, thread_id, state, words, false)).await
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

const BEHIND: &str = " data-behind";
const NO_SURFACE: &str = r#"<div data-forma-place="list"></div>"#;

async fn stored(app: &App, id: &str) -> Value {
    let stored = app.threads.load("ann", id).await.expect("the store works");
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
    assert!(html.contains(NO_SURFACE), "{html}");

    // Neither a page without a state nor one that was opened before the other release gets to the list.
    for state in [json!({}), json!({ "items": ["Eggs"] })] {
        let (status, answer) = say(&app, &id, state, "Bread").await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{answer}");
        assert!(answer.contains("LIST_UNREADABLE"), "{answer}");
        assert!(!answer.contains("Party"), "{answer}");
    }
    assert_eq!(stored(&app, &id).await, later);
}

#[tokio::test]
async fn a_page_without_a_state_goes_on_from_the_list_of_the_thread() {
    let (app, id) = server_with(&json!({ "items": ["Milk"] })).await;
    let (status, html) = list(&app).await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Milk"), "{html}");

    let (status, answer) = say(&app, &id, json!({}), "Bread").await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(
        stored(&app, &id).await,
        json!({ "items": ["Milk", "Bread"] })
    );
}

#[tokio::test]
async fn a_page_that_is_loaded_in_the_middle_of_a_run_costs_the_run_nothing() {
    let (mut app, id) = server_with(&json!({ "items": [] })).await;
    let steps = Arc::new(Semaphore::new(2));
    app.steps = Some(Arc::clone(&steps));
    // The first page records what the surface offers, and the first run paints.
    let (_, html) = list(&app).await;
    assert!(!html.contains(BEHIND) && !html.contains(NO_SURFACE));
    let (_, answer) = say(&app, &id, json!({ "items": [] }), "Milk").await;
    assert!(answer.contains("ACTIVITY_SNAPSHOT"), "{answer}");

    // Two runs that send changes: before the first of them the thread has had none, and then it has.
    let mut items = vec!["Milk"];
    for words in ["Eggs", "Bread"] {
        let request = says(&app, &id, json!({ "items": items }), words, true);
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
            assert!(html.contains(BEHIND), "{html}");
            assert!(html.contains("Milk") && !html.contains(words), "{html}");
        }
        steps.add_permits(1);
        run.until("RUN_FINISHED").await;
        items.push(words);
        assert_eq!(stored(&app, &id).await, json!({ "items": items }));
        // The end of the run is the last that was saved, also after one more load.
        let saved = app.threads.load("ann", &id).await.expect("it works");
        let (_, html) = list(&app).await;
        assert!(html.contains(words) && !html.contains(BEHIND), "{html}");
        let after = app.threads.load("ann", &id).await.expect("it works");
        assert_eq!(
            after.map(|stored| stored.revision),
            saved.map(|stored| stored.revision)
        );
    }
}

#[tokio::test]
async fn a_page_that_would_offer_something_new_while_a_run_is_open_leaves_without_its_surface() {
    // The thread is of a release that offered nothing.
    let (mut app, id) = server_with(&json!({ "items": ["Milk"] })).await;
    let steps = Arc::new(Semaphore::new(0));
    app.steps = Some(Arc::clone(&steps));
    let request = says(&app, &id, json!({ "items": ["Milk"] }), "Eggs", false);
    let mut run = Open::begin(&app, request).await;
    run.until("RUN_STARTED").await;

    let (status, html) = list(&app).await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains(NO_SURFACE) && html.contains(BEHIND), "{html}");

    steps.add_permits(2);
    run.until("RUN_FINISHED").await;
    let both = json!({ "items": ["Milk", "Eggs"] });
    assert_eq!(stored(&app, &id).await, both);
    let (_, html) = list(&app).await;
    assert!(html.contains("Eggs") && !html.contains(BEHIND), "{html}");
}

#[tokio::test]
async fn a_visitor_does_not_decide_how_much_the_server_draws() {
    let (app, id) = server_with(&json!({ "items": ["Milk"] })).await;
    let long = "x".repeat(MAX_NAME + 1);
    for items in [vec!["x"; MAX_ITEMS + 1], vec![long.as_str()]] {
        let (status, answer) = say(&app, &id, json!({ "items": items }), "Eggs").await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert!(answer.contains("STATE_REFUSED"), "{answer}");
    }
    let kept = json!({ "items": ["Milk"] });
    assert_eq!(stored(&app, &id).await, kept);

    // The agent holds to the bounds too, or the page could not send what it was given.
    let (status, answer) = say(&app, &id, kept, &long).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let last = stored(&app, &id).await["items"][1].clone();
    assert_eq!(last, json!("x".repeat(MAX_NAME)));
    let full = json!({ "items": vec!["x"; MAX_ITEMS] });
    let (status, answer) = say(&app, &id, full.clone(), "Tea").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(answer.contains("LIST_FULL"), "{answer}");
    // It can still be cleared.
    let (status, answer) = say(&app, &id, full, CLEAR).await;
    assert_eq!(status, StatusCode::OK);
    assert!(answer.contains("Clear the list?"), "{answer}");
}
