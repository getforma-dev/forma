//! What no browser can bring about here: a thread that another release of the application wrote.

use axum::body::{to_bytes, Body};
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

/// `ann` says `words` on a page that has this state. A page without one sends `{}`.
async fn say(app: &App, thread_id: &str, state: Value, words: &str) -> (StatusCode, String) {
    let catalog = app.catalogs[0].id();
    let body = json!({
        "threadId": thread_id, "runId": format!("run-{words}"), "tools": [], "context": [], "state": state,
        "messages": [{ "id": format!("message-{words}"), "role": "user", "content": words }],
        "forwardedProps": { "a2ui": { "version": 1, "a2uiRendererCapabilities": { "1.0": { "supportedCatalogIds": [catalog] } } } },
    });
    let request = Request::post("/agent")
        .header(COOKIE, "visitor=ann")
        .header(ORIGIN, HERE)
        .header("host", "127.0.0.1:1")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()));
    send(app, request.expect("a request")).await
}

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
    assert!(
        html.contains(r#"<div data-forma-place="list"></div>"#),
        "{html}"
    );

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
