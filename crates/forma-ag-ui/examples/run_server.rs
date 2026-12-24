//! A server with one route for each way a run can go.
//!
//! ```sh
//! cargo run -p forma-ag-ui --features axum --example run_server
//! ```
//!
//! It prints the address it listens on. `PORT` picks the port. The scenarios are
//! `POST /run/{scenario}` with an AG-UI `RunAgentInput` as the body, and
//! `POST /stop/{run id}` is the stop button. After `interrupt` and `expired`, the
//! next request of the thread has to answer the two interrupts in its `resume`.
//! Sent again, the answers are ignored and the scenario runs. These routes believe
//! every request.
//!
//! `POST /agent` is the endpoint to copy: it checks the request, keeps the
//! conversation, and knows who is asking.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

use axum::body::Bytes;
use axum::extract::{FromRequestParts, Path, State};
use axum::http::{
    header::{self, COOKIE},
    request::Parts,
    StatusCode,
};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::types::{
    AddOperation, Interrupt, JsonPatchOperation, ReplaceOperation, ResumeEntryStatus,
    RunAgentInput, Tool, ToolMessageContent, UserMessage, UserMessageContent,
};
use forma_ag_ui::{
    reads_as, result_reads_as, rfc3339, Answer, Canceller, ChannelError, ChannelSink,
    DefaultTrustPolicy, MemoryThreadStore, Owner, PendingInterrupts, Rejection, Resumed, Run,
    RunEndpoint, RunError, RunIds, RunRequest, RunStream, ThreadSink, ThreadSinkError,
    TrustedInput,
};
use serde::Deserialize;
use serde_json::{json, Value};

/// The runs a stop button can reach, by run id.
type Running = Arc<Mutex<BTreeMap<String, Canceller>>>;

/// What each thread waits on, by thread id. A real server keeps it with the thread.
type Pending = Arc<Mutex<BTreeMap<String, PendingInterrupts>>>;

#[derive(Clone, Default)]
struct Shared {
    running: Running,
    pending: Pending,
}

type Written = Result<(), RunError<ChannelError>>;

/// One for each way a run can go.
pub(crate) const SCENARIOS: [&str; 9] = [
    "text",
    "tool",
    "page-tool",
    "state",
    "activity",
    "interrupt",
    "expired",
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
        .with_state(Shared::default())
        .merge(agent_route())
}

async fn run(
    State(Shared { running, pending }): State<Shared>,
    Path(scenario): Path<String>,
    body: Bytes,
) -> Response {
    if !SCENARIOS.contains(&scenario.as_str()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    // `agent` below limits and distrusts the request. This one only parses it.
    let Ok(input) = serde_json::from_slice::<RunAgentInput>(&body) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    // Nothing runs, and no stream starts, before the thread has its answers.
    let resumed = lock(&pending)
        .entry(input.thread_id.clone())
        .or_default()
        .answer(
            input.resume.as_deref().unwrap_or_default(),
            SystemTime::now(),
        );
    let Resumed { answers, ignored } = match resumed {
        Ok(resumed) => resumed,
        Err(error) => {
            let body = json!({"error": error.to_string(), "code": error.code()}).to_string();
            let json = [(header::CONTENT_TYPE, "application/json")];
            return (StatusCode::CONFLICT, json, body).into_response();
        }
    };
    if !ignored.is_empty() {
        #[allow(clippy::print_stderr)] // a real server warns in its log
        {
            eprintln!("{scenario}: nothing was pending, so these answers are ignored: {ignored:?}");
        }
    }
    let run_id = input.run_id.clone();
    let done = Done(running.clone(), run_id.clone());
    // Held until the run is listed: a short one could end before that.
    let mut listed = lock(&running);
    let stream = RunStream::spawn(move |sink| async move {
        let _done = done;
        if let Err(error) = answer(&scenario, input, sink, answers, &pending).await {
            #[allow(clippy::print_stderr)] // the page has its RUN_ERROR, this is the log
            {
                eprintln!("{scenario}: {error}");
            }
        }
    });
    listed.insert(run_id, stream.canceller());
    stream.into_response()
}

async fn stop(State(shared): State<Shared>, Path(run_id): Path<String>) -> StatusCode {
    match lock(&shared.running).get(&run_id) {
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

fn lock<T>(shared: &Mutex<T>) -> MutexGuard<'_, T> {
    shared.lock().unwrap_or_else(PoisonError::into_inner)
}

async fn answer(
    scenario: &str,
    input: RunAgentInput,
    sink: ChannelSink,
    answers: Vec<Answer>,
    pending: &Pending,
) -> Written {
    let ids = RunIds::new(input.thread_id, input.run_id);
    let page_tools: Vec<String> = input
        .tools
        .into_iter()
        .flatten()
        .map(|tool| tool.name)
        .collect();
    let state = input.state.unwrap_or_else(|| json!({}));
    let run = Run::start(sink, ids.clone(), &page_tools, Some(state)).await?;
    if !answers.is_empty() {
        return resumed(run, answers).await;
    }
    match scenario {
        "text" => text(run).await,
        "tool" => tool(run).await,
        "page-tool" => page_tool(run).await,
        "state" => state_change(run).await,
        "activity" => activity(run).await,
        "interrupt" => interrupt(run, ids, pending, Duration::from_secs(600)).await,
        "expired" => interrupt(run, ids, pending, Duration::ZERO).await,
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

/// Asks before it deletes. The answers count for as long as `answerable`.
async fn interrupt(
    mut run: Run<ChannelSink>,
    ids: RunIds,
    pending: &Pending,
    answerable: Duration,
) -> Written {
    run.text("message-1", "This deletes two reports.").await?;
    let expires_at = rfc3339(SystemTime::now() + answerable);
    let ask = |report: &str| Interrupt {
        // An answer names only this id, so no other question of the thread may have it.
        id: format!("{}/{report}", ids.run_id),
        reason: "approval".to_owned(),
        message: Some(format!("Delete the {report} report?")),
        response_schema: Some(BTreeMap::from([
            ("type".to_owned(), json!("object")),
            (
                "properties".to_owned(),
                json!({"approved": {"type": "boolean"}}),
            ),
            ("required".to_owned(), json!(["approved"])),
        ])),
        expires_at: Some(expires_at.clone()),
        metadata: Some(BTreeMap::from([("report".to_owned(), json!(report))])),
        ..Default::default()
    };
    let (sink, asked) = run.interrupt(vec![ask("spring"), ask("autumn")]).await?;
    lock(pending).insert(ids.thread_id, asked);
    // The response ends here, so an answer to it finds the question.
    drop(sink);
    Ok(())
}

/// Goes on with the answers. What to delete comes from the interrupt this server
/// kept, and only an approval from the request.
async fn resumed(mut run: Run<ChannelSink>, answers: Vec<Answer>) -> Written {
    run.text_start("message-2").await?;
    for Answer { interrupt, entry } in answers {
        let report = interrupt.metadata.and_then(|it| it.get("report").cloned());
        let is_approved = entry.status == ResumeEntryStatus::Resolved
            && entry
                .payload
                .is_some_and(|it| it["approved"] == json!(true));
        let done = if is_approved { "Deleted" } else { "Kept" };
        let line = format!("{done} {}. ", report.unwrap_or_default());
        run.text_content("message-2", line).await?;
    }
    run.complete().await?;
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

/// The guarded endpoint. What it does not name here is not taken from a request.
fn agent_route() -> Router {
    let confirm = Tool {
        name: "confirm".to_owned(),
        description: "Asks the person a question".to_owned(),
        parameters: Some(json!({"type": "object", "properties": {"question": {"type": "string"}}})),
        ..Default::default()
    };
    let policy = DefaultTrustPolicy::new()
        .allow_state(reads_as::<Dashboard>)
        .allow_page_tool(confirm, result_reads_as::<Confirmed>);
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).policy(policy);
    Router::new()
        .route("/agent", post(agent))
        .with_state(endpoint)
}

/// The state a page may send.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Dashboard {
    #[allow(dead_code)] // read to check it
    period: String,
}

/// What the `confirm` tool of the page answers.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Confirmed {
    yes: bool,
}

/// Stands in for the sign-in of an application: two people, known by a cookie.
struct Session(&'static str);

impl<S: Sync> FromRequestParts<S> for Session {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        let cookies = parts
            .headers
            .get(COOKIE)
            .and_then(|text| text.to_str().ok());
        let cookies = cookies.unwrap_or_default().split(';').map(str::trim);
        cookies
            .filter_map(|cookie| match cookie {
                "session=demo-ada" => Some(Self("ada")),
                "session=demo-ben" => Some(Self("ben")),
                _ => None,
            })
            .next()
            .ok_or(StatusCode::UNAUTHORIZED)
    }
}

impl Owner for Session {
    fn owner_key(&self) -> String {
        self.0.to_owned()
    }
}

async fn agent(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    request
        .respond(|input, run| async move {
            if let Err(error) = reply(&input, run).await {
                #[allow(clippy::print_stderr)] // the page has its RUN_ERROR, this is the log
                {
                    eprintln!("agent: {error}");
                }
            }
        })
        .await
}

/// Asks the page to confirm when the person wants to send something, and says
/// what came back. Ids carry the run id, so the thread never sees one twice.
async fn reply(
    input: &TrustedInput,
    mut run: Run<ThreadSink>,
) -> Result<(), RunError<ThreadSinkError>> {
    let id = |what: &str| format!("{}/{what}", input.run_id());
    let mut page_tools = input.page_tools().iter();
    let can_confirm = page_tools.any(|tool| tool.name == "confirm");
    let text = match (input.results().first(), input.question()) {
        // Without its tool the page could not answer the call, now or later.
        (None, Some(question)) if asks_to_send(question) && !can_confirm => {
            "This page cannot confirm it, so it is not sent.".to_owned()
        }
        (None, Some(question)) if asks_to_send(question) => {
            let call = id("confirm");
            run.tool_call_start(&call, "confirm").await?;
            run.tool_call_args(&call, "{\"question\":\"Send it?\"}")
                .await?;
            run.tool_call_end(&call).await?;
            run.complete().await?;
            return Ok(());
        }
        (Some(result), _) => match &result.content {
            ToolMessageContent::String(text)
                if serde_json::from_str(text).is_ok_and(|answer: Confirmed| answer.yes) =>
            {
                "It is sent.".to_owned()
            }
            _ => "It is not sent.".to_owned(),
        },
        _ => format!("This conversation has {} messages.", input.history().len()),
    };
    run.text(id("answer"), text).await?;
    run.complete().await?;
    Ok(())
}

fn asks_to_send(message: &UserMessage) -> bool {
    matches!(&message.content, UserMessageContent::String(text) if text.contains("send"))
}
