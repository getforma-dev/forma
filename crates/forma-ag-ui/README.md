# forma-ag-ui

The server side of AG-UI 1.0 for Axum: it writes an agent's run as a stream of
events, and it reads a run request without trusting what the browser sent.

**Experimental and unpublished.** The browser side is
[`@getforma/ag-ui`](../../packages/ag-ui/README.md).

```rust
async fn agent() -> impl IntoResponse {
    RunStream::spawn(|sink| async move {
        if let Err(error) = answer(sink).await {
            eprintln!("{error}"); // for your log: the page has its RUN_ERROR
        }
    })
}

async fn answer(sink: ChannelSink) -> Result<(), RunError<ChannelError>> {
    let mut run = Run::start(sink, RunIds::new("thread-1", "run-1"), &[], None).await?;
    run.text_start("message-1").await?;
    run.text_content("message-1", "Two changes went out today.").await?;
    run.complete().await?; // closes what is open
    Ok(())
}
```

- An event that breaks an order rule of the standard is an error that names the
  rule. It is not sent, and the run goes on.
- A run that is dropped, by `?`, a panic or a stop, still ends its stream.
- The work stops when the page goes away, when it reads nothing for 30 seconds,
  and when a `Canceller` says so.
- The response closes with the run. What the work does after that, such as saving
  the thread, goes on without the page.
- The run types need only serde. `RunStream` is behind the `axum` feature.

## Ask before you act

```rust
let (sink, pending) = run
    .interrupt(vec![Interrupt {
        id: new_id(), // never used before on this thread
        reason: "approval".into(),
        message: Some("Delete the spring report?".into()),
        expires_at: Some(rfc3339(SystemTime::now() + Duration::from_secs(600))),
        ..Default::default()
    }])
    .await?;
threads.keep(&thread_id, pending); // before the response ends
drop(sink);
```

Every later request of the thread goes through `pending.answer(&resume, now)`, under the thread's
lock. It gives each interrupt as you kept it, with its entry, or the reason to refuse the request:
one is left out, unknown, answered twice or expired. A refusal changes nothing, and an answer counts
once. The payload is what the page sent. It is not checked against the response schema.

A page can miss what the server did, because a connection was lost or a run failed:

- **It missed that its answer arrived**, and sends it again. Nothing is pending any more, so the entries
  come back in `ignored` and approve nothing. Write a warning to your log and go on with the run.
- **It missed the question**, so every request it sends is refused. Start a run and ask again, with
  `run.interrupt(pending.interrupts().to_vec())`, and keep what that returns.

## Run the example

[`examples/run_server.rs`](examples/run_server.rs) has a route for each way a
run can go, and `/agent`, which checks its requests:

```sh
cargo run -p forma-ag-ui --features axum --example run_server
```

## Requests

`RunRequest` is an Axum extractor that checks a request before anything runs.
What it does not know to be safe, it drops or refuses.

```rust
async fn agent(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    request
        .respond(|input, run| async move {
            if let Err(error) = answer(input, run).await {
                eprintln!("{error}");
            }
        })
        .await
}

let app = Router::new()
    .route("/agent", post(agent))
    .with_state(RunEndpoint::new(MemoryThreadStore::new()));
```

`Session` is your own sign-in: an extractor that also implements `Owner`. Without
one the handler does not compile, because threads and limits are kept by owner.
Your sign-in needs more in the router's state than the endpoint, such as a
database. Then say where the endpoint is in it:

```rust
#[derive(Clone)]
struct App { agent: RunEndpoint, database: Database }

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.agent.clone()
    }
}
```

| Of a request | What happens |
|---|---|
| From another site, or without a sign of where it comes from | Refused before the body is read |
| The person's new message | Taken, with new ones right in front of it: the request that first had them was refused |
| Any other message | Dropped. The history comes from your `ThreadStore` |
| State | Refused until you `allow_state` with a check |
| Tools, context, `forwardedProps` | Dropped until you allow each one by name |
| The result of a tool the page ran | Taken once, for a call this server made and waits for, if it passes the check you gave with the tool. One that does not refuses the request, or is dropped if a question follows it |
| More than 2 MiB, 60 requests a minute, 4 open runs, or 1 on a thread | Refused |

- Loosening is a call that says so: `DefaultTrustPolicy::new().allow_context("time zone")`.
- The custom event `forma.input.dropped` names what was dropped, never its content.
- A refusal is an HTTP error with `{"error": "…", "code": "…"}`, never a stream.
- `RunRequest::respond` saves the conversation. What the page wrote is marked
  `Origin::Page`: give it to a model as data, not as instructions.
- Call a page tool only if `input.page_tools()` has it. No other one can be answered.

It does not sign anyone in, decide who may do what, or know what a run costs. The
limits count in one process, and `MemoryThreadStore` loses its threads on a restart.
Behind several servers, limit at the proxy, ask your ledger in a `RunBudget`, and
write a `ThreadStore` over your database, which logs its own failures. If you give
each visitor a key, limit how many you give: `MemoryThreadStore` has room for 256 MiB
and lets the threads of the largest owner go first. Behind a proxy that changes the `Host`
header, name your public origin with `RunEndpoint::allow_origin`.

## Use it before the first release

Depend on a commit you name:

```toml
[dependencies]
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>" }
```
