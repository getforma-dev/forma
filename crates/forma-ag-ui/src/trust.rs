//! What of a request the server believes.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::audit::RunAudit;
use crate::input::MAX_ID;
use crate::interrupt::Answer;
use crate::patch;
use crate::store::{calls_of, id_of, unanswered, Entry, Origin, Thread};
use crate::types::{
    ActivityMessage, ContentPart, Context, Message, PartSource, RunAgentInput, Tool, ToolCall,
    ToolMessage, ToolMessageContent, UserMessage, UserMessageContent,
};
use crate::Rejection;

/// The name of the custom event that says what a policy dropped.
pub const INPUT_DROPPED: &str = "forma.input.dropped";

/// How many names the event holds, and how many characters of each.
const NAMES: usize = 32;
const NAME_LENGTH: usize = 64;

/// Decides what of a request the server takes. [`DefaultTrustPolicy`] is the
/// strict one every endpoint starts with.
///
/// A policy of your own decides about more, and cannot loosen what the server
/// checks against its record under every policy: the history is the one in the
/// [`ThreadStore`](crate::ThreadStore), a run id and a message id are new, and a
/// tool result answers a call this server made on this thread and still waits
/// for ([`Thread::begin`]).
pub trait TrustPolicy: Send + Sync {
    /// Sorts the request into what is taken and what is dropped. `thread` is the
    /// server's record so far.
    ///
    /// # Errors
    ///
    /// When the request starts no run at all.
    fn admit(&self, input: RunAgentInput, thread: &Thread) -> Result<Admitted, Rejection>;
}

/// What a policy took from a request, and the names of what it did not.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Admitted {
    /// New messages for the history: the person's, and results of page tools.
    pub messages: Vec<Message>,
    /// The page tools this run may call.
    pub page_tools: Vec<Tool>,
    /// The state the run starts from.
    pub state: Value,
    /// Entries for the model's context. The values are the page's words.
    pub context: Vec<Context>,
    /// Values the page passed on for the application.
    pub forwarded_props: Map<String, Value>,
    /// What was dropped.
    pub dropped: Vec<Dropped>,
}

/// Something of a request that the server did not take: what it was, and its name.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct Dropped {
    /// What it was.
    pub kind: DroppedKind,
    /// A role, a tool's name, a call id, a key: never the content.
    pub name: String,
}

/// What a [`Dropped`] thing was.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum DroppedKind {
    /// A message, named by its role.
    Message,
    /// A field of a message that was taken.
    MessageField,
    /// A part of a message that was taken, named by its type.
    ContentPart,
    /// A tool result, named by the id of its call.
    ToolResult,
    /// A tool the page offers.
    Tool,
    /// A context entry, named by its description.
    Context,
    /// A key of `forwardedProps`.
    ForwardedProp,
    /// An entry of `resume` that answers nothing the thread waits for, named by
    /// the id of the interrupt.
    ResumeEntry,
}

impl Dropped {
    /// A name longer than 64 characters is cut.
    #[must_use]
    pub fn new(kind: DroppedKind, name: &str) -> Self {
        Self {
            kind,
            name: name.chars().take(NAME_LENGTH).collect(),
        }
    }
}

/// The value of the event: each name once, 32 at most, and how many more there were.
#[cfg_attr(not(feature = "axum"), allow(dead_code))]
pub(crate) fn dropped_value(dropped: &[Dropped]) -> Option<Value> {
    let names: BTreeSet<&Dropped> = dropped.iter().collect();
    if names.is_empty() {
        return None;
    }
    let shown: Vec<_> = names.iter().take(NAMES).collect();
    let more = names.len() - shown.len();
    Some(json!({"version": 1, "dropped": shown, "more": more}))
}

type Check<T> = Arc<dyn Fn(&T) -> bool + Send + Sync>;

/// Takes the person's words and nothing else. Each `allow_` method lets one
/// more thing in.
///
/// | Of the request | Without a call here |
/// |---|---|
/// | The person's message at the end | Taken: its id and its content |
/// | New messages of theirs right in front of it | Taken too. The request that first had them was refused, and the page still shows them |
/// | Any other message | Dropped. The history is the server's own |
/// | A message the history has | Skipped. The server's copy counts |
/// | The state | `{}` or none is taken, any other refuses the request |
/// | Tools, their results, context, forwarded properties | Dropped |
///
/// ```
/// use forma_ag_ui::{reads_as, result_reads_as, types::Tool, DefaultTrustPolicy};
/// use serde::Deserialize;
///
/// #[derive(Deserialize)]
/// #[serde(deny_unknown_fields)]
/// struct Dashboard { period: String }
///
/// #[derive(Deserialize)]
/// #[serde(deny_unknown_fields)]
/// struct Confirmed { yes: bool }
///
/// let confirm = Tool {
///     name: "confirm".into(),
///     description: "Asks the person a question".into(),
///     ..Default::default()
/// };
/// let policy = DefaultTrustPolicy::new()
///     .allow_state(reads_as::<Dashboard>)
///     .allow_page_tool(confirm, result_reads_as::<Confirmed>)
///     .allow_context("time zone")
///     .allow_forwarded_prop("forma");
/// ```
#[derive(Clone, Default)]
pub struct DefaultTrustPolicy {
    state: Option<Check<Value>>,
    tools: Vec<(Tool, Check<ToolMessageContent>)>,
    context: BTreeSet<String>,
    forwarded_props: BTreeSet<String>,
}

impl fmt::Debug for DefaultTrustPolicy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let tools: Vec<_> = self.tools.iter().map(|(tool, _)| &tool.name).collect();
        f.debug_struct("DefaultTrustPolicy")
            .field("state", &self.state.is_some())
            .field("tools", &tools)
            .field("context", &self.context)
            .field("forwarded_props", &self.forwarded_props)
            .finish()
    }
}

impl DefaultTrustPolicy {
    /// The strict policy.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Lets the page send a state that passes `check`, such as [`reads_as`] with
    /// a type of yours. Any other state refuses the request. It is not dropped,
    /// because changes are sent against the state the page has.
    #[must_use]
    pub fn allow_state(mut self, check: impl Fn(&Value) -> bool + Send + Sync + 'static) -> Self {
        self.state = Some(Arc::new(check));
        self
    }

    /// Lets the agent call a tool of the page's, when the page offers one with
    /// this name. The model is given this description and these parameters, not
    /// the ones in the request, which could hold instructions.
    ///
    /// A result has to pass `check`, such as [`result_reads_as`] with a type of
    /// yours. One that does not refuses the request, unless a question follows
    /// it: then it is dropped, and the call waits on. When the tool failed, the
    /// error is taken, and content that fails the check is dropped.
    #[must_use]
    pub fn allow_page_tool(
        mut self,
        tool: Tool,
        check: impl Fn(&ToolMessageContent) -> bool + Send + Sync + 'static,
    ) -> Self {
        self.tools.push((tool, Arc::new(check)));
        self
    }

    /// Lets context entries with this description in. The value stays the
    /// page's words.
    #[must_use]
    pub fn allow_context(mut self, description: impl Into<String>) -> Self {
        self.context.insert(description.into());
        self
    }

    /// Lets this key of `forwardedProps` in. The value stays unchecked.
    #[must_use]
    pub fn allow_forwarded_prop(mut self, key: impl Into<String>) -> Self {
        self.forwarded_props.insert(key.into());
        self
    }

    /// Whether the page repeats the result the thread has from it: as the thread
    /// has it, or in words the policy takes as the same.
    fn repeats(
        &self,
        result: ToolMessage,
        known: &ToolMessage,
        thread: &Thread,
        dropped: &mut Vec<Dropped>,
    ) -> bool {
        let says_the_same =
            |result: &ToolMessage| result.content == known.content && result.error == known.error;
        // A snapshot may have changed it to something that fails the check.
        if says_the_same(&result) {
            return true;
        }
        let tool = thread.call(&result.tool_call_id);
        tool.and_then(|call| self.admit_result(result, &call.function.name, dropped).ok())
            .is_some_and(|result| says_the_same(&result))
    }

    fn admit_result(
        &self,
        result: ToolMessage,
        tool: &str,
        dropped: &mut Vec<Dropped>,
    ) -> Result<ToolMessage, Rejection> {
        let (_, check) = self
            .tools
            .iter()
            .find(|(allowed, _)| allowed.name == tool)
            .ok_or(Rejection::ToolResultRefused)?;
        let mut content = result.content;
        if !check(&content) {
            if result.error.is_none() {
                return Err(Rejection::ToolResultInvalid);
            }
            content = ToolMessageContent::String(String::new());
            dropped.push(Dropped::new(DroppedKind::MessageField, "content"));
        }
        if let ToolMessageContent::Array(parts) = &mut content {
            drop_unknown_parts(parts, dropped);
        }
        drop_fields(
            dropped,
            [
                ("encryptedValue", result.encrypted_value.is_some()),
                ("metadata", result.metadata.is_some()),
                ("subagentRunId", result.subagent_run_id.is_some()),
            ],
        );
        Ok(ToolMessage {
            id: result.id,
            content,
            tool_call_id: result.tool_call_id,
            error: result.error,
            encrypted_value: None,
            metadata: None,
            subagent_run_id: None,
        })
    }
}

impl TrustPolicy for DefaultTrustPolicy {
    fn admit(&self, input: RunAgentInput, thread: &Thread) -> Result<Admitted, Rejection> {
        let mut admitted = Admitted {
            state: json!({}),
            ..Admitted::default()
        };
        let dropped = &mut admitted.dropped;

        let last = input.messages.len();
        let asks = last - ending(&input.messages, thread);
        let has_question = matches!(input.messages.last(), Some(Message::User(_)));
        let words: BTreeSet<String> = input.messages[asks..]
            .iter()
            .filter(|message| matches!(message, Message::User(_)))
            .filter_map(|message| id_of(message).map(str::to_owned))
            .collect();
        let mut answered = BTreeSet::new();
        let mut refused = None;
        let mut is_retry = false;
        for (index, message) in input.messages.into_iter().enumerate() {
            let at_the_end = index >= asks;
            let known = id_of(&message).and_then(|id| thread.entry(id));
            match message {
                Message::User(message) if at_the_end => {
                    let message = Message::User(admit_words(message, dropped));
                    match known {
                        None => admitted.messages.push(message),
                        // Asked again, as after a run that failed.
                        Some(known) if known.message == message => {}
                        Some(_) => return Err(Rejection::MessageIdUsed),
                    }
                }
                Message::Tool(result) => {
                    let call = result.tool_call_id.clone();
                    let known = known.and_then(|known| match &known.message {
                        Message::Tool(copy) if copy.tool_call_id == call => {
                            Some((copy, known.origin))
                        }
                        _ => None,
                    });
                    if let Some((known, origin)) = known {
                        // The server's copy counts. A page that now says something
                        // else, and asks nothing else, has to know that.
                        if at_the_end && origin == Origin::Page {
                            if !self.repeats(result, known, thread, dropped) {
                                return Err(Rejection::ToolResultRefused);
                            }
                            is_retry = true;
                        }
                        continue;
                    }
                    let wanted = thread.waiting_tool(&call);
                    match wanted.filter(|_| !answered.contains(&call)) {
                        Some(tool) => match free_id(&result.id, thread, &admitted.messages, &words)
                            .and_then(|()| self.admit_result(result, tool, dropped))
                        {
                            Ok(result) => {
                                answered.insert(call);
                                admitted.messages.push(Message::Tool(result));
                            }
                            Err(refusal) if at_the_end => return Err(refusal),
                            // The page sends it again each time. To refuse a
                            // question for it would close the conversation.
                            Err(refusal) => {
                                refused = Some(refusal);
                                dropped.push(Dropped::new(DroppedKind::ToolResult, &call));
                            }
                        },
                        // Nothing else asks for this run, so the page has to know.
                        None if index + 1 == last => return Err(Rejection::ToolResultRefused),
                        None => dropped.push(Dropped::new(DroppedKind::ToolResult, &call)),
                    }
                }
                _ if known.is_some() => {}
                message => dropped.push(Dropped::new(DroppedKind::Message, role_of(&message))),
            }
        }
        if let Some(refusal) = refused {
            // A late result stands behind its call, which is not the end. It
            // refuses a request in which nothing else asks for a run.
            if !has_question && !is_retry && admitted.messages.is_empty() {
                return Err(refusal);
            }
        }

        if let Some(state) = input.state.filter(|state| *state != json!({})) {
            if !self.state.as_ref().is_some_and(|check| check(&state)) {
                return Err(Rejection::StateRefused);
            }
            admitted.state = state;
        }

        let offered: BTreeSet<String> = input
            .tools
            .into_iter()
            .flatten()
            .map(|tool| tool.name)
            .collect();
        for (tool, _) in &self.tools {
            if offered.contains(&tool.name) {
                admitted.page_tools.push(tool.clone());
            }
        }
        for name in &offered {
            if !self.tools.iter().any(|(tool, _)| tool.name == *name) {
                dropped.push(Dropped::new(DroppedKind::Tool, name));
            }
        }

        for entry in input.context.into_iter().flatten() {
            if self.context.contains(&entry.description) {
                admitted.context.push(entry);
            } else {
                dropped.push(Dropped::new(DroppedKind::Context, &entry.description));
            }
        }

        match input.forwarded_props {
            None => {}
            Some(Value::Object(props)) => {
                for (key, value) in props {
                    if self.forwarded_props.contains(&key) {
                        admitted.forwarded_props.insert(key, value);
                    } else {
                        dropped.push(Dropped::new(DroppedKind::ForwardedProp, &key));
                    }
                }
            }
            // It has no keys that could be allowed.
            Some(_) => dropped.push(Dropped::new(DroppedKind::ForwardedProp, "forwardedProps")),
        }
        Ok(admitted)
    }
}

/// How many messages at the end ask for this run: the results that close it, or
/// the person's message with the new ones of theirs right in front of it. Those
/// were in a request that was refused, and the page still shows them.
fn ending(messages: &[Message], thread: &Thread) -> usize {
    let from_the_end = messages.iter().rev();
    let mut ids = BTreeSet::new();
    let mut is_new =
        |id: &str| id.len() <= MAX_ID && thread.message(id).is_none() && ids.insert(id.to_owned());
    match messages.last() {
        Some(Message::Tool(_)) => from_the_end
            .take_while(|message| matches!(message, Message::Tool(_)))
            .count(),
        Some(Message::User(_)) => from_the_end
            .take_while(|message| matches!(message, Message::User(message) if is_new(&message.id)))
            .count()
            .max(1),
        _ => 0,
    }
}

/// Whether a new result can have this id, next to the ids of the person's
/// `words` in the request. [`Thread::begin`] insists on it.
fn free_id(
    id: &str,
    thread: &Thread,
    new: &[Message],
    words: &BTreeSet<String>,
) -> Result<(), Rejection> {
    if id.len() > MAX_ID {
        return Err(Rejection::TooComplex);
    }
    let has_id = |message| id_of(message) == Some(id);
    let is_taken = thread.message(id).is_some() || thread.has_activity(id);
    if is_taken || new.iter().any(has_id) || words.contains(id) {
        return Err(Rejection::MessageIdUsed);
    }
    Ok(())
}

/// A message of the page's in a form that every page reads. Not for the thread.
#[cfg(feature = "axum")]
pub(crate) fn plain_words(message: Message) -> Message {
    let dropped = &mut Vec::new();
    match message {
        Message::User(message) => Message::User(admit_words(message, dropped)),
        Message::Tool(mut message) => {
            if let ToolMessageContent::Array(parts) = &mut message.content {
                drop_unknown_parts(parts, dropped);
            }
            Message::Tool(message)
        }
        message => message,
    }
}

/// What the person wrote, without what else the client put on the message.
fn admit_words(message: UserMessage, dropped: &mut Vec<Dropped>) -> UserMessage {
    let mut content = message.content;
    if let UserMessageContent::Array(parts) = &mut content {
        drop_unknown_parts(parts, dropped);
    }
    drop_fields(
        dropped,
        [
            ("encryptedValue", message.encrypted_value.is_some()),
            ("metadata", message.metadata.is_some()),
            ("name", message.name.is_some()),
            ("subagentRunId", message.subagent_run_id.is_some()),
        ],
    );
    UserMessage {
        id: message.id,
        content,
        subagent_run_id: None,
        name: None,
        encrypted_value: None,
        metadata: None,
    }
}

fn drop_fields<const N: usize>(dropped: &mut Vec<Dropped>, fields: [(&str, bool); N]) {
    let present = fields.iter().filter(|(_, is_there)| *is_there);
    dropped.extend(present.map(|(name, _)| Dropped::new(DroppedKind::MessageField, name)));
}

/// Drops the parts the standard does not describe, also one whose source is of
/// an unknown kind. The others are passed on as they are. An address or a file
/// handle in one is never opened here.
fn drop_unknown_parts(parts: &mut Vec<ContentPart>, dropped: &mut Vec<Dropped>) {
    let is_known = |source: &PartSource| !matches!(source, PartSource::Unknown(_));
    parts.retain(|part| {
        let (name, keep) = match part {
            ContentPart::Text(_) => ("text", true),
            ContentPart::Image(part) => ("image", is_known(&part.source)),
            ContentPart::Audio(part) => ("audio", is_known(&part.source)),
            ContentPart::Video(part) => ("video", is_known(&part.source)),
            ContentPart::Document(part) => ("document", is_known(&part.source)),
            ContentPart::Unknown(part) => (
                part.get("type").and_then(Value::as_str).unwrap_or_default(),
                false,
            ),
        };
        if !keep {
            dropped.push(Dropped::new(DroppedKind::ContentPart, name));
        }
        keep
    });
}

fn role_of(message: &Message) -> &str {
    match message {
        Message::Developer(_) => "developer",
        Message::System(_) => "system",
        Message::Assistant(_) => "assistant",
        Message::User(_) => "user",
        Message::Tool(_) => "tool",
        Message::Activity(_) => "activity",
        Message::Reasoning(_) => "reasoning",
        Message::Unknown(message) => message
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    }
}

/// Whether `value` reads as a `T`. A check for
/// [`allow_state`](DefaultTrustPolicy::allow_state).
///
/// Serde ignores a field it does not know, and it would then pass. Put
/// `#[serde(deny_unknown_fields)]` on the type.
#[must_use]
pub fn reads_as<T: DeserializeOwned>(value: &Value) -> bool {
    T::deserialize(value).is_ok()
}

/// A stored state is of a shape that this version of the application cannot read,
/// such as one of a later release after a rollback. **It is not an empty state**: a
/// run that started from an empty one would save over the real one. As a
/// [`Rejection`] it is an HTTP 500 with the code `STATE_UNREADABLE`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unreadable;

impl fmt::Display for Unreadable {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a stored state is of a shape that this version cannot read")
    }
}

impl std::error::Error for Unreadable {}

impl From<Unreadable> for Rejection {
    fn from(_: Unreadable) -> Self {
        Self::StateUnreadable
    }
}

/// The state that a thread has, and the default if no run has left any. A run that sets none leaves the
/// empty object that it started from, which is no state either.
pub(crate) fn read_state<S: DeserializeOwned + Default>(
    stored: Option<&Value>,
) -> Result<S, Unreadable> {
    let Some(state) = stored else {
        return Ok(S::default());
    };
    S::deserialize(state).or_else(|_| match state {
        Value::Object(none) if none.is_empty() => Ok(S::default()),
        _ => Err(Unreadable),
    })
}

/// Whether the content of a tool result is text that reads as a `T` in JSON. A
/// check for [`allow_page_tool`](DefaultTrustPolicy::allow_page_tool).
///
/// See [`reads_as`] about unknown fields.
#[must_use]
pub fn result_reads_as<T: DeserializeOwned>(content: &ToolMessageContent) -> bool {
    match content {
        ToolMessageContent::String(text) => serde_json::from_str::<T>(text).is_ok(),
        ToolMessageContent::Array(_) => false,
    }
}

/// A request the server has checked, with its history from the server's store.
/// Only the extractor makes one, so code that takes it cannot be handed a raw
/// request by mistake.
///
/// Admitted is not the same as true. What the page wrote is data: entries of the
/// history with [`Origin::Page`](crate::Origin::Page), the state, the context
/// and the forwarded properties. Give it to a model as user or tool content.
#[derive(Debug, Clone, PartialEq)]
pub struct TrustedInput {
    pub(crate) thread_id: String,
    pub(crate) run_id: String,
    pub(crate) history: Vec<Entry>,
    /// The id of the person's message this request ends with.
    pub(crate) asked: Option<String>,
    /// The ids of the messages this request brought: words of the person, and results.
    pub(crate) brought: Vec<String>,
    pub(crate) page_tools: Vec<Tool>,
    pub(crate) state: Value,
    pub(crate) context: Vec<Context>,
    pub(crate) forwarded_props: Map<String, Value>,
    pub(crate) answers: Vec<Answer>,
    pub(crate) repeated_answers: Vec<Answer>,
    pub(crate) activities: Vec<ActivityMessage>,
    pub(crate) kept: BTreeMap<String, Value>,
    pub(crate) unfinished: Vec<String>,
    /// The ids of the messages that the page has, with what this response sends it first.
    pub(crate) on_page: BTreeSet<String>,
    /// The state the thread's last run left.
    pub(crate) last_state: Option<Value>,
    /// Whether the page has all that was said, by a run that came to its end.
    pub(crate) page_is_current: bool,
    /// Whether the state is the server's, which no page has.
    pub(crate) state_is_servers: bool,
    /// Where its run is on record, if the endpoint has an audit log.
    pub(crate) audit: Option<RunAudit>,
}

/// What stands for the result of a call that has none, in
/// [`TrustedInput::answered_history`].
pub const NO_RESULT: &str = "No result came back: the run or the page ended before the tool answered. Nobody knows whether it did its work.";

impl TrustedInput {
    /// The conversation.
    #[must_use]
    pub fn thread_id(&self) -> &str {
        &self.thread_id
    }

    /// This run.
    #[must_use]
    pub fn run_id(&self) -> &str {
        &self.run_id
    }

    /// The conversation so far, the oldest first, with what this request added.
    #[must_use]
    pub fn history(&self) -> &[Entry] {
        &self.history
    }

    /// What the person asks: their message at the end of the request. A request that
    /// ends with none asks nothing, whatever the history ends with.
    ///
    /// It is there too when they ask the same message again, as after a run that
    /// failed. The history then goes on behind it, with what that run had said.
    /// Messages an earlier request did not bring through stand in front of it.
    #[must_use]
    pub fn question(&self) -> Option<&UserMessage> {
        let asked = self.asked.as_ref()?;
        self.history.iter().find_map(|entry| match &entry.message {
            Message::User(message) if message.id == *asked => Some(message),
            _ => None,
        })
    }

    /// Whether this request brought the [`question`](Self::question). If not, the
    /// thread had it already: the person asks it again, or it is the message that
    /// led to an interrupt, and the request brings only the answer.
    #[must_use]
    pub fn is_question_new(&self) -> bool {
        self.question()
            .is_some_and(|question| self.brought.contains(&question.id))
    }

    /// The results of page tools that this request brought. In the history each
    /// one is behind its call, which is not always the end.
    ///
    /// A result the thread already had is not listed, so that nothing is done
    /// twice for one answer. A page that sends its last result again, as after a
    /// run that failed, does get a run: with no results and no question. The
    /// result is in the history, so answer from there.
    #[must_use]
    pub fn results(&self) -> Vec<&ToolMessage> {
        let messages = self.history.iter().map(|entry| &entry.message);
        messages
            .filter_map(|message| match message {
                Message::Tool(result) if self.brought.contains(&result.id) => Some(result),
                _ => None,
            })
            .collect()
    }

    /// The calls in the history without a result, the oldest first. Many models
    /// refuse a history that has one, so give the model the
    /// [`answered_history`](Self::answered_history). Do not write an answer into the
    /// run: only the page answers a tool of its own, and it can still do so later.
    #[must_use]
    pub fn unanswered_calls(&self) -> Vec<&ToolCall> {
        unanswered(&self.history).collect()
    }

    /// The history as a model takes it: each call without a result is followed by
    /// one that says so, with the words of [`NO_RESULT`].
    ///
    /// That is how the agent hears of a tool that nobody answered, because the page
    /// was closed or the person went on. It is said to the model and not written
    /// down: a page that is still there may answer later, and its answer then stands
    /// in this place. An approval that nobody gave is not among these. The thread
    /// waits for it, and once its time is over the page can only cancel it.
    #[must_use]
    pub fn answered_history(&self) -> Vec<Cow<'_, Message>> {
        let open: BTreeSet<&str> = unanswered(&self.history).map(|call| &*call.id).collect();
        let mut told = Vec::with_capacity(self.history.len() + open.len());
        // The results that are there stand behind the call, and these behind them.
        let mut missing: Vec<&str> = Vec::new();
        let none = |id: &str| {
            Cow::Owned(Message::Tool(ToolMessage {
                id: format!("{id}/no-result"),
                content: ToolMessageContent::String(NO_RESULT.to_owned()),
                tool_call_id: id.to_owned(),
                error: Some(NO_RESULT.to_owned()),
                encrypted_value: None,
                metadata: None,
                subagent_run_id: None,
            }))
        };
        for Entry { message, .. } in &self.history {
            if !matches!(message, Message::Tool(_)) {
                told.extend(missing.drain(..).map(none));
            }
            told.push(Cow::Borrowed(message));
            let calls = calls_of(message).map(|call| &*call.id);
            missing.extend(calls.filter(|id| open.contains(id)));
        }
        told.extend(missing.into_iter().map(none));
        told
    }

    /// What earlier runs left on the page, such as surfaces: the last content of
    /// each activity, as this server sent it.
    #[must_use]
    pub fn activities(&self) -> &[ActivityMessage] {
        &self.activities
    }

    /// What an earlier run kept with the thread: [`Run::keep`](crate::Run::keep).
    #[must_use]
    pub fn kept(&self, name: &str) -> Option<&Value> {
        self.kept.get(name)
    }

    /// The ids of the messages that the agent wrote in a run that never came to its end: the page went away or was
    /// loaded again, or the run failed. They stand in the history as far as they came. Tell the person once that the
    /// rest is missing: after the next run that ends in order there are none here. Not every page shows them: see
    /// [`page_has`](Self::page_has).
    #[must_use]
    pub fn unfinished(&self) -> &[String] {
        &self.unfinished
    }

    /// Whether the page has the message with this id: its request named it, or the response begins with it. A tab that
    /// was opened before the first words of a thread has none of what another tab said, until it is loaded again. It is
    /// the page's word, so decide by it only what that page is told.
    #[must_use]
    pub fn page_has(&self, message_id: &str) -> bool {
        self.on_page.contains(message_id)
    }

    /// Whether a page whose activities were drawn from the state `shown` has what this
    /// server sent last, so that a change of them can be sent.
    ///
    /// Not when it missed a run, or another tab had one, or the last run stopped
    /// before its end. A server that does not know the thread, as after a restart,
    /// takes the page at its word.
    ///
    /// Where the state is the server's, no page has it, and `shown` is not looked at: the page names the last run.
    #[must_use]
    pub fn page_shows(&self, shown: &Value) -> bool {
        let last = self.last_state.as_ref();
        let is_same = || last.is_none_or(|last| patch::same(last, shown));
        self.page_is_current && (self.state_is_servers || is_same())
    }

    /// The page tools this run may call, as the application described them.
    ///
    /// Look here before you call one. A tool that is allowed and not in this list
    /// was not offered by the page. The run would treat a call to it as one of the
    /// server's own, and nobody could ever answer it.
    #[must_use]
    pub fn page_tools(&self) -> &[Tool] {
        &self.page_tools
    }

    /// The state the run starts from, `{}` if there is none. It is the page's. Of a
    /// page that missed a run it is the one this server has.
    #[must_use]
    pub fn state(&self) -> &Value {
        &self.state
    }

    /// The state the run starts from, as a type of the application's. Where no run
    /// has left one, and the page sent none, it is the default of the type.
    ///
    /// # Errors
    ///
    /// [`Unreadable`] when the thread has a state that this version cannot read,
    /// whatever the page sent: nothing may be saved over it. `?` makes the HTTP 500
    /// of it in a handler.
    pub fn state_as<S: DeserializeOwned + Default>(&self) -> Result<S, Unreadable> {
        let kept = read_state::<S>(self.last_state.as_ref())?;
        if self.state.as_object().is_some_and(Map::is_empty) {
            return Ok(kept);
        }
        read_state(Some(&self.state))
    }

    /// The context entries the application allows.
    #[must_use]
    pub fn context(&self) -> &[Context] {
        &self.context
    }

    /// The forwarded properties the application allows, their values unchecked.
    #[must_use]
    pub fn forwarded_props(&self) -> &Map<String, Value> {
        &self.forwarded_props
    }

    /// The answers to what the thread's last run stopped to ask: all of them, in
    /// the order they were raised, or none. Look here before
    /// [`question`](Self::question), and there too: a message that waited behind
    /// the interrupts comes with the answers, and no later request asks it again.
    /// It can also still be the message that led to the interrupts:
    /// [`is_question_new`](Self::is_question_new) tells the two apart.
    ///
    /// Each comes with the interrupt as this server kept it. Take what to do from
    /// there, and only the decision from the entry: [`Answer::is_yes`]. An answer is
    /// listed once. The payload is not checked against the response schema.
    #[must_use]
    pub fn answers(&self) -> &[Answer] {
        &self.answers
    }

    /// Answers that an earlier request brought, sent again by a page that did not
    /// hear of its run. That run may have done what they allow, or a part of it,
    /// or nothing, because it is stopped when the page goes away.
    ///
    /// So keep a record of what was done under the id of the interrupt, which is
    /// used once on a thread. Then do what is missing, and say what is done.
    #[must_use]
    pub fn repeated_answers(&self) -> &[Answer] {
        &self.repeated_answers
    }
}
