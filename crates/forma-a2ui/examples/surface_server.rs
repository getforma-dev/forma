//! A shopping list that the server draws in the page: a list, a field and a button.
//!
//! ```sh
//! cargo run -p forma-a2ui --features agui,agent --example surface_server
//! ```
//!
//! It prints the address it listens on, and `PORT` picks the port. `POST /agent` takes an AG-UI `RunAgentInput`.
//! What the person says is something to buy, and so is what they type into the field before they press the button.
//!
//! | The person says | The agent |
//! |---|---|
//! | `clear the list` | Stops to ask for approval, and clears it in the run that brings a yes |
//! | `where can I buy this?` | Has the page say where it is, with its tool `locate` |
//! | `plan the week` | Has a model draw a second surface, which is on the page while the model still writes it |
//! | anything else | Puts it on the list |
//!
//! The model is a recorded answer that comes a few bytes at a time, so the example needs no key. With `STEP=1` it
//! writes the next piece for each line on its standard input, and you can watch a screen arrive at your own pace.
//!
//! `DELETE /threads/{id}` deletes a conversation of the visitor's, and all that was kept with it.

use std::io;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use axum::extract::{FromRef, FromRequestParts, Path, State};
use axum::http::{header::COOKIE, request::Parts, StatusCode};
use axum::routing::{delete, post};
use axum::Router;
use forma_a2ui::agent::{
    self, Attempt, DrawError, Drawing, ModelKit, ModelRequest, Piece, Provider, Reply, ReplyParts,
    StreamingProvider, ToolCall, Usage,
};
use forma_a2ui::agui::{allow_surfaces, Asks, PageRequest, PageSurfaces};
use forma_a2ui::typed::{path, Event};
use forma_a2ui::{Catalog, Problem, ServedCatalogs, Surface};
use forma_ag_ui::types::{
    Interrupt, Message, ResumeEntryStatus, Tool, ToolMessage, ToolMessageContent,
    UserMessageContent,
};
use forma_ag_ui::{
    reads_as, result_reads_as, DefaultTrustPolicy, MemoryThreadStore, Owner, Rejection, Run,
    RunEndpoint, RunError, RunRequest, RunStream, ThreadSink, ThreadSinkError, ThreadStore,
    TrustedInput, NO_RESULT,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

pub(crate) const CATALOG: &str =
    include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");

/// Written by the generator with the catalog. Yours is `generated/instructions.md` of your own catalog.
const INSTRUCTIONS: &str =
    include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");

const CLEAR: &str = "clear the list";
const PLAN: &str = "plan the week";

/// What a model answered when it was asked for the plan, recorded once. It binds to the list under `/app`, which
/// the application places, and wrote one sentence of its own.
const PLANNED: &str = r#"{"messages":[{"version":"1.0","createSurface":{"surfaceId":"plan","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","dataModel":{"advice":"Shop on Saturday morning, before the market closes."},"components":[{"id":"root","component":"Card","child":"page"},{"id":"page","component":"Column","children":["title","things","advice","done"]},{"id":"title","component":"Text","text":"This week"},{"id":"things","component":"List","children":{"componentId":"thing","path":"/app/items"}},{"id":"thing","component":"Text","text":{"@path":"name"}},{"id":"advice","component":"Text","text":{"@path":"/advice"},"variant":"caption"},{"id":"done","component":"Button","child":"done_label","action":{"event":{"name":"plan_done"}}},{"id":"done_label","component":"Text","text":"Done"}]}}]}"#;

/// How many bytes the recorded model writes at a time. A piece ends where it ends: inside a name, a text or a number.
const PIECE: usize = 48;

/// The state of a run. The page keeps it and sends it with each request, at first as `{}`. A real list is in your
/// database.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Shopping {
    items: Vec<String>,
}

/// The builders of the catalog. Yours come from your build script: see `forma_a2ui::build`.
mod basic {
    include!("builders/basic.rs");
}

/// The surface for a state. `draft` is what stands in the field.
fn screen(
    catalogs: &[Arc<Catalog>],
    shopping: &Shopping,
    draft: &str,
) -> Result<Surface, Vec<Problem>> {
    use basic::{Button, Column, List, Text, TextField};

    let rows: Vec<Value> = shopping
        .items
        .iter()
        .map(|name| json!({ "name": name }))
        .collect();
    let add = Event::new("add").context("name", path("/draft"));
    let mut surface = Surface::new("shopping", catalogs)?;
    surface
        .add("root", Column::new().children(["items", "draft", "add"]))?
        .add("items", List::new().children(path("/items").each("item")))?
        .add("item", Text::new().text(path("name")))?
        .add(
            "draft",
            TextField::new().label("To buy").value(path("/draft")),
        )?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .data("/items", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model(); // so that a request says what was typed
    Ok(surface)
}

async fn agent(
    State(app): State<App>,
    request: RunRequest<Visitor>,
) -> Result<RunStream, Rejection> {
    // What this visitor's thread has kept. A thread id alone says nothing: anyone can send it.
    let surfaces = PageSurfaces::of(request.input());
    // An HTTP 422 when the page has none of these catalogs.
    let page = PageRequest::read(request.input(), &app.served, &surfaces, SystemTime::now())?;
    request
        .respond(move |input, run| async move {
            if let Err(error) = reply(&app, &input, &page, run, surfaces).await {
                #[allow(clippy::print_stderr)] // the page has its RUN_ERROR, this is the log
                {
                    eprintln!("agent: {error}");
                }
            }
        })
        .await
}

/// A run that is still open does not bring the conversation back.
async fn forget(
    State(app): State<App>,
    visitor: Visitor,
    Path(thread_id): Path<String>,
) -> StatusCode {
    match app.threads.delete(&visitor.owner_key(), &thread_id).await {
        Ok(()) => StatusCode::NO_CONTENT,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

async fn reply(
    app: &App,
    input: &TrustedInput,
    page: &PageRequest,
    mut run: Run<ThreadSink>,
    mut surfaces: PageSurfaces,
) -> Result<(), Failed> {
    let typed = page
        .data
        .as_ref()
        .and_then(|data| data.surfaces.get("shopping")?.get("draft")?.as_str());
    let mut draft = typed.unwrap_or_default();
    // What the page shows, when it asks for changes only. It can say anything, so this may find nothing.
    let shown = page.shown("shopping").and_then(read);
    let old = shown.and_then(|shown| screen(&page.catalogs, &shown, draft).ok());

    // What was taken away in a run that the page lost. This server takes nothing away, and yours may.
    for gone in surfaces.remove_again(page) {
        gone.send(&mut run).await?;
    }
    // A plan that was never written to its end, because its run was stopped. Nothing on it can be used.
    let is_done = matches!(&page.asks, Asks::Action(action) if action.name == "plan_done");
    let halves = surfaces.unwritten().into_iter();
    for gone in halves.chain(is_done.then(|| "plan".to_owned())) {
        surfaces.remove(&gone).send(&mut run).await?;
    }

    let mut shopping = read(input.state()).unwrap_or_default();
    let mut settled = Vec::new();
    // What was asked before comes first. An answer that comes again is from a page that missed the run before.
    let mut cleared = None;
    for answer in input.answers().iter().chain(input.repeated_answers()) {
        let id = json!(answer.interrupt.id);
        settled.push(if answer.entry.status != ResumeEntryStatus::Resolved {
            "The list stays."
        } else if input.kept("cleared") == Some(&id) {
            "The list was cleared before."
        } else {
            shopping.items.clear();
            cleared = Some(id);
            "The list is empty."
        });
    }
    let mut said: Vec<String> = settled.into_iter().map(str::to_owned).collect();
    for result in input.results() {
        let shop = place(result).map_or("nowhere near".to_owned(), |it| format!("in {it}"));
        said.push(format!("You can buy it {shop}."));
    }

    let mut bought = None;
    match &page.asks {
        Asks::Action(action) if action.name == "add" => {
            bought = action.context.get("name").and_then(Value::as_str);
            draft = "";
        }
        Asks::Question => bought = input.question().and_then(words),
        // `Paint`, and `Refused`: the page gets the surface as it is.
        _ => {}
    }
    // The question can still be the one that led to the answers.
    let is_settled = !input.answers().is_empty() || !input.repeated_answers().is_empty();
    bought = bought.filter(|words| !(is_settled && *words == CLEAR));
    if went_unanswered(input) {
        said.push("I never heard where you are.".to_owned());
    }
    let mut asks = None;
    let mut plans = false;
    match bought {
        Some(CLEAR) => asks = Some("Clear the list?"),
        Some(PLAN) => plans = true,
        Some("where can I buy this?") if !input.page_tools().is_empty() => {
            run.tool_call_start(format!("{}/locate", input.run_id()), "locate")
                .await?;
        }
        Some(name) if !name.trim().is_empty() => {
            shopping.items.push(name.to_owned());
            said.push(format!("{name} is on the list."));
        }
        _ => {}
    }
    if json!(shopping) != *input.state() {
        run.state_snapshot(json!(shopping)).await?;
    }
    if let Some(id) = cleared {
        run.keep("cleared", id); // with the state that shows it, so that it is done once
    }
    if !said.is_empty() {
        run.text(format!("{}/answer", input.run_id()), said.join(" "))
            .await?;
    }

    let new = screen(&page.catalogs, &shopping, draft).map_err(Failed::Surface)?;
    let update = surfaces.show(old.as_ref(), &new).map_err(Failed::Surface)?;
    surfaces.keep(&mut run); // before the page can press anything on it
    update.send(&mut run).await?;
    if plans {
        plan(app, page, &shopping, &mut surfaces, &mut run).await?;
    }
    match asks {
        Some(question) => drop(run.interrupt(vec![approval(input, question)]).await?),
        None => drop(run.complete().await?),
    }
    Ok(())
}

/// Has the model draw the plan, and sends each part of it as soon as the model has written it.
async fn plan(
    app: &App,
    page: &PageRequest,
    shopping: &Shopping,
    surfaces: &mut PageSurfaces,
    run: &mut Run<ThreadSink>,
) -> Result<(), Failed> {
    // The recorded answer creates the plan, so one that is there goes first. A real model is told what is on the
    // surface, and changes it.
    if surfaces.page(&page.catalogs).surface("plan").is_some() {
        let gone = surfaces.remove("plan");
        surfaces.keep(run);
        gone.send(run).await?;
    }
    // What the page was shown, as far as this server knows. The model draws on it.
    let mut shown = surfaces.page(&page.catalogs);
    let asked = vec![agent::Message::User(PLAN.to_owned())];
    let items: Vec<Value> = shopping
        .items
        .iter()
        .map(|name| json!({ "name": name }))
        .collect();
    let drawing = Drawing::new("plan", asked).with_data(json!({ "items": items }));
    let mut cost = Cost(Vec::new());
    let (kit, model) = (&app.kit, &*app.model);
    let mut parts = kit.stream(model, &mut shown, &drawing, &mut cost.0);
    let drawn = loop {
        match parts.next().await {
            Ok(Some(messages)) => {
                let update = surfaces.add(page, parts.page(), "plan", &messages);
                let update = update.map_err(Failed::Surface)?;
                surfaces.keep(run); // nothing on the plan can be pressed while it is written
                update.send(run).await?;
            }
            Ok(None) => break Ok(()),
            Err(error) => break Err(error),
        }
    };
    // It is whole: the screen, or what was there before it. A run that is dropped above never gets here, and the
    // next one finds the plan in `unwritten`.
    let rest = surfaces.written(&shown, "plan");
    let rest = rest.map_err(Failed::Surface)?;
    surfaces.keep(run);
    rest.send(run).await?;
    drawn.map_err(Failed::Model)
}

/// What the calls of one drawing cost. It goes to the log when the drawing is over, and also when its run is
/// dropped in the middle: the call that was open then is there as `unfinished`.
struct Cost(Vec<Attempt>);

impl Drop for Cost {
    fn drop(&mut self) {
        #[allow(clippy::print_stderr)] // the log of the example
        for attempt in &self.0 {
            eprintln!("model: {attempt}");
        }
    }
}

/// Stands in for a model: the recorded answer, a piece at each tick of its clock. Yours calls your provider.
struct Slowly(Arc<Clock>);

pub(crate) enum Clock {
    Every(Duration),
    /// One tick for each line on the standard input.
    Lines(tokio::sync::Mutex<UnboundedReceiver<()>>),
}

impl Provider for Slowly {
    type Error = io::Error;

    /// The whole answer, which the kit asks for when it has a model repair one.
    async fn answer(&self, _: &ModelRequest<'_>) -> io::Result<Reply> {
        let call = ToolCall {
            name: "draw_surface".to_owned(),
            arguments: PLANNED.to_owned(),
        };
        Ok(Reply {
            calls: vec![call],
            ..Reply::default()
        })
    }
}

impl StreamingProvider for Slowly {
    type Parts = Writing;

    async fn stream(&self, _: &ModelRequest<'_>) -> io::Result<Writing> {
        Ok(Writing {
            clock: Arc::clone(&self.0),
            written: None,
        })
    }
}

/// An answer that is being written. A real one holds the response of the provider, and to drop it ends the request.
struct Writing {
    clock: Arc<Clock>,
    /// How many bytes. `None` before the call is named.
    written: Option<usize>,
}

impl ReplyParts for Writing {
    type Error = io::Error;

    async fn next(&mut self) -> io::Result<Piece> {
        let text = PLANNED.as_bytes();
        let Some(from) = self.written else {
            self.written = Some(0);
            let name = "draw_surface".to_owned();
            return Ok(Piece::Call { name });
        };
        if from == text.len() {
            let (cut_off, usage) = (false, Usage::default());
            return Ok(Piece::End { cut_off, usage });
        }
        match &*self.clock {
            Clock::Every(pause) => tokio::time::sleep(*pause).await,
            Clock::Lines(lines) => {
                let line = lines.lock().await.recv().await;
                line.ok_or(io::ErrorKind::UnexpectedEof)?;
            }
        }
        let to = text.len().min(from + PIECE);
        self.written = Some(to);
        Ok(Piece::Arguments(text[from..to].to_vec()))
    }
}

fn approval(input: &TrustedInput, question: &str) -> Interrupt {
    Interrupt {
        id: format!("{}/approval", input.run_id()),
        reason: "approval".to_owned(),
        message: Some(question.to_owned()),
        ..Default::default()
    }
}

/// Whether the page was asked where it is, and the person went on before it said so. A model reads it in
/// `answered_history` itself.
fn went_unanswered(input: &TrustedInput) -> bool {
    let told = input.answered_history();
    let before = told.iter().rev().nth(1).map(AsRef::as_ref);
    matches!(before, Some(Message::Tool(result)) if result.error.as_deref() == Some(NO_RESULT))
}

/// What the tool `locate` of the page gives back.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Located {
    town: String,
}

fn place(result: &ToolMessage) -> Option<String> {
    let ToolMessageContent::String(text) = &result.content else {
        return None;
    };
    serde_json::from_str::<Located>(text).ok().map(|it| it.town)
}

fn read(state: &Value) -> Option<Shopping> {
    Shopping::deserialize(state).ok()
}

fn words(question: &forma_ag_ui::types::UserMessage) -> Option<&str> {
    match &question.content {
        UserMessageContent::String(text) => Some(text),
        UserMessageContent::Array(_) => None,
    }
}

/// Why a run ended early. The run is dropped then, which ends its stream with an error.
#[derive(Debug)]
enum Failed {
    Surface(Vec<Problem>),
    Run(RunError<ThreadSinkError>),
    Model(DrawError<io::Error>),
}

impl From<RunError<ThreadSinkError>> for Failed {
    fn from(error: RunError<ThreadSinkError>) -> Self {
        Self::Run(error)
    }
}

impl std::fmt::Display for Failed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Surface(problems) => write!(f, "the surface cannot be painted: {problems:?}"),
            Self::Run(error) => error.fmt(f),
            // Its text says no more than the kind: a provider's error may hold a key.
            Self::Model(error) => error.fmt(f),
        }
    }
}

#[derive(Clone)]
struct App {
    agent: RunEndpoint,
    served: Arc<ServedCatalogs>,
    threads: Arc<MemoryThreadStore>,
    kit: Arc<ModelKit>,
    model: Arc<Slowly>,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.agent.clone()
    }
}

/// Stands in for your sign-in: it believes the name in the cookie `visitor`.
struct Visitor(String);

impl<S: Sync> FromRequestParts<S> for Visitor {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        let cookies = parts
            .headers
            .get(COOKIE)
            .and_then(|text| text.to_str().ok());
        let mut cookies = cookies.unwrap_or_default().split(';').map(str::trim);
        let name = cookies.find_map(|cookie| cookie.strip_prefix("visitor="));
        Ok(Self(name.ok_or(StatusCode::UNAUTHORIZED)?.to_owned()))
    }
}

impl Owner for Visitor {
    fn owner_key(&self) -> String {
        self.0.clone()
    }
}

/// The routes of the server.
pub(crate) fn router(clock: Clock) -> io::Result<Router> {
    let document = serde_json::from_str(CATALOG)?;
    // A kit whose drawings arrive in parts tells its model the order that shows something early.
    let kit = ModelKit::new(&document, INSTRUCTIONS).map_err(io::Error::other)?;
    let kit = kit.streaming();
    let catalog = Arc::clone(kit.catalog());
    let policy = allow_surfaces(DefaultTrustPolicy::new().allow_state(reads_as::<Shopping>));
    let locate = Tool {
        name: "locate".to_owned(),
        description: "Says in which town the person is".to_owned(),
        ..Default::default()
    };
    let policy = policy.allow_page_tool(locate, result_reads_as::<Located>);
    // The store is shared with the route that deletes.
    let threads = Arc::new(MemoryThreadStore::new());
    let app = App {
        agent: RunEndpoint::new(Arc::clone(&threads)).policy(policy),
        served: Arc::new(ServedCatalogs::new(vec![catalog])),
        threads,
        kit: Arc::new(kit),
        model: Arc::new(Slowly(Arc::new(clock))),
    };
    Ok(Router::new()
        .route("/agent", post(agent))
        .route("/threads/{id}", delete(forget))
        .with_state(app))
}

#[tokio::main]
async fn main() -> io::Result<()> {
    let clock = if std::env::var_os("STEP").is_some() {
        let (ticks, lines) = unbounded_channel();
        // The thread ends with the process, or when nothing reads its ticks any more.
        std::thread::spawn(move || {
            io::stdin()
                .lines()
                .all(|line| line.is_ok() && ticks.send(()).is_ok())
        });
        Clock::Lines(tokio::sync::Mutex::new(lines))
    } else {
        Clock::Every(Duration::from_millis(60))
    };
    let port = std::env::var("PORT").unwrap_or_else(|_| "0".to_owned());
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}")).await?;
    #[allow(clippy::print_stdout)] // the caller reads the address here
    {
        println!("listening on http://{}", listener.local_addr()?);
    }
    axum::serve(listener, router(clock)?).await
}
