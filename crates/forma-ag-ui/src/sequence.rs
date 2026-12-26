//! The ordering rules of AG-UI 1.0 that types cannot carry.

use std::collections::{BTreeMap, BTreeSet};
use std::{fmt, io};

use serde_json::Value;

use crate::check::check;
use crate::interrupt::has_readable_expiry;
use crate::patch::{self, PatchError, MAX_STATE};
use crate::schema::{EVENT, SCHEMA};
use crate::sse::write_json;
use crate::types::{
    Event, JsonPatchOperation, RunFinishedEvent, RunFinishedOutcome, RunStartedEvent,
    StepFinishedEvent, TextMessageEndEvent, ToolCallEndEvent,
};
use crate::PROTOCOL_VERSION;

/// Checks a stream event by event, before it is sent.
///
/// [`Run`](crate::Run) holds one and asks it about every event. Use it alone to
/// check events that come from somewhere else. It keeps a copy of the state and
/// of each activity, because a change is only legal against a value the page has.
///
/// It is stricter than the standard in six places, each to rule out a stream
/// whose reading is in doubt:
///
/// - A change that does not apply is refused. The page would skip it and go on
///   with another value than the agent.
/// - A state of more than 100,000 values is refused, with one more for every 16
///   characters of a text. `@getforma/ag-ui` takes no larger one, because the page
///   sends it back with every request.
/// - An item keeps the form it was first sent in, chunks or explicit events,
///   also when it is reopened.
/// - A chunk without an id continues the main run's stream, or that of the
///   subagent it names. It never means "the only subagent that is talking".
/// - The `expiresAt` of an interrupt is an RFC 3339 time. With any other text,
///   the page and the server could disagree on when it ends.
/// - Reasoning events and the subagent lifecycle are refused until the crate
///   checks their order (FORMA-522). `subagentRunId` on other events is checked.
#[derive(Debug, Default)]
pub struct Sequencer {
    phase: Phase,
    page_tools: BTreeSet<String>,
    thread_id: String,
    run_id: String,
    /// What must be closed before the run finishes, the oldest first.
    open: Vec<Open>,
    /// Every message and call the page has, open or closed, by id.
    messages: BTreeMap<String, Item>,
    calls: BTreeMap<String, Item>,
    /// The item each agent is sending in chunks. The reader closes it.
    chunks: BTreeMap<Owner, (Kind, String)>,
    /// The calls of this run, in the order they were made.
    made: Vec<String>,
    answered: BTreeSet<String>,
    state: Option<Value>,
    /// The state is no larger than this. It is counted again only when that could matter.
    state_size: usize,
    activities: BTreeMap<String, Activity>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
enum Phase {
    #[default]
    Before,
    Running,
    Finished,
    Failed,
}

/// The subagent an event belongs to, or `None` for the main run.
type Owner = Option<String>;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Message,
    Call,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Message => "message",
            Self::Call => "tool call",
        }
    }

    fn id_field(self) -> &'static str {
        match self {
            Self::Message => "messageId",
            Self::Call => "toolCallId",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Open {
    Item(Kind, String),
    Step(Owner, String),
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Form {
    Explicit,
    Chunks,
}

/// What the opener of a message or a call said about it.
#[derive(Debug)]
struct Item {
    owner: Owner,
    fields: [(&'static str, Option<String>); 2],
    /// Not known for an item that came in a snapshot.
    form: Option<Form>,
}

#[derive(Debug)]
struct Activity {
    owner: Owner,
    content: Value,
}

/// The rule an event would have broken. The event was not sent.
///
/// It names ids and fields for the developer. Never send its text to a page:
/// end the run with [`Run::fail`](crate::Run::fail) and a sentence of your own.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum SequenceError {
    /// The event is not one the AG-UI 1.0 schema describes.
    NotDescribed {
        /// Where the difference is, as a JSON Pointer into the event.
        path: String,
        /// What the schema has there.
        expected: String,
    },
    /// The event or the state is nested deeper than [`MAX_DEPTH`](crate::check::MAX_DEPTH).
    TooDeep,
    /// Reasoning and subagent lifecycle events, whose order is not checked yet.
    Unsupported,
    /// A stream begins with `RUN_STARTED` or `RUN_ERROR`.
    NotStarted,
    /// A run is closed before the next one starts.
    StillRunning,
    /// Nothing follows the end of a run but `RUN_STARTED`, or `RUN_ERROR` after `RUN_FINISHED`.
    RunOver,
    /// `RUN_STARTED`, `RUN_FINISHED` and `RUN_ERROR` are written by `start`, `finish` and `fail`.
    RunEvent,
    /// A page would not read the run to its end: see [`Run`](crate::Run#how-much-a-run-may-send).
    /// End the run. However you do, the page hears `RUN_TOO_LARGE`.
    RunTooLarge,
    /// `RUN_STARTED` declares the version this crate speaks.
    Version,
    /// `RUN_FINISHED` carries the thread id and the run id of `RUN_STARTED`.
    OtherRun,
    /// An open item is not opened again.
    AlreadyOpen {
        /// `message`, `tool call` or `step`.
        kind: &'static str,
        /// The id, or the name of a step.
        id: String,
    },
    /// Only an open item is continued or closed.
    NotOpen {
        /// `message`, `tool call` or `step`.
        kind: &'static str,
        /// The id, or the name of a step.
        id: String,
    },
    /// Everything that was opened is closed before `RUN_FINISHED`.
    LeftOpen {
        /// `message`, `tool call` or `step`.
        kind: &'static str,
        /// The id, or the name of a step.
        id: String,
    },
    /// What the opener said about an item stays true for all its events.
    Contradicts {
        /// The id of the item.
        id: String,
        /// The field that differs.
        field: &'static str,
    },
    /// One item is sent in chunks or as explicit events, never both.
    MixedForms {
        /// The id of the item.
        id: String,
    },
    /// The first chunk of an item carries what opening it needs.
    FirstChunk {
        /// The field that is missing.
        missing: &'static str,
    },
    /// A state change needs the state of the request, or a snapshot sent before.
    NoState,
    /// The state would have more than 100,000 values, with one more for every 16
    /// characters of a text. A page refuses it. Send only what the page needs.
    StateTooLarge,
    /// An activity change needs a snapshot of that activity, sent before. For one of
    /// an earlier run see [`Sequencer::continue_activity`].
    NoActivity {
        /// The message id of the activity.
        id: String,
    },
    /// A change applies to the value the page has.
    PatchDoesNotApply {
        /// Which operation of the patch.
        operation: usize,
        /// Why not.
        reason: &'static str,
    },
    /// The content of an activity stays an object.
    ActivityNotAnObject {
        /// The message id of the activity.
        id: String,
    },
    /// The page answers a call to its own tool, in the next request.
    PageToolAnswered {
        /// The id of the call.
        id: String,
    },
    /// A run that waits for a page tool is complete, not interrupted.
    PageToolInterrupted {
        /// The id of the call.
        id: String,
    },
    /// Two interrupts of the run have one id, so an answer could mean either.
    RepeatedInterrupt {
        /// The id.
        id: String,
    },
    /// `expiresAt` is not an RFC 3339 time.
    InterruptExpiry {
        /// The id of the interrupt.
        id: String,
    },
    /// `pendingToolCallIds` holds the calls without a result, all of them, in order.
    PendingCalls {
        /// What the list has to be.
        expected: Vec<String>,
    },
}

impl fmt::Display for SequenceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotDescribed { path, expected } => {
                write!(f, "the schema does not describe the event at `{path}`")?;
                if expected.is_empty() {
                    Ok(())
                } else {
                    write!(f, ": it has {expected}")
                }
            }
            Self::TooDeep => write!(f, "a value is nested deeper than {} levels", crate::check::MAX_DEPTH),
            Self::Unsupported => f.write_str("reasoning events and the subagent lifecycle are not supported yet"),
            Self::NotStarted => f.write_str("a stream begins with RUN_STARTED or RUN_ERROR"),
            Self::StillRunning => f.write_str("a run ends before the next one starts"),
            Self::RunOver => f.write_str("the run is over: only RUN_STARTED may follow, or RUN_ERROR after RUN_FINISHED"),
            Self::RunEvent => f.write_str("RUN_STARTED, RUN_FINISHED and RUN_ERROR are written by `start`, `finish` and `fail`"),
            Self::RunTooLarge => f.write_str("the run has sent as much as a page reads of one response"),
            Self::Version => write!(f, "RUN_STARTED declares protocol version {PROTOCOL_VERSION}"),
            Self::OtherRun => f.write_str("RUN_FINISHED carries the ids of its RUN_STARTED"),
            Self::AlreadyOpen { kind, id } => write!(f, "the {kind} `{id}` is already open"),
            Self::NotOpen { kind, id } => write!(f, "the {kind} `{id}` is not open"),
            Self::LeftOpen { kind, id } => write!(f, "the {kind} `{id}` is still open, and a run closes what it opened before it finishes"),
            Self::Contradicts { id, field } => write!(f, "`{id}` was opened with another `{field}`"),
            Self::MixedForms { id } => write!(f, "`{id}` mixes chunks and explicit events"),
            Self::FirstChunk { missing } => write!(f, "the first chunk of an item carries its `{missing}`"),
            Self::NoState => f.write_str("a state change needs a baseline: the state of the request, or a snapshot"),
            Self::StateTooLarge => write!(f, "a page takes no state of more than {MAX_STATE} values, and 16 characters of a text count as one"),
            Self::NoActivity { id } => write!(f, "a change of the activity `{id}` needs its snapshot first"),
            Self::PatchDoesNotApply { operation, reason } => write!(f, "operation {operation} of the patch does not apply: {reason}"),
            Self::ActivityNotAnObject { id } => write!(f, "the content of the activity `{id}` stays an object"),
            Self::PageToolAnswered { id } => write!(f, "the call `{id}` is to a tool the page runs, so only the page answers it"),
            Self::PageToolInterrupted { id } => write!(f, "the call `{id}` waits for the page, so the run ends as success, not as interrupted"),
            Self::RepeatedInterrupt { id } => write!(f, "two interrupts have the id `{id}`"),
            Self::InterruptExpiry { id } => write!(f, "the interrupt `{id}` expires at something that is not an RFC 3339 time"),
            Self::PendingCalls { expected } => write!(f, "pendingToolCallIds lists exactly the calls without a result: {expected:?}"),
        }
    }
}

impl std::error::Error for SequenceError {}

impl Sequencer {
    /// A sequencer for a request that offers `page_tools` and starts from `state`.
    ///
    /// Without a state, a change is refused until a snapshot is sent. A request
    /// that carries no state starts from the empty object, so pass that.
    ///
    /// # Errors
    ///
    /// [`SequenceError::TooDeep`] for a state no page could have sent.
    pub fn new(page_tools: &[String], state: Option<Value>) -> Result<Self, SequenceError> {
        write_json(&state, io::sink()).map_err(|_| SequenceError::TooDeep)?;
        Ok(Self {
            page_tools: page_tools.iter().cloned().collect(),
            state_size: state.as_ref().map_or(0, patch::count_values),
            state,
            ..Self::default()
        })
    }

    /// Says that the page still has an activity from an earlier run of the thread, so
    /// a change of it is legal now. The changes are applied to this content. An
    /// activity that this run has sent stays as the run sent it.
    pub fn continue_activity(&mut self, message_id: &str, content: BTreeMap<String, Value>) {
        let content = Value::Object(content.into_iter().collect());
        self.activities
            .entry(message_id.to_owned())
            .or_insert(Activity {
                owner: None,
                content,
            });
    }

    /// Takes the next event of the stream, or refuses it and stays as it was.
    ///
    /// # Errors
    ///
    /// The rule the event breaks.
    pub fn check(&mut self, event: &Event) -> Result<(), SequenceError> {
        let mut value = described(event)?;
        match event {
            Event::RunStarted(event) => return self.run_started(event),
            Event::RunError(_) => return self.run_error(),
            _ => {}
        }
        match self.phase {
            Phase::Before => return Err(SequenceError::NotStarted),
            Phase::Finished | Phase::Failed => return Err(SequenceError::RunOver),
            Phase::Running => {}
        }

        let owner = field(&value, "subagentRunId");
        match event {
            Event::RunFinished(event) => return self.run_finished(event),
            Event::StepStarted(event) => {
                let step = Open::Step(owner.clone(), event.step_name.clone());
                if self.open.contains(&step) {
                    return Err(SequenceError::AlreadyOpen {
                        kind: "step",
                        id: event.step_name.clone(),
                    });
                }
                self.open.push(step);
            }
            Event::StepFinished(event) => {
                let step = Open::Step(owner.clone(), event.step_name.clone());
                if !self.close(&step) {
                    return Err(SequenceError::NotOpen {
                        kind: "step",
                        id: event.step_name.clone(),
                    });
                }
            }
            Event::TextMessageStart(event) => {
                let item = Item::message(&value, Some(Form::Explicit));
                self.open_item(Kind::Message, &event.message_id, item)?;
                self.open
                    .push(Open::Item(Kind::Message, event.message_id.clone()));
            }
            Event::ToolCallStart(event) => {
                let item = Item::call(&value, Some(Form::Explicit));
                self.open_item(Kind::Call, &event.tool_call_id, item)?;
                self.open
                    .push(Open::Item(Kind::Call, event.tool_call_id.clone()));
            }
            Event::TextMessageContent(event) => {
                self.continue_item(Kind::Message, &event.message_id, &owner)?;
            }
            Event::ToolCallArgs(event) => {
                self.continue_item(Kind::Call, &event.tool_call_id, &owner)?;
            }
            Event::TextMessageEnd(event) => {
                self.continue_item(Kind::Message, &event.message_id, &owner)?;
                self.close(&Open::Item(Kind::Message, event.message_id.clone()));
            }
            Event::ToolCallEnd(event) => {
                self.continue_item(Kind::Call, &event.tool_call_id, &owner)?;
                self.close(&Open::Item(Kind::Call, event.tool_call_id.clone()));
            }
            // A chunk decides itself which stream it continues.
            Event::TextMessageChunk(_) => return self.chunk(Kind::Message, &value),
            Event::ToolCallChunk(_) => return self.chunk(Kind::Call, &value),
            Event::ToolCallResult(event) => {
                self.page_does_not_run(&event.tool_call_id)?;
                self.answered.insert(event.tool_call_id.clone());
            }
            Event::StateSnapshot(_) => {
                let snapshot = value.get_mut("snapshot").map(Value::take);
                let size = snapshot.as_ref().map_or(0, patch::count_values);
                if size > MAX_STATE {
                    return Err(SequenceError::StateTooLarge);
                }
                (self.state, self.state_size) = (snapshot, size);
            }
            Event::StateDelta(event) => {
                plain(&event.delta, "/delta")?;
                let state = self.state.as_mut().ok_or(SequenceError::NoState)?;
                let is_copy = |it: &JsonPatchOperation| matches!(it, JsonPatchOperation::Copy(_));
                let copies = event.delta.iter().any(is_copy);
                let added = value.get("delta").map_or(0, patch::count_values);
                let operations = operations(&mut value, "delta");
                let refused = |error| refused_patch(error, "");
                if !copies && self.state_size + added <= MAX_STATE {
                    patch::apply(state, operations, false).map_err(refused)?;
                    self.state_size += added;
                } else {
                    let mut next = state.clone();
                    patch::apply(&mut next, operations, false).map_err(refused)?;
                    let size = patch::count_values(&next);
                    if size > MAX_STATE {
                        return Err(SequenceError::StateTooLarge);
                    }
                    (*state, self.state_size) = (next, size);
                }
            }
            Event::Custom(_) => {}
            // These stand aside from chunks: the stream they arrive in goes on.
            Event::ActivitySnapshot(event) => {
                let content = value.get_mut("content").map(Value::take);
                return self.activity(
                    &event.message_id,
                    Activity {
                        owner,
                        content: content.unwrap_or_default(),
                    },
                    event.replace == Some(false),
                );
            }
            Event::ActivityDelta(event) => {
                plain(&event.patch, "/patch")?;
                let id = &event.message_id;
                let activity = self
                    .activities
                    .get_mut(id)
                    .ok_or_else(|| SequenceError::NoActivity { id: id.clone() })?;
                same_owner(id, &activity.owner, &owner)?;
                return patch::apply(&mut activity.content, operations(&mut value, "patch"), true)
                    .map_err(|error| refused_patch(error, id));
            }
            Event::Raw(_) => return Ok(()),
            Event::MessagesSnapshot(_) => return self.restate(&value),
            Event::RunStarted(_) | Event::RunError(_) => {}
            Event::ReasoningStart(_)
            | Event::ReasoningMessageStart(_)
            | Event::ReasoningMessageContent(_)
            | Event::ReasoningMessageEnd(_)
            | Event::ReasoningMessageChunk(_)
            | Event::ReasoningEnd(_)
            | Event::ReasoningEncryptedValue(_)
            | Event::SubagentStarted(_)
            | Event::SubagentFinished(_)
            | Event::SubagentError(_) => return Err(SequenceError::Unsupported),
            // It passed the schema, so it hides a type that has rules.
            Event::Unknown(_) => return Err(unknown("/type")),
        }
        // The reader ends an agent's chunks at that agent's next explicit event.
        self.chunks.remove(&owner);
        Ok(())
    }

    /// Whether the run has ended, or none has started.
    pub(crate) fn is_over(&self) -> bool {
        self.phase != Phase::Running
    }

    /// The events that close everything open, the newest item first.
    pub(crate) fn closings(&self) -> Vec<Event> {
        let close = |open: &Open| match open.clone() {
            Open::Item(Kind::Message, message_id) => Event::TextMessageEnd(TextMessageEndEvent {
                message_id,
                ..Default::default()
            }),
            Open::Item(Kind::Call, tool_call_id) => Event::ToolCallEnd(ToolCallEndEvent {
                tool_call_id,
                ..Default::default()
            }),
            Open::Step(subagent_run_id, step_name) => Event::StepFinished(StepFinishedEvent {
                step_name,
                subagent_run_id,
                ..Default::default()
            }),
        };
        self.open.iter().rev().map(close).collect()
    }

    /// The calls of this run without a result, in the order they were made.
    pub(crate) fn pending_calls(&self) -> Vec<String> {
        let pending = |id: &&String| !self.answered.contains(*id);
        self.made.iter().filter(pending).cloned().collect()
    }

    fn run_started(&mut self, event: &RunStartedEvent) -> Result<(), SequenceError> {
        if self.phase == Phase::Running {
            return Err(SequenceError::StillRunning);
        }
        if event.protocol_version.as_deref() != Some(PROTOCOL_VERSION) {
            return Err(SequenceError::Version);
        }
        self.phase = Phase::Running;
        self.thread_id.clone_from(&event.thread_id);
        self.run_id.clone_from(&event.run_id);
        // Messages, activities and state outlive a run. What it tracks does not.
        self.open.clear();
        self.chunks.clear();
        self.made.clear();
        self.answered.clear();
        Ok(())
    }

    fn run_error(&mut self) -> Result<(), SequenceError> {
        if self.phase == Phase::Failed {
            return Err(SequenceError::RunOver);
        }
        self.phase = Phase::Failed;
        Ok(())
    }

    fn run_finished(&mut self, event: &RunFinishedEvent) -> Result<(), SequenceError> {
        if event.thread_id != self.thread_id || event.run_id != self.run_id {
            return Err(SequenceError::OtherRun);
        }
        if let Some(open) = self.open.first() {
            let (kind, id) = match open {
                Open::Item(kind, id) => (kind.name(), id),
                Open::Step(_, name) => ("step", name),
            };
            return Err(SequenceError::LeftOpen {
                kind,
                id: id.clone(),
            });
        }
        match &event.outcome {
            Some(RunFinishedOutcome::Success(outcome)) => {
                let expected = self.pending_calls();
                if outcome
                    .pending_tool_call_ids
                    .as_ref()
                    .is_some_and(|listed| *listed != expected)
                {
                    return Err(SequenceError::PendingCalls { expected });
                }
            }
            Some(RunFinishedOutcome::Interrupt(outcome)) => {
                let mut ids = BTreeSet::new();
                for interrupt in &outcome.interrupts {
                    let id = interrupt.id.clone();
                    if !has_readable_expiry(interrupt) {
                        return Err(SequenceError::InterruptExpiry { id });
                    }
                    if !ids.insert(&interrupt.id) {
                        return Err(SequenceError::RepeatedInterrupt { id });
                    }
                }
                for id in self.pending_calls() {
                    if self.is_page_call(&id) {
                        return Err(SequenceError::PageToolInterrupted { id });
                    }
                }
            }
            Some(RunFinishedOutcome::Cancelled(_)) | None => {}
            Some(RunFinishedOutcome::Unknown(_)) => return Err(unknown("/outcome")),
        }
        self.phase = Phase::Finished;
        Ok(())
    }

    /// Checks that an item may be opened, or opened again, and records it.
    fn open_item(&mut self, kind: Kind, id: &str, item: Item) -> Result<(), SequenceError> {
        if let Some(known) = self.items(kind).get(id) {
            if known.form.is_some() && known.form != item.form {
                return Err(SequenceError::MixedForms { id: id.to_owned() });
            }
            if self.open.contains(&Open::Item(kind, id.to_owned())) {
                return Err(SequenceError::AlreadyOpen {
                    kind: kind.name(),
                    id: id.to_owned(),
                });
            }
            known.agrees(id, &item)?;
        }
        // A call and the message carrying it have one owner, whichever comes first.
        if kind == Kind::Message {
            let carried = |call: &&Item| call.fields[1].1.as_deref() == Some(id);
            let mut calls = self.calls.values().filter(carried);
            if calls.any(|call| call.owner != item.owner) {
                return Err(SequenceError::Contradicts {
                    id: id.to_owned(),
                    field: "subagentRunId",
                });
            }
        }
        if kind == Kind::Call {
            if let Some(message) = item.fields[1]
                .1
                .as_ref()
                .and_then(|id| self.messages.get(id))
            {
                if message.owner != item.owner {
                    return Err(SequenceError::Contradicts {
                        id: id.to_owned(),
                        field: "subagentRunId",
                    });
                }
            }
            if self.answered.contains(id) && self.is_page_tool(&item) {
                return Err(SequenceError::PageToolAnswered { id: id.to_owned() });
            }
            if !self.made.iter().any(|made| made == id) {
                self.made.push(id.to_owned());
            }
        }
        self.items_mut(kind).insert(id.to_owned(), item);
        Ok(())
    }

    fn continue_item(&mut self, kind: Kind, id: &str, owner: &Owner) -> Result<(), SequenceError> {
        let Some(item) = self.items(kind).get(id).filter(|item| item.form.is_some()) else {
            return Err(SequenceError::NotOpen {
                kind: kind.name(),
                id: id.to_owned(),
            });
        };
        if item.form == Some(Form::Chunks) {
            return Err(SequenceError::MixedForms { id: id.to_owned() });
        }
        if !self.open.contains(&Open::Item(kind, id.to_owned())) {
            return Err(SequenceError::NotOpen {
                kind: kind.name(),
                id: id.to_owned(),
            });
        }
        same_owner(id, &item.owner, owner)?;
        let owner = item.owner.clone();
        self.chunks.remove(&owner);
        Ok(())
    }

    fn chunk(&mut self, kind: Kind, value: &Value) -> Result<(), SequenceError> {
        let tag = field(value, "subagentRunId");
        let id = field(value, kind.id_field());
        let streaming = match &id {
            Some(id) => self
                .chunks
                .iter()
                .find(|(_, open)| open.0 == kind && open.1 == *id),
            None => self
                .chunks
                .get_key_value(&tag)
                .filter(|(_, open)| open.0 == kind),
        };
        if let Some((owner, (_, id))) = streaming {
            same_owner(id, owner, &tag)?;
            return match self.items(kind).get(id) {
                Some(item) => item.repeats(id, value),
                None => Ok(()),
            };
        }

        let missing = |missing| SequenceError::FirstChunk { missing };
        let id = id.ok_or(missing(kind.id_field()))?;
        let item = match kind {
            Kind::Message => Item::message(value, Some(Form::Chunks)),
            Kind::Call => Item::call(value, Some(Form::Chunks)),
        };
        if kind == Kind::Call && item.fields[0].1.is_none() {
            return Err(missing("toolCallName"));
        }
        self.open_item(kind, &id, item)?;
        self.chunks.insert(tag, (kind, id));
        Ok(())
    }

    fn activity(&mut self, id: &str, new: Activity, keep: bool) -> Result<(), SequenceError> {
        match self.activities.get(id) {
            Some(known) if keep => {
                if known.owner != new.owner {
                    return Err(SequenceError::Contradicts {
                        id: id.to_owned(),
                        field: "subagentRunId",
                    });
                }
            }
            _ => {
                self.activities.insert(id.to_owned(), new);
            }
        }
        Ok(())
    }

    /// `MESSAGES_SNAPSHOT`: the page now holds these messages, and of its
    /// activities only the ones listed here, if any is.
    fn restate(&mut self, value: &Value) -> Result<(), SequenceError> {
        let values = || value["messages"].as_array().into_iter().flatten();
        for message in values() {
            if field(message, "role").as_deref() == Some("tool") {
                self.page_does_not_run(&field(message, "toolCallId").unwrap_or_default())?;
            }
        }
        self.chunks.clear();
        if values().any(|message| field(message, "role").as_deref() == Some("activity")) {
            self.activities.clear();
        }
        for message in values() {
            let id = field(message, "id").unwrap_or_default();
            let owner = field(message, "subagentRunId");
            match field(message, "role").as_deref() {
                Some("activity") => {
                    let content = message["content"].clone();
                    self.activities.insert(id, Activity { owner, content });
                    continue;
                }
                Some("developer" | "system" | "assistant" | "user")
                    if !self.open.contains(&Open::Item(Kind::Message, id.clone())) =>
                {
                    let form = self.messages.get(&id).and_then(|known| known.form);
                    self.messages
                        .insert(id.clone(), Item::message(message, form));
                }
                // An open message goes on as its opener described it.
                _ => {}
            }
            self.activities.remove(&id);
            for call in message["toolCalls"].as_array().into_iter().flatten() {
                let name = field(&call["function"], "name");
                self.calls
                    .entry(field(call, "id").unwrap_or_default())
                    .or_insert_with(|| Item {
                        owner: owner.clone(),
                        fields: [
                            ("toolCallName", name),
                            ("parentMessageId", Some(id.clone())),
                        ],
                        form: None,
                    });
            }
        }
        Ok(())
    }

    fn items(&self, kind: Kind) -> &BTreeMap<String, Item> {
        match kind {
            Kind::Message => &self.messages,
            Kind::Call => &self.calls,
        }
    }

    fn items_mut(&mut self, kind: Kind) -> &mut BTreeMap<String, Item> {
        match kind {
            Kind::Message => &mut self.messages,
            Kind::Call => &mut self.calls,
        }
    }

    fn close(&mut self, item: &Open) -> bool {
        let found = self.open.iter().rposition(|open| open == item);
        found.map(|at| self.open.remove(at)).is_some()
    }

    fn is_page_tool(&self, call: &Item) -> bool {
        call.fields[0]
            .1
            .as_ref()
            .is_some_and(|name| self.page_tools.contains(name))
    }

    /// Whether this run made the call and the page runs its tool.
    fn is_page_call(&self, id: &str) -> bool {
        self.made.iter().any(|made| made == id)
            && self
                .calls
                .get(id)
                .is_some_and(|call| self.is_page_tool(call))
    }

    fn page_does_not_run(&self, id: &str) -> Result<(), SequenceError> {
        if self.is_page_call(id) {
            return Err(SequenceError::PageToolAnswered { id: id.to_owned() });
        }
        Ok(())
    }
}

impl Item {
    fn message(value: &Value, form: Option<Form>) -> Self {
        // A message without a role is the assistant's.
        let role = field(value, "role").unwrap_or_else(|| "assistant".to_owned());
        Self {
            owner: field(value, "subagentRunId"),
            fields: [("role", Some(role)), ("name", field(value, "name"))],
            form,
        }
    }

    fn call(value: &Value, form: Option<Form>) -> Self {
        let named = |name| (name, field(value, name));
        Self {
            owner: field(value, "subagentRunId"),
            fields: [named("toolCallName"), named("parentMessageId")],
            form,
        }
    }

    /// An opener for a known item says what the first one said.
    fn agrees(&self, id: &str, other: &Self) -> Result<(), SequenceError> {
        let differing = self
            .fields
            .iter()
            .zip(&other.fields)
            .find(|(known, new)| known != new)
            .map(|(known, _)| known.0);
        let owner = (self.owner != other.owner).then_some("subagentRunId");
        match owner.or(differing) {
            Some(field) => Err(SequenceError::Contradicts {
                id: id.to_owned(),
                field,
            }),
            None => Ok(()),
        }
    }

    /// A later chunk may leave a field out. If it has it, it has the same value.
    fn repeats(&self, id: &str, chunk: &Value) -> Result<(), SequenceError> {
        for (name, known) in &self.fields {
            let repeated = field(chunk, name);
            if repeated.is_some() && repeated != *known {
                return Err(SequenceError::Contradicts {
                    id: id.to_owned(),
                    field: name,
                });
            }
        }
        Ok(())
    }
}

/// The event as JSON, if the schema describes all of it.
pub(crate) fn described(event: &Event) -> Result<Value, SequenceError> {
    write_json(event, io::sink()).map_err(|_| SequenceError::TooDeep)?;
    let value = serde_json::to_value(event).map_err(|_| unknown(""))?;
    match check(SCHEMA, EVENT, &value).into_iter().next() {
        Some(issue) => Err(SequenceError::NotDescribed {
            path: issue.path,
            expected: issue.expected,
        }),
        None => Ok(value),
    }
}

fn unknown(path: &str) -> SequenceError {
    SequenceError::NotDescribed {
        path: path.to_owned(),
        expected: String::new(),
    }
}

/// Refuses an extra member that repeats a member of the operation: the JSON
/// would hold the name twice, and readers differ on which one counts.
fn plain(patch: &[JsonPatchOperation], at: &str) -> Result<(), SequenceError> {
    for (index, operation) in patch.iter().enumerate() {
        let (additional, own): (_, &[&str]) = match operation {
            JsonPatchOperation::Add(it) => (&it.additional, &["op", "path", "value"]),
            JsonPatchOperation::Replace(it) => (&it.additional, &["op", "path", "value"]),
            JsonPatchOperation::Test(it) => (&it.additional, &["op", "path", "value"]),
            JsonPatchOperation::Remove(it) => (&it.additional, &["op", "path"]),
            JsonPatchOperation::Move(it) => (&it.additional, &["op", "path", "from"]),
            JsonPatchOperation::Copy(it) => (&it.additional, &["op", "path", "from"]),
            JsonPatchOperation::Unknown(_) => return Err(unknown(&format!("{at}/{index}/op"))),
        };
        if let Some(name) = own.iter().find(|name| additional.contains_key(**name)) {
            return Err(unknown(&format!("{at}/{index}/{name}")));
        }
    }
    Ok(())
}

fn operations<'a>(event: &'a mut Value, name: &str) -> &'a mut [Value] {
    event
        .get_mut(name)
        .and_then(Value::as_array_mut)
        .map_or(&mut [], Vec::as_mut_slice)
}

fn refused_patch(error: PatchError, id: &str) -> SequenceError {
    match error {
        PatchError::Step(operation, reason) => {
            SequenceError::PatchDoesNotApply { operation, reason }
        }
        PatchError::NotAnObject => SequenceError::ActivityNotAnObject { id: id.to_owned() },
    }
}

fn field(value: &Value, name: &str) -> Option<String> {
    value.get(name)?.as_str().map(str::to_owned)
}

/// A continuation may leave the owner out. If it names one, it names the opener's.
fn same_owner(id: &str, opened: &Owner, named: &Owner) -> Result<(), SequenceError> {
    if named.is_some() && named != opened {
        return Err(SequenceError::Contradicts {
            id: id.to_owned(),
            field: "subagentRunId",
        });
    }
    Ok(())
}
