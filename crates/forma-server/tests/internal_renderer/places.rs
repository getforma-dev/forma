//! A place of a page that a handler fills, and the language of the document (FORMA-512).
//! The reader of the markup has its own tests beside it, in `src/place.rs`.

use super::{
    render_shell as render_browser_shell, render_ssr as try_render, RenderFixture as PageConfig,
    RenderPath as RenderMode,
};
use crate as forma_server;
use forma_ir::parser::test_helpers::{
    build_declared_fixture, build_minimal_ir, encode_close_tag, encode_open_tag, encode_text,
};
use forma_ir::{IrModule, SlotData};
use forma_server::{AssetManifest, PageResponse, RawHtml, RenderCtx, RenderError, RouteAssets};
use std::collections::HashMap;

fn manifest() -> AssetManifest {
    let mut routes = HashMap::new();
    routes.insert(
        "/orders".to_string(),
        RouteAssets {
            #[cfg(feature = "navigation")]
            navigation: None,
            mode: forma_server::RouteMode::Ssr,
            modulepreload: Vec::new(),
            js: vec!["orders.a1b2c3d4.js".to_string()],
            css: vec![],
            fonts: vec![],
            total_size_br: 0,
            budget_warn_threshold: 0,
            ir: Some("orders.ir".to_string()),
        },
    );
    AssetManifest {
        version: 2,
        writer: "3.0.0".into(),
        app: "shop".into(),
        aliases: HashMap::new(),
        build: "test".to_string(),
        assets: super::fixture_assets(&routes),
        routes,
    }
}

const STRINGS: [&str; 7] = [
    "main",
    "h1",
    "Orders",
    "div",
    "data-forma-place",
    "orders",
    "Total",
];

/// `<main><h1>Orders</h1><div data-forma-place="orders"></div></main>`
fn page() -> IrModule {
    let ops = [
        encode_open_tag(0, &[]),
        encode_open_tag(1, &[]),
        encode_text(2),
        encode_close_tag(1),
        encode_open_tag(3, &[(4, 5)]),
        encode_close_tag(3),
        encode_close_tag(0),
    ]
    .concat();
    IrModule::parse(&build_minimal_ir(&STRINGS, &[], &ops, &[])).expect("module")
}

/// The same place, inside an island: `<main data-forma-island…><div data-forma-place="orders"></div></main>`
fn page_with_the_place_in_an_island() -> IrModule {
    let ops = [
        vec![11, 0, 0],
        encode_open_tag(0, &[]),
        encode_open_tag(3, &[(4, 5)]),
        encode_close_tag(3),
        encode_close_tag(0),
        vec![12, 0, 0],
    ]
    .concat();
    IrModule::parse(&build_declared_fixture(
        &STRINGS,
        &[],
        &ops,
        &[(0, 1, 0, 6, 0, &[])],
    ))
    .expect("module")
}

fn config<'a>(
    manifest: &'a AssetManifest,
    module: &'a IrModule,
    slots: &'a SlotData,
) -> PageConfig<'a> {
    PageConfig {
        title: "Orders",
        route_pattern: "/orders",
        manifest,
        config_json: None,
        body_class: None,
        personality_css: None,
        body_prefix: None,
        render_mode: RenderMode::Phase2SsrReconcile,
        ir_module: Some(module),
        slots: Some(slots),
    }
}

/// The document with its nonce written as `NONCE`, and whether the response says `no-store`.
fn document(page: PageResponse) -> (String, bool) {
    let parts = page.into_parts_unchecked();
    let stored = parts
        .headers
        .iter()
        .any(|(name, value)| name == "cache-control" && value == "no-store");
    (parts.html.replace(parts.nonce.as_str(), "NONCE"), stored)
}

const EMPTY: &str = r#"<div data-forma-place="orders"></div>"#;
const GIVEN: &str =
    r#"<section data-drawn="here"><script type="application/json">{"v":1}</script></section>"#;

#[test]
fn a_place_holds_what_the_handler_gave_it_and_the_rest_of_the_page_keeps_every_byte() {
    let (manifest, module, slots) = (manifest(), page(), SlotData::new(0));
    let config = config(&manifest, &module, &slots);
    let (plain, _) = document(try_render(&config, &RenderCtx::new()).expect("renders"));
    assert_eq!(plain.matches(EMPTY).count(), 1, "{plain}");

    let ctx = RenderCtx::new().with_place("orders", RawHtml::trusted(GIVEN));
    let (filled, is_no_store) = document(try_render(&config, &ctx).expect("renders"));
    let expected = plain.replace(
        EMPTY,
        &format!(r#"<div data-forma-place="orders">{GIVEN}</div>"#),
    );
    assert_eq!(filled, expected);
    assert!(is_no_store, "what was put in belongs to one response");

    // What is given a second time for the place stands after the first.
    let ctx = ctx.with_place("orders", RawHtml::trusted("<p>second</p>"));
    let (twice, _) = document(try_render(&config, &ctx).expect("renders"));
    assert!(
        twice.contains(&format!(
            r#"<div data-forma-place="orders">{GIVEN}<p>second</p></div>"#
        )),
        "{twice}"
    );
}

#[test]
fn a_place_that_the_page_does_not_have_as_one_empty_element_is_render_106_and_names_it() {
    let (manifest, slots) = (manifest(), SlotData::new(0));
    let refused = |module: &IrModule, name: &str| -> RenderError {
        let ctx = RenderCtx::new().with_place(name, RawHtml::trusted(GIVEN));
        try_render(&config(&manifest, module, &slots), &ctx).expect_err("no page")
    };
    let (plain, island) = (page(), page_with_the_place_in_an_island());

    let missing = refused(&plain, "invoices");
    assert_eq!(missing.code(), "RENDER-106");
    assert_eq!(missing.route(), "/orders");
    assert!(matches!(&missing, RenderError::Place { place, .. } if place == "invoices"));
    let text = missing.to_string();
    assert!(
        text.starts_with(r#"RENDER-106 /orders: place "invoices": the page has no such place"#),
        "{text}"
    );
    assert!(
        !text.contains("data-drawn"),
        "the markup is in no message: {text}"
    );

    let inside = refused(&island, "orders");
    assert_eq!(inside.code(), "RENDER-106");
    assert!(
        inside.to_string().contains("outside every island"),
        "{inside}"
    );
    // The same module renders when nothing is put into the place, so the refusal is the place's.
    assert!(try_render(&config(&manifest, &island, &slots), &RenderCtx::new()).is_ok());

    let name = refused(&plain, "or ders");
    assert!(name.to_string().contains("the name of a place"), "{name}");

    // A route that the browser renders has no markup of the server's, and so no place.
    let ctx = RenderCtx::new().with_place("orders", RawHtml::trusted(GIVEN));
    let shell =
        render_browser_shell(&config(&manifest, &plain, &slots), &ctx).expect_err("no page");
    assert_eq!(shell.code(), "RENDER-106");
}

#[test]
fn what_fills_a_place_counts_against_the_limit_of_the_response() {
    let (manifest, module, slots) = (manifest(), page(), SlotData::new(0));
    let config = config(&manifest, &module, &slots);
    let (plain, _) = document(try_render(&config, &RenderCtx::new()).expect("renders"));
    let limits = forma_server::WalkLimits {
        max_output_bytes: plain.len() + 256,
        ..forma_server::WalkLimits::default()
    };
    let small = RenderCtx::new()
        .with_limits(limits)
        .with_place("orders", RawHtml::trusted("<p>fits</p>"));
    assert!(try_render(&config, &small).is_ok());
    let large = RenderCtx::new()
        .with_limits(limits)
        .with_place("orders", RawHtml::trusted("x".repeat(512)));
    assert_eq!(
        try_render(&config, &large).expect_err("too large").code(),
        "RENDER-301"
    );
}

#[test]
fn the_document_says_the_language_that_the_handler_set_and_en_without_one() {
    let (manifest, module, slots) = (manifest(), page(), SlotData::new(0));
    let config = config(&manifest, &module, &slots);
    let start =
        |ctx: &RenderCtx,
         render: fn(&PageConfig<'_>, &RenderCtx) -> Result<PageResponse, RenderError>| {
            let (html, _) = document(render(&config, ctx).expect("renders"));
            html.lines().take(2).collect::<Vec<_>>().join("\n")
        };
    for render in [try_render, render_browser_shell] {
        assert_eq!(RenderCtx::new().lang(), None);
        assert_eq!(
            start(&RenderCtx::new(), render),
            "<!DOCTYPE html>\n<html lang=\"en\">"
        );
        let german = RenderCtx::new().with_lang("de-CH");
        assert_eq!(german.lang(), Some("de-CH"));
        assert_eq!(
            start(&german, render),
            "<!DOCTYPE html>\n<html lang=\"de-CH\">"
        );
        // Whatever the handler gives is the value of an attribute, and nothing else.
        let hostile = RenderCtx::new().with_lang("en\"><script>alert(1)</script>");
        assert_eq!(
            start(&hostile, render),
            "<!DOCTYPE html>\n<html lang=\"en&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;\">"
        );
    }
}

#[test]
fn the_document_has_the_direction_that_the_handler_set_and_keeps_every_byte_without_one() {
    let (manifest, module, slots) = (manifest(), page(), SlotData::new(0));
    let config = config(&manifest, &module, &slots);
    for render in [try_render, render_browser_shell] {
        let html = |ctx: &RenderCtx| document(render(&config, ctx).expect("renders")).0;
        // A language that is written from the right changes nothing by itself.
        let plain = html(&RenderCtx::new().with_lang("ar"));
        assert!(plain.starts_with("<!DOCTYPE html>\n<html lang=\"ar\">\n<head>\n"));
        assert!(!plain.contains(" dir="));
        for (given, written) in [
            ("rtl", "rtl"),
            (
                "rtl\"><script>alert(1)</script>",
                "rtl&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;",
            ),
        ] {
            let turned = html(&RenderCtx::new().with_lang("ar").with_dir(given));
            let start = format!("<html lang=\"ar\" dir=\"{written}\">\n");
            assert!(turned.contains(&start), "{turned}");
            // Nothing else is another.
            assert_eq!(turned.replace(&start, "<html lang=\"ar\">\n"), plain);
        }
    }
}
