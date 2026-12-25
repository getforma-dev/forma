//! A shopping list that the server draws in the page: a list, a field and a button.
//!
//! ```sh
//! cargo run -p forma-a2ui --features agui --example surface_server
//! ```
//!
//! It prints the address it listens on, and `PORT` picks the port. `POST /agent` takes an AG-UI `RunAgentInput`.
//! What the person says is something to buy, and so is what they type into the field before they press the button.
//!
//! | The person says | The agent |
//! |---|---|
//! | `clear the list` | Stops to ask for approval, and clears it in the run that brings a yes |
//! | `where can I buy this?` | Has the page say where it is, with its tool `locate` |
//! | anything else | Puts it on the list |
//!
//! `DELETE /threads/{id}` deletes a conversation of the visitor's, and all that was kept with it.

use std::io;
use std::sync::Arc;
use std::time::SystemTime;

use axum::extract::{FromRef, FromRequestParts, Path, State};
use axum::http::{header::COOKIE, request::Parts, StatusCode};
use axum::routing::{delete, post};
use axum::Router;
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

const CATALOG: &str =
    include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");

const CLEAR: &str = "clear the list";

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
            if let Err(error) = reply(&input, &page, run, surfaces).await {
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
    match bought {
        Some(CLEAR) => asks = Some("Clear the list?"),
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
    match asks {
        Some(question) => drop(run.interrupt(vec![approval(input, question)]).await?),
        None => drop(run.complete().await?),
    }
    Ok(())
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
        }
    }
}

#[derive(Clone)]
struct App {
    agent: RunEndpoint,
    served: Arc<ServedCatalogs>,
    threads: Arc<MemoryThreadStore>,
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

#[tokio::main]
async fn main() -> io::Result<()> {
    let document = serde_json::from_str(CATALOG)?;
    let catalog = Catalog::from_json(&document).map_err(io::Error::other)?;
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
        served: Arc::new(ServedCatalogs::new(vec![Arc::new(catalog)])),
        threads,
    };
    let app = Router::new()
        .route("/agent", post(agent))
        .route("/threads/{id}", delete(forget))
        .with_state(app);
    let port = std::env::var("PORT").unwrap_or_else(|_| "0".to_owned());
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}")).await?;
    #[allow(clippy::print_stdout)] // the caller reads the address here
    {
        println!("listening on http://{}", listener.local_addr()?);
    }
    axum::serve(listener, app).await
}
