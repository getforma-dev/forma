//! A surface in the first response of a `forma-server` page. With the feature `server`.
//!
//! Two calls. [`views`] runs once, before the server listens: it finds the compiled views of a catalog through the
//! build's manifest and holds each file to its digest. [`with_surface`] runs in a page handler: it puts a surface
//! that [`render`](crate::ssr::render) or `PageSurfaces::serve` wrote into a place of the page.
//!
//! ```
//! use std::sync::Arc;
//!
//! use forma_a2ui::server::{views, with_surface};
//! use forma_a2ui::ssr::{render, Page};
//! use forma_a2ui::{Catalog, Surface};
//! use forma_server::{assets, load_ir_modules, PageProps, RenderCtx};
//! use serde_json::json;
//!
//! # fn main() -> Result<(), Box<dyn std::error::Error>> {
//! # // By hand, because `cargo test --release` expands the derive for a debug build against a library of a release one.
//! # struct Assets;
//! # impl rust_embed::Embed for Assets {
//! #     fn get(path: &str) -> Option<rust_embed::EmbeddedFile> {
//! #         let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/served-page");
//! #         let data = std::fs::read(folder.join(path)).ok()?.into();
//! #         Some(rust_embed::EmbeddedFile { data, metadata: rust_embed::Metadata::__rust_embed_new([0; 32], None, None) })
//! #     }
//! #     fn iter() -> impl Iterator<Item = std::borrow::Cow<'static, str>> {
//! #         std::iter::empty()
//! #     }
//! # }
//! # let document = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"))?;
//! # let catalog = Arc::new(Catalog::from_json(&serde_json::from_str(&document)?)?);
//! #[derive(PageProps)]
//! struct Orders {}
//!
//! // Before the server listens. `Assets` is the folder of the build, embedded with `rust_embed`. Do not start on
//! // an error, as you do not start on a page's module that cannot be read.
//! let manifest = assets::asset::<Assets>("manifest.json")?;
//! let embedded = |file: &str| assets::asset_bytes::<Assets>(file).map(|bytes| bytes.to_vec());
//! let views = [views(&manifest, Arc::clone(&catalog), embedded)?];
//! let pages = load_ir_modules::<Assets>(&assets::load_manifest::<Assets>()?).map_err(|errors| errors[0].to_string())?;
//! let orders = pages.bind::<Orders>("orders").map_err(|errors| errors[0].to_string())?;
//! pages.finalize().map_err(|errors| errors[0].to_string())?;
//!
//! // For a request. The markup of the page has `<div data-forma-place="orders"></div>`.
//! let mut surface = Surface::new("orders", &[catalog]).map_err(|problems| problems[0].to_string())?;
//! surface.component("root", "Text", json!({ "text": "3 orders" })).map_err(|problems| problems[0].to_string())?;
//! let drawn_for = Page {
//!     locale: "en".to_owned(),
//!     time_zone: None,
//!     media_origins: vec!["https://shop.example".to_owned()],
//!     label: "Assistant".to_owned(),
//!     address: Some("https://shop.example/orders".to_owned()),
//! };
//! let ctx = match render(&surface, &views, &drawn_for) {
//!     Ok(html) => with_surface(RenderCtx::new(), "orders", html)?,
//!     // Too large, or a view is missing. The page then finds its place empty and asks for the surface.
//!     Err(_) => RenderCtx::new(),
//! };
//! let response = orders.render(&Orders {}, &ctx)?;   // `Cache-Control: no-store`, as every page of forma-server
//! # let html = response.into_parts_unchecked().html;
//! # assert!(html.contains(r#"<div data-forma-place="orders"><section class="a2ui-surface" data-a2ui-surface="orders""#));
//! # assert!(html.contains("3 orders"));
//! # Ok(())
//! # }
//! ```

use std::fmt;
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD, Engine};
use forma_server::{AssetManifest, RawHtml, RenderCtx};
use ring::digest::{digest, SHA384};
use serde_json::Value;

use crate::catalog::Catalog;
use crate::ssr::{SurfaceHtml, ViewError, Views};

/// Why the views of a catalog were not loaded. The server does not start then.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum ViewsError {
    /// The manifest cannot be read, or it lists no views for this catalog: one sentence that says which.
    Manifest(String),
    /// A view's file is missing or is not the file that was built, or [`Views::new`] refuses a view.
    Views(Vec<ViewError>),
}

impl fmt::Display for ViewsError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Manifest(message) => formatter.write_str(message),
            Self::Views(errors) => {
                for (at, error) in errors.iter().enumerate() {
                    if at > 0 {
                        formatter.write_str("\n")?;
                    }
                    write!(formatter, "{error}")?;
                }
                Ok(())
            }
        }
    }
}

impl std::error::Error for ViewsError {}

/// The compiled views of `catalog`, as the build listed them, checked before the server listens.
///
/// `manifest` is the text of the build's `manifest.json`. Its member `catalogs` names, under the id of the
/// catalog, a module for each view and the catalog's notes for the server. A build with `ssr` and `catalogs`
/// writes it. An application with no catalog of its own names `'@getforma/a2ui/basic'` in `catalogs`, and gets
/// the views of the Basic Catalog.
///
/// `read` gives the bytes of a file of the build by its name, such as an embedded one. Each is held to the SHA-384
/// digest that the manifest lists for it, so a view is the one that was built with the page's scripts.
///
/// Call it once for each catalog that the server draws with, and give the results to
/// [`render`](crate::ssr::render).
///
/// # Errors
///
/// [`ViewsError::Manifest`] when the manifest cannot be read or lists nothing for the catalog.
/// [`ViewsError::Views`] with every view whose file is missing or changed, or else with what [`Views::new`]
/// refuses.
pub fn views(
    manifest: &str,
    catalog: Arc<Catalog>,
    read: impl Fn(&str) -> Option<Vec<u8>>,
) -> Result<Views, ViewsError> {
    let assets = AssetManifest::from_json(manifest)
        .map_err(ViewsError::Manifest)?
        .assets;
    // `forma-server` reads the members it knows. This one is read here, from the same text.
    let whole: Value = serde_json::from_str(manifest)
        .map_err(|error| ViewsError::Manifest(format!("manifest.json: {error}")))?;
    let listed = &whole["catalogs"][catalog.id()];
    let Some(files) = listed["views"].as_object() else {
        return Err(ViewsError::Manifest(format!(
            "manifest.json lists no views for the catalog {:?}. Build with ssr, and name the catalog in the build's catalogs: its catalog.ts, or '@getforma/a2ui/basic' for the Basic Catalog alone.",
            catalog.id()
        )));
    };

    let mut modules = Vec::with_capacity(files.len());
    let mut errors = Vec::new();
    for (component, file) in files {
        let mut refuse = |message: String| {
            errors.push(ViewError {
                component: component.clone(),
                message,
            });
        };
        let Some(file) = file.as_str() else {
            refuse("the manifest names no file for its view".to_owned());
            continue;
        };
        let Some(asset) = assets.get(file) else {
            refuse(format!("{file} is not among the files of the manifest"));
            continue;
        };
        let Some(bytes) = read(file) else {
            refuse(format!("{file} is not among the files of the server"));
            continue;
        };
        let built = format!("sha384-{}", STANDARD.encode(digest(&SHA384, &bytes)));
        if built != asset.integrity {
            refuse(format!("{file} is not the file that was built"));
            continue;
        }
        modules.push((component.clone(), bytes));
    }
    if !errors.is_empty() {
        return Err(ViewsError::Views(errors));
    }
    Views::new(catalog, &listed["server"], modules).map_err(ViewsError::Views)
}

/// A surface was drawn in another language than the page already has. A document has one `lang`.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct OtherLanguage {
    /// The language that the page has: of [`RenderCtx::with_lang`], or of a surface that was put in before.
    pub page: String,
    /// The language that this surface was drawn with: `Page::locale`.
    pub surface: String,
}

impl fmt::Display for OtherLanguage {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "The surface was drawn in the language {:?}, and the page is in {:?}. Draw every surface of a page with the locale of the page.",
            self.surface, self.page
        )
    }
}

impl std::error::Error for OtherLanguage {}

/// Puts a surface into a place of the page: the element that the page's markup has as
/// `<div data-forma-place="orders"></div>`, outside every island. A second surface for one place stands after the
/// first. The page gives that element to `hydrateWhenReady` of `@getforma/a2ui/adopt` as the host.
///
/// It also sets the language of the document to the one the surface was drawn with, because the page that takes
/// the surface over compares the two. A page handler that sets the language itself calls
/// [`RenderCtx::with_lang`] first. In a navigation group the full document has the language that its owners name, and
/// two different ones are refused when it is written (`RENDER-601`).
///
/// | | |
/// |---|---|
/// | What the response is | The page's own [`PageResponse`](forma_server::PageResponse), which always says `Cache-Control: no-store`. The HTML holds one person's data, in the markup and once more in the block, and this call puts it into nothing else |
/// | A place the page does not have | The render fails with `RENDER-106`, which names the place. No page is sent with a surface left out |
/// | A surface that could not be written | There is no [`SurfaceHtml`] then. Send the page without it: the page finds an empty place, and asks for the surface with its first request |
/// | The script of the page | The page needs one, and no island: an entry of its own with `ssr: false`, named after the page's in the build. Without a script the surface is shown and never becomes live |
/// | The size of the page | The build needs `codeSplitting: true`. Without it the script of such a page is over the limit, and the build stops with `BUILD-819`. The guide on the first response (`docs/agent-ui/first-response.md`) says what an island beside the surface adds |
/// | Native navigation | A page that is reached without a full load gets its place empty, because the answer to a navigation may hold no script, no style and no media. The page draws the surface there, from a request to the agent. No navigation loads a script, so the one script of the group has to bundle what draws: `@getforma/a2ui`, the catalog's entry (`@getforma/a2ui/basic` or your own `generated/page`), `@getforma/a2ui/adopt` and `@getforma/a2ui/ag-ui`. A handler that knows it answers a navigation need not draw at all |
///
/// # Errors
///
/// [`OtherLanguage`] when the page already has another language than the surface was drawn with. The page would
/// refuse the surface and draw it again, so this is a mistake of the handler and no page should leave.
pub fn with_surface(
    ctx: RenderCtx,
    place: &str,
    html: SurfaceHtml,
) -> Result<RenderCtx, OtherLanguage> {
    if let Some(page) = ctx.lang().filter(|page| *page != html.locale()) {
        return Err(OtherLanguage {
            page: page.to_owned(),
            surface: html.locale().to_owned(),
        });
    }
    let lang = html.locale().to_owned();
    // The one place where a surface is vouched for as markup: only `ssr` makes a `SurfaceHtml`, from a surface
    // that passed every check, with each word of an agent escaped by the walker.
    Ok(ctx
        .with_lang(lang)
        .with_place(place, RawHtml::trusted(html.into_html())))
}
