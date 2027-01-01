//! A run as an HTTP response.

mod support;

use axum::body::to_bytes;
use axum::response::IntoResponse;
use forma_ag_ui::{Run, RunIds, RunStream};
use support::reader::Reader;

fn read(body: &[u8]) -> Vec<serde_json::Value> {
    let text = std::str::from_utf8(body).unwrap();
    text.split_terminator("\n\n")
        .filter_map(|block| block.strip_prefix("data: "))
        .map(|data| serde_json::from_str(data).unwrap())
        .collect()
}

#[tokio::test]
async fn a_run_response_is_an_event_stream_with_no_store_and_nosniff() {
    let stream = RunStream::spawn(|sink| async move {
        let mut run = Run::start(sink, RunIds::new("t", "r"), &[], None)
            .await
            .unwrap();
        run.text("m", "<script>alert(1)</script>").await.unwrap();
        run.complete().await.unwrap();
    });
    let response = stream.into_response();
    assert_eq!(response.status(), 200);
    let headers: Vec<_> = response
        .headers()
        .iter()
        .map(|(name, value)| (name.as_str(), value.to_str().unwrap()))
        .collect();
    assert_eq!(
        headers,
        [
            ("content-type", "text/event-stream"),
            ("cache-control", "no-store"),
            ("x-content-type-options", "nosniff"),
        ]
    );
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let events = read(&body);
    assert_eq!(events.len(), 5);
    let mut reader = Reader::new(&[], serde_json::json!({}));
    for event in &events {
        reader.read(event).unwrap();
    }
    assert!(reader.is_over());
}

#[tokio::test]
async fn work_that_never_starts_a_run_still_gives_a_legal_stream() {
    let response = RunStream::spawn(|_sink| async {}).into_response();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let events = read(&body);
    assert_eq!(events.len(), 1);
    assert_eq!(
        (&events[0]["type"], &events[0]["code"]),
        (&"RUN_ERROR".into(), &"RUN_ABANDONED".into())
    );
}

#[test]
fn outside_a_runtime_the_stream_is_an_error_and_not_a_panic() {
    let stream = RunStream::spawn(|_sink| async { unreachable!("there is no runtime") });
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let body = stream.into_response().into_body();
    let body = runtime.block_on(to_bytes(body, usize::MAX)).unwrap();
    assert_eq!(read(&body)[0]["type"], "RUN_ERROR");
}

#[test]
fn a_runtime_without_timers_gives_an_error_and_not_a_dead_connection() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let body = runtime.block_on(async {
        let work = |sink| async move {
            let _run = Run::start(sink, RunIds::new("t", "r"), &[], None).await;
        };
        let body = RunStream::spawn(work).into_response().into_body();
        to_bytes(body, usize::MAX).await.unwrap()
    });
    assert_eq!(read(&body).last().unwrap()["type"], "RUN_ERROR");
}
