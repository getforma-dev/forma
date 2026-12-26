//! AG-UI 1.0 for Axum: run streams and run requests.
//!
//! [`Run`] writes the events of a run and cannot write them out of order. It
//! writes to a [`Sink`]: a `Vec<Event>` in a test, and a response body with the
//! `axum` feature. The [`Sequencer`] inside it holds the rules.
//!
//! A request is read by [`parse_input`], and a [`TrustPolicy`] decides what of
//! it counts, against the server's own record in a [`ThreadStore`]. With the
//! `axum` feature, `RunRequest` is the extractor that does all of it.
//!
//! With the `testing` feature, `testing::TestPage` runs a handler in a test, as a page would.
#![forbid(unsafe_code)]

mod audit;
#[cfg(feature = "axum")]
mod axum;
#[cfg(feature = "axum")]
mod channel;
mod generated;
mod input;
mod interrupt;
mod limits;
mod patch;
#[cfg(feature = "axum")]
mod record;
#[cfg(feature = "axum")]
mod replay;
mod run;
mod sequence;
pub mod sse;
mod store;
#[cfg(feature = "testing")]
pub mod testing;
mod trust;

pub use self::audit::{
    recorded_id, AnswerOutcome, Audit, AuditEvent, AuditRecord, AuditSink, Consent, Content,
    JsonLines, Kept, Name, OpenCall, PageConsent, PersonAction, Place, RunEnd, StoppedBy,
    ToolOutcome, ToolUse,
};
#[cfg(feature = "axum")]
pub use self::axum::{Owner, RunEndpoint, RunRequest, ThreadRequest};
#[cfg(feature = "axum")]
pub use channel::{Canceller, ChannelError, ChannelSink, RunStream};
pub use generated::{check, schema, types};
pub use input::{parse_input, Rejection};
pub use interrupt::{rfc3339, Answer, PendingInterrupts, ResumeError, Resumed};
pub use limits::{BoxFuture, Limits, RunBudget};
pub use patch::count_values;
#[cfg(feature = "axum")]
pub use record::{ThreadSink, ThreadSinkError};
pub use run::{MetaValue, Run, RunError, RunIds, Sink, RUN_ABANDONED};
pub use sequence::{SequenceError, Sequencer};
pub use store::{
    Entry, MemoryThreadStore, NoThreadStore, Origin, StoreError, Stored, Thread, ThreadStore,
};
pub use trust::{
    reads_as, result_reads_as, Admitted, DefaultTrustPolicy, Dropped, DroppedKind, TrustPolicy,
    TrustedInput, Unreadable, INPUT_DROPPED, NO_RESULT,
};

/// The protocol version this crate implements and declares.
pub const PROTOCOL_VERSION: &str = "1.0";
