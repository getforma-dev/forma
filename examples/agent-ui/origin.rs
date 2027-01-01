//! Which names the application answers to, as the starter has it in its `main.rs`.

use axum::extract::{Request, State};
use axum::http::uri::{Authority, Uri};
use axum::http::{header::HOST, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};

/// The origin of a server that listens at this address without TLS, as a browser writes it: without the port that
/// `http` has by itself. `Setup::origin` takes no other spelling, because the page compares it with its own.
pub(crate) fn of(address: std::net::SocketAddr) -> String {
    let origin = format!("http://{address}");
    origin.strip_suffix(":80").unwrap_or(&origin).to_owned()
}

/// Answers only to the names of this machine and to that of `origin`, so that no site can point a name of its own at this
/// machine and read what is here.
pub(crate) async fn known_host(State(origin): State<String>, request: Request, next: Next) -> Response {
    let is_here = |name: &str| ["localhost", "127.0.0.1", "[::1]"].contains(&name);
    let uri: Uri = origin.parse().unwrap_or_default();
    let own = uri.host().unwrap_or_default();
    let host = request.headers().get(HOST).and_then(|host| host.to_str().ok()?.parse::<Authority>().ok());
    match host.as_ref().map(Authority::host) {
        Some(name) if name == own || is_here(name) && !is_here(own) => next.run(request).await,
        // `localhost` beside `127.0.0.1`. A page has one address: at another one it would draw its screen twice.
        Some(name) if is_here(name) => Redirect::temporary(&format!("{origin}{}", request.uri())).into_response(),
        _ => StatusCode::FORBIDDEN.into_response(),
    }
}
