//! Stands in for your sign-in: it believes the value of the cookie `visitor`, and the page gives a new visitor one.

use axum::extract::{FromRequestParts, Request};
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::{request::Parts, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::Response;
use forma_ag_ui::Owner;
use ring::digest::{digest, SHA256};
use ring::rand::{SecureRandom, SystemRandom};

/// Who somebody is: an id that is made of the cookie's value, and not that value.
///
/// Whoever has the value is this visitor. The id goes further: a thread is kept by it, and the thread's own id, which
/// stands in the page and in the log, is a digest of it (`ThreadId::of`). So the id is a digest too, under a label of its
/// own, and nobody gets from it to the cookie. A sign-in with accounts has such an id already: that of the account.
pub(crate) struct Visitor(pub(crate) String);

impl Visitor {
    /// The visitor whose cookie has this value.
    pub(crate) fn with(value: &str) -> Self {
        let labelled = format!("visitor id\0{value}");
        Self(hex(digest(&SHA256, labelled.as_bytes()).as_ref()))
    }

    fn of(headers: &HeaderMap) -> Option<Self> {
        let cookies = headers.get(COOKIE)?.to_str().ok()?;
        let mut cookies = cookies.split(';').map(str::trim);
        let value = cookies.find_map(|cookie| cookie.strip_prefix("visitor="))?;
        Some(Self::with(value))
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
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

/// Gives a visitor without a cookie one, for the page: 128 random bits, which nobody guesses.
pub(crate) async fn sign_in(mut request: Request, next: Next) -> Response {
    if Visitor::of(request.headers()).is_some() {
        return next.run(request).await;
    }
    let mut value = [0; 16];
    if SystemRandom::new().fill(&mut value).is_err() {
        return next.run(request).await;
    }
    let cookie = format!("visitor={}", hex(&value));
    let kept = format!("{cookie}; Path=/; HttpOnly; SameSite=Strict");
    let (Ok(cookie), Ok(kept)) = (cookie.parse(), kept.parse::<HeaderValue>()) else {
        return next.run(request).await;
    };
    request.headers_mut().insert(COOKIE, cookie);
    let mut response = next.run(request).await;
    response.headers_mut().append(SET_COOKIE, kept);
    response
}
