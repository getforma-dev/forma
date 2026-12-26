//! The bytes of a request, read as a run input or refused.

use std::fmt;

use serde_json::error::Category;

use crate::check::MAX_DEPTH;
use crate::limits::Limits;
use crate::types::RunAgentInput;

/// The most JSON values one request holds beside its state. A small value costs
/// many times its text in memory, so the size of the body alone is no bound.
const MAX_VALUES: usize = 100_000;

/// The same for the state, which has room of its own: a page takes one of 100,000
/// values and has to send it with every request. It counts values and this counts
/// brackets and commas, of which one value brings two at most.
const MAX_STATE_MARKS: usize = 200_000;

/// The longest thread id, run id or message id, in bytes. The store keeps them.
pub(crate) const MAX_ID: usize = 256;

/// Why a request starts no run. It becomes an HTTP error with the JSON body
/// `{"error": …, "code": …}`, and no event stream is opened.
///
/// Both texts are fixed: neither repeats what the request held.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Rejection {
    /// Another site sent it, or it does not say who did.
    CrossSite,
    /// It is not a `POST`.
    Method,
    /// Its content type is not `application/json`.
    ContentType,
    /// The application gave an empty owner key.
    NoOwner,
    /// The owner sent more requests in a minute than [`Limits`] allows.
    TooManyRequests,
    /// The body is larger than [`Limits`] allows.
    BodyTooLarge,
    /// The body took longer than [`Limits`] allows.
    BodyTooSlow,
    /// The body ended early.
    BodyUnreadable,
    /// The body is not JSON.
    NotJson,
    /// The JSON is nested too deep, holds too many values, or an id is too long.
    TooComplex,
    /// The JSON is not a `RunAgentInput`: a known field is missing or malformed.
    NotARunInput,
    /// The thread has an open run.
    ThreadBusy,
    /// The owner has as many open runs as [`Limits`] allows.
    TooManyRuns,
    /// The thread has had a run with this id.
    RunIdUsed,
    /// A new message has the id of another message of the thread.
    MessageIdUsed,
    /// The state fails the application's check, or the application takes none.
    StateRefused,
    /// The request ends with a tool result that answers no call this thread waits for.
    ToolResultRefused,
    /// A tool result fails the check of its tool.
    ToolResultInvalid,
    /// An open interrupt has no entry in `resume`, and another one has.
    InterruptUncovered,
    /// An entry of `resume` names an interrupt this thread never raised.
    InterruptNotPending,
    /// Two entries of `resume` answer one interrupt.
    InterruptRepeated,
    /// An entry of `resume` resolves an interrupt whose time is over.
    InterruptExpired,
    /// The status of an entry of `resume` is not one of the standard's two.
    InterruptStatus,
    /// The thread took another answer to the interrupt before.
    InterruptAnswered,
    /// The application's [`RunBudget`](crate::RunBudget) said no.
    BudgetSpent,
    /// The thread changed while the request was read.
    ThreadChanged,
    /// The thread store failed.
    StoreFailed,
    /// The thread is not this owner's: see `RunRequest::owning`.
    ThreadNotYours,
    /// The thread has a state that this version of the application cannot read: see
    /// [`Unreadable`](crate::Unreadable).
    StateUnreadable,
    /// Your handler refuses it, for a reason of its own. The two texts are fixed
    /// here too, so nothing of the request gets into the answer.
    ByApplication {
        /// The HTTP status, 400 or above.
        status: u16,
        /// A code the page may act on.
        code: &'static str,
        /// A sentence for a person.
        message: &'static str,
    },
}

impl Rejection {
    /// The HTTP status.
    #[must_use]
    pub fn status(self) -> u16 {
        self.parts().0
    }

    /// A code the page may act on, such as `THREAD_BUSY`.
    #[must_use]
    pub fn code(self) -> &'static str {
        self.parts().1
    }

    /// A sentence for a person.
    #[must_use]
    pub fn message(self) -> &'static str {
        self.parts().2
    }

    #[rustfmt::skip] // a table
    fn parts(self) -> (u16, &'static str, &'static str) {
        match self {
            Self::CrossSite => (403, "CROSS_SITE", "This request did not come from this site."),
            Self::Method => (405, "METHOD_NOT_ALLOWED", "A run is asked for with POST."),
            Self::ContentType => (415, "NOT_JSON", "The content type of a run request is application/json."),
            Self::NoOwner => (401, "NO_OWNER", "Sign in to continue."),
            Self::TooManyRequests => (429, "TOO_MANY_REQUESTS", "Too many requests. Try again in a minute."),
            Self::BodyTooLarge => (413, "BODY_TOO_LARGE", "The request is too large."),
            Self::BodyTooSlow => (408, "BODY_TOO_SLOW", "The request took too long to arrive."),
            Self::BodyUnreadable => (400, "BODY_UNREADABLE", "The request did not arrive whole."),
            Self::NotJson => (400, "MALFORMED_JSON", "The request is not valid JSON."),
            Self::TooComplex => (400, "TOO_COMPLEX", "The request is nested too deep or holds too much."),
            Self::NotARunInput => (422, "INVALID_INPUT", "The request is not a valid run input."),
            Self::ThreadBusy => (409, "THREAD_BUSY", "This conversation already has a run in progress."),
            Self::TooManyRuns => (429, "TOO_MANY_RUNS", "Too many runs are in progress."),
            Self::RunIdUsed => (409, "RUN_ID_USED", "This run has already been started."),
            Self::MessageIdUsed => (409, "MESSAGE_ID_USED", "Another message of this conversation has this id."),
            Self::StateRefused => (422, "STATE_REFUSED", "The state of the page was not accepted."),
            Self::ToolResultRefused => (409, "TOOL_RESULT_REFUSED", "This conversation is not waiting for this result."),
            Self::ToolResultInvalid => (422, "TOOL_RESULT_INVALID", "The result of the tool was not accepted."),
            Self::InterruptUncovered => (409, "INTERRUPT_UNCOVERED", "Every open question of this conversation needs an answer."),
            Self::InterruptNotPending => (409, "INTERRUPT_NOT_PENDING", "This conversation is not waiting for this answer."),
            Self::InterruptRepeated => (409, "INTERRUPT_REPEATED", "One question was given two answers."),
            Self::InterruptExpired => (409, "INTERRUPT_EXPIRED", "The time to answer this question is over."),
            Self::InterruptStatus => (409, "INTERRUPT_STATUS", "An answer is neither given nor cancelled."),
            Self::InterruptAnswered => (409, "INTERRUPT_ANSWERED", "This question already has another answer."),
            Self::BudgetSpent => (429, "BUDGET_SPENT", "No more runs can be started for now."),
            Self::ThreadChanged => (409, "THREAD_CHANGED", "The conversation changed in the meantime. Try again."),
            Self::StoreFailed => (503, "STORE_FAILED", "The conversation could not be read or saved."),
            Self::ThreadNotYours => (403, "THREAD_NOT_YOURS", "This page was opened by somebody else. Load it again."),
            Self::StateUnreadable => (500, "STATE_UNREADABLE", "What was saved here cannot be read right now."),
            Self::ByApplication { status, code, message } => (status, code, message),
        }
    }
}

impl fmt::Display for Rejection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message())
    }
}

impl std::error::Error for Rejection {}

/// Reads a request body. What comes back has the shape of a run input, and
/// nothing in it is true yet: that is for a [`TrustPolicy`](crate::TrustPolicy).
///
/// A member the standard does not describe is ignored, and so is the version
/// the client declares: a newer one is served too. Only the last messages are
/// kept, as many as `limits` says.
///
/// # Errors
///
/// When the body passes a limit, is not JSON, or has a known field that is
/// missing or malformed.
pub fn parse_input(body: &[u8], limits: &Limits) -> Result<RunAgentInput, Rejection> {
    if body.len() > limits.body_bytes {
        return Err(Rejection::BodyTooLarge);
    }
    // Before the parser, which builds the values and calls itself for each level.
    if !is_modest(body) {
        return Err(Rejection::TooComplex);
    }
    // JSON is UTF-8 (RFC 8259, 8.1). The parser would not look inside a member that nobody asks for.
    let text = std::str::from_utf8(body).map_err(|_| Rejection::NotJson)?;
    let mut input: RunAgentInput =
        serde_json::from_str(text).map_err(|error| match error.classify() {
            Category::Data => Rejection::NotARunInput,
            _ => Rejection::NotJson,
        })?;
    let parent = input.parent_run_id.as_deref().unwrap_or_default();
    if [input.thread_id.as_str(), &input.run_id, parent]
        .iter()
        .any(|id| id.len() > MAX_ID)
    {
        return Err(Rejection::TooComplex);
    }
    let skipped = input.messages.len().saturating_sub(limits.messages);
    input.messages.drain(..skipped);
    Ok(input)
}

/// Whether the text stays within [`MAX_DEPTH`], [`MAX_VALUES`] and
/// [`MAX_STATE_MARKS`]. It counts brackets and commas, so it holds for text that is
/// not JSON too.
fn is_modest(text: &[u8]) -> bool {
    let (mut depth, mut values, mut in_state_values) = (0_usize, 1_usize, 0_usize);
    let (mut in_string, mut escaped) = (false, false);
    // Of the outermost object: whether a name comes next, where it began, and whether it was `state`.
    let (mut is_name_next, mut name, mut in_state) = (false, 0, false);
    for (at, byte) in text.iter().enumerate() {
        let mut count = |more: usize| {
            *(if in_state {
                &mut in_state_values
            } else {
                &mut values
            }) += more;
        };
        match byte {
            _ if escaped => escaped = false,
            b'\\' if in_string => escaped = true,
            b'"' => {
                in_string = !in_string;
                if in_string {
                    name = at + 1;
                } else if depth == 1 && is_name_next {
                    in_state = &text[name..at] == b"state";
                    is_name_next = false;
                }
            }
            _ if in_string => {}
            b'{' | b'[' => {
                depth += 1;
                count(1);
                is_name_next = depth == 1;
            }
            b'}' | b']' => depth = depth.saturating_sub(1),
            b',' => {
                count(1);
                if depth == 1 {
                    (is_name_next, in_state) = (true, false);
                }
            }
            _ => {}
        }
        if depth > MAX_DEPTH || values > MAX_VALUES || in_state_values > MAX_STATE_MARKS {
            return false;
        }
    }
    true
}
