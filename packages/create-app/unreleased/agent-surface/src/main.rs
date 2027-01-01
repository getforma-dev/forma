//! The server: the page, who somebody is, and how it starts. What the agent does is in `agent.rs`.

use std::convert::Infallible;
use std::fmt::Display;

use axum::extract::{FromRequestParts, Request, State};
use axum::http::uri::{Authority, Uri};
use axum::http::{header::HOST, request::Parts, StatusCode};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::get;
use axum::Router;
use forma_a2ui::basic;
use forma_a2ui::conversation::{Conversation, Conversations, Failed, Failure, Options, Screen, Setup, Showing, Turn};
use forma_ag_ui::{MemoryThreadStore, Owner, RunEndpoint};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, sw, PageHandle, PageResponse, RenderCtx};
use rust_embed::Embed;

mod agent;
#[cfg(feature = "model")]
mod model;

/// What `npm run build` wrote: the page, its script and stylesheet, and the views of the catalog.
#[derive(Embed)]
#[folder = "admin/dist/"]
struct Assets;

/// What the page is given. The agent's screen is not among it: the conversation puts it into its place.
#[derive(PageProps)]
struct Home {}

/// Who somebody is. Here everybody is one person, which is right while the server listens on your machine alone.
/// Put what your sign-in knows in its place: a thread is kept by `owner_key`, and nobody gets another person's.
struct You;

impl Owner for You {
    fn owner_key(&self) -> String {
        "you".to_owned()
    }
}

impl<S: Sync> FromRequestParts<S> for You {
    type Rejection = Infallible;

    async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, Infallible> {
        Ok(Self)
    }
}

/// The conversation: what a thread remembers, the screen for it, and what the agent does with one request.
struct Agent {
    #[cfg(feature = "model")]
    model: Option<model::Model>,
}

impl Conversation for Agent {
    type Owner = You;
    type State = agent::Bill;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        // A model draws its own screen, when it is asked.
        #[cfg(feature = "model")]
        if self.model.is_some() {
            return Ok(Screen::empty());
        }
        Ok(agent::screen(showing.state, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        #[cfg(feature = "model")]
        if let Some(model) = &self.model {
            // `drawing.with_data(..)` gives the model records of yours. It can show them, and is told no value.
            return model.draw(turn, "answer", |drawing| drawing).await;
        }
        agent::reply(turn).await
    }

    /// Whatever the conversation could not do, with a code and without a word of a person.
    fn failed(&self, failure: &Failure<'_>) {
        tracing::warn!("{failure}");
    }
}

#[derive(Clone)]
struct App {
    talk: Conversations<Agent>,
    page: PageHandle<Home>,
}

/// The page. `serve` puts the screen of this person's thread `bill` into the place of the markup. The response has the
/// policy for its nonce and `Cache-Control: no-store`.
async fn home(State(app): State<App>) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Split the bill");
    let ctx = app.talk.serve(&You, "bill", ctx).await;
    let page = app.page.render(&Home {}, &ctx).inspect_err(|why| tracing::error!("{why}"));
    page.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

/// Answers only to the names of this machine and to that of `origin`, so that no site can point a name of its own at this
/// machine and read what is here.
async fn known_host(State(origin): State<String>, request: Request, next: Next) -> Response {
    let is_here = |name: &str| ["localhost", "127.0.0.1", "[::1]"].contains(&name);
    let uri: Uri = origin.parse().unwrap_or_default();
    let own = uri.host().unwrap_or_default();
    let host = request.headers().get(HOST).and_then(|host| host.to_str().ok()?.parse::<Authority>().ok());
    match host.as_ref().map(Authority::host) {
        Some(name) if name == own || is_here(name) && !is_here(own) => next.run(request).await,
        // `localhost` beside `127.0.0.1`. A page has one address: at another one it would draw its screen twice.
        Some(name) if is_here(name) => Redirect::temporary(&format!("{origin}{}", request.uri())).into_response(),
        _ => StatusCode::FORBIDDEN.into_response(),
    }
}

/// Says why the server cannot start, and ends it.
fn stop(why: impl Display) -> ! {
    eprintln!("\n  {why}\n");
    std::process::exit(1)
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();
    if Assets::get("manifest.json").is_none() {
        stop("The page is not built yet. Run: cd admin && npm ci && npm run build");
    }
    // The page, as for every forma-server application. What is wrong with it stops the server here.
    let manifest = assets::load_manifest::<Assets>().unwrap_or_else(|error| stop(error));
    let pages = load_ir_modules::<Assets>(&manifest).unwrap_or_else(|errors| stop(&errors[0]));
    let page = pages.bind::<Home>("app").unwrap_or_else(|errors| stop(&errors[0]));
    pages.finalize().unwrap_or_else(|errors| stop(&errors[0]));
    sw::configure(sw::ServiceWorker::off()).unwrap_or_else(|error| stop(error));

    // Loopback only. FORMA_PORT picks the port, and 0 asks the system for a free one.
    let port = std::env::var("FORMA_PORT").map_or(Ok(3000), |port| port.parse::<u16>());
    let port = port.unwrap_or_else(|_| stop("FORMA_PORT must be a number from 0 to 65535"));
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await;
    let listener = listener.unwrap_or_else(|error| stop(format!("Port {port}: {error}")));
    let origin = listener.local_addr().map(|address| format!("http://{address}"));
    let origin = origin.unwrap_or_else(|error| stop(error));
    // As a browser writes it, which `Setup::origin` asks for: without the port that `http` has by itself.
    let origin = origin.strip_suffix(":80").unwrap_or(&origin).to_owned();

    // The conversation, made once. A view that is missing, or a place that the page does not have, stops the server.
    let setup = Setup {
        catalogs: &[basic::CATALOG],
        manifest: &assets::asset::<Assets>("manifest.json").unwrap_or_else(|error| stop(error)),
        file: &|file| assets::asset_bytes::<Assets>(file).map(|bytes| bytes.to_vec()),
        page: &|ctx| Ok(page.render(&Home {}, ctx)?),
        places: &["screen"],
        // Your public origin and the path of the page, from your configuration and never from a request.
        origin: &origin,
        path: "/",
        // The agent's name, which stands above its screen.
        label: "Assistant",
        locale: "en",
        // The threads are in memory, and are gone when the server stops.
        endpoint: RunEndpoint::new(MemoryThreadStore::new()),
        options: Options::default(),
    };
    let agent = Agent {
        #[cfg(feature = "model")]
        model: model::Model::from_env(agent::ABOUT).unwrap_or_else(|error| stop(error)),
    };
    #[cfg(not(feature = "model"))]
    if std::env::var_os("ANTHROPIC_API_KEY").is_some() {
        eprintln!("ANTHROPIC_API_KEY is set, and this build has no model: run `cargo run --features model`.");
    }
    let talk = Conversations::new(agent, setup).unwrap_or_else(|error| stop(error));

    let routes = Router::new()
        .route("/", get(home))
        .route("/agent", talk.agent())
        .route("/favicon.ico", get(|| async { StatusCode::NO_CONTENT }))
        .route("/sw.js", get(sw::serve_sw::<Assets>))
        .route("/_assets/{*filename}", get(assets::serve_asset::<Assets>))
        .with_state(App { talk, page: page.clone() })
        .layer(from_fn_with_state(origin.clone(), known_host));
    // Printed only while this process owns the port.
    println!("FORMA_LISTENING {origin}");
    axum::serve(listener, routes).await.unwrap_or_else(|error| stop(error));
}
