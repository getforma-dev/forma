//! A2UI 1.0 for Rust servers: surfaces, catalogs and checks.
//!
//! [`Catalog::from_json`] reads a catalog document once. [`check_message`] then says, for one message
//! of a surface with such catalogs, every reason a page would refuse it. A [`Validator`] holds the
//! surfaces of a page, and also sees what takes more than one message to see.
//! [`ServedCatalogs::agree`] chooses the catalogs from what a page says it can draw.
//! With the `conversation` feature, the `conversation` module holds a whole conversation: one trait, the route of the agent
//! and one call for the page's handler. Start there, if an agent talks with your page.
//! The [`dataset`] module makes a table and a figure from an application's records, for the components that are bound to them.
//! With the `agent` feature, the `agent` module has a model draw, and checks what it wrote.
//! With the `basic` feature, the `basic` module brings the standard's Basic Catalog: its document, and a builder for each component.
//! With the `data` feature, the `data` module brings the catalog Forma Data in the same way: a table and a figure of numbers that your
//! application holds.
//! With the `eval` feature, the `eval` module works out what a binding stands for, as a page does.
//! With the `ssr` feature, the `ssr` module writes a surface as HTML for the first response of a page.
//! With the `testing` feature, `testing::SurfacePage` holds the surfaces of a handler in a test, and presses what is on them.
//! With the `server` feature, the `server` module puts that HTML into a page of `forma-server`.
//!
//! A [`Surface`] is built from components and data and becomes a message. [`diff`] says what to send when it
//! changes, and [`decode_action`] reads what a person did on it.
//!
//! The smallest screen, with the `basic` feature. The README of the crate has the two lines that it prints.
//!
//! ```
//! # #[cfg(feature = "basic")]
//! # mod smallest {
//! use std::sync::Arc;
//!
//! use forma_a2ui::basic::{Button, Column, Text, CATALOG};
//! use forma_a2ui::typed::Event;
//! use forma_a2ui::{diff, Catalog, Difference, Problem, Surface};
//! use serde_json::json;
//!
//! /// The screen for a number of orders: a line, and a button under it.
//! fn screen(orders: u32, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
//!     let mut surface = Surface::new("orders", catalogs)?;
//!     surface
//!         .add("root", Column::new().children(["total", "send"]))?
//!         .add("total", Text::new().text(format!("{orders} orders")))?
//!         .add("send", Button::new().child("label").action(Event::new("send_orders")))?
//!         .add("label", Text::new().text("Send"))?;
//!     Ok(surface)
//! }
//!
//! fn main() -> Result<(), Vec<Problem>> {
//!     // Once, when the server starts: the catalog that the page draws with.
//!     let document = serde_json::from_str(CATALOG).expect("the document is JSON");
//!     let catalogs = [Arc::new(Catalog::from_json(&document).expect("a catalog"))];
//!
//!     // For a page that shows nothing yet: the whole screen, as one message.
//!     let shown = screen(3, &catalogs)?;
//!     println!("{}", json!(shown.paint()?));
//!     // For a page that shows it: what changed, and nothing else.
//!     if let Difference::Changes(messages) = diff(&shown, &screen(4, &catalogs)?)? {
//!         println!("{}", json!(messages));
//!     }
//!     Ok(())
//! }
//! # pub fn run() -> Result<(), Vec<Problem>> { main() }
//! # }
//! # fn main() {
//! #     #[cfg(feature = "basic")]
//! #     smallest::run().expect("the screen is right");
//! # }
//! ```
//!
//! Without a builder, [`check_message`] says of any message why a page would refuse it:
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

// The builders of `basic` and `data` are written as an application's are, and name this crate by its name.
#[cfg(any(feature = "basic", feature = "data"))]
extern crate self as forma_a2ui;

mod action;
#[cfg(feature = "agent")]
pub mod agent;
#[cfg(feature = "agui")]
pub mod agui;
#[cfg(feature = "basic")]
pub mod basic;
#[cfg(feature = "build")]
pub mod build;
mod capabilities;
mod catalog;
mod check;
#[cfg(feature = "conversation")]
pub mod conversation;
#[cfg(feature = "data")]
pub mod data;
mod data_model;
pub mod dataset;
mod diff;
#[cfg(feature = "eval")]
pub mod eval;
mod evaluator;
mod generated;
mod markdown;
pub mod pointer;
mod regex;
mod returned_data;
#[cfg(feature = "server")]
pub mod server;
#[cfg(feature = "ssr")]
pub mod ssr;
mod surface;
#[cfg(feature = "testing")]
pub mod testing;
mod topology;
pub mod typed;
mod validate;

pub use action::{decode_action, read_message, ActionError, DecodedAction, IssuedActions};
pub use capabilities::{read_renderer_capabilities, CapabilitiesError, ServedCatalogs};
pub use catalog::{Catalog, CatalogError, ComponentEntry, FunctionEntry};
pub use check::{
    check_call, check_component, check_message, nested_calls, read_older_keys, references,
    refusal_of, Problem, Scope,
};
pub use diff::{diff, Difference};
pub use evaluator::Reference;
pub use generated::{check as table, schema, types};
pub use markdown::markdown_tree;
pub use regex::{check_pattern, PatternRefusal};
pub use returned_data::read_data_model;
pub use surface::Surface;
pub use validate::{SurfaceState, ValidationConfig, Validator};

/// The protocol version this crate implements and declares.
pub const PROTOCOL_VERSION: &str = "1.0";
