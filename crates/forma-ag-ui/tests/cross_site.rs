//! Who may send a run request: a page of this site, judged by what the browser
//! says about it.

mod support;

use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, Request};
use forma_ag_ui::{MemoryThreadStore, RunEndpoint};
use support::http::{ask, events, refused, request, Server, Untouched};

fn strict() -> Server {
    Server::answering(RunEndpoint::new(MemoryThreadStore::new()))
}

/// Sends with these headers and no other that says where it comes from. A
/// refused request must not have had its body read.
async fn passes(server: &Server, uri: &str, headers: &[(&str, &str)]) -> bool {
    let set = |body: axum::body::Body| {
        let mut request = Request::post(uri).body(body).unwrap();
        let map: &mut HeaderMap = request.headers_mut();
        map.insert("content-type", HeaderValue::from_static("application/json"));
        map.insert("x-test-user", HeaderValue::from_static("ada"));
        for (name, value) in headers {
            let name: HeaderName = name.parse().unwrap();
            map.append(name, HeaderValue::from_bytes(value.as_bytes()).unwrap());
        }
        request
    };
    let response = server.send(set(ask("t", "hi").to_string().into())).await;
    if response.status() == 200 {
        events(response).await;
        return true;
    }
    refused(response, 403, "CROSS_SITE").await;
    let body = Untouched::default();
    refused(server.send(set(body.body())).await, 403, "CROSS_SITE").await;
    assert!(!body.was_read(), "{headers:?}");
    false
}

#[tokio::test]
async fn a_text_plain_form_post_is_refused_before_the_body_is_read() {
    let server = strict();
    let form = |content_type: &str, origin: &str, site: &str| {
        let body = Untouched::default();
        let mut request = request("ada", body.body());
        let headers = request.headers_mut();
        headers.insert("content-type", content_type.parse().unwrap());
        headers.insert("origin", origin.parse().unwrap());
        headers.insert("sec-fetch-site", site.parse().unwrap());
        (request, body)
    };
    let (request, body) = form("text/plain", "https://evil.example", "cross-site");
    refused(server.send(request).await, 403, "CROSS_SITE").await;
    assert!(!body.was_read());
    // Also from the site itself: only a script can send application/json.
    for content_type in [
        "text/plain",
        "text/plain; application/json",
        "application/x-www-form-urlencoded",
        "multipart/form-data; boundary=x",
        "application/jsonp",
        "",
    ] {
        let (request, body) = form(content_type, "https://app.example", "same-origin");
        refused(server.send(request).await, 415, "NOT_JSON").await;
        assert!(!body.was_read());
    }
    assert_eq!(server.runs(), 0);
    for content_type in ["application/json", "Application/JSON; charset=utf-8"] {
        let mut request = support::http::request("ada", ask("t", "hi").to_string());
        let value = content_type.parse().unwrap();
        request.headers_mut().insert("content-type", value);
        events(server.send(request).await).await;
    }
    assert_eq!(server.runs(), 2);
}

#[tokio::test]
async fn a_post_from_another_origin_is_refused() {
    let server = strict();
    let host = ("host", "app.example");
    for (from, passed) in [
        // Fetch metadata decides where the browser sends it.
        (
            vec![
                host,
                ("origin", "https://app.example"),
                ("sec-fetch-site", "same-origin"),
            ],
            true,
        ),
        (vec![host, ("sec-fetch-site", "same-origin")], true),
        // A page with `Referrer-Policy: no-referrer` hides its origin from itself.
        (
            vec![host, ("origin", "null"), ("sec-fetch-site", "same-origin")],
            true,
        ),
        // The proxy changed the host. The browser has compared the origins.
        (
            vec![
                ("host", "10.0.0.7:3000"),
                ("origin", "https://app.example"),
                ("sec-fetch-site", "same-origin"),
            ],
            true,
        ),
        (
            vec![
                host,
                ("origin", "https://evil.example"),
                ("sec-fetch-site", "cross-site"),
            ],
            false,
        ),
        (
            vec![
                host,
                ("origin", "https://pages.app.example"),
                ("sec-fetch-site", "same-site"),
            ],
            false,
        ),
        // Same host over plain http, sent to the https site.
        (
            vec![
                host,
                ("origin", "http://app.example"),
                ("sec-fetch-site", "cross-site"),
            ],
            false,
        ),
        // A sandboxed frame.
        (
            vec![host, ("origin", "null"), ("sec-fetch-site", "cross-site")],
            false,
        ),
        (
            vec![
                host,
                ("origin", "https://app.example"),
                ("sec-fetch-site", "none"),
            ],
            false,
        ),
        (
            vec![
                host,
                ("origin", "https://app.example"),
                ("sec-fetch-site", "Same-Origin"),
            ],
            false,
        ),
        (
            vec![
                host,
                ("origin", "https://app.example"),
                ("sec-fetch-site", ""),
            ],
            false,
        ),
        (
            vec![
                host,
                ("sec-fetch-site", "same-origin"),
                ("sec-fetch-site", "cross-site"),
            ],
            false,
        ),
        // An older browser, or a page without TLS: the origin and the host.
        (vec![host, ("origin", "https://app.example")], true),
        (vec![host, ("origin", "https://APP.example:443")], true),
        (
            vec![
                ("host", "app.example:443"),
                ("origin", "https://app.example"),
            ],
            true,
        ),
        (
            vec![("host", "app.example:80"), ("origin", "http://app.example")],
            true,
        ),
        (
            vec![
                ("host", "localhost:3000"),
                ("origin", "http://localhost:3000"),
            ],
            true,
        ),
        (
            vec![("host", "[::1]:3000"), ("origin", "http://[::1]:3000")],
            true,
        ),
        (
            vec![
                ("host", "localhost:3000"),
                ("origin", "http://localhost:4000"),
            ],
            false,
        ),
        (
            vec![
                ("host", "app.example:443"),
                ("origin", "http://app.example"),
            ],
            false,
        ),
        (vec![host, ("origin", "https://app.example:8443")], false),
        (vec![host, ("origin", "https://evil.example")], false),
        (
            vec![host, ("origin", "https://app.example.evil.example")],
            false,
        ),
        (vec![host, ("origin", "https://evilapp.example")], false),
        (
            vec![host, ("origin", "https://app.example@evil.example")],
            false,
        ),
        (
            vec![host, ("origin", "https://evil.example@app.example")],
            false,
        ),
        (vec![host, ("origin", "https://app.example/x")], false),
        (vec![host, ("origin", "ftp://app.example")], false),
        (vec![host, ("origin", "app.example")], false),
        (vec![host, ("origin", "null")], false),
        (vec![("host", "null"), ("origin", "null")], false),
        (vec![host, ("origin", "")], false),
        (
            vec![
                host,
                ("origin", "https://app.example"),
                ("origin", "https://evil.example"),
            ],
            false,
        ),
        (vec![host, ("origin", "https://app.example\u{e9}")], false),
        (
            vec![
                host,
                ("host", "evil.example"),
                ("origin", "https://app.example"),
            ],
            false,
        ),
        (vec![("origin", "https://app.example")], false),
        // A proxy that says the request came over TLS rules out a page without.
        (
            vec![
                host,
                ("origin", "https://app.example"),
                ("x-forwarded-proto", "https"),
            ],
            true,
        ),
        (
            vec![
                host,
                ("origin", "http://app.example"),
                ("x-forwarded-proto", "http"),
            ],
            true,
        ),
        (
            vec![
                host,
                ("origin", "http://app.example"),
                ("x-forwarded-proto", "https"),
            ],
            false,
        ),
        (
            vec![
                host,
                ("origin", "http://app.example"),
                ("x-forwarded-proto", "https, http"),
            ],
            false,
        ),
        // Anyone can write this one, so it proves nothing.
        (
            vec![
                host,
                ("origin", "https://evil.example"),
                ("x-forwarded-host", "evil.example"),
            ],
            false,
        ),
    ] {
        assert_eq!(passes(&server, "/agent", &from).await, passed, "{from:?}");
    }
    // HTTP/2 has the host in the address.
    let from = |origin| [("origin", origin)];
    let uri = "https://app.example/agent";
    assert!(passes(&server, uri, &from("https://app.example")).await);
    assert!(!passes(&server, uri, &from("https://evil.example")).await);
    assert!(!passes(&server, uri, &from("http://app.example")).await);
}

#[tokio::test]
async fn a_post_with_neither_origin_nor_fetch_metadata_is_refused_by_default() {
    let host = [("host", "app.example")];
    assert!(!passes(&strict(), "/agent", &host).await);

    let open = RunEndpoint::new(MemoryThreadStore::new()).allow_requests_without_origin();
    let open = Server::answering(open);
    assert!(passes(&open, "/agent", &host).await);
    // It lets nothing in that says it comes from elsewhere.
    let from = [host[0], ("origin", "https://evil.example")];
    assert!(!passes(&open, "/agent", &from).await);
    let from = [host[0], ("sec-fetch-site", "cross-site")];
    assert!(!passes(&open, "/agent", &from).await);
}

#[tokio::test]
async fn an_origin_on_the_list_passes_and_no_other() {
    let endpoint = RunEndpoint::new(MemoryThreadStore::new())
        .allow_origin("https://admin.example")
        .allow_origin("*")
        .allow_origin("null")
        .allow_origin("https://*.example");
    let server = Server::answering(endpoint);
    let host = ("host", "10.0.0.7:3000");
    for (origin, site, passed) in [
        ("https://admin.example", "cross-site", true),
        ("https://admin.example:443", "same-site", true),
        ("http://admin.example", "cross-site", false),
        ("https://admin.example:444", "cross-site", false),
        ("https://other.example", "cross-site", false),
        ("null", "cross-site", false),
        ("*", "cross-site", false),
    ] {
        let from = [host, ("origin", origin), ("sec-fetch-site", site)];
        assert_eq!(passes(&server, "/agent", &from).await, passed, "{from:?}");
        let from = [host, ("origin", origin)];
        assert_eq!(passes(&server, "/agent", &from).await, passed, "{from:?}");
    }
}

#[tokio::test]
async fn no_cors_header_is_sent() {
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).allow_origin("https://admin.example");
    let server = Server::answering(endpoint);
    let mut seen = Vec::new();
    for (method, origin) in [
        (Method::POST, "https://admin.example"),
        (Method::POST, "https://evil.example"),
        (Method::OPTIONS, "https://admin.example"),
    ] {
        let mut request = request("ada", ask("t", "hi").to_string());
        *request.method_mut() = method;
        let headers = request.headers_mut();
        headers.insert("origin", origin.parse().unwrap());
        headers.insert("sec-fetch-site", HeaderValue::from_static("cross-site"));
        headers.insert(
            "access-control-request-method",
            HeaderValue::from_static("POST"),
        );
        let response = server.send(request).await;
        seen.push(response.status().as_u16());
        let cors = |name: &&HeaderName| name.as_str().starts_with("access-control-");
        assert_eq!(response.headers().keys().find(cors), None);
    }
    assert_eq!(seen, [200, 403, 405]);
}
