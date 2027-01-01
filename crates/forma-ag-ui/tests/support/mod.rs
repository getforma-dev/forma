//! What the producer's tests share: events written as JSON, a sink the test can
//! still read after the run is gone, and a reader that replays a stream.

#![allow(dead_code)] // each test file uses its part

#[cfg(feature = "axum")]
pub(crate) mod http;
pub(crate) mod reader;

use std::convert::Infallible;
use std::future::{poll_fn, Future};
use std::sync::{Arc, Mutex};
use std::task::Poll;

use forma_ag_ui::types::Event;
use forma_ag_ui::{Run, RunError, RunIds, SequenceError, Sink};
use serde_json::{json, Value};

/// An event from its JSON.
pub(crate) fn event(value: Value) -> Event {
    serde_json::from_value(value.clone()).unwrap_or_else(|error| panic!("{value}: {error}"))
}

/// An event as the page receives it: framed, then parsed again.
pub(crate) fn wire(event: &Event) -> Value {
    let frame = forma_ag_ui::sse::frame(event).expect("a frame");
    let text = std::str::from_utf8(&frame).expect("UTF-8");
    let data = text
        .strip_prefix("data: ")
        .and_then(|text| text.strip_suffix("\n\n"))
        .expect("one data line");
    assert!(!data.contains(['\n', '\r']), "{data}");
    serde_json::from_str(data).expect("JSON")
}

/// A sink that outlives its run. It can hold an event back once, the way a full
/// channel does.
#[derive(Debug, Clone, Default)]
pub(crate) struct Page(Arc<Mutex<Inner>>);

#[derive(Debug, Default)]
struct Inner {
    events: Vec<Event>,
    hold: bool,
    stopped: bool,
}

impl Page {
    pub(crate) fn events(&self) -> Vec<Value> {
        self.0.lock().unwrap().events.iter().map(wire).collect()
    }

    /// How many events the page has.
    pub(crate) fn len(&self) -> usize {
        self.0.lock().unwrap().events.len()
    }

    /// The bytes of all its events, as they are framed.
    pub(crate) fn bytes(&self) -> usize {
        let events = &self.0.lock().unwrap().events;
        let frames = events.iter().map(forma_ag_ui::sse::frame);
        frames.map(|frame| frame.expect("a frame").len()).sum()
    }

    pub(crate) fn last(&self) -> Value {
        wire(self.0.lock().unwrap().events.last().expect("an event"))
    }

    pub(crate) fn types(&self) -> Vec<String> {
        let name = |event: &Value| event["type"].as_str().expect("a type").to_owned();
        self.events().iter().map(name).collect()
    }

    /// Makes the next send wait for ever.
    pub(crate) fn hold(&self, hold: bool) {
        self.0.lock().unwrap().hold = hold;
    }

    pub(crate) fn stop(&self) {
        self.0.lock().unwrap().stopped = true;
    }
}

impl Sink for Page {
    type Error = Infallible;

    async fn send(&mut self, event: &Event) -> Result<(), Infallible> {
        poll_fn(|_| {
            if self.0.lock().unwrap().hold {
                Poll::Pending
            } else {
                Poll::Ready(())
            }
        })
        .await;
        self.0.lock().unwrap().events.push(event.clone());
        Ok(())
    }

    fn end(&mut self, last: Vec<Event>) {
        self.0.lock().unwrap().events.extend(last);
    }

    fn is_cancelled(&self) -> bool {
        self.0.lock().unwrap().stopped
    }
}

/// Polls a future once and drops it, as a `select!` that lost does.
pub(crate) async fn abandon<F: Future>(future: F) -> Option<F::Output> {
    let mut future = Box::pin(future);
    poll_fn(|cx| match future.as_mut().poll(cx) {
        Poll::Ready(output) => Poll::Ready(Some(output)),
        Poll::Pending => Poll::Ready(None),
    })
    .await
}

/// A run on a fresh page, with one page tool and the empty state.
pub(crate) async fn run() -> (Run<Page>, Page) {
    let page = Page::default();
    let tools = ["confirm".to_owned()];
    let run = Run::start(
        page.clone(),
        RunIds::new("t", "r"),
        &tools,
        Some(json!({"n": 1})),
    )
    .await
    .expect("a run");
    (run, page)
}

pub(crate) async fn send(run: &mut Run<Page>, events: impl IntoIterator<Item = Value>) {
    for value in events {
        let sent = run.emit(event(value.clone())).await;
        sent.unwrap_or_else(|error| panic!("{value}: {error}"));
    }
}

/// Sends an event that has to be refused, and checks that the page saw nothing
/// of it and that the run still completes.
pub(crate) async fn refused(prefix: impl IntoIterator<Item = Value>, last: Value) -> SequenceError {
    let (mut run, page) = run().await;
    send(&mut run, prefix).await;
    let before = page.events();
    let error = match run.emit(event(last.clone())).await {
        Err(RunError::Sequence(error)) => error,
        other => panic!("{last} was not refused: {other:?}"),
    };
    assert_eq!(page.events(), before, "a refused event reached the page");
    run.complete()
        .await
        .expect("the run goes on after a refusal");
    let mut reader = reader::Reader::new(&["confirm"], json!({"n": 1}));
    for event in page.events() {
        reader
            .read(&event)
            .unwrap_or_else(|why| panic!("{event}: {why}"));
    }
    assert!(reader.is_over());
    error
}
