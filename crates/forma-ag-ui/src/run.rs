//! A run the way a developer writes it: opened, filled, ended.

use std::collections::BTreeMap;
use std::convert::Infallible;
use std::fmt;
use std::future::Future;

use serde_json::Value;

use crate::interrupt::PendingInterrupts;
use crate::sequence::{described, SequenceError, Sequencer};
use crate::sse::frame_len;
use crate::types::{
    ActivityDeltaEvent, ActivitySnapshotEvent, CustomEvent, Event, Interrupt, JsonPatch, Metadata,
    RunErrorEvent, RunFinishedCancelledOutcome, RunFinishedEvent, RunFinishedInterruptOutcome,
    RunFinishedOutcome, RunFinishedSuccessOutcome, RunStartedEvent, StateDeltaEvent,
    StateSnapshotEvent, StepFinishedEvent, StepStartedEvent, TextMessageContentEvent,
    TextMessageEndEvent, TextMessageStartEvent, TokenUsage, ToolCallArgsEvent, ToolCallEndEvent,
    ToolCallResultEvent, ToolCallResultEventContent, ToolCallStartEvent,
};
use crate::PROTOCOL_VERSION;

/// The `RUN_ERROR` code of a run that was dropped before it ended.
pub const RUN_ABANDONED: &str = "RUN_ABANDONED";

/// The event that ends a stream nobody ended.
pub(crate) fn abandoned(usage: Option<Vec<TokenUsage>>) -> Event {
    Event::RunError(RunErrorEvent {
        message: "The run ended before it was finished.".to_owned(),
        code: Some(RUN_ABANDONED.to_owned()),
        usage,
        ..Default::default()
    })
}

/// How much of a response there is, or may be: bytes with the framing, and events.
#[derive(Debug, Clone, Copy, Default)]
struct Size {
    bytes: usize,
    events: usize,
}

/// What `@getforma/ag-ui` reads of one response: `maxResponseBytes` and `maxResponseEvents`.
const PAGE: Size = Size {
    bytes: 16_777_216,
    events: 10_000,
};
/// What a run leaves of it for its end: a last event as large as a page reads, or a
/// surface that goes back to what it was, and what is still open.
const END: Size = Size {
    bytes: 2_097_152,
    events: 100,
};
/// What nothing but `RUN_ERROR` may use, and the comments of a quiet run.
const ERROR: Size = Size {
    bytes: 65_536,
    events: 1,
};

impl Size {
    /// The size with this event too.
    fn with(self, event: &Event) -> Self {
        Self {
            // One that is nested too deep has no frame. The sequencer refuses it.
            bytes: self.bytes + frame_len(event).unwrap_or(0),
            events: self.events + 1,
        }
    }

    /// Whether a page reads this much and `kept` more.
    fn leaves(self, kept: Self) -> bool {
        self.bytes + kept.bytes <= PAGE.bytes && self.events + kept.events <= PAGE.events
    }
}

/// The event that ends a run which had more to send than a page reads.
fn too_large(usage: Option<Vec<TokenUsage>>) -> Event {
    Event::RunError(RunErrorEvent {
        message: "The answer was too long and was cut off.".to_owned(),
        code: Some("RUN_TOO_LARGE".to_owned()),
        usage,
        ..Default::default()
    })
}

/// Where a run writes its events, in order.
///
/// `Vec<Event>` is the sink for tests. With the `axum` feature, `ChannelSink`
/// is the one behind an HTTP response.
pub trait Sink {
    /// Why an event could not be taken.
    type Error;

    /// Resolves when the sink has taken the event. A full channel makes it wait.
    ///
    /// The event is taken once, when this resolves to `Ok`, and not at all when
    /// it fails or is dropped before. The run then offers the same event again.
    fn send(&mut self, event: &Event) -> impl Future<Output = Result<(), Self::Error>> + Send;

    /// Takes the last events of a run that was dropped. It cannot wait, because
    /// a drop cannot. Nothing is sent after it.
    fn end(&mut self, last: Vec<Event>);

    /// Keeps a value with the thread of the run, for [`Run::keep`]. A sink without a
    /// thread keeps nothing.
    fn keep(&mut self, _name: &str, _value: Value) {}

    /// Whether the run was stopped on purpose, and not by a failure. A run that
    /// is dropped after a stop ends as cancelled.
    fn is_cancelled(&self) -> bool {
        false
    }
}

impl Sink for Vec<Event> {
    type Error = Infallible;

    fn send(&mut self, event: &Event) -> impl Future<Output = Result<(), Infallible>> + Send {
        self.push(event.clone());
        std::future::ready(Ok(()))
    }

    fn end(&mut self, last: Vec<Event>) {
        self.extend(last);
    }
}

/// Why a run did not take an event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunError<E> {
    /// The event breaks a rule. It was not sent, and the run goes on without it.
    Sequence(SequenceError),
    /// The sink did not take an event.
    Sink(E),
}

impl<E> From<SequenceError> for RunError<E> {
    fn from(error: SequenceError) -> Self {
        Self::Sequence(error)
    }
}

impl<E: fmt::Display> fmt::Display for RunError<E> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Sequence(error) => error.fmt(f),
            Self::Sink(error) => write!(f, "the event was not sent: {error}"),
        }
    }
}

impl<E: std::error::Error> std::error::Error for RunError<E> {}

/// A value for the metadata of [`fail_with`](Run::fail_with) and of a step: a whole
/// number, a yes or no, or text fixed in the code.
///
/// Text that was made while the server ran does not become one, so the text of an
/// error from inside cannot reach the page here by accident. For metadata of any
/// other kind, send the event with [`emit`](Run::emit).
///
/// ```compile_fail,E0277
/// # fn leak(error: std::io::Error) -> forma_ag_ui::MetaValue {
/// error.to_string().into()
/// # }
/// ```
///
/// ```compile_fail,E0716
/// # fn leak(error: std::io::Error) -> forma_ag_ui::MetaValue {
/// error.to_string().as_str().into()
/// # }
/// ```
///
/// ```compile_fail,E0277
/// # fn leak(error: std::io::Error) -> forma_ag_ui::MetaValue {
/// serde_json::json!({"cause": error.to_string()}).into()
/// # }
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MetaValue(Value);

impl From<u64> for MetaValue {
    fn from(number: u64) -> Self {
        Self(number.into())
    }
}

impl From<bool> for MetaValue {
    fn from(yes: bool) -> Self {
        Self(yes.into())
    }
}

impl From<&'static str> for MetaValue {
    fn from(text: &'static str) -> Self {
        Self(text.into())
    }
}

fn gathered(entries: impl IntoIterator<Item = (&'static str, MetaValue)>) -> Option<Metadata> {
    let entries: Metadata = entries
        .into_iter()
        .map(|(key, value)| (key.to_owned(), value.0))
        .collect();
    (!entries.is_empty()).then_some(entries)
}

/// The ids both ends of a run carry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunIds {
    /// The conversation.
    pub thread_id: String,
    /// This run. A thread never uses an id twice.
    pub run_id: String,
    /// The run that started this one, if an agent called another.
    pub parent_run_id: Option<String>,
}

impl RunIds {
    /// The ids of a run no other run started.
    pub fn new(thread_id: impl Into<String>, run_id: impl Into<String>) -> Self {
        Self {
            thread_id: thread_id.into(),
            run_id: run_id.into(),
            parent_run_id: None,
        }
    }
}

/// An open run. Made only by [`start`](Run::start), which sends `RUN_STARTED`.
/// Ended by [`complete`](Run::complete), [`interrupt`](Run::interrupt),
/// [`cancel`](Run::cancel), [`finish`](Run::finish), [`fail`](Run::fail) or
/// [`fail_with`](Run::fail_with).
///
/// ```
/// use forma_ag_ui::{Run, RunIds};
///
/// # async fn answer() -> Result<(), Box<dyn std::error::Error>> {
/// let mut run = Run::start(Vec::new(), RunIds::new("thread-1", "run-1"), &[], None).await?;
/// run.text("message-1", "Two changes went out today.").await?;
/// let events = run.complete().await?;
/// assert_eq!(events.len(), 5);
/// # Ok(())
/// # }
/// ```
///
/// # The end
///
/// The endings take the run, so an event after one does not compile:
///
/// ```compile_fail,E0382
/// # use forma_ag_ui::{Run, types::Event};
/// # async fn after(mut run: Run<Vec<Event>>) {
/// run.fail("The report failed.", "REPORT_FAILED").await;
/// run.text("message-1", "One more thing").await;
/// # }
/// ```
///
/// ```compile_fail,E0382
/// # use forma_ag_ui::{Run, types::{Event, RunFinishedOutcome}};
/// # async fn after(mut run: Run<Vec<Event>>, outcome: RunFinishedOutcome) {
/// run.finish(outcome).await;
/// run.text("message-1", "One more thing").await;
/// # }
/// ```
///
/// A run that is dropped still ends its stream: with the cancelled outcome if
/// the sink says it was stopped, and with `RUN_ERROR` and the code
/// [`RUN_ABANDONED`] if not. So a `?` in the middle of a run is safe, and so is
/// dropping the future that writes it.
///
/// # How much a run may send
///
/// A page gives up a response of more than 16 MiB or 10,000 events, and shows a broken
/// connection. So a run takes 14,680,064 bytes and 9,900 events, and the rest is for its end.
/// The event that would go past it is refused with [`SequenceError::RunTooLarge`]. Nothing
/// is taken after that but activities, so that a surface which is half on the page can go
/// back to what it was. However the run then ends, the page is sent `RUN_ERROR` with the code
/// `RUN_TOO_LARGE`. It has what was sent until then, and so has the thread.
///
/// Each run is counted by itself. If you send several in one response, keep their sum under
/// the numbers of the page.
#[derive(Debug)]
pub struct Run<S: Sink> {
    /// `None` once an ending gave it back.
    sink: Option<S>,
    sequencer: Sequencer,
    ids: RunIds,
    /// An event that passed the checks and that the sink has not taken yet.
    /// If the caller drops a write halfway, the next write sends it first.
    unsent: Option<Event>,
    /// All that was taken so far.
    size: Size,
    /// An event was refused because a page would not read it any more.
    is_full: bool,
    usage: Option<Vec<TokenUsage>>,
    result: Option<Value>,
}

impl<S: Sink> Run<S> {
    /// Starts a run and sends `RUN_STARTED` with the protocol version.
    ///
    /// `page_tools` names the tools the page runs, which this run may call and
    /// never answers. `state` is the state the request carried, as far as the
    /// application admits it: `Some({})` for a request without one. With `None`,
    /// a state change is refused until the run has sent a snapshot.
    ///
    /// # Errors
    ///
    /// When the sink takes no event, or the state is nested too deep.
    pub async fn start(
        sink: S,
        ids: RunIds,
        page_tools: &[String],
        state: Option<Value>,
    ) -> Result<Self, RunError<S::Error>> {
        let mut run = Self::open(sink, ids, page_tools, state)?;
        run.flush().await?;
        Ok(run)
    }

    /// A run whose `RUN_STARTED` goes out with the first [`flush`](Self::flush). Dropped
    /// before that, it ends as any other run does.
    pub(crate) fn open(
        sink: S,
        ids: RunIds,
        page_tools: &[String],
        state: Option<Value>,
    ) -> Result<Self, SequenceError> {
        let started = Event::RunStarted(RunStartedEvent {
            thread_id: ids.thread_id.clone(),
            run_id: ids.run_id.clone(),
            protocol_version: Some(PROTOCOL_VERSION.to_owned()),
            parent_run_id: ids.parent_run_id.clone(),
            ..Default::default()
        });
        let mut run = Self {
            sink: Some(sink),
            sequencer: Sequencer::new(page_tools, state)?,
            ids,
            unsent: None,
            size: Size::default().with(&started),
            is_full: false,
            usage: None,
            result: None,
        };
        run.sequencer.check(&started)?;
        run.unsent = Some(started);
        Ok(run)
    }

    /// Sends one event. The methods below are shorter for the usual ones.
    ///
    /// # Errors
    ///
    /// When the event breaks a rule, is one of the three run events, is more than
    /// [a run may send](Self#how-much-a-run-may-send), or is not taken by the sink.
    ///
    /// # Dropping a write
    ///
    /// Do not send an event again because its write was dropped, as a `select!`
    /// or a timeout does. The run may have taken the event, and then sends it
    /// before the next one. While it waits, an event whose own write is dropped
    /// too is not taken, so let the next write after a dropped one finish.
    pub async fn emit(&mut self, event: Event) -> Result<(), RunError<S::Error>> {
        if matches!(
            event,
            Event::RunStarted(_) | Event::RunFinished(_) | Event::RunError(_)
        ) {
            return Err(SequenceError::RunEvent.into());
        }
        self.write(event).await
    }

    /// Ends the run as a success. Closes what is open first, and names the
    /// calls the page has to answer.
    ///
    /// # Errors
    ///
    /// When the sink does not take an event.
    pub async fn complete(mut self) -> Result<S, RunError<S::Error>> {
        self.close_open().await?;
        let pending = self.sequencer.pending_calls();
        let outcome = RunFinishedSuccessOutcome {
            pending_tool_call_ids: (!pending.is_empty()).then_some(pending),
        };
        self.finish(RunFinishedOutcome::Success(outcome)).await
    }

    /// Ends the run to ask for something from outside, such as an approval.
    /// Closes what is open first. The thread's next request brings the answers.
    ///
    /// Keep the pending interrupts for the thread before you let go of the sink:
    /// the response ends with it, and the answers may come right after. A run of
    /// `RunRequest::respond` has kept them already.
    ///
    /// Give each interrupt an id the thread has never used. An answer names only
    /// the id, so with a second use an old answer would fit the new question.
    ///
    /// # Errors
    ///
    /// When there is no interrupt, two have one id, an `expiresAt` is not an
    /// RFC 3339 time (see [`rfc3339`](crate::rfc3339)), a call still waits for
    /// the page, or the sink does not take an event. The run is then dropped, so
    /// the stream ends with `RUN_ERROR` and nothing is pending.
    pub async fn interrupt(
        mut self,
        interrupts: Vec<Interrupt>,
    ) -> Result<(S, PendingInterrupts), RunError<S::Error>> {
        self.close_open().await?;
        let pending = PendingInterrupts::new(interrupts.clone());
        let outcome = RunFinishedOutcome::Interrupt(RunFinishedInterruptOutcome { interrupts });
        Ok((self.finish(outcome).await?, pending))
    }

    /// Asks again what an earlier run asked, for a page that did not know of it, and says so in the metadata of the
    /// event: the agent did not run, and nothing of the request was kept.
    #[cfg(feature = "axum")]
    pub(crate) async fn ask_again(
        mut self,
        interrupts: Vec<Interrupt>,
    ) -> Result<S, RunError<S::Error>> {
        let outcome = RunFinishedOutcome::Interrupt(RunFinishedInterruptOutcome { interrupts });
        let mut event = self.finished(outcome);
        if let Event::RunFinished(end) = &mut event {
            let mark = serde_json::json!({ "askedAgain": { "version": 1 } });
            end.metadata = Some([("forma".to_owned(), mark)].into());
        }
        self.finish_with(event).await
    }

    /// Ends a run that was stopped before it was done, for a reason that is not
    /// a failure. Closes what is open first.
    ///
    /// # Errors
    ///
    /// When the sink does not take an event.
    pub async fn cancel(mut self) -> Result<S, RunError<S::Error>> {
        self.close_open().await?;
        self.finish(cancelled()).await
    }

    /// Ends the run with an outcome of the caller's. Everything has to be closed.
    ///
    /// # Errors
    ///
    /// When something is still open or the outcome does not fit the run. The run
    /// is then dropped, so the stream ends with `RUN_ERROR`.
    pub async fn finish(mut self, outcome: RunFinishedOutcome) -> Result<S, RunError<S::Error>> {
        let event = self.finished(outcome);
        self.finish_with(event).await
    }

    async fn finish_with(mut self, event: Event) -> Result<S, RunError<S::Error>> {
        self.write_with(event, ERROR).await?;
        self.sink.take().ok_or(SequenceError::RunOver.into())
    }

    /// Ends a run that failed, whatever is open.
    ///
    /// The page shows `message` to a person and may act on `code`. Both are
    /// fixed text, so the text of an error from inside does not compile here:
    ///
    /// ```compile_fail,E0597
    /// # use forma_ag_ui::{Run, types::Event};
    /// # async fn leak(run: Run<Vec<Event>>, error: std::io::Error) {
    /// let text = error.to_string();
    /// run.fail(&text, "MODEL_FAILED").await;
    /// # }
    /// ```
    ///
    /// # Errors
    ///
    /// When the sink does not take the event.
    pub async fn fail(
        self,
        message: &'static str,
        code: &'static str,
    ) -> Result<S, RunError<S::Error>> {
        self.fail_with(message, code, []).await
    }

    /// Ends a run that failed, and says more of it in numbers: how long to wait,
    /// say, or which limit was reached.
    ///
    /// Begin each key with a name of yours, as the standard asks. The page finds it
    /// in the `metadata` of the event, and of the failure of its run.
    ///
    /// ```
    /// # use forma_ag_ui::{Run, types::Event};
    /// # async fn refuse(run: Run<Vec<Event>>, wait: std::time::Duration) {
    /// let metadata = [("reports.retryAfter", wait.as_secs().into()), ("reports.limit", 5.into())];
    /// run.fail_with("That was the last report for today.", "REPORT_LIMIT", metadata).await;
    /// # }
    /// ```
    ///
    /// # Errors
    ///
    /// When the sink does not take the event.
    pub async fn fail_with(
        mut self,
        message: &'static str,
        code: &'static str,
        metadata: impl IntoIterator<Item = (&'static str, MetaValue)>,
    ) -> Result<S, RunError<S::Error>> {
        let event = if self.is_full {
            too_large(self.usage.clone())
        } else {
            Event::RunError(RunErrorEvent {
                message: message.to_owned(),
                code: Some(code.to_owned()),
                usage: self.usage.clone(),
                metadata: gathered(metadata),
                ..Default::default()
            })
        };
        self.write(event).await?;
        self.sink.take().ok_or(SequenceError::RunOver.into())
    }

    /// Sets the tokens the run has used so far, one entry for each provider and
    /// model. The last event of the run carries them, however it ends.
    ///
    /// # Errors
    ///
    /// When the schema does not describe the usage, as with a count above
    /// 2^53 - 1. The run then keeps the usage it had.
    pub fn set_usage(&mut self, usage: Vec<TokenUsage>) -> Result<(), SequenceError> {
        described(&abandoned(Some(usage.clone())))?;
        self.usage = Some(usage);
        Ok(())
    }

    /// Sets what the run returns. `RUN_FINISHED` carries it, unless the run is
    /// cancelled: that one has no result.
    pub fn set_result(&mut self, result: Value) {
        self.result = Some(result);
    }

    /// Keeps a value with the thread under a name of yours, until a later run keeps
    /// another or `null`. The next request has it in `TrustedInput::kept`.
    ///
    /// It is for what belongs to the conversation and not to the page, such as what
    /// its surfaces offer. The page never gets it. It is saved with the thread when
    /// the run ends, however it ends, and it goes when the thread goes. So nothing of
    /// a deleted conversation is left somewhere else.
    ///
    /// Keep little: it is read and saved with every run. Under one name a thread keeps at most
    /// 400,000 values, counted as a state counts them (each value is one, and a text one more
    /// for every 16 characters), and 4,194,304 bytes of JSON, nested no deeper than 64 levels.
    /// A run that keeps more ends there: its sink takes nothing after it
    /// (`ThreadSinkError::KeptTooLarge`), the page hears `RUN_ERROR` with the code
    /// `KEPT_TOO_LARGE`, and nothing of the run is saved. The thread is as the run found it,
    /// with what the page brought and marked as cut, or as `Run::save_state` saved it last.
    ///
    /// Behind `RunRequest` the sink has a thread. Any other sink keeps nothing.
    pub fn keep(&mut self, name: &str, value: Value) {
        if let Some(sink) = &mut self.sink {
            sink.keep(name, value);
        }
    }

    /// Whether an event was refused because a page would not read it any more. For
    /// `forma-a2ui`, which then takes back a surface that was being written.
    #[doc(hidden)]
    #[must_use]
    pub fn is_full(&self) -> bool {
        self.is_full
    }

    #[cfg(feature = "axum")]
    pub(crate) fn sink_mut(&mut self) -> Option<&mut S> {
        self.sink.as_mut()
    }

    async fn write(&mut self, event: Event) -> Result<(), RunError<S::Error>> {
        self.write_with(event, END).await
    }

    /// Takes an event when a page still reads `kept` after it.
    async fn write_with(&mut self, event: Event, kept: Size) -> Result<(), RunError<S::Error>> {
        self.flush().await?;
        // What a full run still takes: an activity as a whole, which puts back what the run was changing. No change of
        // one: the page may lack the change before it.
        let is_whole = matches!(event, Event::ActivitySnapshot(_));
        let kept = if self.is_full && is_whole {
            ERROR
        } else {
            kept
        };
        let size = self.size.with(&event);
        let is_error = matches!(event, Event::RunError(_));
        if !is_error && (!size.leaves(kept) || self.is_full && !is_whole) {
            self.is_full = true;
            return Err(SequenceError::RunTooLarge.into());
        }
        self.sequencer.check(&event)?;
        self.size = size;
        self.unsent = Some(event);
        self.flush().await
    }

    pub(crate) async fn flush(&mut self) -> Result<(), RunError<S::Error>> {
        if let (Some(event), Some(sink)) = (&self.unsent, &mut self.sink) {
            sink.send(event).await.map_err(RunError::Sink)?;
            self.unsent = None;
        }
        Ok(())
    }

    async fn close_open(&mut self) -> Result<(), RunError<S::Error>> {
        for event in self.sequencer.closings() {
            self.write_with(event, ERROR).await?;
        }
        Ok(())
    }

    fn finished(&mut self, outcome: RunFinishedOutcome) -> Event {
        let result = self
            .result
            .take()
            .filter(|_| !matches!(outcome, RunFinishedOutcome::Cancelled(_)));
        Event::RunFinished(RunFinishedEvent {
            thread_id: self.ids.thread_id.clone(),
            run_id: self.ids.run_id.clone(),
            result,
            outcome: Some(outcome),
            usage: self.usage.clone(),
            timestamp: None,
            raw_event: None,
            metadata: None,
        })
    }
}

fn cancelled() -> RunFinishedOutcome {
    RunFinishedOutcome::Cancelled(RunFinishedCancelledOutcome::default())
}

impl<S: Sink> Drop for Run<S> {
    fn drop(&mut self) {
        let Some(mut sink) = self.sink.take() else {
            return;
        };
        let stopped = sink.is_cancelled();
        let mut unsent = self.unsent.take();
        // The stop came before the page had this ending, so it is not the ending.
        if let (true, Some(Event::RunFinished(end))) = (stopped, &mut unsent) {
            end.outcome = Some(cancelled());
            end.result = None;
        }
        let mut last: Vec<Event> = unsent.into_iter().collect();
        if !self.sequencer.is_over() {
            if stopped {
                last.extend(self.sequencer.closings());
                last.push(self.finished(cancelled()));
            } else if self.is_full {
                last.push(too_large(self.usage.take()));
            } else {
                last.push(abandoned(self.usage.take()));
            }
        }
        if !last.is_empty() {
            sink.end(last);
        }
    }
}

/// The usual events. Each one builds an event and calls [`emit`](Run::emit), so
/// each fails as `emit` does.
#[allow(clippy::missing_errors_doc)] // said once, above
impl<S: Sink> Run<S> {
    /// Opens a step, a named phase of the run.
    pub async fn step_start(&mut self, name: impl Into<String>) -> Result<(), RunError<S::Error>> {
        self.step_start_with(name, []).await
    }

    /// Opens a step and says more of it, such as how many parts it has. The keys and
    /// values are those of [`fail_with`](Run::fail_with).
    pub async fn step_start_with(
        &mut self,
        name: impl Into<String>,
        metadata: impl IntoIterator<Item = (&'static str, MetaValue)>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::StepStarted(StepStartedEvent {
            step_name: name.into(),
            metadata: gathered(metadata),
            ..Default::default()
        }))
        .await
    }

    /// Closes a step.
    pub async fn step_finish(&mut self, name: impl Into<String>) -> Result<(), RunError<S::Error>> {
        self.step_finish_with(name, []).await
    }

    /// Closes a step and says more of it, such as how many parts were done. The keys
    /// and values are those of [`fail_with`](Run::fail_with).
    pub async fn step_finish_with(
        &mut self,
        name: impl Into<String>,
        metadata: impl IntoIterator<Item = (&'static str, MetaValue)>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::StepFinished(StepFinishedEvent {
            step_name: name.into(),
            metadata: gathered(metadata),
            ..Default::default()
        }))
        .await
    }

    /// Opens a message of the assistant's.
    pub async fn text_start(
        &mut self,
        message_id: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::TextMessageStart(TextMessageStartEvent {
            message_id: message_id.into(),
            role: Some(crate::types::TextMessageRole::Assistant),
            ..Default::default()
        }))
        .await
    }

    /// Adds text to an open message.
    pub async fn text_content(
        &mut self,
        message_id: impl Into<String>,
        delta: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::TextMessageContent(TextMessageContentEvent {
            message_id: message_id.into(),
            delta: delta.into(),
            ..Default::default()
        }))
        .await
    }

    /// Closes a message.
    pub async fn text_end(
        &mut self,
        message_id: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::TextMessageEnd(TextMessageEndEvent {
            message_id: message_id.into(),
            ..Default::default()
        }))
        .await
    }

    /// Sends a whole message of the assistant's.
    pub async fn text(
        &mut self,
        message_id: impl Into<String>,
        text: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        let message_id = message_id.into();
        self.text_start(message_id.clone()).await?;
        self.text_content(message_id.clone(), text).await?;
        self.text_end(message_id).await
    }

    /// Opens a call to a tool.
    pub async fn tool_call_start(
        &mut self,
        tool_call_id: impl Into<String>,
        tool_call_name: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::ToolCallStart(ToolCallStartEvent {
            tool_call_id: tool_call_id.into(),
            tool_call_name: tool_call_name.into(),
            ..Default::default()
        }))
        .await
    }

    /// Adds to the text of an open call's arguments.
    pub async fn tool_call_args(
        &mut self,
        tool_call_id: impl Into<String>,
        delta: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::ToolCallArgs(ToolCallArgsEvent {
            tool_call_id: tool_call_id.into(),
            delta: delta.into(),
            ..Default::default()
        }))
        .await
    }

    /// Closes a call: its arguments are complete.
    pub async fn tool_call_end(
        &mut self,
        tool_call_id: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::ToolCallEnd(ToolCallEndEvent {
            tool_call_id: tool_call_id.into(),
            ..Default::default()
        }))
        .await
    }

    /// Sends the result of a tool the server ran. The page answers its own tools.
    pub async fn tool_call_result(
        &mut self,
        message_id: impl Into<String>,
        tool_call_id: impl Into<String>,
        content: impl Into<String>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::ToolCallResult(ToolCallResultEvent {
            message_id: message_id.into(),
            tool_call_id: tool_call_id.into(),
            content: ToolCallResultEventContent::String(content.into()),
            role: None,
            timestamp: None,
            raw_event: None,
            metadata: None,
            subagent_run_id: None,
        }))
        .await
    }

    /// Replaces the state.
    pub async fn state_snapshot(&mut self, snapshot: Value) -> Result<(), RunError<S::Error>> {
        self.emit(Event::StateSnapshot(StateSnapshotEvent {
            snapshot,
            ..Default::default()
        }))
        .await
    }

    /// Changes the state.
    pub async fn state_delta(&mut self, delta: JsonPatch) -> Result<(), RunError<S::Error>> {
        self.emit(Event::StateDelta(StateDeltaEvent {
            delta,
            ..Default::default()
        }))
        .await
    }

    /// Creates or replaces an activity.
    pub async fn activity_snapshot(
        &mut self,
        message_id: impl Into<String>,
        activity_type: impl Into<String>,
        content: BTreeMap<String, Value>,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::ActivitySnapshot(ActivitySnapshotEvent {
            message_id: message_id.into(),
            activity_type: activity_type.into(),
            content,
            ..Default::default()
        }))
        .await
    }

    /// Says that the page still has an activity from an earlier run of this thread,
    /// so that [`activity_delta`](Self::activity_delta) may change it. Sends nothing.
    ///
    /// Activities stay on a page between runs, and only the application can know that
    /// this page has one: it was there for the whole earlier run, or it says so in its
    /// request. The run applies the changes to `content`, as far as they need it.
    pub fn continue_activity(
        &mut self,
        message_id: impl AsRef<str>,
        content: BTreeMap<String, Value>,
    ) {
        self.sequencer
            .continue_activity(message_id.as_ref(), content);
    }

    /// Changes the content of an activity.
    pub async fn activity_delta(
        &mut self,
        message_id: impl Into<String>,
        activity_type: impl Into<String>,
        patch: JsonPatch,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::ActivityDelta(ActivityDeltaEvent {
            message_id: message_id.into(),
            activity_type: activity_type.into(),
            patch,
            ..Default::default()
        }))
        .await
    }

    /// Sends an event of the application's own.
    pub async fn custom(
        &mut self,
        name: impl Into<String>,
        value: Value,
    ) -> Result<(), RunError<S::Error>> {
        self.emit(Event::Custom(CustomEvent {
            name: name.into(),
            value,
            ..Default::default()
        }))
        .await
    }
}
