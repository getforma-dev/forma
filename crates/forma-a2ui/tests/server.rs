//! A surface in the first response of a `forma-server` page: the views through the build's manifest, the place in
//! the page, the language of the document, and the response that holds one person's data (FORMA-512).
//!
//! `fixtures/served-page` is what `@getforma/build` writes for an application with no catalog of its own, whose page
//! has a place: `packages/build/tests/catalog-views.test.ts` holds it to that, and writes it again with
//! `FORMA_WRITE_FIXTURE=1`. The second folder is the output for an application's own catalog (FORMA-570).

use std::sync::Arc;

use axum::body::to_bytes;
use axum::http::header::{CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE};
use axum::response::IntoResponse;
use forma_a2ui::agui::PageSurfaces;
use forma_a2ui::server::{views, with_surface, OtherLanguage, ViewsError};
use forma_a2ui::ssr::{render, Page, SurfaceHtml, Views};
use forma_a2ui::{decode_action, ActionError, Catalog, Surface};
use forma_ag_ui::Thread;
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, PageHandle, RenderCtx};
use rust_embed::Embed;
use serde_json::{json, Value};

/// An application with no catalog of its own. Its build names `'@getforma/a2ui/basic'`.
#[derive(Embed)]
#[folder = "tests/fixtures/served-page/"]
struct Shop;

/// An application with a catalog of its own, which brings the Basic Catalog with it.
#[derive(Embed)]
#[folder = "../forma-server/tests/fixtures/catalog-views/"]
struct Reports;

const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
const REPORTS: &str = "https://example.com/catalogs/reports/v1/catalog.json";
const ORIGIN: &str = "https://shop.example";

#[derive(PageProps)]
struct Orders {}

fn basic() -> Arc<Catalog> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"
    );
    let document: Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("the document")).expect("JSON");
    Arc::new(Catalog::from_json(&document).expect("the Basic Catalog"))
}

fn file<A: Embed>(name: &str) -> Option<Vec<u8>> {
    assets::asset_bytes::<A>(name).map(|bytes| bytes.to_vec())
}

fn manifest<A: Embed>() -> String {
    assets::asset::<A>("manifest.json").expect("the manifest")
}

/// What a server has when it listens: the views, and the page.
struct Server {
    catalogs: Vec<Arc<Catalog>>,
    views: Vec<Views>,
    orders: PageHandle<Orders>,
}

impl Server {
    fn start() -> Self {
        let catalog = basic();
        let views = views(&manifest::<Shop>(), Arc::clone(&catalog), file::<Shop>);
        let listed = assets::load_manifest::<Shop>().expect("the manifest");
        let pages = load_ir_modules::<Shop>(&listed).expect("the page's module");
        let orders = pages.bind::<Orders>("orders").expect("the page");
        pages.finalize().expect("every page is bound");
        Self {
            catalogs: vec![catalog],
            views: vec![views.expect("the views of the Basic Catalog")],
            orders,
        }
    }

    fn surface(&self, id: &str, note: &str) -> Surface {
        let mut surface = Surface::new(id, &self.catalogs).expect("a surface");
        surface
            .component(
                "root",
                "Column",
                json!({ "children": ["note", "picture", "send"] }),
            )
            .and_then(|it| it.component("note", "Text", json!({ "text": { "@path": "/note" } })))
            .and_then(|it| it.component("picture", "Image", json!({ "url": "/pictures/a.png" })))
            .and_then(|it| {
                let action = json!({ "event": { "name": "send_order" } });
                it.component(
                    "send",
                    "Button",
                    json!({ "child": "label", "action": action }),
                )
            })
            .and_then(|it| it.component("label", "Text", json!({ "text": "Send" })))
            .and_then(|it| it.data("/note", json!(note)))
            .expect("components");
        surface
    }

    fn drawn(&self, surface: &Surface) -> SurfaceHtml {
        render(surface, &self.views, &page("en-US")).expect("html")
    }

    /// The whole response for a context: its status, its headers and its body.
    async fn answer(&self, ctx: &RenderCtx) -> (u16, axum::http::HeaderMap, String) {
        let response = self.orders.render(&Orders {}, ctx).expect("a page");
        let (parts, body) = response.into_response().into_parts();
        let body = to_bytes(body, 4 * 1024 * 1024).await.expect("a body");
        (
            parts.status.as_u16(),
            parts.headers,
            String::from_utf8(body.to_vec()).expect("text"),
        )
    }
}

fn page(locale: &str) -> Page {
    Page {
        locale: locale.to_owned(),
        time_zone: None,
        media_origins: vec![ORIGIN.to_owned()],
        label: "Assistant".to_owned(),
        address: Some(format!("{ORIGIN}/orders")),
    }
}

/// The blocks of a document, in order.
fn blocks(html: &str) -> Vec<Value> {
    html.split(r#"<script type="application/json">"#)
        .skip(1)
        .map(|rest| {
            let (block, _) = rest.split_once("</script>").expect("its end");
            serde_json::from_str(block).expect("JSON")
        })
        .collect()
}

const EMPTY: &str = r#"<div data-forma-place="orders"></div>"#;
const HOSTILE: &str = "</script><script>alert(1)</script><img src=x onerror=alert(2)>";

#[tokio::test]
async fn the_first_response_holds_the_surface_and_its_block() {
    let server = Server::start();
    let surface = server.surface("orders", HOSTILE);
    let state = json!({ "orders": [7], "note": HOSTILE });
    let mut thread = PageSurfaces::default();
    let html = thread
        .serve(&surface, Some(&state), &server.views, &page("en-US"))
        .expect("html");
    let written = html.as_str().to_owned();
    let ctx = with_surface(RenderCtx::new(), "orders", html).expect("one language");
    let (status, headers, body) = server.answer(&ctx).await;

    // The page as it is without a surface, and the surface in its place. Nothing else differs but the nonce.
    let plain = RenderCtx::new().with_lang("en-US");
    let (_, _, without) = server.answer(&plain).await;
    assert_eq!(without.matches(EMPTY).count(), 1, "{without}");
    assert!(body.contains(&format!(
        r#"<div data-forma-place="orders">{written}</div>"#
    )));
    assert_eq!(body.len(), without.len() + written.len());
    assert!(body.starts_with("<!DOCTYPE html>\n<html lang=\"en-US\">\n"));
    assert!(written.starts_with(
        r#"<section class="a2ui-surface" data-a2ui-surface="orders" aria-label="Assistant">"#
    ));

    // One person's data is in the markup and in the block, so the response is stored nowhere.
    assert_eq!(status, 200);
    let stored: Vec<_> = headers.get_all(CACHE_CONTROL).iter().collect();
    assert_eq!(stored, ["no-store"]);
    assert_eq!(headers[CONTENT_TYPE], "text/html; charset=utf-8");
    let policy = headers[CONTENT_SECURITY_POLICY].to_str().expect("text");
    assert!(policy.contains("'nonce-"), "{policy}");

    // What an agent wrote is text in the markup and a string in the block. Neither is a tag.
    assert!(body.contains("&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert!(!body.contains("<script>alert(1)"));
    assert!(!body.contains("<img src=x"));
    let [block] = &blocks(&body)[..] else {
        panic!("one block: {body}")
    };
    assert_eq!(block["v"], 1);
    let painted = &block["messages"][0]["createSurface"];
    assert_eq!(painted["surfaceId"], "orders");
    assert_eq!(painted["dataModel"]["note"], HOSTILE);
    assert_eq!(block["shows"], state);
    assert_eq!(block["messageId"], "a2ui-surface-orders");
    assert_eq!(block["locale"], "en-US");

    // What the surface offers was recorded when the HTML was written, so its button can be pressed.
    let press = json!({ "name": "send_order", "surfaceId": "orders", "sourceComponentId": "send", "timestamp": "2026-12-25T10:00:00Z", "context": {} });
    assert!(decode_action(&press, thread.issued(), &server.catalogs).is_ok());
}

#[tokio::test]
async fn a_second_surface_for_a_place_stands_after_the_first() {
    let server = Server::start();
    let first = server.drawn(&server.surface("orders", "first"));
    let second = server.drawn(&server.surface("returns", "second"));
    let both = format!("{}{}", first.as_str(), second.as_str());
    let ctx = with_surface(RenderCtx::new(), "orders", first)
        .and_then(|ctx| with_surface(ctx, "orders", second))
        .expect("one language");
    let (_, _, body) = server.answer(&ctx).await;
    assert!(body.contains(&format!(r#"<div data-forma-place="orders">{both}</div>"#)));
    let ids: Vec<Value> = blocks(&body)
        .iter()
        .map(|block| block["messages"][0]["createSurface"]["surfaceId"].clone())
        .collect();
    assert_eq!(ids, ["orders", "returns"]);
}

#[test]
fn a_surface_in_another_language_than_the_page_is_an_error() {
    let server = Server::start();
    let english = || server.drawn(&server.surface("orders", "en"));
    let german =
        || render(&server.surface("returns", "de"), &server.views, &page("de")).expect("html");

    // The language of the first surface is the page's, and a second one has to be drawn with it.
    let ctx = with_surface(RenderCtx::new(), "orders", english()).expect("the first");
    assert_eq!(ctx.lang(), Some("en-US"));
    let refused = with_surface(ctx.clone(), "orders", german()).expect_err("another language");
    assert_eq!(
        (refused.page.as_str(), refused.surface.as_str()),
        ("en-US", "de")
    );
    assert_eq!(
        refused.to_string(),
        r#"The surface was drawn in the language "de", and the page is in "en-US". Draw every surface of a page with the locale of the page."#
    );
    assert!(with_surface(ctx, "orders", english()).is_ok());

    // A handler that set the language itself is held to it too. The comparison is the page's: text against text.
    let set = RenderCtx::new().with_lang("de");
    assert!(with_surface(set.clone(), "orders", german()).is_ok());
    let refused: OtherLanguage = with_surface(set, "orders", english()).expect_err("another");
    assert_eq!(refused.page, "de");
    let cased = RenderCtx::new().with_lang("en-us");
    assert!(with_surface(cased, "orders", english()).is_err());
}

#[tokio::test]
async fn a_place_that_the_page_does_not_have_sends_no_page_and_names_the_place() {
    let server = Server::start();
    let html = server.drawn(&server.surface("orders", "a private note"));
    let ctx = with_surface(RenderCtx::new(), "invoices", html).expect("one language");
    let error = server.orders.render(&Orders {}, &ctx).expect_err("no page");
    assert_eq!(error.code(), "RENDER-106");
    let text = error.to_string();
    assert!(text.contains(r#"place "invoices""#), "{text}");
    assert!(!text.contains("a private note"), "{text}");
}

/// `Page::address` is where the page is. A relative address of media continues it, and without it the address
/// is left out, which costs the takeover of the surface: the page allows the picture and draws another tree.
#[test]
fn a_relative_address_of_media_is_written_only_for_a_page_that_says_where_it_is() {
    let server = Server::start();
    let surface = server.surface("orders", "note");
    let image = |html: &SurfaceHtml| {
        let (_, rest) = html.as_str().split_once("<img").expect("the picture");
        rest.split_once('>').expect("its end").0.to_owned()
    };
    let here = server.drawn(&surface);
    assert!(
        image(&here).contains(r#" src="/pictures/a.png""#),
        "{}",
        image(&here)
    );

    let nowhere = Page {
        address: None,
        ..page("en-US")
    };
    let nowhere = render(&surface, &server.views, &nowhere).expect("html");
    assert!(!image(&nowhere).contains("src="), "{}", image(&nowhere));
    // Elsewhere than the server allows: left out as well.
    let elsewhere = Page {
        address: Some("https://other.example/orders".to_owned()),
        ..page("en-US")
    };
    let elsewhere = render(&surface, &server.views, &elsewhere).expect("html");
    assert!(!image(&elsewhere).contains("src="), "{}", image(&elsewhere));
}

#[test]
fn what_a_served_surface_offers_is_kept_with_the_thread_outside_a_run() {
    let server = Server::start();
    let surface = server.surface("orders", "note");
    let press = json!({ "name": "send_order", "surfaceId": "orders", "sourceComponentId": "send", "timestamp": "2026-12-25T10:00:00Z", "context": {} });

    // A page handler has the thread and no run.
    let mut thread = Thread::default();
    let mut surfaces = PageSurfaces::of_thread(&thread);
    assert_eq!(
        decode_action(&press, surfaces.issued(), &server.catalogs).err(),
        Some(ActionError::NotIssued)
    );
    surfaces
        .serve(&surface, None, &server.views, &page("en-US"))
        .expect("html");
    surfaces.keep_in(&mut thread);

    // As a store keeps it: the thread reads and writes itself.
    let stored = serde_json::to_string(&thread).expect("JSON");
    let loaded: Thread = serde_json::from_str(&stored).expect("a thread");
    let mut later = PageSurfaces::of_thread(&loaded);
    let action = decode_action(&press, later.issued(), &server.catalogs).expect("offered");
    assert!(later.issued().take_once(&action).is_ok());

    // The same page loaded again offers the same, so there is nothing new to save.
    let mut again = PageSurfaces::of_thread(&loaded);
    again
        .serve(&surface, None, &server.views, &page("en-US"))
        .expect("html");
    let mut unchanged = loaded.clone();
    again.keep_in(&mut unchanged);
    assert_eq!(unchanged, loaded);

    // Also when a run has sent changes since the last paint: how many there were is still what the thread has.
    let mut changed = PageSurfaces::of_thread(&loaded);
    let after = server.surface("orders", "another note");
    let update = changed.show(Some(&surface), &after).expect("it fits");
    let kind = json!(update.event().expect("a change"))["type"].clone();
    assert_eq!(kind, "ACTIVITY_DELTA");
    let mut thread = loaded;
    changed.keep_in(&mut thread);
    let before = thread.clone();
    let mut again = PageSurfaces::of_thread(&thread);
    again
        .serve(&after, None, &server.views, &page("en-US"))
        .expect("html");
    again.keep_in(&mut thread);
    assert_eq!(thread, before);
}

#[test]
fn a_thread_keeps_what_its_last_64_surfaces_offer_and_one_that_is_in_use_stays() {
    let server = Server::start();
    let mut thread = Thread::default();
    // A page handler: `id` is what the person opens.
    let open = |thread: &mut Thread, id: &str| {
        let mut surfaces = PageSurfaces::of_thread(thread);
        let surface = server.surface(id, "note");
        surfaces
            .serve(&surface, None, &server.views, &page("en-US"))
            .expect("html");
        surfaces.keep_in(thread);
    };
    let press = |thread: &Thread, id: &str| {
        let press = json!({ "name": "send_order", "surfaceId": id, "sourceComponentId": "send", "timestamp": "2026-12-25T10:00:00Z", "context": {} });
        let mut surfaces = PageSurfaces::of_thread(thread);
        decode_action(&press, surfaces.issued(), &server.catalogs).map(|action| action.name)
    };
    // One page that they come back to, and a page for each record.
    open(&mut thread, "orders");
    for record in 0..200 {
        open(&mut thread, &format!("order-{record}"));
        assert!(press(&thread, "orders").is_ok(), "after {record} records");
        if record % 20 == 19 {
            open(&mut thread, "orders");
        }
    }
    let kept = json!(PageSurfaces::of_thread(&thread))["issued"]["surfaces"].clone();
    assert_eq!(kept.as_object().expect("surfaces").len(), 64);
    // The last 63 records stand beside the page they come back to.
    assert!(press(&thread, "order-137").is_ok());
    for gone in ["order-136", "order-0"] {
        assert_eq!(press(&thread, gone), Err(ActionError::NotIssued));
    }
    // The surface is drawn again, as for every press that is refused, and then it counts.
    open(&mut thread, "order-0");
    assert!(press(&thread, "order-0").is_ok());
}

// ---------------------------------------------------------------------------
// The views, through the manifest
// ---------------------------------------------------------------------------

#[test]
fn an_application_with_no_catalog_of_its_own_has_the_views_of_the_basic_catalog_by_its_name() {
    let listed: Value = serde_json::from_str(&manifest::<Shop>()).expect("JSON");
    let catalogs = listed["catalogs"].as_object().expect("catalogs");
    assert!(catalogs.keys().eq([BASIC]));
    assert_eq!(
        catalogs[BASIC]["views"].as_object().expect("views").len(),
        18
    );
    // No document of a catalog is among its files: the page has the Basic Catalog in its script.
    assert!(Shop::iter().all(|name| !name.ends_with("catalog.json")));

    let basic = views(&manifest::<Shop>(), basic(), file::<Shop>).expect("the views");
    assert_eq!(basic.catalog_id(), BASIC);
    // A catalog that the build did not name is said at startup, with what to do.
    let reports = reports();
    let Err(ViewsError::Manifest(message)) = views(&manifest::<Shop>(), reports, file::<Shop>)
    else {
        panic!("the manifest lists nothing for it")
    };
    assert_eq!(
        message,
        format!("manifest.json lists no views for the catalog {REPORTS:?}. Build with ssr, and name the catalog in the build's catalogs: its catalog.ts, or '@getforma/a2ui/basic' for the Basic Catalog alone.")
    );
}

fn reports() -> Arc<Catalog> {
    let document = assets::asset::<Reports>("catalogs/reports/v1/catalog.json").expect("a file");
    let document: Value = serde_json::from_str(&document).expect("JSON");
    assert_eq!(document["catalogId"], REPORTS);
    Arc::new(Catalog::from_json(&document).expect("the catalog"))
}

#[test]
fn an_applications_catalog_and_the_basic_catalog_load_from_the_manifest_alone() {
    let listed: Value = serde_json::from_str(&manifest::<Reports>()).expect("JSON");
    let own = &listed["catalogs"][REPORTS];
    // A component has a module, or the notes leave it to the page.
    let modules = own["views"].as_object().expect("views");
    assert!(modules.keys().eq(["PeriodPicker", "SummaryTable"]));
    assert_eq!(own["server"]["Trend"]["browserOnly"], true);
    assert_eq!(own["server"]["SummaryTable"]["keys"]["rows"], "id");
    assert_eq!(
        listed["catalogs"][BASIC]["server"]["Tabs"]["state"]["open"],
        "0"
    );

    // `views` reads the same, holds each file to its digest and each view to the document of its catalog.
    let own = views(&manifest::<Reports>(), reports(), file::<Reports>).expect("the catalog");
    assert_eq!(own.catalog_id(), REPORTS);
    let basic = basic();
    let standard = views(&manifest::<Reports>(), Arc::clone(&basic), file::<Reports>);
    let standard = [standard.expect("the Basic Catalog")];
    assert_eq!(standard[0].catalog_id(), BASIC);

    // And they draw.
    let mut surface = Surface::new("orders", &[basic]).expect("a surface");
    surface
        .component("root", "Text", json!({ "text": "3 orders" }))
        .expect("a component");
    let html = render(&surface, &standard, &page("en")).expect("html");
    assert!(html.as_str().contains("3 orders"));
}

#[test]
fn a_view_that_is_not_the_one_that_was_built_is_refused() {
    let changed = |name: &str| {
        let mut bytes = file::<Reports>(name)?;
        if name.starts_with("Text.") {
            *bytes.last_mut()? ^= 1;
        }
        Some(bytes)
    };
    let refusal = views(&manifest::<Reports>(), basic(), changed).expect_err("one byte is another");
    let ViewsError::Views(errors) = &refusal else {
        panic!("{refusal}")
    };
    let [error] = &errors[..] else {
        panic!("one view: {refusal}")
    };
    assert_eq!(error.component, "Text");
    assert!(
        error.message.starts_with("Text.")
            && error
                .message
                .ends_with(".ir is not the file that was built"),
        "{refusal}"
    );
    // The other catalog has no part in it.
    assert!(views(&manifest::<Reports>(), reports(), changed).is_ok());

    // A file that the server does not have, and every view is named.
    let missing = |name: &str| file::<Reports>(name).filter(|_| !name.ends_with(".ir"));
    let Err(ViewsError::Views(errors)) = views(&manifest::<Reports>(), basic(), missing) else {
        panic!("no file is there")
    };
    assert_eq!(errors.len(), 18);
    assert!(errors.iter().all(|error| error
        .message
        .ends_with(".ir is not among the files of the server")));

    // A manifest that cannot be read, and one whose digest is not listed.
    let unreadable = views("{", basic(), file::<Reports>).expect_err("no JSON");
    assert!(
        matches!(unreadable, ViewsError::Manifest(_)),
        "{unreadable}"
    );
    let mut unlisted: Value = serde_json::from_str(&manifest::<Reports>()).expect("JSON");
    let text = unlisted["catalogs"][BASIC]["views"]["Text"]
        .as_str()
        .expect("a file")
        .to_owned();
    unlisted["assets"]
        .as_object_mut()
        .expect("assets")
        .remove(&text);
    let refusal = views(&unlisted.to_string(), basic(), file::<Reports>).expect_err("no digest");
    assert_eq!(
        refusal.to_string(),
        format!("Text: {text} is not among the files of the manifest")
    );
}
