//! What a run stopped to ask, and the check of the request that answers it.

use std::collections::BTreeSet;
use std::fmt;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::types::{Interrupt, ResumeEntry, ResumeEntryStatus};
use crate::Rejection;

/// The interrupts a thread waits on, from [`Run::interrupt`](crate::Run::interrupt).
///
/// It is plain data to keep, one for each thread, in memory or as JSON. A thread
/// that waits for nothing has the empty one, the default. A
/// [`Thread`](crate::Thread) keeps its own, and `RunRequest` judges the answers,
/// so only a server without them handles this type.
///
/// Every request of the thread goes through [`answer`](Self::answer), also one
/// without a `resume` list. Hold the thread's lock, or its row, from before the
/// call until the change is saved. That is what makes an answer count once.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct PendingInterrupts(Vec<Interrupt>);

/// The answer to one interrupt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Answer {
    /// The interrupt as this server kept it. Take what to do from here, and
    /// from nothing the request says.
    pub interrupt: Interrupt,
    /// What came back. Its status says that the question was answered, and not that
    /// the person agreed: ask [`is_yes`](Self::is_yes). The payload is not checked
    /// against the response schema.
    pub entry: ResumeEntry,
}

impl Answer {
    /// Whether the person agreed. Ask this before you do what cannot be undone.
    ///
    /// `resolved` alone does not say it. A page of ours sends a yes as `resolved` and a no
    /// as `cancelled`, and another client may send its no as `resolved` too, with
    /// `{"approved": false}`. So a yes is:
    ///
    /// - `resolved` with a payload whose `approved` is `true`, whatever else is in it.
    /// - `resolved` without a payload, to a question without a schema. To one with a
    ///   schema it is no yes: the page could not show the rest, and the person agreed
    ///   to the message alone.
    ///
    /// Everything else is none. The [audit log](crate::Audit) goes by this too.
    ///
    /// A question that asks for more, such as a date, is answered by its fields, so this is
    /// `false` for it. Read the payload there, and take an `approved` that is not `true` for
    /// a no, whatever stands beside it.
    ///
    /// ```
    /// use forma_ag_ui::types::{Interrupt, ResumeEntry, ResumeEntryStatus};
    /// use forma_ag_ui::Answer;
    /// use serde_json::json;
    ///
    /// let answer = |payload| Answer {
    ///     interrupt: Interrupt::default(),
    ///     entry: ResumeEntry {
    ///         interrupt_id: "delete".to_owned(),
    ///         status: ResumeEntryStatus::Resolved,
    ///         payload,
    ///         metadata: None,
    ///     },
    /// };
    /// assert!(answer(None).is_yes());
    /// assert!(answer(Some(json!({ "approved": true }))).is_yes());
    /// assert!(!answer(Some(json!({ "approved": false }))).is_yes());
    /// ```
    #[must_use]
    pub fn is_yes(&self) -> bool {
        self.entry.status == ResumeEntryStatus::Resolved
            && match &self.entry.payload {
                None => self.interrupt.response_schema.is_none(),
                Some(payload) => payload.get("approved") == Some(&Value::Bool(true)),
            }
    }
}

/// What [`PendingInterrupts::answer`] took from a request.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Resumed {
    /// One for each interrupt that was pending, in the order they were raised.
    pub answers: Vec<Answer>,
    /// The ids of entries that came while nothing was pending. They approve
    /// nothing. The run goes on without them, and the log should have a warning.
    pub ignored: Vec<String>,
}

/// Why a request does not continue its thread. Nothing of it may run.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum ResumeError {
    /// An open interrupt has no entry. That is neither consent nor a refusal.
    Uncovered {
        /// The id of the interrupt.
        id: String,
    },
    /// The thread waits on others and not on this one: it never did, or it has
    /// its answer already.
    NotPending {
        /// The id the entry names.
        id: String,
    },
    /// Two entries answer one interrupt.
    Repeated {
        /// The id both entries name.
        id: String,
    },
    /// The interrupt can only be cancelled: its time is over.
    Expired {
        /// The id of the interrupt.
        id: String,
    },
    /// The status of the entry is not one of the standard's two.
    Status {
        /// The id the entry names.
        id: String,
    },
    /// A [`Thread`](crate::Thread) took another answer to this interrupt before.
    Answered {
        /// The id of the interrupt.
        id: String,
    },
}

impl ResumeError {
    /// A code for the page, such as `INTERRUPT_EXPIRED`.
    #[must_use]
    pub fn code(&self) -> &'static str {
        self.refusal().code()
    }

    fn refusal(&self) -> Rejection {
        match self {
            Self::Uncovered { .. } => Rejection::InterruptUncovered,
            Self::NotPending { .. } => Rejection::InterruptNotPending,
            Self::Repeated { .. } => Rejection::InterruptRepeated,
            Self::Expired { .. } => Rejection::InterruptExpired,
            Self::Status { .. } => Rejection::InterruptStatus,
            Self::Answered { .. } => Rejection::InterruptAnswered,
        }
    }
}

impl From<ResumeError> for Rejection {
    fn from(error: ResumeError) -> Self {
        error.refusal()
    }
}

impl fmt::Display for ResumeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Uncovered { id } => write!(f, "the interrupt `{id}` has no entry"),
            Self::NotPending { id } => {
                write!(f, "the interrupt `{id}` is not waiting for an answer")
            }
            Self::Repeated { id } => write!(f, "the interrupt `{id}` has two entries"),
            Self::Expired { id } => write!(
                f,
                "the interrupt `{id}` has expired, so it can only be cancelled"
            ),
            Self::Status { id } => write!(
                f,
                "the entry for the interrupt `{id}` is neither resolved nor cancelled"
            ),
            Self::Answered { id } => {
                write!(f, "the interrupt `{id}` has another answer already")
            }
        }
    }
}

impl std::error::Error for ResumeError {}

impl PendingInterrupts {
    /// The guard of the run has checked them.
    pub(crate) fn new(interrupts: Vec<Interrupt>) -> Self {
        Self(interrupts)
    }

    /// What is pending, in the order it was raised.
    #[must_use]
    pub fn interrupts(&self) -> &[Interrupt] {
        &self.0
    }

    /// Takes the `resume` list of the thread's next request, empty if it has
    /// none. Then nothing is pending any more.
    ///
    /// A thread that waits for nothing takes every list and ignores its entries.
    /// A page that did not see its answer arrive still holds the questions and
    /// can send nothing without them, so a refusal would lock it out for good.
    ///
    /// # Errors
    ///
    /// When something is pending and the list does not answer all of it once,
    /// answers another interrupt, or resolves one whose time is over. Everything
    /// stays pending.
    pub fn answer(
        &mut self,
        resume: &[ResumeEntry],
        now: SystemTime,
    ) -> Result<Resumed, ResumeError> {
        if self.0.is_empty() {
            let ignored = resume.iter().map(|entry| entry.interrupt_id.clone());
            return Ok(Resumed {
                answers: Vec::new(),
                ignored: ignored.collect(),
            });
        }
        let mut named = BTreeSet::new();
        for entry in resume {
            let id = &entry.interrupt_id;
            if !self.0.iter().any(|interrupt| interrupt.id == *id) {
                return Err(ResumeError::NotPending { id: id.clone() });
            }
            if !named.insert(id) {
                return Err(ResumeError::Repeated { id: id.clone() });
            }
        }
        let mut answers = Vec::with_capacity(self.0.len());
        for interrupt in &self.0 {
            let id = || interrupt.id.clone();
            let entry = resume
                .iter()
                .find(|entry| entry.interrupt_id == interrupt.id)
                .ok_or_else(|| ResumeError::Uncovered { id: id() })?;
            match entry.status {
                ResumeEntryStatus::Cancelled => {}
                ResumeEntryStatus::Resolved if has_expired(interrupt, now) => {
                    return Err(ResumeError::Expired { id: id() });
                }
                ResumeEntryStatus::Resolved => {}
                ResumeEntryStatus::Unknown(_) => return Err(ResumeError::Status { id: id() }),
            }
            answers.push(Answer {
                interrupt: interrupt.clone(),
                entry: entry.clone(),
            });
        }
        self.0.clear();
        Ok(Resumed {
            answers,
            ignored: Vec::new(),
        })
    }
}

/// A time as `expiresAt` carries it, to the millisecond: `2027-01-31T09:30:00.000Z`.
///
/// A time before 1970 is written as its first moment, and one after the year
/// 9999 as its last.
#[must_use]
pub fn rfc3339(time: SystemTime) -> String {
    const LAST: i64 = 253_402_300_799_999;
    let ms = unix_ms(time).clamp(0, LAST);
    let (year, month, day) = date_of(ms.div_euclid(DAY_MS));
    let rest = ms.rem_euclid(DAY_MS);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1_000 % 60,
        rest % 1_000
    )
}

/// Whether an interrupt with this `expiresAt` can be judged: it has none, or it
/// is an RFC 3339 time.
pub(crate) fn has_readable_expiry(interrupt: &Interrupt) -> bool {
    interrupt
        .expires_at
        .as_deref()
        .is_none_or(|text| parse(text).is_some())
}

/// Whether its time is over. One that cannot be read is over.
pub(crate) fn has_expired(interrupt: &Interrupt, now: SystemTime) -> bool {
    let ends = |text| parse(text).unwrap_or(i64::MIN);
    interrupt
        .expires_at
        .as_deref()
        .is_some_and(|text| ends(text) <= unix_ms(now))
}

const DAY_MS: i64 = 86_400_000;

fn unix_ms(time: SystemTime) -> i64 {
    let ms =
        |duration: std::time::Duration| i64::try_from(duration.as_millis()).unwrap_or(i64::MAX);
    match time.duration_since(UNIX_EPOCH) {
        Ok(after) => ms(after),
        Err(before) => -ms(before.duration()),
    }
}

/// An RFC 3339 time in milliseconds since 1970.
fn parse(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    let number = |from: usize, to: usize| {
        bytes.get(from..to)?.iter().try_fold(0_i64, |sum, byte| {
            byte.is_ascii_digit()
                .then(|| sum * 10 + i64::from(byte - b'0'))
        })
    };
    let is = |at: usize, wanted: u8| {
        bytes
            .get(at)
            .is_some_and(|byte| byte.eq_ignore_ascii_case(&wanted))
    };
    let shaped = is(4, b'-') && is(7, b'-') && is(10, b'T') && is(13, b':') && is(16, b':');
    if !shaped {
        return None;
    }
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    let (hour, minute, second) = (number(11, 13)?, number(14, 16)?, number(17, 19)?);
    let days = days_to(year, month, day);
    // A date that does not exist comes back as another one. A second may be a leap second.
    if date_of(days) != (year, month, day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }

    let mut at = 19;
    let mut ms = 0;
    if is(at, b'.') {
        let digits = bytes[at + 1..]
            .iter()
            .take_while(|byte| byte.is_ascii_digit())
            .count();
        if digits == 0 {
            return None;
        }
        let kept = digits.min(3);
        ms = number(at + 1, at + 1 + kept)? * [100, 10, 1][kept - 1];
        at += 1 + digits;
    }
    let offset = if is(at, b'Z') {
        at += 1;
        0
    } else {
        let sign = match bytes.get(at)? {
            b'+' => 1,
            b'-' => -1,
            _ => return None,
        };
        let (hours, minutes) = (number(at + 1, at + 3)?, number(at + 4, at + 6)?);
        if !is(at + 3, b':') || hours > 23 || minutes > 59 {
            return None;
        }
        at += 6;
        sign * (hours * 60 + minutes)
    };
    (at == bytes.len())
        .then(|| days * DAY_MS + ((hour * 60 + minute - offset) * 60 + second) * 1_000 + ms)
}

/// The days from 1970-01-01 to a date of the Gregorian calendar. The year is
/// counted from March, so that the leap day is its last one, in eras of 400 years.
fn days_to(year: i64, month: i64, day: i64) -> i64 {
    let year = if month > 2 { year } else { year - 1 };
    let (era, of_era) = (year.div_euclid(400), year.rem_euclid(400));
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}

/// The other way: year, month and day.
fn date_of(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let (era, of_era) = (days.div_euclid(146_097), days.rem_euclid(146_097));
    let year = (of_era - of_era / 1_460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let from_march = (5 * of_year + 2) / 153;
    let month = if from_march < 10 {
        from_march + 3
    } else {
        from_march - 9
    };
    let year = era * 400 + year + i64::from(month <= 2);
    (year, month, of_year - (153 * from_march + 2) / 5 + 1)
}
