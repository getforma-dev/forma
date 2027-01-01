//! A place of a page inside a native navigation group (FORMA-512). An owner goes out in two forms. A full document
//! has its places filled. The answer to a navigation may hold no script, no style and no media, so there a place
//! stays empty, and the page draws into it.
#![cfg(feature = "navigation")]
use axum::{body::to_bytes, http::header, response::IntoResponse};
use base64::Engine;
use forma_ir::{
    parser::test_helpers::{build_declared_fixture, encode_close_tag, encode_open_tag},
    PageProps,
};
use forma_server::{
    assets, load_ir_modules, NavigationBranch, NavigationConfig, PageHandle, RawHtml, RenderCtx,
    SealedNavigationPolicy,
};
use rust_embed::{Embed, EmbeddedFile, Metadata};
use serde_json::{json, Value};
use std::borrow::Cow;

/// `shell`: an island, then its outlet. `leaf`: an island, then `<div data-forma-place="orders"></div>`.
/// `inside`: the place stands in the island.
fn module(kind: &str) -> Vec<u8> {
    let marked = |attribute: u32, value: u32| {
        [
            encode_open_tag(0, &[(attribute, value)]),
            encode_close_tag(0),
        ]
        .concat()
    };
    let mut ops = vec![11, 0, 0];
    ops.extend(encode_open_tag(0, &[]));
    if kind == "inside" {
        ops.extend(marked(5, 6));
    }
    ops.extend(encode_close_tag(0));
    ops.extend([12, 0, 0]);
    match kind {
        "shell" => ops.extend(marked(3, 4)),
        "leaf" => ops.extend(marked(5, 6)),
        _ => {}
    }
    build_declared_fixture(
        &[
            "div",
            "Panel",
            "value",
            "data-forma-outlet",
            "main",
            "data-forma-place",
            "orders",
        ],
        &[(0, 2, 1, 0, &[])],
        &ops,
        &[(0, 1, 0, 1, 0, &[0])],
    )
}
fn digest(bytes: &[u8]) -> String {
    format!(
        "sha384-{}",
        base64::engine::general_purpose::STANDARD
            .encode(ring::digest::digest(&ring::digest::SHA384, bytes))
    )
}
const ROUTES: [&str; 3] = ["shell", "leaf", "inside"];
struct Files;
fn manifest_value() -> Value {
    let mut routes = serde_json::Map::new();
    let mut listed = serde_json::Map::new();
    for route in ROUTES {
        let file = format!("{route}.ir");
        listed.insert(
            file.clone(),
            json!({"immutable":false,"integrity":digest(&module(route))}),
        );
        routes.insert(format!("/{route}"), json!({"mode":"ssr","ir":file,"js":["group.js"],"css":[],"fonts":[],"modulepreload":[],"total_size_br":0,"budget_warn_threshold":0,
            "navigation":{"group":"native","owner":route,"outlet":if route == "shell" {Some("main")} else {None}}}));
    }
    listed.insert(
        "group.js".into(),
        json!({"immutable":false,"integrity":digest(b"export {}; ")}),
    );
    json!({"version":2,"writer":"3.1.0","app":"native-places","build":"0123456789abcdef","aliases":{},"assets":listed,"routes":routes})
}
impl Embed for Files {
    fn get(path: &str) -> Option<EmbeddedFile> {
        let data = match path {
            "manifest.json" => manifest_value().to_string().into_bytes(),
            "group.js" => b"export {}; ".to_vec(),
            file => module(
                file.strip_suffix(".ir")
                    .filter(|name| ROUTES.contains(name))?,
            ),
        };
        Some(EmbeddedFile {
            data: Cow::Owned(data),
            metadata: Metadata::__rust_embed_new([0; 32], None, None),
        })
    }
    fn iter() -> impl Iterator<Item = Cow<'static, str>> {
        [
            "manifest.json",
            "shell.ir",
            "leaf.ir",
            "inside.ir",
            "group.js",
        ]
        .into_iter()
        .map(Cow::Borrowed)
    }
}
#[derive(PageProps)]
struct Props {
    value: String,
}
fn handle(route: &str) -> PageHandle<Props> {
    let manifest = assets::try_load_manifest::<Files>().unwrap();
    let pages = load_ir_modules::<Files>(&manifest).unwrap();
    let handles: Vec<PageHandle<Props>> = ROUTES
        .into_iter()
        .map(|route| pages.bind(&format!("/{route}")).unwrap())
        .collect();
    pages.finalize().unwrap();
    handles
        .into_iter()
        .find(|handle| handle.route() == format!("/{route}"))
        .unwrap()
}
fn ctx() -> RenderCtx {
    RenderCtx::new().with_navigation(
        NavigationConfig::new("native", "shell-v1", "public-v1")
            .unwrap()
            .with_sealed_policy(SealedNavigationPolicy::page_response_only(["/save"]).unwrap()),
    )
}
fn props() -> Props {
    Props { value: "x".into() }
}
async fn body(response: impl IntoResponse) -> (axum::http::HeaderMap, String) {
    let (parts, body) = response.into_response().into_parts();
    let bytes = to_bytes(body, 2 * 1024 * 1024).await.unwrap();
    (parts.headers, String::from_utf8(bytes.to_vec()).unwrap())
}

/// What a checked writer made for one response: an element with a style, and a block of data.
const GIVEN: &str = r#"<section style="contain: layout;" data-drawn="here"><script type="application/json">{"v":1}</script></section>"#;

fn branch(leaf: &RenderCtx) -> NavigationBranch {
    branch_of(&ctx(), leaf)
}
fn branch_of(shell: &RenderCtx, leaf: &RenderCtx) -> NavigationBranch {
    let shell = handle("shell").render_owner(&props(), shell, "stable");
    let leaf = handle("leaf").render_owner(&props(), leaf, "stable");
    NavigationBranch::new("/leaf", vec![shell.unwrap(), leaf.unwrap()]).unwrap()
}

#[tokio::test]
async fn a_full_document_has_the_place_of_an_owner_filled_and_the_answer_to_a_navigation_has_it_empty(
) {
    let filled = ctx().with_place("orders", RawHtml::trusted(GIVEN));
    let (headers, html) = body(branch(&filled).into_document_response().unwrap()).await;
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    assert!(
        html.contains(&format!(r#"<div data-forma-place="orders">{GIVEN}</div>"#)),
        "{html}"
    );
    // The document is the one without the place filled, and what was given in its place.
    let (_, plain) = body(branch(&ctx()).into_document_response().unwrap()).await;
    assert_eq!(html.len(), plain.len() + GIVEN.len());
    assert_eq!(
        plain
            .matches(r#"<div data-forma-place="orders"></div>"#)
            .count(),
        1
    );

    // The same owner as the answer to a navigation: the place is there and empty, and nothing of what was given.
    let (headers, text) = body(branch(&filled).into_navigation_response().unwrap()).await;
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    let answer: Value = serde_json::from_str(&text).unwrap();
    let leaf = answer["owners"][1]["html"].as_str().unwrap();
    assert!(
        leaf.contains(r#"<div data-forma-place="orders"></div>"#),
        "{leaf}"
    );
    assert!(!text.contains("data-drawn"), "{text}");
    assert!(!text.contains("contain: layout"), "{text}");
    // It is the answer that a handler without anything for the place gives: an owner is the same in both.
    let (_, without) = body(branch(&ctx()).into_navigation_response().unwrap()).await;
    assert_eq!(text, without);
}

/// What `forma_a2ui::server::with_surface` does in the handler of a leaf: the page compares the language of the
/// document with the one its surface was drawn with, and refuses the surface when they differ.
#[tokio::test]
async fn a_full_document_has_the_language_that_any_of_its_owners_names() {
    let german = || ctx().with_lang("de");
    for (shell, leaf, expected) in [
        (ctx(), ctx(), "en"),
        (ctx(), german(), "de"),
        (german(), ctx(), "de"),
        (german(), german(), "de"),
    ] {
        let response = branch_of(&shell, &leaf).into_document_response().unwrap();
        let (_, html) = body(response).await;
        assert!(
            html.starts_with(&format!("<!DOCTYPE html>\n<html lang=\"{expected}\"")),
            "{expected}: {html}"
        );
    }

    let error = branch_of(&ctx().with_lang("fr"), &german())
        .into_document_response()
        .unwrap_err();
    assert_eq!(error.code(), "RENDER-601");
    let message = error.to_string();
    assert!(
        message.contains(r#""fr""#) && message.contains(r#""de""#),
        "{message}"
    );
    // The answer to a navigation has no language, so there is nothing to disagree about.
    assert!(branch_of(&ctx().with_lang("fr"), &german())
        .into_navigation_response()
        .is_ok());
}

#[tokio::test]
async fn a_full_document_has_the_direction_that_any_of_its_owners_names() {
    let from_the_right = || ctx().with_dir("rtl");
    for (shell, leaf, expected) in [
        (ctx(), ctx(), "<html lang=\"en\">"),
        (ctx(), from_the_right(), "<html lang=\"en\" dir=\"rtl\">"),
        (from_the_right(), ctx(), "<html lang=\"en\" dir=\"rtl\">"),
        (
            from_the_right(),
            from_the_right().with_lang("he"),
            "<html lang=\"he\" dir=\"rtl\">",
        ),
    ] {
        let response = branch_of(&shell, &leaf).into_document_response().unwrap();
        let (_, html) = body(response).await;
        assert!(html.contains(expected), "{expected}: {html}");
    }

    let two = || branch_of(&ctx().with_dir("ltr"), &from_the_right());
    let error = two().into_document_response().unwrap_err();
    assert_eq!(error.code(), "RENDER-601");
    let message = error.to_string();
    assert!(
        message.contains(r#"two directions for one document: "ltr" and "rtl""#),
        "{message}"
    );
    // The answer to a navigation has none, so there is nothing to disagree about.
    let (_, answer) = body(two().into_navigation_response().unwrap()).await;
    let (_, without) = body(
        branch_of(&ctx(), &ctx())
            .into_navigation_response()
            .unwrap(),
    )
    .await;
    assert_eq!(answer, without);
}

#[test]
fn a_place_that_an_owner_does_not_have_is_refused_when_the_owner_is_rendered() {
    let named = |name: &str| ctx().with_place(name, RawHtml::trusted(GIVEN));
    let missing = handle("leaf")
        .render_owner(&props(), &named("invoices"), "stable")
        .unwrap_err();
    assert_eq!(missing.code(), "RENDER-106");
    assert!(
        missing.to_string().contains(r#"place "invoices""#),
        "{missing}"
    );
    let inside = handle("inside")
        .render_owner(&props(), &named("orders"), "stable")
        .unwrap_err();
    assert_eq!(inside.code(), "RENDER-106");
    assert!(
        inside.to_string().contains("outside every island"),
        "{inside}"
    );
    // Without anything for the place the same owners render.
    assert!(handle("inside")
        .render_owner(&props(), &ctx(), "stable")
        .is_ok());
}
