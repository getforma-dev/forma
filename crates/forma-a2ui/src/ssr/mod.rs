//! A checked surface as HTML, with the message that paints it beside it. With the feature `ssr`.
//!
//! The HTML is what a page draws at the moment it takes a server's drawing over
//! (docs/design/agent-ui/SSR.md, section 2), so the page keeps every node. The walker of `forma-ir` writes each
//! component from its compiled view, as it writes a page: its escaping, its value rules and its markers. This module
//! decides which component stands where and with what values, and writes the frame and the block around the tree.
//!
//! | File | One job |
//! |---|---|
//! | `mod.rs` | [`render`], the frame, the block and the caps on size |
//! | `views.rs` | [`Views`]: the compiled views of a catalog, checked before the server listens |
//! | `settings.rs` | The types of a component's settings, read from the document of its catalog |
//! | `draw.rs` | The tree: keys, rows of templates, values, DOM ids |
//! | `accessibility.rs` | What `@accessibility` adds |
//! | `address.rs` | Which address of media may stand in HTML |
//! | `text.rs` | What stands in the place of a text that is read as Markdown |
//!
//! ```
//! use std::sync::Arc;
//!
//! use forma_a2ui::ssr::{render, Page, Views};
//! use forma_a2ui::{Catalog, Surface};
//! use serde_json::{json, Value};
//!
//! # fn main() -> Result<(), Box<dyn std::error::Error>> {
//! # let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
//! # let fixtures = format!("{root}/crates/forma-server/tests/fixtures/catalog-views");
//! # let manifest: Value = serde_json::from_str(&std::fs::read_to_string(format!("{fixtures}/manifest.json"))?)?;
//! # let document = std::fs::read_to_string(format!("{root}/spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"))?;
//! // Before the server listens: the catalog, and the views that the build compiled for it.
//! let document: Value = serde_json::from_str(&document)?;
//! let catalog = Arc::new(Catalog::from_json(&document)?);
//! # let built = &manifest["catalogs"][catalog.id()];
//! # let files = built["views"].as_object().ok_or("views")?;
//! # let mut modules = Vec::new();
//! # for (name, file) in files {
//! #     modules.push((name.clone(), std::fs::read(format!("{fixtures}/{}", file.as_str().ok_or("a file")?))?));
//! # }
//! # let server = &built["server"];
//! let views = [Views::new(Arc::clone(&catalog), server, modules).map_err(|errors| errors[0].to_string())?];
//!
//! // For a request: the surface, and what the page will draw with.
//! let mut surface = Surface::new("orders", &[catalog]).map_err(|problems| problems[0].to_string())?;
//! surface
//!     .component("root", "Text", json!({ "text": { "@path": "/total" } }))
//!     .and_then(|surface| surface.data("/total", json!("3 orders <today>")))
//!     .map_err(|problems| problems[0].to_string())?;
//! let page = Page {
//!     locale: "en".to_owned(),
//!     time_zone: None,
//!     media_origins: vec!["https://shop.example".to_owned()],
//!     label: "Assistant".to_owned(),
//!     address: Some("https://shop.example/orders".to_owned()),
//! };
//! let html = render(&surface, &views, &page)?;
//!
//! assert!(html.as_str().starts_with(r#"<section class="a2ui-surface" data-a2ui-surface="orders" aria-label="Assistant">"#));
//! assert!(html.as_str().contains("3 orders &lt;today&gt;"));
//! # Ok(())
//! # }
//! ```

mod accessibility;
mod address;
mod draw;
mod settings;
mod text;
mod views;

use std::fmt;
use std::io;
use std::sync::Arc;

use forma_ir::{escape_attribute, escape_text, walk_children, ArrangementLimits, IrError};
use serde::Serialize;
use serde_json::Value;

pub use text::markdown_drawn;
pub use views::{ViewError, Views};

use crate::check::{Problem, Scope};
use crate::eval::{Budget, COMPUTED};
use crate::surface::Surface;
use crate::types::AgentToRendererMessage;
use address::Media;
use draw::Drawing;

/// The id of the standard's Basic Catalog. Only its functions are worked out here, and only its components have a
/// weight that a page draws.
pub(crate) const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

/// The most bytes of HTML that the components of one surface are written as.
pub const MAX_HTML: usize = 2_097_152;
/// The most bytes of the block beside them: the size of one event, which is what a page reads of it.
pub const MAX_BLOCK: usize = 1_048_576;

/// What the server knows of the page that will take the HTML over. A page that has another value for one of the first
/// three does not keep the HTML, and draws the surface itself.
#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(clippy::exhaustive_structs)] // an application writes it out, and each member has to be decided
pub struct Page {
    /// The language of the page: its `locale` option, or else the `lang` of its document.
    pub locale: String,
    /// The page's `timeZone` option. Without one a date is shown as it is written.
    pub time_zone: Option<String>,
    /// Where pictures, sounds and films may come from: the page's `mediaOrigins`, or else the application's public
    /// origin, which is what a page starts with. A browser loads an image while it reads the HTML, so this list is
    /// the only check at that time, and it has no default. An entry may have a path: one that ends in `/` stands for
    /// all below it.
    pub media_origins: Vec<String>,
    /// What the application calls the frame around a surface: the page's `label` option.
    pub label: String,
    /// The address of the page, as a browser has it: `https://shop.example/orders/42`. A relative address of media,
    /// such as `/pictures/a.png`, continues it, and is held to `media_origins` by where that leads. Without it a
    /// relative address is left out, and the page draws such a surface itself. A page with a `base` element gives
    /// the address in that.
    pub address: Option<String>,
}

/// A surface as HTML: its frame, its components, and the block with the message that paints it.
///
/// Only [`render`] and `PageSurfaces::serve` make one, from a surface that passed every check. So it never holds
/// markup that an agent wrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SurfaceHtml {
    html: String,
    surface_id: String,
    locale: String,
}

impl SurfaceHtml {
    /// The HTML. Put it into the element that the page gives `hydrateWhenReady` as the host of this surface.
    ///
    /// It holds one person's data, in the markup and once more in the block. Whoever sends it without the helper for
    /// `forma-server` sends `Cache-Control: no-store` with it.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.html
    }

    /// The id of the surface.
    #[must_use]
    pub fn surface_id(&self) -> &str {
        &self.surface_id
    }

    /// The language it was drawn with, for the `lang` of the document.
    #[must_use]
    pub fn locale(&self) -> &str {
        &self.locale
    }

    /// The HTML itself, for the helper that vouches for it.
    #[cfg(feature = "server")]
    pub(crate) fn into_html(self) -> String {
        self.html
    }
}

/// Why a surface is not written as HTML. Then nothing of it was written, and the page draws it from the stream.
///
/// It names a component at the most, and never a word of the surface's texts or data.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum RenderError {
    /// A page would refuse the surface: what [`Surface::paint`] reports.
    Surface(Vec<Problem>),
    /// A component cannot be drawn by the views that were given: its catalog has none, or the view and the
    /// arrangement do not go together.
    View {
        /// The id of the component.
        component_id: String,
    },
    /// The surface passes a cap on size or on work: [`MAX_HTML`], [`MAX_BLOCK`], the budget of one drawing, the
    /// walker's limits, 12 levels of components, or a DOM id of more than 1,024 characters.
    TooLarge,
}

impl fmt::Display for RenderError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Surface(problems) => match problems.first() {
                Some(first) => write!(formatter, "A page would refuse the surface. {first}"),
                None => formatter.write_str("A page would refuse the surface."),
            },
            Self::View { component_id } => write!(
                formatter,
                "Component {component_id:?} cannot be drawn by the views that the server has."
            ),
            Self::TooLarge => formatter.write_str(
                "The surface is too large or asks for too much work to be written as HTML. A page draws it from the stream.",
            ),
        }
    }
}

impl std::error::Error for RenderError {}

/// Writes a surface as HTML, for a page that takes it over with `hydrateWhenReady` of `@getforma/a2ui/adopt`.
///
/// `views` has the compiled views of each catalog that the surface draws with. The HTML holds what the page draws at
/// the moment it takes over: every component with its values, a state at its first value, nothing for a function
/// that only a browser can work out, and an empty box for a component without a view. Beside it stands the block:
/// the one message that paints the surface, and what it was drawn with.
///
/// # Errors
///
/// Why nothing was written: see [`RenderError`]. A surface is drawn whole or not at all.
pub fn render(surface: &Surface, views: &[Views], page: &Page) -> Result<SurfaceHtml, RenderError> {
    written(surface, views, page, None, None)
}

/// [`render`], with what only a server of runs knows: the activity that the paint belongs to, and the state of the
/// run that it was drawn from.
pub(crate) fn written(
    surface: &Surface,
    views: &[Views],
    page: &Page,
    message_id: Option<&str>,
    shows: Option<&Value>,
) -> Result<SurfaceHtml, RenderError> {
    let message = surface.paint().map_err(RenderError::Surface)?;
    let state = surface
        .state()
        .ok_or_else(|| RenderError::Surface(Vec::new()))?;
    let block = block(&message, page, message_id, shows)?;
    // It holds the whole surface once more, and the walk needs the memory.
    drop(message);

    let data = state.data();
    let budget = Budget::new();
    let drawing = Drawing::new(
        state,
        surface.id(),
        &data,
        Scope::new(surface.catalogs(), surface.catalog_id()),
        views,
        &budget,
        Arc::new(Media::new(&page.media_origins, page.address.as_deref())),
        &page.label,
    );
    let mut limits = ArrangementLimits::default();
    limits.max_output_bytes = MAX_HTML;
    let walked = walk_children(limits, |root| drawing.root(root));
    let failure = drawing.failure();
    let tree = match (walked, failure) {
        (_, Some(failure)) => return Err(failure),
        (Ok(output), None) if !drawing.is_spent() => output.html,
        (Ok(_), None) => return Err(RenderError::TooLarge),
        (Err(walk), None) => {
            return Err(match walk.error {
                IrError::OutputLimitExceeded { .. }
                | IrError::NodeLimitExceeded { .. }
                | IrError::ChildPositionLimitExceeded { .. }
                | IrError::ListBudgetExceeded { .. }
                | IrError::RecursionLimitExceeded => RenderError::TooLarge,
                _ => RenderError::View {
                    component_id: drawing.blamed(),
                },
            })
        }
    };

    // The three elements that `renderer/mount.ts` makes, and the block as the last child of the frame.
    let mut html = String::with_capacity(tree.len() + block.len() + 320);
    html.push_str(r#"<section class="a2ui-surface" data-a2ui-surface=""#);
    escape_attribute(&mut html, surface.id());
    html.push_str(r#"" aria-label=""#);
    escape_attribute(&mut html, &page.label);
    html.push_str(r#""><p class="a2ui-surface-label">"#);
    escape_text(&mut html, &page.label);
    html.push_str(r#"</p><div class="a2ui-surface-content" style="contain: layout; overflow: clip; overflow-clip-margin: 4px;">"#);
    html.push_str(&tree);
    html.push_str(r#"</div><script type="application/json">"#);
    html.push_str(&block);
    html.push_str("</script></section>");
    Ok(SurfaceHtml {
        html,
        surface_id: surface.id().to_owned(),
        locale: page.locale.clone(),
    })
}

/// What draws the surface in a fresh renderer, and what the server drew with.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Block<'a> {
    computed: &'a [&'a str],
    locale: &'a str,
    media_origins: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    message_id: Option<&'a str>,
    messages: [&'a AgentToRendererMessage; 1],
    #[serde(skip_serializing_if = "Option::is_none")]
    shows: Option<&'a Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    time_zone: Option<&'a str>,
    v: u8,
}

/// The text of the block while it is written. Every `<` becomes `\u003c`, so that it can hold no `</script`, no `<!--`
/// and no `<script`: in JSON a `<` stands nowhere but in a text. It ends at the cap, so one that is too large is
/// never whole in memory.
struct BlockText(Vec<u8>);

impl io::Write for BlockText {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        for (index, part) in bytes.split(|byte| *byte == b'<').enumerate() {
            if index > 0 {
                self.0.extend_from_slice(br"\u003c");
            }
            self.0.extend_from_slice(part);
        }
        if self.0.len() > MAX_BLOCK {
            return Err(io::Error::other("the block is too large"));
        }
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn block(
    message: &AgentToRendererMessage,
    page: &Page,
    message_id: Option<&str>,
    shows: Option<&Value>,
) -> Result<String, RenderError> {
    let block = Block {
        computed: COMPUTED,
        locale: &page.locale,
        media_origins: &page.media_origins,
        message_id,
        messages: [message],
        shows,
        time_zone: page.time_zone.as_deref(),
        v: 1,
    };
    let mut text = BlockText(Vec::new());
    serde_json::to_writer(&mut text, &block).map_err(|_| RenderError::TooLarge)?;
    String::from_utf8(text.0).map_err(|_| RenderError::TooLarge)
}
