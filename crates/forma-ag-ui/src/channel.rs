//! A run as the body of an Axum response.

use std::convert::Infallible;
use std::fmt;
use std::future::{poll_fn, Future};
use std::pin::{pin, Pin};
use std::task::{Context, Poll};
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::response::{IntoResponse, Response};
use futures_core::Stream;
use tokio::runtime::Handle;
use tokio::sync::mpsc::error::SendTimeoutError;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{interval_at, Instant};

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
}

#[derive(Debug)]
enum Line {
    Event { frame: Bytes, ends: bool },
    KeepAlive,
}

impl RunStream {
    /// Runs `work` on its own Tokio task and streams what it writes.
    ///
    /// The work is dropped at its next `await` when the page goes away, when the
    /// page reads nothing for 30 seconds while 64 events wait, and when a
    /// [`Canceller`] says so. The runtime needs its timers, as `#[tokio::main]`
    /// gives them. Outside a runtime the work does not run, and the stream is
    /// one `RUN_ERROR`.
    pub fn spawn<W, F>(work: W) -> Self
    where
        W: FnOnce(ChannelSink) -> F + Send + 'static,
        F: Future<Output = ()> + Send + 'static,
    {
        let (lines_in, lines) = mpsc::channel(CAPACITY);
        let (last_in, last) = oneshot::channel();
        let canceller = Canceller(watch::Sender::new(false));
        let sink = ChannelSink {
            lines: lines_in.clone(),
            last: Some(last_in),
            canceller: canceller.clone(),
        };
        if let Ok(runtime) = Handle::try_current() {
            runtime.spawn(supervise(work, sink, lines_in, canceller.clone()));
        }
        Self {
            lines,
            last,
            tail: Vec::new().into_iter(),
            ended: false,
            canceller,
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
    lines: mpsc::Sender<Line>,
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
            let _ = lines.try_send(Line::KeepAlive);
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
                self.ended = ends;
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
        self.ended = ends(&event);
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
        self.canceller.cancel();
    }
}

fn ends(event: &Event) -> bool {
    matches!(event, Event::RunFinished(_) | Event::RunError(_))
}

/// Stops a run on purpose. Clones stop the same run.
#[derive(Debug, Clone)]
pub struct Canceller(watch::Sender<bool>);

impl Canceller {
    /// Stops the run. Its work is dropped and its stream ends as cancelled. A run
    /// that is already over stays as it ended.
    pub fn cancel(&self) {
        self.0.send_replace(true);
    }

    /// Whether the run was stopped, by this handle, by the page or by a stall.
    #[must_use]
    pub fn is_cancelled(&self) -> bool {
        *self.0.borrow()
    }

    async fn cancelled(&self) {
        // It fails only when every sender is gone, and `self` is one.
        let _ = self.0.subscribe().wait_for(|stopped| *stopped).await;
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
        let sent = self.lines.send_timeout(line, STALL).await;
        sent.map_err(|error| {
            self.canceller.cancel();
            match error {
                SendTimeoutError::Timeout(_) => ChannelError::Stalled,
                SendTimeoutError::Closed(_) => ChannelError::Cancelled,
            }
        })
    }

    fn end(&mut self, last: Vec<Event>) {
        if let Some(sender) = self.last.take() {
            // It fails only when the page is gone.
            let _ = sender.send(last);
        }
    }

    fn is_cancelled(&self) -> bool {
        self.canceller.is_cancelled()
    }
}
