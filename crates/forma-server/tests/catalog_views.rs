//! What a server needs of the build's manifest to find the compiled views of its A2UI catalogs (FORMA-570), as far as
//! it is this crate's: the reader takes a manifest with the member `catalogs`, every view is a file of `assets` with
//! its digest, and none of it changes what an application builds by hand.
//!
//! The views themselves are read by `forma_a2ui::server::views`, which holds each file to its digest:
//! `crates/forma-a2ui/tests/server.rs` has those tests, on this fixture. This crate cannot call it, because no
//! coordinated crate depends on one of the experimental line.
//!
//! `fixtures/catalog-views` is what `@getforma/build` writes for the example catalog in `packages/a2ui/tests/fixtures/reports`.
//! `packages/build/tests/catalog-views.test.ts` holds it to that, and writes it again with `FORMA_WRITE_FIXTURE=1`.

use std::collections::HashMap;

use base64::{engine::general_purpose::STANDARD, Engine};
use forma_server::{assets, AssetManifest, AssetMetadata, RouteAssets};
use ring::digest::{digest, SHA384};
use rust_embed::Embed;
use serde_json::Value;

#[derive(Embed)]
#[folder = "tests/fixtures/catalog-views/"]
struct Dist;

const REPORTS: &str = "https://example.com/catalogs/reports/v1/catalog.json";
const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

#[test]
fn a_manifest_with_catalogs_is_read_and_lists_every_view_with_the_digest_of_its_file() {
    let text = assets::asset::<Dist>("manifest.json").expect("the manifest");
    // The reader of every server since 3.0 takes a manifest with this member, and a file that no route names.
    let manifest = AssetManifest::from_json(&text).expect("a manifest that the reader takes");
    assert!(manifest.routes.is_empty());
    let whole: Value = serde_json::from_str(&text).expect("JSON");
    let catalogs = whole["catalogs"].as_object().expect("catalogs");
    assert!(catalogs.keys().eq([BASIC, REPORTS]));
    let mut views = 0;
    for catalog in catalogs.values() {
        for (name, file) in catalog["views"].as_object().expect("views") {
            let file = file.as_str().expect("a file");
            let listed = manifest
                .assets
                .get(file)
                .unwrap_or_else(|| panic!("{file}"));
            let bytes = assets::asset_bytes::<Dist>(file).unwrap_or_else(|| panic!("{file}"));
            let built = format!("sha384-{}", STANDARD.encode(digest(&SHA384, &bytes)));
            assert_eq!(listed.integrity, built, "{name}");
            views += 1;
        }
    }
    assert_eq!(views, 20);
}

/// `AssetManifest` is a public struct that an application may build by hand, so it gained no member for the
/// catalogs: one more would break every such literal. This one names each member the struct has had since 3.0, and
/// compiles only as long as there is no other.
#[test]
fn a_manifest_that_an_application_builds_by_hand_has_the_members_it_had() {
    let manifest = AssetManifest {
        version: 2,
        writer: "3.0.0".into(),
        app: "shop".into(),
        build: "by-hand".into(),
        aliases: HashMap::new(),
        assets: HashMap::<String, AssetMetadata>::new(),
        routes: HashMap::<String, RouteAssets>::new(),
    };
    assert_eq!(manifest.validate(), Ok(()));
}
