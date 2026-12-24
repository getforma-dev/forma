//! A server with one route for each way a run can go.
//!
//! ```sh
//! cargo run -p forma-ag-ui --features axum --example run_server
//! ```
//!
//! It prints the address it listens on. `PORT` picks the port. The scenarios are
//! `POST /run/{scenario}` with an AG-UI `RunAgentInput` as the body, and
//! `POST /stop/{run id}` is the stop button.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::types::{
    AddOperation, JsonPatchOperation, ReplaceOperation, RunAgentInput, RunFinishedOutcome,
};
use forma_ag_ui::{Canceller, ChannelError, ChannelSink, Run, RunError, RunIds, RunStream};
use serde_json::{json, Value};

/// The runs a stop button can reach, by run id.
type Running = Arc<Mutex<BTreeMap<String, Canceller>>>;

type Written = Result<(), RunError<ChannelError>>;

/// One for each way a run can go.
pub(crate) const SCENARIOS: [&str; 8] = [
    "text",
    "tool",
    "page-tool",
    "state",
    "activity",
    "interrupt",
    "error",
    "cancel",
];

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let port = std::env::var("PORT").unwrap_or_else(|_| "0".to_owned());
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}")).await?;
    #[allow(clippy::print_stdout)] // the caller reads the address here
    {
        println!("listening on http://{}", listener.local_addr()?);
    }
    axum::serve(listener, app()).await
}

pub(crate) fn app() -> Router {
    Router::new()
        .route("/run/{scenario}", post(run))
        .route("/stop/{run_id}", post(stop))
        .with_state(Running::default())
}

async fn run(
    State(running): State<Running>,
    Path(scenario): Path<String>,
    body: Bytes,
) -> Response {
    if !SCENARIOS.contains(&scenario.as_str()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    // A real endpoint limits and distrusts the request. This one only parses it.
    let Ok(input) = serde_json::from_slice::<RunAgentInput>(&body) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let run_id = input.run_id.clone();
    let done = Done(running.clone(), run_id.clone());
    // Held until the run is listed: a short one could end before that.
    let mut listed = lock(&running);
    let stream = RunStream::spawn(move |sink| async move {
        let _done = done;
        if let Err(error) = answer(&scenario, input, sink).await {
            #[allow(clippy::print_stderr)] // the page has its RUN_ERROR, this is the log
            {
                eprintln!("{scenario}: {error}");
            }
        }
    });
    listed.insert(run_id, stream.canceller());
    stream.into_response()
}

async fn stop(State(running): State<Running>, Path(run_id): Path<String>) -> StatusCode {
    match lock(&running).get(&run_id) {
        Some(canceller) => {
            canceller.cancel();
            StatusCode::NO_CONTENT
        }
        None => StatusCode::NOT_FOUND,
    }
}

/// Forgets a run when its work ends, however it ends.
struct Done(Running, String);

impl Drop for Done {
    fn drop(&mut self) {
        lock(&self.0).remove(&self.1);
    }
}

fn lock(running: &Running) -> std::sync::MutexGuard<'_, BTreeMap<String, Canceller>> {
    running.lock().unwrap_or_else(PoisonError::into_inner)
}

async fn answer(scenario: &str, input: RunAgentInput, sink: ChannelSink) -> Written {
    let ids = RunIds::new(input.thread_id, input.run_id);
    let page_tools: Vec<String> = input
        .tools
        .into_iter()
        .flatten()
        .map(|tool| tool.name)
        .collect();
    let state = input.state.unwrap_or_else(|| json!({}));
    let run = Run::start(sink, ids, &page_tools, Some(state)).await?;
    match scenario {
        "text" => text(run).await,
        "tool" => tool(run).await,
        "page-tool" => page_tool(run).await,
        "state" => state_change(run).await,
        "activity" => activity(run).await,
        "interrupt" => interrupt(run).await,
        "error" => error(run).await,
        _ => cancel(run).await,
    }
}

async fn text(mut run: Run<ChannelSink>) -> Written {
    run.step_start("answering").await?;
    run.text_start("message-1").await?;
    for word in ["Two ", "changes ", "went ", "out ", "today."] {
        run.text_content("message-1", word).await?;
    }
    run.text_end("message-1").await?;
    run.step_finish("answering").await?;
    run.complete().await?;
    Ok(())
}

/// The server runs this tool, so it answers the call.
async fn tool(mut run: Run<ChannelSink>) -> Written {
    run.tool_call_start("call-1", "count_changes").await?;
    run.tool_call_args("call-1", "{\"since\":").await?;
    run.tool_call_args("call-1", "\"today\"}").await?;
    run.tool_call_end("call-1").await?;
    run.tool_call_result("result-1", "call-1", "2").await?;
    run.text("message-1", "Two changes went out today.").await?;
    run.complete().await?;
    Ok(())
}

/// The page runs this one. `complete` tells it which call waits.
async fn page_tool(mut run: Run<ChannelSink>) -> Written {
    run.tool_call_start("call-1", "confirm").await?;
    run.tool_call_args("call-1", "{\"question\":\"Send it?\"}")
        .await?;
    run.tool_call_end("call-1").await?;
    run.complete().await?;
    Ok(())
}

async fn state_change(mut run: Run<ChannelSink>) -> Written {
    run.state_snapshot(json!({"period": "week", "rows": []}))
        .await?;
    run.state_delta(vec![
        replace("/period", json!("day")),
        add("/rows/-", json!({"id": 1})),
    ])
    .await?;
    run.complete().await?;
    Ok(())
}

async fn activity(mut run: Run<ChannelSink>) -> Written {
    let content = BTreeMap::from([("found".to_owned(), json!(0))]);
    run.activity_snapshot("activity-1", "search", content)
        .await?;
    for found in 1..=3 {
        let patch = vec![replace("/found", json!(found))];
        run.activity_delta("activity-1", "search", patch).await?;
    }
    run.complete().await?;
    Ok(())
}

async fn interrupt(mut run: Run<ChannelSink>) -> Written {
    run.text("message-1", "This deletes two reports.").await?;
    let outcome = json!({
        "type": "interrupt",
        "interrupts": [{"id": "interrupt-1", "reason": "approval", "message": "Delete them?"}],
    });
    match serde_json::from_value::<RunFinishedOutcome>(outcome) {
        Ok(outcome) => run.finish(outcome).await?,
        Err(_) => {
            run.fail("The question could not be asked.", "NO_QUESTION")
                .await?
        }
    };
    Ok(())
}

/// A failure in the middle: the message stays as far as it came.
async fn error(mut run: Run<ChannelSink>) -> Written {
    run.text_start("message-1").await?;
    run.text_content("message-1", "Two changes").await?;
    run.fail("The report could not be finished.", "REPORT_FAILED")
        .await?;
    Ok(())
}

/// Waits in the middle of a message for the stop button, and gives up after a
/// second. Either way the message is closed and the run ends as cancelled.
async fn cancel(mut run: Run<ChannelSink>) -> Written {
    run.step_start("answering").await?;
    run.text_start("message-1").await?;
    run.text_content("message-1", "Two changes").await?;
    tokio::time::sleep(Duration::from_secs(1)).await;
    run.cancel().await?;
    Ok(())
}

fn add(path: &str, value: Value) -> JsonPatchOperation {
    JsonPatchOperation::Add(AddOperation {
        path: path.to_owned(),
        value,
        ..Default::default()
    })
}

fn replace(path: &str, value: Value) -> JsonPatchOperation {
    JsonPatchOperation::Replace(ReplaceOperation {
        path: path.to_owned(),
        value,
        ..Default::default()
    })
}
