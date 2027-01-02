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
//! | `POST /agent` | The agent, which is scripted: what a person adds with the button or says in words goes on the list. It asks before it does what `clear the list` says |
//!
//! With `STEP=1` the agent waits for a line on the standard input before it draws, and for another one before its run
//! ends. So you can load the page in the middle of a run. With `CHANGES=1` each line makes the next save find a thread
//! that somebody else has changed ([`restless`]). With `BESIDE=1` a second surface stands beside the list
//! ([`beside`]).
//!
//! This file is the application: its state, its conversation, the handler of its page, and how it starts.
//! [`agent`] has the surface and what the agent does, and [`visitor`] stands in for a sign-in.

use std::io;
use std::sync::{Arc, OnceLock};

use axum::extract::State;
use axum::http::StatusCode;
use axum::middleware::from_fn;
use axum::routing::get;
use axum::Router;
use forma_a2ui::conversation::{
    Conversation, Conversations, Failed, Failure, Options, Screen, Setup, Showing, Turn,
};
use forma_ag_ui::{MemoryThreadStore, RunEndpoint, ThreadStore};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, sw, PageHandle, PageResponse, RenderCtx};
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;

use visitor::Visitor;

mod agent;
mod beside;
mod restless;
#[cfg(test)]
mod tests;
#[path = "../../../../../examples/agent-ui/visitor.rs"]
mod visitor;

/// What `build.mjs` wrote: the page's module and script, the stylesheet, and the manifest that names them.
#[derive(Embed)]
#[folder = "../out/dist/"]
struct Assets;

const CATALOG: &str =
    include_str!("../../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");

/// What the page is given. The thread and the surface are not among it: the conversation puts them into the place.
#[derive(PageProps)]
struct List {}

/// What a thread remembers: the list. It is the server's, and no page sends it. A list that others see too is in
/// your database, and the state is `()` then.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Shopping {
    items: Vec<String>,
}

/// The conversation of this application: who somebody is, what a thread remembers, its screen, and its agent.
#[derive(Default)]
struct Shop {
    /// With `STEP=1`, the clock of the scripted agent.
    steps: OnceLock<Arc<Semaphore>>,
    /// With `BESIDE=1`, whether the screen has two surfaces.
    has_two: bool,
}

impl Conversation for Shop {
    type Owner = Visitor;
    type State = Shopping;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        // `showing.owner` and `showing.thread` say whose list it is, and which: for a list in your database.
        let draft = showing.entered.text("shopping", "draft");
        let screen = Screen::from(agent::screen(showing.catalogs, showing.state, draft)?);
        if !self.has_two {
            return Ok(screen);
        }
        let remark = showing.entered.text("beside", "remark");
        Ok(screen.and(beside::surface(showing.catalogs, showing.state, remark)?))
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        agent::reply(turn, self.steps.get()).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        log(failure);
    }
}

#[derive(Clone)]
struct App {
    talk: Conversations<Shop>,
    list: PageHandle<List>,
}

/// The page. It is the application's own handler: its props, its title, and one call for the surfaces of this
/// visitor's thread `shopping`. An application with several lists names each: `list-42`.
async fn show_list(State(app): State<App>, visitor: Visitor) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Shopping");
    let ctx = app.talk.serve(&visitor, "shopping", ctx).await;
    // The page's own response: `Cache-Control: no-store`, the nonce and the policy. It holds one person's list.
    let page = app.list.render(&List {}, &ctx).inspect_err(|why| log(why));
    page.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

/// The log of an example.
#[allow(clippy::print_stderr)]
fn log(what: &dyn std::fmt::Display) {
    eprintln!("shopping: {what}");
}

/// The first of the reasons why the pages cannot be loaded.
fn first<E: ToString>(errors: Vec<E>) -> io::Error {
    io::Error::other(errors.first().map_or(String::new(), ToString::to_string))
}

/// All that a request needs, made before the server listens. `origin` is your public origin, from your
/// configuration. Never from a request: its `Host` is the caller's word.
fn start(origin: &str, store: impl ThreadStore + 'static) -> io::Result<App> {
    // The page, as for any forma-server application.
    let manifest = assets::load_manifest::<Assets>().map_err(io::Error::other)?;
    let pages = load_ir_modules::<Assets>(&manifest).map_err(first)?;
    let list = pages.bind::<List>("list").map_err(first)?;
    pages.finalize().map_err(first)?;

    // The conversation. Each member has to be written, and what is wrong with one stops the server here: a view
    // that is missing or is not the file that was built, or a place that the page does not have.
    let setup = Setup {
        catalogs: &[CATALOG],
        manifest: &assets::asset::<Assets>("manifest.json").map_err(io::Error::other)?,
        file: &|file| assets::asset_bytes::<Assets>(file).map(|bytes| bytes.to_vec()),
        page: &|ctx| Ok(list.render(&List {}, ctx)?),
        places: &["list"],
        origin,
        path: "/list",
        label: "Assistant",
        locale: "en",
        // Here anybody may load the page, and each new visitor is a thread in memory. Sign people in, or keep
        // the threads where they expire.
        endpoint: RunEndpoint::new(store),
        options: Options::default(),
    };
    let shop = Shop {
        has_two: std::env::var_os("BESIDE").is_some(),
        ..Shop::default()
    };
    let talk = Conversations::new(shop, setup).map_err(io::Error::other)?;
    Ok(App { talk, list })
}

fn routes(app: App) -> Router {
    Router::new()
        .route("/list", get(show_list).layer(from_fn(visitor::sign_in)))
        .route("/agent", app.talk.agent())
        .route("/basket.svg", get(agent::basket))
        .route("/sw.js", get(sw::serve_sw::<Assets>))
        .route("/_assets/{*filename}", get(assets::serve_asset::<Assets>))
        .with_state(app)
}

#[tokio::main]
async fn main() -> io::Result<()> {
    sw::configure(sw::ServiceWorker::off()).map_err(io::Error::other)?;
    let port = std::env::var("PORT").unwrap_or_else(|_| "0".to_owned());
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}")).await?;
    let origin = format!("http://{}", listener.local_addr()?);
    // As a browser writes it: without the port that `http` has by itself.
    let origin = origin.strip_suffix(":80").unwrap_or(&origin).to_owned();
    let app = if std::env::var_os("CHANGES").is_some() {
        start(&origin, restless::Restless::at_each_line())?
    } else {
        start(&origin, MemoryThreadStore::new())?
    };
    if std::env::var_os("STEP").is_some() {
        agent::step_at_each_line(&app.talk.app().steps);
    }
    #[allow(clippy::print_stdout)] // the caller reads the address here
    {
        println!("listening on {origin}");
    }
    axum::serve(listener, routes(app)).await
}
