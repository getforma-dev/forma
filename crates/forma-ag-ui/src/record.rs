//! The sink of a run on a stored thread: what goes to the page also goes into
//! the thread.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::runtime::Handle;
use tokio::task::JoinHandle;
use tokio::time::timeout;

use crate::audit::{AuditEvent, RunAudit};
use crate::channel::{ChannelError, ChannelSink};
use crate::input::MAX_ID;
use crate::limits::Lease;
use crate::run::{abandoned, Run, RunError, Sink};
use crate::sequence::SequenceError;
use crate::store::{
    keeps, keeps_under_a_name, unanswered, Entry, Origin, StoreError, Thread, ThreadStore,
};
use crate::types::{
    ActivityDeltaEvent, AssistantMessage, DeveloperMessage, Event, FunctionCall, Interrupt,
    Message, RunErrorEvent, RunFinishedEvent, RunFinishedOutcome, SystemMessage, TextMessageRole,
    TokenUsage, ToolCall, ToolCallResultEvent, ToolCallResultEventContent, ToolMessage,
    ToolMessageContent, UserMessage, UserMessageContent,
};

/// How long a run that was stopped waits for the store before it lets go of the thread.
pub(crate) const SAVE_TIME: Duration = Duration::from_secs(10);

/// The longest id a call to a page tool can have. The page names the result
/// `<id>-result`, and a message id longer than [`MAX_ID`] is refused.
const MAX_PAGE_CALL_ID: usize = MAX_ID - "-result".len();

/// The [`Sink`] behind [`RunRequest::respond`](crate::RunRequest::respond). It
/// sends each event to the page and writes the messages down.
///
/// The thread is saved and free for its next run before the page sees the end of
/// this one, because a page that ran a tool answers at once. A run that was
/// stopped or dropped is saved as far as it came: its text is kept, and a call
/// whose arguments were not whole is left out. If the thread cannot be saved, the
/// run ends with `RUN_ERROR` and the code `THREAD_NOT_SAVED`, however it would
/// have ended.
///
/// A run that ends with questions leaves them with the thread, and the
/// [`RunRequest`](crate::RunRequest) of the next one judges the answers. What
/// [`Run::interrupt`](crate::Run::interrupt) gives back is not needed then.
///
/// The application hears why from the ending it called. Nobody hears it of a run
/// that was stopped or dropped, so the store has to log its own failures.
///
/// A save that has begun goes on when the ending that waits for it is dropped, as
/// by a timeout of yours. The page then hears of the end when the thread is saved.
///
/// One request is one run: after its end, the sink takes nothing more. Nor does it after a save in the middle
/// of the run ([`Run::save_state`]) that failed: a page is not shown what is not kept. And not after
/// [`Run::keep`](crate::Run::keep) was given more than a thread keeps under one name: that run ends with the code
/// `KEPT_TOO_LARGE`, and nothing of it is saved.
#[derive(Debug)]
pub struct ThreadSink {
    /// `None` once `end` gave it away.
    page: Option<ChannelSink>,
    /// `None` once the thread is saved.
    open: Option<Open>,
    /// A save in the middle of the run that nobody waits for any more. The next save goes after it.
    midway: Option<Saving>,
    /// The save of the end, once it has begun. It has a task of its own, so that
    /// a write that is dropped does not leave open whether the store has it.
    saving: Option<(Saving, Vec<AuditEvent>)>,
    not_saved: bool,
    /// The name under which the run kept more than a thread keeps.
    over: Option<String>,
    /// While the page is given what the thread has, there is nothing to write down.
    pub(crate) is_restating: bool,
}

/// Why a [`ThreadSink`] took no event.
#[derive(Debug)]
#[non_exhaustive]
pub enum ThreadSinkError {
    /// The page cannot be reached.
    Page(ChannelError),
    /// The thread already holds a message, an activity or a call with this id, or has raised an
    /// interrupt with it. An id is never used twice on a thread. End the run.
    IdUsed {
        /// The id.
        id: String,
    },
    /// The call is to a tool the page runs, and an earlier run made it. Only the
    /// page answers it, once. End the run.
    PageToolAnswered {
        /// The id of the call.
        id: String,
    },
    /// The call is to a tool the page runs, and its id is longer than 249 bytes.
    /// The page would run the tool, and its result would be refused, because the
    /// page names the result after the call. End the run, and give calls shorter ids.
    CallIdTooLong {
        /// The tool.
        tool: String,
    },
    /// The thread could not be saved, or it was deleted while the run was open.
    NotSaved(StoreError),
    /// Whose the state is decides how it is kept, and this was the other way. The state of a server
    /// ([`RunEndpoint::state_from_thread`](crate::RunEndpoint::state_from_thread)) goes to no page, so a run sends
    /// no `STATE_SNAPSHOT` and no `STATE_DELTA`, and saves it with [`Run::save_state`]. The state of a page is
    /// sent as these events. End the run.
    WhoseState {
        /// Whether it is the server's.
        is_servers: bool,
    },
    /// [`Run::keep`](crate::Run::keep) was given more under this name than a thread keeps under one: more than
    /// 400,000 values as a state counts them, more than 4,194,304 bytes of JSON, or a value nested deeper than 64
    /// levels. The run takes nothing more and ends with the code `KEPT_TOO_LARGE`. Nothing of it is saved: the
    /// thread is as the run found it, or as it saved it last. End the run, and keep less.
    KeptTooLarge {
        /// The name.
        name: String,
    },
    /// The run is over, or its thread could not be saved a moment ago.
    Over,
}

impl fmt::Display for ThreadSinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Page(error) => error.fmt(f),
            Self::IdUsed { id } => write!(f, "the thread already holds the id `{id}`"),
            Self::PageToolAnswered { id } => {
                write!(f, "the page runs the tool of call `{id}`, and answers it")
            }
            Self::CallIdTooLong { tool } => write!(
                f,
                "the page runs `{tool}`, and the id of a call to it has at most {MAX_PAGE_CALL_ID} bytes"
            ),
            Self::NotSaved(error) => write!(f, "the thread was not saved: {error}"),
            Self::WhoseState { is_servers: true } => f.write_str("the state of this thread is the server's and goes to no page: save it with `Run::save_state`"),
            Self::WhoseState { is_servers: false } => f.write_str("the state of this thread is the page's: send it as an event, or make it the server's with `RunEndpoint::state_from_thread`"),
            Self::KeptTooLarge { name } => write!(
                f,
                "the run kept more under `{name}` than a thread keeps under one name, so nothing of the run is saved"
            ),
            Self::Over => f.write_str("the run is over, and one request is one run"),
        }
    }
}

impl std::error::Error for ThreadSinkError {}

/// A thread with an open run.
#[derive(Debug)]
pub(crate) struct Open {
    pub(crate) record: Record,
    pub(crate) place: Place,
    /// Dropped when the thread is saved.
    pub(crate) lease: Lease,
    /// `None` without an audit log, and for a run that only asks again.
    pub(crate) audit: Option<RunAudit>,
    /// Whether the state is the server's, which no event carries.
    pub(crate) state_is_servers: bool,
    /// Whether the thread was given something since it was saved last that a page may not see before it is saved.
    pub(crate) is_unsaved: bool,
    /// What goes into the thread with the next event of its activity: see [`Run::note_activity`].
    pub(crate) noted: Option<ActivityDeltaEvent>,
}

impl Open {
    /// Why the thread cannot take this event.
    fn refuses(&self, event: &Event) -> Option<ThreadSinkError> {
        let is_state = matches!(event, Event::StateSnapshot(_) | Event::StateDelta(_));
        if is_state && self.state_is_servers {
            return Some(ThreadSinkError::WhoseState { is_servers: true });
        }
        self.record.refuses(event)
    }

    /// Takes an event that the page has, or will have with the end.
    fn take(&mut self, event: &Event) {
        let about = match event {
            Event::ActivitySnapshot(event) => Some(&event.message_id),
            Event::ActivityDelta(event) => Some(&event.message_id),
            _ => None,
        };
        let is_about = |noted: &mut ActivityDeltaEvent| Some(&noted.message_id) == about;
        if let Some(noted) = self.noted.take_if(is_about) {
            self.record.thread.change_activity(&noted);
        }
        self.record.take(event);
        if let (Some(audit), Event::ToolCallResult(result)) = (&self.audit, event) {
            audit.answered(&self.record.thread, &result.tool_call_id, &result.content);
        }
    }

    /// What to put on record once the thread is saved with this end.
    fn ending(&self, end: &Event, page: &ChannelSink) -> Vec<AuditEvent> {
        self.audit.as_ref().map_or_else(Vec::new, |audit| {
            audit.ending(end, page.stopped_by(), self.record.open_calls())
        })
    }
}

fn write(audit: Option<&RunAudit>, events: Vec<AuditEvent>) {
    if let Some(audit) = audit {
        events.into_iter().for_each(|event| audit.write(event));
    }
}

/// Where the thread is saved.
#[derive(Clone)]
pub(crate) struct Place {
    pub(crate) store: Arc<dyn ThreadStore>,
    pub(crate) owner: String,
    pub(crate) thread_id: String,
    pub(crate) revision: u64,
}

impl fmt::Debug for Place {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Place")
            .field("thread_id", &self.thread_id)
            .field("revision", &self.revision)
            .finish_non_exhaustive()
    }
}

/// Gives the new revision of the thread.
type Saving = JoinHandle<Result<u64, StoreError>>;

impl Place {
    /// Saves the thread, after a save that is still under way: over the revision which that one gives.
    fn save(&self, first: Option<Saving>, thread: Thread, runtime: &Handle) -> Saving {
        let mut place = self.clone();
        runtime.spawn(async move {
            if let Some(mut first) = first {
                place.revision = saved(&mut first).await?;
            }
            place
                .store
                .save(
                    &place.owner,
                    &place.thread_id,
                    Some(place.revision),
                    &thread,
                )
                .await
        })
    }
}

/// Waits for a save. A store that panics has failed.
async fn saved(saving: &mut Saving) -> Result<u64, StoreError> {
    let done = saving.await;
    done.unwrap_or_else(|error| Err(StoreError::Failed(Box::new(error))))
}

impl ThreadSink {
    /// An error once the run kept more than a thread keeps under one name.
    fn within_the_cap(&self) -> Result<(), ThreadSinkError> {
        let name = self.over.clone();
        name.map_or(Ok(()), |name| Err(ThreadSinkError::KeptTooLarge { name }))
    }

    pub(crate) fn new(page: ChannelSink, open: Open) -> Self {
        Self {
            page: Some(page),
            open: Some(open),
            midway: None,
            saving: None,
            not_saved: false,
            over: None,
            is_restating: true,
        }
    }

    /// Saves the thread as it is saved when a run is cut here, with this state. Nothing is written when the store
    /// has all of it already.
    ///
    /// When this is dropped while it waits, the save goes on, and the next one goes after it.
    async fn save(&mut self, state: Value) -> Result<(), ThreadSinkError> {
        self.within_the_cap()?;
        let Some(open) = self.open.as_mut().filter(|_| !self.not_saved) else {
            return Err(ThreadSinkError::Over);
        };
        if !open.state_is_servers {
            return Err(ThreadSinkError::WhoseState { is_servers: false });
        }
        if !open.is_unsaved && open.record.thread.state() == Some(&state) {
            return Ok(());
        }
        open.is_unsaved = true;
        open.record.thread.set_state(state);
        let thread = open.record.finished(&abandoned(None));
        let first = self.midway.take();
        let saving = open.place.save(first, thread, &Handle::current());
        let result = saved(self.midway.insert(saving)).await;
        self.midway = None;
        match result {
            Ok(revision) => {
                open.place.revision = revision;
                open.is_unsaved = false;
                Ok(())
            }
            Err(error) => {
                self.not_saved = true;
                Err(ThreadSinkError::NotSaved(error))
            }
        }
    }
}

impl Run<ThreadSink> {
    /// Saves the state of the thread now, in the middle of the run, with all that the run has kept and said so far.
    /// For a state that is the server's ([`RunEndpoint::state_from_thread`](crate::RunEndpoint::state_from_thread)).
    /// Call it before you send what shows the state: a page then never shows what the store does not have.
    ///
    /// **No page gets the state**, not here and not with a replay. What a page has to know, send it in an event of
    /// your own, such as an activity or a custom event.
    ///
    /// Until the run has ended, the thread is saved as one that was cut ([`Thread::is_cut`]). Nothing is written when
    /// the store has all of it already.
    ///
    /// # Errors
    ///
    /// [`SequenceError::StateTooLarge`] for a state that a thread does not keep: more than 100,000 values, or more
    /// than 1 MiB of JSON. Nothing has changed then. [`ThreadSinkError::NotSaved`] when the store fails. The run then
    /// takes nothing more, and ends with `THREAD_NOT_SAVED`.
    pub async fn save_state(&mut self, mut state: Value) -> Result<(), RunError<ThreadSinkError>> {
        if !keeps(&mut state) {
            return Err(SequenceError::StateTooLarge.into());
        }
        self.flush().await?;
        let sink = self.sink_mut().ok_or(SequenceError::RunOver)?;
        sink.save(state).await.map_err(RunError::Sink)
    }

    /// Writes a change of an activity into the thread and sends nothing, because it says what the page of this request
    /// has already. An activity that the thread does not have stays unknown.
    ///
    /// The change is the page's word. With `waits` an event of the same activity comes, which has the last word on it. So
    /// the change goes in together with that event, just before it, and stays out where the event does not go out: the page
    /// has gone, or the run may send no more. For `forma-a2ui`.
    #[doc(hidden)]
    pub fn note_activity(&mut self, change: ActivityDeltaEvent, waits: bool) {
        if let Some(open) = self.sink_mut().and_then(|sink| sink.open.as_mut()) {
            if waits {
                open.noted = Some(change);
            } else {
                open.record.thread.change_activity(&change);
            }
        }
    }
}

impl Sink for ThreadSink {
    type Error = ThreadSinkError;

    async fn send(&mut self, event: &Event) -> Result<(), ThreadSinkError> {
        if self.not_saved {
            return Err(ThreadSinkError::Over);
        }
        self.within_the_cap()?;
        if let (Some(open), Some(page)) = (&self.open, &self.page) {
            if let Some(error) = open.refuses(event) {
                return Err(error);
            }
            if ends(event) {
                // This may be dropped while it waits. `end` then waits in its place.
                let (saving, _) = self.saving.get_or_insert_with(|| {
                    let thread = open.record.finished(event);
                    let first = self.midway.take();
                    let saving = open.place.save(first, thread, &Handle::current());
                    (saving, open.ending(event, page))
                });
                let result = saved(saving).await;
                let ending = self.saving.take().map(|(_, ending)| ending);
                if let Err(error) = result {
                    self.not_saved = true;
                    return Err(ThreadSinkError::NotSaved(error));
                }
                // Before the lease goes: the next run of the thread begins after this.
                write(open.audit.as_ref(), ending.unwrap_or_default());
                self.open = None;
            }
        } else if !ends(event) {
            return Err(ThreadSinkError::Over);
        }
        let page = self.page.as_mut().ok_or(ThreadSinkError::Over)?;
        page.send(event).await.map_err(ThreadSinkError::Page)?;
        if let Some(open) = self.open.as_mut().filter(|_| !self.is_restating) {
            open.take(event);
        }
        Ok(())
    }

    fn keep(&mut self, name: &str, value: Value) {
        if self.over.is_some() {
            return;
        }
        if let Some(open) = &mut self.open {
            // What a later field adds to a value cannot grow a thread without end. The run ends, because what it
            // sends after this would say something that the thread does not have.
            if !keeps_under_a_name(&value) {
                self.over = Some(name.to_owned());
                return;
            }
            let thread = &mut open.record.thread;
            open.is_unsaved |= thread.kept(name) != Some(&value).filter(|value| !value.is_null());
            thread.keep(name, value);
        }
    }

    fn end(&mut self, mut last: Vec<Event>) {
        let Some(mut page) = self.page.take() else {
            return;
        };
        let Some(mut open) = self.open.take() else {
            // The end of the run that is saved, if the page does not have it.
            last.retain(ends);
            last.truncate(1);
            return page.end(last);
        };
        let usage = usage_of(&last);
        if self.over.is_some() {
            // Nothing of the run is saved, so the store has the thread as the run found it, or as the run saved it
            // last, and as one whose run was cut: the next request of a page brings it what the thread has.
            let end = kept_too_large(usage);
            write(open.audit.as_ref(), open.ending(&end, &page));
            drop(open);
            return page.end(vec![end]);
        }
        let runtime = Handle::try_current();
        let (false, Ok(runtime)) = (self.not_saved, runtime) else {
            // Refused by the store, or nothing can wait for it. What was not sent before is not sent now: it is
            // not kept either.
            let end = not_saved(usage);
            write(open.audit.as_ref(), open.ending(&end, &page));
            drop(open);
            return page.end(vec![end]);
        };
        let (mut saving, ending) = match self.saving.take() {
            Some(begun) => {
                last.retain(ends);
                last.truncate(1);
                begun
            }
            None => {
                let mut on_record = None;
                if last.iter().any(|event| open.refuses(event).is_some()) {
                    // The refused event, and what would have closed it.
                    last = vec![abandoned(None)];
                    // The page is not told what it cost.
                    on_record = Some(abandoned(usage.clone()));
                }
                for event in &last {
                    open.take(event);
                }
                let Some(end) = last.last() else {
                    return;
                };
                let ending = open.ending(on_record.as_ref().unwrap_or(end), &page);
                let thread = open.record.finished(end);
                let first = self.midway.take();
                (open.place.save(first, thread, &runtime), ending)
            }
        };
        let failed = open.ending(&not_saved(usage), &page);
        let Open { lease, audit, .. } = open;
        // A drop cannot wait, so a task does. The page hears of the end after it.
        runtime.spawn(async move {
            let result = timeout(SAVE_TIME, saved(&mut saving)).await;
            saving.abort();
            let is_saved = matches!(result, Ok(Ok(_)));
            write(audit.as_ref(), if is_saved { ending } else { failed });
            drop(lease);
            if !is_saved {
                let usage = usage_of(&last);
                last = replace_end(last, not_saved(usage));
            }
            page.end(last);
        });
    }

    fn is_cancelled(&self) -> bool {
        self.page.as_ref().is_some_and(Sink::is_cancelled)
    }
}

fn ends(event: &Event) -> bool {
    matches!(event, Event::RunFinished(_) | Event::RunError(_))
}

fn takes_text(message: &Message) -> bool {
    match message {
        Message::Developer(_) | Message::System(_) | Message::Assistant(_) => true,
        Message::User(message) => matches!(message.content, UserMessageContent::String(_)),
        _ => false,
    }
}

/// What the run stops to ask, if this is an end that asks.
fn asks(event: &Event) -> Option<&[Interrupt]> {
    match event {
        Event::RunFinished(RunFinishedEvent {
            outcome: Some(RunFinishedOutcome::Interrupt(outcome)),
            ..
        }) => Some(&outcome.interrupts),
        _ => None,
    }
}

/// The end of a run whose thread is not saved. It keeps the usage.
fn not_saved(usage: Option<Vec<TokenUsage>>) -> Event {
    Event::RunError(RunErrorEvent {
        message: "The conversation could not be saved.".to_owned(),
        code: Some("THREAD_NOT_SAVED".to_owned()),
        usage,
        ..Default::default()
    })
}

/// The end of a run that kept more under one name than a thread keeps. It keeps the usage.
fn kept_too_large(usage: Option<Vec<TokenUsage>>) -> Event {
    Event::RunError(RunErrorEvent {
        message: "More was kept than a conversation holds, so the answer was not saved.".to_owned(),
        code: Some("KEPT_TOO_LARGE".to_owned()),
        usage,
        ..Default::default()
    })
}

fn usage_of(last: &[Event]) -> Option<Vec<TokenUsage>> {
    match last.last()? {
        Event::RunFinished(end) => end.usage.clone(),
        Event::RunError(end) => end.usage.clone(),
        _ => None,
    }
}

fn replace_end(mut last: Vec<Event>, end: Event) -> Vec<Event> {
    last.pop();
    last.push(end);
    last
}

/// The messages of a run, put together from its events the way the page does it.
#[derive(Debug)]
pub(crate) struct Record {
    thread: Thread,
    /// The ids the thread held before this run.
    before: BTreeSet<String>,
    page_tools: BTreeSet<String>,
    /// The page tools called in this run: the call and the tool.
    called: Vec<(String, String)>,
    /// Whether an activity was sent whole.
    painted: bool,
    /// What each agent is sending in chunks: a call or a message, and its id.
    chunks: BTreeMap<Option<String>, (bool, String)>,
}

impl Record {
    pub(crate) fn new(thread: Thread, page_tools: &[String]) -> Self {
        Self {
            before: thread.ids().map(str::to_owned).collect(),
            thread,
            page_tools: page_tools.iter().cloned().collect(),
            called: Vec::new(),
            painted: false,
            chunks: BTreeMap::new(),
        }
    }

    /// The thread with all that the events said, as a page holds it.
    #[cfg(feature = "testing")]
    pub(crate) fn into_thread(self) -> Thread {
        self.thread
    }

    /// Why the thread cannot take this event.
    fn refuses(&self, event: &Event) -> Option<ThreadSinkError> {
        if let Event::ToolCallResult(event) = event {
            // The guard of the run knows the calls of this run only.
            let id = event.tool_call_id.clone();
            let from_the_page = |entry: &Entry| {
                entry.origin == Origin::Page
                    && matches!(&entry.message, Message::Tool(result) if result.tool_call_id == id)
            };
            if self.thread.waiting_tool(&id).is_some()
                || self.thread.entries().iter().any(from_the_page)
            {
                return Some(ThreadSinkError::PageToolAnswered { id });
            }
        }
        let page_call = match event {
            Event::ToolCallStart(event) => Some((&event.tool_call_id, &event.tool_call_name)),
            Event::ToolCallChunk(event) => event
                .tool_call_id
                .as_ref()
                .zip(event.tool_call_name.as_ref()),
            _ => None,
        };
        if let Some((id, tool)) = page_call {
            if id.len() > MAX_PAGE_CALL_ID && self.page_tools.contains(tool) {
                return Some(ThreadSinkError::CallIdTooLong { tool: tool.clone() });
            }
        }
        // An id is used once.
        if let Some(interrupts) = asks(event) {
            let known = interrupts.iter().find(|each| !self.thread.may_ask(each))?;
            let id = known.id.clone();
            return Some(ThreadSinkError::IdUsed { id });
        }
        let text = match event {
            Event::TextMessageStart(event) => Some(&event.message_id),
            Event::TextMessageContent(event) => Some(&event.message_id),
            Event::TextMessageChunk(event) => event.message_id.as_ref(),
            _ => None,
        };
        // A page adds text to a message that has some, and to no other one.
        let has_no_text = |id: &&String| {
            let known = self.thread.message(id);
            known.is_some_and(|message| !takes_text(message))
        };
        if let Some(id) = text.filter(has_no_text) {
            return Some(ThreadSinkError::IdUsed { id: id.clone() });
        }
        let id = match event {
            Event::TextMessageStart(event) => Some(&event.message_id),
            Event::TextMessageChunk(event) => event.message_id.as_ref(),
            Event::ToolCallStart(event) => Some(&event.tool_call_id),
            Event::ToolCallChunk(event) => event.tool_call_id.as_ref(),
            Event::ToolCallResult(event) => Some(&event.message_id),
            // An activity may be sent again, but not in the place of another message.
            Event::ActivitySnapshot(event) => {
                let id = &event.message_id;
                let is_said = self.thread.message(id).is_some();
                return is_said.then(|| ThreadSinkError::IdUsed { id: id.clone() });
            }
            _ => None,
        };
        let is_used = |id: &&String| self.before.contains(*id) || self.thread.has_activity(id);
        let id = id.filter(is_used).cloned()?;
        Some(ThreadSinkError::IdUsed { id })
    }

    /// The calls of this run that have no result: each one's id, its tool, and whether
    /// the page runs it.
    fn open_calls(&self) -> impl Iterator<Item = (&str, &str, bool)> {
        let calls = unanswered(self.thread.entries());
        let new = calls.filter(|call| !self.before.contains(&call.id));
        new.map(|call| {
            let name = call.function.name.as_str();
            (call.id.as_str(), name, self.page_tools.contains(name))
        })
    }

    pub(crate) fn take(&mut self, event: &Event) {
        match event {
            Event::TextMessageStart(event) => self.open_text(
                &event.message_id,
                event.role.as_ref(),
                event.name.as_ref(),
                event.subagent_run_id.as_ref(),
            ),
            Event::TextMessageContent(event) => self.add_text(&event.message_id, &event.delta),
            Event::TextMessageChunk(event) => {
                let agent = &event.subagent_run_id;
                if let Some(id) = &event.message_id {
                    self.chunks.insert(agent.clone(), (false, id.clone()));
                    let (role, name) = (event.role.as_ref(), event.name.as_ref());
                    self.open_text(id, role, name, agent.as_ref());
                }
                if let (Some((false, id)), Some(delta)) = (self.chunks.get(agent), &event.delta) {
                    self.add_text(&id.clone(), delta);
                }
            }
            Event::ToolCallStart(event) => self.open_call(
                &event.tool_call_id,
                &event.tool_call_name,
                event.parent_message_id.as_ref(),
                event.subagent_run_id.as_ref(),
            ),
            Event::ToolCallArgs(event) => self.add_arguments(&event.tool_call_id, &event.delta),
            Event::ToolCallChunk(event) => {
                let agent = &event.subagent_run_id;
                if let Some(id) = &event.tool_call_id {
                    self.chunks.insert(agent.clone(), (true, id.clone()));
                    let name = event.tool_call_name.as_deref().unwrap_or_default();
                    let parent = event.parent_message_id.as_ref();
                    self.open_call(id, name, parent, agent.as_ref());
                }
                if let (Some((true, id)), Some(delta)) = (self.chunks.get(agent), &event.delta) {
                    self.add_arguments(&id.clone(), delta);
                }
            }
            Event::ToolCallResult(event) => self.answer(event),
            Event::MessagesSnapshot(event) => {
                let mut messages = event.messages.iter();
                self.painted |= messages.any(|message| matches!(message, Message::Activity(_)));
                self.thread.replace(&event.messages);
            }
            Event::StateSnapshot(event) => self.thread.set_state(event.snapshot.clone()),
            Event::StateDelta(event) => self.thread.change_state(event),
            Event::ActivitySnapshot(event) => {
                self.painted = true;
                self.thread.paint(event);
            }
            Event::ActivityDelta(event) => self.thread.change_activity(event),
            _ => {}
        }
    }

    /// As the page does it: a call is answered once, so the first answer stands, and no result takes the place
    /// of what somebody said or of the answer to another call.
    fn answer(&mut self, event: &ToolCallResultEvent) {
        let content = match event.content.clone() {
            ToolCallResultEventContent::String(text) => ToolMessageContent::String(text),
            ToolCallResultEventContent::Array(parts) => ToolMessageContent::Array(parts),
        };
        let result = Message::Tool(ToolMessage {
            id: event.message_id.clone(),
            content,
            tool_call_id: event.tool_call_id.clone(),
            error: None,
            encrypted_value: None,
            metadata: None,
            subagent_run_id: event.subagent_run_id.clone(),
        });
        let mut messages = self.thread.entries().iter().map(|entry| &entry.message);
        let answer = messages.find_map(|message| match message {
            Message::Tool(known) if known.tool_call_id == event.tool_call_id => Some(&known.id),
            _ => None,
        });
        let is_again = answer.map(|id| *id == event.message_id);
        match (is_again, self.thread.message_mut(&event.message_id)) {
            (None, None) => self.thread.say(result),
            (Some(true), Some(known)) => *known = result,
            _ => {}
        }
    }

    fn open_text(
        &mut self,
        id: &str,
        role: Option<&TextMessageRole>,
        name: Option<&String>,
        agent: Option<&String>,
    ) {
        if self.thread.message(id).is_some() {
            return; // opened again: its text goes on
        }
        let (id, name, subagent_run_id) = (id.to_owned(), name.cloned(), agent.cloned());
        self.thread.say(match role {
            Some(TextMessageRole::Developer) => Message::Developer(DeveloperMessage {
                id,
                name,
                subagent_run_id,
                ..Default::default()
            }),
            Some(TextMessageRole::System) => Message::System(SystemMessage {
                id,
                name,
                subagent_run_id,
                ..Default::default()
            }),
            Some(TextMessageRole::User) => Message::User(UserMessage {
                id,
                name,
                subagent_run_id,
                content: UserMessageContent::String(String::new()),
                encrypted_value: None,
                metadata: None,
            }),
            _ => Message::Assistant(AssistantMessage {
                id,
                name,
                subagent_run_id,
                ..Default::default()
            }),
        });
    }

    fn add_text(&mut self, id: &str, delta: &str) {
        match self.thread.message_mut(id) {
            Some(Message::Developer(message)) => message.content.push_str(delta),
            Some(Message::System(message)) => message.content.push_str(delta),
            Some(Message::User(UserMessage {
                content: UserMessageContent::String(text),
                ..
            })) => text.push_str(delta),
            Some(Message::Assistant(message)) => message
                .content
                .get_or_insert_with(String::new)
                .push_str(delta),
            _ => {}
        }
    }

    /// A call goes on the message it names. Without one, or if that is no message
    /// of the assistant's, it gets a message of its own, with the id of the call.
    fn open_call(&mut self, id: &str, name: &str, parent: Option<&String>, agent: Option<&String>) {
        if self.thread.call_mut(id).is_some() {
            return; // opened again: its arguments go on
        }
        let mut holder = parent.map_or(id, String::as_str);
        if self.thread.has_activity(holder)
            || matches!(self.thread.message(holder), Some(message) if !matches!(message, Message::Assistant(_)))
        {
            holder = id;
        }
        if self.thread.message(holder).is_none() {
            self.thread.say(Message::Assistant(AssistantMessage {
                id: holder.to_owned(),
                subagent_run_id: agent.cloned(),
                ..Default::default()
            }));
        }
        if let Some(Message::Assistant(message)) = self.thread.message_mut(holder) {
            message
                .tool_calls
                .get_or_insert_with(Vec::new)
                .push(ToolCall {
                    id: id.to_owned(),
                    function: FunctionCall {
                        name: name.to_owned(),
                        arguments: String::new(),
                    },
                    ..Default::default()
                });
        }
        if self.page_tools.contains(name) {
            self.called.push((id.to_owned(), name.to_owned()));
        }
    }

    fn add_arguments(&mut self, id: &str, delta: &str) {
        if let Some(call) = self.thread.call_mut(id) {
            call.function.arguments.push_str(delta);
        }
    }

    /// The thread as it is saved after a run with this last event.
    fn finished(&self, end: &Event) -> Thread {
        let in_order = matches!(end, Event::RunFinished(end)
            if !matches!(end.outcome, Some(RunFinishedOutcome::Cancelled(_))));
        let mut thread = self.thread.clone();
        thread.finish(in_order, self.painted, self.called.clone(), &self.before);
        if let Some(interrupts) = asks(end) {
            thread.ask(interrupts);
        }
        thread
    }
}
