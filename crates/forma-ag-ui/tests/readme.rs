//! Every Rust snippet of the README, compiled. A snippet stands here word for
//! word, so a change on one side needs the same change on the other.
#![allow(dead_code, clippy::print_stderr)]

use std::time::{Duration, SystemTime};

use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{request::Parts, StatusCode};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::types::{Interrupt, ResumeEntryStatus, Tool};
use forma_ag_ui::{
    result_reads_as, rfc3339, Answer, ChannelError, ChannelSink, DefaultTrustPolicy,
    MemoryThreadStore, Owner, Rejection, Run, RunEndpoint, RunError, RunIds, RunRequest, RunStream,
    ThreadSink, ThreadSinkError, TrustedInput,
};
use serde::Deserialize;
use serde_json::json;

#[derive(Clone, Default)]
struct Database;

impl Database {
    async fn delete_report(&self, _approval: &str, _report: &str) {}
}

struct Session {
    user_id: String,
}

impl<S: Sync> FromRequestParts<S> for Session {
    type Rejection = StatusCode;
    async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        Err(StatusCode::UNAUTHORIZED)
    }
}

impl Owner for Session {
    fn owner_key(&self) -> String {
        self.user_id.clone()
    }
}

#[derive(Clone)]
struct App {
    agent: RunEndpoint,
    database: Database,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.agent.clone()
    }
}

async fn agent(
    State(app): State<App>,
    request: RunRequest<Session>,
) -> Result<RunStream, Rejection> {
    request
        .respond(|input, run| async move {
            if let Err(error) = reply(input, run, &app.database).await {
                eprintln!("{error}"); // for your log: the page has its RUN_ERROR
            }
        })
        .await
}

fn router(database: Database) -> Router {
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).policy(policy());
    Router::new().route("/agent", post(agent)).with_state(App {
        agent: endpoint,
        database,
    })
}

/// What the page's `book` tool gives back.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Booked {
    seat: String,
}

fn policy() -> DefaultTrustPolicy {
    let book = Tool {
        name: "book".into(),
        description: "Books seats in the page".into(),
        parameters: Some(json!({
            "type": "object",
            "properties": {"seats": {"type": "integer"}},
            "required": ["seats"],
        })),
        ..Default::default()
    };
    DefaultTrustPolicy::new().allow_page_tool(book, result_reads_as::<Booked>)
}

async fn reply(
    input: TrustedInput,
    mut run: Run<ThreadSink>,
    database: &Database,
) -> Result<(), RunError<ThreadSinkError>> {
    // A new id for everything this run adds to the thread.
    let id = |what: &str| format!("{}/{what}", input.run_id());

    // 1. The person has decided.
    for answer in input.answers().iter().chain(input.repeated_answers()) {
        if let Some(report) = approved(answer) {
            database.delete_report(&answer.interrupt.id, report).await;
        }
    }
    if input.answers().len() + input.repeated_answers().len() > 0 {
        run.text(id("done"), "That is settled.").await?;
        run.complete().await?;
        return Ok(());
    }

    // 2. The page has run its tool.
    if let Some(result) = input.results().first() {
        let text = match &result.error {
            Some(_) => "Then nothing is booked.",
            None => "Your seats are booked.",
        };
        run.text(id("booked"), text).await?;
        run.complete().await?;
        return Ok(());
    }

    // 3. The person says something. Your model decides what follows.
    match your_model(&input).await {
        Next::Say(text) => run.text(id("answer"), text).await?,
        Next::Book(seats) if input.page_tools().iter().any(|tool| tool.name == "book") => {
            let call = id("book");
            run.tool_call_start(&call, "book").await?;
            run.tool_call_args(&call, json!({"seats": seats}).to_string())
                .await?;
        }
        Next::Book(_) => run.text(id("answer"), "This page cannot book.").await?,
        Next::Delete(report) => {
            run.interrupt(vec![question(new_id(), &report)]).await?;
            return Ok(());
        }
    }
    run.complete().await?; // closes what is open, and names the calls the page has to answer
    Ok(())
}

fn question(id: String, report: &str) -> Interrupt {
    Interrupt {
        id,
        reason: "approval".into(),
        message: Some(format!("Delete the {report} report?")),
        expires_at: Some(rfc3339(SystemTime::now() + Duration::from_secs(600))),
        metadata: Some([("report".into(), json!(report))].into()),
        ..Default::default()
    }
}

/// The report to delete, from the question this server kept. Only the yes comes from the page.
fn approved(answer: &Answer) -> Option<&str> {
    let said = answer.entry.payload.as_ref();
    let is_yes = answer.entry.status == ResumeEntryStatus::Resolved
        && said.is_some_and(|payload| payload["approved"] == json!(true));
    let report = answer.interrupt.metadata.as_ref()?.get("report")?;
    report.as_str().filter(|_| is_yes)
}

/// Stands in for a random id, such as a UUID.
fn new_id() -> String {
    "7f3c".into()
}

enum Next {
    Say(String),
    Book(u32),
    Delete(String),
}

async fn your_model(input: &TrustedInput) -> Next {
    Next::Say(format!("{} messages", input.history().len()))
}

async fn plain() -> RunStream {
    RunStream::spawn(|sink| async move {
        if let Err(error) = greet(sink).await {
            eprintln!("{error}");
        }
    })
}

async fn greet(sink: ChannelSink) -> Result<(), RunError<ChannelError>> {
    let mut run = Run::start(sink, RunIds::new("thread-1", "run-1"), &[], None).await?;
    run.text("message-1", "Two changes went out today.").await?;
    run.complete().await?;
    Ok(())
}

/// The code of a text without its indentation, comments of a test's own and empty lines.
fn lines(text: &str) -> Vec<&str> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect()
}

#[test]
fn every_snippet_of_the_readme_is_compiled_here() {
    let readme = include_str!("../README.md");
    let here = lines(include_str!("readme.rs"));
    let snippets: Vec<_> = readme
        .split("```rust\n")
        .skip(1)
        .map(|rest| rest.split("```").next().expect("a snippet"))
        .collect();
    assert!(snippets.len() >= 5, "{} snippets", snippets.len());
    for snippet in snippets {
        let wanted = lines(snippet);
        assert!(
            here.windows(wanted.len()).any(|window| window == wanted),
            "this snippet is not in tests/readme.rs:\n{snippet}"
        );
    }
}
