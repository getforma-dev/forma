//! A catalog document is one of the build's files, at the path its id names (FORMA-500). So an
//! application serves it at that address with the asset handler and one route.

use axum::body::{to_bytes, Body};
use axum::extract::Path;
use axum::http::{HeaderMap, Request, StatusCode, Uri};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use forma_server::assets::{load_manifest, serve_asset};
use rust_embed::Embed;
use tower::ServiceExt;

/// What `@getforma/build` writes for an application with `catalogs`: its shape is held by
/// `packages/build/tests/surface-catalogs.test.ts`.
#[derive(Embed)]
#[folder = "tests/fixtures/catalog-documents/"]
struct Dist;

/// The address and the file have the same path.
async fn document(uri: Uri, headers: HeaderMap) -> Response {
    let file = uri.path().trim_start_matches('/').to_owned();
    serve_asset::<Dist>(Path(file), headers).await
}

#[tokio::test]
async fn a_catalog_is_served_at_the_address_its_id_names() {
    let manifest = load_manifest::<Dist>().expect("a file in a folder is a valid asset");
    assert!(manifest
        .assets
        .contains_key("catalogs/notes/v1/catalog.json"));

    let app: Router = Router::new().route("/catalogs/{*path}", get(document));
    let fetch = |path: &str| {
        let request = Request::get(path).body(Body::empty()).expect("a request");
        app.clone().oneshot(request)
    };

    let response = fetch("/catalogs/notes/v1/catalog.json")
        .await
        .expect("a response");
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["content-type"], "application/json");
    assert_eq!(
        response.headers()["cache-control"],
        "public, max-age=0, must-revalidate"
    );
    let body = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("an asset body is in memory");
    let served: serde_json::Value = serde_json::from_slice(&body).expect("the document");
    assert_eq!(
        served["catalogId"],
        "https://example.com/catalogs/notes/v1/catalog.json"
    );

    let missing = fetch("/catalogs/notes/v2/catalog.json")
        .await
        .expect("a response");
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
}
