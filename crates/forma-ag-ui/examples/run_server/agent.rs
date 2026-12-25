//! The guarded endpoint, `POST /agent`: the one to copy. It holds a conversation
//! with two tools that the page runs and an action that needs an approval.
//!
//! | The person says | The agent |
//! |---|---|
//! | something with `send` | Has the page ask them, with its tool `confirm` |
//! | `book 2` | Has the page book two seats, with its tool `book` |
//! | `delete the spring report` | Stops to ask for approval, and deletes it in the run that brings a yes |
//! | `delete the draft report` | The same, by a question without a schema: a yes has no payload then |
//! | anything else | Says how long the conversation is |
//!
//! What this file does not name is not taken from a request.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{header::COOKIE, request::Parts, StatusCode};
use axum::routing::post;
use axum::Router;
use forma_ag_ui::types::{
    Interrupt, Message, ResumeEntryStatus, Tool, ToolMessage, ToolMessageContent,
    UserMessageContent,
};
use forma_ag_ui::{
    reads_as, result_reads_as, rfc3339, Answer, DefaultTrustPolicy, MemoryThreadStore, Origin,
    Owner, Rejection, Run, RunEndpoint, RunError, RunRequest, RunStream, ThreadSink,
    ThreadSinkError, TrustedInput,
};
use serde::Deserialize;
use serde_json::{json, Value};

/// What the routes of this server share.
#[derive(Clone)]
struct App {
    agent: RunEndpoint,
    reports: Reports,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.agent.clone()
    }
}

pub(crate) fn route() -> Router {
    let policy = DefaultTrustPolicy::new()
        .allow_state(reads_as::<Dashboard>)
        .allow_page_tool(
            tool(
                "confirm",
                "Asks the person a question",
                json!({"question": {"type": "string"}}),
            ),
            result_reads_as::<Confirmed>,
        )
        .allow_page_tool(
            tool(
                "book",
                "Books seats in the page",
                json!({"seats": {"type": "integer"}}),
            ),
            result_reads_as::<Booked>,
        );
    let app = App {
        agent: RunEndpoint::new(MemoryThreadStore::new()).policy(policy),
        reports: Reports::default(),
    };
    Router::new().route("/agent", post(agent)).with_state(app)
}

fn tool(name: &str, description: &str, properties: Value) -> Tool {
    Tool {
        name: name.to_owned(),
        description: description.to_owned(),
        parameters: Some(json!({"type": "object", "properties": properties})),
        ..Default::default()
    }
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

/// What the `book` tool of the page answers.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Booked {
    #[allow(dead_code)] // read to check it
    seat: String,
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

/// Stands in for a table of the application: which approvals were carried out.
#[derive(Clone, Default)]
struct Reports(Arc<Mutex<BTreeSet<(String, String, String)>>>);

impl Reports {
    /// Deletes a report under the approval for it. Tells whether it did so now: the
    /// same approval never deletes twice.
    fn delete(&self, owner: &str, thread_id: &str, approval: &str) -> bool {
        let key = [owner, thread_id, approval].map(str::to_owned).into();
        let mut carried_out = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        carried_out.insert(key)
    }
}

async fn agent(
    State(app): State<App>,
    request: RunRequest<Session>,
) -> Result<RunStream, Rejection> {
    let owner = request.owner.owner_key();
    request
        .respond(move |input, run| async move {
            if let Err(error) = reply(&input, run, &app.reports, &owner).await {
                #[allow(clippy::print_stderr)] // the page has its RUN_ERROR, this is the log
                {
                    eprintln!("agent: {error}");
                }
            }
        })
        .await
}

type Written = Result<(), RunError<ThreadSinkError>>;

/// What a request brings, in the order to look at it: answers to what was asked,
/// results of the page's tools, and what the person says. One request can bring all
/// three. Ids carry the run id, so the thread never sees one twice.
async fn reply(
    input: &TrustedInput,
    mut run: Run<ThreadSink>,
    reports: &Reports,
    owner: &str,
) -> Written {
    let id = |what: &str| format!("{}/{what}", input.run_id());
    let offers = |name: &str| input.page_tools().iter().any(|tool| tool.name == name);
    // An answer that comes again is from a page that missed the run before.
    let answers = input.answers().iter().chain(input.repeated_answers());
    let mut settled: Vec<_> = answers
        .clone()
        .map(|answer| settle(answer, |id| reports.delete(owner, input.thread_id(), id)))
        .collect();
    settled.extend(input.results().into_iter().map(heard));
    // A result that comes again is not in `results`, but it is in the history.
    let again = || {
        let mut entries = input.history().iter().rev();
        entries.find_map(|entry| match &entry.message {
            Message::Tool(result) if entry.origin == Origin::Page => Some(result),
            _ => None,
        })
    };
    let question = input.question().map(|question| &question.content);
    if settled.is_empty() && question.is_none() {
        settled.extend(again().map(heard));
    }
    let words = match question {
        Some(UserMessageContent::String(text)) => text.as_str(),
        _ => "",
    };
    let mut answer = id("answer");
    if !settled.is_empty() {
        run.text(&answer, settled.join(" ")).await?;
        // The question can still be the one that led to the answers.
        let is_settled = |report| answers.clone().any(|answer| report_of(answer) == report);
        if question.is_none() || report_in(words).is_some_and(is_settled) {
            run.complete().await?;
            return Ok(());
        }
        // The person said something more, which no later request asks again.
        answer = id("next");
    }
    if let Some(report) = report_in(words) {
        run.text(answer, "That needs your approval.").await?;
        run.interrupt(vec![approval(id(report), report)]).await?;
        return Ok(());
    }
    if let Some(seats) = words.strip_prefix("book ") {
        // Without its tool the page could not answer the call, now or later.
        if !offers("book") {
            run.fail("This page has no tool to book with.", "NO_TOOL")
                .await?;
            return Ok(());
        }
        run.text(answer, "One moment.").await?;
        let call = id("book");
        run.tool_call_start(&call, "book").await?;
        run.tool_call_args(&call, "{\"seats\":").await?;
        let seats = seats.parse::<u32>().unwrap_or(1);
        run.tool_call_args(&call, format!("{seats}}}")).await?;
        run.complete().await?;
        return Ok(());
    }
    if words.contains("send") && offers("confirm") {
        let call = id("confirm");
        run.tool_call_start(&call, "confirm").await?;
        run.tool_call_args(&call, "{\"question\":\"Send it?\"}")
            .await?;
        run.complete().await?;
        return Ok(());
    }
    let text = match words.contains("send") {
        true => "This page cannot confirm it, so it is not sent.".to_owned(),
        false => format!("This conversation has {} messages.", input.history().len()),
    };
    run.text(answer, text).await?;
    run.complete().await?;
    Ok(())
}

/// `spring` in `delete the spring report`.
fn report_in(words: &str) -> Option<&str> {
    words
        .strip_prefix("delete the ")?
        .strip_suffix(" report")
        .filter(|report| !report.is_empty())
}

/// The question, which can be answered for ten minutes. For a draft it asks for a yes and
/// nothing else, so it has no schema.
fn approval(id: String, report: &str) -> Interrupt {
    let schema = json!({
        "type": "object",
        "properties": {"approved": {"type": "boolean"}},
        "required": ["approved"],
    });
    Interrupt {
        id,
        reason: "approval".to_owned(),
        message: Some(format!("Delete the {report} report?")),
        response_schema: (report != "draft")
            .then(|| schema.as_object().cloned().map(BTreeMap::from_iter))
            .flatten(),
        expires_at: Some(rfc3339(SystemTime::now() + Duration::from_secs(600))),
        metadata: Some(BTreeMap::from([("report".to_owned(), json!(report))])),
        ..Default::default()
    }
}

/// The report an interrupt was about, from what this server kept.
fn report_of(answer: &Answer) -> &str {
    let report = answer.interrupt.metadata.as_ref();
    let report = report.and_then(|it| it.get("report"));
    report.and_then(Value::as_str).unwrap_or_default()
}

/// Carries an answer out, and says so. What to delete comes from the interrupt
/// that this server kept, and only the approval from the request. A question
/// without a schema is answered by the status alone.
fn settle(answer: &Answer, delete: impl Fn(&str) -> bool) -> String {
    let (report, entry) = (report_of(answer), &answer.entry);
    let is_approved = entry.status == ResumeEntryStatus::Resolved
        && match &entry.payload {
            None => answer.interrupt.response_schema.is_none(),
            Some(payload) => payload["approved"] == json!(true),
        };
    if !is_approved {
        format!("The {report} report stays.")
    } else if delete(&answer.interrupt.id) {
        format!("The {report} report is deleted.")
    } else {
        format!("The {report} report was deleted before.")
    }
}

/// What the agent says to the result of a page tool.
fn heard(result: &ToolMessage) -> String {
    let text = match (&result.error, &result.content) {
        (Some(error), _) => error.as_str(),
        (None, ToolMessageContent::String(text)) => text.as_str(),
        (None, ToolMessageContent::Array(_)) => "",
    };
    match serde_json::from_str(text) {
        Ok(Confirmed { yes: true }) => "It is sent.".to_owned(),
        Ok(Confirmed { yes: false }) => "It is not sent.".to_owned(),
        Err(_) => format!("The page said: {text}"),
    }
}
