//! A2UI 1.0 for Rust servers: surfaces, catalogs and checks.
//!
//! [`Catalog::from_json`] reads a catalog document once. [`check_message`] then says, for one message
//! of a surface with such catalogs, every reason a page would refuse it. A [`Validator`] holds the
//! surfaces of a page, and also sees what takes more than one message to see.
//! [`ServedCatalogs::agree`] chooses the catalogs from what a page says it can draw.
//! With the `agent` feature, the `agent` module has a model draw, and checks what it wrote.
//!
//! ```
//! use std::sync::Arc;
//!
//! use forma_a2ui::{check_message, Catalog, Scope};
//! use serde_json::json;
//!
//! let catalog = Catalog::from_json(&json!({
//!     "protocolVersion": "1.0",
//!     "catalogId": "https://example.com/catalog/v1",
//!     "components": { "Label": {
//!         "type": "object",
//!         "properties": {
//!             "component": { "const": "Label" },
//!             "text": { "$ref": "common_types.json#/$defs/DynamicString" }
//!         },
//!         "required": ["component", "text"]
//!     } }
//! }))?;
//! let catalogs = [Arc::new(catalog)];
//! let scope = Scope::new(&catalogs, Some("https://example.com/catalog/v1"));
//!
//! let problems = check_message(
//!     &json!({ "version": "1.0", "updateComponents": {
//!         "surfaceId": "main",
//!         "components": [{ "id": "root", "component": "Label", "text": 5 }]
//!     } }),
//!     &scope,
//! );
//! assert_eq!(problems[0].path, "/components/0/text");
//! assert_eq!(problems[0].component_id.as_deref(), Some("root"));
//! # Ok::<(), forma_a2ui::CatalogError>(())
//! ```
#![forbid(unsafe_code)]

#[cfg(feature = "agent")]
pub mod agent;
mod capabilities;
mod catalog;
mod check;
mod data;
mod evaluator;
mod generated;
pub mod pointer;
mod topology;
mod validate;

pub use capabilities::{CapabilitiesError, ServedCatalogs};
pub use catalog::{Catalog, CatalogError, ComponentEntry, FunctionEntry};
pub use check::{
    check_call, check_component, check_message, nested_calls, read_older_keys, references,
    refusal_of, Problem, Scope,
};
pub use evaluator::Reference;
pub use generated::{check as table, schema, types};
pub use validate::{SurfaceState, ValidationConfig, Validator};

/// The protocol version this crate implements and declares.
pub const PROTOCOL_VERSION: &str = "1.0";
