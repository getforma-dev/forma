//! The example server, scenario by scenario, through its router.

mod support;

#[allow(dead_code)] // its `main` runs in the example
#[path = "../examples/run_server.rs"]
mod server;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::response::Response;
use axum::Router;
use serde_json::{json, Value};
use support::reader::Reader;
use tower::ServiceExt;

async fn post(app: &Router, path: &str, body: String) -> Response {
    let request = Request::post(path).body(Body::from(body)).unwrap();
    app.clone().oneshot(request).await.unwrap()
}

fn input() -> String {
    input_of("t")
}

fn input_of(thread: &str) -> String {
    json!({
        "threadId": thread,
        "runId": "r",
        "messages": [],
        "tools": [{"name": "confirm", "description": "Asks the person"}],
    })
    .to_string()
}

async fn events(response: Response) -> Vec<Value> {
    assert_eq!(response.status(), StatusCode::OK);
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let mut reader = Reader::new(&["confirm"], json!({}));
    let events: Vec<Value> = std::str::from_utf8(&body)
        .unwrap()
        .split_terminator("\n\n")
        .filter_map(|block| block.strip_prefix("data: "))
        .map(|data| serde_json::from_str(data).unwrap())
        .collect();
    for event in &events {
        reader
            .read(event)
            .unwrap_or_else(|why| panic!("{event}: {why}"));
    }
    assert!(reader.is_over());
    events
}

#[tokio::test(start_paused = true)]
async fn every_scenario_is_one_whole_legal_stream() {
    let app = server::app();
    let mut seen = Vec::new();
    for scenario in server::SCENARIOS {
        // A thread each: one that waits for an answer takes no other request.
        let response = post(&app, &format!("/run/{scenario}"), input_of(scenario)).await;
        let events = events(response).await;
        let last = events.last().unwrap();
        let end = last["outcome"]["type"].as_str().or(last["code"].as_str());
        seen.push((scenario, events.len(), end.unwrap().to_owned()));
        if scenario == "page-tool" {
            assert_eq!(last["outcome"]["pendingToolCallIds"], json!(["call-1"]));
        }
    }
    let expected = [
        ("text", 11, "success"),
        ("tool", 10, "success"),
        ("page-tool", 5, "success"),
        ("state", 4, "success"),
        ("activity", 6, "success"),
        ("interrupt", 5, "interrupt"),
        ("expired", 5, "interrupt"),
        ("error", 4, "REPORT_FAILED"),
        ("cancel", 7, "cancelled"),
    ];
    assert_eq!(
        seen,
        expected.map(|(name, count, end)| (name, count, end.to_owned()))
    );
}

#[tokio::test(start_paused = true)]
async fn the_stop_button_ends_the_run_it_names() {
    let app = server::app();
    let response = post(&app, "/run/cancel", input()).await;
    let begun = tokio::time::Instant::now();
    assert_eq!(
        post(&app, "/stop/other", String::new()).await.status(),
        StatusCode::NOT_FOUND
    );
    // Let the run write up to where it waits.
    tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    assert_eq!(
        post(&app, "/stop/r", String::new()).await.status(),
        StatusCode::NO_CONTENT
    );
    let events = events(response).await;
    assert!(
        begun.elapsed().as_millis() < 900,
        "it waited for its own limit"
    );
    assert_eq!(events.last().unwrap()["outcome"]["type"], "cancelled");
    assert_eq!(
        post(&app, "/stop/r", String::new()).await.status(),
        StatusCode::NOT_FOUND
    );
}

/// This handler runs outside the runtime's worker threads, so one of them can
/// end a short run while the handler still works. It is rare, so it takes many.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_run_that_ended_is_not_left_in_the_list() {
    let app = server::app();
    let input = |round| json!({"threadId": "t", "runId": format!("{round}"), "messages": []});
    for round in 0..20_000 {
        let response = post(&app, "/run/state", input(round).to_string()).await;
        to_bytes(response.into_body(), usize::MAX).await.unwrap();
    }
    // The response closes with the run, and its work a moment later.
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    for round in 0..20_000 {
        let stopped = post(&app, &format!("/stop/{round}"), String::new()).await;
        assert_eq!(stopped.status(), StatusCode::NOT_FOUND, "run {round}");
    }
}

#[tokio::test]
async fn a_request_that_is_not_a_run_gets_an_http_error() {
    let app = server::app();
    assert_eq!(
        post(&app, "/run/text", "{}".into()).await.status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        post(&app, "/run/none", input()).await.status(),
        StatusCode::NOT_FOUND
    );
}

fn answers(run_id: &str, resume: Value) -> String {
    json!({"threadId": "t", "runId": run_id, "messages": [], "resume": resume}).to_string()
}

#[tokio::test]
async fn a_thread_that_was_asked_takes_nothing_but_the_whole_answer() {
    let app = server::app();
    let asked = events(post(&app, "/run/interrupt", input()).await).await;
    let interrupts = &asked.last().unwrap()["outcome"]["interrupts"];
    let [spring, autumn] = ["r/spring", "r/autumn"];
    assert_eq!(interrupts[0]["id"], spring);
    assert_eq!(interrupts[1]["id"], autumn);

    let yes =
        |id: &str| json!({"interruptId": id, "status": "resolved", "payload": {"approved": true}});
    let no = |id: &str| json!({"interruptId": id, "status": "cancelled"});
    let refusals = [
        (json!([]), "INTERRUPT_UNCOVERED"),
        (json!([yes(spring)]), "INTERRUPT_UNCOVERED"),
        (
            json!([yes(spring), no(autumn), yes("r/winter")]),
            "INTERRUPT_NOT_PENDING",
        ),
        (
            json!([yes(spring), no(autumn), yes(autumn)]),
            "INTERRUPT_REPEATED",
        ),
    ];
    // Any route: the thread waits, not the scenario.
    for path in ["/run/interrupt", "/run/text"] {
        for (resume, code) in &refusals {
            let response = post(&app, path, answers("r2", resume.clone())).await;
            assert_eq!(response.status(), StatusCode::CONFLICT);
            let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(body["code"], *code, "{path} {resume}");
        }
    }

    let whole = json!([no(autumn), yes(spring)]);
    let resumed = post(&app, "/run/interrupt", answers("r2", whole.clone())).await;
    let text: String = events(resumed)
        .await
        .iter()
        .filter_map(|event| event["delta"].as_str())
        .collect();
    assert_eq!(text, "Deleted \"spring\". Kept \"autumn\". ");
    // Sent again, it approves nothing, and the thread goes on.
    let again = events(post(&app, "/run/tool", answers("r3", whole)).await).await;
    assert!(!json!(again).to_string().contains("Deleted"));
    assert_eq!(again.last().unwrap()["outcome"]["type"], "success");
}

/// A request to the guarded route, the way a page sends it.
async fn ask(app: &Router, session: &str, run_id: &str, message: Value) -> Response {
    let tools = json!([{"name": "confirm", "description": "Asks the person"}]);
    let input = json!({"threadId": "t", "runId": run_id, "messages": [message], "tools": tools});
    post_agent(app, session, input).await
}

async fn post_agent(app: &Router, session: &str, input: Value) -> Response {
    let request = Request::post("/agent")
        .header("host", "app.example")
        .header("origin", "https://app.example")
        .header("content-type", "application/json")
        .header("cookie", format!("theme=dark; session={session}"))
        .body(Body::from(input.to_string()))
        .unwrap();
    app.clone().oneshot(request).await.unwrap()
}

#[tokio::test]
async fn the_guarded_route_keeps_a_conversation_for_the_one_who_is_signed_in() {
    let app = server::app();
    let words = |id: &str, text: &str| json!({"id": id, "role": "user", "content": text});
    let first = events(ask(&app, "demo-ada", "r1", words("m1", "Please send it")).await).await;
    let call = &first.last().unwrap()["outcome"]["pendingToolCallIds"][0];
    let answer =
        json!({"id": "m2", "role": "tool", "toolCallId": call, "content": "{\"yes\":true}"});

    let stranger = ask(&app, "demo-ben", "r2", answer.clone()).await;
    assert_eq!(stranger.status(), StatusCode::CONFLICT);
    let nobody = ask(&app, "guessed", "r2", answer.clone()).await;
    assert_eq!(nobody.status(), StatusCode::UNAUTHORIZED);
    let second = events(ask(&app, "demo-ada", "r2", answer).await).await;
    assert_eq!(second[2]["delta"], "It is sent.");
    let third = events(ask(&app, "demo-ada", "r3", words("m3", "Thanks")).await).await;
    assert_eq!(third[2]["delta"], "This conversation has 5 messages.");
}

#[tokio::test]
async fn the_guarded_route_deletes_only_under_an_approval_and_once() {
    let app = server::app();
    let words = |id: &str, report: &str| json!({"id": id, "role": "user", "content": format!("delete the {report} report")});
    let answer = |run_id: &str, question: &str, status: &str| {
        let entry =
            json!({"interruptId": question, "status": status, "payload": {"approved": true}});
        json!({"threadId": "t", "runId": run_id, "messages": [], "resume": [entry]})
    };
    for (n, status, first, again) in [
        (
            1,
            "resolved",
            "The spring report is deleted.",
            "The spring report was deleted before.",
        ),
        (
            2,
            "cancelled",
            "The spring report stays.",
            "The spring report stays.",
        ),
    ] {
        let run = |step: usize| format!("r{n}-{step}");
        let asked = ask(&app, "demo-ada", &run(1), words(&format!("m{n}"), "spring")).await;
        let asked = events(asked).await;
        let interrupt = &asked.last().unwrap()["outcome"]["interrupts"][0];
        assert_eq!(interrupt["message"], "Delete the spring report?");
        let id = interrupt["id"].as_str().unwrap();
        for (step, said) in [(2, first), (3, again)] {
            let input = answer(&run(step), id, status);
            let settled = events(post_agent(&app, "demo-ada", input).await).await;
            assert_eq!(settled[2]["delta"], said);
        }
    }
}

#[tokio::test]
async fn the_guarded_route_calls_no_tool_the_page_does_not_have() {
    let app = server::app();
    let input = json!({
        "threadId": "t",
        "runId": "r1",
        "messages": [{"id": "m1", "role": "user", "content": "Please send it"}],
    });
    let request = Request::post("/agent")
        .header("host", "app.example")
        .header("origin", "https://app.example")
        .header("content-type", "application/json")
        .header("cookie", "session=demo-ada")
        .body(Body::from(input.to_string()))
        .unwrap();
    let events = events(app.clone().oneshot(request).await.unwrap()).await;
    assert_eq!(
        events[2]["delta"],
        "This page cannot confirm it, so it is not sent."
    );
    assert_eq!(
        events.last().unwrap()["outcome"],
        json!({"type": "success"})
    );
}
