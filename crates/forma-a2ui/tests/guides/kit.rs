//! What the modules of the guides share: a page as `@getforma/build` writes it, a person, and a server that is
//! started as an application starts it. The page is `fixtures/served-page`, whose markup has the place `orders`.

use std::cell::RefCell;
use std::convert::Infallible;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{FromRequestParts, Request};
use axum::http::request::Parts;
use axum::routing::any;
use axum::Router;
use forma_a2ui::conversation::{Conversation, Conversations, Options, Setup, ThreadId};
use forma_a2ui::testing::SurfacePage;
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::Event;
use forma_ag_ui::{BoxFuture, Limits, MemoryThreadStore, Owner, RunEndpoint, StoreError, Stored, Thread, ThreadStore};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, PageHandle};
use rust_embed::Embed;
use serde_json::{json, Value};
use tower::ServiceExt;

thread_local! {
    /// What the code of a guide has written to its log. A test and its server run on one thread.
    static LOGGED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// Keeps a line of the log for the test.
pub(crate) fn log(line: String) {
    LOGGED.with_borrow_mut(|lines| lines.push(line));
}

/// The lines of the log since the last call.
pub(crate) fn logged() -> Vec<String> {
    LOGGED.take()
}

/// Stands for the logger of an application. A module takes it in under the name that its guide calls.
macro_rules! log_line {
    ($($words:tt)*) => { $crate::kit::log(format!($($words)*)) };
}
pub(crate) use log_line as eprintln;

#[derive(Embed)]
#[folder = "tests/fixtures/served-page/"]
struct Built;

/// What the page is given, as in the starter.
#[derive(PageProps)]
pub(crate) struct Home {}

/// Who somebody is, as in the starter: everybody is one person.
pub(crate) struct You;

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

/// The page of the fixture, bound as an application binds its own.
pub(crate) fn page() -> PageHandle<Home> {
    let manifest = assets::load_manifest::<Built>().expect("the manifest");
    let pages = load_ir_modules::<Built>(&manifest).expect("the module of the page");
    let page = pages.bind::<Home>("orders").expect("the page");
    pages.finalize().expect("every page is bound");
    page
}

/// Threads in memory, in a store that is away for one save when a test says so, as a database is for a moment.
#[derive(Default)]
pub(crate) struct Hiccup {
    threads: MemoryThreadStore,
    /// How many saves from now the one is that fails. Zero: none.
    fails_in: AtomicUsize,
}

impl Hiccup {
    /// The save that is the `nth` from now fails, and no other. In a run that shows its state once, the first save
    /// keeps what the request brought, and the second is the one of `show`.
    pub(crate) fn fail_save(&self, nth: usize) {
        self.fails_in.store(nth, Ordering::Relaxed);
    }
}

impl ThreadStore for Hiccup {
    fn load<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.threads.load(owner, id)
    }

    fn save<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        let left = self.fails_in.load(Ordering::Relaxed);
        self.fails_in.store(left.saturating_sub(1), Ordering::Relaxed);
        if left == 1 {
            return Box::pin(async { Err(StoreError::Failed("the database is away".into())) });
        }
        self.threads.save(owner, id, over, thread)
    }

    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.threads.delete(owner, id)
    }

    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.threads.delete_owner(owner)
    }
}

/// Hands `start` the setup of an application whose page is the fixture, with its threads in memory.
pub(crate) fn with_setup<T>(page: &PageHandle<Home>, start: impl FnOnce(Setup<'_>) -> T) -> T {
    with_setup_on(page, MemoryThreadStore::new(), start)
}

/// The same, with the threads in a store of the test's own.
pub(crate) fn with_setup_on<T>(
    page: &PageHandle<Home>,
    store: impl ThreadStore + 'static,
    start: impl FnOnce(Setup<'_>) -> T,
) -> T {
    let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
    start(Setup {
        catalogs: &[forma_a2ui::basic::CATALOG],
        manifest: &manifest,
        file: &|file| assets::asset_bytes::<Built>(file).map(|bytes| bytes.to_vec()),
        page: &|ctx| Ok(page.render(&Home {}, ctx)?),
        places: &["orders"],
        origin: "https://app.example",
        path: "/orders",
        label: "Assistant",
        locale: "en",
        // More requests in a minute than a person makes: a test makes them in a moment.
        endpoint: RunEndpoint::new(store).limits(Limits { requests_per_minute: 10_000, ..Limits::default() }),
        options: Options::default(),
    })
}

/// A server with the conversation of a guide, as it stands when it listens.
pub(crate) struct Server<C: Conversation<Owner = You>> {
    pub(crate) talk: Conversations<C>,
    /// The route of the agent as it stands now: a tab keeps the address and not the server.
    route: Arc<Mutex<Router>>,
}

impl<C: Conversation<Owner = You>> Server<C> {
    pub(crate) fn start(app: C) -> Self {
        Self::of(with_setup(&page(), |setup| Conversations::new(app, setup)).expect("it starts"))
    }

    /// The same, with its threads in a store that a test can disturb.
    pub(crate) fn start_on(app: C, store: Arc<Hiccup>) -> Self {
        Self::of(with_setup_on(&page(), store, |setup| Conversations::new(app, setup)).expect("it starts"))
    }

    /// A server around a conversation that a guide set up itself, as with a second catalog or with labels.
    pub(crate) fn of(talk: Conversations<C>) -> Self {
        let route = Router::new().route("/agent", talk.agent());
        Self { talk, route: Arc::new(Mutex::new(route)) }
    }

    /// Stops the server and starts it again at the same address. Its threads were in memory, so they are gone.
    pub(crate) fn start_again(&mut self, app: C) {
        let Self { talk, route } = Self::start(app);
        self.talk = talk;
        *self.route.lock().unwrap() = route.lock().unwrap().clone();
    }

    /// A tab of the person on the thread `name`, as `conversation` of the page's package talks.
    pub(crate) async fn tab(&self, name: &str) -> SurfacePage {
        let route = Arc::clone(&self.route);
        let router = Router::new().route(
            "/agent",
            any(move |request: Request| {
                let now = route.lock().unwrap().clone();
                now.oneshot(request)
            }),
        );
        let id = self.talk.open(&You, name).await;
        let page = TestPage::new(router, "/agent").on_thread(id.as_str()).naming_runs();
        let mut tab = SurfacePage::new(page, self.talk.catalogs().to_vec());
        open(&mut tab).await;
        tab
    }

    /// What the thread `name` remembers, as the store has it.
    pub(crate) async fn state(&self, name: &str) -> Value {
        let id = ThreadId::of(&You, name);
        let stored = self.talk.endpoint().store().load("you", id.as_str()).await;
        let thread = stored.expect("the store works").expect("a thread").thread;
        thread.state().cloned().unwrap_or(Value::Null)
    }
}

/// What a page does when it opens: it asks for its thread, and then for the screen as it is. Where a page has just left,
/// the run of that one is over first: until then the thread is busy.
pub(crate) async fn open(tab: &mut SurfacePage) {
    for _ in 0..1_000 {
        match tab.open().await {
            Err(refused) if refused.code == "THREAD_BUSY" => tokio::time::sleep(Duration::from_millis(5)).await,
            opened => {
                opened.expect("the page opens");
                return;
            }
        }
    }
    panic!("a run of this thread does not end");
}

/// The codes with which a run told the person that something was not done.
pub(crate) fn refused(events: &[Event]) -> Vec<String> {
    let told = events.iter().filter_map(|event| match event {
        Event::Custom(event) if event.name == forma_a2ui::conversation::REFUSED => event.value["code"].as_str(),
        _ => None,
    });
    told.map(str::to_owned).collect()
}

/// The kinds of the events of a run, in their order.
pub(crate) fn kinds(events: &[Event]) -> Vec<String> {
    events.iter().map(|event| json!(event)["type"].as_str().unwrap_or_default().to_owned()).collect()
}

/// The words of a piece of HTML, in their order, without its elements and its block.
pub(crate) fn words(html: &str) -> String {
    let html = html.split("<script type=\"application/json\">").next().unwrap_or_default();
    let mut words = String::new();
    let mut is_tag = false;
    for letter in html.chars() {
        match letter {
            '<' => is_tag = true,
            '>' => {
                is_tag = false;
                words.push(' ');
            }
            letter if !is_tag => words.push(letter),
            _ => {}
        }
    }
    words.split_whitespace().collect::<Vec<_>>().join(" ")
}
