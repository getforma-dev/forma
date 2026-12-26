//! Stands in for your sign-in: it believes the name in the cookie `visitor`, and the page gives a new visitor one.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};

use axum::extract::{FromRequestParts, Request};
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::{request::Parts, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::Response;
use forma_ag_ui::Owner;

/// Who somebody is. A thread is kept by this name, and its id is made of it: see `ThreadId::of`.
pub(crate) struct Visitor(pub(crate) String);

impl Visitor {
    fn of(headers: &HeaderMap) -> Option<Self> {
        let cookies = headers.get(COOKIE)?.to_str().ok()?;
        let mut cookies = cookies.split(';').map(str::trim);
        let name = cookies.find_map(|cookie| cookie.strip_prefix("visitor="))?;
        Some(Self(name.to_owned()))
    }
}

impl<S: Sync> FromRequestParts<S> for Visitor {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        Self::of(&parts.headers).ok_or(StatusCode::UNAUTHORIZED)
    }
}

impl Owner for Visitor {
    fn owner_key(&self) -> String {
        self.0.clone()
    }
}

/// Gives a visitor without a name one, for the page. A session id comes from your sign-in, and is random enough.
pub(crate) async fn sign_in(mut request: Request, next: Next) -> Response {
    if Visitor::of(request.headers()).is_some() {
        return next.run(request).await;
    }
    let name = format!(
        "visitor={:016x}",
        RandomState::new().build_hasher().finish()
    );
    let kept = format!("{name}; Path=/; HttpOnly; SameSite=Strict");
    let (Ok(name), Ok(kept)) = (name.parse(), kept.parse::<HeaderValue>()) else {
        return next.run(request).await;
    };
    request.headers_mut().insert(COOKIE, name);
    let mut response = next.run(request).await;
    response.headers_mut().append(SET_COOKIE, kept);
    response
}
