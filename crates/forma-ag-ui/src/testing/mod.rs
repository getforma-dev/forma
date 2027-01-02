//! A page for the tests of a handler, without a browser, a socket or a model.
//!
//! [`TestPage`] sends what `@getforma/ag-ui` sends from a page: the conversation so far, the state, the answers to
//! what the agent asked and the results of the page's tools. It reads what comes back as that page does, and it holds
//! every answer to the rules of the protocol. Nobody has to ask for that: a breach fails the test and names the event.
//!
//! ```
//! use axum::extract::{FromRef, FromRequestParts, State};
//! use axum::http::{request::Parts, StatusCode};
//! use axum::{routing::post, Router};
//! use forma_ag_ui::testing::TestPage;
//! use forma_ag_ui::types::ResumeEntryStatus;
//! use forma_ag_ui::{MemoryThreadStore, Owner, Rejection, RunEndpoint, RunRequest, RunStream};
//!
//! # struct Session(String);
//! # impl<S: Sync> FromRequestParts<S> for Session {
//! #     type Rejection = StatusCode;
//! #     async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
//! #         let cookie = parts.headers.get("cookie").and_then(|it| it.to_str().ok());
//! #         Ok(Self(cookie.ok_or(StatusCode::UNAUTHORIZED)?.to_owned()))
//! #     }
//! # }
//! # impl Owner for Session { fn owner_key(&self) -> String { self.0.clone() } }
//! async fn agent(_: State<RunEndpoint>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
//!     request
//!         .respond(|input, mut run| async move {
//!             let id = format!("{}/answer", input.run_id());
//!             let _ = run.text(id, "Two changes went out today.").await;
//!             let _ = run.complete().await;
//!         })
//!         .await
//! }
//!
//! # #[tokio::main(flavor = "current_thread")]
//! # async fn main() {
//! let app = Router::new()
//!     .route("/agent", post(agent))
//!     .with_state(RunEndpoint::new(MemoryThreadStore::new()));
//!
//! let mut page = TestPage::new(app, "/agent").header("cookie", "session=ada");
//! let events = page.run(page.saying("What is new?")).await.unwrap();
//! assert_eq!(page.last_words(), "Two changes went out today.");
//! assert_eq!(events.len(), 5);
//! # }
//! ```

mod recording;

use std::collections::hash_map::RandomState;
use std::fmt::Write as _;
use std::future::poll_fn;
use std::hash::{BuildHasher, Hasher};
use std::pin::Pin;
use std::time::Duration;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use futures_core::Stream;
use serde_json::{json, Value};
use tokio::time::timeout;
use tower_service::Service;

use crate::record::Record;
use crate::store::{id_of, unanswered};
use crate::types::{
    ActivityMessage, Event, Interrupt, Message, ResumeEntry, ResumeEntryStatus, RunAgentInput,
    RunFinishedOutcome, Tool, ToolCall, ToolMessage, ToolMessageContent, UserMessage,
    UserMessageContent,
};
use crate::{Sequencer, Thread, PROTOCOL_VERSION};

/// How long a page waits for a whole answer: `responseTimeoutMs` of `@getforma/ag-ui`.
const PATIENCE: Duration = Duration::from_secs(300);

/// Why the endpoint started no run: what a page has in `failure`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused {
    /// The HTTP status.
    pub status: u16,
    /// The code, such as `THREAD_BUSY`. Empty when the response has none, as one of your sign-in.
    pub code: String,
    /// The sentence beside the code, or the whole body when it is another.
    pub error: String,
}

/// A page that talks to the handlers of a [`Router`]. See the [module](self).
///
/// It comes from the origin of the server, so the endpoint takes it as its own page. It has a thread of its own, with
/// an id that no other test page has.
#[derive(Debug)]
pub struct TestPage {
    router: Router,
    path: String,
    headers: Vec<(String, String)>,
    tools: Vec<Tool>,
    /// Whether the page says its state in each request, as one with `state()` does.
    says_state: bool,
    held: Held,
    thread_id: String,
    /// What no other page has, for the ids that this one makes.
    mark: String,
    runs: usize,
    /// Whether the page names the last run that it has all of, and that run.
    names_runs: bool,
    last_run: Option<String>,
}

/// What a page holds after some runs.
#[derive(Debug, Default)]
struct Held {
    /// The messages, the state and the activities.
    thread: Thread,
    interrupts: Vec<Interrupt>,
}

impl TestPage {
    /// A page that posts to `path`.
    #[must_use]
    pub fn new(router: Router, path: &str) -> Self {
        let mark = format!("{:016x}", RandomState::new().build_hasher().finish());
        Self {
            router,
            path: path.to_owned(),
            headers: Vec::new(),
            tools: Vec::new(),
            says_state: false,
            held: Held::default(),
            thread_id: format!("thread-{mark}"),
            mark,
            runs: 0,
            names_runs: false,
            last_run: None,
        }
    }

    /// Sends this with every request, such as the cookie that your sign-in reads.
    #[must_use]
    pub fn header(mut self, name: &str, value: &str) -> Self {
        self.headers.push((name.to_owned(), value.to_owned()));
        self
    }

    /// Offers a tool that this page runs. The endpoint has to allow one of this name.
    #[must_use]
    pub fn tool(mut self, name: &str) -> Self {
        self.tools.push(Tool {
            name: name.to_owned(),
            ..Default::default()
        });
        self
    }

    /// Makes it a page that has a state and says it in each request, as one with `state()` does. The endpoint has to
    /// allow that. Without this the state that a run sends is only kept, for [`state`](Self::state).
    #[must_use]
    pub fn with_state(mut self, state: Value) -> Self {
        self.held.thread.set_state(state);
        self.says_state = true;
        self
    }

    /// Makes it a page that names the last run that it has all of, in `forwardedProps.forma.follows` of each request:
    /// `conversation` of `@getforma/a2ui/conversation` does. An endpoint whose state is the server's
    /// (`RunEndpoint::state_from_thread`) sends changes only to such a page.
    #[must_use]
    pub fn naming_runs(mut self) -> Self {
        self.names_runs = true;
        self
    }

    /// Opens this thread in place of a new one: a second tab, for example.
    #[must_use]
    pub fn on_thread(mut self, thread_id: &str) -> Self {
        thread_id.clone_into(&mut self.thread_id);
        self
    }

    /// The next request, before the person says anything: the conversation, the state and the tools. Change what you
    /// need, and give it to [`run`](Self::run).
    #[must_use]
    pub fn request(&self) -> RunAgentInput {
        let sent = |message: &&Message| !matches!(message, Message::Activity(_));
        RunAgentInput {
            thread_id: self.thread_id.clone(),
            run_id: format!("run-{}-{}", self.mark, self.runs + 1),
            protocol_version: Some(PROTOCOL_VERSION.to_owned()),
            parent_run_id: None,
            state: self.state().filter(|_| self.says_state).cloned(),
            messages: self.messages().filter(sent).cloned().collect(),
            tools: Some(self.tools.clone()).filter(|tools| !tools.is_empty()),
            context: None,
            forwarded_props: self
                .last_run
                .as_ref()
                .filter(|_| self.names_runs)
                .map(|run_id| json!({"forma": {"follows": {"version": 1, "runId": run_id}}})),
            resume: None,
        }
    }

    /// The request in which the person says this.
    #[must_use]
    pub fn saying(&self, words: &str) -> RunAgentInput {
        let mut input = self.request();
        input.messages.push(Message::User(UserMessage {
            id: format!("said-{}-{}", self.mark, self.runs + 1),
            content: UserMessageContent::String(words.to_owned()),
            name: None,
            subagent_run_id: None,
            encrypted_value: None,
            metadata: None,
        }));
        input
    }

    /// The request that answers everything the agent asked in the same way. The forms of `@getforma/a2ui` say yes to
    /// a question without a schema with `Resolved` and no payload, and no with `Cancelled`. Another client may say no with
    /// `Resolved` and `{"approved": false}`.
    ///
    /// # Panics
    ///
    /// When nothing was asked.
    #[must_use]
    pub fn answering(&self, status: &ResumeEntryStatus, payload: Option<&Value>) -> RunAgentInput {
        assert!(
            !self.held.interrupts.is_empty(),
            "the agent asked nothing, so there is nothing to answer. It said: {:?}",
            self.last_words()
        );
        let answer = |interrupt: &Interrupt| ResumeEntry {
            interrupt_id: interrupt.id.clone(),
            status: status.clone(),
            payload: payload.cloned(),
            metadata: None,
        };
        let mut input = self.request();
        input.resume = Some(self.held.interrupts.iter().map(answer).collect());
        input
    }

    /// The request that brings the results of the tools the page has run. `tool` is called for each call that waits,
    /// and gives what the tool returned, or why it did not run.
    ///
    /// # Panics
    ///
    /// When no call waits for this page.
    #[must_use]
    pub fn returning(
        &self,
        mut tool: impl FnMut(&ToolCall) -> Result<Value, String>,
    ) -> RunAgentInput {
        let calls = self.calls();
        assert!(
            !calls.is_empty(),
            "no call waits for this page. It offers {:?}",
            self.tools.iter().map(|it| &it.name).collect::<Vec<_>>()
        );
        let mut input = self.request();
        for call in calls {
            let (content, error) = match tool(call) {
                Ok(Value::String(text)) => (text, None),
                Ok(value) => (value.to_string(), None),
                Err(why) => (why.clone(), Some(why)),
            };
            input.messages.push(Message::Tool(ToolMessage {
                id: format!("{}-result", call.id),
                content: ToolMessageContent::String(content),
                tool_call_id: call.id.clone(),
                error,
                encrypted_value: None,
                metadata: None,
                subagent_run_id: None,
            }));
        }
        input
    }

    /// Loads the page again: it forgets what it holds, and asks for the thread.
    ///
    /// # Errors
    ///
    /// As [`run`](Self::run).
    ///
    /// # Panics
    ///
    /// As [`run`](Self::run).
    pub async fn reload(&mut self) -> Result<Vec<Event>, Refused> {
        let input = self.reloading();
        self.run(input).await
    }

    /// The request of [`reload`](Self::reload), for a page that says more with it: the page forgets what it holds, and
    /// this asks for its thread. `SurfacePage` of `forma-a2ui` adds what a page says of its surfaces.
    pub fn reloading(&mut self) -> RunAgentInput {
        self.held = Held::default();
        self.last_run = None;
        let mut input = self.request();
        input.forwarded_props = Some(json!({"forma": {"replay": {"version": 1}}}));
        input
    }

    /// Sends a request, and reads the whole answer. What was said is then in the conversation of this page.
    ///
    /// # Errors
    ///
    /// When the endpoint refused it. The page is as it was.
    ///
    /// # Panics
    ///
    /// When an event of the answer breaks a rule of the protocol, and when the answer ends in the middle of the run or of
    /// an event, or has not ended after five minutes, when a page gives up. The message has the rule, the number of the event and
    /// the event. A test with `start_paused`, of Tokio, does not wait for a handler that sleeps.
    pub async fn run(&mut self, input: RunAgentInput) -> Result<Vec<Event>, Refused> {
        self.runs += 1;
        let events = self.send(&input).await?;
        // To ask for the thread is no run of it, so the page still has the run that it had.
        let props = input.forwarded_props.as_ref();
        if props
            .and_then(|props| props.pointer("/forma/replay"))
            .is_none()
        {
            let is_over = matches!(events.last(), Some(Event::RunFinished(_)));
            self.last_run = is_over.then(|| input.run_id.clone());
        }
        self.held.take(input, &events);
        Ok(events)
    }

    /// Everything that was said, the oldest first, with what the person said and the results of tools.
    pub fn messages(&self) -> impl Iterator<Item = &Message> {
        self.held
            .thread
            .entries()
            .iter()
            .map(|entry| &entry.message)
    }

    /// The text of the agent's last message. Empty when it has said nothing.
    #[must_use]
    pub fn last_words(&self) -> &str {
        let entries = self.held.thread.entries().iter().rev();
        let mut said = entries.filter_map(|entry| match &entry.message {
            Message::Assistant(message) => message.content.as_deref(),
            _ => None,
        });
        said.next().unwrap_or_default()
    }

    /// The state that the page holds.
    #[must_use]
    pub fn state(&self) -> Option<&Value> {
        self.held.thread.state()
    }

    /// The activities on the page, such as surfaces, in the order they came.
    pub fn activities(&self) -> impl Iterator<Item = &ActivityMessage> {
        self.held.thread.activities()
    }

    /// What the agent waits to hear.
    #[must_use]
    pub fn questions(&self) -> &[Interrupt] {
        &self.held.interrupts
    }

    /// The calls that wait for a tool of this page.
    #[must_use]
    pub fn calls(&self) -> Vec<&ToolCall> {
        let is_ours = |call: &&ToolCall| self.tools.iter().any(|it| it.name == call.function.name);
        unanswered(self.held.thread.entries())
            .filter(is_ours)
            .collect()
    }

    async fn send(&mut self, input: &RunAgentInput) -> Result<Vec<Event>, Refused> {
        let mut request = Request::post(&self.path)
            .header("host", "app.example")
            .header("origin", "https://app.example")
            .header("sec-fetch-site", "same-origin")
            .header("content-type", "application/json")
            .header("accept", "text/event-stream");
        for (name, value) in &self.headers {
            request = request.header(name, value);
        }
        let body = serde_json::to_vec(input).expect("a request is JSON");
        let request = request
            .body(Body::from(body))
            .expect("the path and the headers of the test are right");
        let (mut status, mut is_stream) = (StatusCode::OK, true);
        let mut body = Vec::new();
        let answer = async {
            // A router is always ready.
            let Ok(()) =
                poll_fn(|cx| Service::<Request<Body>>::poll_ready(&mut self.router, cx)).await;
            let Ok(response) = self.router.call(request).await;
            status = response.status();
            let kind = response.headers().get("content-type");
            is_stream = kind.is_some_and(|kind| kind.as_bytes().starts_with(b"text/event-stream"));
            let mut parts = response.into_body().into_data_stream();
            while let Some(part) = poll_fn(|cx| Pin::new(&mut parts).poll_next(cx)).await {
                body.extend_from_slice(&part.expect("the answer has a body to its end"));
            }
        };
        let has_ended = timeout(PATIENCE, answer).await.is_ok();

        let text = String::from_utf8_lossy(&body);
        if has_ended && (status != StatusCode::OK || !is_stream) {
            return Err(refused(status, &text));
        }
        Ok(self.read(input, &text, has_ended))
    }

    /// The events of an answer, each held to the rules.
    fn read(&self, input: &RunAgentInput, text: &str, has_ended: bool) -> Vec<Event> {
        let tools = input.tools.iter().flatten().map(|tool| tool.name.clone());
        let tools: Vec<String> = tools.collect();
        // A request that carries no state starts from the empty object.
        let state = input.state.clone().unwrap_or_else(|| json!({}));
        let mut rules = Sequencer::new(&tools, Some(state)).expect("a state that fits a request");
        for activity in self.held.thread.activities() {
            rules.continue_activity(&activity.id, activity.content.clone());
        }
        let mut events: Vec<Event> = Vec::new();
        let mut started = "";
        let (whole, is_cut) = data_of(text);
        for data in whole {
            let number = events.len() + 1;
            let breach = |rule: &dyn std::fmt::Display| -> ! {
                panic!(
                    "event {number} of the answer to {} breaks the protocol: {rule}\n{data}{}",
                    input.run_id,
                    before(&events)
                )
            };
            let event: Event = serde_json::from_str(&data).unwrap_or_else(|error| breach(&error));
            if let Err(error) = rules.check(&event) {
                breach(&error);
            }
            events.push(event);
        }
        for event in &events {
            if let Event::RunStarted(event) = event {
                started = &event.run_id;
            }
        }
        assert!(
            has_ended,
            "the answer to {} had not ended after {} seconds, and a page waits no longer{}",
            input.run_id,
            PATIENCE.as_secs(),
            before(&events)
        );
        assert!(
            !is_cut,
            "the answer to {} ends in the middle of an event: each one ends with a blank line{}",
            input.run_id,
            before(&events)
        );
        assert!(
            rules.is_over() && !events.is_empty(),
            "the answer to {} ends in the middle of the run{}",
            input.run_id,
            before(&events)
        );
        assert!(
            started == input.run_id || !matches!(events.last(), Some(Event::RunFinished(_))),
            "the answer to {} has a run called {started:?}",
            input.run_id
        );
        events
    }
}

impl Held {
    /// Takes what was sent and what came back into what the page holds.
    fn take(&mut self, input: RunAgentInput, events: &[Event]) {
        let mut thread = std::mem::take(&mut self.thread);
        for message in input.messages {
            let is_new = id_of(&message).is_some_and(|id| thread.message(id).is_none());
            if is_new {
                thread.say(message);
            }
        }
        if let Some(state) = input.state {
            thread.set_state(state);
        } else if thread.state().is_none() {
            thread.set_state(json!({}));
        }
        let mut record = Record::new(thread, &[]);
        for event in events {
            record.take(event);
            if let Event::RunFinished(end) = event {
                self.interrupts = match &end.outcome {
                    Some(RunFinishedOutcome::Interrupt(outcome)) => outcome.interrupts.clone(),
                    _ => Vec::new(),
                };
            }
        }
        self.thread = record.into_thread();
    }
}

/// The `data` of each event in a stream, and whether it stops in the middle of another. It reads as `SseDecoder` of
/// `@getforma/ag-ui` does: a line ends with LF, CR or CRLF, an event with a blank line, and comments and other fields
/// are passed over.
fn data_of(text: &str) -> (Vec<String>, bool) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    // What comes after the last line end is no line yet.
    let (lines, rest) = text.rsplit_once('\n').unwrap_or(("", &text));
    let mut events = Vec::new();
    let mut data: Option<String> = None;
    for line in lines.split('\n') {
        if line.is_empty() {
            events.extend(data.take());
            continue;
        }
        let value = match line.split_once(':') {
            Some(("data", value)) => value.strip_prefix(' ').unwrap_or(value),
            None if line == "data" => "",
            _ => continue,
        };
        data = Some(match data {
            Some(before) => before + "\n" + value,
            None => value.to_owned(),
        });
    }
    let is_cut = data.is_some() || !(rest.is_empty() || rest.starts_with(':'));
    (events, is_cut)
}

/// What came before an event, for whoever looks for the cause.
fn before(events: &[Event]) -> String {
    let mut text = String::from("\nbefore it:");
    let first = events.len().saturating_sub(5);
    for (index, event) in events.iter().enumerate().skip(first) {
        let json = serde_json::to_string(event).unwrap_or_default();
        let _ = write!(text, "\n  {} {json}", index + 1);
    }
    if events.is_empty() {
        text.push_str(" nothing");
    }
    text
}

/// A refusal in the form that every endpoint of this crate writes, or whatever else came.
fn refused(status: StatusCode, body: &str) -> Refused {
    let json: Value = serde_json::from_str(body).unwrap_or_default();
    let text = |name: &str| json[name].as_str().map(str::to_owned);
    let error = match status {
        StatusCode::OK => "the answer is no text/event-stream".to_owned(),
        _ => text("error").unwrap_or_else(|| body.to_owned()),
    };
    Refused {
        status: status.as_u16(),
        code: text("code").unwrap_or_default(),
        error,
    }
}
