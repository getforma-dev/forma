//! A shopping list whose first response already shows the agent's surface.
//!
//! ```sh
//! node e2e/agent-ui/served-page/build.mjs
//! cargo run --manifest-path e2e/agent-ui/served-page/server/Cargo.toml
//! ```
//!
//! It prints the address it listens on, and `PORT` picks the port. Open `/list`.
//!
//! | Route | What it does |
//! |---|---|
//! | `GET /list` | Draws the page, with the list as the thread has it: the surface is in the HTML |
//! | `POST /agent` | The agent, which is scripted: what a person adds with the button or says in words goes on the list |
//!
//! Three things make the served page work, and each is marked below: the views are loaded before the server
//! listens (1), what the surface offers is saved with the thread before the response leaves (2), and the surface
//! goes into its place in the page (3).

use std::collections::HashMap;
use std::io;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::header::{CONTENT_TYPE, COOKIE, SET_COOKIE};
use axum::http::{request::Parts, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use forma_a2ui::agui::{allow_surfaces, Asks, PageRequest, PageSurfaces};
use forma_a2ui::server::{views, with_surface};
use forma_a2ui::ssr::{Page, Views};
use forma_a2ui::typed::{path, Event};
use forma_a2ui::{Catalog, Problem, ServedCatalogs, Surface};
use forma_ag_ui::types::{UserMessage, UserMessageContent};
use forma_ag_ui::{
    reads_as, DefaultTrustPolicy, MemoryThreadStore, Owner, Rejection, Run, RunEndpoint, RunError,
    RunRequest, RunStream, StoreError, Thread, ThreadSink, ThreadSinkError, ThreadStore,
    TrustedInput,
};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, sw, PageHandle, RenderCtx};
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// What `build.mjs` wrote: the page's module and script, the stylesheet, and the manifest that names them.
#[derive(Embed)]
#[folder = "../out/dist/"]
struct Assets;

const CATALOG: &str =
    include_str!("../../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");

/// The builders of the catalog. Yours come from your build script: see `forma_a2ui::build`.
mod basic {
    include!("../../../../../crates/forma-a2ui/examples/builders/basic.rs");
}

#[cfg(test)]
mod tests;

/// The request names a thread that is not this visitor's: see [`ThreadIds`].
const NOT_THEIRS: Rejection = Rejection::ByApplication {
    status: 403,
    code: "OTHER_VISITOR",
    message: "This page was opened by somebody else. Load it again.",
};
/// The thread has a list that this version cannot read: see [`kept`].
const UNREADABLE: Rejection = Rejection::ByApplication {
    status: 500,
    code: "LIST_UNREADABLE",
    message: "The list cannot be read right now.",
};

/// What the page is given: the thread it talks about.
#[derive(PageProps)]
struct List {
    thread: String,
}

/// The state of a run, which is the list. The page keeps it and sends it with each request, and the thread has
/// the last one. A real list is in your database.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Shopping {
    items: Vec<String>,
}

fn read(state: &Value) -> Option<Shopping> {
    Shopping::deserialize(state).ok()
}

/// The list as the thread has it, and an empty one if no run has left any. `None` for a state that this version
/// cannot read, such as one of a later release after a rollback. That is not an empty list: a page that showed it
/// as one would save over the real list with its first press.
fn kept(thread: &Thread) -> Option<Shopping> {
    let Some(state) = thread.state() else {
        return Some(Shopping::default());
    };
    let shopping = read(state);
    if shopping.is_none() {
        // Without the state itself, which is what a person wrote.
        log("a stored list is of a shape that this version cannot read");
    }
    shopping
}

/// The surface for a state: one function, for the page handler and for the agent. `draft` is what stands in the
/// field.
fn screen(
    catalogs: &[Arc<Catalog>],
    shopping: &Shopping,
    draft: &str,
) -> Result<Surface, Vec<Problem>> {
    use basic::{Button, Column, Image, List, Text, TextField};

    let rows: Vec<Value> = shopping
        .items
        .iter()
        .map(|name| json!({ "name": name }))
        .collect();
    let add = Event::new("add").context("name", path("/draft"));
    let mut surface = Surface::new("shopping", catalogs)?;
    surface
        .add(
            "root",
            Column::new().children(["basket", "items", "draft", "add"]),
        )?
        // A relative address continues the address of the page: see `Page::address` below.
        .add(
            "basket",
            Image::new().url("/basket.svg").description("A basket"),
        )?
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

#[derive(Clone)]
struct App {
    agent: RunEndpoint,
    threads: Arc<MemoryThreadStore>,
    ids: Arc<ThreadIds>,
    served: Arc<ServedCatalogs>,
    catalogs: Arc<[Arc<Catalog>]>,
    views: Arc<[Views]>,
    list: PageHandle<List>,
    /// What the page will draw with. The server draws with the same, or the page does not keep the HTML.
    page: Arc<Page>,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.agent.clone()
    }
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

async fn show_list(State(app): State<App>, headers: HeaderMap) -> Response {
    let (visitor, is_new) = match Visitor::of(&headers) {
        Some(visitor) => (visitor, false),
        None => (Visitor::new(), true),
    };
    let ctx = RenderCtx::new().with_title("Shopping");
    // (3) The surface goes into its place. When it could not be drawn, the page leaves without it: the script finds
    // the place empty and asks the agent for a paint.
    let ctx = match drawn(&app, &visitor).await {
        Some(html) => match with_surface(ctx, "list", html) {
            Ok(ctx) => ctx,
            Err(other_language) => return failed(&other_language),
        },
        None => ctx,
    };
    let props = List {
        thread: app.ids.of(&visitor),
    };
    // The page's own response: `Cache-Control: no-store`, the nonce and the policy. It holds one person's list.
    let mut response = match app.list.render(&props, &ctx) {
        Ok(page) => page.into_response(),
        Err(error) => return failed(&error),
    };
    if is_new {
        let cookie = format!("visitor={}; Path=/; HttpOnly; SameSite=Strict", visitor.0);
        if let Ok(cookie) = HeaderValue::from_str(&cookie) {
            response.headers_mut().append(SET_COOKIE, cookie);
        }
    }
    response
}

/// The list as HTML, from the state that the thread has. `None` when it cannot be read, written or kept.
async fn drawn(app: &App, visitor: &Visitor) -> Option<forma_a2ui::ssr::SurfaceHtml> {
    let (owner, thread_id) = (visitor.owner_key(), app.ids.of(visitor));
    // Another tab may save the thread in between. Then read it again, once.
    for _ in 0..2 {
        let stored = app.threads.load(&owner, &thread_id).await.ok()?;
        let (mut thread, revision) = match stored {
            Some(stored) => (stored.thread, Some(stored.revision)),
            None => (Thread::default(), None),
        };
        let shopping = kept(&thread)?;
        let surface = screen(&app.catalogs, &shopping, "").ok()?;
        // The state goes into the document beside the HTML, and the page sends it back with its first request.
        let state = json!(shopping);
        let mut surfaces = PageSurfaces::of_thread(&thread);
        let html = surfaces
            .serve(&surface, Some(&state), &app.views, &app.page)
            .ok()?;

        // (2) Before the response leaves: a press on a served button is taken only from a thread that has
        // recorded what the surface offers. A page that is loaded again offers what it did, and saves nothing.
        let before = thread.clone();
        surfaces.keep_in(&mut thread);
        if thread == before {
            return Some(html);
        }
        let saved = app.threads.save(&owner, &thread_id, revision, &thread);
        match saved.await {
            Ok(_) => return Some(html),
            Err(StoreError::Conflict) => {}
            Err(_) => return None,
        }
    }
    None
}

fn failed(error: &dyn std::fmt::Display) -> Response {
    log(error);
    (StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error").into_response()
}

/// The log of an example.
#[allow(clippy::print_stderr)]
fn log(what: impl std::fmt::Display) {
    eprintln!("shopping: {what}");
}

/// The picture of the surface. Its address is relative, and the page's own origin is where media may come from.
async fn basket() -> impl IntoResponse {
    const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32" width="96" height="64"><path d="M6 12h36l-4 16H10z" fill="#d9c7a3" stroke="#6b5b3e" stroke-width="2"/><path d="M14 12c0-8 20-8 20 0" fill="none" stroke="#6b5b3e" stroke-width="2"/></svg>"##;
    ([(CONTENT_TYPE, "image/svg+xml")], SVG)
}

// ---------------------------------------------------------------------------
// The agent
// ---------------------------------------------------------------------------

async fn agent(
    State(app): State<App>,
    request: RunRequest<Visitor>,
) -> Result<RunStream, Rejection> {
    // A page stays open when somebody else signs in on the same browser. It then sends the list of the one before
    // under the cookie of the new one, and only the id of the thread tells.
    let thread_id = app.ids.of(&request.owner);
    if request.input().thread_id() != thread_id {
        return Err(NOT_THEIRS);
    }
    let stored = app
        .threads
        .load(&request.owner.owner_key(), &thread_id)
        .await
        .map_err(|_| Rejection::StoreFailed)?;
    let kept = kept(&stored.map_or_else(Thread::default, |stored| stored.thread));
    let kept = kept.ok_or(UNREADABLE)?;
    // The state of the request: of a served page, the one the document brought. A page that has none, because it was
    // served nothing or could not read it, goes on from the list that the thread has.
    let state = request.input().state();
    let shopping = if *state == json!({}) {
        kept
    } else {
        read(state).ok_or(UNREADABLE)?
    };
    // What this visitor's thread has kept: also what the page handler recorded when it served the surface.
    let surfaces = PageSurfaces::of(request.input());
    // An HTTP 422 when the page has none of these catalogs.
    let page = PageRequest::read(request.input(), &app.served, &surfaces, SystemTime::now())?;
    request
        .respond(move |input, run| async move {
            if let Err(error) = reply(&input, &page, shopping, run, surfaces).await {
                log(error); // the page has its RUN_ERROR
            }
        })
        .await
}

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

async fn reply(
    input: &TrustedInput,
    page: &PageRequest,
    mut shopping: Shopping,
    mut run: Run<ThreadSink>,
    mut surfaces: PageSurfaces,
) -> Result<(), Failed> {
    let typed = page
        .data
        .as_ref()
        .and_then(|data| data.surfaces.get("shopping")?.get("draft")?.as_str());
    let mut draft = typed.unwrap_or_default();
    // What the page shows, when it asks for changes only. The first request after a served page names no surface,
    // so that run paints in full, and the page keeps its nodes.
    let shown = page.shown("shopping").and_then(read);
    let old = shown.and_then(|shown| screen(&page.catalogs, &shown, draft).ok());

    // The script: what a person adds with the button, or says in words, goes on the list.
    let bought = match &page.asks {
        Asks::Action(action) if action.name == "add" => {
            draft = "";
            action.context.get("name").and_then(Value::as_str)
        }
        Asks::Question => input.question().and_then(words),
        // `Paint`, and a press that was refused: the page gets the surface as it is.
        _ => None,
    };
    if let Some(name) = bought.map(str::trim).filter(|name| !name.is_empty()) {
        shopping.items.push(name.to_owned());
    }
    if json!(shopping) != *input.state() {
        run.state_snapshot(json!(shopping)).await?;
    }

    let new = screen(&page.catalogs, &shopping, draft).map_err(Failed::Surface)?;
    let update = surfaces.show(old.as_ref(), &new).map_err(Failed::Surface)?;
    surfaces.keep(&mut run); // before the page can press anything on it
    update.send(&mut run).await?;
    run.complete().await?;
    Ok(())
}

fn words(question: &UserMessage) -> Option<&str> {
    match &question.content {
        UserMessageContent::String(text) => Some(text),
        UserMessageContent::Array(_) => None,
    }
}

/// Stands in for your sign-in: it believes the name in the cookie `visitor`, and the page gives a new visitor one.
struct Visitor(String);

impl Visitor {
    fn new() -> Self {
        // A session id comes from your sign-in.
        Self(format!("visitor-{:016x}", random()))
    }

    fn of(headers: &HeaderMap) -> Option<Self> {
        let cookies = headers.get(COOKIE).and_then(|text| text.to_str().ok());
        let mut cookies = cookies.unwrap_or_default().split(';').map(str::trim);
        let name = cookies.find_map(|cookie| cookie.strip_prefix("visitor="));
        name.map(|name| Self(name.to_owned()))
    }
}

/// Random enough for an example.
fn random() -> u64 {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    RandomState::new().build_hasher().finish()
}

/// The thread of each visitor, who has one list. An application with several gives each its own thread.
///
/// The id is random and the visitor's own, never a constant such as `"shopping"`: it is all that tells the page of
/// one person from the page of another when both send the same cookie. Keep it where you keep the visitor: here
/// that is in memory, like the threads.
#[derive(Default)]
struct ThreadIds(Mutex<HashMap<String, String>>);

impl ThreadIds {
    fn of(&self, visitor: &Visitor) -> String {
        let mut ids = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        ids.entry(visitor.0.clone())
            .or_insert_with(|| format!("shopping-{:016x}", random()))
            .clone()
    }
}

impl<S: Sync> FromRequestParts<S> for Visitor {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        Self::of(&parts.headers).ok_or(StatusCode::UNAUTHORIZED)
    }
}

impl Owner for Visitor {
    fn owner_key(&self) -> String {
        self.0.clone()
    }
}

// ---------------------------------------------------------------------------
// Before the server listens
// ---------------------------------------------------------------------------

fn refuse_to_start(what: impl std::fmt::Display) -> io::Error {
    io::Error::other(what.to_string())
}

/// All that a request needs. `origin` is your public origin, from your configuration. Never from a request: its
/// `Host` is the caller's word.
fn start(origin: &str) -> io::Result<App> {
    let catalog = Catalog::from_json(&serde_json::from_str(CATALOG)?).map_err(refuse_to_start)?;
    let catalog = Arc::new(catalog);

    // (1) The compiled views of the catalog, found through the build's manifest and each held to its digest.
    // A view that is missing or cannot be drawn stops the server here, and no request.
    let manifest = assets::asset::<Assets>("manifest.json").map_err(refuse_to_start)?;
    let embedded = |file: &str| assets::asset_bytes::<Assets>(file).map(|bytes| bytes.to_vec());
    let views = [views(&manifest, Arc::clone(&catalog), embedded).map_err(refuse_to_start)?];

    // The page, as for any forma-server application.
    let manifest = assets::load_manifest::<Assets>().map_err(refuse_to_start)?;
    let first =
        |errors: Vec<_>| refuse_to_start(errors.first().map_or(String::new(), ToString::to_string));
    let pages = load_ir_modules::<Assets>(&manifest).map_err(|errors| {
        refuse_to_start(errors.first().map_or(String::new(), ToString::to_string))
    })?;
    let list = pages.bind::<List>("list").map_err(first)?;
    pages.finalize().map_err(|errors| {
        refuse_to_start(errors.first().map_or(String::new(), ToString::to_string))
    })?;

    let page = Page {
        locale: "en".to_owned(),
        time_zone: None,
        // Where pictures may come from. A page starts with its own origin, so the server names the same.
        media_origins: vec![origin.to_owned()],
        label: "Assistant".to_owned(),
        // Where the page is. Without it a relative address of media is left out of the HTML, and the page
        // draws such a surface again in place of taking it over.
        address: Some(format!("{origin}/list")),
    };

    let policy = allow_surfaces(DefaultTrustPolicy::new().allow_state(reads_as::<Shopping>));
    let threads = Arc::new(MemoryThreadStore::new());
    Ok(App {
        agent: RunEndpoint::new(Arc::clone(&threads)).policy(policy),
        threads,
        ids: Arc::default(),
        served: Arc::new(ServedCatalogs::new(vec![Arc::clone(&catalog)])),
        catalogs: Arc::new([catalog]),
        views: Arc::new(views),
        list,
        page: Arc::new(page),
    })
}

fn routes(app: App) -> Router {
    Router::new()
        .route("/list", get(show_list))
        .route("/agent", post(agent))
        .route("/basket.svg", get(basket))
        .route("/sw.js", get(sw::serve_sw::<Assets>))
        .route("/_assets/{*filename}", get(assets::serve_asset::<Assets>))
        .with_state(app)
}

#[tokio::main]
async fn main() -> io::Result<()> {
    sw::configure(sw::ServiceWorker::off()).map_err(refuse_to_start)?;
    let port = std::env::var("PORT").unwrap_or_else(|_| "0".to_owned());
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}")).await?;
    let origin = format!("http://{}", listener.local_addr()?);
    let app = routes(start(&origin)?);
    #[allow(clippy::print_stdout)] // the caller reads the address here
    {
        println!("listening on {origin}");
    }
    axum::serve(listener, app).await
}
