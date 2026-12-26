//! A run as the body of an Axum response.

use std::convert::Infallible;
use std::fmt;
use std::future::{poll_fn, Future};
use std::pin::{pin, Pin};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::response::{IntoResponse, Response};
use futures_core::Stream;
use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{interval_at, timeout, Instant};

use crate::audit::StoppedBy;
use crate::limits::Slot;
use crate::run::{abandoned, Sink};
use crate::sse::{frame, KEEP_ALIVE, RESPONSE_HEADERS};
use crate::types::Event;

/// Events that may wait for the page.
const CAPACITY: usize = 64;
/// How long a run waits for room before it is cancelled.
const STALL: Duration = Duration::from_secs(30);
/// How often a comment tells the page that the connection lives.
const QUIET: Duration = Duration::from_secs(15);

/// A run's events on their way to the page, as Server-Sent Events.
///
/// Return it from an Axum handler. It ends with a run's last event whatever
/// happens to the work: if the work writes no ending of its own, the stream ends
/// with the cancelled outcome or with `RUN_ERROR`.
///
/// The response closes when the work lets go of its [`ChannelSink`]. An ending
/// gives the sink back, for a stream of several runs. Drop it, as below, and
/// what the work does next, such as saving the thread, keeps no page waiting.
///
/// ```
/// use axum::response::IntoResponse;
/// use forma_ag_ui::{ChannelSink, Run, RunError, RunIds, RunStream};
///
/// async fn handler() -> impl IntoResponse {
///     RunStream::spawn(|sink| async move {
///         if let Err(error) = answer(sink).await {
///             // The page has its RUN_ERROR. This is for your log.
///             eprintln!("{error}");
///         }
///     })
/// }
///
/// async fn answer(sink: ChannelSink) -> Result<(), RunError<forma_ag_ui::ChannelError>> {
///     let mut run = Run::start(sink, RunIds::new("thread-1", "run-1"), &[], None).await?;
///     run.text("message-1", "Hello.").await?;
///     run.complete().await?;
///     Ok(())
/// }
/// ```
#[derive(Debug)]
pub struct RunStream {
    lines: mpsc::Receiver<Line>,
    last: oneshot::Receiver<Vec<Event>>,
    /// What is left to send once the work is over.
    tail: std::vec::IntoIter<Event>,
    /// The last event sent was the end of a run.
    ended: bool,
    canceller: Canceller,
    /// Goes with the last event, before the page can answer it.
    slot: Option<Arc<Slot>>,
}

#[derive(Debug)]
enum Line {
    Event { frame: Bytes, ends: bool },
    KeepAlive,
}

impl RunStream {
    /// Runs `work` on its own Tokio task and streams what it writes.
    ///
    /// While a run is open, the work is dropped at its next `await` when the page
    /// goes away, when the page reads nothing for 30 seconds while 64 events
    /// wait, and when a [`Canceller`] says so. After the end of a run it goes on
    /// without the page, and nothing here limits its time.
    ///
    /// So work that writes in two places belongs on a task of its own, and gives the
    /// run only its reports. A page that leaves then ends the reports, and not the work:
    ///
    /// ```
    /// use forma_ag_ui::{ChannelError, ChannelSink, Run, RunError, RunIds, RunStream};
    /// use tokio::sync::mpsc::{self, UnboundedSender};
    /// # use std::sync::{Arc, Mutex};
    /// # use tokio::{task::yield_now, time::{timeout, Duration}};
    ///
    /// #[derive(Clone, Default)]
    /// struct Database(Arc<Mutex<Vec<&'static str>>>);
    ///
    /// impl Database {
    ///     async fn write(&self, row: &'static str) {
    /// #       yield_now().await;
    ///         self.0.lock().unwrap().push(row);
    ///     }
    /// }
    ///
    /// async fn publish(database: Database, steps: UnboundedSender<&'static str>) {
    ///     let _ = steps.send("saving"); // it fails when nobody listens any more
    ///     database.write("the report").await;
    ///     let _ = steps.send("listing");
    ///     database.write("its place in the list").await;
    /// }
    ///
    /// async fn report(sink: ChannelSink, database: Database) -> Result<(), RunError<ChannelError>> {
    ///     let mut run = Run::start(sink, RunIds::new("thread-1", "run-1"), &[], None).await?;
    ///     let (steps, mut begun) = mpsc::unbounded_channel();
    ///     tokio::spawn(publish(database, steps));
    ///     while let Some(step) = begun.recv().await {
    ///         run.step_start(step).await?;
    ///     }
    ///     run.complete().await?;
    ///     Ok(())
    /// }
    ///
    /// # #[tokio::main(flavor = "current_thread")]
    /// # async fn main() {
    /// let database = Database::default();
    /// let work = database.clone();
    /// let stream = RunStream::spawn(|sink| async move {
    ///     let _ = report(sink, work).await;
    /// });
    /// # while database.0.lock().unwrap().is_empty() {
    /// #     yield_now().await;
    /// # }
    /// // The page leaves after the first write.
    /// assert_eq!(*database.0.lock().unwrap(), ["the report"]);
    /// drop(stream);
    /// # let both = async { while database.0.lock().unwrap().len() < 2 { yield_now().await } };
    /// # timeout(Duration::from_secs(5), both).await.expect("the second write");
    /// assert_eq!(*database.0.lock().unwrap(), ["the report", "its place in the list"]);
    /// # }
    /// ```
    ///
    /// The runtime needs its timers, as `#[tokio::main]` gives them. Outside a
    /// runtime the work does not run, and the stream is one `RUN_ERROR`.
    pub fn spawn<W, F>(work: W) -> Self
    where
        W: FnOnce(ChannelSink) -> F + Send + 'static,
        F: Future<Output = ()> + Send + 'static,
    {
        let (lines_in, lines) = mpsc::channel(CAPACITY);
        let (last_in, last) = oneshot::channel();
        let canceller = Canceller(watch::Sender::new(Life::Open));
        // Only the sink keeps the stream open.
        let quiet = lines_in.downgrade();
        let sink = ChannelSink {
            lines: lines_in,
            last: Some(last_in),
            canceller: canceller.clone(),
        };
        if let Ok(runtime) = Handle::try_current() {
            runtime.spawn(supervise(work, sink, quiet, canceller.clone()));
        }
        Self {
            lines,
            last,
            tail: Vec::new().into_iter(),
            ended: false,
            canceller,
            slot: None,
        }
    }

    /// Counts as an open run of its owner until the page has all of it or is gone.
    pub(crate) fn holding(mut self, slot: Option<Arc<Slot>>) -> Self {
        self.slot = slot;
        self
    }

    fn passes(&mut self, ends: bool) {
        self.ended = ends;
        if ends {
            self.slot = None;
        }
    }

    /// A handle that stops this run from elsewhere, such as a stop button's route.
    #[must_use]
    pub fn canceller(&self) -> Canceller {
        self.canceller.clone()
    }
}

/// Drives the work until it is done or cancelled, with a comment every 15 seconds.
async fn supervise<W, F>(
    work: W,
    sink: ChannelSink,
    lines: mpsc::WeakSender<Line>,
    canceller: Canceller,
) where
    W: FnOnce(ChannelSink) -> F,
    F: Future<Output = ()>,
{
    let mut stopped = pin!(canceller.cancelled());
    let mut quiet = interval_at(Instant::now() + QUIET, QUIET);
    let mut work = pin!(work(sink));
    poll_fn(|cx| {
        if stopped.as_mut().poll(cx).is_ready() || work.as_mut().poll(cx).is_ready() {
            return Poll::Ready(());
        }
        while quiet.poll_tick(cx).is_ready() {
            // A full channel needs no comment: events are waiting.
            let _ = lines.upgrade().map(|lines| lines.try_send(Line::KeepAlive));
        }
        Poll::Pending
    })
    .await;
}

impl Stream for RunStream {
    type Item = Result<Bytes, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.lines.poll_recv(cx) {
            Poll::Pending => return Poll::Pending,
            Poll::Ready(Some(Line::KeepAlive)) => {
                return Poll::Ready(Some(Ok(Bytes::from_static(KEEP_ALIVE))));
            }
            Poll::Ready(Some(Line::Event { frame, ends })) => {
                self.passes(ends);
                return Poll::Ready(Some(Ok(frame)));
            }
            Poll::Ready(None) => {}
        }
        if let Ok(last) = self.last.try_recv() {
            self.tail = last.into_iter();
        }
        let event = match self.tail.next() {
            Some(event) => event,
            None if self.ended => return Poll::Ready(None),
            None => abandoned(None),
        };
        self.passes(ends(&event));
        match frame(&event) {
            Ok(bytes) => Poll::Ready(Some(Ok(bytes.into()))),
            Err(_) => Poll::Ready(None),
        }
    }
}

impl IntoResponse for RunStream {
    fn into_response(self) -> Response {
        (RESPONSE_HEADERS, Body::from_stream(self)).into_response()
    }
}

/// The page went away.
impl Drop for RunStream {
    fn drop(&mut self) {
        // Closed first. A run that opens now either finds the channel closed or
        // is open in time for `cancel` to stop it.
        self.lines.close();
        self.canceller.stop(StoppedBy::Page);
    }
}

fn ends(event: &Event) -> bool {
    matches!(event, Event::RunFinished(_) | Event::RunError(_))
}

/// Where the run of a stream is, for the ones who may stop it.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Life {
    Open,
    /// The channel has the run's last event. There is nothing left to stop.
    Over,
    Stopped(StoppedBy),
}

/// Stops a run on purpose. Clones stop the same run.
#[derive(Debug, Clone)]
pub struct Canceller(watch::Sender<Life>);

impl Canceller {
    /// Stops the run. Its work is dropped and its stream ends as cancelled. A run
    /// that is already over stays as it ended, and what its work still does goes on.
    pub fn cancel(&self) {
        self.stop(StoppedBy::Application);
    }

    fn stop(&self, by: StoppedBy) {
        self.pass(Life::Open, Life::Stopped(by));
    }

    /// Whether the run was stopped, by this handle, by the page or by a stall.
    #[must_use]
    pub fn is_cancelled(&self) -> bool {
        self.stopped_by().is_some()
    }

    fn stopped_by(&self) -> Option<StoppedBy> {
        match *self.0.borrow() {
            Life::Stopped(by) => Some(by),
            Life::Open | Life::Over => None,
        }
    }

    async fn cancelled(&self) {
        // It fails only when every sender is gone, and `self` is one.
        let _ = self
            .0
            .subscribe()
            .wait_for(|life| matches!(life, Life::Stopped(_)))
            .await;
    }

    fn pass(&self, from: Life, to: Life) {
        self.0.send_if_modified(|life| {
            let passes = *life == from;
            if passes {
                *life = to;
            }
            passes
        });
    }
}

/// The sink behind a [`RunStream`]: 64 events may wait in it. When it is full,
/// the run waits with it, so a page that reads slowly slows the work.
#[derive(Debug)]
pub struct ChannelSink {
    lines: mpsc::Sender<Line>,
    last: Option<oneshot::Sender<Vec<Event>>>,
    canceller: Canceller,
}

impl ChannelSink {
    pub(crate) fn stopped_by(&self) -> Option<StoppedBy> {
        self.canceller.stopped_by()
    }
}

/// Why a [`ChannelSink`] took no event. The run is over in each case.
#[derive(Debug)]
#[non_exhaustive]
pub enum ChannelError {
    /// The run was stopped, or the page went away.
    Cancelled,
    /// The page read nothing for 30 seconds. The run is cancelled.
    Stalled,
    /// The event could not be written as JSON.
    Encode(serde_json::Error),
}

impl fmt::Display for ChannelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Cancelled => f.write_str("the run was cancelled"),
            Self::Stalled => write!(f, "the page read nothing for {} seconds", STALL.as_secs()),
            Self::Encode(error) => write!(f, "the event is not JSON: {error}"),
        }
    }
}

impl std::error::Error for ChannelError {}

impl Sink for ChannelSink {
    type Error = ChannelError;

    async fn send(&mut self, event: &Event) -> Result<(), ChannelError> {
        if self.canceller.is_cancelled() {
            // Work that ignores the error still stops here: its task drops it.
            tokio::task::yield_now().await;
            return Err(ChannelError::Cancelled);
        }
        let line = Line::Event {
            frame: frame(event).map_err(ChannelError::Encode)?.into(),
            ends: ends(event),
        };
        let error = match timeout(STALL, self.lines.reserve()).await {
            Ok(Ok(room)) => {
                // Before the page can read the event: it may leave at once.
                if ends(event) {
                    self.canceller.pass(Life::Open, Life::Over);
                } else {
                    self.canceller.pass(Life::Over, Life::Open);
                }
                // A page that left between two runs had nothing to stop. The room
                // may be older than that, so a run asks again before it goes on.
                let gone = !ends(event) && self.lines.is_closed();
                if !self.canceller.is_cancelled() && !gone {
                    room.send(line);
                    return Ok(());
                }
                ChannelError::Cancelled
            }
            Ok(Err(_)) => ChannelError::Cancelled,
            Err(_) => ChannelError::Stalled,
        };
        // Also between two runs, where `cancel` finds nothing to stop.
        let by = match error {
            ChannelError::Stalled => StoppedBy::Stall,
            _ => StoppedBy::Page,
        };
        self.canceller.0.send_modify(|life| {
            if !matches!(life, Life::Stopped(_)) {
                *life = Life::Stopped(by);
            }
        });
        Err(error)
    }

    fn end(&mut self, last: Vec<Event>) {
        self.canceller.pass(Life::Open, Life::Over);
        if let Some(sender) = self.last.take() {
            // It fails only when the page is gone.
            let _ = sender.send(last);
        }
    }

    fn is_cancelled(&self) -> bool {
        self.canceller.is_cancelled()
    }
}

/// Two threads can meet where no test from outside can hold them. Here a reader
/// of `Life` holds whoever wants to change it.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::{Run, RunIds};
    use std::thread;

    /// A stream whose first run is over, and its sink.
    async fn between_two_runs() -> (RunStream, ChannelSink) {
        let (give, given) = oneshot::channel();
        let stream = RunStream::spawn(|sink| async move {
            let _ = give.send(sink);
        });
        let ids = RunIds::new("t", "r1");
        let run = Run::start(given.await.unwrap(), ids, &[], None).await;
        let sink = run.unwrap().complete().await.unwrap();
        assert_eq!(*stream.canceller.0.borrow(), Life::Over);
        (stream, sink)
    }

    /// Waits for the other thread, and says whether it got there.
    fn reached(there: impl Fn() -> bool) -> bool {
        let begun = Instant::now();
        while !there() && begun.elapsed() < Duration::from_secs(5) {
            thread::yield_now();
        }
        there()
    }

    #[tokio::test]
    async fn a_run_that_starts_as_the_page_leaves_is_refused() {
        let (mut stream, sink) = between_two_runs().await;
        let (canceller, lines) = (stream.canceller(), sink.lines.clone());
        let (runtime, before) = (Handle::current(), lines.capacity());

        let held = canceller.0.borrow();
        let second = thread::spawn(move || {
            let start = Run::start(sink, RunIds::new("t", "r2"), &[], None);
            runtime.block_on(start).map(drop)
        });
        // It has its room. The page leaves now, and its `cancel` finds no open run.
        let has_room = reached(|| lines.capacity() < before);
        stream.lines.close();
        drop(held);

        let refused = second.join().unwrap();
        assert!(has_room);
        assert!(
            matches!(refused, Err(crate::RunError::Sink(ChannelError::Cancelled))),
            "{refused:?}"
        );
        assert!(canceller.is_cancelled());
    }

    #[tokio::test]
    async fn a_page_that_leaves_closes_the_channel_before_it_cancels() {
        let (stream, sink) = between_two_runs().await;
        let canceller = stream.canceller();

        let held = canceller.0.borrow();
        let page = thread::spawn(move || drop(stream));
        let closed = reached(|| sink.lines.is_closed());
        drop(held);

        page.join().unwrap();
        assert!(closed, "a run could open after `cancel` and be sent");
    }
}
