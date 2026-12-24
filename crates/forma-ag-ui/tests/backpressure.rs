//! A page that is slow, gone or told to stop, and what the work does then.
//! The clock is Tokio's paused one, so 30 seconds take no time.

mod support;

use std::future::{pending, poll_fn};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use forma_ag_ui::{Canceller, ChannelError, ChannelSink, Run, RunError, RunIds, RunStream};
use futures_core::Stream;
use serde_json::{json, Value};
use support::reader::Reader;
use tokio::time::{sleep, Instant};

/// Counts itself down when the work that holds it is dropped.
struct Alive(Arc<AtomicUsize>);

impl Alive {
    fn new(count: &Arc<AtomicUsize>) -> Self {
        count.fetch_add(1, Ordering::SeqCst);
        Self(count.clone())
    }
}

impl Drop for Alive {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

async fn start(sink: ChannelSink) -> Run<ChannelSink> {
    Run::start(sink, RunIds::new("t", "r"), &[], None)
        .await
        .expect("a run")
}

/// The next block of the stream: an event, or `None` for a comment.
async fn next(stream: &mut RunStream) -> Option<Option<Value>> {
    let block = poll_fn(|cx| Pin::new(&mut *stream).poll_next(cx))
        .await?
        .unwrap();
    let text = std::str::from_utf8(&block).unwrap().to_owned();
    if text == ": keep-alive\n\n" {
        return Some(None);
    }
    let data = text
        .strip_prefix("data: ")
        .unwrap()
        .strip_suffix("\n\n")
        .unwrap();
    Some(Some(serde_json::from_str(data).unwrap()))
}

/// The rest of the stream, checked against the reader's rules.
async fn rest(mut stream: RunStream, mut reader: Reader) -> Vec<Value> {
    let mut events = Vec::new();
    while let Some(block) = next(&mut stream).await {
        let Some(event) = block else { continue };
        reader
            .read(&event)
            .unwrap_or_else(|why| panic!("{event}: {why}"));
        events.push(event);
    }
    assert!(reader.is_over(), "{events:?}");
    events
}

fn reader() -> Reader {
    Reader::new(&[], json!({}))
}

#[tokio::test(start_paused = true)]
async fn a_reader_that_stops_reading_is_cancelled_and_memory_stays_bounded() {
    let (alive, written) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
    let (held, count) = (Alive::new(&alive), written.clone());
    let begun = Instant::now();
    let stream = RunStream::spawn(move |sink| async move {
        let _held = held;
        let mut run = start(sink).await;
        run.text_start("m").await.unwrap();
        // Work that never looks at an error.
        loop {
            if run.text_content("m", "x".repeat(1000)).await.is_ok() {
                count.fetch_add(1, Ordering::SeqCst);
            }
        }
    });
    sleep(Duration::from_secs(29)).await;
    assert_eq!(alive.load(Ordering::SeqCst), 1, "it waits for 30 seconds");
    while alive.load(Ordering::SeqCst) == 1 {
        assert!(
            begun.elapsed() < Duration::from_secs(31),
            "the work goes on"
        );
        sleep(Duration::from_millis(100)).await;
    }
    // 64 events wait, and two of them are not text.
    assert_eq!(written.load(Ordering::SeqCst), 62);
    assert!(stream.canceller().is_cancelled());

    // A page that comes back gets what waited, the event that found no room,
    // and an honest end.
    let events = rest(stream, reader()).await;
    assert_eq!(events.len(), 64 + 1 + 2);
    assert_eq!(events[65]["type"], "TEXT_MESSAGE_END");
    assert_eq!(events[66]["outcome"], json!({"type": "cancelled"}));
}

#[tokio::test(start_paused = true)]
async fn a_slow_reader_slows_the_work_and_loses_nothing() {
    let stream = RunStream::spawn(|sink| async move {
        let mut run = start(sink).await;
        run.text_start("m").await.unwrap();
        for part in 0..200 {
            run.text_content("m", part.to_string()).await.unwrap();
        }
        run.complete().await.unwrap();
    });
    let mut stream = stream;
    let mut reader = reader();
    let mut text = Vec::new();
    // 20 seconds for each of the first reads: slow, and never a stall.
    for _ in 0..30 {
        sleep(Duration::from_secs(20)).await;
        let Some(event) = next(&mut stream).await.unwrap() else {
            continue;
        };
        reader.read(&event).unwrap();
        text.extend(event["delta"].as_str().map(str::to_owned));
    }
    let left = rest(stream, reader).await;
    text.extend(
        left.iter()
            .filter_map(|event| event["delta"].as_str().map(str::to_owned)),
    );
    assert_eq!(
        text,
        (0..200).map(|part| part.to_string()).collect::<Vec<_>>()
    );
    assert_eq!(left.last().unwrap()["outcome"]["type"], "success");
}

#[tokio::test(start_paused = true)]
async fn a_reader_that_goes_away_ends_the_work() {
    let alive = Arc::new(AtomicUsize::new(0));
    // One waits for its model, one is in the middle of writing.
    let waiting = Alive::new(&alive);
    let quiet = RunStream::spawn(move |sink| async move {
        let _held = waiting;
        let _run = start(sink).await;
        pending::<()>().await;
    });
    let writing = Alive::new(&alive);
    let busy = RunStream::spawn(move |sink| async move {
        let _held = writing;
        let mut run = start(sink).await;
        loop {
            let _ = run.text("m", "again").await;
        }
    });
    sleep(Duration::from_secs(1)).await;
    assert_eq!(alive.load(Ordering::SeqCst), 2);
    drop((quiet, busy));
    sleep(Duration::from_millis(1)).await;
    assert_eq!(alive.load(Ordering::SeqCst), 0);
}

#[tokio::test(start_paused = true)]
async fn an_explicit_cancel_ends_the_work_and_closes_what_it_opened() {
    let alive = Arc::new(AtomicUsize::new(0));
    let held = Alive::new(&alive);
    let mut stream = RunStream::spawn(move |sink| async move {
        let _held = held;
        let mut run = start(sink).await;
        run.step_start("answering").await.unwrap();
        run.text_start("m").await.unwrap();
        pending::<()>().await;
    });
    let stop = stream.canceller();
    let mut reader = reader();
    for expected in ["RUN_STARTED", "STEP_STARTED", "TEXT_MESSAGE_START"] {
        let event = next(&mut stream).await.unwrap().unwrap();
        assert_eq!(event["type"], expected);
        reader.read(&event).unwrap();
    }
    stop.cancel();
    let events = rest(stream, reader).await;
    assert_eq!(alive.load(Ordering::SeqCst), 0);
    let types: Vec<_> = events
        .iter()
        .map(|event| event["type"].as_str().unwrap())
        .collect();
    assert_eq!(types, ["TEXT_MESSAGE_END", "STEP_FINISHED", "RUN_FINISHED"]);
    assert_eq!(events[2]["outcome"], json!({"type": "cancelled"}));
}

#[tokio::test(start_paused = true)]
async fn a_cancel_after_the_end_changes_nothing() {
    let stream = RunStream::spawn(|sink| async move {
        start(sink).await.complete().await.unwrap();
    });
    sleep(Duration::from_secs(1)).await;
    stream.canceller().cancel();
    let events = rest(stream, reader()).await;
    assert_eq!(events.len(), 2);
    assert_eq!(events[1]["outcome"], json!({"type": "success"}));
}

#[tokio::test(start_paused = true)]
async fn a_stop_just_before_the_end_is_not_a_success() {
    let (give, given) = tokio::sync::oneshot::channel::<Canceller>();
    let stream = RunStream::spawn(|sink| async move {
        let mut run = start(sink).await;
        let stop = given.await.unwrap();
        run.text("m", "Everything is closed.").await.unwrap();
        run.set_result(json!("an answer"));
        stop.cancel();
        let _ = run.complete().await;
    });
    give.send(stream.canceller()).unwrap();
    let events = rest(stream, reader()).await;
    let end = json!({
        "type": "RUN_FINISHED", "threadId": "t", "runId": "r", "outcome": {"type": "cancelled"},
    });
    assert_eq!(events.len(), 5);
    assert_eq!(events[4], end);
}

/// The ways a run ends while its work still has something to do.
#[derive(Debug, Clone, Copy, PartialEq)]
enum End {
    Completed,
    /// The work keeps the sink the ending gave back.
    SinkHeld,
    /// As a `?` drops it.
    Dropped,
}

async fn finish_then_save(sink: ChannelSink, end: End, saved: Arc<AtomicUsize>) {
    let run = start(sink).await;
    let _held = match end {
        End::Completed => {
            run.complete().await.unwrap();
            None
        }
        End::SinkHeld => Some(run.complete().await.unwrap()),
        End::Dropped => {
            drop(run);
            None
        }
    };
    sleep(Duration::from_secs(100)).await;
    saved.fetch_add(1, Ordering::SeqCst);
}

#[tokio::test(start_paused = true)]
async fn the_response_closes_with_the_run_and_not_with_the_work() {
    for (end, seconds) in [
        (End::Completed, 0),
        (End::Dropped, 0),
        // More runs may follow, until the sink is gone.
        (End::SinkHeld, 100),
    ] {
        let saved = Arc::new(AtomicUsize::new(0));
        let count = saved.clone();
        let stream = RunStream::spawn(move |sink| finish_then_save(sink, end, count));
        let begun = Instant::now();
        let events = rest(stream, reader()).await;
        assert_eq!(events.len(), 2);
        assert_eq!(begun.elapsed().as_secs(), seconds, "{end:?}");
        sleep(Duration::from_secs(101)).await;
        assert_eq!(saved.load(Ordering::SeqCst), 1, "{end:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn work_after_the_end_of_a_run_goes_on_without_the_page() {
    for end in [End::Completed, End::SinkHeld, End::Dropped] {
        // The page reads all, nothing or only the start before it goes away.
        for reads in [2, 0, 1] {
            let saved = Arc::new(AtomicUsize::new(0));
            let count = saved.clone();
            let mut stream = RunStream::spawn(move |sink| finish_then_save(sink, end, count));
            sleep(Duration::from_secs(1)).await;
            for _ in 0..reads {
                next(&mut stream).await.unwrap().unwrap();
            }
            stream.canceller().cancel();
            drop(stream);
            sleep(Duration::from_secs(100)).await;
            assert_eq!(saved.load(Ordering::SeqCst), 1, "{end:?} after {reads}");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_second_run_on_the_stream_is_open_like_the_first() {
    let second = |sink| Run::start(sink, RunIds::new("t", "r2"), &[], None);

    // The page read the end of the first run, and the start of the second waits.
    let alive = Arc::new(AtomicUsize::new(0));
    let held = Alive::new(&alive);
    let mut stream = RunStream::spawn(move |sink| async move {
        let _held = held;
        let sink = start(sink).await.complete().await.unwrap();
        let _run = second(sink).await.unwrap();
        pending::<()>().await;
    });
    for expected in ["RUN_STARTED", "RUN_FINISHED"] {
        let event = next(&mut stream).await.unwrap().unwrap();
        assert_eq!(event["type"], expected);
    }
    sleep(Duration::from_secs(1)).await;
    assert_eq!(alive.load(Ordering::SeqCst), 1);
    drop(stream);
    sleep(Duration::from_millis(1)).await;
    assert_eq!(alive.load(Ordering::SeqCst), 0);

    // The page went away between the two.
    let (tell, told) = tokio::sync::oneshot::channel();
    let stream = RunStream::spawn(move |sink| async move {
        let sink = start(sink).await.complete().await.unwrap();
        sleep(Duration::from_secs(5)).await;
        let _ = tell.send(second(sink).await.map(drop));
    });
    let stop = stream.canceller();
    sleep(Duration::from_secs(1)).await;
    drop(stream);
    assert!(!stop.is_cancelled());
    let refused = told.await.unwrap();
    assert!(matches!(
        refused,
        Err(RunError::Sink(ChannelError::Cancelled))
    ));
    assert!(stop.is_cancelled());
}

#[tokio::test(start_paused = true)]
async fn work_that_panics_ends_its_stream_with_an_error() {
    let stream = RunStream::spawn(|sink| async move {
        let mut run = start(sink).await;
        run.text_start("m").await.unwrap();
        panic!("a bug in the work");
    });
    let events = rest(stream, reader()).await;
    assert_eq!(events.len(), 3);
    assert_eq!(events[2]["code"], "RUN_ABANDONED");
}

#[tokio::test(start_paused = true)]
async fn a_quiet_run_sends_a_comment_every_15_seconds() {
    let mut stream = RunStream::spawn(|sink| async move {
        let run = start(sink).await;
        sleep(Duration::from_secs(50)).await;
        run.complete().await.unwrap();
    });
    let begun = Instant::now();
    let mut seen = Vec::new();
    while let Some(block) = next(&mut stream).await {
        seen.push((begun.elapsed().as_secs(), block.is_none()));
    }
    let expected = [(0, false), (15, true), (30, true), (45, true), (50, false)];
    assert_eq!(seen, expected);
}

#[tokio::test(start_paused = true)]
async fn the_work_learns_why_its_event_was_not_taken() {
    let (tell, told) = tokio::sync::oneshot::channel();
    let _unread = RunStream::spawn(|sink| async move {
        let mut run = start(sink).await;
        let error = loop {
            if let Err(error) = run.custom("n", json!(1)).await {
                break error;
            }
        };
        let _ = tell.send(error);
    });
    let error = told.await.unwrap();
    assert!(matches!(error, RunError::Sink(ChannelError::Stalled)));
    assert_eq!(
        error.to_string(),
        "the event was not sent: the page read nothing for 30 seconds"
    );
}
