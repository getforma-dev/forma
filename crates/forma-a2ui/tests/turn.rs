//! What a reply no longer writes by hand (FORMA-646): a model draws in one call, a press is told to a model without
//! the application's records, and the page runs a tool in one line. No test here calls a model: `Recorded` answers
//! from a list.
//!
//! `fixtures/served-page` is what `@getforma/build` writes for an application whose page has the place `orders`.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::convert::Infallible;
use std::future::pending;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::Router;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use forma_a2ui::agent::{
    Attempt, Drawing, Message, ModelKit, ModelRequest, Piece, Provider, Recorded, RecordedParts,
    Reply, ReplyParts, StreamingProvider, ToolCall, Usage,
};
use forma_a2ui::conversation::{
    Conversation, Conversations, Failed, Failure, Options, Screen, Setup, Showing, Turn,
};
use forma_a2ui::dataset::{Column, Dataset};
use forma_a2ui::testing::SurfacePage;
use forma_a2ui::Surface;
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::{Event, Tool};
use forma_ag_ui::{
    BoxFuture, DefaultTrustPolicy, Limits, MemoryThreadStore, Owner, RunEndpoint, StoreError,
    Stored, Thread, ThreadStore,
};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, PageHandle, RenderCtx};
use ring::digest::{digest, SHA384};
use rust_embed::Embed;
use serde_json::{json, Value};
use tokio::sync::Notify;

#[derive(Embed)]
#[folder = "tests/fixtures/served-page/"]
struct Built;

const CATALOG: &str =
    include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
const INSTRUCTIONS: &str =
    include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
/// The catalog of an application: a workshop for bicycles, whose table of jobs writes the id of the job that a
/// person opens.
const WORKSHOP: &str =
    include_str!("../../../packages/a2ui/tests/fixtures/workshop/generated/catalog.json");
const WORKSHOP_TOLD: &str =
    include_str!("../../../packages/a2ui/tests/fixtures/workshop/generated/instructions.md");
const WORKSHOP_ID: &str = "https://example.com/catalogs/workshop/v1/catalog.json";

#[derive(PageProps)]
struct Orders {}

/// Everybody is one person.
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

/// A model that answers from a list, and then fails. With `stops` it never ends its last answer, and says when it
/// has written all of it.
struct Model {
    recorded: Recorded,
    stops: Option<Arc<Notify>>,
    /// What happened, in its order: the model was asked, and the application made its screen.
    order: Order,
}

type Order = Arc<Mutex<Vec<&'static str>>>;

impl Provider for Model {
    type Error = String;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, String> {
        let answer = self.recorded.answer(request).await;
        answer.map_err(|_| "the provider is down, key sk-secret".to_owned())
    }
}

impl StreamingProvider for Model {
    type Parts = Pieces;

    async fn stream(&self, request: &ModelRequest<'_>) -> Result<Pieces, String> {
        self.order.lock().unwrap().push("model");
        let parts = self.recorded.stream(request).await;
        let parts = parts.map_err(|_| "the provider is down, key sk-secret".to_owned())?;
        Ok(Pieces(parts, self.stops.clone()))
    }
}

struct Pieces(RecordedParts, Option<Arc<Notify>>);

impl ReplyParts for Pieces {
    type Error = String;

    async fn next(&mut self) -> Result<Piece, String> {
        let piece = self.0.next().await.map_err(|error| error.to_string())?;
        match (&piece, &self.1) {
            (Piece::End { .. }, Some(stopped)) => {
                stopped.notify_one();
                pending().await
            }
            _ => Ok(piece),
        }
    }
}

/// One answer of a model: a call of the tool with these arguments.
fn reply(arguments: &str) -> Reply {
    Reply {
        calls: vec![ToolCall {
            name: "draw_surface".to_owned(),
            arguments: arguments.to_owned(),
        }],
        cut_off: false,
        usage: Usage::new(Some(100), Some(10)),
    }
}

/// The records that the application places for a drawing. No model may read one of these words.
fn records() -> Value {
    json!({
        "owner": "Ann Secret",
        "count": 3,
        "plants": [
            { "name": "Fern Secret", "tags": [{ "t": "Shade Secret" }] },
            { "name": "Aloe Secret", "tags": [{ "t": "Sun Secret" }] },
        ],
    })
}

/// An application with a desk of its own, and a model that draws the surface `answer` beside it.
struct Desk {
    kit: ModelKit,
    model: Model,
    /// Whether the screen has the desk, or nothing.
    has_desk: bool,
    /// The desk has a record in the field for the question.
    places: AtomicBool,
    /// Another desk in place of that one: a field, and a button.
    form: Mutex<Option<Form>>,
    /// What `turn.asked()` gave in each request, each message with its role.
    asked: Mutex<Vec<Vec<String>>>,
    /// What `attempted` and `failed` heard.
    attempts: Mutex<Vec<String>>,
    log: Mutex<Vec<String>>,
    /// What `reply` saw of the tools.
    seen: Mutex<Vec<String>>,
    /// What the application places for a drawing.
    records: Value,
}

impl Desk {
    fn new<'a>(answers: impl IntoIterator<Item = &'a str>) -> Self {
        let document = serde_json::from_str(CATALOG).unwrap();
        Self {
            kit: ModelKit::new(&document, INSTRUCTIONS).unwrap().streaming(),
            model: Model {
                recorded: Recorded::new(answers.into_iter().map(reply)).in_pieces_of(11),
                stops: None,
                order: Order::default(),
            },
            has_desk: false,
            places: AtomicBool::new(false),
            form: Mutex::default(),
            asked: Mutex::default(),
            attempts: Mutex::default(),
            log: Mutex::default(),
            seen: Mutex::default(),
            records: records(),
        }
    }

    /// The model may write the components of the workshop beside those of the Basic Catalog, and the application
    /// places the jobs.
    fn with_workshop(mut self) -> Self {
        let basic = serde_json::from_str(CATALOG).unwrap();
        let workshop = serde_json::from_str(WORKSHOP).unwrap();
        let kit = ModelKit::new(&basic, INSTRUCTIONS).unwrap();
        let kit = kit.with_catalog(&workshop, WORKSHOP_TOLD).unwrap();
        self.kit = kit.streaming();
        self.records = json!({ "jobs": [
            { "id": "J-104 Secret", "bike": "Raleigh Secret", "owner": "Dana Secret", "status": "in_work" },
            { "id": "J-105 Secret", "bike": "Trek Secret", "owner": "Luis Secret", "status": "waiting" },
        ] });
        self
    }

    fn with_desk(mut self) -> Self {
        self.has_desk = true;
        self
    }

    /// From now on the screen is this, or nothing.
    fn make(&self, form: impl Into<Option<Form>>) {
        *self.form.lock().unwrap() = form.into();
    }

    /// The last thing that a model would have been asked, and how many messages stood before it.
    fn last_asked(&self) -> (usize, String) {
        let asked = self.asked.lock().unwrap();
        let last = asked.last().expect("a request");
        (
            last.len().saturating_sub(1),
            last.last().cloned().unwrap_or_default(),
        )
    }

    fn attempts(&self) -> Vec<String> {
        std::mem::take(&mut *self.attempts.lock().unwrap())
    }

    fn log(&self) -> Vec<String> {
        std::mem::take(&mut *self.log.lock().unwrap())
    }
}

/// A desk with one field and the button `go`, which brings `lit`, written out, and `x`.
struct Form {
    /// The component of the field, and its settings.
    field: (&'static str, Value),
    x: Value,
    /// Each member of the data that the screen writes.
    data: Vec<(&'static str, Value)>,
    returns_data: bool,
}

impl Form {
    /// With a field for a text at this path.
    fn typed_at(path: &str, x: &str, data: &[(&'static str, Value)]) -> Self {
        let field = json!({ "label": "Field", "value": { "@path": path } });
        Self {
            field: ("TextField", field),
            x: json!({ "@path": x }),
            data: data.to_vec(),
            returns_data: false,
        }
    }

    fn surface(&self, catalogs: &[Arc<forma_a2ui::Catalog>]) -> Result<Surface, Failed> {
        let mut surface = Surface::new("desk", catalogs)?;
        let context = json!({ "lit": "yes", "x": self.x });
        let go = json!({ "event": { "name": "go", "context": context } });
        surface
            .component("root", "Column", json!({ "children": ["field", "go"] }))?
            .component("field", self.field.0, self.field.1.clone())?
            .component("go", "Button", json!({ "child": "label", "action": go }))?
            .component("label", "Text", json!({ "text": "Go" }))?;
        for (path, value) in &self.data {
            surface.data(path, value.clone())?;
        }
        if self.returns_data {
            surface.send_data_model();
        }
        Ok(surface)
    }
}

/// The desk: a field that starts empty, one that starts with a record, a record as a text, and two buttons.
fn desk(app: &Desk, showing: &Showing<'_, Desk>) -> Result<Surface, Failed> {
    let ask = json!({ "event": { "name": "ask", "context": {
        "both": { "@call": "formatString", "args": { "value": "${/question}" } },
        "customer": { "@path": "/customer" },
        "name": { "@path": "/name" },
        "question": { "@path": "/question" },
        "topic": "billing",
    } } });
    let watered = json!({ "event": { "name": "watered", "context": { "name": "Desk literal" } } });
    let question = match app.places.load(Ordering::Relaxed) {
        true => "Record Secret",
        false => showing.entered.text("desk", "question"),
    };
    let mut surface = Surface::new("desk", showing.catalogs)?;
    surface
        .component(
            "root",
            "Column",
            json!({ "children": ["question", "name", "customer", "ask", "done"] }),
        )?
        .component(
            "question",
            "TextField",
            json!({ "label": "Question", "value": { "@path": "/question" } }),
        )?
        .component(
            "name",
            "TextField",
            json!({ "label": "Name", "value": { "@path": "/name" } }),
        )?
        .component(
            "customer",
            "Text",
            json!({ "text": { "@path": "/customer" } }),
        )?
        .component("ask", "Button", json!({ "child": "label", "action": ask }))?
        .component(
            "done",
            "Button",
            json!({ "child": "label", "action": watered }),
        )?
        .component("label", "Text", json!({ "text": "Go" }))?
        // What the person typed so far is written back, as a screen does that is drawn again.
        .data("/question", json!(question))?
        .data("/name", json!("Ann Secret"))?
        .data("/customer", json!("Bob Secret"))?
        .send_data_model();
    Ok(surface)
}

impl Conversation for Desk {
    type Owner = You;
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        self.model.order.lock().unwrap().push("screen");
        if let Some(form) = &*self.form.lock().unwrap() {
            return Ok(form.surface(showing.catalogs)?.into());
        }
        if self.has_desk {
            return Ok(desk(self, showing)?.into());
        }
        Ok(Screen::empty())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let asked = turn.asked();
        let role = |message: &Message| match message {
            Message::User(words) => format!("user: {words}"),
            Message::Assistant(words) => format!("assistant: {words}"),
            _ => "a tool".to_owned(),
        };
        let told = asked.iter().map(role).collect();
        self.asked.lock().unwrap().push(told);
        if let Some(seat) = turn.result("book") {
            let seat = json!(seat.content);
            let other = turn.result("pay").is_some();
            self.seen.lock().unwrap().push(format!("{seat} {other}"));
            return turn.say("Booked.").await;
        }
        let said = turn.said().map(str::to_owned);
        let placed = |id: &str| Drawing::new(id, asked.clone()).with_data(self.records.clone());
        match said.as_deref() {
            Some("draw") => turn.draw(&self.kit, &self.model, &placed("answer")).await,
            Some("draw the desk") => turn.draw(&self.kit, &self.model, &placed("desk")).await,
            Some("draw, or say so") => {
                match turn.draw(&self.kit, &self.model, &placed("answer")).await {
                    Err(Failed::Model(_)) => turn.say("I cannot draw that now.").await,
                    ended => ended,
                }
            }
            Some("draw two") => {
                turn.draw(&self.kit, &self.model, &placed("answer")).await?;
                turn.draw(&self.kit, &self.model, &placed("second")).await
            }
            Some("draw what cannot be placed") => {
                let table =
                    Dataset::from_records([Column::text("name", "Name")], Vec::<Value>::new())?;
                let drawing = Drawing::new("answer", asked).with_dataset("no name", "Rows", &table);
                turn.draw(&self.kit, &self.model, &drawing).await
            }
            Some("a table of nothing") => {
                // A column twice: the error of the table ends the reply with `?`.
                let columns = [Column::text("name", "Name"), Column::text("name", "Again")];
                Dataset::from_records(columns, Vec::<Value>::new())?;
                Ok(())
            }
            Some("a seat") => {
                let first = turn.call("book", &json!({ "seats": 1 })).await?;
                let missing = turn.call("fly", &json!({ "seats": 1 })).await?;
                self.seen.lock().unwrap().push(format!("{first} {missing}"));
                turn.say("I asked the page.").await
            }
            Some("two seats") => {
                turn.call("book", &json!({ "seats": 1 })).await?;
                turn.call("book", &json!({ "seats": 2 })).await?;
                Ok(())
            }
            Some("write half of it") => {
                turn.show().await?;
                let mut page = turn.shown();
                write_answer(turn, &mut page, "createSurface", half_of_it()).await
            }
            // By hand, and without `show` first, which would take the half away.
            Some("write the rest") => {
                let mut page = turn.shown();
                for components in [json!([label()]), json!([of_the_workshop(thanks())])] {
                    let body = json!({ "components": components });
                    write_answer(turn, &mut page, "updateComponents", body).await?;
                }
                turn.written("answer", &page).await
            }
            Some(words) => turn.say(format!("You said {words}.")).await,
            None => Ok(()),
        }
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }

    fn attempted(&self, attempt: &Attempt) {
        self.attempts.lock().unwrap().push(attempt.to_string());
    }
}

fn file(name: &str) -> Option<Vec<u8>> {
    assets::asset_bytes::<Built>(name).map(|bytes| bytes.to_vec())
}

fn orders() -> PageHandle<Orders> {
    let listed = assets::load_manifest::<Built>().expect("the manifest");
    let pages = load_ir_modules::<Built>(&listed).expect("the page's module");
    let orders = pages.bind::<Orders>("orders").expect("the page");
    pages.finalize().expect("every page is bound");
    orders
}

/// The compiled views of the workshop, which the evaluation of the model kit draws with, beside the served page's.
fn workshop_file(name: &str) -> Option<Vec<u8>> {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../../evals/agent-ui/views/");
    file(name).or_else(|| std::fs::read(format!("{folder}{name}")).ok())
}

/// The manifest of the served page with the workshop's catalog in it: each of its views with its digest.
fn workshop_manifest() -> String {
    let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
    let mut manifest: Value = serde_json::from_str(&manifest).unwrap();
    let views = include_str!("../../../evals/agent-ui/views/manifest.json");
    let views: Value = serde_json::from_str(views).unwrap();
    let catalog = &views["catalogs"][WORKSHOP_ID];
    for view in catalog["views"].as_object().unwrap().values() {
        let name = view.as_str().unwrap();
        let bytes = workshop_file(name).expect("a view of the workshop");
        let digest = BASE64.encode(digest(&SHA384, &bytes));
        manifest["assets"][name] =
            json!({ "immutable": true, "integrity": format!("sha384-{digest}") });
    }
    manifest["catalogs"][WORKSHOP_ID] = catalog.clone();
    manifest.to_string()
}

/// A store that takes so many saves more, and then fails.
struct Filling {
    threads: MemoryThreadStore,
    room: AtomicUsize,
}

impl Filling {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            threads: MemoryThreadStore::new(),
            room: AtomicUsize::new(usize::MAX),
        })
    }

    fn takes(&self, saves: usize) {
        self.room.store(saves, Ordering::Relaxed);
    }
}

impl ThreadStore for Filling {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.threads.load(owner, id)
    }
    fn save<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        let taken = |room: usize| room.checked_sub(1);
        let room = self
            .room
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, taken);
        if room.is_err() {
            return Box::pin(async { Err(StoreError::Failed("the disk is full".into())) });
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

/// The tools that a page of the desk may run.
fn tool(name: &str) -> Tool {
    Tool {
        name: name.to_owned(),
        description: "Runs in the page".to_owned(),
        ..Tool::default()
    }
}

/// A server with the desk on this store, as it stands when it listens.
struct Server {
    talk: Conversations<Desk>,
    page: PageHandle<Orders>,
}

impl Server {
    fn start(app: Desk) -> Self {
        Self::start_on(app, Arc::new(MemoryThreadStore::new()))
    }

    fn start_on(app: Desk, store: Arc<dyn ThreadStore>) -> Self {
        let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
        Self::start_with(app, store, &[CATALOG], &manifest, &file)
    }

    /// A server that draws with the workshop's catalog too.
    fn start_workshop(app: Desk) -> Self {
        let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
        Self::start_workshop_on(app, &store)
    }

    fn start_workshop_on(app: Desk, store: &Arc<dyn ThreadStore>) -> Self {
        let (store, manifest) = (Arc::clone(store), workshop_manifest());
        Self::start_with(app, store, &[CATALOG, WORKSHOP], &manifest, &workshop_file)
    }

    fn start_with(
        app: Desk,
        store: Arc<dyn ThreadStore>,
        catalogs: &[&str],
        manifest: &str,
        file: &dyn Fn(&str) -> Option<Vec<u8>>,
    ) -> Self {
        let page = orders();
        let policy = DefaultTrustPolicy::new()
            .allow_page_tool(tool("book"), |_| true)
            .allow_page_tool(tool("pay"), |_| true)
            .allow_page_tool(tool("fly"), |_| true);
        let setup = Setup {
            catalogs,
            manifest,
            file,
            page: &|ctx| Ok(page.render(&Orders {}, ctx)?),
            places: &["orders"],
            origin: "https://app.example",
            path: "/orders",
            label: "Assistant",
            locale: "en",
            // More requests in a minute than a person makes: a test makes them in a moment.
            endpoint: RunEndpoint::new(store).limits(Limits {
                requests_per_minute: 10_000,
                ..Limits::default()
            }),
            options: Options {
                policy,
                ..Options::default()
            },
        };
        let talk = Conversations::new(app, setup).expect("it starts");
        Self {
            talk,
            page: page.clone(),
        }
    }

    fn app(&self) -> &Desk {
        self.talk.app()
    }

    /// A tab on the thread `desk`, which offers these tools: it asks for its thread, and then for the screen. Where a
    /// page has just left, the run of that one is over first.
    async fn tab(&self, tools: &[&str]) -> SurfacePage {
        let router = Router::new().route("/agent", self.talk.agent());
        let id = self.talk.open(&You, "desk").await;
        let page = TestPage::new(router, "/agent").on_thread(id.as_str());
        let page = tools.iter().fold(page, |page, name| page.tool(name));
        let mut tab = SurfacePage::new(page.naming_runs(), self.talk.catalogs().to_vec());
        for _ in 0..1_000 {
            match tab.reload().await {
                Err(refused) if refused.code == "THREAD_BUSY" => {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                thread => {
                    thread.expect("the thread");
                    let mut paint = tab.request();
                    paint.forwarded_props = Some(json!({ "forma": { "paint": { "version": 1 } } }));
                    tab.run(paint).await.expect("the screen");
                    return tab;
                }
            }
        }
        panic!("a run of this thread does not end");
    }
}

fn kinds(events: &[Event]) -> Vec<String> {
    let kind = |event: &Event| json!(event)["type"].as_str().unwrap().to_owned();
    events.iter().map(kind).collect()
}

/// The ids of the calls of tools that a run wrote, each with its tool and its arguments.
fn calls(events: &[Event]) -> Vec<(String, String, String)> {
    let mut calls: Vec<(String, String, String)> = Vec::new();
    for event in events {
        match event {
            Event::ToolCallStart(start) => calls.push((
                start.tool_call_id.clone(),
                start.tool_call_name.clone(),
                String::new(),
            )),
            Event::ToolCallArgs(arguments) => {
                let call = calls
                    .iter_mut()
                    .find(|call| call.0 == arguments.tool_call_id);
                call.expect("a call that began")
                    .2
                    .push_str(&arguments.delta);
            }
            _ => {}
        }
    }
    calls
}

/// A screen of a model with a button for each way in which a context reads something. Each button raises its own name,
/// with `lit` written out and `x` as the case has it.
fn ways() -> Vec<(&'static str, Value, Option<Value>)> {
    let call = |value: Value| json!({ "@call": "formatString", "args": { "value": value } });
    vec![
        // What the model wrote, and what the person typed: told, with the value that came.
        ("literal", json!("as written"), Some(json!("as written"))),
        ("field", json!({ "@path": "/how" }), Some(json!("by hand"))),
        (
            "own",
            json!({ "@path": "/mine/note" }),
            Some(json!("a note")),
        ),
        (
            "own_in_a_list_in_an_object",
            json!({ "deep": [1, { "@path": "/how" }], "more": { "@path": "/mine/note" } }),
            Some(json!({ "deep": [1, "by hand"], "more": "a note" })),
        ),
        (
            "own_from_the_top",
            json!({ "@path": "mine/note" }),
            Some(json!("a note")),
        ),
        (
            "own_in_a_text",
            call(json!("It is ${/mine/note}")),
            Some(json!("It is a note")),
        ),
        (
            "no_template",
            json!("${/app/owner}"),
            Some(json!("${/app/owner}")),
        ),
        // Each way into `/app`: named, and never told.
        ("cell", json!({ "@path": "/app/plants/0/name" }), None),
        ("from_the_top", json!({ "@path": "app/owner" }), None),
        (
            "in_a_list_in_an_object",
            json!({ "deep": [1, { "@path": "/app/owner" }], "own": { "@path": "/how" } }),
            None,
        ),
        ("all_of_it", json!({ "@path": "/app" }), None),
        ("everything", json!({ "@path": "/" }), None),
        (
            "in_a_call",
            json!({ "@call": "required", "args": { "value": { "@path": "/app/owner" } } }),
            None,
        ),
        (
            "in_a_call_in_a_call",
            call(call(json!({ "@path": "/app/owner" }))),
            None,
        ),
        ("in_a_text", call(json!("Owner: ${/app/owner}")), None),
        (
            "in_a_call_in_a_text",
            call(json!("${formatString(value: 'x ${/app/owner}')}")),
            None,
        ),
        // A text that is only known in the page is read as a template there, whatever is in it.
        (
            "a_template_in_the_data",
            call(json!({ "@path": "/mine/template" })),
            None,
        ),
        (
            "a_template_that_a_call_makes",
            call(call(json!("\\${/app/owner}"))),
            None,
        ),
        (
            "a_template_in_the_data_in_a_text",
            call(json!("${formatString(value: ${/mine/template})}")),
            None,
        ),
        (
            "a_template_that_a_call_in_a_text_makes",
            call(json!(
                "${formatString(value: formatString(value: ${/mine/template}))}"
            )),
            None,
        ),
    ]
}

/// The same for a button in a row: the list, and what `x` is bound to there.
fn rows() -> Vec<(&'static str, &'static str, Value, Option<Value>)> {
    let text = |value: &str| json!({ "@call": "formatString", "args": { "value": value } });
    vec![
        (
            "row_of_mine",
            "/mine/rows",
            json!({ "@path": "label" }),
            Some(json!("one")),
        ),
        (
            "field_from_a_row",
            "/app/plants",
            json!({ "@path": "/how" }),
            Some(json!("by hand")),
        ),
        ("row", "/app/plants", json!({ "@path": "name" }), None),
        ("row_in_a_text", "/app/plants", text("Plant ${name}"), None),
        (
            "cell_from_a_row_of_mine",
            "/mine/rows",
            json!({ "@path": "/app/owner" }),
            None,
        ),
    ]
}

/// What the model writes for the screen of `ways` and `rows`, with a list inside a list at the end.
fn screen_of_ways() -> String {
    let mut children = vec![json!("how")];
    let mut components = vec![
        json!({ "id": "how", "component": "TextField", "label": "How", "value": { "@path": "/how" } }),
        json!({ "id": "label", "component": "Text", "text": "Go" }),
    ];
    let button = |name: &str, x: &Value| {
        let context = json!({ "lit": "yes", "x": x });
        json!({ "id": name, "component": "Button", "child": "label",
            "action": { "event": { "name": name, "context": context } } })
    };
    for (name, x, _) in ways() {
        children.push(json!(name));
        components.push(button(name, &x));
    }
    for (name, list, x, _) in rows() {
        let holder = format!("{name}_list");
        children.push(json!(holder));
        components.push(json!({ "id": holder, "component": "List",
            "children": { "componentId": name, "path": list } }));
        components.push(button(name, &x));
    }
    // A list in a row of a list: the inner one goes on from the row, and so does the button.
    children.push(json!("outer"));
    components.push(json!({ "id": "outer", "component": "List",
        "children": { "componentId": "inner", "path": "/app/plants" } }));
    components.push(json!({ "id": "inner", "component": "List",
        "children": { "componentId": "nested", "path": "tags" } }));
    components.push(button("nested", &json!({ "@path": "t" })));
    components.push(json!({ "id": "root", "component": "Column", "children": children }));
    let mine =
        json!({ "note": "a note", "rows": [{ "label": "one" }], "template": "${/app/owner}" });
    json!({ "components": components, "dataModel": { "how": "", "mine": mine } }).to_string()
}

/// Presses the button of one way, and gives the sentence that a model would be told.
async fn pressed(server: &Server, tab: &mut SurfacePage, name: &str, row: &str) -> String {
    let events = tab
        .run(tab.raising("answer", name, "action", row))
        .await
        .unwrap();
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED"),
        "{name}"
    );
    let (_, last) = server.app().last_asked();
    last
}

/// What every way gives, and what is wrong with it: `told` is the value of `x`, or nothing for a way into `/app`.
fn judge(name: &str, says: &str, told: Option<&Value>, wrong: &mut Vec<String>) {
    let expected = match told {
        Some(x) => format!("user: The person pressed \"{name}\" with {{\"lit\":\"yes\",\"x\":{x}}}."),
        None => format!("user: The person pressed \"{name}\" with {{\"lit\":\"yes\"}}. It also brought \"x\", from the application's data, which you are not shown."),
    };
    if says != expected {
        wrong.push(format!("{name}: {says}"));
    }
    if told.is_none() && says.contains("Secret") {
        wrong.push(format!("{name} tells a record"));
    }
}

/// Presses every button of the screen of `ways` and `rows`, and gives what is wrong.
async fn press_all(server: &Server, tab: &mut SurfacePage) -> Vec<String> {
    let mut wrong = Vec::new();
    tab.write("answer", "/how", "by hand");
    for (name, _, told) in ways() {
        let says = pressed(server, tab, name, "/").await;
        judge(name, &says, told.as_ref(), &mut wrong);
    }
    for (name, list, _, told) in rows() {
        let says = pressed(server, tab, name, &format!("{list}/0")).await;
        judge(name, &says, told.as_ref(), &mut wrong);
    }
    let says = pressed(server, tab, "nested", "/app/plants/1/tags/0").await;
    judge("nested", &says, None, &mut wrong);
    wrong
}

#[tokio::test]
async fn a_press_tells_a_model_what_the_model_wrote_and_what_was_typed_and_names_what_reads_the_applications_data(
) {
    let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
    let answer = screen_of_ways();
    let server = Server::start_on(Desk::new([answer.as_str()]), Arc::clone(&store));
    let mut tab = server.tab(&[]).await;
    let events = tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED"),
        "{:?}",
        server.app().log()
    );
    // The page has the records, and each button brings what it is bound to.
    assert_eq!(tab.surface("answer").data()["app"], records());
    let brought = tab.raising("answer", "row", "action", "/app/plants/0");
    let brought = json!(brought.forwarded_props);
    assert!(
        brought.to_string().contains("Fern Secret"),
        "the press brings the cell: {brought}"
    );
    assert_eq!(press_all(&server, &mut tab).await, Vec::<String>::new());

    // The server starts again, and the thread is read from the store: the same holds.
    let again = Server::start_on(Desk::new([]), store);
    let mut tab = again.tab(&[]).await;
    assert_eq!(tab.surface("answer").data()["app"], records());
    assert_eq!(press_all(&again, &mut tab).await, Vec::<String>::new());
}

#[tokio::test]
async fn on_the_applications_own_screen_a_model_is_told_what_was_typed_into_a_field_that_was_always_empty_and_nothing_else(
) {
    let server = Server::start(Desk::new([]).with_desk());
    let mut tab = server.tab(&[]).await;
    let named = |names: &str| {
        format!("It also brought {names}, from the application's data, which you are not shown.")
    };
    // Nothing is typed: the field is empty, and that is told. What the screen wrote out or placed is not.
    tab.run(tab.pressing("desk", "ask")).await.unwrap();
    let rest = named(r#""both", "customer", "name", "topic""#);
    assert_eq!(
        server.app().last_asked().1,
        format!(r#"user: The person pressed "ask" with {{"question":""}}. {rest}"#)
    );
    // A person types, and says something: the screen is drawn again with what was typed, and it is still theirs.
    tab.write("desk", "/question", "How late\u{2028}is it?");
    tab.write("desk", "/name", "Typed over a record");
    tab.run(tab.saying("hello")).await.unwrap();
    assert_eq!(
        tab.surface("desk").data()["question"],
        "How late\u{2028}is it?"
    );
    tab.run(tab.pressing("desk", "ask")).await.unwrap();
    let (before, last) = server.app().last_asked();
    // No text ends its line, and a field that began with a record cannot be told from one.
    assert_eq!(
        last,
        format!(
            r#"user: The person pressed "ask" with {{"question":"How late\u2028is it?"}}. {rest}"#
        )
    );
    assert!(
        !last.contains("Secret") && !last.contains("Typed over"),
        "{last}"
    );
    assert_eq!(
        before,
        2,
        "what was said before stands before it: {:?}",
        server.app().asked.lock().unwrap()
    );

    // A tab that missed a run of another one has the field as the person left it there, and that is told too.
    let mut other = server.tab(&[]).await;
    other.run(other.saying("from another tab")).await.unwrap();
    tab.run(tab.pressing("desk", "ask")).await.unwrap();
    assert_eq!(server.app().last_asked().1, last);

    // The screen places a record in the field once. From then on nobody can say whether what comes from there was
    // typed: a page may still show the record. So the member is the application's for good.
    server.app().places.store(true, Ordering::Relaxed);
    tab.run(tab.saying("look it up")).await.unwrap();
    assert_eq!(tab.surface("desk").data()["question"], "Record Secret");
    // Also after the field was emptied, and the screen wrote it empty again.
    server.app().places.store(false, Ordering::Relaxed);
    tab.write("desk", "/question", "");
    tab.run(tab.saying("thanks")).await.unwrap();
    assert_eq!(tab.surface("desk").data()["question"], "");
    tab.write("desk", "/question", "Typed after a record");
    tab.run(tab.pressing("desk", "ask")).await.unwrap();
    let all = named(r#""both", "customer", "name", "question", "topic""#);
    assert_eq!(
        server.app().last_asked().1,
        format!(r#"user: The person pressed "ask". {all}"#)
    );
}

#[tokio::test]
async fn a_document_brings_empty_fields_and_what_is_typed_into_one_is_told() {
    let server = Server::start(Desk::new([]).with_desk());
    let ctx = server.talk.serve(&You, "desk", RenderCtx::new()).await;
    let html = server.page.render(&Orders {}, &ctx).expect("a page");
    assert!(
        html.into_parts_unchecked().html.contains("Question"),
        "the document has the desk"
    );
    // The thread has what the document placed before any run: the first press of that page may be its first request.
    let id = forma_a2ui::conversation::ThreadId::of(&You, "desk");
    let stored = server
        .talk
        .endpoint()
        .store()
        .load("you", id.as_str())
        .await;
    let thread = stored.expect("the store works").expect("a thread").thread;
    assert_eq!(
        thread.kept("forma.conversation.placed"),
        Some(&json!({ "desk": ["customer", "name"] }))
    );
    let mut tab = server.tab(&[]).await;
    tab.write("desk", "/question", "From a document");
    tab.run(tab.pressing("desk", "ask")).await.unwrap();
    let last = server.app().last_asked().1;
    assert!(
        last.starts_with(
            r#"user: The person pressed "ask" with {"question":"From a document"}. It also"#
        ),
        "{last}"
    );
}

/// A button of a model with the id and the name of one on the desk.
const SAME: &str = r#"{"components": [
  {"id": "root", "component": "Column", "children": ["done"]},
  {"id": "done", "component": "Button", "child": "label", "action": {"event": {"name": "watered", "context": {"name": "Model literal"}}}},
  {"id": "label", "component": "Text", "text": "Watered"}
]}"#;

#[tokio::test]
async fn two_surfaces_with_the_same_button_are_told_apart_by_who_wrote_them() {
    let server = Server::start(Desk::new([SAME]).with_desk());
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(tab.surface_ids().count(), 2);
    // What a model wrote out is the model's, and it reads it again.
    tab.run(tab.pressing("answer", "done")).await.unwrap();
    assert_eq!(
        server.app().last_asked().1,
        r#"user: The person pressed "watered" with {"name":"Model literal"}."#
    );
    // What the application wrote out on its own screen may be a record, and is named.
    tab.run(tab.pressing("desk", "done")).await.unwrap();
    assert_eq!(
        server.app().last_asked().1,
        r#"user: The person pressed "watered". It also brought "name", from the application's data, which you are not shown."#
    );
}

/// A screen of a model with the button `go`, as the one of a [`Form`]. It brings data only where no screen is up yet.
fn go(x: &str, data: Option<Value>) -> String {
    let context = json!({ "lit": "yes", "x": { "@path": x } });
    let components = json!([
        { "id": "root", "component": "Column", "children": ["go"] },
        { "id": "go", "component": "Button", "child": "label", "action": { "event": { "name": "go", "context": context } } },
        { "id": "label", "component": "Text", "text": "Go" },
    ]);
    let mut answer = json!({ "components": components });
    if let Some(data) = data {
        answer["dataModel"] = data;
    }
    answer.to_string()
}

/// Presses `go`, and gives the sentence that a model would be told.
async fn went(server: &Server, tab: &mut SurfacePage, surface_id: &str) -> String {
    tab.run(tab.pressing(surface_id, "go")).await.unwrap();
    assert_eq!(server.app().log(), Vec::<String>::new());
    server.app().last_asked().1
}

const X_NAMED: &str = r#"user: The person pressed "go" with {"lit":"yes"}. It also brought "x", from the application's data, which you are not shown."#;
const BOTH_NAMED: &str = r#"user: The person pressed "go". It also brought "lit", "x", from the application's data, which you are not shown."#;
/// What a page brought that does not have the thread's last run, where the thread's own button reads no record.
const X_STALE: &str = r#"user: The person pressed "go" with {"lit":"yes"}. It also brought "x" from a page that may show an older screen, so you are not told it. Ask the person to send it again."#;

#[tokio::test]
async fn a_page_with_an_older_screen_of_a_model_tells_what_the_model_wrote_out_and_names_the_rest()
{
    let data = json!({ "how": "by hand" });
    let answers = [go("/app/owner", Some(data)), go("/how", None)];
    let server = Server::start(Desk::new(answers.iter().map(String::as_str)));
    let mut old = server.tab(&[]).await;
    old.run(old.saying("draw")).await.unwrap();
    // In another tab the model binds the same button to its own data. The first one still shows the record there.
    let mut new = server.tab(&[]).await;
    new.run(new.saying("draw")).await.unwrap();
    assert_eq!(went(&server, &mut old, "answer").await, X_STALE);
    // The press brought the page the thread's last run, and from there on it is told.
    let told = r#"user: The person pressed "go" with {"lit":"yes","x":"by hand"}."#;
    assert_eq!(went(&server, &mut old, "answer").await, told);
}

#[tokio::test]
async fn a_page_that_shows_the_applications_screen_where_a_model_drew_since_tells_no_record() {
    let answer = go("/name", Some(json!({ "name": "by the model" })));
    let server = Server::start(Desk::new([answer.as_str()]));
    let record = ("/name", json!("Ann Secret"));
    server
        .app()
        .make(Form::typed_at("/name", "/name", &[record]));
    let mut old = server.tab(&[]).await;
    // The screen has no desk any more, and a model draws one with the same button.
    server.app().make(None);
    let mut new = server.tab(&[]).await;
    new.run(new.saying("draw the desk")).await.unwrap();
    assert_eq!(went(&server, &mut old, "desk").await, X_STALE);
    let told = r#"user: The person pressed "go" with {"lit":"yes","x":"by the model"}."#;
    assert_eq!(went(&server, &mut new, "desk").await, X_STALE);
    assert_eq!(went(&server, &mut new, "desk").await, told);
}

#[tokio::test]
async fn nothing_is_told_of_a_surface_that_both_the_screen_and_a_model_wrote() {
    let answers = [go("/app/owner", None), go("/draft", None)];
    let server = Server::start(Desk::new(answers.iter().map(String::as_str)));
    let form = || Form::typed_at("/draft", "/draft", &[("/draft", json!(""))]);
    server.app().make(form());
    let mut old = server.tab(&[]).await;
    let told = r#"user: The person pressed "go" with {"x":""}. It also brought "lit", from the application's data, which you are not shown."#;
    assert_eq!(went(&server, &mut old, "desk").await, told);
    // The model binds the button of the screen to a record, which the page then has.
    old.run(old.saying("draw the desk")).await.unwrap();
    let brought = json!(old.pressing("desk", "go").forwarded_props).to_string();
    assert!(brought.contains("Ann Secret"), "{brought}");
    // It binds it back in another tab, and the screen makes its desk again: the first tab still shows the record.
    let mut new = server.tab(&[]).await;
    new.run(new.saying("draw the desk")).await.unwrap();
    assert_eq!(went(&server, &mut old, "desk").await, BOTH_NAMED);
    assert_eq!(went(&server, &mut new, "desk").await, BOTH_NAMED);

    // The press itself, while the record is what the surface offers.
    let server = Server::start(Desk::new([answers[0].as_str()]));
    server.app().make(form());
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw the desk")).await.unwrap();
    assert_eq!(went(&server, &mut tab, "desk").await, BOTH_NAMED);
}

#[tokio::test]
async fn wherever_the_store_fails_while_a_model_draws_a_press_tells_no_record_of_a_screens_surface()
{
    let form = || Form::typed_at("/draft", "/draft", &[("/draft", json!(""))]);
    let alone = go("/app/owner", Some(json!({})));
    let over = go("/app/owner", None);
    // The model draws over the desk of the screen, or the screen makes its desk after the model did. Then the same tab
    // presses, at once or after a run of another tab that came to its end.
    for (is_up, answer) in [(true, &over), (false, &alone)] {
        for has_other in [false, true] {
            let (mut drawn_and_lost, mut is_whole) = (0, false);
            for saves in 1..10 {
                let case = format!("{is_up} {has_other}, {saves} saves");
                let store = Filling::new();
                let on = Arc::clone(&store) as Arc<dyn ThreadStore>;
                let server = Server::start_on(Desk::new([answer.as_str()]), on);
                if is_up {
                    server.app().make(form());
                }
                let mut tab = server.tab(&[]).await;
                store.takes(saves);
                let events = tab.run(tab.saying("draw the desk")).await.unwrap();
                store.takes(usize::MAX);
                is_whole = kinds(&events).last().unwrap() == "RUN_FINISHED";
                let failed = server.app().log();
                assert_eq!(failed.len(), usize::from(!is_whole), "{case}: {failed:?}");
                server.app().make(form());
                if has_other {
                    let mut other = server.tab(&[]).await;
                    other.run(other.saying("hello")).await.unwrap();
                }
                let is_drawn = tab.surface_ids().any(|id| id == "desk");
                let press = is_drawn.then(|| tab.pressing("desk", "go"));
                let brought = press
                    .as_ref()
                    .map(|it| json!(it.forwarded_props).to_string());
                let is_record = brought.is_some_and(|it| it.contains("Ann Secret"));
                if let Some(press) = press {
                    tab.run(press).await.unwrap();
                    let says = server.app().last_asked().1;
                    assert!(!says.contains("Secret"), "{case}: {says}");
                    // Where nothing of the model's arrived, the field is the person's as before.
                    assert!(is_record || says.contains(r#"{"x":""}"#), "{case}: {says}");
                }
                if is_whole {
                    break;
                }
                drawn_and_lost += usize::from(is_record);
            }
            assert!(is_whole, "the store had room for all of a run");
            assert_eq!(drawn_and_lost, 1, "only the end of the run was lost");
        }
    }
}

#[tokio::test]
async fn on_the_applications_own_screen_an_option_that_was_picked_is_named_and_so_is_a_field_that_it_did_not_write(
) {
    let picker = |x: &str, data: &[(&'static str, Value)]| {
        let options = json!([{ "label": "Ann", "value": "Ann Secret" }]);
        let field = json!({ "label": "Who", "value": { "@path": "/choice" }, "options": options });
        Form {
            field: ("ChoicePicker", field),
            ..Form::typed_at("/choice", x, data)
        }
    };
    let choice = |value: Value| [("/choice", value)];
    // As a value of the whole data: a member that is written as `null` is deleted.
    let null = |member: &str| [("/", json!({ member: null }))];
    for (form, path, entered) in [
        (picker("/choice", &[]), "/choice", json!(["Ann Secret"])),
        (
            picker("/choice", &choice(json!([]))),
            "/choice",
            json!(["Ann Secret"]),
        ),
        (
            picker("/choice", &null("choice")),
            "/choice",
            json!(["Ann Secret"]),
        ),
        (
            picker("/choice/0", &null("choice")),
            "/choice",
            json!(["Ann Secret"]),
        ),
        // Nobody can say what stands in a member that the screen did not write.
        (
            Form::typed_at("/draft", "/draft", &[]),
            "/draft",
            json!("Tea"),
        ),
    ] {
        let server = Server::start(Desk::new([]));
        server.app().make(form);
        let mut tab = server.tab(&[]).await;
        tab.write("desk", path, entered);
        assert_eq!(went(&server, &mut tab, "desk").await, BOTH_NAMED);
    }
    // A text in a member that the screen wrote empty was typed.
    for empty in [[("/draft", json!(""))], null("draft")] {
        let server = Server::start(Desk::new([]));
        server
            .app()
            .make(Form::typed_at("/draft", "/draft", &empty));
        let mut tab = server.tab(&[]).await;
        tab.write("desk", "/draft", "Tea");
        let says = went(&server, &mut tab, "desk").await;
        assert!(
            says.starts_with(r#"user: The person pressed "go" with {"x":"Tea"}."#),
            "{says}"
        );
    }
}

#[tokio::test]
async fn a_button_that_the_screen_binds_anew_tells_what_stands_in_the_field_and_not_what_an_older_page_brings(
) {
    let server = Server::start(Desk::new([]));
    let data = [("/name", json!("Ann Secret")), ("/draft", json!(""))];
    let form = |x: &str| Form {
        returns_data: true,
        ..Form::typed_at("/draft", x, &data)
    };
    server.app().make(form("/name"));
    let mut old = server.tab(&[]).await;
    server.app().make(form("/draft"));
    let mut new = server.tab(&[]).await;
    assert_eq!(went(&server, &mut old, "desk").await, BOTH_NAMED);
    new.write("desk", "/draft", "Tea");
    let says = went(&server, &mut new, "desk").await;
    assert!(
        says.starts_with(r#"user: The person pressed "go" with {"x":"Tea"}."#),
        "{says}"
    );
}

/// A list of the application's plants, each with a button that brings something that the model wrote out and
/// something from the row.
const WATERED: &str = r#"{"components": [
  {"id": "root", "component": "List", "children": {"componentId": "done", "path": "/app/plants"}},
  {"id": "done", "component": "Button", "child": "label", "action": {"event": {"name": "watered", "context": {"how": "today", "name": {"@path": "name"}}}}},
  {"id": "label", "component": "Text", "text": "Watered"}
]}"#;

#[tokio::test]
async fn a_press_is_told_to_a_model_as_one_sentence_that_names_what_it_brought_of_the_records() {
    let server = Server::start(Desk::new([WATERED]));
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    let says = pressed(&server, &mut tab, "done", "/app/plants/0").await;
    let sentence = r#"The person pressed "watered" with {"how":"today"}. It also brought "name", from the application's data, which you are not shown."#;
    assert_eq!(says, format!("user: {sentence}"));
}

#[tokio::test]
async fn asked_is_what_was_said_in_the_thread_in_order_and_nothing_when_nothing_is_asked() {
    let server = Server::start(Desk::new([SAME]).with_desk());
    let mut tab = server.tab(&["book"]).await;
    // A page that opens asks for the screen: `reply` is not called. Words are the last of the history.
    tab.run(tab.saying("good morning")).await.unwrap();
    // Words with nothing in them are left out of what a model is asked: a provider refuses such a text.
    tab.run(tab.saying("   ")).await.unwrap();
    assert_eq!(
        server.app().last_asked(),
        (1, "assistant: You said good morning.".to_owned())
    );
    tab.run(tab.saying("a seat")).await.unwrap();
    let asked = server.app().asked.lock().unwrap().last().cloned().unwrap();
    assert_eq!(
        asked,
        [
            "user: good morning",
            "assistant: You said good morning.",
            "assistant: You said    .",
            "user: a seat"
        ]
    );
    // The result of a tool is no sentence, and a request that brings only that asks nothing.
    tab.run(tab.returning(|_| Ok(json!("12A")))).await.unwrap();
    assert_eq!(server.app().last_asked(), (0, String::new()));
    // A press that was refused asks nothing either.
    let mut press = tab.pressing("desk", "done");
    press.forwarded_props.as_mut().unwrap()["a2uiAction"]["userAction"]["name"] = json!("forged");
    tab.run(press).await.unwrap();
    assert_eq!(server.app().last_asked(), (0, String::new()));
    assert_eq!(
        server.app().log().len(),
        1,
        "the refused press is in the log"
    );
    // The next sentence has all that was said before it, without the call and its result.
    tab.run(tab.saying("thanks")).await.unwrap();
    let asked = server.app().asked.lock().unwrap().last().cloned().unwrap();
    assert_eq!(
        asked,
        [
            "user: good morning",
            "assistant: You said good morning.",
            "assistant: You said    .",
            "user: a seat",
            "assistant: I asked the page.",
            "assistant: Booked.",
            "user: thanks"
        ]
    );
}

#[tokio::test]
async fn the_page_runs_a_tool_in_one_call_and_a_tool_that_it_does_not_offer_sends_nothing() {
    let server = Server::start(Desk::new([]));
    let mut tab = server.tab(&["book", "pay"]).await;
    let events = tab.run(tab.saying("a seat")).await.unwrap();
    // One call went out, whole. The page does not offer `fly`: nothing was sent for it, and the run went on.
    let sent = calls(&events);
    let [(id, name, arguments)] = &sent[..] else {
        panic!("one call: {sent:?}")
    };
    assert!(id.ends_with("/call-1"), "{id}");
    assert_eq!(
        (name.as_str(), arguments.as_str()),
        ("book", r#"{"seats":1}"#)
    );
    assert_eq!(
        kinds(&events)
            .iter()
            .filter(|kind| *kind == "TOOL_CALL_END")
            .count(),
        1
    );
    assert_eq!(*server.app().seen.lock().unwrap(), ["true false"]);
    assert_eq!(tab.last_words(), "I asked the page.");
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED")
    );
    // The next request brings what the tool gave, under the name of the tool.
    tab.run(tab.returning(|_| Ok(json!("12A")))).await.unwrap();
    assert_eq!(server.app().seen.lock().unwrap()[1], "\"12A\" false");
    assert_eq!(tab.last_words(), "Booked.");

    // Two calls of one run have two ids, and of two results of one tool `result` is the last.
    let events = tab.run(tab.saying("two seats")).await.unwrap();
    let sent = calls(&events);
    assert_eq!(sent.len(), 2);
    assert_ne!(sent[0].0, sent[1].0);
    let seats = |call: &forma_ag_ui::types::ToolCall| Ok(json!(call.function.arguments));
    tab.run(tab.returning(seats)).await.unwrap();
    assert_eq!(
        server.app().seen.lock().unwrap()[2],
        "\"{\\\"seats\\\":2}\" false"
    );
}

/// Two screens of a model.
const FIRST: &str =
    r#"{"components": [{"id": "root", "component": "Text", "text": "The first screen"}]}"#;
const SECOND: &str =
    r#"{"components": [{"id": "root", "component": "Text", "text": "The second screen"}]}"#;
/// A component that no catalog has.
const WRONG: &str = r#"{"components": [{"id": "root", "component": "Carousel"}]}"#;

fn text(tab: &SurfacePage, surface_id: &str) -> String {
    let root = tab.surface(surface_id).component("root").expect("a root");
    root["text"].as_str().unwrap_or_default().to_owned()
}

#[tokio::test]
async fn a_model_draws_in_one_call_with_the_screen_first_and_each_request_is_told_to_the_log() {
    let server = Server::start(Desk::new([WRONG, FIRST, SECOND, FIRST, SECOND]).with_desk());
    let mut tab = server.tab(&[]).await;
    server.app().model.order.lock().unwrap().clear();
    let events = tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED")
    );
    assert_eq!(text(&tab, "answer"), "The first screen");
    // The application's own screen came first, once, because this turn had not shown it: the model draws on a page
    // that has it.
    assert_eq!(
        *server.app().model.order.lock().unwrap(),
        ["screen", "model"]
    );
    assert!(tab.surface("desk").component("ask").is_some());
    // A request that was refused and its repair: each has its line, once, when the drawing is over.
    let lines = server.app().attempts();
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert!(
        lines[0].starts_with("refused [\"") && lines[0].ends_with("100 tokens in, 10 out"),
        "{lines:?}"
    );
    assert_eq!(lines[1], "valid, 100 tokens in, 10 out");

    // The model writes over the surface that it wrote in an earlier run: it is told what is up, and changes it.
    tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(text(&tab, "answer"), "The second screen");
    let requests = server.app().model.recorded.asked();
    let Some(Message::User(up)) = requests[2].messages.last() else {
        panic!("what the kit says of the screen")
    };
    assert!(
        up.starts_with("A screen is up. Change it.") && up.contains("The first screen"),
        "{up}"
    );
    assert_eq!(server.app().attempts(), ["valid, 100 tokens in, 10 out"]);

    // Two drawings in one turn, for two surfaces: both are whole, and both can be used.
    let events = tab.run(tab.saying("draw two")).await.unwrap();
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED")
    );
    assert_eq!(
        (text(&tab, "answer"), text(&tab, "second")),
        (
            "The first screen".to_owned(),
            "The second screen".to_owned()
        )
    );
    assert_eq!(server.app().attempts().len(), 2);
    assert_eq!(server.app().log(), Vec::<String>::new());
}

#[tokio::test]
async fn a_drawing_on_an_id_of_its_own_tells_a_model_no_record_of_the_applications_screen() {
    // What the docs of `draw` and AS-29 warn of: on a surface of the screen a model is told what stands outside `/app`.
    for (says, is_told) in [("draw", false), ("draw the desk", true)] {
        let server = Server::start(Desk::new([go("/how", None).as_str(); 3]).with_desk());
        let mut tab = server.tab(&[]).await;
        // Whatever becomes of the answer: this is about the question.
        tab.run(tab.saying(says)).await.unwrap();
        let requests = server.app().model.recorded.asked();
        let words = |message: &Message| match message {
            Message::User(words) | Message::Assistant(words) => words.clone(),
            _ => String::new(),
        };
        let told: String = requests[0].messages.iter().map(words).collect();
        assert!(told.contains("/app"), "{told}");
        for record in ["Ann Secret", "Bob Secret"] {
            // The owner under `/app` is an Ann too, and is told in neither case.
            assert_eq!(told.contains(record), is_told, "{says}: {told}");
        }
        assert!(!told.contains("Fern Secret"), "{told}");
    }
}

#[tokio::test]
async fn a_model_that_fails_leaves_the_surface_as_it_was_and_the_reply_can_go_on_by_its_rules() {
    let server = Server::start(Desk::new([SAME]));
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    server.app().attempts();
    let before = json!(tab.surface("answer").component("done"));
    // The provider is down. The reply tells the person in its own words, and the run ends in order.
    let events = tab.run(tab.saying("draw, or say so")).await.unwrap();
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED")
    );
    assert_eq!(tab.last_words(), "I cannot draw that now.");
    assert_eq!(
        json!(tab.surface("answer").component("done")),
        before,
        "the surface is what it was"
    );
    assert_eq!(server.app().attempts(), ["no answer, ? tokens in, ? out"]);
    // The surface can be used again: its button is taken, and nothing is in the log.
    tab.run(tab.pressing("answer", "done")).await.unwrap();
    let (_, last) = server.app().last_asked();
    assert_eq!(
        last,
        r#"user: The person pressed "watered" with {"name":"Model literal"}."#
    );
    assert_eq!(server.app().log(), Vec::<String>::new());

    // A reply that gives the error back ends the run with it. The log has the provider's words, and the page has none.
    let events = tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_ERROR"));
    assert_eq!(json!(tab.surface("answer").component("done")), before);
    let log = server.app().log();
    assert_eq!(
        log,
        ["REPLY_FAILED in the thread ".to_owned()
            + &tab.request().thread_id
            + ": the model did not answer: the provider is down, key sk-secret"]
    );
    let sent = json!(events).to_string();
    assert!(
        !sent.contains("provider") && !sent.contains("sk-secret"),
        "{sent}"
    );
    assert_eq!(server.app().attempts(), ["no answer, ? tokens in, ? out"]);

    // No answer is valid, repairs included: the same, with a line for each request.
    let server = Server::start(Desk::new([WRONG, WRONG, WRONG]));
    let mut tab = server.tab(&[]).await;
    let events = tab.run(tab.saying("draw, or say so")).await.unwrap();
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED")
    );
    assert_eq!(tab.last_words(), "I cannot draw that now.");
    assert_eq!(
        tab.surface_ids().count(),
        0,
        "a screen that was new is gone"
    );
    assert_eq!(server.app().attempts().len(), 3);
}

#[tokio::test]
async fn what_the_application_cannot_place_is_its_own_mistake_and_no_model_is_asked() {
    let server = Server::start(Desk::new([FIRST]));
    let mut tab = server.tab(&[]).await;
    let events = tab
        .run(tab.saying("draw what cannot be placed"))
        .await
        .unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_ERROR"));
    let log = server.app().log();
    assert!(
        log.len() == 1
            && log[0].contains("a surface cannot be painted")
            && log[0].contains("no name"),
        "{log:?}"
    );
    assert!(server.app().model.recorded.asked().is_empty());
    assert_eq!(server.app().attempts(), Vec::<String>::new());
    // The error of a table is the application's own too, and `?` takes it.
    tab.run(tab.saying("a table of nothing")).await.unwrap();
    let log = server.app().log();
    assert!(
        log.len() == 1 && log[0].starts_with("REPLY_FAILED") && log[0].contains("name"),
        "{log:?}"
    );
}

#[tokio::test]
async fn the_person_leaves_while_the_model_writes_and_the_log_has_the_attempt_with_what_is_known_of_it(
) {
    let stopped = Arc::new(Notify::new());
    let mut app = Desk::new([FIRST]);
    app.model.stops = Some(Arc::clone(&stopped));
    let server = Server::start(app);
    let mut tab = server.tab(&[]).await;
    tokio::select! {
        _ = tab.run(tab.saying("draw")) => panic!("the model never ends its answer"),
        () = stopped.notified() => assert!(server.app().attempts().is_empty(), "the run is still open"),
    }
    // The page that is loaded next has the thread to itself, so the run of the first one is over.
    server.tab(&[]).await;
    assert_eq!(server.app().attempts(), ["unfinished, ? tokens in, ? out"]);
}

/// What a model writes for the workshop: the table of the jobs under a page, and `more` components, of which those
/// named in `children` stand beside the table. A row of the table writes the id of its job into the path that
/// `selected` is bound to, and raises `open`.
fn jobs_screen(selected: &str, children: &[&str], more: &[Value], data: Value) -> String {
    let open =
        json!({ "event": { "name": "open_job", "context": { "job": { "@path": selected } } } });
    let children = [&["jobs"], children].concat();
    let mut components = vec![
        json!({ "id": "root", "component": "Page", "title": "Today's jobs", "children": children }),
        json!({ "id": "jobs", "component": "JobTable", "jobs": { "@path": "/app/jobs" },
            "selected": { "@path": selected }, "open": open }),
    ];
    components.extend(more.iter().cloned());
    json!({ "components": components, "dataModel": data }).to_string()
}

/// A server with the workshop, and a tab of it after the model drew this answer on the surface `answer`.
async fn drawn(answer: &str) -> (Server, SurfacePage) {
    let server = Server::start_workshop(Desk::new([answer]).with_workshop());
    let mut tab = server.tab(&[]).await;
    let events = tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(
        kinds(&events).last().map(String::as_str),
        Some("RUN_FINISHED"),
        "{:?} {:?}",
        server.app().log(),
        server.app().attempts()
    );
    (server, tab)
}

fn field(id: &str, path: &str) -> Value {
    json!({ "id": id, "component": "TextField", "label": id, "value": { "@path": path } })
}

fn button(name: &str, context: Value) -> Value {
    json!({ "id": name, "component": "Button", "child": "label",
        "action": { "event": { "name": name, "context": context } } })
}

fn label() -> Value {
    json!({ "id": "label", "component": "Text", "text": "Go" })
}

#[tokio::test]
async fn a_component_of_the_applications_catalog_that_writes_the_key_of_a_row_hands_a_model_no_record(
) {
    let answer = jobs_screen("/selected", &[], &[], json!({ "selected": "" }));
    let (server, mut tab) = drawn(&answer).await;
    // The model drew the table without a word of a job.
    let words = |message: &Message| match message {
        Message::User(words) | Message::Assistant(words) => words.clone(),
        _ => String::new(),
    };
    let requests = server.app().model.recorded.asked();
    let told: String = requests[0].messages.iter().map(words).collect();
    assert!(told.contains("/app") && !told.contains("Secret"), "{told}");
    assert_eq!(
        tab.surface("answer").data()["app"]["jobs"][0]["id"],
        "J-104 Secret"
    );
    // What the view does when a person presses the first row: it writes the key of the row where the model bound
    // `selected`, and raises `open`. The press brings the key.
    tab.write("answer", "/selected", "J-104 Secret");
    let press = tab.raising("answer", "jobs", "open", "/");
    let brought = json!(press.forwarded_props).to_string();
    assert!(brought.contains("J-104 Secret"), "{brought}");
    tab.run(press).await.unwrap();
    assert_eq!(
        server.app().last_asked().1,
        r#"user: The person pressed "open_job". It also brought "job", from the application's data, which you are not shown."#
    );
}

#[tokio::test]
async fn beside_a_component_of_the_applications_catalog_a_model_is_told_what_was_typed_into_its_own_fields_and_nothing_that_the_component_may_write(
) {
    let context = json!({
        "lit": "yes",
        "typed": { "@path": "/form/name" },
        "form": { "@path": "/form" },
        "job": { "@path": "/selected" },
        "job_in_a_text": { "@call": "formatString", "args": { "value": "Job ${/selected}" } },
        "own_field": { "@path": "/note" },
        "beside": { "@path": "/ui/name" },
        "above": { "@path": "/ui" },
    });
    let own = |id: &str, path: &str| json!({ "id": id, "component": "Field", "label": id, "value": { "@path": path } });
    let more = [
        field("name", "/form/name"),
        // A field of the Basic Catalog on the path that the table writes: nobody can say which of the two wrote.
        field("same", "/selected"),
        // And one in the same member of the data as a field of the application's catalog.
        field("beside", "/ui/name"),
        own("note", "/note"),
        own("phone", "/ui/phone"),
        button("go", context),
        label(),
    ];
    let children = ["name", "same", "beside", "note", "phone", "go"];
    let data = json!({ "selected": "", "form": { "name": "" }, "note": "", "ui": { "name": "", "phone": "" } });
    let (server, mut tab) = drawn(&jobs_screen("/selected", &children, &more, data)).await;
    tab.write("answer", "/form/name", "Ada");
    tab.write("answer", "/selected", "J-104 Secret");
    tab.write("answer", "/note", "Call Dana Secret");
    tab.write("answer", "/ui/name", "Grace Secret");
    tab.write("answer", "/ui/phone", "555 Secret");
    let press = tab.pressing("answer", "go");
    let brought = json!(press.forwarded_props).to_string();
    for record in ["J-104 Secret", "Call Dana Secret", "555 Secret"] {
        assert!(brought.contains(record), "{brought}");
    }
    tab.run(press).await.unwrap();
    assert_eq!(
        server.app().last_asked().1,
        r#"user: The person pressed "go" with {"form":{"name":"Ada"},"lit":"yes","typed":"Ada"}. It also brought "above", "beside", "job", "job_in_a_text", "own_field", from the application's data, which you are not shown."#
    );
}

#[tokio::test]
async fn on_the_applications_own_screen_what_a_component_of_its_own_catalog_writes_is_named_and_what_a_field_of_the_basic_catalog_holds_is_told(
) {
    let own = json!({ "@catalogId": WORKSHOP_ID, "label": "Note", "value": { "@path": "/draft" } });
    let basic = json!({ "label": "Note", "value": { "@path": "/draft" } });
    let told = r#"user: The person pressed "go" with {"x":"Tea"}. It also brought "lit", from the application's data, which you are not shown."#;
    for (field, expected) in [(("Field", own), BOTH_NAMED), (("TextField", basic), told)] {
        let server = Server::start_workshop(Desk::new([]).with_workshop());
        server.app().make(Form {
            field,
            ..Form::typed_at("/draft", "/draft", &[("/draft", json!(""))])
        });
        let mut tab = server.tab(&[]).await;
        tab.write("desk", "/draft", "Tea");
        assert_eq!(went(&server, &mut tab, "desk").await, expected);
    }
}

#[tokio::test]
async fn a_form_of_a_models_own_is_told_as_a_person_filled_it_in_with_and_without_a_component_of_the_application_beside_it(
) {
    let options = json!([{ "label": "Small", "value": "s" }, { "label": "Large", "value": "l" }]);
    let context = json!({
        "name": { "@path": "/form/name" },
        "mail": { "@path": "/form/mail" },
        "size": { "@path": "/form/size" },
        "day": { "@path": "/form/day" },
    });
    let form = [
        field("name", "/form/name"),
        field("mail", "/form/mail"),
        json!({ "id": "size", "component": "ChoicePicker", "label": "Size", "value": { "@path": "/form/size" }, "options": options }),
        json!({ "id": "day", "component": "DateTimeInput", "label": "Day", "enableDate": true, "value": { "@path": "/form/day" } }),
        button("send", context),
        label(),
    ];
    let children = ["name", "mail", "size", "day", "send"];
    let data = json!({ "form": { "name": "", "mail": "", "size": [], "day": "" }, "selected": "" });
    let mut alone = form.to_vec();
    alone.push(json!({ "id": "root", "component": "Column", "children": children }));
    let alone = json!({ "components": alone, "dataModel": data }).to_string();
    let beside = jobs_screen("/selected", &children, &form, data.clone());
    for (answer, has_table) in [(alone, false), (beside, true)] {
        let (server, mut tab) = drawn(&answer).await;
        tab.write("answer", "/form/name", "Ada Lovelace");
        tab.write("answer", "/form/mail", "ada@example.com");
        tab.write("answer", "/form/size", json!(["l"]));
        tab.write("answer", "/form/day", "2027-01-02");
        tab.run(tab.pressing("answer", "send")).await.unwrap();
        assert_eq!(
            server.app().last_asked().1,
            r#"user: The person pressed "send" with {"day":"2027-01-02","mail":"ada@example.com","name":"Ada Lovelace","size":["l"]}."#,
            "with the table: {has_table}"
        );
        assert_eq!(server.app().log(), Vec::<String>::new());
    }
}

/// An answer with `lists` lists, each in the rows of the one before and each with a path of `length` bytes, and so
/// many buttons in the rows of the innermost.
fn nested_lists(lists: usize, length: usize, buttons: usize, context: &Value) -> String {
    let mut components = Vec::new();
    for at in 0..lists {
        let id = match at {
            0 => "root".to_owned(),
            at => format!("l{at}"),
        };
        let next = match at + 1 == lists {
            true => "col".to_owned(),
            false => format!("l{}", at + 1),
        };
        let name = "a".repeat(length);
        let path = match at {
            0 => format!("/{name}"),
            _ => name,
        };
        components.push(json!({ "id": id, "component": "List", "children": { "componentId": next, "path": path } }));
    }
    let ids: Vec<String> = (0..buttons).map(|at| format!("b{at}")).collect();
    components.push(json!({ "id": "col", "component": "Column", "children": ids }));
    for id in &ids {
        components.push(json!({ "id": id, "component": "Button", "child": "t",
            "action": { "event": { "name": "x", "context": context } } }));
    }
    components.push(json!({ "id": "t", "component": "Text", "text": "x" }));
    json!({ "components": components }).to_string()
}

#[tokio::test]
async fn a_thread_keeps_of_an_answer_with_long_lists_and_many_buttons_what_it_kept_before_and_one_letter_for_an_entry(
) {
    // The second context has an entry that goes on from a row of the innermost list.
    for context in [json!({}), json!({ "x": { "@path": "name" }, "lit": "yes" })] {
        let answer = nested_lists(40, 1_000, 1_000, &context);
        let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
        let server = Server::start_on(Desk::new([answer.as_str()]), Arc::clone(&store));
        let mut tab = server.tab(&[]).await;
        let events = tab.run(tab.saying("draw")).await.unwrap();
        assert_eq!(
            kinds(&events).last().map(String::as_str),
            Some("RUN_FINISHED")
        );
        assert_eq!(server.app().attempts(), ["valid, 100 tokens in, 10 out"]);
        let id = forma_a2ui::conversation::ThreadId::of(&You, "desk");
        let stored = store.load("you", id.as_str()).await.unwrap().unwrap();
        let offers = stored.thread.kept("forma.a2ui").expect("the offers");
        let kept = offers.to_string();

        // Nothing of a list is kept, and for each entry of a context one letter: nobody can name the row here.
        assert!(!kept.contains("aaaa"), "a path of a list is kept");
        let at = "/issued/surfaces/answer/actions";
        let actions = offers.pointer(at).and_then(Value::as_array).unwrap();
        assert_eq!(actions.len(), 1_000);
        let letters = if context == json!({}) {
            Value::Null
        } else {
            json!(".u")
        };
        let mut names: Vec<&str> = actions[0]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        names.retain(|name| *name != "marks");
        assert_eq!(
            names,
            [
                "catalogId",
                "component",
                "componentId",
                "context",
                "name",
                "path"
            ]
        );
        assert!(actions.iter().all(|action| action["marks"] == letters));
        // That is what a thread kept of it before a press was told to a model, and for an action with a context 11
        // bytes more and one for each entry.
        let mut without = offers.clone();
        let actions = without.pointer_mut(at).and_then(Value::as_array_mut);
        for action in actions.unwrap() {
            action.as_object_mut().unwrap().remove("marks");
        }
        let marks = kept.len() - without.to_string().len();
        assert_eq!(
            marks,
            if letters.is_null() {
                0
            } else {
                (11 + 2) * 1_000
            }
        );
        assert!(
            kept.len() < 2 * answer.len(),
            "{} bytes are kept of an answer of {}",
            kept.len(),
            answer.len()
        );
    }
}

/// Makes a stored thread what a release before this one kept: no letter of what an entry reads with an offer, nothing of
/// what a component of the application wrote, and no record of what the screen placed.
async fn as_an_older_release_kept_it(store: &Arc<dyn ThreadStore>) {
    let id = forma_a2ui::conversation::ThreadId::of(&You, "desk");
    let stored = store.load("you", id.as_str()).await.unwrap().unwrap();
    let mut thread = stored.thread;
    let mut offers = thread.kept("forma.a2ui").expect("the offers").clone();
    let mut letters = 0;
    for surface in offers["issued"]["surfaces"]
        .as_object_mut()
        .unwrap()
        .values_mut()
    {
        let wrote = surface.as_object_mut().unwrap().remove("wrote");
        assert!(wrote.is_some());
        for action in surface["actions"].as_array_mut().unwrap() {
            letters += usize::from(action.as_object_mut().unwrap().remove("marks").is_some());
        }
    }
    assert!(letters > 0 && thread.kept("forma.conversation.placed").is_some());
    thread.keep("forma.a2ui", offers);
    thread.keep("forma.conversation.placed", Value::Null);
    let saved = store.save("you", id.as_str(), Some(stored.revision), &thread);
    saved.await.unwrap();
}

#[tokio::test]
async fn a_thread_that_an_older_release_stored_is_read_drawn_on_pressed_and_saved_and_tells_nothing_that_it_cannot_judge(
) {
    let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
    let answer = go("/how", Some(json!({ "how": "" })));
    let before = Server::start_on(Desk::new([answer.as_str()]).with_desk(), Arc::clone(&store));
    let mut tab = before.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    drop((tab, before));
    as_an_older_release_kept_it(&store).await;

    // The server of this release starts on that store, and a page opens the thread.
    let again = go("/how", None);
    let after = Server::start_on(Desk::new([again.as_str()]).with_desk(), Arc::clone(&store));
    let mut tab = after.tab(&[]).await;
    assert_eq!(after.app().log(), Vec::<String>::new());
    // A press on the surface that a model wrote then: what is written out is told, and nobody can say what the
    // binding reads.
    tab.write("answer", "/how", "typed");
    assert_eq!(went(&after, &mut tab, "answer").await, X_NAMED);
    // The desk was on the screen before the thread kept what is placed there: nothing of it is the person's.
    tab.write("desk", "/question", "How late is it?");
    tab.run(tab.pressing("desk", "ask")).await.unwrap();
    assert_eq!(
        after.app().last_asked().1,
        r#"user: The person pressed "ask". It also brought "both", "customer", "name", "question", "topic", from the application's data, which you are not shown."#
    );
    // The model draws again, and from then on its own form is told.
    tab.run(tab.saying("draw")).await.unwrap();
    tab.write("answer", "/how", "typed");
    let told = r#"user: The person pressed "go" with {"lit":"yes","x":"typed"}."#;
    assert_eq!(went(&after, &mut tab, "answer").await, told);
    // What was saved has the letters, and says of both surfaces that nothing on them is a field of the screen.
    let id = forma_a2ui::conversation::ThreadId::of(&You, "desk");
    let thread = store
        .load("you", id.as_str())
        .await
        .unwrap()
        .unwrap()
        .thread;
    let offers = thread.kept("forma.a2ui").unwrap();
    for (surface, letters) in [("answer", ".."), ("desk", ".....")] {
        let marks = &offers["issued"]["surfaces"][surface]["actions"][0]["marks"];
        assert_eq!(marks, letters, "{surface}");
    }
    assert_eq!(
        thread.kept("forma.conversation.placed"),
        Some(&json!({ "answer": null, "desk": null }))
    );
}

/// The screen had a record in a field and emptied it, a page that was open before still shows the record, and
/// presses.
#[tokio::test]
async fn a_thread_without_a_record_of_what_was_placed_tells_no_field_of_a_surface_that_it_showed_before(
) {
    for is_older in [false, true] {
        let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
        let server = Server::start_on(Desk::new([]).with_desk(), Arc::clone(&store));
        server.app().places.store(true, Ordering::Relaxed);
        let mut old = server.tab(&[]).await;
        assert_eq!(old.surface("desk").data()["question"], "Record Secret");
        let mut new = server.tab(&[]).await;
        server.app().places.store(false, Ordering::Relaxed);
        new.write("desk", "/question", "");
        new.run(new.saying("thanks")).await.unwrap();
        assert_eq!(new.surface("desk").data()["question"], "");
        if is_older {
            as_an_older_release_kept_it(&store).await;
        }
        // The first run of this release, and then the press of the page that still has the record.
        new.run(new.saying("again")).await.unwrap();
        let press = old.pressing("desk", "ask");
        let brought = json!(press.forwarded_props).to_string();
        assert!(brought.contains("Record Secret"), "{brought}");
        old.run(press).await.unwrap();
        assert_eq!(
            server.app().last_asked().1,
            r#"user: The person pressed "ask". It also brought "both", "customer", "name", "question", "topic", from the application's data, which you are not shown."#,
            "a thread of an older release: {is_older}"
        );
    }
}

#[tokio::test]
async fn what_was_typed_into_a_models_form_on_a_page_that_missed_a_run_is_named_as_such_and_told_when_it_is_sent_again(
) {
    let context = json!({ "lit": "yes", "x": { "@path": "/how" }, "y": { "@path": "/app/owner" } });
    let components = json!([
        { "id": "root", "component": "Column", "children": ["how", "go"] },
        field("how", "/how"),
        button("go", context),
        label(),
    ]);
    let answer = json!({ "components": components, "dataModel": { "how": "" } }).to_string();
    let server = Server::start(Desk::new([answer.as_str()]));
    let mut first = server.tab(&[]).await;
    first.run(first.saying("draw")).await.unwrap();
    first.write("answer", "/how", "typed by the person");
    // Another tab of theirs has a run in between.
    let mut other = server.tab(&[]).await;
    other.run(other.saying("hello")).await.unwrap();
    assert_eq!(
        went(&server, &mut first, "answer").await,
        r#"user: The person pressed "go" with {"lit":"yes"}. It also brought "y", from the application's data, which you are not shown. It also brought "x" from a page that may show an older screen, so you are not told it. Ask the person to send it again."#
    );
    // The press brought the page the thread's last run, so the same form is told when it is sent again.
    first.write("answer", "/how", "typed again");
    assert_eq!(
        went(&server, &mut first, "answer").await,
        r#"user: The person pressed "go" with {"lit":"yes","x":"typed again"}. It also brought "y", from the application's data, which you are not shown."#
    );
}

#[tokio::test]
async fn a_surface_that_the_screen_takes_away_and_makes_again_keeps_what_it_once_placed() {
    let server = Server::start(Desk::new([]));
    let record = ("/name", json!("Ann Secret"));
    server
        .app()
        .make(Form::typed_at("/name", "/name", &[record]));
    let mut old = server.tab(&[]).await;
    // The screen has no desk any more, and then one with an empty field where the record was.
    server.app().make(None);
    let mut new = server.tab(&[]).await;
    assert_eq!(new.surface_ids().count(), 0);
    let empty = ("/name", json!(""));
    server
        .app()
        .make(Form::typed_at("/name", "/name", &[empty]));
    new.run(new.saying("hello")).await.unwrap();
    assert_eq!(new.surface("desk").data()["name"], "");
    // The page that was open all the while still shows the record, and brings it.
    let brought = json!(old.pressing("desk", "go").forwarded_props).to_string();
    assert!(brought.contains("Ann Secret"), "{brought}");
    assert_eq!(went(&server, &mut old, "desk").await, BOTH_NAMED);
    new.write("desk", "/name", "Typed");
    assert_eq!(went(&server, &mut new, "desk").await, BOTH_NAMED);
}

#[tokio::test]
async fn the_sentence_of_a_press_has_nothing_of_its_user_message_whatever_that_reads() {
    let says = json!({ "@call": "formatString", "args": { "value": "Water the plants of ${/app/owner}" } });
    let event = json!({ "name": "go", "context": { "lit": "yes", "x": { "@path": "/how" } }, "userMessage": says });
    let components = json!([
        { "id": "root", "component": "Column", "children": ["go"] },
        { "id": "go", "component": "Button", "child": "label", "action": { "event": event } },
        label(),
    ]);
    let answer = json!({ "components": components, "dataModel": { "how": "by hand" } }).to_string();
    let server = Server::start(Desk::new([answer.as_str()]));
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    let brought = json!(tab.pressing("answer", "go").forwarded_props).to_string();
    assert!(
        brought.contains("Water the plants of Ann Secret"),
        "{brought}"
    );
    let told = r#"user: The person pressed "go" with {"lit":"yes","x":"by hand"}."#;
    assert_eq!(went(&server, &mut tab, "answer").await, told);
}

/// The model's answer on a screen that is up: its components, and nothing of its data.
fn then(components: Value) -> String {
    json!({ "components": components }).to_string()
}

/// The table of the jobs, bound to this path.
fn jobs_at(path: &str) -> Value {
    json!({ "id": "jobs", "component": "JobTable", "jobs": { "@path": "/app/jobs" }, "selected": { "@path": path },
        "open": { "event": { "name": "open_job", "context": { "job": { "@path": path } } } } })
}

fn thanks() -> Value {
    json!({ "id": "jobs", "component": "Note", "text": "Thank you" })
}

/// A table with a button and a field of the model's own beside it, which the person fills in. The button brings `job`,
/// where the table writes, and `typed`.
fn jobs_with_a_form() -> String {
    let context = json!({ "job": { "@path": "/selected" }, "typed": { "@path": "/form/name" } });
    jobs_screen(
        "/selected",
        &["name", "go"],
        &[field("name", "/form/name"), button("go", context), label()],
        json!({ "selected": "", "form": { "name": "" } }),
    )
}

const JOB_NAMED: &str = r#"user: The person pressed "go" with {"typed":"Ada"}. It also brought "job", from the application's data, which you are not shown."#;

#[tokio::test]
async fn what_a_component_of_the_application_wrote_is_named_after_the_model_took_the_component_away_or_bound_it_anew(
) {
    let first = jobs_with_a_form();
    for (what, second) in [
        ("another component in its place", then(json!([thanks()]))),
        ("bound anew", then(json!([jobs_at("/other")]))),
        // Nothing draws it any more, and nothing was sent in its place.
        (
            "left behind",
            then(
                json!([{ "id": "root", "component": "Page", "title": "Done", "children": ["name", "go"] }]),
            ),
        ),
    ] {
        let third = then(json!([{ "id": "label", "component": "Text", "text": "Go on" }]));
        let answers = [first.as_str(), second.as_str(), third.as_str()];
        let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
        let server = Server::start_workshop_on(Desk::new(answers).with_workshop(), &store);
        let mut tab = server.tab(&[]).await;
        tab.run(tab.saying("draw")).await.unwrap();
        // The view of the table writes the key of the row that the person presses.
        tab.write("answer", "/selected", "J-104 Secret");
        tab.write("answer", "/form/name", "Ada");
        assert_eq!(went(&server, &mut tab, "answer").await, JOB_NAMED, "{what}");
        // It stays in the page's data, however often the model draws on the surface.
        for _ in 0..2 {
            tab.run(tab.saying("draw")).await.unwrap();
            assert_eq!(
                server.app().attempts().last().map(String::as_str),
                Some("valid, 100 tokens in, 10 out"),
                "{what}"
            );
            let data = tab.surface("answer").data();
            assert_eq!(data["selected"], "J-104 Secret", "{what}");
            assert_eq!(went(&server, &mut tab, "answer").await, JOB_NAMED, "{what}");
        }
        // And after a restart.
        drop((tab, server));
        let server = Server::start_workshop_on(Desk::new([]).with_workshop(), &store);
        let mut tab = server.tab(&[]).await;
        tab.write("answer", "/selected", "J-104 Secret");
        tab.write("answer", "/form/name", "Ada");
        assert_eq!(went(&server, &mut tab, "answer").await, JOB_NAMED, "{what}");
    }
}

/// The first answer of a drawing puts the table on the page and is refused, and the repair has something else in its
/// place. Between the two the person can press a row, which is written here once the drawing is over.
#[tokio::test]
async fn what_a_component_of_the_application_wrote_while_an_answer_was_written_is_named_when_the_repair_has_none(
) {
    let mut refused: Value = serde_json::from_str(&jobs_with_a_form()).unwrap();
    let parts = refused["components"].as_array_mut().unwrap();
    parts.push(json!({ "id": "wrong", "component": "No such component" }));
    let mut repair: Value = serde_json::from_str(&jobs_with_a_form()).unwrap();
    for component in repair["components"].as_array_mut().unwrap() {
        if component["id"] == "jobs" {
            *component = thanks();
        }
    }
    let (refused, repair) = (refused.to_string(), repair.to_string());
    let server =
        Server::start_workshop(Desk::new([refused.as_str(), repair.as_str()]).with_workshop());
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(server.app().attempts().len(), 2);
    assert_eq!(
        tab.surface("answer").component("jobs").unwrap()["component"],
        "Note"
    );
    tab.write("answer", "/selected", "J-104 Secret");
    tab.write("answer", "/form/name", "Ada");
    assert_eq!(went(&server, &mut tab, "answer").await, JOB_NAMED);
}

/// Writes one message of the surface `answer`, as an agent does that has no kit.
async fn write_answer(
    turn: &mut Turn<'_, Desk>,
    page: &mut forma_a2ui::Validator,
    kind: &str,
    mut body: Value,
) -> Result<(), Failed> {
    body["surfaceId"] = json!("answer");
    let message = json!({ "version": "1.0", kind: body });
    page.check(&message)?;
    turn.write("answer", page, &[message]).await
}

/// A component with the catalog that it is of, as a kit writes it.
fn of_the_workshop(mut component: Value) -> Value {
    component["@catalogId"] = json!(WORKSHOP_ID);
    component
}

/// The table with the form beside it, as the message that creates the surface.
fn half_of_it() -> Value {
    let mut body: Value = serde_json::from_str(&jobs_with_a_form()).unwrap();
    for component in body["components"].as_array_mut().unwrap() {
        if component["id"] == "root" || component["id"] == "jobs" {
            *component = of_the_workshop(component.take());
        }
    }
    body["catalogId"] = json!("https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json");
    body
}

/// A reply ended in order and never said that the surface is written. The person can press a row of the table on it.
#[tokio::test]
async fn what_a_component_of_the_application_wrote_on_a_surface_that_was_left_half_written_is_named_when_it_goes(
) {
    let server = Server::start_workshop(Desk::new([]).with_workshop());
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("write half of it")).await.unwrap();
    tab.write("answer", "/selected", "J-104 Secret");
    tab.write("answer", "/form/name", "Ada");
    tab.run(tab.saying("write the rest")).await.unwrap();
    let answer = tab.surface("answer");
    assert_eq!(answer.component("jobs").unwrap()["component"], "Note");
    assert_eq!(answer.data()["selected"], "J-104 Secret");
    assert_eq!(went(&server, &mut tab, "answer").await, JOB_NAMED);
}

#[tokio::test]
async fn on_a_surface_of_an_older_release_nobody_can_say_what_a_component_wrote_that_has_gone_since(
) {
    let first = jobs_with_a_form();
    let second = then(json!([thanks()]));
    let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
    let desk = Desk::new([first.as_str(), second.as_str()]).with_workshop();
    let server = Server::start_workshop_on(desk, &store);
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    tab.write("answer", "/selected", "J-104 Secret");
    tab.write("answer", "/form/name", "Ada");
    as_an_older_release_kept_it(&store).await;
    tab.run(tab.saying("draw")).await.unwrap();
    assert_eq!(
        went(&server, &mut tab, "answer").await,
        r#"user: The person pressed "go". It also brought "job", "typed", from the application's data, which you are not shown."#
    );
}

/// The screen had a field of the application's own catalog, then none, and then one of the Basic Catalog on the same
/// member of the data.
#[tokio::test]
async fn on_the_applications_own_screen_what_a_component_of_its_own_wrote_is_named_when_a_field_stands_there_later(
) {
    for goes_in_between in [false, true] {
        let server = Server::start_workshop(Desk::new([]).with_workshop());
        let empty = || Form::typed_at("/draft", "/draft", &[("/draft", json!(""))]);
        let own =
            json!({ "@catalogId": WORKSHOP_ID, "label": "Note", "value": { "@path": "/draft" } });
        server.app().make(Form {
            field: ("Field", own),
            ..empty()
        });
        let mut old = server.tab(&[]).await;
        old.write("desk", "/draft", "J-104 Secret");
        let mut new = server.tab(&[]).await;
        if goes_in_between {
            server.app().make(None);
            new.run(new.saying("hello")).await.unwrap();
            assert_eq!(new.surface_ids().count(), 0);
        }
        server.app().make(empty());
        new.run(new.saying("hello")).await.unwrap();
        // The page that was open all the while still has what the component wrote.
        let brought = json!(old.pressing("desk", "go").forwarded_props).to_string();
        assert!(brought.contains("J-104 Secret"), "{brought}");
        assert_eq!(
            went(&server, &mut old, "desk").await,
            BOTH_NAMED,
            "the surface was away: {goes_in_between}"
        );
    }
}

/// The first thing that this release does with an older thread is to write the document of a page.
#[tokio::test]
async fn a_document_that_is_written_first_keeps_that_nobody_knows_what_an_older_release_placed() {
    let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
    let server = Server::start_on(Desk::new([]).with_desk(), Arc::clone(&store));
    server.app().places.store(true, Ordering::Relaxed);
    let mut old = server.tab(&[]).await;
    server.app().places.store(false, Ordering::Relaxed);
    let mut new = server.tab(&[]).await;
    new.write("desk", "/question", "");
    new.run(new.saying("thanks")).await.unwrap();
    as_an_older_release_kept_it(&store).await;
    let ctx = server.talk.serve(&You, "desk", RenderCtx::new()).await;
    let page = server.page.render(&Orders {}, &ctx).expect("a page");
    let html = page.into_parts_unchecked().html;
    assert!(html.contains("data-a2ui-surface"), "the desk is drawn");
    let id = forma_a2ui::conversation::ThreadId::of(&You, "desk");
    let stored = store.load("you", id.as_str()).await.unwrap().unwrap();
    assert_eq!(
        stored.thread.kept("forma.conversation.placed"),
        Some(&json!({ "desk": null }))
    );
    // The page that was open all the while still has the record in the field.
    let press = old.pressing("desk", "ask");
    let brought = json!(press.forwarded_props).to_string();
    assert!(brought.contains("Record Secret"), "{brought}");
    old.run(press).await.unwrap();
    assert_eq!(
        server.app().last_asked().1,
        r#"user: The person pressed "ask". It also brought "both", "customer", "name", "question", "topic", from the application's data, which you are not shown."#
    );
}

/// What remains, and is said in AS-29: that a button could be pressed is one yes or no of what its rule reads.
#[tokio::test]
async fn a_rule_of_a_button_that_reads_a_record_says_whether_it_holds_by_the_press_and_nothing_more(
) {
    let with = |name: &str, pattern: &str| {
        let value = json!({ "@path": "/app/owner" });
        let rule =
            json!({ "@call": "regex", "args": { "value": value.clone(), "pattern": pattern } });
        let mut button = button(name, json!({ "owner": value, "rule": rule.clone() }));
        button["@checks"] = json!([{ "condition": rule, "message": "no" }]);
        button
    };
    let components = json!([
        { "id": "root", "component": "Column", "children": ["with_a", "with_b"] },
        with("with_a", "^A"),
        with("with_b", "^B"),
        label(),
    ]);
    let answer = then(components);
    let server = Server::start(Desk::new([answer.as_str()]));
    let mut tab = server.tab(&[]).await;
    tab.run(tab.saying("draw")).await.unwrap();
    tab.run(tab.pressing("answer", "with_a")).await.unwrap();
    assert_eq!(
        server.app().last_asked().1,
        r#"user: The person pressed "with_a". It also brought "owner", "rule", from the application's data, which you are not shown."#
    );
    // The rule of the other does not hold, so nobody can press it.
    let press = std::panic::AssertUnwindSafe(|| tab.pressing("answer", "with_b"));
    assert!(std::panic::catch_unwind(press).is_err());
}

/// FORMA-664: a run keeps at most 4,194,304 bytes and 400,000 values under one name (`Run::keep`). What a
/// conversation keeps there of the largest answers is far from it: the offers of 1,000 buttons with two entries each
/// are under a tenth, and those of 3,000, which is more than a third of what one answer can hold, under a sixth.
#[tokio::test]
async fn what_a_conversation_keeps_of_a_large_answer_is_far_from_what_a_thread_keeps_under_one_name(
) {
    const BYTES: usize = 4_194_304;
    const VALUES: usize = 400_000;
    let context = json!({ "x": { "@path": "name" }, "lit": "yes" });
    for (lists, length, buttons, share) in [(40, 1_000, 1_000, 10), (1, 10, 3_000, 6)] {
        let answer = nested_lists(lists, length, buttons, &context);
        let store: Arc<dyn ThreadStore> = Arc::new(MemoryThreadStore::new());
        let server = Server::start_on(Desk::new([answer.as_str()]), Arc::clone(&store));
        let mut tab = server.tab(&[]).await;
        let events = tab.run(tab.saying("draw")).await.unwrap();
        assert_eq!(
            kinds(&events).last().map(String::as_str),
            Some("RUN_FINISHED")
        );
        let id = forma_a2ui::conversation::ThreadId::of(&You, "desk");
        let stored = store.load("you", id.as_str()).await.unwrap().unwrap();
        let names = [
            "forma.a2ui",
            "forma.conversation.screen",
            "forma.conversation.name",
            "forma.conversation.placed",
        ];
        for name in names {
            let kept = stored.thread.kept(name).expect(name);
            let (bytes, values) = (kept.to_string().len(), forma_ag_ui::count_values(kept));
            assert!(
                bytes * share < BYTES && values * share < VALUES,
                "{name} keeps {bytes} bytes and {values} values of an answer with {buttons} buttons"
            );
            // The offers are what is large, and the other three are a few bytes.
            let is_large = bytes > 100_000;
            assert_eq!(is_large, name == "forma.a2ui", "{name}: {bytes} bytes");
        }
    }
}
