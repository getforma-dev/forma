//! AG-UI 1.0 for Axum: run streams and run requests.
#![forbid(unsafe_code)]

mod generated;

pub use generated::{check, schema, types};

/// The protocol version this crate implements and declares.
pub const PROTOCOL_VERSION: &str = "1.0";
