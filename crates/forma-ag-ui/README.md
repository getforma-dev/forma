# forma-ag-ui

The server side of AG-UI 1.0 for Axum: it reads a run request without trusting what the page sent, and writes an
agent's run as a stream of events that cannot go out of order. It calls no model and draws no screen: the agent is a
function of yours, and the screens are [`forma-a2ui`](../forma-a2ui/README.md).

**Experimental, and not published yet.** It implements AG-UI 1.0 from the text of the standard, with no vendor SDK,
and is tested against the suites that the standard publishes. Its names may still change. The page's side is
[`@getforma/ag-ui`](../../packages/ag-ui/README.md).

**If your agent draws into a page, start with [a conversation](../../docs/agent-ui/conversation.md)**: one trait of
`forma-a2ui`, which stands on this crate. Use this crate by itself for an agent that answers in words, for a job
with one run, and for a client that is no page.

## The smallest agent

```toml
[dependencies]
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["axum"] }
axum = "0.8"
tokio = { version = "1.37", features = ["macros", "net", "rt-multi-thread"] }
```

```rust
use axum::extract::FromRequestParts;
use axum::http::{request::Parts, StatusCode};
use axum::{routing::post, Router};
use forma_ag_ui::{MemoryThreadStore, Owner, Rejection, RunEndpoint, RunRequest, RunStream};

/// Your sign-in. Threads and limits are kept by what it gives as the key.
struct Session {
    user_id: String,
}

impl<S: Sync> FromRequestParts<S> for Session {
    type Rejection = StatusCode;

    async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        // Read your session here, and never a header that a page may set as it likes.
        Ok(Self { user_id: "ada".to_owned() })
    }
}

impl Owner for Session {
    fn owner_key(&self) -> String {
        self.user_id.clone()
    }
}

/// The agent: one request is one run, and its events are the response.
async fn agent(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    request
        .respond(|input, mut run| async move {
            let id = format!("{}/answer", input.run_id());
            if run.text(id, "Two changes went out today.").await.is_ok() {
                let _ = run.complete().await;
            }
        })
        .await
}

fn app() -> Router {
    let endpoint = RunEndpoint::new(MemoryThreadStore::new());
    Router::new().route("/agent", post(agent)).with_state(endpoint)
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
    axum::serve(listener, app()).await
}
```

Run it, and ask it as a page would:

```sh
curl -N http://127.0.0.1:3000/agent -H 'content-type: application/json' -H 'origin: http://127.0.0.1:3000' \
  -d '{"threadId":"t1","runId":"r1","state":{},"messages":[{"id":"m1","role":"user","content":"What is new?"}],"tools":[],"context":[],"forwardedProps":{}}'
```

```text
data: {"type":"RUN_STARTED","threadId":"t1","runId":"r1","protocolVersion":"1.0"}

data: {"type":"TEXT_MESSAGE_START","messageId":"r1/answer","role":"assistant"}

data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"r1/answer","delta":"Two changes went out today."}

data: {"type":"TEXT_MESSAGE_END","messageId":"r1/answer"}

data: {"type":"RUN_FINISHED","threadId":"t1","runId":"r1","outcome":{"type":"success"}}
```

Without the `origin` the answer is a 403: a request has to say that it comes from your own site. The thread `t1` now
has both sentences, in the store of the server. Of a request only what the person says now is taken, so a page cannot
write the history that your agent reads.

## What it has

| Feature | Names | What it is | Where it is explained |
|---|---|---|---|
| | `Run`, `RunIds`, `Sink`, `Sequencer` | A run: it writes the events of AG-UI 1.0, and an event that breaks an order rule is an error and is not sent. It needs only serde | [A run without the endpoint](../../docs/agent-ui/by-hand-server.md#a-run-without-the-endpoint-and-a-client-that-is-no-page) |
| | `types`, `schema`, `check`, `sse` | The events and the messages of the standard as types, from its schemas, and how they are written on the line | [The profile](../../docs/design/agent-ui/PROFILE.md) |
| | `parse_input`, `TrustPolicy`, `DefaultTrustPolicy`, `TrustedInput` | What of a request counts: nothing that you did not allow | [What counts of a request](../../docs/agent-ui/by-hand-server.md#what-counts-of-a-request) |
| | `ThreadStore`, `MemoryThreadStore`, `NoThreadStore`, `Thread` | A conversation as the server keeps it, by owner. A store over your database implements the trait | [Whose thread, and for how long](../../docs/agent-ui/security.md#whose-thread-and-for-how-long) |
| | `types::Interrupt`, `Answer`, `rfc3339` | A question that ends a run, and its answer in the next one | [Questions](../../docs/agent-ui/questions.md) |
| | `Audit`, `AuditSink`, `JsonLines` | The record of who approved what, which tools ran and what a run cost | [The record](../../docs/agent-ui/questions.md#the-record-who-approved-what) |
| | `Limits`, `RunBudget` | How much one owner may ask, and who is asked before a run that costs money | [What it may cost](../../docs/agent-ui/security.md#what-it-may-cost) |
| `axum` | `RunEndpoint`, `RunRequest`, `RunStream`, `Owner` | The endpoint: an extractor that checks a request, and the response that is its run | [The endpoint and its run](../../docs/agent-ui/by-hand-server.md#the-endpoint-and-its-run) |
| `testing` | `testing::TestPage` | A page for the tests of a handler, without a socket and without a browser | [Test such a handler](../../docs/agent-ui/by-hand-server.md#test-such-a-handler) |

[An agent without `Conversation`](../../docs/agent-ui/by-hand-server.md) goes through all of it by hand, and
[the guides](../../docs/agent-ui/README.md) begin at the beginning. Two examples run in a checkout:

| | |
|---|---|
| [`examples/run_server.rs`](examples/run_server.rs) | A route for each way a run can go: `cargo run -p forma-ag-ui --features axum --example run_server` |
| [`examples/run_server/agent.rs`](examples/run_server/agent.rs) | Its `POST /agent`: an endpoint that checks the request, keeps the conversation and knows who asks |

## Before the first release

Nothing is on crates.io yet, so depend on a commit that you name, as above.
[The quickstart](../../docs/agent-ui/quickstart.md#before-the-first-release) has the lines for a clone beside your
application, which name each crate by its path.

## License, and security

[MIT](LICENSE), as the rest of [the repository](https://github.com/getforma-dev/forma). To report a weakness, write to the
address in [the security policy](../../SECURITY.md), and open no public issue.
[The threat model](../../docs/design/agent-ui/SECURITY.md) says what the crate holds, and what it leaves to you.
