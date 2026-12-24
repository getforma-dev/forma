//! A page and a server agree on a catalog by its id, also when one of them is newer than the other.

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{check_message, CapabilitiesError, Catalog, Scope, ServedCatalogs};
use serde_json::{json, Value};

const DAY: Duration = Duration::from_secs(86_400);

fn id(version: u32) -> String {
    format!("https://example.com/catalogs/notes/v{version}/catalog.json")
}

/// Version 1 has Note. Version 2 adds Memo.
fn catalog(version: u32) -> Arc<Catalog> {
    let component = |name: &str| {
        json!({
            "type": "object",
            "properties": { "component": { "const": name }, "text": { "type": "string" } },
            "required": ["component", "text"]
        })
    };
    let mut components = json!({ "Note": component("Note") });
    if version > 1 {
        components["Memo"] = component("Memo");
    }
    let document =
        json!({ "protocolVersion": "1.0", "catalogId": id(version), "components": components });
    Arc::new(Catalog::from_json(&document).expect("a sound catalog"))
}

fn page(ids: &[String]) -> Value {
    json!({ "1.0": { "supportedCatalogIds": ids } })
}

fn ids(agreed: &[Arc<Catalog>]) -> Vec<String> {
    agreed.iter().map(|each| each.id().to_owned()).collect()
}

fn refusal(served: &ServedCatalogs, capabilities: &Value) -> CapabilitiesError {
    served
        .agree(Some(capabilities), SystemTime::now())
        .expect_err("nothing in common")
}

#[test]
fn a_page_with_v1_and_v2_and_a_server_with_v1_agree_on_v1() {
    let server = ServedCatalogs::new(vec![catalog(1)]);
    let agreed = server
        .agree(Some(&page(&[id(2), id(1)])), SystemTime::now())
        .expect("both have version 1");
    assert_eq!(ids(&agreed), [id(1)]);
}

#[test]
fn an_older_page_keeps_working_after_the_server_gains_v2() {
    let released = SystemTime::UNIX_EPOCH + 20_000 * DAY;
    let window = released + 30 * DAY;
    let server = ServedCatalogs::new(vec![catalog(2)]).older(catalog(1), window);
    let cached = page(&[id(1)]);

    for now in [
        released,
        released + 29 * DAY,
        window - Duration::from_millis(1), // Windows tells time in steps of 100 nanoseconds
    ] {
        let agreed = server.agree(Some(&cached), now).expect("inside the window");
        assert_eq!(ids(&agreed), [id(1)]);

        // What the server then sends is held to the catalog of the page, not to its own newest.
        let scope = Scope::new(&agreed, Some(agreed[0].id()));
        let sent = |component: &str| {
            json!({ "version": "1.0", "updateComponents": { "surfaceId": "main",
                "components": [{ "id": "root", "component": component, "text": "Hello" }] } })
        };
        assert_eq!(check_message(&sent("Note"), &scope), []);
        assert_eq!(check_message(&sent("Memo"), &scope).len(), 1);
    }

    let ended = server
        .agree(Some(&cached), window)
        .expect_err("the window is over");
    assert_eq!(ended.code, ErrorCode::CatalogNotFound);
    assert_eq!(
        ended.to_string(),
        format!(
            "/1.0/supportedCatalogIds the page names {:?}, no longer served. This server draws with {:?}",
            id(1),
            id(2)
        )
    );
}

#[test]
fn the_page_decides_the_order_and_only_a_page_that_names_an_older_version_gets_it() {
    let now = SystemTime::now();
    let server = ServedCatalogs::new(vec![catalog(3), catalog(2)]).older(catalog(1), now + DAY);
    let agree = |capabilities: Option<&Value>| {
        ids(&server.agree(capabilities, now).expect("one in common"))
    };
    assert_eq!(
        agree(Some(&page(&[id(1), id(9), id(3), id(1)]))),
        [id(1), id(3)]
    );
    assert_eq!(agree(Some(&page(&[id(2), id(3)]))), [id(2), id(3)]);
    assert_eq!(agree(None), [id(3), id(2)]);
}

#[test]
fn nothing_in_common_is_the_standards_code_and_repeats_nothing_the_page_wrote() {
    let server = ServedCatalogs::new(vec![catalog(1)]);
    let own = format!("This server draws with {:?}", id(1));
    let error = refusal(&server, &page(&["\nforged line".to_owned(), id(2)]));
    assert_eq!(error.code, ErrorCode::CatalogNotFound);
    assert_eq!(
        error.message,
        format!("the page names 2 and this server has none of them. {own}")
    );
    assert_eq!(
        refusal(&server, &page(&[])).message,
        format!("the page names no catalog. {own}")
    );
    let empty = ServedCatalogs::default();
    assert!(refusal(&empty, &page(&[id(1)]))
        .message
        .ends_with("This server has no catalog"));
}

#[test]
fn malformed_capabilities_are_refused_where_they_are_wrong() {
    let server = ServedCatalogs::new(vec![catalog(1)]);
    let of = |own: Value| json!({ "1.0": own });
    let list = "/1.0/supportedCatalogIds";
    let cases = [
        (json!("not-an-object"), ""),
        (json!([]), ""),
        (Value::Null, ""),
        (of(json!([id(1)])), "/1.0"),
        (of(json!({})), list),
        (of(json!({ "supportedCatalogIds": id(1) })), list),
        (
            of(json!({ "supportedCatalogIds": [id(1), 1] })),
            "/1.0/supportedCatalogIds/1",
        ),
    ];
    for (capabilities, path) in cases {
        let error = refusal(&server, &capabilities);
        assert_eq!(
            (&error.code, error.path.as_str()),
            (&ErrorCode::CatalogError, path),
            "{capabilities}"
        );
    }
    // Well formed, and nothing in it for this version of the protocol.
    for capabilities in [
        json!({}),
        json!({ "0.9": { "supportedCatalogIds": [id(1)] } }),
    ] {
        let error = refusal(&server, &capabilities);
        assert_eq!(
            (&error.code, error.path.as_str()),
            (&ErrorCode::ValidationFailed, "/1.0"),
            "{capabilities}"
        );
    }
    let inline =
        |catalogs: Value| of(json!({ "supportedCatalogIds": [id(1)], "inlineCatalogs": catalogs }));
    let error = refusal(&server, &inline(json!({})));
    assert_eq!(
        (&error.code, error.path.as_str()),
        (&ErrorCode::CatalogError, "/1.0/inlineCatalogs")
    );
    // What a page describes itself is not read, whatever it is.
    let agreed = server.agree(
        Some(&inline(json!([1, { "catalogId": id(2) }]))),
        SystemTime::now(),
    );
    assert_eq!(ids(&agreed.expect("version 1")), [id(1)]);
}
