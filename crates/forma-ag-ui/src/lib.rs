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
//!
//! The smallest agent, with the `axum` feature. The README of the crate has the request that it answers, and what
//! one sees then. `examples/run_server.rs` has a route for each way a run can go.
//!
//! ```no_run
//! # #[cfg(feature = "axum")]
//! # mod smallest {
//! use axum::extract::FromRequestParts;
//! use axum::http::{request::Parts, StatusCode};
//! use axum::{routing::post, Router};
//! use forma_ag_ui::{MemoryThreadStore, Owner, Rejection, RunEndpoint, RunRequest, RunStream};
//!
//! /// Your sign-in. Threads and limits are kept by what it gives as the key.
//! struct Session {
//!     user_id: String,
//! }
//!
//! impl<S: Sync> FromRequestParts<S> for Session {
//!     type Rejection = StatusCode;
//!
//!     async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> {
//!         // Read your session here, and never a header that a page may set as it likes.
//!         Ok(Self { user_id: "ada".to_owned() })
//!     }
//! }
//!
//! impl Owner for Session {
//!     fn owner_key(&self) -> String {
//!         self.user_id.clone()
//!     }
//! }
//!
//! /// The agent: one request is one run, and its events are the response.
//! async fn agent(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
//!     request
//!         .respond(|input, mut run| async move {
//!             let id = format!("{}/answer", input.run_id());
//!             if run.text(id, "Two changes went out today.").await.is_ok() {
//!                 let _ = run.complete().await;
//!             }
//!         })
//!         .await
//! }
//!
//! fn app() -> Router {
//!     let endpoint = RunEndpoint::new(MemoryThreadStore::new());
//!     Router::new().route("/agent", post(agent)).with_state(endpoint)
//! }
//!
//! #[tokio::main]
//! async fn main() -> std::io::Result<()> {
//!     let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
//!     axum::serve(listener, app()).await
//! }
//! # pub fn run() -> std::io::Result<()> { main() }
//! # }
//! # fn main() -> std::io::Result<()> {
//! #     #[cfg(feature = "axum")]
//! #     smallest::run()?;
//! #     Ok(())
//! # }
//! ```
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
