//! A board for an operator who asks about numbers.
//!
//! ```sh
//! node examples/agent-ui/board/build.mjs
//! cargo run --manifest-path examples/agent-ui/board/server/Cargo.toml
//! ```
//!
//! It prints the address it listens on, and `FORMA_PORT` picks the port.
//!
//! This file is the application: its conversation, the handler of its page, and how it starts. [`agent`] is what
//! the agent does.

use std::fmt::Display;

use axum::extract::State;
use axum::http::StatusCode;
use axum::middleware::from_fn;
use axum::routing::get;
use axum::Router;
use forma_a2ui::basic;
use forma_a2ui::conversation::{Conversation, Conversations, Failed, Failure, Screen, Setup, Showing, Turn};
use forma_ag_ui::{DefaultTrustPolicy, MemoryThreadStore, RunEndpoint};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, sw, PageHandle, PageResponse, RenderCtx};
use rust_embed::Embed;

use visitor::Visitor;

mod agent;
/// The call to a model, which the starter has: `packages/create-app/unreleased/agent-surface/src/model.rs`.
#[cfg(feature = "model")]
#[path = "../../../../../packages/create-app/unreleased/agent-surface/src/model.rs"]
mod model;
#[path = "../../../visitor.rs"]
mod visitor;

/// What a model is told of the catalog Forma Data: the text that is generated with the catalog.
#[cfg(feature = "model")]
const DATA_INSTRUCTIONS: &str = include_str!("../../../../../packages/a2ui-data/src/generated/instructions.md");

/// What `build.mjs` wrote.
#[derive(Embed)]
#[folder = "../out/dist/"]
struct Assets;

#[derive(PageProps)]
struct Home {}

/// The conversation of this application, with its store.
pub(crate) struct Board {
    pub(crate) store: agent::Store,
    #[cfg(feature = "model")]
    pub(crate) model: Option<model::Model>,
}

impl Conversation for Board {
    type Owner = Visitor;
    /// A thread remembers nothing: everything is in the store.
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(agent::screen(&self.store, &showing.owner.0, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        agent::reply(turn, self).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        tracing::warn!("{failure}");
    }
}

#[derive(Clone)]
struct App {
    talk: Conversations<Board>,
    page: PageHandle<Home>,
}

/// The page, with the board of this visitor's thread in its place.
async fn home(State(app): State<App>, visitor: Visitor) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Stations");
    let ctx = app.talk.serve(&visitor, "board", ctx).await;
    let page = app.page.render(&Home {}, &ctx).inspect_err(|why| tracing::error!("{why}"));
    page.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

/// The model draws with both catalogs. It names a component, and the kit writes which catalog that is of.
#[cfg(feature = "model")]
fn with_both(mut model: model::Model, data: &str) -> Result<model::Model, forma_a2ui::CatalogError> {
    let document = serde_json::from_str(data).unwrap_or_else(|error| stop(error));
    model.kit = model.kit.with_catalog(&document, DATA_INSTRUCTIONS)?;
    Ok(model)
}

/// Says why the server cannot start, and ends it.
fn stop(why: impl Display) -> ! {
    eprintln!("\n  {why}\n");
    std::process::exit(1)
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();
    let manifest = assets::load_manifest::<Assets>().unwrap_or_else(|error| stop(error));
    let pages = load_ir_modules::<Assets>(&manifest).unwrap_or_else(|errors| stop(&errors[0]));
    let page = pages.bind::<Home>("page").unwrap_or_else(|errors| stop(&errors[0]));
    pages.finalize().unwrap_or_else(|errors| stop(&errors[0]));
    sw::configure(sw::ServiceWorker::off()).unwrap_or_else(|error| stop(error));

    let port = std::env::var("FORMA_PORT").map_or(Ok(3000), |port| port.parse::<u16>());
    let port = port.unwrap_or_else(|_| stop("FORMA_PORT must be a number from 0 to 65535"));
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await;
    let listener = listener.unwrap_or_else(|error| stop(format!("Port {port}: {error}")));
    let origin = listener.local_addr().map(|address| format!("http://{address}"));
    let origin = origin.unwrap_or_else(|error| stop(error));

    // The document of Forma Data is in the build's output, because the build names the package.
    let data = assets::asset::<Assets>("a2ui/catalogs/data/v1/catalog.json").unwrap_or_else(|error| stop(error));
    let setup = Setup {
        catalogs: &[basic::CATALOG, &data],
        manifest: &assets::asset::<Assets>("manifest.json").unwrap_or_else(|error| stop(error)),
        file: &|file| assets::asset_bytes::<Assets>(file).map(|bytes| bytes.to_vec()),
        page: &|ctx| page.render(&Home {}, ctx),
        places: &["board"],
        origin: &origin,
        path: "/",
        media_origins: None,
        time_zone: None,
        label: "Assistant",
        label_of: None,
        locale: "en",
        // Anybody may load the page, and each new visitor is a thread in memory. Sign people in, or keep the threads
        // where they expire.
        endpoint: RunEndpoint::new(MemoryThreadStore::new()),
        policy: DefaultTrustPolicy::new(),
    };
    let board = Board {
        store: agent::Store::invented(),
        #[cfg(feature = "model")]
        model: model::Model::from_env(agent::ABOUT)
            .unwrap_or_else(|error| stop(error))
            .map(|model| with_both(model, &data).unwrap_or_else(|error| stop(error))),
    };
    let talk = Conversations::new(board, setup).unwrap_or_else(|error| stop(error));
    let routes = Router::new()
        .route("/", get(home).layer(from_fn(visitor::sign_in)))
        .route("/agent", talk.agent())
        .route("/favicon.ico", get(|| async { StatusCode::NO_CONTENT }))
        .route("/sw.js", get(sw::serve_sw::<Assets>))
        .route("/_assets/{*filename}", get(assets::serve_asset::<Assets>))
        .with_state(App { talk, page: page.clone() });
    println!("FORMA_LISTENING {origin}");
    axum::serve(listener, routes).await.unwrap_or_else(|error| stop(error));
}
