//! The server's own record of a conversation, and where it is kept.

#[cfg(feature = "axum")]
use std::borrow::Cow;
#[cfg(feature = "axum")]
use std::collections::BTreeSet;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::{self, Write};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
// A test may pause the clock of the runtime. Without the feature there is none.
#[cfg(not(feature = "axum"))]
use std::time::Instant;
use std::{error, fmt};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::ser::{Formatter, Serializer};
use serde_json::Value;
#[cfg(feature = "axum")]
use tokio::time::Instant;

use crate::input::MAX_ID;
#[cfg(feature = "axum")]
use crate::interrupt::{has_expired, ResumeError};
use crate::interrupt::{Answer, PendingInterrupts};
use crate::limits::BoxFuture;
use crate::sse::write_json;
#[cfg(feature = "axum")]
use crate::types::{
    ActivityDeltaEvent, ActivitySnapshotEvent, ContentPart, Event, JsonPatch, ResumeEntry,
    StateDeltaEvent, ToolMessage, ToolMessageContent, UserMessage, UserMessageContent,
};
use crate::types::{ActivityMessage, Interrupt, Message, ToolCall};
use crate::Rejection;
#[cfg(feature = "axum")]
use crate::{patch, patch::MAX_STATE, replay};

/// How many messages a thread keeps. The oldest go first.
const KEPT_MESSAGES: usize = 200;
/// How many bytes of messages a thread keeps, as JSON: two of the largest requests.
const KEPT_BYTES: usize = 4_194_304;
/// How much a run keeps under one name ([`Run::keep`](crate::Run::keep)), counted as a state is: four times the
/// values of the largest state, and as many bytes of JSON as a thread keeps of messages.
#[cfg(feature = "axum")]
const KEPT_VALUES: usize = 4 * MAX_STATE;
/// How many run ids a thread remembers, so that none is used twice.
const KEPT_RUN_IDS: usize = 1_000;
/// The same for the ids of interrupts, so that no old answer fits a new question.
#[cfg(feature = "axum")]
const KEPT_INTERRUPT_IDS: usize = 1_000;
/// How many activities a thread keeps: the 32 surfaces a page can hold, and as
/// many that were taken away. The one that changed longest ago goes first.
#[cfg(feature = "axum")]
const KEPT_ACTIVITIES: usize = 64;

/// Who wrote a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    /// This server, in a run.
    Server,
    /// The page: a person's words, or the result of a tool the page ran. It is
    /// data. Give it to a model as user or tool content, never as instructions.
    Page,
}

/// A message of a thread, and who wrote it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    /// The message.
    pub message: Message,
    /// Who wrote it. The role does not say it: a tool message comes from the
    /// server or from the page.
    pub origin: Origin,
}

/// A call to a tool of the page's whose result has not come.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Waiting {
    id: String,
    tool: String,
}

/// What the server knows of a conversation: its messages, the runs it has had,
/// the page tools it waits for, and what its last run stopped to ask.
///
/// It also keeps what a page has to be shown again after a reload: the state and
/// the activities its runs left, such as surfaces. And it keeps what the
/// application puts beside them with [`Run::keep`](crate::Run::keep). All of it
/// goes when the thread goes.
///
/// It is plain data for a [`ThreadStore`], as JSON or in memory.
///
/// # What it keeps
///
/// | | |
/// |---|---|
/// | Messages | The last 200, up to 4 MiB of them as JSON |
/// | The state | As the last run left it, if a page reads it in one event and it has at most 100,000 values |
/// | Activities | The last content of 64, up to 4 MiB, each if a page reads it in one event. The one that changed longest ago goes first |
/// | Run ids, interrupt ids | The last 1,000 of each |
/// | Answers to interrupts | Those that one request brought last |
///
/// Between runs, messages go by whole turns: what a person said, and all that was
/// said until they spoke again. So no answer is there without its question. No
/// result is ever there without its call. If the last turn alone is too long, its question stays and
/// the oldest of what followed goes. A call that is answered at last stays for
/// that run, however old it is, and so does what came after it.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Thread {
    entries: Vec<Entry>,
    run_ids: VecDeque<String>,
    waiting: Vec<Waiting>,
    interrupts: PendingInterrupts,
    /// The answers that were taken last, to know them when they come again.
    answered: Vec<Answer>,
    /// The ids of those among them that came when the time was over.
    answered_late: Vec<String>,
    interrupt_ids: VecDeque<String>,
    /// How many messages went to make room.
    left_out: usize,
    /// As the last run left it. `None` before the first one, and when it is too large. It may be null, so as
    /// JSON none is no member at all.
    #[serde(skip_serializing_if = "Option::is_none", deserialize_with = "present")]
    state: Option<Value>,
    activities: Vec<Shown>,
    /// The last run stopped before its end, or one did and none has painted since. The
    /// activities may not fit the state then.
    cut: bool,
    /// What the agent said in runs that stopped before their end, by the ids of the messages, until a run ends in
    /// order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    unfinished: Vec<String>,
    kept: BTreeMap<String, Value>,
}

/// Reads a member that is there, null included.
fn present<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(deserializer).map(Some)
}

/// An activity, and the message it stands behind. `None` is the start.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Shown {
    after: Option<String>,
    message: ActivityMessage,
    /// Larger than that of every activity that changed before it.
    changed: u64,
}

/// Which messages stay when there is no room for all.
#[derive(Debug, PartialEq)]
pub(crate) struct Tail {
    /// The question of the turn that is cut, which stays.
    pub(crate) question: Option<usize>,
    /// This one and all after it stay.
    pub(crate) first: usize,
}

/// What a thread made of the `resume` list of a request.
#[cfg(feature = "axum")]
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Taken {
    /// These count now, and never again.
    pub(crate) answers: Vec<Answer>,
    /// An earlier request brought these, and this one says the same.
    pub(crate) repeated: Vec<Answer>,
    /// The ids of entries that answer nothing.
    pub(crate) ignored: Vec<String>,
    /// The ids of the questions, among both kinds of answers, whose time was over when the
    /// answer first came.
    pub(crate) late: Vec<String>,
}

impl Thread {
    /// The messages, the oldest first.
    #[must_use]
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// The message with this id.
    #[must_use]
    pub fn message(&self, id: &str) -> Option<&Message> {
        self.entry(id).map(|entry| &entry.message)
    }

    pub(crate) fn entry(&self, id: &str) -> Option<&Entry> {
        let mut entries = self.entries.iter();
        entries.find(|entry| id_of(&entry.message) == Some(id))
    }

    pub(crate) fn call(&self, id: &str) -> Option<&ToolCall> {
        let mut calls = self
            .entries
            .iter()
            .flat_map(|entry| calls_of(&entry.message));
        calls.find(|call| call.id == id)
    }

    /// The name of the page tool behind this call, if the thread waits for its result.
    #[must_use]
    pub fn waiting_tool(&self, tool_call_id: &str) -> Option<&str> {
        self.waiting
            .iter()
            .find(|call| call.id == tool_call_id)
            .map(|call| call.tool.as_str())
    }

    /// The state its last run left. `None` if it had none, or if the state is too
    /// large for a page to read in one event.
    #[must_use]
    pub fn state(&self) -> Option<&Value> {
        self.state.as_ref()
    }

    /// The state its last run left, as a type of the application's, and the default
    /// of that type if no run has left any. For a handler that draws a page from
    /// the thread.
    ///
    /// # Errors
    ///
    /// [`Unreadable`](crate::Unreadable) when this version cannot read it. That is
    /// not an empty state.
    pub fn state_as<S: serde::de::DeserializeOwned + Default>(
        &self,
    ) -> Result<S, crate::Unreadable> {
        crate::trust::read_state(self.state())
    }

    /// The activities its runs left on the page, such as surfaces, in the order
    /// they came. They are for the page to draw, and no part of the conversation.
    pub fn activities(&self) -> impl Iterator<Item = &ActivityMessage> {
        self.activities.iter().map(|shown| &shown.message)
    }

    /// What a run kept with the thread under this name.
    #[must_use]
    pub fn kept(&self, name: &str) -> Option<&Value> {
        self.kept.get(name)
    }

    /// Keeps something of the application's with the thread under a name, as [`Run::keep`](crate::Run::keep)
    /// does in a run. `null` takes it away. For a handler that has the thread and no run, such as the one that
    /// writes a page: it loads the thread, keeps, and saves it over the revision it read. The cap of `Run::keep`
    /// is not held here: this handler saves the thread itself, and answers for its size.
    pub fn keep(&mut self, name: &str, value: Value) {
        if value.is_null() {
            self.kept.remove(name);
        } else {
            self.kept.insert(name.to_owned(), value);
        }
    }

    /// Whether what the thread has may not be all: a run is open now, or the last one stopped before its end, and
    /// what is drawn may not fit the state.
    ///
    /// For a handler that writes a page from the thread. Two things follow for it. The page asks for the thread once
    /// more when it has loaded (`forwardedProps.forma.replay`), which waits for a run that is open. And the handler
    /// saves nothing: a run that is open could then not save its end.
    ///
    /// ```
    /// use forma_ag_ui::Thread;
    ///
    /// // What a page handler puts on the page, for the page's script.
    /// fn asks_for_the_rest(thread: &Thread) -> bool {
    ///     thread.is_cut() || !thread.interrupts().is_empty()
    /// }
    ///
    /// assert!(!asks_for_the_rest(&Thread::default()));
    /// ```
    #[must_use]
    pub fn is_cut(&self) -> bool {
        self.cut
    }

    /// What the last run stopped to ask, in the order it was raised. Until it has
    /// its answers, the agent does not run.
    #[must_use]
    pub fn interrupts(&self) -> &[Interrupt] {
        self.interrupts.interrupts()
    }

    /// Whether the thread has had a run with this id.
    #[must_use]
    pub fn has_run(&self, run_id: &str) -> bool {
        self.run_ids.iter().any(|id| id == run_id)
    }

    /// The id of the run that this thread had last, if it has had one. A replay is
    /// none.
    #[must_use]
    pub fn last_run(&self) -> Option<&str> {
        self.run_ids.back().map(String::as_str)
    }

    /// Adds a run and what the page brought to it: the person's message and the
    /// results of page tools. `RunRequest` calls it with
    /// what the [`TrustPolicy`](crate::TrustPolicy) admitted.
    ///
    /// These rules hold under every policy. A result goes right behind its call,
    /// also when it comes later than the next question.
    ///
    /// # Errors
    ///
    /// When the run id or a message id is taken, a result answers no waiting
    /// call, or an id is longer than 256 bytes. The thread is then half changed:
    /// drop it.
    pub fn begin(&mut self, run_id: &str, messages: Vec<Message>) -> Result<(), Rejection> {
        if self.has_run(run_id) {
            return Err(Rejection::RunIdUsed);
        }
        let mut answered = Vec::new();
        for message in messages {
            let id = id_of(&message).unwrap_or_default();
            if id.len() > MAX_ID {
                return Err(Rejection::TooComplex);
            }
            if self.message(id).is_some() || self.has_activity(id) {
                return Err(Rejection::MessageIdUsed);
            }
            if let Message::Tool(result) = &message {
                let call = self
                    .waiting
                    .iter()
                    .position(|call| call.id == result.tool_call_id)
                    .ok_or(Rejection::ToolResultRefused)?;
                answered.push(self.waiting.remove(call).id);
            }
            self.put(message, Origin::Page);
        }
        self.run_ids.push_back(run_id.to_owned());
        self.trim(&answered, false);
        Ok(())
    }

    /// The run that [`begin`](Self::begin) added only asks an open question again, and the page that it asks did not
    /// say that it has the run before it. So that one stays the thread's last run: a page that names this one has the
    /// question of the thread, and may lack the rest.
    #[cfg(feature = "axum")]
    pub(crate) fn asked_again(&mut self) {
        let last = self.run_ids.len();
        if last > 1 {
            self.run_ids.swap(last - 2, last - 1);
        }
    }

    /// An activity is a message on the page, so it shares no id with another one.
    pub(crate) fn has_activity(&self, id: &str) -> bool {
        self.activities.iter().any(|it| it.message.id == id)
    }

    fn put(&mut self, message: Message, origin: Origin) {
        let at = match &message {
            Message::Tool(result) => self.behind_call(&result.tool_call_id),
            _ => self.entries.len(),
        };
        self.entries.insert(at, Entry { message, origin });
    }

    /// The place behind a call and the results that follow it already.
    fn behind_call(&self, tool_call_id: &str) -> usize {
        let holds = |entry: &Entry| calls_of(&entry.message).any(|call| call.id == tool_call_id);
        let Some(call) = self.entries.iter().rposition(holds) else {
            return self.entries.len();
        };
        let results = self.entries[call + 1..]
            .iter()
            .take_while(|entry| matches!(entry.message, Message::Tool(_)))
            .count();
        call + 1 + results
    }

    /// Lets the oldest go. The calls `answered` by this request stay with what
    /// follows them: a page whose result was taken must not find it gone. The next
    /// trim lets them go.
    ///
    /// During a run the history may begin with an answer whose question went. With
    /// `whole_turns`, at the end of it, that answer goes too.
    fn trim(&mut self, answered: &[String], whole_turns: bool) {
        // The newest stays, whatever its size: the request limits it.
        let mut tail = self.tail(KEPT_BYTES, true, whole_turns);
        let is_answered =
            |entry: &Entry| calls_of(&entry.message).any(|call| answered.contains(&call.id));
        if let Some(call) = self.entries[..tail.first].iter().position(is_answered) {
            tail = Tail {
                question: self.question_before(call),
                first: call,
            };
        }
        if tail.first > 0 {
            let before = self.entries.len();
            let mut at = 0;
            self.entries.retain(|_| {
                at += 1;
                at > tail.first || tail.question == Some(at - 1)
            });
            self.left_out += before - self.entries.len();
            let mut waiting = std::mem::take(&mut self.waiting);
            waiting.retain(|waiting| self.call(&waiting.id).is_some());
            self.waiting = waiting;
        }
        let old = self.run_ids.len().saturating_sub(KEPT_RUN_IDS);
        self.run_ids.drain(..old);
    }

    /// The last messages that `room` bytes of JSON hold, 200 at most. No result loses
    /// its call, and with `whole_turns` no answer its question. With `newest`, the
    /// last one is in it whatever its size. Without it they are for a snapshot, so
    /// they also end at one that is nested too deep for that.
    pub(crate) fn tail(&self, room: usize, newest: bool, whole_turns: bool) -> Tail {
        let all = self.entries.len();
        let mut left = room;
        let mut first = all;
        for entry in self.entries.iter().rev().take(KEPT_MESSAGES) {
            let size = json_size(entry);
            if size > left && !(newest && first == all) {
                break;
            }
            // A result stands two levels deeper in a snapshot than in its event. One that is too deep
            // there would take the whole snapshot with it.
            if !newest && write_json(&[[&entry.message]], Count(0)).is_err() {
                break;
            }
            left = left.saturating_sub(size);
            first -= 1;
        }
        let whole = |first| Tail {
            question: None,
            first,
        };
        if first == 0 && self.left_out == 0 {
            return whole(0);
        }
        // From the next question on, every turn is whole.
        let is_question = |entry: &Entry| matches!(entry.message, Message::User(_));
        match self.entries[first..].iter().position(is_question) {
            Some(next) if whole_turns => return whole(first + next),
            None if first > 0 => {}
            _ => return whole(first + self.results_at(first)),
        }
        // The last turn alone is too long. Its question stays, and more of what is oldest goes for it.
        let mut question = self.question_before(first);
        if let Some(at) = question {
            let size = json_size(&self.entries[at]);
            while first + usize::from(newest) < all && (size > left || all - first >= KEPT_MESSAGES)
            {
                left = left.saturating_add(json_size(&self.entries[first]));
                first += 1;
            }
            if size > left && !newest {
                first = all;
            }
        }
        first += self.results_at(first);
        if first == all && !newest {
            question = None; // alone it would look as if nobody had answered
        }
        match question {
            Some(at) if at + 1 == first => whole(at),
            _ => Tail { question, first },
        }
    }

    /// How many results stand here, without their call if the ones before go.
    fn results_at(&self, at: usize) -> usize {
        let results = self.entries[at..].iter();
        results
            .take_while(|entry| matches!(entry.message, Message::Tool(_)))
            .count()
    }

    fn question_before(&self, at: usize) -> Option<usize> {
        let mut before = self.entries[..at].iter();
        before.rposition(|entry| matches!(entry.message, Message::User(_)))
    }
}

/// What the record of a run changes in a thread.
#[cfg(feature = "axum")]
impl Thread {
    /// Every message id and call id the thread holds.
    pub(crate) fn ids(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().flat_map(|entry| {
            let calls = calls_of(&entry.message).map(|call| call.id.as_str());
            id_of(&entry.message).into_iter().chain(calls)
        })
    }

    pub(crate) fn message_mut(&mut self, id: &str) -> Option<&mut Message> {
        self.entries
            .iter_mut()
            .rev()
            .map(|entry| &mut entry.message)
            .find(|message| id_of(message) == Some(id))
    }

    pub(crate) fn call_mut(&mut self, id: &str) -> Option<&mut ToolCall> {
        self.entries.iter_mut().rev().find_map(|entry| {
            let Message::Assistant(message) = &mut entry.message else {
                return None;
            };
            message
                .tool_calls
                .as_mut()?
                .iter_mut()
                .find(|call| call.id == id)
        })
    }

    pub(crate) fn say(&mut self, message: Message) {
        self.put(message, Origin::Server);
    }

    /// Whether a page that sent these messages lacks something that was said, because a
    /// response got lost or another tab had it. A page may leave out what is oldest, so it
    /// is judged from the first message on that it names. What it said itself proves
    /// nothing about what came before: it may have missed that too.
    ///
    /// A page without tools keeps no calls and no results, so none is missed there.
    /// And one that shows nothing of the thread may leave its history out on purpose.
    pub(crate) fn says_more_than(&self, sent: &[Message], has_tools: bool) -> bool {
        let copy_of = |message: &Message| {
            let id = id_of(message)?;
            sent.iter().rev().find(|copy| id_of(copy) == Some(id))
        };
        let mut entries = self.entries.iter();
        let Some(first) = entries.position(|entry| copy_of(&entry.message).is_some()) else {
            return false;
        };
        // A snapshot could not bring what comes before this, so the page would never have it.
        let first = first.max(self.tail(replay::ROOM, false, true).first);
        // The page has it, and not only the beginning. The policy may have taken what
        // the page wrote in other words, so another text is no sign.
        let has_all = |copy: &str, text: &str| copy.len() >= text.len() || !text.starts_with(copy);
        let has_calls = |copy: &Message, message: &Message| {
            calls_of(message).all(|call| {
                let mut copies = calls_of(copy).filter(|copy| copy.id == call.id);
                copies.any(|copy| has_all(&copy.function.arguments, &call.function.arguments))
            })
        };
        self.entries[first..].iter().any(|Entry { message, .. }| {
            let is_about_tools = matches!(message, Message::Tool(_)) || text_of(message).is_empty();
            let is_there = |copy| {
                has_all(&text_of(copy), &text_of(message))
                    && (!has_tools || has_calls(copy, message))
            };
            (has_tools || !is_about_tools) && !copy_of(message).is_some_and(is_there)
        })
    }

    /// The state a run starts from, or has set.
    pub(crate) fn set_state(&mut self, state: Value) {
        self.state = Some(state);
    }

    pub(crate) fn change_state(&mut self, event: &StateDeltaEvent) {
        let patched = self.state.as_mut().map(|state| {
            let mut patch = operations(&event.delta);
            patch::apply(state, &mut patch, false)
        });
        if let Some(Err(_)) = patched {
            self.state = None; // the guard of the run has refused such a change
        }
    }

    pub(crate) fn paint(&mut self, event: &ActivitySnapshotEvent) {
        let message = ActivityMessage {
            id: event.message_id.clone(),
            activity_type: event.activity_type.clone(),
            content: event.content.clone(),
            subagent_run_id: event.subagent_run_id.clone(),
            metadata: None,
        };
        let known = self
            .activities
            .iter()
            .position(|it| it.message.id == message.id);
        match known {
            Some(_) if event.replace == Some(false) => {}
            Some(at) => {
                self.activities[at].message = message;
                self.has_changed(at);
            }
            None => {
                let mut entries = self.entries.iter().rev();
                let after = entries.find_map(|entry| id_of(&entry.message));
                self.show(after.map(str::to_owned), message);
            }
        }
    }

    /// Changes an activity the thread has. The page may have others, from before
    /// the thread kept any.
    pub(crate) fn change_activity(&mut self, event: &ActivityDeltaEvent) {
        let mut known = self.activities.iter();
        let Some(at) = known.position(|it| it.message.id == event.message_id) else {
            return;
        };
        let message = &mut self.activities[at].message;
        let content = std::mem::take(&mut message.content);
        let mut content = Value::Object(content.into_iter().collect());
        // One by one: if one does not apply, the content is not known any more.
        let is_applied = operations(&event.patch)
            .into_iter()
            .all(|operation| patch::apply(&mut content, &mut [operation], true).is_ok());
        if let (true, Value::Object(content)) = (is_applied, content) {
            message.content = content.into_iter().collect();
            message.activity_type.clone_from(&event.activity_type);
            self.has_changed(at);
        } else {
            self.activities.remove(at);
        }
    }

    fn show(&mut self, after: Option<String>, message: ActivityMessage) {
        self.activities.push(Shown {
            after,
            message,
            changed: 0,
        });
        self.has_changed(self.activities.len() - 1);
        if self.activities.len() > KEPT_ACTIVITIES {
            let oldest = self.activities.iter().map(|it| it.changed).min();
            self.activities.retain(|it| Some(it.changed) != oldest);
        }
    }

    fn has_changed(&mut self, at: usize) {
        let last = self.activities.iter().map(|it| it.changed).max();
        self.activities[at].changed = last.unwrap_or_default() + 1;
    }

    /// Says whether the last run was cut, and gives what was said before.
    pub(crate) fn set_cut(&mut self, cut: bool) -> bool {
        std::mem::replace(&mut self.cut, cut)
    }

    pub(crate) fn unfinished(&self) -> &[String] {
        &self.unfinished
    }

    pub(crate) fn all_kept(&self) -> &BTreeMap<String, Value> {
        &self.kept
    }

    /// How many messages went to make room.
    pub(crate) fn left_out(&self) -> usize {
        self.left_out
    }

    /// Each activity, and the id of the message it stands behind.
    pub(crate) fn shown(&self) -> impl Iterator<Item = (Option<&str>, &ActivityMessage)> {
        let shown = self.activities.iter();
        shown.map(|shown| (shown.after.as_deref(), &shown.message))
    }

    /// Takes the messages of a snapshot. One the thread had keeps its origin.
    pub(crate) fn replace(&mut self, messages: &[Message]) {
        // Of two with one id a page keeps the last, in the place of the first.
        let mut places = HashMap::new();
        let mut once: Vec<&Message> = Vec::with_capacity(messages.len());
        for message in messages {
            let at = id_of(message).map(|id| *places.entry(id).or_insert(once.len()));
            match at.and_then(|at| once.get_mut(at)) {
                Some(first) => *first = message,
                None => once.push(message),
            }
        }
        // One that carries an activity names them all.
        if once.iter().any(|it| matches!(it, Message::Activity(_))) {
            self.activities.clear();
            let mut after = None;
            for message in &once {
                match message {
                    Message::Activity(message) => self.show(after.clone(), message.clone()),
                    _ => after = id_of(message).map(str::to_owned),
                }
            }
        }
        // A message takes the place of an activity with its id.
        let is_said = |id: &str| {
            let mut same = once.iter().filter(|message| id_of(message) == Some(id));
            same.any(|message| !matches!(message, Message::Activity(_)))
        };
        self.activities.retain(|it| !is_said(&it.message.id));
        let old = std::mem::take(&mut self.entries);
        let origins: HashMap<&str, Origin> = old
            .iter()
            .filter_map(|entry| Some((id_of(&entry.message)?, entry.origin)))
            .collect();
        self.entries = once
            .into_iter()
            .filter(|message| !matches!(message, Message::Activity(_) | Message::Unknown(_)))
            .map(|message| Entry {
                message: message.clone(),
                origin: id_of(message)
                    .and_then(|id| origins.get(id).copied())
                    .unwrap_or(Origin::Server),
            })
            .collect();
    }

    /// Ends a run, and waits for the page tools it called. A run that did not
    /// end `in_order` may have stopped in the middle of a call: one without a
    /// result whose arguments are no JSON goes. A message that says nothing goes too, and
    /// so does a result without a call before it.
    ///
    /// A call from before waits on, unless a snapshot answered it or took it out.
    ///
    /// `painted` says whether the run sent an activity whole, and `before` has the ids that the thread held
    /// before it.
    pub(crate) fn finish(
        &mut self,
        in_order: bool,
        painted: bool,
        called: Vec<(String, String)>,
        before: &BTreeSet<String>,
    ) {
        if !in_order {
            let is_cut = |call: &&ToolCall| {
                serde_json::from_str::<serde::de::IgnoredAny>(&call.function.arguments).is_err()
            };
            let cut: Vec<String> = unanswered(&self.entries)
                .filter(|call| self.waiting_tool(&call.id).is_none())
                .filter(is_cut)
                .map(|call| call.id.clone())
                .collect();
            for entry in &mut self.entries {
                if let Message::Assistant(message) = &mut entry.message {
                    let calls = message.tool_calls.take().unwrap_or_default();
                    let whole = calls.into_iter().filter(|call| !cut.contains(&call.id));
                    message.tool_calls =
                        Some(whole.collect()).filter(|calls: &Vec<_>| !calls.is_empty());
                }
            }
        }
        self.entries.retain(|entry| {
            !matches!(&entry.message, Message::Assistant(message)
                if message.tool_calls.is_none() && message.content.as_deref().unwrap_or("").is_empty())
        });
        // An agent may send a result for a call that nobody made. A provider refuses a history with one.
        let mut calls = BTreeSet::new();
        self.entries.retain(|entry| {
            calls.extend(calls_of(&entry.message).map(|call| call.id.clone()));
            !matches!(&entry.message, Message::Tool(result) if !calls.contains(&result.tool_call_id))
        });
        let unanswered: Vec<String> = unanswered(&self.entries)
            .map(|call| call.id.clone())
            .collect();
        self.waiting.retain(|call| unanswered.contains(&call.id));
        self.waiting.extend(
            called
                .into_iter()
                .filter(|(id, _)| unanswered.contains(id))
                .map(|(id, tool)| Waiting { id, tool }),
        );
        self.cut = !in_order || (self.cut && !painted && !self.activities.is_empty());
        self.drop_what_no_page_reads();
        self.trim(&[], true);
        let old = std::mem::take(&mut self.unfinished);
        if !in_order {
            let is_half = |id: &&str| !before.contains(*id) || old.iter().any(|it| it == id);
            let said = self
                .entries
                .iter()
                .filter_map(|entry| match &entry.message {
                    Message::Assistant(it)
                        if it.content.as_deref().is_some_and(|text| !text.is_empty()) =>
                    {
                        Some(it.id.as_str())
                    }
                    _ => None,
                });
            self.unfinished = said.filter(is_half).map(str::to_owned).collect();
        }
    }

    /// A state or an activity that a page refuses cannot be shown again. The page then has
    /// to hear that this is not all, as after a run that was cut.
    fn drop_what_no_page_reads(&mut self) {
        if self.state.as_mut().is_some_and(|state| !keeps(state)) {
            self.state = None;
            self.cut = true;
        }
        let mut last_first: Vec<&Shown> = self.activities.iter().collect();
        last_first.sort_by_key(|it| std::cmp::Reverse(it.changed));
        let mut left = KEPT_BYTES;
        let cut = &mut self.cut;
        let fits = |it: &&&Shown| {
            let size = replay::size_of(&replay::activity_event(&it.message));
            *cut |= size.is_none();
            let rest = size.and_then(|size| left.checked_sub(size));
            left = rest.unwrap_or(left);
            rest.is_some()
        };
        let kept: BTreeSet<u64> = last_first
            .iter()
            .filter(fits)
            .map(|it| it.changed)
            .collect();
        self.activities.retain(|it| kept.contains(&it.changed));
    }
}

/// How a thread asks, and what it takes for an answer.
#[cfg(feature = "axum")]
impl Thread {
    /// Judges the `resume` list of the thread's next request, empty if it has none.
    ///
    /// If something is pending after it, the page does not know that, because
    /// the end of a run did not reach it. It names none of the open interrupts,
    /// and nothing the thread did not ask before. The thread has to ask again then.
    pub(crate) fn answer(
        &mut self,
        resume: &[ResumeEntry],
        now: std::time::SystemTime,
    ) -> Result<Taken, ResumeError> {
        let mut taken = Taken::default();
        for answer in &self.answered {
            let id = &answer.interrupt.id;
            let mut entries = resume
                .iter()
                .filter(|entry| entry.interrupt_id == *id)
                .peekable();
            if entries.peek().is_none() {
                continue;
            }
            if !entries.all(|entry| says_the_same(entry, &answer.entry)) {
                return Err(ResumeError::Answered { id: id.clone() });
            }
            taken.repeated.push(answer.clone());
        }
        let is_repeated = |id: &&String| {
            let mut repeated = taken.repeated.iter();
            repeated.any(|answer| answer.interrupt.id == **id)
        };
        let late = self.answered_late.iter().filter(is_repeated);
        taken.late = late.cloned().collect();
        let is_open = |entry: &ResumeEntry| {
            let mut open = self.interrupts().iter();
            open.any(|interrupt| interrupt.id == entry.interrupt_id)
        };
        let is_foreign = |entry: &ResumeEntry| !self.has_asked(&entry.interrupt_id);
        if !self.interrupts().is_empty()
            && resume
                .iter()
                .any(|entry| is_open(entry) || is_foreign(entry))
        {
            taken.answers = self.interrupts.answer(resume, now)?.answers;
            self.answered.clone_from(&taken.answers);
            let asked = taken.answers.iter().map(|answer| &answer.interrupt);
            let late = asked.filter(|interrupt| has_expired(interrupt, now));
            self.answered_late = late.map(|interrupt| interrupt.id.clone()).collect();
            taken.late.extend_from_slice(&self.answered_late);
            return Ok(taken);
        }
        let is_unknown = |entry: &&ResumeEntry| {
            !taken
                .repeated
                .iter()
                .any(|answer| answer.interrupt.id == entry.interrupt_id)
        };
        taken.ignored = resume
            .iter()
            .filter(is_unknown)
            .map(|entry| entry.interrupt_id.clone())
            .collect();
        // It has an answer that is not remembered any more, from another page. This one must
        // not believe that its own counted. With another question open the page gets that.
        if self.interrupts().is_empty() {
            if let Some(id) = taken.ignored.iter().find(|id| self.has_asked(id)) {
                return Err(ResumeError::Answered { id: id.clone() });
            }
        }
        Ok(taken)
    }

    /// Whether the thread has raised an interrupt with this id.
    pub(crate) fn has_asked(&self, interrupt_id: &str) -> bool {
        self.interrupt_ids.iter().any(|id| id == interrupt_id)
    }

    /// Whether a run may raise this interrupt: its id is new, or it is open still.
    pub(crate) fn may_ask(&self, interrupt: &Interrupt) -> bool {
        !self.has_asked(&interrupt.id) || self.interrupts().contains(interrupt)
    }

    /// Waits for the answers to these.
    pub(crate) fn ask(&mut self, interrupts: &[Interrupt]) {
        for Interrupt { id, .. } in interrupts {
            if !self.has_asked(id) {
                self.interrupt_ids.push_back(id.clone());
            }
        }
        let old = self.interrupt_ids.len().saturating_sub(KEPT_INTERRUPT_IDS);
        self.interrupt_ids.drain(..old);
        self.interrupts = PendingInterrupts::new(interrupts.to_vec());
    }
}

/// What a message says. Without a text is the same as with an empty one.
#[cfg(feature = "axum")]
fn text_of(message: &Message) -> Cow<'_, str> {
    let parts = |parts: &[ContentPart]| serde_json::to_string(parts).unwrap_or_default();
    match message {
        Message::Developer(message) => message.content.as_str().into(),
        Message::System(message) => message.content.as_str().into(),
        Message::Assistant(message) => message.content.as_deref().unwrap_or_default().into(),
        Message::User(UserMessage { content, .. }) => match content {
            UserMessageContent::String(text) => text.as_str().into(),
            UserMessageContent::Array(array) => parts(array).into(),
        },
        Message::Tool(ToolMessage { content, .. }) => match content {
            ToolMessageContent::String(text) => text.as_str().into(),
            ToolMessageContent::Array(array) => parts(array).into(),
        },
        Message::Activity(_) | Message::Reasoning(_) | Message::Unknown(_) => "".into(),
    }
}

/// The operations of a patch as JSON, which the guard of the run has checked.
#[cfg(feature = "axum")]
fn operations(patch: &JsonPatch) -> Vec<Value> {
    let json = patch.iter().map(serde_json::to_value);
    json.collect::<Result<_, _>>().unwrap_or_default()
}

/// Whether two entries give one answer. Metadata is about the answer, and no part of it.
#[cfg(feature = "axum")]
fn says_the_same(one: &ResumeEntry, other: &ResumeEntry) -> bool {
    one.status == other.status && one.payload == other.payload
}

/// The calls no message answers, in the order they were made.
pub(crate) fn unanswered(entries: &[Entry]) -> impl Iterator<Item = &ToolCall> {
    let answered = |call: &ToolCall| {
        entries.iter().any(
            |entry| matches!(&entry.message, Message::Tool(result) if result.tool_call_id == call.id),
        )
    };
    entries
        .iter()
        .flat_map(|entry| calls_of(&entry.message))
        .filter(move |call| !answered(call))
}

/// Whether a thread keeps a state: one that a page would read in one event. It is as it was afterwards.
#[cfg(feature = "axum")]
pub(crate) fn keeps(state: &mut Value) -> bool {
    if patch::count_values(state) > MAX_STATE {
        return false;
    }
    let event = replay::state_event(state.take());
    let size = replay::size_of(&event);
    if let Event::StateSnapshot(event) = event {
        *state = event.snapshot;
    }
    size.is_some()
}

/// Whether a run keeps this under one name: see [`KEPT_VALUES`]. One that is nested deeper than a state may be is
/// not written, so it is not kept either.
#[cfg(feature = "axum")]
pub(crate) fn keeps_under_a_name(value: &Value) -> bool {
    let mut count = Count(0);
    let is_written = crate::sse::write_json(value, &mut count).is_ok();
    is_written && count.0 <= KEPT_BYTES && patch::count_values(value) <= KEPT_VALUES
}

/// The id of a message. One of an unknown role has none.
pub(crate) fn id_of(message: &Message) -> Option<&str> {
    Some(match message {
        Message::Developer(message) => &message.id,
        Message::System(message) => &message.id,
        Message::Assistant(message) => &message.id,
        Message::User(message) => &message.id,
        Message::Tool(message) => &message.id,
        Message::Activity(message) => &message.id,
        Message::Reasoning(message) => &message.id,
        Message::Unknown(_) => return None,
    })
}

pub(crate) fn calls_of(message: &Message) -> impl Iterator<Item = &ToolCall> {
    let calls = match message {
        Message::Assistant(message) => message.tool_calls.as_deref(),
        _ => None,
    };
    calls.unwrap_or_default().iter()
}

/// How long `value` is as JSON.
pub(crate) fn json_size(value: &impl Serialize) -> usize {
    let mut count = Count(0);
    // It fails for no message. If one did, it would take all the room.
    serde_json::to_writer(&mut count, value).map_or(usize::MAX, |()| count.0)
}

/// About how much memory `value` takes: its JSON, and a fixed weight for each
/// value and object in it. Many small ones take up to 85 times their text. This
/// is an estimate: at least about half of the truth, and too much for some shapes.
pub(crate) fn memory_size(value: &impl Serialize) -> usize {
    struct Weigh;
    impl Formatter for Weigh {
        fn begin_object<W: Write + ?Sized>(&mut self, out: &mut W) -> io::Result<()> {
            out.write_all(&[b' '; OBJECT_WEIGHT])
        }
        fn begin_array_value<W: Write + ?Sized>(&mut self, out: &mut W, _: bool) -> io::Result<()> {
            out.write_all(&[b' '; VALUE_WEIGHT])
        }
        fn begin_object_value<W: Write + ?Sized>(&mut self, out: &mut W) -> io::Result<()> {
            out.write_all(&[b' '; VALUE_WEIGHT])
        }
    }
    let mut count = Count(0);
    let written = value.serialize(&mut Serializer::with_formatter(&mut count, Weigh));
    written.map_or(usize::MAX, |()| count.0)
}

/// Counts what is written, and keeps none of it.
pub(crate) struct Count(pub(crate) usize);

impl Write for Count {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 += bytes.len();
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Why a store did not do what it was asked.
#[derive(Debug)]
#[non_exhaustive]
pub enum StoreError {
    /// The thread is not at the revision the change was made on.
    Conflict,
    /// The store itself failed. The page only learns that it did, so write the
    /// reason to your log.
    Failed(Box<dyn error::Error + Send + Sync>),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Conflict => f.write_str("the thread has changed or was deleted"),
            Self::Failed(error) => write!(f, "the thread store failed: {error}"),
        }
    }
}

impl error::Error for StoreError {}

/// A thread as it is in the store.
#[derive(Debug, Clone, PartialEq)]
pub struct Stored {
    /// The conversation.
    pub thread: Thread,
    /// Changes with every save. A number is never used twice for a thread, also
    /// not after it was deleted and made again.
    pub revision: u64,
}

/// Keeps the threads. [`MemoryThreadStore`] is the one to start with.
///
/// **Every call names the owner.** A thread id is not a permission: anyone can
/// guess one. The key of a thread is the owner and the id together, and a thread
/// of another owner is answered like one that does not exist.
///
/// [`save`](Self::save) compares and writes in one step, as
/// `UPDATE … SET revision = … WHERE owner = … AND id = … AND revision = …` does.
/// So two servers that share a store lose no message: one of the two has to
/// read again. It also keeps a run that ends late from bringing back a thread
/// that was deleted meanwhile.
///
/// A [`Thread`] is saved whole. It reads and writes itself with serde.
///
/// **Log your own failures.** The page only learns that the store failed, and
/// the save of a run that was stopped or dropped has no caller to report to.
pub trait ThreadStore: Send + Sync {
    /// The thread, or `None` if this owner has none with this id.
    fn load<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>>;

    /// Saves the thread over the revision it was read at, `None` for a new one,
    /// and gives its new revision. [`StoreError::Conflict`] if it is at another
    /// one by now, or gone.
    ///
    /// Three things a database gets wrong without an error:
    ///
    /// - `None` is a plain `INSERT`, and a duplicate key is a `Conflict`. An
    ///   upsert loses the messages of a thread that was made meanwhile.
    /// - The new revision comes from a sequence of the whole table or is a random
    ///   number, never `revision + 1`. A thread that is deleted and made again
    ///   would count from the start, and a late run of the old one overwrite it.
    /// - The owner and the id are compared byte for byte. Many databases ignore
    ///   case or spaces at the end, and `Ada` would then read the threads of `ada`.
    fn save<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>>;

    /// Deletes one thread, if this owner has it.
    fn delete<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), StoreError>>;

    /// Deletes every thread of an owner.
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>>;
}

/// So that an application keeps a handle on the store it gave to an endpoint.
impl<T: ThreadStore + ?Sized> ThreadStore for Arc<T> {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        (**self).load(owner, thread_id)
    }

    fn save<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        (**self).save(owner, thread_id, over, thread)
    }

    fn delete<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), StoreError>> {
        (**self).delete(owner, thread_id)
    }

    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        (**self).delete_owner(owner)
    }
}

/// What a thread weighs at least, for all that is not its text.
const LEAST_WEIGHT: usize = 16_384;
/// What a value inside a thread weighs beside its text.
const VALUE_WEIGHT: usize = 64;
/// What an object weighs more. The smallest map takes some 600 bytes.
const OBJECT_WEIGHT: usize = 256;
/// How often threads that nobody asks for are looked through.
const SWEEP: Duration = Duration::from_secs(60);

/// Keeps nothing: every thread is a new one, and no run leaves anything behind.
///
/// For a job with one run and no conversation, such as a build or an import. It
/// wants what every request gets (the site it came from, the owner, the limits, one
/// run at a time for a thread id, the same refusals) and nothing of a thread: no
/// history, no state, no replay.
///
/// ```
/// use forma_ag_ui::{NoThreadStore, RunEndpoint};
///
/// let jobs = RunEndpoint::new(NoThreadStore);
/// ```
///
/// The handler does what can fail before the first event **before** it calls
/// `RunRequest::respond`, and answers with a [`Rejection`](crate::Rejection) when
/// it does: an HTTP error, where a stream would have to start and then fail.
#[derive(Debug, Clone, Copy, Default)]
pub struct NoThreadStore;

impl ThreadStore for NoThreadStore {
    fn load<'a>(
        &'a self,
        _: &'a str,
        _: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        Box::pin(async { Ok(None) })
    }

    fn save<'a>(
        &'a self,
        _: &'a str,
        _: &'a str,
        over: Option<u64>,
        _: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        // A run saves when it begins and when it ends, each time over the revision it got.
        Box::pin(async move { Ok(over.map_or(1, |revision| revision.wrapping_add(1))) })
    }

    fn delete<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        Box::pin(async { Ok(()) })
    }

    fn delete_owner<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        Box::pin(async { Ok(()) })
    }
}

/// Threads in the memory of this process. A restart loses them, and another
/// process does not see them.
///
/// A thread that is not used for 24 hours is forgotten. All threads together
/// hold 256 MiB. When they would hold more, the owner who holds most loses the
/// thread they have not used for longest. So one owner cannot push others out,
/// but many can. An application that gives each visitor a key has to limit how
/// many it gives, or bring a store of its own.
#[derive(Debug)]
pub struct MemoryThreadStore {
    idle: Duration,
    bytes: usize,
    threads: Mutex<Threads>,
}

#[derive(Debug, Default)]
struct Threads {
    owners: HashMap<String, Owned>,
    weight: usize,
    revision: u64,
    swept: Option<Instant>,
}

#[derive(Debug, Default)]
struct Owned {
    threads: HashMap<String, Held>,
    weight: usize,
}

#[derive(Debug)]
struct Held {
    stored: Stored,
    weight: usize,
    used: Instant,
}

impl Default for MemoryThreadStore {
    fn default() -> Self {
        Self {
            idle: Duration::from_secs(24 * 60 * 60),
            bytes: 268_435_456,
            threads: Mutex::default(),
        }
    }
}

impl MemoryThreadStore {
    /// An empty store with the default bounds.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets how long a thread stays that nobody uses.
    #[must_use]
    pub fn idle(mut self, idle: Duration) -> Self {
        self.idle = idle;
        self
    }

    /// Sets how many bytes all threads hold together. A thread counts as its
    /// JSON, 64 bytes for each value in it and 256 more for each object, and as
    /// 16 KiB at least. That is an estimate of the memory it takes. The process
    /// can hold about twice as much.
    #[must_use]
    pub fn bytes(mut self, bytes: usize) -> Self {
        self.bytes = bytes;
        self
    }

    /// The threads, without the ones that have expired.
    fn lock(&self) -> MutexGuard<'_, Threads> {
        let mut threads = self.threads.lock().unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        let every = SWEEP.min(self.idle);
        if threads.swept.is_none_or(|at| now - at >= every) {
            threads.swept = Some(now);
            let mut freed = 0;
            threads.owners.retain(|_, owned| {
                owned.threads.retain(|_, held| {
                    let stays = now - held.used < self.idle;
                    if !stays {
                        freed += held.weight;
                        owned.weight -= held.weight;
                    }
                    stays
                });
                !owned.threads.is_empty()
            });
            threads.weight -= freed;
        }
        threads
    }

    fn load_now(&self, owner: &str, thread_id: &str) -> Option<Stored> {
        let mut threads = self.lock();
        let owned = threads.owners.get_mut(owner)?;
        let held = owned.threads.get_mut(thread_id)?;
        if held.used.elapsed() >= self.idle {
            return None;
        }
        held.used = Instant::now();
        Some(held.stored.clone())
    }

    fn save_now(
        &self,
        owner: &str,
        thread_id: &str,
        over: Option<u64>,
        thread: &Thread,
    ) -> Result<u64, StoreError> {
        let weight = memory_size(thread).max(LEAST_WEIGHT);
        let mut threads = self.lock();
        let held = threads.held(owner, thread_id);
        let live = held.filter(|held| held.used.elapsed() < self.idle);
        if live.map(|held| held.stored.revision) != over {
            return Err(StoreError::Conflict);
        }
        threads.remove(owner, thread_id);
        threads.revision += 1;
        let revision = threads.revision;
        let owned = threads.owners.entry(owner.to_owned()).or_default();
        owned.weight += weight;
        owned.threads.insert(
            thread_id.to_owned(),
            Held {
                stored: Stored {
                    thread: thread.clone(),
                    revision,
                },
                weight,
                used: Instant::now(),
            },
        );
        threads.weight += weight;
        while threads.weight > self.bytes {
            let Some((owner, thread_id)) = threads.next_to_go() else {
                break;
            };
            threads.remove(&owner, &thread_id);
        }
        Ok(revision)
    }
}

impl Threads {
    fn held(&self, owner: &str, thread_id: &str) -> Option<&Held> {
        self.owners.get(owner)?.threads.get(thread_id)
    }

    fn remove(&mut self, owner: &str, thread_id: &str) {
        let Some(owned) = self.owners.get_mut(owner) else {
            return;
        };
        if let Some(held) = owned.threads.remove(thread_id) {
            owned.weight -= held.weight;
            self.weight -= held.weight;
        }
        if owned.threads.is_empty() {
            self.owners.remove(owner);
        }
    }

    fn next_to_go(&self) -> Option<(String, String)> {
        let (owner, owned) = self.owners.iter().max_by_key(|(_, owned)| owned.weight)?;
        let (thread_id, _) = owned.threads.iter().min_by_key(|(_, held)| held.used)?;
        Some((owner.clone(), thread_id.clone()))
    }
}

/// Nothing here waits, so each future is ready at once.
impl ThreadStore for MemoryThreadStore {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        Box::pin(async move { Ok(self.load_now(owner, thread_id)) })
    }

    fn save<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move { self.save_now(owner, thread_id, over, thread) })
    }

    fn delete<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), StoreError>> {
        Box::pin(async move {
            self.lock().remove(owner, thread_id);
            Ok(())
        })
    }

    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        Box::pin(async move {
            let mut threads = self.lock();
            if let Some(owned) = threads.owners.remove(owner) {
                threads.weight -= owned.weight;
            }
            Ok(())
        })
    }
}
