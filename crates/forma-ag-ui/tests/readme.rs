//! Every Rust snippet of the README, compiled. A snippet stands here word for
//! word, so a change on one side needs the same change on the other.
#![allow(dead_code, clippy::print_stderr)]

use std::fs::OpenOptions;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use std::{io, thread};

use axum::body::{to_bytes, Body};
use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{request::Parts, Request, StatusCode};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::types::{Interrupt, ResumeEntryStatus, Tool, UserMessageContent};
use forma_ag_ui::{
    result_reads_as, rfc3339, Answer, Audit, AuditRecord, AuditSink, ChannelError, ChannelSink,
    DefaultTrustPolicy, JsonLines, MemoryThreadStore, Owner, Rejection, Run, RunEndpoint, RunError,
    RunIds, RunRequest, RunStream, ThreadSink, ThreadSinkError, TrustedInput,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::runtime::Handle;
use tower::ServiceExt;

#[derive(Clone, Default)]
struct Database(Arc<Mutex<Vec<String>>>);

impl Database {
    async fn delete_report(&self, _approval: &str, report: &str) {
        self.0.lock().unwrap().push(report.to_owned());
    }

    async fn try_delete(&self, approval: &str, report: &str) -> io::Result<()> {
        self.delete_report(approval, report).await;
        Ok(())
    }

    /// The first try fails, as when the connection was closed meanwhile.
    async fn insert(&self, log: &str, n: u64, json: &str) -> io::Result<()> {
        let row = format!("{log} {n} {json}");
        let mut rows = self.0.lock().unwrap();
        if rows.is_empty() {
            rows.push(String::new());
            return Err(io::Error::other("closed"));
        }
        rows.push(row);
        Ok(())
    }
}

struct Session {
    user_id: String,
}

impl<S: Sync> FromRequestParts<S> for Session {
    type Rejection = StatusCode;
    async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        Ok(Self {
            user_id: "ada".into(),
        })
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

    let mut settled = Vec::new();

    // 1. The person has decided.
    for answer in input.answers().iter().chain(input.repeated_answers()) {
        settled.push(match approved(answer) {
            Some(report) => {
                database.delete_report(&answer.interrupt.id, report).await;
                format!("The {report} report is deleted.")
            }
            None => "The person did not approve it.".to_owned(),
        });
    }

    // 2. The page has run its tool.
    for result in input.results() {
        settled.push(match &result.error {
            Some(_) => "Nothing is booked.".to_owned(),
            None => "The seats are booked.".to_owned(),
        });
    }

    // 3. Your model decides what follows, from `input.answered_history()` and what is settled.
    match your_model(&input, &settled).await {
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
    let is_yes = answer.entry.status == ResumeEntryStatus::Resolved
        && match &answer.entry.payload {
            // To a question without a schema that is a yes. To one with a schema it is not
            // enough: the page could not show the whole question.
            None => answer.interrupt.response_schema.is_none(),
            Some(payload) => payload["approved"] == json!(true),
        };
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

/// Stands in for a model. It books and deletes when the person asks for it, but
/// not again what it hears is settled.
async fn your_model(input: &TrustedInput, settled: &[String]) -> Next {
    let words = match input.question().map(|question| &question.content) {
        Some(UserMessageContent::String(text)) => text.as_str(),
        _ => "",
    };
    match words {
        "book 1" => Next::Book(1),
        "delete spring" if settled.is_empty() => Next::Delete("spring".into()),
        _ => Next::Say(settled.join(" ")),
    }
}

fn audit_log() -> io::Result<Audit> {
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open("audit.jsonl")?;
    Ok(Audit::new(JsonLines::new(file)).names(&["approval", "find_report"]))
}

fn endpoint_with_a_log() -> io::Result<RunEndpoint> {
    let audit = audit_log()?;
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
    Ok(endpoint)
}

async fn delete_on_record(
    input: &TrustedInput,
    answer: &Answer,
    report: &str,
    database: &Database,
) -> io::Result<()> {
    let deletion = database.try_delete(&answer.interrupt.id, report);
    input
        .tool("delete_report")
        .under(answer)
        .run(deletion)
        .await?;
    Ok(())
}

struct Traced;

impl AuditSink for Traced {
    fn record(&mut self, record: &AuditRecord) -> io::Result<()> {
        let json = serde_json::to_string(record)?;
        tracing::info!(target: "audit", %json);
        Ok(())
    }
}

struct Table {
    database: Database,
    runtime: Handle, // Handle::current() where you make it
}

impl AuditSink for Table {
    fn record(&mut self, record: &AuditRecord) -> io::Result<()> {
        let json = serde_json::to_string(record)?;
        // The key is `log` and `n`, so a second try makes no second row.
        let insert = || {
            let row = self.database.insert(&record.log, record.n, &json);
            self.runtime.block_on(row)
        };
        insert().or_else(|_| {
            thread::sleep(Duration::from_secs(1));
            insert()
        })
    }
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

/// What the agent of the README ends a request with.
async fn outcome(app: &Router, run_id: &str, messages: &[&str], resume: Value) -> Value {
    let messages = messages
        .iter()
        .map(|text| json!({"id": text, "role": "user", "content": text}));
    let input = json!({
        "threadId": "t", "runId": run_id, "messages": messages.collect::<Vec<_>>(),
        "tools": [{"name": "book", "description": ""}], "resume": resume,
    });
    let request = Request::post("/agent")
        .header("host", "app.example")
        .header("origin", "https://app.example")
        .header("content-type", "application/json")
        .body(Body::from(input.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let last = std::str::from_utf8(&body).unwrap().trim_end();
    let last = last.rsplit("data: ").next().unwrap();
    serde_json::from_str::<Value>(last).unwrap()["outcome"].take()
}

#[tokio::test]
async fn the_agent_of_the_readme_acts_on_a_message_that_came_with_the_answers() {
    let database = Database::default();
    let app = router(database.clone());
    outcome(&app, "r1", &["delete spring"], json!([])).await;
    let asked = outcome(&app, "r2", &["delete spring", "book 1"], json!([])).await;
    let id = &asked["interrupts"][0]["id"];
    let yes = json!([{"interruptId": id, "status": "resolved", "payload": {"approved": true}}]);
    let end = outcome(&app, "r3", &["delete spring", "book 1"], yes).await;
    assert_eq!(*database.0.lock().unwrap(), ["spring"]);
    assert_eq!(
        end,
        json!({"type": "success", "pendingToolCallIds": ["r3/book"]})
    );
}

/// What the forms of `@getforma/a2ui` send for the question of the README.
#[tokio::test]
async fn the_agent_of_the_readme_takes_the_plain_yes_that_a_form_sends() {
    for (entry, deleted) in [
        (json!({"status": "resolved"}), &["spring"][..]),
        (json!({"status": "cancelled"}), &[]),
        (
            json!({"status": "resolved", "payload": {"approved": false}}),
            &[],
        ),
        (json!({"status": "resolved", "payload": true}), &[]),
    ] {
        let database = Database::default();
        let app = router(database.clone());
        let asked = outcome(&app, "r1", &["delete spring"], json!([])).await;
        let interrupt = &asked["interrupts"][0];
        assert_eq!(interrupt["responseSchema"], Value::Null);
        let mut answer = entry.clone();
        answer["interruptId"] = interrupt["id"].clone();
        outcome(&app, "r2", &["delete spring"], json!([answer])).await;
        assert_eq!(*database.0.lock().unwrap(), deleted, "{entry}");
    }
    // Beside a schema it is no answer to what was asked.
    let mut interrupt = question("i".into(), "spring");
    interrupt.response_schema = Some([("type".into(), json!("object"))].into());
    let entry = json!({"interruptId": "i", "status": "resolved"});
    let entry = serde_json::from_value(entry).unwrap();
    assert_eq!(approved(&Answer { interrupt, entry }), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_table_of_the_readme_has_each_record_once_also_after_a_second_try() {
    let database = Database::default();
    let audit = Audit::new(Table {
        database: database.clone(),
        runtime: Handle::current(),
    });
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
    let app = Router::new().route("/agent", post(agent)).with_state(App {
        agent: endpoint,
        database: Database::default(),
    });
    outcome(&app, "r1", &["hello"], json!([])).await;
    assert!(audit.flush(Duration::from_secs(20)));
    assert_eq!(audit.lost(), 0);
    let rows = database.0.lock().unwrap().split_off(1);
    let events = rows.iter().map(|row| {
        let json = row.splitn(3, ' ').nth(2).unwrap();
        serde_json::from_str::<Value>(json).unwrap()["event"].take()
    });
    assert_eq!(events.collect::<Vec<_>>(), ["run.began", "run.ended"]);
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
