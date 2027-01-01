//! An endpoint of a test's own, and requests the way a browser sends them.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::{to_bytes, Body};
use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{request::Parts, Request, StatusCode};
use axum::response::Response;
use axum::routing::post;
use axum::Router;
use forma_ag_ui::{BoxFuture, TrustedInput};
use forma_ag_ui::{Owner, Rejection, Run, RunEndpoint, RunRequest, RunStream, ThreadSink};
use serde_json::{json, Value};
use tower::ServiceExt;

/// The owner, from a header a test sets.
#[derive(Debug, Clone)]
pub(crate) struct User(pub(crate) String);

impl<S: Sync> FromRequestParts<S> for User {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        let user = parts.headers.get("x-test-user");
        let user = user.and_then(|user| user.to_str().ok());
        Ok(Self(user.ok_or(StatusCode::UNAUTHORIZED)?.to_owned()))
    }
}

impl Owner for User {
    fn owner_key(&self) -> String {
        self.0.clone()
    }
}

type Work = Arc<dyn Fn(TrustedInput, Run<ThreadSink>) -> BoxFuture<'static, ()> + Send + Sync>;

/// A server whose agent is `work`. It writes down what each run was given.
#[derive(Clone)]
pub(crate) struct Server {
    router: Router,
    pub(crate) inputs: Arc<Mutex<Vec<TrustedInput>>>,
}

#[derive(Clone)]
struct Shared {
    endpoint: RunEndpoint,
    work: Work,
    inputs: Arc<Mutex<Vec<TrustedInput>>>,
}

impl FromRef<Shared> for RunEndpoint {
    fn from_ref(shared: &Shared) -> Self {
        shared.endpoint.clone()
    }
}

async fn agent(
    State(shared): State<Shared>,
    request: RunRequest<User>,
) -> Result<RunStream, Rejection> {
    let Shared { work, inputs, .. } = shared;
    request
        .respond(move |input, run| async move {
            inputs.lock().unwrap().push(input.clone());
            work(input, run).await;
        })
        .await
}

impl Server {
    pub(crate) fn new<W, F>(endpoint: RunEndpoint, work: W) -> Self
    where
        W: Fn(TrustedInput, Run<ThreadSink>) -> F + Send + Sync + 'static,
        F: std::future::Future<Output = ()> + Send + 'static,
    {
        let inputs = Arc::default();
        let shared = Shared {
            endpoint,
            work: Arc::new(move |input, run| Box::pin(work(input, run))),
            inputs: Arc::clone(&inputs),
        };
        let router = Router::new()
            .route("/agent", post(agent))
            .with_state(shared);
        Self { router, inputs }
    }

    /// The routes alone, for a page of the testing kit.
    pub(crate) fn into_router(self) -> Router {
        self.router
    }

    /// An agent that answers every request with one message.
    pub(crate) fn answering(endpoint: RunEndpoint) -> Self {
        Self::new(endpoint, |input, mut run| async move {
            let id = format!("answer-to-{}", input.run_id());
            run.text(id, "Two changes went out today.").await.unwrap();
            run.complete().await.unwrap();
        })
    }

    pub(crate) async fn send(&self, request: Request<Body>) -> Response {
        self.router.clone().oneshot(request).await.unwrap()
    }

    pub(crate) async fn post(&self, user: &str, input: &Value) -> Response {
        self.send(request(user, input.to_string())).await
    }

    /// Posts and reads the whole stream, which has to be a run.
    pub(crate) async fn run(&self, user: &str, input: &Value) -> Vec<Value> {
        events(self.post(user, input).await).await
    }

    pub(crate) fn last_input(&self) -> TrustedInput {
        self.inputs.lock().unwrap().last().expect("a run").clone()
    }

    /// How many runs reached the agent.
    pub(crate) fn runs(&self) -> usize {
        self.inputs.lock().unwrap().len()
    }
}

/// The request `@getforma/ag-ui` sends from a page of `https://app.example`.
pub(crate) fn request(user: &str, body: impl Into<Body>) -> Request<Body> {
    Request::post("/agent")
        .header("host", "app.example")
        .header("origin", "https://app.example")
        .header("sec-fetch-site", "same-origin")
        .header("content-type", "application/json")
        .header("accept", "text/event-stream")
        .header("x-test-user", user)
        .body(body.into())
        .unwrap()
}

/// A run input whose last message is a person's. Every call has new ids.
pub(crate) fn ask(thread_id: &str, text: &str) -> Value {
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    json!({
        "threadId": thread_id,
        "runId": format!("run-{n}"),
        "messages": [{"id": format!("user-{n}"), "role": "user", "content": text}],
    })
}

/// `input` with other members.
pub(crate) fn with(mut input: Value, members: Value) -> Value {
    for (name, value) in members.as_object().unwrap() {
        input[name] = value.clone();
    }
    input
}

/// The request of a page that was just opened: it asks for the thread alone.
pub(crate) fn replay(thread_id: &str) -> Value {
    with(
        ask(thread_id, ""),
        json!({"messages": [], "forwardedProps": {"forma": {"replay": {"version": 1}}}}),
    )
}

pub(crate) async fn events(response: Response) -> Vec<Value> {
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let text = std::str::from_utf8(&body).unwrap();
    assert_eq!(status, StatusCode::OK, "{text}");
    let events: Vec<Value> = text
        .split_terminator("\n\n")
        .filter_map(|block| block.strip_prefix("data: "))
        .map(|data| serde_json::from_str(data).unwrap())
        .collect();
    assert_eq!(events[0]["type"], "RUN_STARTED");
    events
}

/// Checks that a request was refused as every refusal is: a status, a small JSON
/// body with a sentence and a code, and no stream.
pub(crate) async fn refused(response: Response, status: u16, code: &str) {
    assert_eq!(response.headers()["content-type"], "application/json");
    assert_eq!(response.headers()["cache-control"], "no-store");
    let got = response.status();
    let body = to_bytes(response.into_body(), 1_000).await.unwrap();
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!((got.as_u16(), &body["code"]), (status, &json!(code)));
    assert!(body["error"]
        .as_str()
        .is_some_and(|text| text.ends_with('.')));
    assert_eq!(body.as_object().unwrap().len(), 2, "{body}");
}

/// What the custom event says was dropped, as `kind:name`.
pub(crate) fn dropped(events: &[Value]) -> Vec<String> {
    let named: Vec<_> = events
        .iter()
        .filter(|event| event["name"] == "forma.input.dropped")
        .collect();
    assert!(named.len() < 2, "one event a request");
    let Some(event) = named.first() else {
        return Vec::new();
    };
    assert_eq!(
        (&event["type"], &event["value"]["version"]),
        (&json!("CUSTOM"), &json!(1))
    );
    let text = |value: &Value| value.as_str().unwrap().to_owned();
    let names = event["value"]["dropped"].as_array().unwrap().iter();
    names
        .map(|item| {
            assert_eq!(item.as_object().unwrap().len(), 2, "{item}");
            format!("{}:{}", text(&item["kind"]), text(&item["name"]))
        })
        .collect()
}

/// The history a run was given, as `role:text`.
pub(crate) fn history(input: &TrustedInput) -> Vec<String> {
    input
        .history()
        .iter()
        .map(|entry| {
            let message = serde_json::to_value(&entry.message).unwrap();
            let content = &message["content"];
            let calls = message["toolCalls"].as_array().into_iter().flatten();
            let calls: String = calls
                .map(|call| format!("[{}]", call["function"]["name"].as_str().unwrap()))
                .collect();
            let text = match content {
                Value::String(text) => text.clone(),
                Value::Null => String::new(),
                parts => parts.to_string(),
            };
            format!("{}:{text}{calls}", message["role"].as_str().unwrap())
        })
        .collect()
}

/// A body that says whether anybody asked for it, and never ends.
#[derive(Clone, Default)]
pub(crate) struct Untouched(Arc<std::sync::atomic::AtomicBool>);

impl Untouched {
    pub(crate) fn body(&self) -> Body {
        Body::from_stream(self.clone())
    }

    pub(crate) fn was_read(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

impl futures_core::Stream for Untouched {
    type Item = Result<Vec<u8>, std::convert::Infallible>;

    fn poll_next(
        self: std::pin::Pin<&mut Self>,
        _: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.0.store(true, Ordering::SeqCst);
        std::task::Poll::Pending
    }
}
