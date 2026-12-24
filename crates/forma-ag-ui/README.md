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
run can go:

```sh
cargo run -p forma-ag-ui --features axum --example run_server
```

## Use it before the first release

Depend on a commit you name:

```toml
[dependencies]
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>" }
```
