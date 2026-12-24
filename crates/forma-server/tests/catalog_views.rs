//! A server finds the compiled views of its A2UI catalogs through the build's manifest and nothing else: the modules by
//! the component's name, each checked by its digest, and the catalog's notes for the server beside them (FORMA-570).
//!
//! `fixtures/catalog-views` is what `@getforma/build` writes for the example catalog in `packages/a2ui/tests/fixtures/reports`.
//! `packages/build/tests/catalog-views.test.ts` holds it to that, and writes it again with `FORMA_WRITE_FIXTURE=1`.

use std::borrow::Cow;
use std::collections::BTreeMap;

use base64::{engine::general_purpose::STANDARD, Engine};
use forma_ir::IrModule;
use forma_server::AssetManifest;
use ring::digest::{digest, SHA384};
use rust_embed::Embed;
use serde_json::Value;

#[derive(Embed)]
#[folder = "tests/fixtures/catalog-views/"]
struct Dist;

const REPORTS: &str = "https://example.com/catalogs/reports/v1/catalog.json";
const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

type Bytes = Cow<'static, [u8]>;

fn embedded(file: &str) -> Bytes {
    Dist::get(file)
        .unwrap_or_else(|| panic!("{file} is not embedded"))
        .data
}

fn text(file: &str) -> String {
    String::from_utf8(embedded(file).into_owned()).expect("text")
}

/// The modules and the notes of one catalog, as the manifest names them. `read` gives the bytes of a file.
///
/// It stands in for `views` of `forma-a2ui`, which FORMA-512 brings: the digests are checked here and in no product code
/// yet, so these tests show that the manifest has what such a check needs. Then they call `views`.
fn load(
    id: &str,
    read: impl Fn(&str) -> Bytes,
) -> Result<(BTreeMap<String, IrModule>, Value), String> {
    let manifest = text("manifest.json");
    // The reader of every server since 3.0 takes a manifest with this member, and a file that no route names.
    let assets = AssetManifest::from_json(&manifest)?.assets;
    let manifest: Value = serde_json::from_str(&manifest).map_err(|error| error.to_string())?;
    let catalog = &manifest["catalogs"][id];
    let views = catalog["views"].as_object().ok_or("no such catalog")?;
    let mut modules = BTreeMap::new();
    for (name, file) in views {
        let file = file.as_str().ok_or("a view without a file")?;
        let listed = assets
            .get(file)
            .ok_or_else(|| format!("{file} is not listed"))?;
        let bytes = read(file);
        let built = format!("sha384-{}", STANDARD.encode(digest(&SHA384, &bytes)));
        if built != listed.integrity {
            return Err(format!("{file} is not the file that was built"));
        }
        let module = IrModule::parse(&bytes).map_err(|error| format!("{file}: {error}"))?;
        modules.insert(name.clone(), module);
    }
    Ok((modules, catalog["server"].clone()))
}

#[test]
fn an_applications_catalog_and_the_basic_catalog_load_from_the_manifest_alone() {
    let (modules, server) = load(REPORTS, embedded).expect("the application's catalog");
    // The document is a file of the output too, at the path of its id.
    let document: Value =
        serde_json::from_str(&text("catalogs/reports/v1/catalog.json")).expect("the document");
    assert_eq!(document["catalogId"], REPORTS);
    let components = document["components"].as_object().expect("components");
    assert_eq!(components.len(), 3);
    for name in components.keys() {
        // It has a module, or the notes leave it to the page.
        let is_for_the_page = server[name]["browserOnly"] == true;
        assert_ne!(modules.contains_key(name), is_for_the_page, "{name}");
    }
    assert!(modules.keys().eq(["PeriodPicker", "SummaryTable"]));
    assert_eq!(server["SummaryTable"]["keys"]["rows"], "id");

    let (modules, server) = load(BASIC, embedded).expect("the Basic Catalog");
    assert_eq!(modules.len(), 18);
    assert!(modules.contains_key("Text"));
    assert_eq!(server["Tabs"]["state"]["open"], "0");
}

#[test]
fn a_view_that_is_not_the_one_that_was_built_is_refused() {
    let changed = |file: &str| {
        let mut bytes = embedded(file).into_owned();
        if file.starts_with("Text.") {
            *bytes.last_mut().expect("a module has bytes") ^= 1;
        }
        Cow::Owned(bytes)
    };
    let refusal = load(BASIC, changed).expect_err("one byte is another");
    assert!(
        refusal.starts_with("Text.") && refusal.ends_with(".ir is not the file that was built"),
        "{refusal}"
    );
    // The other catalog has no part in it.
    assert!(load(REPORTS, changed).is_ok());
}
