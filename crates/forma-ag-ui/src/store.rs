//! The server's own record of a conversation, and where it is kept.

use std::collections::{HashMap, VecDeque};
use std::io::{self, Write};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
// A test may pause the clock of the runtime. Without the feature there is none.
#[cfg(not(feature = "axum"))]
use std::time::Instant;
use std::{error, fmt};

use serde::{Deserialize, Serialize};
use serde_json::ser::{Formatter, Serializer};
#[cfg(feature = "axum")]
use tokio::time::Instant;

use crate::input::MAX_ID;
#[cfg(feature = "axum")]
use crate::interrupt::ResumeError;
use crate::interrupt::{Answer, PendingInterrupts};
use crate::limits::BoxFuture;
#[cfg(feature = "axum")]
use crate::types::ResumeEntry;
use crate::types::{Interrupt, Message, ToolCall};
use crate::Rejection;

/// How many messages a thread keeps. The oldest go first.
const KEPT_MESSAGES: usize = 200;
/// How many bytes of messages a thread keeps, as JSON: two of the largest requests.
const KEPT_BYTES: usize = 4_194_304;
/// How many run ids a thread remembers, so that none is used twice.
const KEPT_RUN_IDS: usize = 1_000;
/// The same for the ids of interrupts, so that no old answer fits a new question.
#[cfg(feature = "axum")]
const KEPT_INTERRUPT_IDS: usize = 1_000;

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
/// It is plain data for a [`ThreadStore`], as JSON or in memory. It keeps the
/// last 200 messages, up to 4 MiB of them as JSON, and the last 1,000 run ids
/// and interrupt ids. A call that is answered at last stays for that run, however
/// old it is, and so does what came after it. Of the answers to interrupts it
/// keeps those that one request brought last.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Thread {
    entries: Vec<Entry>,
    run_ids: VecDeque<String>,
    waiting: Vec<Waiting>,
    interrupts: PendingInterrupts,
    /// The answers that were taken last, to know them when they come again.
    answered: Vec<Answer>,
    interrupt_ids: VecDeque<String>,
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
            if self.message(id).is_some() {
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
        self.trim(&answered);
        Ok(())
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

    /// Lets the oldest go. A result does not stay without its call. The calls
    /// `answered` by this request stay with what follows them: a page whose
    /// result was taken must not find it gone. The next trim lets them go.
    fn trim(&mut self, answered: &[String]) {
        let mut room = KEPT_BYTES;
        let mut first = self.entries.len();
        for entry in self.entries.iter().rev().take(KEPT_MESSAGES) {
            let size = json_size(entry);
            // The newest stays, whatever its size: the request limits it.
            if size > room && first < self.entries.len() {
                break;
            }
            room = room.saturating_sub(size);
            first -= 1;
        }
        let is_answered =
            |entry: &Entry| calls_of(&entry.message).any(|call| answered.contains(&call.id));
        if let Some(call) = self.entries.iter().position(is_answered) {
            first = first.min(call);
        }
        if first > 0 {
            while matches!(self.entries.get(first), Some(entry) if matches!(entry.message, Message::Tool(_)))
            {
                first += 1;
            }
            self.entries.drain(..first);
            let mut waiting = std::mem::take(&mut self.waiting);
            waiting.retain(|waiting| self.call(&waiting.id).is_some());
            self.waiting = waiting;
        }
        let old = self.run_ids.len().saturating_sub(KEPT_RUN_IDS);
        self.run_ids.drain(..old);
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

    /// Takes the messages of a snapshot. One the thread had keeps its origin.
    pub(crate) fn replace(&mut self, messages: &[Message]) {
        let old = std::mem::take(&mut self.entries);
        let origins: HashMap<&str, Origin> = old
            .iter()
            .filter_map(|entry| Some((id_of(&entry.message)?, entry.origin)))
            .collect();
        self.entries = messages
            .iter()
            // Activities are for the page to draw, and no part of the conversation.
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
    /// result whose arguments are no JSON goes. A message that says nothing goes too.
    ///
    /// A call from before waits on, unless a snapshot answered it or took it out.
    pub(crate) fn finish(&mut self, in_order: bool, called: Vec<(String, String)>) {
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
        self.trim(&[]);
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
        Ok(taken)
    }

    /// Whether the thread has raised an interrupt with this id.
    fn has_asked(&self, interrupt_id: &str) -> bool {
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

fn calls_of(message: &Message) -> impl Iterator<Item = &ToolCall> {
    let calls = match message {
        Message::Assistant(message) => message.tool_calls.as_deref(),
        _ => None,
    };
    calls.unwrap_or_default().iter()
}

/// How long `value` is as JSON.
fn json_size(value: &impl Serialize) -> usize {
    let mut count = Count(0);
    // It fails for no message. If one did, it would take all the room.
    serde_json::to_writer(&mut count, value).map_or(usize::MAX, |()| count.0)
}

/// About how much memory `value` takes: its JSON, and a fixed weight for each
/// value and object in it. Many small ones take up to 85 times their text. This
/// is an estimate: at least about half of the truth, and too much for some shapes.
fn memory_size(value: &impl Serialize) -> usize {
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
struct Count(usize);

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
