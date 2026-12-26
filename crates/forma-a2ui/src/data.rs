//! The catalog Forma Data, for a server that shows numbers which its application holds: its document, a builder for its
//! [`Table`] and its [`Figure`], and what a model is told of them. The page's half is `@getforma/a2ui-data`.
//!
//! **[`data::Figure`](Figure) is the component, and [`dataset::Figure`](crate::dataset::Figure) the numbers that it
//! shows.** In the same way a [`Table`] shows a [`dataset::Dataset`](crate::dataset::Dataset). Place the numbers in the
//! data of the surface, and bind the component to their path. What this module calls [`Dataset`] is the type of the
//! catalog alone: it sorts nothing, works out no share and finds no mistake in your records.
//!
//! ```
//! # #[cfg(feature = "basic")] {
//! use std::sync::Arc;
//!
//! use forma_a2ui::typed::path;
//! use forma_a2ui::{basic, data, dataset, Catalog, Surface};
//!
//! let read = |document| Catalog::from_json(&serde_json::from_str(document).expect("the document is JSON"));
//! let catalogs = [Arc::new(read(basic::CATALOG)?), Arc::new(read(data::CATALOG)?)];
//! let parcels = dataset::Figure::new(48_210)?.previous(45_310)?.period("week 49");
//!
//! let mut surface = Surface::new("week", &catalogs).expect("a surface of the first catalog");
//! surface
//!     .add("root", basic::Column::new().children(["parcels"])).expect("a column")
//!     .add("parcels", data::Figure::new().label("Parcels").figure(path("/app/parcels"))).expect("a figure")
//!     .data("/app/parcels", parcels.placed()).expect("its numbers");
//! assert!(surface.paint().is_ok());
//! # }
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```

/// The document of the catalog, as JSON: for [`Catalog::from_json`](crate::Catalog::from_json), and for
/// `conversation::Setup::catalogs`, beside the catalog of the surfaces.
pub const CATALOG: &str = include_str!("data/catalog.json");

/// What a model is told of the catalog, for `agent::ModelKit::with_catalog`.
pub const INSTRUCTIONS: &str = include_str!("data/instructions.md");

// Written by `forma_a2ui::build` from the document above, as an application's build script writes its own.
include!("../examples/builders/data.rs");
