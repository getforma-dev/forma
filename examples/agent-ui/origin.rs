//! Which names the application answers to, as the starter has it in its `main.rs`.

use axum::extract::{Request, State};
use axum::http::uri::{Authority, Uri};
use axum::http::{header::HOST, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

/// Answers only to the names of this machine and to that of `origin`, so that no site can point a name of its own at this
/// machine and read what is here.
pub(crate) async fn known_host(State(origin): State<String>, request: Request, next: Next) -> Response {
    let origin: Option<Uri> = origin.parse().ok();
    let host = request.headers().get(HOST).and_then(|host| host.to_str().ok()?.parse::<Authority>().ok());
    let names = [Some("localhost"), Some("127.0.0.1"), Some("[::1]"), origin.as_ref().and_then(Uri::host)];
    if host.is_some_and(|host| names.contains(&Some(host.host()))) {
        return next.run(request).await;
    }
    StatusCode::FORBIDDEN.into_response()
}
