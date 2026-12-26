//! The standard's Basic Catalog, for a server that draws with it: its document, a builder for each of its 18
//! components and 14 functions, and what a model is told of it. The page's half is `@getforma/a2ui/basic`.
//!
//! ```
//! use std::sync::Arc;
//!
//! use forma_a2ui::basic::{Button, Column, Text, CATALOG};
//! use forma_a2ui::typed::Event;
//! use forma_a2ui::{Catalog, Surface};
//!
//! let document = serde_json::from_str(CATALOG).expect("the document is JSON");
//! let catalogs = [Arc::new(Catalog::from_json(&document)?)];
//! let mut surface = Surface::new("greeting", &catalogs).expect("the catalog is the surface's own");
//! surface
//!     .add("root", Column::new().children(["words", "wave"])).expect("a column of two")
//!     .add("words", Text::new().text("Hello.")).expect("a text")
//!     .add("wave", Button::new().child("label").action(Event::new("wave"))).expect("a button")
//!     .add("label", Text::new().text("Wave back")).expect("its label");
//! assert_eq!(catalogs[0].id(), forma_a2ui::basic::CATALOG_ID);
//! assert!(surface.paint().is_ok());
//! # Ok::<(), forma_a2ui::CatalogError>(())
//! ```

/// The document of the catalog, as JSON: for [`Catalog::from_json`](crate::Catalog::from_json), and for
/// `conversation::Setup::catalogs`. It is upstream's own text (Apache-2.0), at the commit that this crate was
/// generated from.
pub const CATALOG: &str = include_str!("basic/catalog.json");

/// What a model is told of the catalog, for `agent::ModelKit::new`.
pub const INSTRUCTIONS: &str = include_str!("basic/instructions.md");

// Written by `forma_a2ui::build` from the document above, as an application's build script writes its own.
include!("../examples/builders/basic.rs");
