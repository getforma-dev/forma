//! From a catalog to a model and back: what the model is told, and the loop that checks what it writes.
//!
//! A [`ModelKit`] holds what every request about one catalog has in common, or about several that share a screen
//! ([`ModelKit::with_catalog`]). [`ModelKit::draw`] asks
//! the model for the components and the data of one surface, writes the messages of the standard from them,
//! holds those to the page's [`Validator`](crate::Validator), and sends the answer back at most twice with
//! what is wrong. No network call is made here: the application implements [`Provider`] for its model.
//!
//! ```
//! use forma_a2ui::agent::{Drawing, Message, ModelKit, Recorded, Reply, ToolCall, Usage};
//! use forma_a2ui::{ValidationConfig, Validator};
//! use serde_json::json;
//!
//! # let document = json!({ "protocolVersion": "1.0", "catalogId": "https://example.com/c", "components": { "Label": {
//! #     "type": "object", "required": ["component", "text"],
//! #     "properties": { "component": { "const": "Label" }, "text": { "$ref": "common_types.json#/$defs/DynamicString" } } } } });
//! # const INSTRUCTIONS: &str = "Its \"catalogId\" is \"https://example.com/c\".";
//! # let model = Recorded::new([Reply { calls: vec![ToolCall { name: "draw_surface".into(), arguments: json!({
//! #     "components": [{ "id": "root", "component": "Label", "text": { "@path": "/app/orders" } }] }).to_string() }],
//! #     ..Reply::default() }]);
//! # async fn draws(document: serde_json::Value, model: Recorded) -> Result<(), Box<dyn std::error::Error>> {
//! // Once, when the server starts. INSTRUCTIONS is `include_str!(".../generated/instructions.md")`.
//! let kit = ModelKit::new(&document, INSTRUCTIONS)?.with("Keep it to one screen.");
//!
//! // For each page.
//! let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
//!
//! // For each request.
//! let drawing = Drawing::new("main", vec![Message::User("How many orders today?".into())])
//!     .with_data(json!({ "orders": 41 }));
//! let mut attempts = Vec::new();
//! let messages = kit.draw(&model, &mut page, &drawing, &mut attempts).await?;
//! assert_eq!(messages[0]["createSurface"]["dataModel"], json!({ "app": { "orders": 41 } }));
//! # Ok(()) }
//! # let mut context = std::task::Context::from_waker(std::task::Waker::noop());
//! # assert!(std::pin::pin!(draws(document, model)).poll(&mut context).is_ready());
//! # use std::future::Future;
//! ```

mod answer;
mod catalogs;
mod draw;
mod logged;
mod model;
mod placed;
mod reader;
mod recorded;
mod repair;
mod settle;
mod shape;
mod stream;
mod tool;
mod usage;

#[cfg(feature = "conversation")]
pub(crate) use answer::APP;
pub use draw::{Attempt, DrawError, Drawing, ModelKit, Outcome, MAX_REPAIRS};
pub use model::{Content, Message, ModelRequest, Provider, Reply, ToolCall};
pub use recorded::{Asked, NothingRecorded, Recorded, RecordedParts};
#[cfg(feature = "conversation")]
pub(crate) use shape::{one_line, quoted, MAX_SHAPE};
pub use stream::{Piece, ReplyParts, Stream, StreamingProvider};
pub use tool::ToolDefinition;
pub use usage::{Part, Usage};
