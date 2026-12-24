//! AG-UI 1.0 for Axum: run streams and run requests.
//!
//! [`Run`] writes the events of a run and cannot write them out of order. It
//! writes to a [`Sink`]: a `Vec<Event>` in a test, and a response body with the
//! `axum` feature. The [`Sequencer`] inside it holds the rules.
#![forbid(unsafe_code)]

#[cfg(feature = "axum")]
mod channel;
mod generated;
mod interrupt;
mod patch;
mod run;
mod sequence;
pub mod sse;

#[cfg(feature = "axum")]
pub use channel::{Canceller, ChannelError, ChannelSink, RunStream};
pub use generated::{check, schema, types};
pub use interrupt::{rfc3339, Answer, PendingInterrupts, ResumeError, Resumed};
pub use run::{Run, RunError, RunIds, Sink, RUN_ABANDONED};
pub use sequence::{SequenceError, Sequencer};

/// The protocol version this crate implements and declares.
pub const PROTOCOL_VERSION: &str = "1.0";
