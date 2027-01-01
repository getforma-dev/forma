//! What is on record afterwards: who approved what, which tools ran, and what
//! each run cost.

use std::borrow::Cow;
use std::collections::hash_map::RandomState;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::future::Future;
use std::hash::{BuildHasher, Hasher};
use std::io::{self, Write};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

use serde::{Serialize, Serializer};
use serde_json::{Map, Value};

#[cfg(feature = "axum")]
use crate::interrupt::ResumeError;
use crate::interrupt::{rfc3339, Answer};
use crate::store::{json_size, memory_size, Thread};
use crate::trust::TrustedInput;
use crate::types::{Event, Interrupt, ResumeEntryStatus, RunFinishedOutcome, TokenUsage};

/// How much memory the records that wait for the sink may take, about.
const ROOM: usize = 8_388_608;
/// The largest content that is kept in a record, as JSON.
const MAX_KEPT: usize = 65_536;
/// The longest id that stands in a record as it is.
const MAX_PLAIN_ID: usize = 128;

/// Where the records go: a file, a table, a log.
///
/// It is called for one record after the other, on a thread of its own. So it may
/// block, and no run waits for it. What it does not take is lost, and
/// [`Audit::lost`] counts it: when it gives an error, when it panics, and when it
/// is so slow that 8 MiB of records wait. A sink that wants to try again does so
/// before it returns.
///
/// **Log your own failures.** The endpoint counts them, and knows no reason.
pub trait AuditSink: Send {
    /// Writes one record down.
    ///
    /// # Errors
    ///
    /// When the record is not written. It does not come again.
    fn record(&mut self, record: &AuditRecord) -> io::Result<()>;
}

/// Writes each record as one line of JSON, and flushes after each.
///
/// Give it a writer that writes at once, such as a `File` that was opened to append.
/// If a line could not be written whole, the next one begins on a line of its own.
///
/// So does the first one, because the server before this one may have died in the middle
/// of a line. That leaves an empty line where it did not, at each start. Skip those.
#[derive(Debug)]
pub struct JsonLines<W> {
    to: W,
    is_cut: bool,
}

impl<W: Write + Send> JsonLines<W> {
    /// Lines for this writer.
    pub fn new(to: W) -> Self {
        // Nobody knows how the writer was left.
        Self { to, is_cut: true }
    }
}

impl<W: Write + Send> AuditSink for JsonLines<W> {
    fn record(&mut self, record: &AuditRecord) -> io::Result<()> {
        let mut line = Vec::new();
        if self.is_cut {
            line.push(b'\n');
        }
        serde_json::to_writer(&mut line, record)?;
        line.push(b'\n');
        let mut rest = line.as_slice();
        while !rest.is_empty() {
            match self.to.write(rest) {
                Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
                Ok(written) => {
                    rest = rest.get(written..).unwrap_or_default();
                    self.is_cut = !rest.is_empty();
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => return Err(error),
            }
        }
        self.to.flush()
    }
}

/// One thing that happened, and to whom it belongs.
///
/// As JSON it is one flat object. A log is one [`Audit`], so another `log` after the
/// first means that the server was started again. Within a log `n` counts up by one.
/// So `log` and `n` together are the key of a record.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[non_exhaustive]
pub struct AuditRecord {
    /// The log this record belongs to: 16 characters, by chance.
    pub log: String,
    /// Its number in the log, from 1.
    pub n: u64,
    /// How many records right before this one did not reach the sink.
    #[serde(skip_serializing_if = "is_zero")]
    pub lost: u64,
    /// When it happened, by the clock of this server.
    #[serde(serialize_with = "as_text")]
    pub time: SystemTime,
    /// Who: the key that the application's `Owner` gave for the request, as it is.
    pub owner: String,
    /// The conversation, as [`recorded_id`] writes it.
    pub thread: String,
    /// The run, as [`recorded_id`] writes it. Of an answer that was refused it is the
    /// run that the request asked for, which never began.
    pub run: String,
    /// What happened.
    #[serde(flatten)]
    pub event: AuditEvent,
}

#[allow(clippy::trivially_copy_pass_by_ref)] // as serde asks for it
fn is_zero(count: &u64) -> bool {
    *count == 0
}

fn as_text<S: Serializer>(time: &SystemTime, to: S) -> Result<S::Ok, S::Error> {
    to.serialize_str(&rfc3339(*time))
}

/// What a record says. Each one is written after what it says has happened, and
/// what was approved is on record before the work it allows begins.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "event", rename_all_fields = "camelCase")]
#[non_exhaustive]
pub enum AuditEvent {
    /// A run of the agent began. If no `run.ended` follows, it is open still, or the
    /// server died in the middle of it.
    #[serde(rename = "run.began")]
    RunBegan {
        /// The run that started this one, as the page says.
        #[serde(skip_serializing_if = "Option::is_none")]
        parent: Option<String>,
    },
    /// The run is over, and its thread is saved, unless the code is `THREAD_NOT_SAVED` or `KEPT_TOO_LARGE`.
    #[serde(rename = "run.ended")]
    RunEnded {
        /// How it ended.
        outcome: RunEnd,
        /// The code of an error.
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<String>,
        /// Who stopped it, if it was cancelled.
        #[serde(skip_serializing_if = "Option::is_none")]
        stopped_by: Option<StoppedBy>,
        /// The calls it made that had no result by then: the page has to run the tool, a
        /// question waits, or the run was cut. For the last, nobody knows whether the
        /// tool did its work.
        #[serde(skip_serializing_if = "Vec::is_empty")]
        open: Vec<OpenCall>,
        /// The tokens, from [`Run::set_usage`](crate::Run::set_usage). `None` if the
        /// application gave none, which is not the same as no cost.
        usage: Option<Vec<TokenUsage>>,
    },
    /// The run stopped to ask a person. The question is with the thread, and the page
    /// gets it next. When it is shown again there is no second record.
    #[serde(rename = "approval.asked")]
    ApprovalAsked {
        /// The id of the interrupt, which its thread uses once.
        question: String,
        /// Its `reason`.
        #[serde(flatten)]
        name: Name,
        /// The tool call it is about.
        #[serde(skip_serializing_if = "Option::is_none")]
        call: Option<String>,
        /// Until when it can be approved.
        #[serde(skip_serializing_if = "Option::is_none")]
        expires_at: Option<String>,
        /// The words that the person is shown.
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<Content>,
        /// What the form is made from.
        #[serde(skip_serializing_if = "Option::is_none")]
        response_schema: Option<Content>,
        /// What the application put beside it.
        #[serde(skip_serializing_if = "Option::is_none")]
        metadata: Option<Content>,
    },
    /// An answer to a question came. When a page sends the answers that counted once
    /// more, there is no second record.
    #[serde(rename = "approval.answered")]
    ApprovalAnswered {
        /// The id of the interrupt.
        question: String,
        /// Its `reason`, if the thread still has it.
        #[serde(flatten, skip_serializing_if = "Option::is_none")]
        name: Option<Name>,
        /// What the server took it for.
        outcome: AnswerOutcome,
        /// The code that the page got, if the whole request was refused. The answer did not
        /// count then, as far as this server knows. With `STORE_FAILED` the store may have
        /// it nevertheless: then a later run is given it `again`.
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<&'static str>,
        /// How many answers were in the request, if none of them counted. This record is
        /// for all of them then.
        #[serde(skip_serializing_if = "Option::is_none")]
        entries: Option<usize>,
        /// What came with the answer.
        #[serde(skip_serializing_if = "Option::is_none")]
        payload: Option<Content>,
    },
    /// The application begins what an answer allows: [`ToolUse::under`].
    #[serde(rename = "approval.used")]
    ApprovalUsed {
        /// The id of the interrupt.
        question: String,
        /// The tool that runs next.
        tool: &'static str,
        /// What the server took the answer for.
        answer: AnswerOutcome,
        /// An earlier run was given the same answer, and may have done this work or a
        /// part of it.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        again: bool,
    },
    /// A tool ran, or its call was settled in another way: the outcome says which.
    #[serde(rename = "tool.settled")]
    ToolSettled {
        /// The id of the call. None for work that no call of the thread asked for.
        #[serde(skip_serializing_if = "Option::is_none")]
        call: Option<String>,
        /// The tool.
        #[serde(flatten)]
        name: Name,
        /// Where it ran.
        place: Place,
        /// What became of it.
        outcome: ToolOutcome,
        /// `STORE_FAILED` if the page brought the result and it could not be saved. The page
        /// sends it again. If the store has it nevertheless, this stays the only record of
        /// the call. If not, the next one is without a code.
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<&'static str>,
        /// Why it was allowed. `None` if nothing here knows of a consent.
        consent: Option<Consent>,
        /// The arguments of the call.
        #[serde(skip_serializing_if = "Option::is_none")]
        arguments: Option<Content>,
        /// What it gave back.
        #[serde(skip_serializing_if = "Option::is_none")]
        result: Option<Content>,
    },
    /// A person used something on a surface, and this server had offered it. Whether the
    /// application did what it asks is in the tools that ran.
    #[serde(rename = "action.taken")]
    ActionTaken {
        /// The name of the action.
        #[serde(flatten)]
        name: Name,
        /// The surface it was used on.
        surface: String,
        /// The component it was used on.
        component: String,
        /// When, by the clock of the page. The same press sent twice has the same time.
        pressed: String,
        /// The values that came with it.
        context: Content,
    },
    /// A person used something that this server does not offer now, or not so.
    #[serde(rename = "action.refused")]
    ActionRefused {
        /// Why, such as `ACTION_NOT_ISSUED`. What the page sent is not on record,
        /// because every word of it is the page's.
        code: &'static str,
    },
}

/// How a run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum RunEnd {
    /// It came to its end.
    Success,
    /// It stopped to ask.
    Interrupt,
    /// It was stopped, for no failure.
    Cancelled,
    /// It failed. The code says how.
    Error,
}

/// Who stopped a run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum StoppedBy {
    /// The page closed the connection: the person pressed stop or left, or the network
    /// broke. A server cannot tell these apart.
    Page,
    /// The page read nothing for 30 seconds.
    Stall,
    /// The application, with a `Canceller` or [`Run::cancel`](crate::Run::cancel).
    Application,
}

/// A call without a result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct OpenCall {
    /// The id of the call.
    pub call: String,
    /// The tool.
    #[serde(flatten)]
    pub name: Name,
    /// Who runs it.
    pub place: Place,
}

/// What the server took an answer for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum AnswerOutcome {
    /// A yes and nothing else: resolved without a payload where the question asks for
    /// none, or with `{"approved": true}`.
    Approved,
    /// A yes with more in it: `approved` is `true`, and the person filled in or changed
    /// something beside it.
    Changed,
    /// A no: cancelled in time, or `approved` is `false`.
    Declined,
    /// Cancelled when the time was over, and nothing else can be sent then. Whether the
    /// person would have said yes, or said anything, is not known.
    Expired,
    /// It counted, and only the application knows what it means: a payload that says
    /// nothing of `approved`, or none where the question asks for one.
    Unjudged,
    /// Refused: the time was over.
    TooLate,
    /// Refused: the question had an answer already, as from another tab.
    AnsweredBefore,
    /// Nobody asked this on this thread of this owner. It did not count.
    NotAsked,
    /// Refused: the answers did not settle each open question once.
    Incomplete,
}

/// Where a tool runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum Place {
    /// On this server.
    Server,
    /// On the page. What the record says of it is the page's word.
    Page,
}

/// What became of a tool call.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum ToolOutcome {
    /// It ran to its end.
    Ran,
    /// It gave an error, or the conversation went on while the page still ran it. A part
    /// of its work may be done, and in the second case all of it.
    Failed,
    /// The page says that it did not start: the person did not allow it, or the page
    /// could not run it.
    NotRun,
    /// It was started, and dropped before its end, as when the page went away. Nobody
    /// knows how much of its work is done.
    Unknown,
    /// The run wrote a result for the call, and the application did not say with
    /// [`TrustedInput::tool`] that a tool ran for it.
    Answered,
}

/// The consent that a tool ran under.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "by", rename_all = "camelCase")]
#[non_exhaustive]
pub enum Consent {
    /// A question of this server.
    Question {
        /// The id of the interrupt.
        question: String,
        /// What the server took the answer for.
        answer: AnswerOutcome,
    },
    /// The control of the page, as the page says.
    Page {
        /// What the page says of it.
        said: PageConsent,
    },
}

/// What a page says of the consent to one of its tools. `@getforma/ag-ui` sends it with
/// the result.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum PageConsent {
    /// The person allowed this one call.
    Allowed,
    /// The person had agreed to this tool before, for more than one call.
    Scope,
    /// Nobody was asked: the page declares that the tool changes nothing.
    ReadOnly,
    /// The person said no.
    Refused,
    /// The conversation went on before the person said anything.
    Unanswered,
    /// The control that asks failed.
    Failed,
    /// Nobody was asked, because the page could not run the call.
    NotRun,
}

impl PageConsent {
    fn read(said: &Value) -> Option<Self> {
        Some(match said.as_str()? {
            "allowed" => Self::Allowed,
            "scope" => Self::Scope,
            "readOnly" => Self::ReadOnly,
            "refused" => Self::Refused,
            "unanswered" => Self::Unanswered,
            "failed" => Self::Failed,
            "notRun" => Self::NotRun,
            _ => return None,
        })
    }

    fn lets_run(self) -> bool {
        matches!(self, Self::Allowed | Self::Scope | Self::ReadOnly)
    }
}

/// The name of a tool, a question or an action.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub enum Name {
    /// One that the application's own code vouches for.
    #[serde(rename = "name")]
    Ours(String),
    /// One that it does not, which a model may have made up: how many bytes it has.
    /// [`Audit::names`] lists those that a record may have.
    #[serde(rename = "unnamed")]
    Unlisted(usize),
}

/// Something that a person, an agent or a tool wrote.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[non_exhaustive]
pub struct Content {
    /// Its size: of a text its own, of anything else that of its JSON.
    pub bytes: usize,
    /// What it says, if the application keeps it ([`Audit::keep`]) and it has at most
    /// 65,536 bytes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
}

/// Content that a record can keep.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[non_exhaustive]
pub enum Kept {
    /// The words of a question.
    Message,
    /// The schema that the form of a question is made from.
    ResponseSchema,
    /// What the application put beside a question.
    Metadata,
    /// What a person sent with an answer.
    Payload,
    /// The arguments of a tool call.
    Arguments,
    /// What a tool gave back.
    Result,
    /// The values that came with an action.
    Context,
}

#[derive(Debug, Clone, Default)]
struct Settings {
    names: BTreeSet<&'static str>,
    kept: BTreeSet<Kept>,
}

impl Settings {
    fn name(&self, name: &str) -> Name {
        if self.names.contains(name) {
            Name::Ours(name.to_owned())
        } else {
            Name::Unlisted(name.len())
        }
    }

    fn text(&self, member: Kept, text: &str) -> Content {
        self.sized(member, text.len(), || Value::from(text))
    }

    fn json(&self, member: Kept, value: &impl Serialize) -> Content {
        let write = || serde_json::to_value(value).unwrap_or_default();
        self.sized(member, json_size(value), write)
    }

    fn sized(&self, member: Kept, bytes: usize, value: impl FnOnce() -> Value) -> Content {
        let is_kept = self.kept.contains(&member) && bytes <= MAX_KEPT;
        Content {
            bytes,
            value: is_kept.then(value),
        }
    }
}

/// The audit log of an endpoint. Give it to `RunEndpoint::audit`, and keep a clone to
/// ask what was lost, and to wait for the last records before the server stops.
///
/// ```
/// use forma_ag_ui::{Audit, JsonLines};
///
/// let audit = Audit::new(JsonLines::new(std::io::stdout())).names(&["approval", "issue_refund"]);
/// assert_eq!(audit.lost(), 0);
/// ```
#[derive(Clone)]
pub struct Audit {
    log: Arc<Log>,
    settings: Arc<Settings>,
}

impl fmt::Debug for Audit {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Audit")
            .field("log", &self.log.id)
            .field("lost", &self.lost())
            .field("settings", &self.settings)
            .finish_non_exhaustive()
    }
}

struct Log {
    id: String,
    line: Mutex<Line>,
    /// The bytes that wait.
    waiting: Arc<AtomicUsize>,
    lost: Arc<AtomicU64>,
}

/// Held for a moment only, so that the numbers and the times go up in the order of the
/// queue.
struct Line {
    n: u64,
    to: mpsc::Sender<Job>,
}

enum Job {
    Record(Box<AuditRecord>, usize),
    Flush(mpsc::Sender<()>),
}

impl Audit {
    /// A log that writes to this sink. The sink gets a thread of its own, which ends when
    /// the last clone of the log is gone and everything is written.
    ///
    /// # Panics
    ///
    /// When the system gives no thread.
    #[must_use]
    pub fn new(sink: impl AuditSink + 'static) -> Self {
        let (to, jobs) = mpsc::channel();
        let (waiting, lost) = (Arc::default(), Arc::default());
        let (freed, failed) = (Arc::clone(&waiting), Arc::clone(&lost));
        std::thread::spawn(move || write(sink, &jobs, &freed, &failed));
        // Seeded by the system, and another one each time.
        let id = RandomState::new().build_hasher().finish();
        Self {
            log: Arc::new(Log {
                id: format!("{id:016x}"),
                line: Mutex::new(Line { n: 0, to }),
                waiting,
                lost,
            }),
            settings: Arc::default(),
        }
    }

    /// Lists names that may stand in a record: tools of the server, the `reason` of your
    /// questions, actions of your surfaces. Of another name a record has the size, because
    /// a model may have made it up and put anything into it.
    ///
    /// Not needed for the tools of the page that the policy allows, and for those that
    /// [`TrustedInput::tool`] names.
    #[must_use]
    pub fn names(mut self, names: &[&'static str]) -> Self {
        Arc::make_mut(&mut self.settings).names.extend(names);
        self
    }

    /// Keeps this content in the records from now on, and not only its size.
    ///
    /// Then the log holds what people wrote and were shown, and it holds it longer than
    /// the conversation: whoever deletes a thread has to look here too.
    #[must_use]
    pub fn keep(mut self, content: Kept) -> Self {
        Arc::make_mut(&mut self.settings).kept.insert(content);
        self
    }

    /// How many records did not reach the sink, since this log began. Watch it: a number
    /// that grows says that the sink fails or cannot keep up.
    #[must_use]
    pub fn lost(&self) -> u64 {
        self.log.lost.load(Ordering::Relaxed)
    }

    /// Waits until the sink has had every record so far, for this long at most, and says
    /// whether it has. Call it when the server has stopped, or the last records are lost
    /// with the process. It blocks the thread, so on a runtime of one thread give it to
    /// `spawn_blocking`.
    #[must_use]
    pub fn flush(&self, wait: Duration) -> bool {
        let (done, is_done) = mpsc::channel();
        let sent = self.log.line().to.send(Job::Flush(done));
        sent.is_ok() && is_done.recv_timeout(wait).is_ok()
    }

    fn write(&self, of: &Whose, event: AuditEvent) {
        let mut record = Box::new(AuditRecord {
            log: self.log.id.clone(),
            n: 0,
            lost: 0,
            time: SystemTime::UNIX_EPOCH,
            owner: of.owner.clone(),
            thread: recorded_id(&of.thread_id).into_owned(),
            run: recorded_id(&of.run_id).into_owned(),
            event,
        });
        let weight = memory_size(&record);
        let mut line = self.log.line();
        line.n += 1;
        (record.n, record.time) = (line.n, SystemTime::now());
        let waiting = self.log.waiting.fetch_add(weight, Ordering::Relaxed);
        let has_room = waiting.saturating_add(weight) <= ROOM;
        if !has_room || line.to.send(Job::Record(record, weight)).is_err() {
            self.log.waiting.fetch_sub(weight, Ordering::Relaxed);
            self.log.lost.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// An answer for which the whole request is refused.
    #[cfg(feature = "axum")]
    pub(crate) fn refused_answer(
        &self,
        of: &Whose,
        error: &ResumeError,
        thread: &Thread,
        entries: usize,
    ) {
        let (id, outcome) = match error {
            ResumeError::Expired { id } => (id, AnswerOutcome::TooLate),
            ResumeError::Answered { id } => (id, AnswerOutcome::AnsweredBefore),
            ResumeError::NotPending { id } if thread.has_asked(id) => {
                (id, AnswerOutcome::AnsweredBefore)
            }
            ResumeError::NotPending { id } => (id, AnswerOutcome::NotAsked),
            ResumeError::Uncovered { id }
            | ResumeError::Repeated { id }
            | ResumeError::Status { id } => (id, AnswerOutcome::Incomplete),
        };
        let mut open = thread.interrupts().iter();
        let question = open.find(|interrupt| interrupt.id == *id);
        self.write(
            of,
            AuditEvent::ApprovalAnswered {
                question: recorded_id(id).into_owned(),
                name: question.map(|it| self.settings.name(&it.reason)),
                outcome,
                code: Some(error.code()),
                entries: Some(entries),
                payload: None,
            },
        );
    }
}

impl Log {
    fn line(&self) -> MutexGuard<'_, Line> {
        self.line.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// The thread of the sink.
fn write(
    mut sink: impl AuditSink,
    jobs: &mpsc::Receiver<Job>,
    waiting: &AtomicUsize,
    lost: &AtomicU64,
) {
    let mut last = 0;
    for job in jobs {
        match job {
            Job::Record(mut record, weight) => {
                record.lost = record.n - last - 1;
                // A sink that panics has not written it, and gets the next one.
                let written = catch_unwind(AssertUnwindSafe(|| sink.record(&record)));
                if matches!(written, Ok(Ok(()))) {
                    last = record.n;
                } else {
                    lost.fetch_add(1, Ordering::Relaxed);
                }
                waiting.fetch_sub(weight, Ordering::Relaxed);
            }
            Job::Flush(done) => {
                // Whoever asked may have stopped waiting.
                let _ = done.send(());
            }
        }
    }
}

/// An id the way a record has it, to find the records of a thread, a run, a call or a
/// question.
///
/// An id of up to 128 letters, digits and `-_.:/` is recorded as it is. A page and a
/// model choose some of the ids, so any other one could be a sentence. Of it the record
/// has a mark: `~` and 16 characters, always the same for the same id.
#[must_use]
pub fn recorded_id(id: &str) -> Cow<'_, str> {
    let is_plain = |byte: u8| byte.is_ascii_alphanumeric() || b"-_.:/".contains(&byte);
    if !id.is_empty() && id.len() <= MAX_PLAIN_ID && id.bytes().all(is_plain) {
        return id.into();
    }
    // FNV-1a. Two ids of one owner that were made to have the same mark mix up that
    // owner's records only.
    let hash = id.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("~{hash:016x}").into()
}

/// What the server takes this answer for. What is in it is not checked against the
/// schema of the question.
fn judged(answer: &Answer, is_late: bool) -> AnswerOutcome {
    if answer.entry.status != ResumeEntryStatus::Resolved {
        return match is_late {
            true => AnswerOutcome::Expired,
            false => AnswerOutcome::Declined,
        };
    }
    let Some(payload) = &answer.entry.payload else {
        return match answer.interrupt.response_schema {
            None => AnswerOutcome::Approved,
            Some(_) => AnswerOutcome::Unjudged,
        };
    };
    match payload.get("approved") {
        Some(Value::Bool(false)) => AnswerOutcome::Declined,
        Some(Value::Bool(true)) if payload.as_object().is_some_and(|it| it.len() == 1) => {
            AnswerOutcome::Approved
        }
        Some(Value::Bool(true)) => AnswerOutcome::Changed,
        _ => AnswerOutcome::Unjudged,
    }
}

/// Whose record it is.
#[derive(Clone)]
pub(crate) struct Whose {
    pub(crate) owner: String,
    pub(crate) thread_id: String,
    pub(crate) run_id: String,
}

/// The log, for one run. It is part of the [`TrustedInput`] and of the run's sink.
#[derive(Clone)]
pub(crate) struct RunAudit(Arc<RunLog>);

struct RunLog {
    audit: Audit,
    of: Whose,
    /// The questions that were answered when their time was over.
    late: Vec<String>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    has_begun: bool,
    /// What a person did, read from a request whose run is not saved yet. If it never is, the
    /// action does not count, and nobody hears of it.
    early: Vec<AuditEvent>,
    has_action: bool,
    /// The calls that have their record.
    told: BTreeSet<String>,
    /// The question that was answered about a call.
    consents: BTreeMap<String, Consent>,
}

impl fmt::Debug for RunAudit {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RunAudit")
    }
}

/// Two requests that say the same are the same, whoever writes them down.
impl PartialEq for RunAudit {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

#[cfg_attr(not(feature = "axum"), allow(dead_code))]
impl RunAudit {
    pub(crate) fn new(audit: Audit, of: Whose, late: Vec<String>) -> Self {
        Self(Arc::new(RunLog {
            audit,
            of,
            late,
            state: Mutex::default(),
        }))
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.0.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn settings(&self) -> &Settings {
        &self.0.audit.settings
    }

    pub(crate) fn write(&self, event: AuditEvent) {
        self.0.audit.write(&self.0.of, event);
    }

    /// Writes it once the run has begun.
    fn write_in_run(&self, event: AuditEvent) {
        let mut state = self.state();
        if state.has_begun {
            self.write(event);
        } else {
            state.early.push(event);
        }
    }

    /// Answers to questions that are not open. One record says how many there were.
    pub(crate) fn ignored_answers(&self, ids: &[String], was_asked: impl Fn(&str) -> bool) {
        let Some(id) = ids.first() else { return };
        let outcome = match was_asked(id) {
            true => AnswerOutcome::AnsweredBefore,
            false => AnswerOutcome::NotAsked,
        };
        let event = AuditEvent::ApprovalAnswered {
            question: recorded_id(id).into_owned(),
            name: None,
            outcome,
            code: None,
            entries: Some(ids.len()),
            payload: None,
        };
        self.write(event);
    }

    fn judged(&self, answer: &Answer) -> AnswerOutcome {
        judged(answer, self.0.late.contains(&answer.interrupt.id))
    }

    fn answer(&self, answer: &Answer, code: Option<&'static str>) -> AuditEvent {
        let settings = self.settings();
        let payload = answer.entry.payload.as_ref();
        AuditEvent::ApprovalAnswered {
            question: recorded_id(&answer.interrupt.id).into_owned(),
            name: Some(settings.name(&answer.interrupt.reason)),
            outcome: self.judged(answer),
            code,
            entries: None,
            payload: payload.map(|it| settings.json(Kept::Payload, it)),
        }
    }

    /// What the page brought: answers, and results of its tools. It says in `consents` why
    /// they ran.
    fn brought(
        &self,
        input: &TrustedInput,
        thread: &Thread,
        consents: &Map<String, Value>,
        code: Option<&'static str>,
    ) -> Vec<AuditEvent> {
        let settings = self.settings();
        let answers = input.answers().iter();
        let mut events: Vec<_> = answers.map(|answer| self.answer(answer, code)).collect();
        for result in input.results() {
            let call = thread.call(&result.tool_call_id);
            let said = consents
                .get(&result.tool_call_id)
                .and_then(PageConsent::read);
            let outcome = match (&result.error, said) {
                (Some(_), Some(said)) if !said.lets_run() => ToolOutcome::NotRun,
                (Some(_), _) => ToolOutcome::Failed,
                (None, _) => ToolOutcome::Ran,
            };
            events.push(AuditEvent::ToolSettled {
                call: Some(recorded_id(&result.tool_call_id).into_owned()),
                // Only a tool of the policy's waits for the page.
                name: Name::Ours(call.map(|it| it.function.name.clone()).unwrap_or_default()),
                place: Place::Page,
                outcome,
                code,
                consent: said.map(|said| Consent::Page { said }),
                arguments: call.map(|it| settings.text(Kept::Arguments, &it.function.arguments)),
                result: Some(result_of(settings, &result.content)),
            });
        }
        events
    }

    /// The store failed, so the request is refused with this code. It may have what the page
    /// brought all the same. When that comes again it passes for known, and no other record
    /// would say that a person gave the answer or that the tool ran.
    pub(crate) fn unsaved(
        &self,
        input: &TrustedInput,
        thread: &Thread,
        consents: &Map<String, Value>,
        code: &'static str,
    ) {
        for event in self.brought(input, thread, consents, Some(code)) {
            self.write(event);
        }
    }

    fn consent_of(&self, input: &TrustedInput, answer: &Answer) -> Consent {
        let mut known = input.answers().iter().chain(input.repeated_answers());
        Consent::Question {
            question: recorded_id(&answer.interrupt.id).into_owned(),
            // An answer from somewhere else allows nothing here.
            answer: match known.any(|known| known == answer) {
                true => self.judged(answer),
                false => AnswerOutcome::NotAsked,
            },
        }
    }

    /// The run is saved, and what its request brought counts now.
    pub(crate) fn began(
        &self,
        input: &TrustedInput,
        parent: Option<&str>,
        thread: &Thread,
        consents: &Map<String, Value>,
    ) {
        let mut events = vec![AuditEvent::RunBegan {
            parent: parent.map(|id| recorded_id(id).into_owned()),
        }];
        events.extend(self.brought(input, thread, consents, None));
        let mut state = self.state();
        for answer in input.answers().iter().chain(input.repeated_answers()) {
            if let Some(call) = &answer.interrupt.tool_call_id {
                let consent = self.consent_of(input, answer);
                state.consents.insert(call.clone(), consent);
            }
        }
        state.has_begun = true;
        events.append(&mut state.early);
        for event in events {
            self.write(event);
        }
    }

    /// The run wrote a result for a call.
    pub(crate) fn answered(&self, thread: &Thread, call_id: &str, content: &impl Serialize) {
        let consent = {
            let mut state = self.state();
            if !state.told.insert(call_id.to_owned()) {
                return;
            }
            state.consents.get(call_id).cloned()
        };
        let settings = self.settings();
        let call = thread.call(call_id);
        let name = call.map_or("", |it| &it.function.name);
        self.write(AuditEvent::ToolSettled {
            call: Some(recorded_id(call_id).into_owned()),
            name: settings.name(name),
            place: Place::Server,
            outcome: ToolOutcome::Answered,
            code: None,
            consent,
            arguments: call.map(|it| settings.text(Kept::Arguments, &it.function.arguments)),
            result: Some(result_of(settings, content)),
        });
    }

    /// The records of this end, to write once the thread is saved. `calls` have no result:
    /// each has its id, its tool and whether the page runs it.
    pub(crate) fn ending<'a>(
        &self,
        end: &Event,
        stopped_by: Option<StoppedBy>,
        calls: impl Iterator<Item = (&'a str, &'a str, bool)>,
    ) -> Vec<AuditEvent> {
        let settings = self.settings();
        let (outcome, code, usage, asked) = match end {
            Event::RunFinished(end) => {
                let (outcome, asked) = match &end.outcome {
                    Some(RunFinishedOutcome::Interrupt(it)) => {
                        (RunEnd::Interrupt, it.interrupts.as_slice())
                    }
                    Some(RunFinishedOutcome::Cancelled(_)) => (RunEnd::Cancelled, [].as_slice()),
                    _ => (RunEnd::Success, [].as_slice()),
                };
                (outcome, None, &end.usage, asked)
            }
            Event::RunError(end) => (
                RunEnd::Error,
                end.code.as_deref(),
                &end.usage,
                [].as_slice(),
            ),
            _ => return Vec::new(),
        };
        let question = |asked: &Interrupt| AuditEvent::ApprovalAsked {
            question: recorded_id(&asked.id).into_owned(),
            name: settings.name(&asked.reason),
            call: asked
                .tool_call_id
                .as_deref()
                .map(|id| recorded_id(id).into_owned()),
            // The guard of the run has checked that it is a time.
            expires_at: asked.expires_at.clone(),
            message: asked
                .message
                .as_ref()
                .map(|it| settings.text(Kept::Message, it)),
            response_schema: asked
                .response_schema
                .as_ref()
                .map(|it| settings.json(Kept::ResponseSchema, it)),
            metadata: asked
                .metadata
                .as_ref()
                .map(|it| settings.json(Kept::Metadata, it)),
        };
        let mut events: Vec<_> = asked.iter().map(question).collect();
        let state = self.state();
        let open = calls.filter(|(id, _, _)| !state.told.contains(*id));
        let plain = |text: &Option<String>| text.as_deref().map(|it| recorded_id(it).into_owned());
        events.push(AuditEvent::RunEnded {
            outcome,
            code: code.map(|code| recorded_id(code).into_owned()),
            stopped_by: (outcome == RunEnd::Cancelled)
                .then(|| stopped_by.unwrap_or(StoppedBy::Application)),
            open: open
                .map(|(id, name, is_page)| OpenCall {
                    call: recorded_id(id).into_owned(),
                    name: match is_page {
                        true => Name::Ours(name.to_owned()),
                        false => settings.name(name),
                    },
                    place: if is_page { Place::Page } else { Place::Server },
                })
                .collect(),
            usage: usage.as_ref().map(|usage| {
                let clean = |it: &TokenUsage| TokenUsage {
                    provider: plain(&it.provider),
                    model: plain(&it.model),
                    ..it.clone()
                };
                usage.iter().map(clean).collect()
            }),
        });
        events
    }
}

fn result_of(settings: &Settings, content: &impl Serialize) -> Content {
    // As the text of the tool, without quotes around it.
    match serde_json::to_value(content) {
        Ok(Value::String(text)) => settings.text(Kept::Result, &text),
        _ => settings.json(Kept::Result, content),
    }
}

/// What a person did on a surface, for [`TrustedInput::record_action`].
#[derive(Debug, Clone, Copy)]
#[non_exhaustive]
pub enum PersonAction<'a> {
    /// This server had offered it.
    Taken {
        /// The name of the action.
        name: &'a str,
        /// The surface.
        surface_id: &'a str,
        /// The component.
        component_id: &'a str,
        /// When, by the clock of the page.
        timestamp: &'a str,
        /// The values that came with it.
        context: &'a Map<String, Value>,
    },
    /// It had not, or not so.
    Refused {
        /// A code of the server's own.
        code: &'static str,
    },
}

impl TrustedInput {
    /// Names a tool that the server runs now, so that it is on record. Without an audit
    /// log it only runs.
    ///
    /// The name is fixed text of yours, so one that a model made up does not compile.
    ///
    /// ```
    /// # use forma_ag_ui::{Answer, TrustedInput};
    /// # async fn refund(input: &TrustedInput, answer: &Answer) -> std::io::Result<()> {
    /// # async fn pay_back(_: &Answer) -> std::io::Result<()> { Ok(()) }
    /// input.tool("issue_refund").under(answer).run(pay_back(answer)).await
    /// # }
    /// ```
    #[must_use = "nothing runs and nothing is on record before `run`"]
    pub fn tool(&self, name: &'static str) -> ToolUse<'_> {
        ToolUse {
            input: self,
            name,
            call: None,
            answer: None,
        }
    }

    /// Puts on record what a person did on a surface. `PageRequest::read` of `forma-a2ui`
    /// calls it. A request has one action at most, so the first one counts.
    pub fn record_action(&self, action: PersonAction<'_>) {
        let Some(audit) = &self.audit else { return };
        if std::mem::replace(&mut audit.state().has_action, true) {
            return;
        }
        let settings = audit.settings();
        audit.write_in_run(match action {
            PersonAction::Taken {
                name,
                surface_id,
                component_id,
                timestamp,
                context,
            } => AuditEvent::ActionTaken {
                name: settings.name(name),
                surface: recorded_id(surface_id).into_owned(),
                component: recorded_id(component_id).into_owned(),
                pressed: recorded_id(timestamp).into_owned(),
                context: settings.json(Kept::Context, context),
            },
            PersonAction::Refused { code } => AuditEvent::ActionRefused { code },
        });
    }
}

/// A tool that the server is about to run: [`TrustedInput::tool`].
#[derive(Debug, Clone, Copy)]
#[must_use = "nothing runs and nothing is on record before `run`"]
pub struct ToolUse<'a> {
    input: &'a TrustedInput,
    name: &'static str,
    call: Option<&'a str>,
    answer: Option<&'a Answer>,
}

impl<'a> ToolUse<'a> {
    /// The call of the thread that asks for it. When the run also writes the result of
    /// that call, there is still one record. Without this it is the call that the question
    /// is about, if it names one.
    pub fn call(mut self, tool_call_id: &'a str) -> Self {
        self.call = Some(tool_call_id);
        self
    }

    /// The answer that allows it. Look first whether it does: this only writes it down.
    pub fn under(mut self, answer: &'a Answer) -> Self {
        self.answer = Some(answer);
        self
    }

    /// Does the work, and gives back what it gives.
    ///
    /// That the answer is used is on record before the work begins, and that the tool ran
    /// after it, or that it failed. If this is dropped in between, as when the page goes
    /// away, the record says that the outcome is not known.
    ///
    /// # Errors
    ///
    /// Those of the work.
    pub async fn run<T, E>(self, work: impl Future<Output = Result<T, E>>) -> Result<T, E> {
        let Some(audit) = &self.input.audit else {
            return work.await;
        };
        let asked = self
            .answer
            .and_then(|it| it.interrupt.tool_call_id.as_deref());
        let call = self.call.or(asked);
        if let Some(call) = call {
            audit.state().told.insert(call.to_owned());
        }
        let consent = self.answer.map(|it| audit.consent_of(self.input, it));
        if let Some(Consent::Question { question, answer }) = &consent {
            let mut before = self.input.repeated_answers().iter();
            audit.write(AuditEvent::ApprovalUsed {
                question: question.clone(),
                tool: self.name,
                answer: *answer,
                again: before.any(|before| Some(before) == self.answer),
            });
        }
        let mut open = OpenTool {
            audit,
            call: call.map(|id| recorded_id(id).into_owned()),
            name: self.name,
            consent,
            outcome: ToolOutcome::Unknown,
        };
        let result = work.await;
        open.outcome = match result {
            Ok(_) => ToolOutcome::Ran,
            Err(_) => ToolOutcome::Failed,
        };
        result
    }
}

/// Writes its record when it goes, however that comes.
struct OpenTool<'a> {
    audit: &'a RunAudit,
    call: Option<String>,
    name: &'static str,
    consent: Option<Consent>,
    outcome: ToolOutcome,
}

impl Drop for OpenTool<'_> {
    fn drop(&mut self) {
        self.audit.write(AuditEvent::ToolSettled {
            call: self.call.take(),
            name: Name::Ours(self.name.to_owned()),
            place: Place::Server,
            outcome: self.outcome,
            code: None,
            consent: self.consent.take(),
            arguments: None,
            result: None,
        });
    }
}
