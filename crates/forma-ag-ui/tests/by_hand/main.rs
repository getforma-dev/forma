//! The Rust that `docs/agent-ui/by-hand-server.md` shows of this crate alone, word for word, and tests that run it.
//! `crates/forma-a2ui/tests/guides/main.rs` holds the page to this file, and to the module beside it there for what
//! draws. The file is formatted as the modules of the guides are: `rustfmt.toml` beside it.
#![allow(clippy::print_stderr)]

use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use std::{io, thread};

use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{request::Parts, StatusCode};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::{Event, Interrupt, ResumeEntryStatus, Tool, UserMessageContent};
use forma_ag_ui::{
    result_reads_as, rfc3339, Answer, Audit, AuditRecord, AuditSink, ChannelError, ChannelSink, DefaultTrustPolicy,
    MemoryThreadStore, NoThreadStore, Owner, Rejection, Run, RunEndpoint, RunError, RunIds, RunRequest, RunStream,
    ThreadSink, ThreadSinkError, TrustedInput,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::runtime::Handle;
use tokio::sync::mpsc::{self, UnboundedSender};
use tokio::sync::Semaphore;

/// What an error of the database says, which is for no page.
const SECRET: &str = "the password is swordfish";
/// Lets the second write of the slow report go on.
static GO: Semaphore = Semaphore::const_new(0);

#[derive(Clone, Default)]
struct Database(Arc<Mutex<Vec<String>>>);

impl Database {
    async fn delete_report(&self, _approval: &str, report: &str) {
        self.0.lock().unwrap().push(report.to_owned());
    }

    fn deleted(&self) -> Vec<String> {
        self.0.lock().unwrap().clone()
    }

    async fn try_delete(&self, approval: &str, report: &str) -> io::Result<()> {
        self.delete_report(approval, report).await;
        Ok(())
    }

    async fn save_report(&self, report: &str) -> io::Result<()> {
        self.0.lock().unwrap().push(format!("saved {report}"));
        Ok(())
    }

    /// Waits for the test, when the report says so.
    async fn list_report(&self, report: &str) -> io::Result<()> {
        if report == "broken" {
            return Err(io::Error::other(SECRET));
        }
        if report == "slow" {
            let _go = GO.acquire().await;
        }
        self.0.lock().unwrap().push(format!("listed {report}"));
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
        Ok(Self { user_id: "ada".into() })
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

async fn agent(State(app): State<App>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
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
    Router::new().route("/agent", post(agent)).with_state(App { agent: endpoint, database })
}

/// What the page's `book` tool gives back.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Booked {
    #[expect(dead_code, reason = "the policy reads it to check what a page sends")]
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
            run.tool_call_args(&call, json!({"seats": seats}).to_string()).await?;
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

async fn delete_on_record(input: &TrustedInput, answer: &Answer, report: &str, database: &Database) -> io::Result<()> {
    let deletion = database.try_delete(&answer.interrupt.id, report);
    input.tool("delete_report").under(answer).run(deletion).await
}

/// The sink of the page for `tracing`, which it names by this one line.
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

/// The work knows nothing of the run, so a page that leaves does not stop it between its two writes.
async fn publish(database: Database, report: String, steps: UnboundedSender<&'static str>) -> io::Result<()> {
    let _ = steps.send("saving"); // it fails when nobody listens any more
    database.save_report(&report).await?;
    let _ = steps.send("listing");
    database.list_report(&report).await
}

async fn publish_report(
    mut run: Run<ThreadSink>,
    database: Database,
    report: String,
) -> Result<(), RunError<ThreadSinkError>> {
    let (steps, mut begun) = mpsc::unbounded_channel();
    let work = tokio::spawn(publish(database, report, steps));
    let mut open = None;
    while let Some(step) = begun.recv().await {
        if let Some(before) = open.replace(step) {
            run.step_finish(before).await?;
        }
        run.step_start(step).await?;
    }
    // A panic is a failure too.
    match work.await.map_err(io::Error::other).and_then(|done| done) {
        Ok(()) => run.complete().await?,
        Err(error) => {
            eprintln!("{error}");
            run.fail("The report could not be published.", "PUBLISH_FAILED").await?
        }
    };
    Ok(())
}

/// A page for `publish_report`: what the person says is the report.
fn publisher(database: Database) -> Router {
    async fn agent(State(app): State<App>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
        request
            .respond(|input, run| async move {
                let words = input.question().map(|question| question.content.clone());
                if let Some(UserMessageContent::String(report)) = words {
                    let _ = publish_report(run, app.database, report).await;
                }
            })
            .await
    }
    Router::new()
        .route("/agent", post(agent))
        .with_state(App { agent: RunEndpoint::new(MemoryThreadStore::new()), database })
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

#[rustfmt::skip] // as the page has it
mod testing {
    use super::*;

    #[tokio::test]
    async fn a_report_is_deleted_only_after_a_yes() {
        let database = Database::default();
        let mut page = TestPage::new(router(database.clone()), "/agent").header("cookie", "session=ada");

        page.run(page.saying("delete spring")).await.unwrap();
        assert_eq!(page.questions()[0].message.as_deref(), Some("Delete the spring report?"));
        assert!(database.deleted().is_empty());

        page.run(page.answering(&ResumeEntryStatus::Resolved, None)).await.unwrap();
        assert_eq!(database.deleted(), ["spring"]);
        assert_eq!(page.last_words(), "The spring report is deleted.");
    }

    #[tokio::test]
    async fn the_page_books_the_seats() {
        let mut page = TestPage::new(router(Database::default()), "/agent").tool("book");
        let events = page.run(page.saying("book 1")).await.unwrap();
        assert!(events.iter().any(|event| matches!(event, Event::ToolCallStart(_))));

        page.run(page.returning(|call| {
            assert_eq!(call.function.arguments, r#"{"seats":1}"#);
            Ok(json!({"seat": "12A"}))
        }))
        .await
        .unwrap();
        assert_eq!(page.last_words(), "The seats are booked.");
    }

    #[tokio::test]
    async fn a_recorded_run_ends_as_it_did() {
        let database = Database::default();
        let mut page = TestPage::new(router(database.clone()), "/agent");
        page.replay(include_str!("../fixtures/deleted-report.json")).await;
        assert_eq!(database.deleted(), ["spring"]);
    }
}

#[tokio::test]
async fn the_agent_by_hand_acts_on_a_message_that_came_with_the_answers() {
    let database = Database::default();
    let mut page = TestPage::new(router(database.clone()), "/agent").tool("book");
    page.run(page.saying("delete spring")).await.unwrap();
    // The question comes again, and the message waits behind it.
    let waiting = page.saying("book 1");
    page.run(waiting.clone()).await.unwrap();
    let mut yes = page.answering(&ResumeEntryStatus::Resolved, Some(&json!({"approved": true})));
    yes.messages = waiting.messages;
    let call = format!("{}/book", yes.run_id);
    let events = page.run(yes).await.unwrap();
    assert_eq!(database.deleted(), ["spring"]);
    let end = serde_json::to_value(events.last()).unwrap();
    assert_eq!(end["outcome"], json!({"type": "success", "pendingToolCallIds": [call]}));
}

/// What the forms of `@getforma/a2ui` send for the question of the page.
#[tokio::test]
async fn the_agent_by_hand_takes_the_plain_yes_that_a_form_sends() {
    use ResumeEntryStatus::{Cancelled, Resolved};
    for (status, payload, deleted) in [
        (Resolved, None, &["spring"][..]),
        (Cancelled, None, &[]),
        (Resolved, Some(json!({"approved": false})), &[]),
        (Resolved, Some(json!(true)), &[]),
    ] {
        let database = Database::default();
        let mut page = TestPage::new(router(database.clone()), "/agent");
        page.run(page.saying("delete spring")).await.unwrap();
        assert_eq!(page.questions()[0].response_schema, None);
        page.run(page.answering(&status, payload.as_ref())).await.unwrap();
        assert_eq!(database.deleted(), deleted, "{status:?} {payload:?}");
    }
    // Beside a schema it is no answer to what was asked.
    let mut interrupt = question("i".into(), "spring");
    interrupt.response_schema = Some([("type".into(), json!("object"))].into());
    let entry = json!({"interruptId": "i", "status": "resolved"});
    let entry = serde_json::from_value(entry).unwrap();
    assert_eq!(approved(&Answer { interrupt, entry }), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_table_by_hand_has_each_record_once_also_after_a_second_try() {
    let database = Database::default();
    let audit = Audit::new(Table { database: database.clone(), runtime: Handle::current() });
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
    let app =
        Router::new().route("/agent", post(agent)).with_state(App { agent: endpoint, database: Database::default() });
    let mut page = TestPage::new(app, "/agent");
    page.run(page.saying("hello")).await.unwrap();
    assert!(audit.flush(Duration::from_secs(20)));
    assert_eq!(audit.lost(), 0);
    let rows = database.0.lock().unwrap().split_off(1);
    let events = rows.iter().map(|row| {
        let json = row.splitn(3, ' ').nth(2).unwrap();
        serde_json::from_str::<Value>(json).unwrap()["event"].take()
    });
    assert_eq!(events.collect::<Vec<_>>(), ["run.began", "run.ended"]);
}

/// The agent of the page with a record, whose work is done under the answer when `on_record` says so.
async fn records_of_a_deletion(on_record: bool) -> Vec<Value> {
    async fn recorded(State(app): State<App>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
        request
            .respond(|input, run| async move {
                for answer in input.answers() {
                    if let Some(report) = approved(answer) {
                        delete_on_record(&input, answer, report, &app.database).await.unwrap();
                    }
                }
                let _ = match input.answers() {
                    [] => run.interrupt(vec![question("q-1".into(), "spring")]).await.map(drop),
                    _ => run.complete().await.map(drop),
                };
            })
            .await
    }
    let (rows, database) = (Database::default(), Database::default());
    rows.0.lock().unwrap().push(String::new()); // no write fails here
    let audit = Audit::new(Table { database: rows.clone(), runtime: Handle::current() });
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
    let handler = if on_record { post(recorded) } else { post(agent) };
    let app = App { agent: endpoint, database: database.clone() };
    let mut page = TestPage::new(Router::new().route("/agent", handler).with_state(app), "/agent");
    page.run(page.saying("delete spring")).await.unwrap();
    page.run(page.answering(&ResumeEntryStatus::Resolved, None)).await.unwrap();
    assert_eq!(database.deleted(), ["spring"]);
    assert!(audit.flush(Duration::from_secs(20)));
    let rows = rows.0.lock().unwrap().split_off(1);
    rows.iter().map(|row| serde_json::from_str(row.splitn(3, ' ').nth(2).unwrap()).unwrap()).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_deletion_is_on_record_only_where_it_runs_under_its_answer() {
    let events = |records: &[Value]| -> Vec<String> {
        records.iter().map(|record| record["event"].as_str().unwrap().to_owned()).collect()
    };
    let asked = ["run.began", "approval.asked", "run.ended", "run.began", "approval.answered"];
    // `reply` of the page: the record has the yes, and not what came of it.
    assert_eq!(events(&records_of_a_deletion(false).await), [&asked[..], &["run.ended"]].concat());
    // And under the answer it has both, the use before the work.
    let records = records_of_a_deletion(true).await;
    assert_eq!(events(&records), [&asked[..], &["approval.used", "tool.settled", "run.ended"]].concat());
    assert_eq!(records[5]["tool"], "delete_report");
    assert_eq!(records[6]["outcome"], "ran");
}

#[test]
fn the_sink_for_tracing_is_the_line_that_the_page_gives() {
    let line = r#"tracing::info!(target: "audit", %json)"#;
    assert!(PAGE.contains(&format!("the line after its first one is `{line}`")));
    let here = include_str!("main.rs").split("impl AuditSink for Traced").nth(1).expect("the sink");
    assert!(here.split("\n}").next().is_some_and(|sink| sink.contains(line)));
    let _ = Audit::new(Traced);
}

/// An agent whose model never answers, unless the person wants it with a time limit.
async fn hanging(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    request
        .respond(|input, run| async move {
            let words = input.question().map(|question| question.content.clone());
            let is_limited = words == Some(UserMessageContent::String("with a limit".into()));
            let limit = if is_limited { Duration::from_secs(60) } else { Duration::MAX };
            if tokio::time::timeout(limit, std::future::pending::<()>()).await.is_err() {
                let _ = run.fail("The model took too long.", "MODEL_TOO_SLOW").await;
            }
        })
        .await
}

#[tokio::test(start_paused = true)]
async fn a_run_that_hangs_keeps_its_thread_busy_until_a_time_limit_ends_it() {
    let endpoint = RunEndpoint::new(MemoryThreadStore::new());
    let router = Router::new().route("/agent", post(hanging)).with_state(endpoint);
    let tab = |thread: &str| TestPage::new(router.clone(), "/agent").on_thread(thread);

    let (mut one, mut two) = (tab("without"), tab("without"));
    let (endless, second) = (one.saying("without one"), two.saying("with a limit"));
    let refused = tokio::select! {
        _ = one.run(endless) => panic!("nothing ends this run"),
        refused = async { tokio::time::sleep(Duration::from_secs(240)).await; two.run(second).await } => refused.unwrap_err(),
    };
    assert_eq!(refused.code, "THREAD_BUSY");

    let mut page = tab("with");
    for _ in 0..2 {
        // The second time finds the thread free.
        let events = page.run(page.saying("with a limit")).await.unwrap();
        let end = serde_json::to_value(events.last()).unwrap();
        assert_eq!((&end["type"], &end["code"]), (&json!("RUN_ERROR"), &json!("MODEL_TOO_SLOW")));
    }
    let row = PAGE.lines().find(|line| line.starts_with("| Time |")).expect("the row on time");
    assert!(row.contains("`tokio::time::timeout`") && row.contains("`run.fail`"), "{row}");
}

#[tokio::test]
async fn a_run_without_the_endpoint_says_what_it_has_to_any_request() {
    use axum::body::{to_bytes, Body};
    use axum::http::Request;
    use tower::ServiceExt;

    let response = Router::new().route("/plain", post(plain));
    let response = response.oneshot(Request::post("/plain").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let stream = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    let stream = String::from_utf8(stream.to_vec()).unwrap();
    assert!(stream.contains(r#""delta":"Two changes went out today.""#), "{stream}");
    assert!(stream.trim_end().ends_with(r#""outcome":{"type":"success"}}"#), "{stream}");
}

#[tokio::test]
async fn a_page_that_leaves_between_two_writes_stops_neither() {
    let database = Database::default();
    let rows = || database.0.lock().unwrap().clone();
    let until = |count| async move {
        while rows().len() < count {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    let mut page = TestPage::new(publisher(database.clone()), "/agent");
    let slow = page.saying("slow");
    tokio::select! {
        _ = page.run(slow) => panic!("the second write waits, so the run cannot end"),
        () = until(1) => {} // and the page is gone
    }
    // Whatever goes with the page is gone by then.
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(rows(), ["saved slow"]);
    GO.add_permits(1);
    tokio::time::timeout(Duration::from_secs(5), until(2)).await.expect("the second write");
    assert_eq!(rows(), ["saved slow", "listed slow"]);
}

#[tokio::test]
async fn work_on_its_own_task_reports_its_steps_and_fails_without_a_word_of_the_error() {
    let mut page = TestPage::new(publisher(Database::default()), "/agent");
    let told = |events: &[Event]| -> Vec<String> {
        let all = serde_json::to_value(events).unwrap();
        assert!(!all.to_string().contains(SECRET));
        let of = |event: &Value| {
            let said = event.get("stepName").or(event.get("code"));
            format!("{} {}", event["type"], said.unwrap_or(&Value::Null)).replace('"', "")
        };
        all.as_array().unwrap().iter().skip(1).map(of).collect()
    };
    let steps = ["STEP_STARTED saving", "STEP_FINISHED saving", "STEP_STARTED listing"];
    let events = page.run(page.saying("spring")).await.unwrap();
    let ended = ["STEP_FINISHED listing", "RUN_FINISHED null"];
    assert_eq!(told(&events), [&steps[..], &ended[..]].concat());
    let events = page.run(page.saying("broken")).await.unwrap();
    assert_eq!(told(&events), [&steps[..], &["RUN_ERROR PUBLISH_FAILED"]].concat());
}

/// What a thread of the notes remembers.
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Notes {
    lines: Vec<String>,
}

fn notes_of_the_server() -> Router {
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).state_from_thread();
    Router::new().route("/notes", post(notes)).with_state(endpoint)
}

async fn notes(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    // An HTTP 403 `THREAD_NOT_YOURS` for a thread that is not theirs. Nothing was kept.
    let request = request.owning(|session, thread_id| thread_id.starts_with(&session.user_id))?;
    // The state of the thread as your type, and its default before the first run. A state of another release
    // is an HTTP 500 `STATE_UNREADABLE`, and never an empty one that a run would save over the real one.
    let notes: Notes = request.state()?;
    request
        .respond_as(move |session, _input, mut run| async move {
            let words = format!("{} has {} notes.", session.user_id, notes.lines.len());
            if run.text(new_id(), words).await.is_ok() {
                let _ = run.complete().await;
            }
        })
        .await
}

/// The name of the file that the person asked to import, if the server has it.
fn uploaded(input: &TrustedInput) -> Option<String> {
    match &input.question()?.content {
        UserMessageContent::String(name) if name == "orders.csv" => Some(name.clone()),
        _ => None,
    }
}

const NO_FILE: Rejection =
    Rejection::ByApplication { status: 422, code: "NO_FILE", message: "There is no such file to import." };

async fn import(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    // What can fail before the first event is done before `respond`. It is then an HTTP error, and no stream
    // that starts and fails.
    let file = uploaded(request.input()).ok_or(NO_FILE)?;
    request
        .respond(move |_, mut run| async move {
            let done = format!("Imported {file}.");
            if run.text(new_id(), done).await.is_ok() {
                let _ = run.complete().await;
            }
        })
        .await
}

fn jobs() -> Router {
    let endpoint = RunEndpoint::new(NoThreadStore);
    Router::new().route("/import", post(import)).with_state(endpoint)
}

#[tokio::test]
async fn the_notes_and_the_job_by_hand_refuse_what_they_say_and_run_the_rest() {
    let router = notes_of_the_server();
    let mut theirs = TestPage::new(router.clone(), "/notes").on_thread("ada-notes");
    theirs.run(theirs.saying("How many?")).await.unwrap();
    assert_eq!(theirs.last_words(), "ada has 0 notes.");
    let mut other = TestPage::new(router, "/notes").on_thread("grace-notes");
    let refused = other.run(other.saying("How many?")).await.unwrap_err();
    assert_eq!((refused.status, refused.code.as_str()), (403, "THREAD_NOT_YOURS"));

    let mut job = TestPage::new(jobs(), "/import");
    let refused = job.run(job.saying("nothing.csv")).await.unwrap_err();
    assert_eq!((refused.status, refused.code.as_str()), (422, "NO_FILE"));
    job.run(job.saying("orders.csv")).await.unwrap();
    assert_eq!(job.last_words(), "Imported orders.csv.");
    // A second job on the same page starts from nothing: no thread was kept.
    let mut again = TestPage::new(jobs(), "/import");
    again.run(again.saying("orders.csv")).await.unwrap();
    assert_eq!(again.messages().count(), 2);
}

/// The page whose Rust this file has.
const PAGE: &str = include_str!("../../../../docs/agent-ui/by-hand-server.md");

#[tokio::test]
async fn a_client_that_is_no_page_is_answered_as_the_table_of_the_page_says() {
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    const BODY: &str = r#"{"threadId":"t1","runId":"r1","state":{},"messages":[{"id":"m1","role":"user","content":"orders.csv"}],"tools":[],"context":[],"forwardedProps":{}}"#;
    async fn status(router: Router, headers: &[(&str, &str)]) -> u16 {
        let mut request = Request::post("/import").header("host", "jobs.example");
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = router.oneshot(request.body(Body::from(BODY)).unwrap()).await.unwrap();
        response.status().as_u16()
    }
    let (json, origin) = (("content-type", "application/json"), ("origin", "https://jobs.example"));
    assert_eq!(status(jobs(), &[json, origin]).await, 200);
    assert_eq!(status(jobs(), &[origin]).await, 415);
    assert_eq!(status(jobs(), &[json]).await, 403);
    assert_eq!(status(jobs(), &[json, ("origin", "https://elsewhere.example")]).await, 403);
    // Callers that sign in with a token, and never with a cookie, may leave the origin out.
    let endpoint = RunEndpoint::new(NoThreadStore).allow_requests_without_origin();
    let open = Router::new().route("/import", post(import)).with_state(endpoint);
    assert_eq!(status(open, &[json]).await, 200);
    for row in ["| `Content-Type` | `application/json` | 415 |", "or one that you named with `allow_origin` | 403 |"] {
        assert!(PAGE.contains(row), "the page has no row {row}");
    }
}

#[test]
fn the_events_and_the_outcomes_that_the_page_lists_are_those_of_the_record() {
    use forma_ag_ui::{AnswerOutcome, ToolOutcome};

    let source = include_str!("../../src/audit.rs");
    let table = PAGE.split("| `event` | When | Says |\n").nth(1).and_then(|rest| rest.split("\n\n").next());
    let rows: Vec<&str> = table.expect("the table of the events").lines().skip(1).collect();
    // Each event of the table is one that a record can say, and each that a record can say has its row.
    let named = |cell: &str| cell.split('`').skip(1).step_by(2).map(str::to_owned).collect::<Vec<_>>();
    let events: Vec<String> = rows.iter().flat_map(|row| named(row.split(" | ").next().unwrap_or_default())).collect();
    for event in &events {
        assert!(source.contains(&format!("#[serde(rename = \"{event}\")]")), "no record says {event}");
    }
    let renamed = source.split("#[serde(rename = \"").skip(1).filter_map(|rest| rest.split('"').next());
    assert_eq!(events.len(), renamed.filter(|name| name.contains('.')).count(), "{events:?}");
    // Every outcome of an answer and of a tool is in its row, as the record writes it.
    let written = |outcome: serde_json::Value| outcome.as_str().expect("a word").to_owned();
    let answers = {
        use AnswerOutcome::*;
        [Approved, Changed, Declined, Expired, Unjudged, TooLate, AnsweredBefore, NotAsked, Incomplete]
    };
    let answered = rows.iter().find(|row| row.starts_with("| `approval.answered`")).expect("a row");
    for outcome in answers {
        let word = written(json!(outcome));
        assert!(answered.contains(&format!("`{word}`")), "the page does not name {word}");
    }
    let tools = {
        use ToolOutcome::*;
        [Ran, Failed, NotRun, Unknown, Answered]
    };
    let settled = rows.iter().find(|row| row.starts_with("| `tool.settled`")).expect("a row");
    for outcome in tools {
        let word = written(json!(outcome));
        assert!(settled.contains(&format!("`{word}`")), "the page does not name {word}");
    }
    // And no outcome is left out of the two lists here: the record has as many as they name.
    let variants = |of: &str| {
        let body = source.split(&format!("pub enum {of} {{")).nth(1).and_then(|rest| rest.split("\n}").next());
        body.expect("the enum")
            .lines()
            .filter(|line| line.trim().ends_with(',') && !line.trim().starts_with("//"))
            .count()
    };
    assert_eq!((variants("AnswerOutcome"), variants("ToolOutcome")), (answers.len(), tools.len()));
    // The codes and the names that the page gives are the ones that the crate writes.
    assert_eq!(forma_ag_ui::INPUT_DROPPED, "forma.input.dropped");
    for code in ["THREAD_BUSY", "THREAD_NOT_SAVED", "RUN_TOO_LARGE", "THREAD_NOT_YOURS", "STATE_UNREADABLE"] {
        let sources =
            [include_str!("../../src/input.rs"), include_str!("../../src/record.rs"), include_str!("../../src/run.rs")];
        assert!(sources.iter().any(|source| source.contains(&format!("\"{code}\""))), "no code {code}");
        assert!(PAGE.contains(&format!("`{code}`")), "the page does not name {code}");
    }
    assert!(PAGE.contains("`forma.input.dropped`"));
    // What a replay says of the messages that did not fit.
    assert!(include_str!("../../src/replay.rs").contains(r#""leftOut": left_out"#));
    assert!(PAGE.contains("`metadata.forma.leftOut`"));
}
