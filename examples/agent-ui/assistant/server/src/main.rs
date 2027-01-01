//! An assistant that holds a whole conversation.
//!
//! ```sh
//! node examples/agent-ui/assistant/build.mjs
//! cargo run --manifest-path examples/agent-ui/assistant/server/Cargo.toml
//! ```
//!
//! It prints the address it listens on, and `FORMA_PORT` picks the port. With `STEP=1` the agent takes one step for
//! each line on the standard input, so you can load the page in the middle of an answer. With `NOW=1800000000` the clock
//! stands still at that many seconds after 1970.
//!
//! This file is the application: its conversation, the handler of its page, and how it starts. [`agent`] is what
//! the agent does.

use std::fmt::Display;
use std::time::{Duration, SystemTime};

use axum::extract::State;
use axum::http::StatusCode;
use axum::middleware::{from_fn, from_fn_with_state};
use axum::routing::get;
use axum::Router;
use forma_a2ui::basic;
use forma_a2ui::conversation::{Conversation, Conversations, Failed, Failure, Options, Screen, Setup, Showing, Turn};
use forma_ag_ui::{MemoryThreadStore, RunEndpoint};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, sw, PageHandle, PageResponse, RenderCtx};
use rust_embed::Embed;

use pace::Pace;
use visitor::Visitor;

mod agent;
/// The call to a model, which the starter has: `packages/create-app/unreleased/agent-surface/src/model.rs`.
#[cfg(feature = "model")]
#[path = "../../../../../packages/create-app/unreleased/agent-surface/src/model.rs"]
mod model;
#[path = "../../../origin.rs"]
mod origin;
#[path = "../../../pace.rs"]
mod pace;
#[cfg(test)]
mod tests;
#[path = "../../../visitor.rs"]
mod visitor;

/// What `build.mjs` wrote.
#[derive(Embed)]
#[folder = "../out/dist/"]
struct Assets;

#[derive(PageProps)]
struct Home {}

/// The conversation of this application.
pub(crate) struct Assistant {
    pub(crate) pace: Pace,
    /// Where the clock stands, when it is not the system's.
    now: Option<SystemTime>,
    #[cfg(feature = "model")]
    pub(crate) model: Option<model::Model>,
}

impl Assistant {
    pub(crate) fn now(&self) -> SystemTime {
        self.now.unwrap_or_else(SystemTime::now)
    }
}

impl Conversation for Assistant {
    type Owner = Visitor;
    type State = agent::Plans;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(agent::screen(showing.state, self.now(), showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        agent::reply(turn, self).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        tracing::warn!("{failure}");
    }

    /// What each request to the model cost, also when the person leaves in the middle of an answer.
    #[cfg(feature = "model")]
    fn attempted(&self, attempt: &forma_a2ui::agent::Attempt) {
        tracing::info!("{attempt}");
    }
}

#[derive(Clone)]
struct App {
    talk: Conversations<Assistant>,
    page: PageHandle<Home>,
}

/// The page, with the screens of this visitor's thread `plans` in its place.
async fn home(State(app): State<App>, visitor: Visitor) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Subscriptions");
    let ctx = app.talk.serve(&visitor, "plans", ctx).await;
    let page = app.page.render(&Home {}, &ctx).inspect_err(|why| tracing::error!("{why}"));
    page.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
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
    let now = std::env::var("NOW")
        .ok()
        .map(|now| now.parse::<u32>().unwrap_or_else(|_| stop("NOW must be a number of seconds")));
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await;
    let listener = listener.unwrap_or_else(|error| stop(format!("Port {port}: {error}")));
    let origin = listener.local_addr().map(origin::of).unwrap_or_else(|error| stop(error));

    let setup = Setup {
        catalogs: &[basic::CATALOG],
        manifest: &assets::asset::<Assets>("manifest.json").unwrap_or_else(|error| stop(error)),
        file: &|file| assets::asset_bytes::<Assets>(file).map(|bytes| bytes.to_vec()),
        page: &|ctx| Ok(page.render(&Home {}, ctx)?),
        places: &["screens"],
        origin: &origin,
        path: "/",
        label: "Assistant",
        locale: "en",
        // Anybody may load the page, and each new visitor is a thread in memory. Sign people in, or keep the threads
        // where they expire.
        endpoint: RunEndpoint::new(MemoryThreadStore::new()),
        options: Options::default(),
    };
    let assistant = Assistant {
        pace: Pace::from_env(),
        now: now.map(|now| SystemTime::UNIX_EPOCH + Duration::from_secs(now.into())),
        #[cfg(feature = "model")]
        model: model::Model::from_env(agent::ABOUT).unwrap_or_else(|error| stop(error)),
    };
    let talk = Conversations::new(assistant, setup).unwrap_or_else(|error| stop(error));
    let routes = Router::new()
        .route("/", get(home).layer(from_fn(visitor::sign_in)))
        .route("/agent", talk.agent())
        .route("/favicon.ico", get(|| async { StatusCode::NO_CONTENT }))
        .route("/sw.js", get(sw::serve_sw::<Assets>))
        .route("/_assets/{*filename}", get(assets::serve_asset::<Assets>))
        .with_state(App { talk, page: page.clone() })
        .layer(from_fn_with_state(origin.clone(), origin::known_host));
    println!("FORMA_LISTENING {origin}");
    axum::serve(listener, routes).await.unwrap_or_else(|error| stop(error));
}
