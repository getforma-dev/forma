//! What this server says about itself as an agent, and what it reads of a page.

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use forma_a2ui::schema::{AGENT_CAPABILITIES, SCHEMA};
use forma_a2ui::table::check;
use forma_a2ui::types::ErrorCode;
use forma_a2ui::{read_renderer_capabilities, Catalog, ServedCatalogs};
use serde_json::json;

fn catalog(id: &str) -> Arc<Catalog> {
    let document = json!({ "protocolVersion": "1.0", "catalogId": id, "components": {} });
    Arc::new(Catalog::from_json(&document).expect("a sound catalog"))
}

#[test]
fn the_agent_declares_that_it_accepts_no_inline_catalog() {
    let now = SystemTime::now();
    let window = now + Duration::from_secs(60);
    let served = ServedCatalogs::new(vec![catalog("urn:v2"), catalog("urn:other")])
        .older(catalog("urn:v1"), window)
        .older(catalog("urn:v0"), now);

    let declared = json!(served.agent_capabilities(now));
    assert_eq!(check(SCHEMA, AGENT_CAPABILITIES, &declared), []);
    let ids = json!(["urn:v2", "urn:other", "urn:v1"]);
    assert_eq!(
        declared,
        json!({ "1.0": { "supportedCatalogIds": ids, "acceptsInlineCatalogs": false } })
    );
    let later = json!(served.agent_capabilities(window));
    assert_eq!(
        later["1.0"]["supportedCatalogIds"],
        json!(["urn:v2", "urn:other"])
    );
}

/// The reader is strict where `ServedCatalogs::agree` serves a newer page.
#[test]
fn a_catalog_that_a_page_describes_is_not_handed_on() {
    let inline = json!([{ "catalogId": "urn:page", "components": { "Marquee": {} } }]);
    let own = json!({ "supportedCatalogIds": ["urn:v2"], "inlineCatalogs": inline });
    let metadata = json!({ "a2uiRendererCapabilities": { "1.0": own, "2.0": { "new": true } } });
    let read = read_renderer_capabilities(&metadata).expect("it is well formed");
    assert_eq!(
        json!(read),
        json!({ "1.0": { "supportedCatalogIds": ["urn:v2"] } })
    );

    let mut newer = metadata;
    newer["a2uiRendererCapabilities"]["1.0"]["maxSurfaces"] = json!(4);
    let error = read_renderer_capabilities(&newer).expect_err("the standard has no such property");
    assert_eq!(
        (error.code, error.path.as_str()),
        (ErrorCode::CatalogError, "/1.0")
    );
    let served = ServedCatalogs::new(vec![catalog("urn:v2")]);
    let agreed = served.agree(Some(&newer["a2uiRendererCapabilities"]), SystemTime::now());
    assert_eq!(agreed.expect("both have it")[0].id(), "urn:v2");
}
