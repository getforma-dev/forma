//! A shopping list that the server draws in the page: a list, a field and a button.
//!
//! ```sh
//! cargo run -p forma-a2ui --features agui --example surface_server
//! ```
//!
//! It prints the address it listens on, and `PORT` picks the port. `POST /agent` takes an AG-UI `RunAgentInput`.
//! What the person says is something to buy, and so is what they type into the field before they press the button.

use std::collections::BTreeMap;
use std::io;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{header::COOKIE, request::Parts, StatusCode};
use axum::routing::post;
use axum::Router;
use forma_a2ui::agui::{allow_surfaces, Asks, PageRequest, PageSurfaces};
use forma_a2ui::{Catalog, Problem, ServedCatalogs, Surface};
use forma_ag_ui::types::UserMessageContent;
use forma_ag_ui::{
    reads_as, DefaultTrustPolicy, MemoryThreadStore, Owner, Rejection, Run, RunEndpoint, RunError,
    RunRequest, RunStream, ThreadSink, ThreadSinkError, TrustedInput,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const CATALOG: &str =
    include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");

/// The state of a run. The page keeps it and sends it with each request, at first as `{}`. A real list is in your
/// database.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Shopping {
    items: Vec<String>,
}

/// The surface for a state. `draft` is what stands in the field.
fn screen(
    catalogs: &[Arc<Catalog>],
    shopping: &Shopping,
    draft: &str,
) -> Result<Surface, Vec<Problem>> {
    let rows: Vec<Value> = shopping
        .items
        .iter()
        .map(|name| json!({ "name": name }))
        .collect();
    let mut surface = Surface::new("shopping", catalogs)?;
    surface
        .component("root", "Column", json!({ "children": ["items", "draft", "add"] }))?
        .component("items", "List", json!({ "children": { "componentId": "item", "path": "/items" } }))?
        .component("item", "Text", json!({ "text": { "@path": "name" } }))?
        .component("draft", "TextField", json!({ "label": "To buy", "value": { "@path": "/draft" } }))?
        .component("add", "Button", json!({
            "child": "add_label",
            "action": { "event": { "name": "add", "context": { "name": { "@path": "/draft" } } } }
        }))?
        .component("add_label", "Text", json!({ "text": "Add" }))?
        .data("/items", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model(); // so that a request says what was typed
    Ok(surface)
}

async fn agent(
    State(app): State<App>,
    request: RunRequest<Visitor>,
) -> Result<RunStream, Rejection> {
    // A thread id alone says nothing: anyone can send it.
    let thread = (
        request.owner.owner_key(),
        request.input().thread_id().to_owned(),
    );
    let surfaces = app.surfaces.of(&thread);
    // An HTTP 422 when the page has none of these catalogs.
    let page = PageRequest::read(request.input(), &app.served, &surfaces, SystemTime::now())?;
    request
        .respond(move |input, run| async move {
            let keep = |surfaces: &PageSurfaces| app.surfaces.keep(&thread, surfaces);
            if let Err(error) = reply(&input, &page, run, surfaces, keep).await {
                #[allow(clippy::print_stderr)] // the page has its RUN_ERROR, this is the log
                {
                    eprintln!("agent: {error}");
                }
            }
        })
        .await
}

async fn reply(
    input: &TrustedInput,
    page: &PageRequest,
    mut run: Run<ThreadSink>,
    mut surfaces: PageSurfaces,
    keep: impl Fn(&PageSurfaces),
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
    if let Some(name) = bought.filter(|name| !name.trim().is_empty()) {
        shopping.items.push(name.to_owned());
        run.state_snapshot(json!(shopping)).await?;
        run.text(
            format!("{}/answer", input.run_id()),
            format!("{name} is on the list."),
        )
        .await?;
    }

    let new = screen(&page.catalogs, &shopping, draft).map_err(Failed::Surface)?;
    let update = surfaces.show(old.as_ref(), &new).map_err(Failed::Surface)?;
    keep(&surfaces); // before the page can press anything on it
    update.send(&mut run).await?;
    run.complete().await?;
    Ok(())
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
    surfaces: Surfaces,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.agent.clone()
    }
}

/// What each thread's page has. The endpoint lets a thread have one run at a time, so nothing comes between.
///
/// This one only grows, and keeps what was typed after its thread is gone. A real server keeps both in one row, so that
/// they expire and are deleted together.
#[derive(Clone, Default)]
struct Surfaces(Arc<Mutex<BTreeMap<Thread, PageSurfaces>>>);

/// The visitor, and the id of the thread.
type Thread = (String, String);

impl Surfaces {
    fn of(&self, thread: &Thread) -> PageSurfaces {
        let all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.get(thread).cloned().unwrap_or_default()
    }

    fn keep(&self, thread: &Thread, surfaces: &PageSurfaces) {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.insert(thread.clone(), surfaces.clone());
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
    let app = Router::new().route("/agent", post(agent)).with_state(App {
        agent: RunEndpoint::new(MemoryThreadStore::new()).policy(policy),
        served: Arc::new(ServedCatalogs::new(vec![Arc::new(catalog)])),
        surfaces: Surfaces::default(),
    });
    let port = std::env::var("PORT").unwrap_or_else(|_| "0".to_owned());
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}")).await?;
    #[allow(clippy::print_stdout)] // the caller reads the address here
    {
        println!("listening on http://{}", listener.local_addr()?);
    }
    axum::serve(listener, app).await
}
