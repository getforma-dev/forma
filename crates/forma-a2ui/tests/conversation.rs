//! A conversation that the server holds: one trait, one call for the page's handler, and the route of the agent
//! (FORMA-600). The pages here are those of the testing kit, which say what `conversation` of
//! `@getforma/a2ui/conversation` says: no state, and the last run that they have.
//!
//! `fixtures/served-page` is what `@getforma/build` writes for an application whose page has the place `orders`.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{request::Parts, StatusCode};
use axum::routing::post;
use axum::Router;
use forma_a2ui::agent::{Drawing, Message, ModelKit, Recorded, Reply, ToolCall, Usage};
use forma_a2ui::conversation::{
    Conversation, Conversations, Entered, Failed, Failure, Screen, Setup, StartError, ThreadId,
    Turn, REFUSED,
};
use forma_a2ui::testing::SurfacePage;
use forma_a2ui::{Catalog, Surface};
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::{Event, Interrupt, ResumeEntryStatus, Tool};
use forma_ag_ui::{
    BoxFuture, DefaultTrustPolicy, Limits, MemoryThreadStore, Owner, Rejection, RunEndpoint,
    RunRequest, RunStream, StoreError, Stored, Thread, ThreadStore,
};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, PageHandle, RenderCtx};
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Embed)]
#[folder = "tests/fixtures/served-page/"]
struct Built;

const CATALOG: &str =
    include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
const INSTRUCTIONS: &str =
    include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
const ORIGIN: &str = "https://app.example";
/// What a model answers when it is asked for a plan.
const PLANNED: &str = r#"{"messages":[{"version":"1.0","createSurface":{"surfaceId":"plan","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","components":[{"id":"root","component":"Column","children":["title","done"]},{"id":"title","component":"Text","text":"Monday: soup"},{"id":"done","component":"Button","child":"done_label","action":{"event":{"name":"plan_done"}}},{"id":"done_label","component":"Text","text":"Done"}]}}]}"#;

#[derive(PageProps)]
struct Orders {}

/// Stands in for a sign-in: the name in a header.
struct Visitor(String);

impl<S: Sync> FromRequestParts<S> for Visitor {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        let name = parts.headers.get("x-visitor");
        let name = name.and_then(|name| name.to_str().ok());
        Ok(Self(name.ok_or(StatusCode::UNAUTHORIZED)?.to_owned()))
    }
}

impl Owner for Visitor {
    fn owner_key(&self) -> String {
        self.0.clone()
    }
}

fn visitor(name: &str) -> Visitor {
    Visitor(name.to_owned())
}

/// A list with a field and a button. Each row is in the data twice, so a surface is larger than its state.
fn list_surface(
    items: &[String],
    draft: &str,
    catalogs: &[Arc<Catalog>],
) -> Result<Surface, Failed> {
    let rows: Vec<Value> = items.iter().map(|name| json!({ "name": name })).collect();
    let add = json!({ "event": { "name": "add", "context": { "name": { "@path": "/draft" } } } });
    let mut surface = Surface::new("orders", catalogs)?;
    surface
        .component(
            "root",
            "Column",
            json!({ "children": ["items", "draft", "add", "plan"] }),
        )?
        .component(
            "items",
            "List",
            json!({ "children": { "componentId": "item", "path": "/items" } }),
        )?
        .component("item", "Text", json!({ "text": { "@path": "name" } }))?
        .component(
            "draft",
            "TextField",
            json!({ "label": "To buy", "value": { "@path": "/draft" } }),
        )?
        .component(
            "add",
            "Button",
            json!({ "child": "add_label", "action": add }),
        )?
        .component("add_label", "Text", json!({ "text": "Add" }))?
        .component(
            "plan",
            "Button",
            json!({ "child": "plan_label", "action": { "event": { "name": "plan" } } }),
        )?
        .component("plan_label", "Text", json!({ "text": "Plan the week" }))?
        .data("/items", json!(rows))?
        .data("/again", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model();
    Ok(surface)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct List {
    items: Vec<String>,
    /// What the agent remembers and no surface shows.
    #[serde(skip_serializing_if = "String::is_empty")]
    notes: String,
}

/// A shopping list whose agent does what the words say.
#[derive(Default)]
struct Shop {
    log: Mutex<Vec<String>>,
    /// What `reply` saw of each request.
    seen: Mutex<Vec<String>>,
    /// The screen fails, or takes its time.
    no_screen: AtomicBool,
    slow_screen: AtomicBool,
}

impl Shop {
    fn log(&self) -> Vec<String> {
        std::mem::take(&mut *self.log.lock().unwrap())
    }

    fn codes(&self) -> Vec<String> {
        let codes = self.log().into_iter();
        codes
            .map(|line| line.split(' ').next().unwrap().to_owned())
            .collect()
    }
}

impl Conversation for Shop {
    type Owner = Visitor;
    type State = List;

    async fn screen(
        &self,
        _: &Visitor,
        list: &List,
        entered: &Entered,
        catalogs: &[Arc<Catalog>],
    ) -> Result<Screen, Failed> {
        if self.slow_screen.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        if self.no_screen.load(Ordering::Relaxed) {
            return Err(Failed::other("the database is down"));
        }
        Ok(list_surface(&list.items, entered.text("orders", "draft"), catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let said = turn.said().map(str::to_owned);
        let pressed = turn.pressed("add").map(|add| add.context["name"].clone());
        let refused = turn.refused().map(|error| error.code());
        self.seen.lock().unwrap().push(format!(
            "{} said {said:?} pressed {pressed:?} refused {refused:?} has {}",
            turn.owner.0,
            turn.state.items.len()
        ));
        let answers = turn.input.answers().iter();
        if answers
            .clone()
            .any(|answer| answer.entry.status == ResumeEntryStatus::Resolved)
        {
            turn.state.items.clear();
        }
        if let Some(result) = turn.input.results().first() {
            let seat = json!(result.content)
                .as_str()
                .unwrap_or_default()
                .to_owned();
            return turn.say(format!("Your seat is {seat}.")).await;
        }
        if let Some(Value::String(name)) = pressed {
            turn.state.items.push(name);
            turn.entered.set("orders", "draft", json!(""));
        }
        let wants_plan = turn.pressed("plan").is_some();
        match said.as_deref().or(wants_plan.then_some("plan")) {
            None | Some("nothing") => {}
            Some("clear the list") if answers.len() == 0 => turn.ask([Interrupt {
                id: format!("{}/clear", turn.input.run_id()),
                reason: "approval".to_owned(),
                message: Some("Clear the list?".to_owned()),
                ..Interrupt::default()
            }]),
            Some("clear the list") => {}
            Some("hello") => return turn.say("Hello.").await,
            // A tool that the page runs: the agent calls it, and the next request brings what it gave.
            Some("a seat") if turn.input.results().is_empty() => {
                let call = format!("{}/book", turn.input.run_id());
                turn.run.tool_call_start(call.clone(), "book").await?;
                let seats = r#"{"seats":1}"#;
                turn.run.tool_call_args(call.clone(), seats).await?;
                return Ok(turn.run.tool_call_end(call).await?);
            }
            Some("full") => {
                turn.refuse("LIST_FULL");
                return Ok(());
            }
            Some("fail") => return Err(Failed::other("the model is down")),
            Some("forget to show") => {
                turn.state.items.push("Lost".to_owned());
                return Ok(());
            }
            Some("change after show") => {
                turn.show().await?;
                turn.state.items.push("Lost".to_owned());
                return Ok(());
            }
            // A megabyte and a half in one name: more than one event holds.
            Some("huge") => turn.state.items.push("x".repeat(1_500_000)),
            Some("huge, quietly") => {
                turn.state.items.push("x".repeat(1_500_000));
                assert!(matches!(turn.show().await, Err(Failed::TooLarge)));
                // The state is again what the thread has.
                assert!(turn.state.items.iter().all(|name| name.len() < 100));
                return Ok(());
            }
            // More than a megabyte that no surface shows: the screen fits, and the state does not.
            Some("bulky") => turn.state.notes = "n".repeat(1_100_000),
            // The state fits, and the surface, which holds each name twice, does not.
            Some("wide") => turn.state.items.push("y".repeat(600_000)),
            Some("plan") => {
                turn.show().await?;
                let document = serde_json::from_str(CATALOG).unwrap();
                let kit = ModelKit::new(&document, INSTRUCTIONS).unwrap().streaming();
                let model = Recorded::new([Reply {
                    calls: vec![ToolCall {
                        name: "draw_surface".to_owned(),
                        arguments: PLANNED.to_owned(),
                    }],
                    cut_off: false,
                    usage: Usage::new(Some(100), Some(10)),
                }]);
                let mut shown = turn.shown();
                let asked = vec![Message::User("A plan for the week.".to_owned())];
                let (drawing, mut attempts) = (Drawing::new("plan", asked), Vec::new());
                let mut parts = kit.stream(&model, &mut shown, &drawing, &mut attempts);
                while let Some(messages) = parts.next().await.map_err(Failed::other)? {
                    turn.write("plan", parts.page(), &messages).await?;
                }
                return turn.written("plan", &shown).await;
            }
            Some(name) => turn.state.items.push(name.to_owned()),
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        assert!(!failure.thread_id.is_empty());
        self.log.lock().unwrap().push(failure.to_string());
    }
}

/// A store that fails when a test says so.
#[derive(Default)]
struct Faulty {
    threads: MemoryThreadStore,
    no_load: AtomicBool,
    no_save: AtomicBool,
}

fn broken() -> StoreError {
    StoreError::Failed("the disk is full".into())
}

impl ThreadStore for Faulty {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        if self.no_load.load(Ordering::Relaxed) {
            return Box::pin(async { Err(broken()) });
        }
        self.threads.load(owner, id)
    }
    fn save<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        if self.no_save.load(Ordering::Relaxed) {
            return Box::pin(async { Err(broken()) });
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

/// A server with this application on this store, as it stands when it listens.
struct Server<C: Conversation<Owner = Visitor>> {
    talk: Conversations<C>,
    page: PageHandle<Orders>,
    catalog: Arc<Catalog>,
}

impl<C: Conversation<Owner = Visitor>> Server<C> {
    fn start(app: C, store: Arc<dyn ThreadStore>) -> Self {
        Self::start_at(app, store, &["orders"]).expect("it starts")
    }

    fn start_at(
        app: C,
        store: Arc<dyn ThreadStore>,
        places: &[&'static str],
    ) -> Result<Self, StartError> {
        let page = orders();
        let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
        let setup = Setup {
            catalogs: &[CATALOG],
            manifest: &manifest,
            file: &file,
            page: &|ctx| page.render(&Orders {}, ctx),
            places,
            origin: ORIGIN,
            path: "/orders",
            label: "Assistant",
            locale: "en",
            // More requests in a minute than a person makes: a test makes them in a moment.
            endpoint: RunEndpoint::new(store).limits(Limits {
                requests_per_minute: 10_000,
                ..Limits::default()
            }),
            // What else a page may send: the result of the one tool that it runs.
            policy: DefaultTrustPolicy::new().allow_page_tool(book(), |_| true),
        };
        let talk = Conversations::new(app, setup)?;
        let catalog = Arc::clone(&talk.catalogs()[0]);
        Ok(Self {
            talk,
            page: page.clone(),
            catalog,
        })
    }

    /// The document of this person's page for the thread `name`, as their browser gets it.
    async fn document(&self, who: &str, name: &str) -> String {
        let ctx = self.talk.serve(&visitor(who), name, RenderCtx::new()).await;
        let response = self.page.render(&Orders {}, &ctx).expect("a page");
        response.into_parts_unchecked().html
    }

    /// A tab of this person on the thread `name`, which the server has named and no document drew.
    async fn tab(&self, who: &str, name: &str) -> SurfacePage {
        let router = Router::new().route("/agent", self.talk.agent());
        let id = self.talk.open(&visitor(who), name).await;
        let page = TestPage::new(router, "/agent").header("x-visitor", who);
        SurfacePage::new(
            page.on_thread(id.as_str()).naming_runs(),
            vec![Arc::clone(&self.catalog)],
        )
    }

    async fn stored(&self, who: &str, name: &str) -> Option<Thread> {
        let id = ThreadId::of(&visitor(who), name);
        let stored = self.talk.endpoint().store().load(who, id.as_str()).await;
        stored.expect("the store works").map(|stored| stored.thread)
    }

    async fn state(&self, who: &str, name: &str) -> Value {
        let thread = self.stored(who, name).await.expect("a thread");
        thread.state().cloned().unwrap_or(Value::Null)
    }
}

/// The tool that a page of the shop runs.
fn book() -> Tool {
    Tool {
        name: "book".to_owned(),
        description: "Books a seat in the page".to_owned(),
        ..Tool::default()
    }
}

fn shop() -> Server<Shop> {
    Server::start(Shop::default(), Arc::new(MemoryThreadStore::new()))
}

/// The rows that a page shows.
fn rows(page: &SurfacePage) -> Vec<String> {
    let data = page.surface("orders").data();
    let rows = data["items"].as_array().cloned().unwrap_or_default();
    rows.iter()
        .map(|row| row["name"].as_str().unwrap().to_owned())
        .collect()
}

fn kinds(events: &[Event]) -> Vec<String> {
    let kind = |event: &Event| json!(event)["type"].as_str().unwrap().to_owned();
    events.iter().map(kind).collect()
}

/// The code with which a run told the person that something was not done.
fn refused(events: &[Event]) -> Vec<String> {
    let told = events.iter().filter_map(|event| match event {
        Event::Custom(event) if event.name == REFUSED => Some(&event.value),
        _ => None,
    });
    told.map(|value| {
        assert_eq!(value["version"], 1);
        value["code"].as_str().unwrap().to_owned()
    })
    .collect()
}

fn run_error(events: &[Event]) -> Option<String> {
    match events.last() {
        Some(Event::RunError(error)) => error.code.clone(),
        _ => None,
    }
}

async fn add(page: &mut SurfacePage, name: &str) -> Vec<Event> {
    page.write("orders", "/draft", name);
    page.run(page.pressing("orders", "add"))
        .await
        .expect("a run")
}

/// Asks for the screen and nothing else, as a page does that was just opened.
async fn paint(page: &mut SurfacePage) -> Vec<Event> {
    let mut request = page.request();
    request.forwarded_props = Some(json!({ "forma": { "paint": { "version": 1 } } }));
    page.run(request).await.expect("a run")
}

async fn say(page: &mut SurfacePage, words: &str) -> Vec<Event> {
    page.run(page.saying(words)).await.expect("a run")
}

#[tokio::test]
async fn the_state_is_the_servers_so_a_press_in_an_older_tab_acts_on_the_list_as_it_is() {
    let server = shop();
    let (mut first, mut second) = (
        server.tab("ann", "shopping").await,
        server.tab("ann", "shopping").await,
    );
    say(&mut first, "Milk").await;
    // The second tab opens, and has the list.
    second.reload().await.unwrap();
    paint(&mut second).await;
    assert_eq!(rows(&second), ["Milk"]);
    // Neither of the two was a question for the agent: its code ran once, for the words.
    assert_eq!(server.talk.app().seen.lock().unwrap().len(), 1);
    add(&mut second, "Eggs").await;
    assert_eq!(rows(&second), ["Milk", "Eggs"]);
    // The first tab still shows one row. Its press does not save that over the newer list: it adds to the list
    // of the thread, and the tab is sent all of it, because it does not name the thread's last run.
    assert_eq!(rows(&first), ["Milk"]);
    let events = add(&mut first, "Bread").await;
    assert!(
        kinds(&events).contains(&"ACTIVITY_SNAPSHOT".to_owned()),
        "{:?}",
        kinds(&events)
    );
    assert_eq!(rows(&first), ["Milk", "Eggs", "Bread"]);
    let all = json!({ "items": ["Milk", "Eggs", "Bread"] });
    assert_eq!(server.state("ann", "shopping").await, all);
    // A page that has the last run gets what changed, and no more.
    let events = add(&mut first, "Tea").await;
    let kinds = kinds(&events);
    assert!(
        kinds.contains(&"ACTIVITY_DELTA".to_owned())
            && !kinds.contains(&"ACTIVITY_SNAPSHOT".to_owned()),
        "{kinds:?}"
    );
    assert_eq!(rows(&first), ["Milk", "Eggs", "Bread", "Tea"]);
    // The change is made against what the page returned, so the field that the person had typed into is emptied.
    assert_eq!(first.surface("orders").data()["draft"], "");

    // Twenty times, each tab one press, with nothing awaited in between: nothing is lost, and nothing is done twice.
    let mut expected = vec![
        "Milk".to_owned(),
        "Eggs".into(),
        "Bread".into(),
        "Tea".into(),
    ];
    for round in 0..20 {
        for (tab, page) in [&mut first, &mut second].into_iter().enumerate() {
            let name = format!("{round}-{tab}");
            add(page, &name).await;
            expected.push(name);
        }
    }
    assert_eq!(
        server.state("ann", "shopping").await,
        json!({ "items": expected })
    );
    assert_eq!(rows(&second), expected);
    assert!(server.talk.app().log().is_empty());
}

#[tokio::test]
async fn a_state_that_a_request_carries_is_not_what_the_run_starts_from_and_is_not_saved() {
    let server = shop();
    let mut tab = server.tab("ann", "shopping").await;
    say(&mut tab, "Milk").await;
    for state in [
        json!({ "items": ["A secret"] }),
        json!({ "items": [] }),
        json!(7),
    ] {
        let mut request = tab.saying("nothing");
        request.state = Some(state);
        tab.run(request)
            .await
            .expect("a state is not refused: it is not read");
        assert_eq!(
            server.state("ann", "shopping").await,
            json!({ "items": ["Milk"] })
        );
        assert_eq!(rows(&tab), ["Milk"]);
    }
}

#[tokio::test]
async fn a_thread_is_the_one_of_who_asks_and_a_person_has_as_many_as_the_application_names() {
    let server = shop();
    let mut anns = server.tab("ann", "shopping").await;
    say(&mut anns, "A secret").await;
    // The page that ann left open, under the sign-in of bob.
    let router = Router::new().route("/agent", server.talk.agent());
    let id = ThreadId::of(&visitor("ann"), "shopping");
    let left = TestPage::new(router.clone(), "/agent").header("x-visitor", "bob");
    let mut left = SurfacePage::new(
        left.on_thread(id.as_str()),
        vec![Arc::clone(&server.catalog)],
    );
    for request in [left.saying("Milk"), left.request()] {
        let refused = left.run(request).await.unwrap_err();
        assert_eq!(
            (refused.status, refused.code.as_str()),
            (403, "THREAD_NOT_YOURS")
        );
    }
    // A constant, and a name without its digest, are nobody's.
    for other in ["shopping", "thread-1", "shopping."] {
        let page = TestPage::new(router.clone(), "/agent").header("x-visitor", "bob");
        let mut page = page.on_thread(other);
        let refused = page.run(page.saying("Milk")).await.unwrap_err();
        assert_eq!(refused.code, "THREAD_NOT_YOURS", "{other}");
    }
    assert!(server.stored("bob", "shopping").await.is_none());
    assert_eq!(
        server.talk.app().seen.lock().unwrap().len(),
        1,
        "nothing of bob's ran"
    );
    // Nor does a request make a thread: a person has those that the server named for a page, however many ids of
    // their own they work out. Here the names are known, and so is the key.
    for n in 0..300 {
        let name = format!("made-up-{n}");
        let made_up = ThreadId::of(&visitor("ann"), &name);
        let page = TestPage::new(router.clone(), "/agent").header("x-visitor", "ann");
        let mut page = page.on_thread(made_up.as_str());
        for request in [page.saying("Milk"), page.request()] {
            let refused = page.run(request).await.unwrap_err();
            assert_eq!(
                (refused.status, refused.code.as_str()),
                (403, "THREAD_NOT_YOURS"),
                "{name}"
            );
        }
        assert!(server.stored("ann", &name).await.is_none(), "{name}");
    }
    // A thread that was deleted does not come back with the next press of a page that still shows it.
    server
        .talk
        .endpoint()
        .store()
        .delete("ann", id.as_str())
        .await
        .unwrap();
    let refused = anns.run(anns.saying("Back again")).await.unwrap_err();
    assert_eq!(refused.code, "THREAD_NOT_YOURS");
    assert!(server.stored("ann", "shopping").await.is_none());
    server.talk.open(&visitor("ann"), "shopping").await;
    say(&mut anns, "A secret").await;

    // Bob has his own, and each name is a thread of its own, with odd names too.
    let mut bobs = server.tab("bob", "shopping").await;
    say(&mut bobs, "Tea").await;
    assert_eq!(rows(&bobs), ["Tea"]);
    for name in ["list-42", "a list / with <odd> \"names\"", ""] {
        let mut other = server.tab("ann", name).await;
        say(&mut other, name).await;
        assert_eq!(server.state("ann", name).await, json!({ "items": [name] }));
    }
    assert_eq!(
        server.state("ann", "shopping").await,
        json!({ "items": ["A secret"] })
    );
    // The same after a restart: nothing was kept for the ids.
    let again = ThreadId::of(&visitor("ann"), "shopping");
    assert_eq!(again, id);
    let html = server.document("ann", "shopping").await;
    assert!(
        html.contains(&format!(
            r#"<template data-forma-thread="{id}" data-label="Assistant""#
        )),
        "{html}"
    );
}

#[tokio::test]
async fn the_document_shows_the_thread_and_says_when_the_thread_has_more_than_it_shows() {
    let server = shop();
    const MORE: &str = " data-more></template>";
    // A new visitor: the surface, the thread, and nothing more to ask for.
    let html = server.document("ann", "shopping").await;
    assert!(html.contains(r#"<div data-forma-place="orders"><section class="a2ui-surface" data-a2ui-surface="orders""#), "{html}");
    assert!(
        html.contains("<template data-forma-thread=") && !html.contains(MORE),
        "{html}"
    );
    // No state travels in the document: the page sends none back.
    assert!(!html.contains(r#""shows""#), "{html}");
    assert_eq!(html.matches("<template data-forma-thread").count(), 1);
    // What the surface offers was saved with the thread, so the press of a page that only has the document is taken.
    let mut tab = server.tab("ann", "shopping").await;
    paint(&mut tab).await;
    add(&mut tab, "Milk").await;
    assert_eq!(rows(&tab), ["Milk"]);
    let html = server.document("ann", "shopping").await;
    assert!(html.contains("Milk") && !html.contains(MORE), "{html}");

    // Words were said: they are the thread's, and the page asks for them.
    say(&mut tab, "hello").await;
    assert!(server.document("ann", "shopping").await.contains(MORE));
    let mut loaded = server.tab("ann", "shopping").await;
    let events = loaded.reload().await.unwrap();
    assert!(kinds(&events).contains(&"MESSAGES_SNAPSHOT".to_owned()));
    assert_eq!(loaded.last_words(), "Hello.");

    // A question is open.
    let mut asks = server.tab("ann", "asks").await;
    say(&mut asks, "Milk").await;
    let html = server.document("ann", "asks").await;
    say(&mut asks, "clear the list").await;
    assert_eq!(asks.questions().len(), 1);
    let asked = server.document("ann", "asks").await;
    assert!(html.contains(MORE) && asked.contains(MORE) && asked.contains("Milk"));
    asks.run(asks.answering(&ResumeEntryStatus::Resolved, None))
        .await
        .unwrap();
    assert_eq!(server.state("ann", "asks").await, json!({ "items": [] }));
    assert!(server.talk.app().log().is_empty());
}

#[tokio::test]
async fn a_surface_that_a_model_wrote_comes_back_with_the_thread() {
    let server = shop();
    // A thread on which only buttons were pressed has nothing but its screen.
    let html = server.document("ann", "week").await;
    assert!(!html.contains("data-more"));
    let mut tab = server.tab("ann", "week").await;
    paint(&mut tab).await;
    add(&mut tab, "Milk").await;
    assert!(!server.document("ann", "week").await.contains("data-more"));

    // The plan is asked for with a button, so no word is said on this thread.
    let events = tab.run(tab.pressing("orders", "plan")).await.unwrap();
    assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
    assert_eq!(
        tab.surface("plan").component("title").unwrap()["text"],
        "Monday: soup"
    );
    // The document draws the screen, and says that the thread has more: the page then asks, and has the plan.
    let html = server.document("ann", "week").await;
    assert!(
        html.contains("data-more") && html.contains("Milk") && !html.contains("Monday: soup"),
        "{html}"
    );
    let mut loaded = server.tab("ann", "week").await;
    loaded.reload().await.unwrap();
    assert_eq!(
        loaded.surface("plan").component("title").unwrap()["text"],
        "Monday: soup"
    );
    // A press on the plan is taken, also after the reload.
    let events = loaded.run(loaded.pressing("plan", "done")).await.unwrap();
    assert!(refused(&events).is_empty());
    let seen = server
        .talk
        .app()
        .seen
        .lock()
        .unwrap()
        .last()
        .cloned()
        .unwrap();
    assert!(seen.contains("refused None"), "{seen}");
    assert!(server.talk.app().log().is_empty());
}

#[tokio::test]
async fn the_conversation_ends_the_run_and_nothing_that_was_changed_is_left_unsaved_in_silence() {
    let server = shop();
    let mut tab = server.tab("ann", "shopping").await;
    say(&mut tab, "Milk").await;
    let kept = json!({ "items": ["Milk"] });

    // A reply that returns without a word: the run ends as a success.
    let events = say(&mut tab, "nothing").await;
    assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
    assert!(server.talk.app().log().is_empty());

    // A state that was changed and not shown is not saved, and that is an error for the person and in the log.
    for words in ["forget to show", "change after show"] {
        let events = say(&mut tab, words).await;
        assert_eq!(
            run_error(&events).as_deref(),
            Some("STATE_NOT_SHOWN"),
            "{words}"
        );
        assert_eq!(server.talk.app().codes(), ["STATE_NOT_SHOWN"], "{words}");
        assert_eq!(server.state("ann", "shopping").await, kept, "{words}");
    }

    // An error of the agent: the run ends with it, the log has the words, the page has none of them.
    let events = say(&mut tab, "fail").await;
    assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
    assert!(!format!("{events:?}").contains("the model is down"));
    let log = server.talk.app().log();
    assert_eq!(log.len(), 1);
    assert!(
        log[0].starts_with("REPLY_FAILED in the thread shopping.")
            && log[0].ends_with("the model is down"),
        "{log:?}"
    );

    // What the agent refuses for a reason of its own, in a run that ends in order.
    let events = say(&mut tab, "full").await;
    assert_eq!(
        (refused(&events), kinds(&events).last().unwrap().as_str()),
        (vec!["LIST_FULL".to_owned()], "RUN_FINISHED")
    );
    // The thread is whole after all of it.
    say(&mut tab, "Eggs").await;
    assert_eq!(rows(&tab), ["Milk", "Eggs"]);
    assert!(server.talk.app().log().is_empty());
}

#[tokio::test]
async fn a_state_or_a_surface_that_is_too_large_is_refused_and_the_thread_goes_on() {
    let server = shop();
    let mut tab = server.tab("ann", "shopping").await;
    say(&mut tab, "Milk").await;
    let kept = json!({ "items": ["Milk"] });
    for (words, ends) in [
        ("huge", "RUN_ERROR"),
        ("bulky", "RUN_ERROR"),
        ("wide", "RUN_ERROR"),
        ("huge, quietly", "RUN_FINISHED"),
    ] {
        let events = say(&mut tab, words).await;
        assert_eq!(kinds(&events).last().unwrap(), ends, "{words}");
        // The person is told, whichever way the agent took.
        let told = run_error(&events).into_iter().chain(refused(&events));
        assert_eq!(told.collect::<Vec<_>>(), ["TOO_LARGE"], "{words}");
        // Nothing of it was sent or saved, and the log heard of it once.
        assert!(
            !kinds(&events)
                .iter()
                .any(|kind| kind.starts_with("STATE") || kind.starts_with("ACTIVITY")),
            "{words}"
        );
        assert_eq!(server.state("ann", "shopping").await, kept, "{words}");
        assert_eq!(server.talk.app().codes(), ["TOO_LARGE"], "{words}");
    }
    // The thread is not dead: the next request works, the page loads, and the document shows the list.
    add(&mut tab, "Eggs").await;
    assert_eq!(rows(&tab), ["Milk", "Eggs"]);
    assert!(server.document("ann", "shopping").await.contains("Eggs"));
    let mut loaded = server.tab("ann", "shopping").await;
    loaded.reload().await.unwrap();
    paint(&mut loaded).await;
    assert_eq!(rows(&loaded), ["Milk", "Eggs"]);
    assert!(server.talk.app().log().is_empty());
}

#[tokio::test]
async fn a_press_that_the_server_does_not_offer_is_seen_told_and_logged_and_what_was_typed_stays() {
    let store = Arc::new(MemoryThreadStore::new());
    let server = Server::start(Shop::default(), Arc::clone(&store) as Arc<dyn ThreadStore>);
    let mut tab = server.tab("ann", "shopping").await;
    say(&mut tab, "Eggs").await;
    // A release takes the button away from what the thread offers, and the page is still open: the thread's own
    // record of its surfaces is gone, as after a store that kept the state and lost the rest.
    let id = ThreadId::of(&visitor("ann"), "shopping");
    let mut thread = server.stored("ann", "shopping").await.unwrap();
    thread.keep("forma.a2ui", Value::Null);
    let revision = store
        .load("ann", id.as_str())
        .await
        .unwrap()
        .unwrap()
        .revision;
    store
        .save("ann", id.as_str(), Some(revision), &thread)
        .await
        .unwrap();
    tab.write("orders", "/draft", "Milk");
    let events = tab.run(tab.pressing("orders", "add")).await.unwrap();
    // The agent sees it, and does nothing of it.
    let seen = server
        .talk
        .app()
        .seen
        .lock()
        .unwrap()
        .last()
        .cloned()
        .unwrap();
    assert!(
        seen.contains("pressed None refused Some(\"ACTION_NOT_ISSUED\")"),
        "{seen}"
    );
    assert_eq!(
        server.state("ann", "shopping").await,
        json!({ "items": ["Eggs"] })
    );
    // The person is told, the log has it once, and the page has the screen as it is. This thread does not know the
    // surface of the page, so it takes none of its data: the page enters the word again, which its own test holds.
    assert_eq!(refused(&events), ["PRESS_REFUSED"]);
    assert_eq!(server.talk.app().codes(), ["PRESS_REFUSED"]);
    assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
    assert_eq!(rows(&tab), ["Eggs"]);
    // The same press again is taken now.
    add(&mut tab, "Milk").await;
    assert_eq!(rows(&tab), ["Eggs", "Milk"]);
    assert_eq!(tab.surface("orders").data()["draft"], "");

    // A button that this thread's surface does not offer, as one of an older release. What stands in the field stays.
    tab.write("orders", "/draft", "Tea");
    let mut old = tab.pressing("orders", "add");
    old.forwarded_props = Some(json!({ "a2uiAction": { "userAction": {
        "name": "remove", "surfaceId": "orders", "sourceComponentId": "add", "timestamp": "2026-12-25T10:00:00Z", "context": {},
    } } }));
    let events = tab.run(old).await.unwrap();
    assert_eq!(refused(&events), ["PRESS_REFUSED"]);
    assert_eq!(server.talk.app().codes(), ["PRESS_REFUSED"]);
    assert_eq!(tab.surface("orders").data()["draft"], "Tea");
    assert_eq!(rows(&tab), ["Eggs", "Milk"]);
}

#[tokio::test]
async fn whatever_fails_when_a_page_is_loaded_is_said_in_the_log_and_the_page_asks_for_what_it_lacks(
) {
    const NO_SURFACE: &str = r#"<div data-forma-place="orders"><template data-forma-thread="#;
    const MORE: &str = " data-more></template>";
    let store = Arc::new(Faulty::default());
    let server = Server::start(Shop::default(), Arc::clone(&store) as Arc<dyn ThreadStore>);
    let lacks = |html: &str| html.contains(NO_SURFACE) && html.contains(MORE);
    let app = server.talk.app();

    // The store does not answer, or does not save what the surface offers.
    store.no_load.store(true, Ordering::Relaxed);
    assert!(lacks(&server.document("ann", "shopping").await));
    assert_eq!(app.codes(), ["STORE_FAILED"]);
    store.no_load.store(false, Ordering::Relaxed);
    store.no_save.store(true, Ordering::Relaxed);
    assert!(lacks(&server.document("ann", "shopping").await));
    let log = app.log();
    assert!(
        log.len() == 1 && log[0].starts_with("STORE_FAILED") && log[0].contains("the disk is full"),
        "{log:?}"
    );
    store.no_save.store(false, Ordering::Relaxed);
    assert!(!lacks(&server.document("ann", "shopping").await));
    assert!(app.log().is_empty());
    // A thread that is there, and the store does not take what its surface offers.
    server.talk.open(&visitor("ann"), "named").await;
    store.no_save.store(true, Ordering::Relaxed);
    assert!(lacks(&server.document("ann", "named").await));
    assert_eq!(app.codes(), ["STORE_FAILED"]);
    store.no_save.store(false, Ordering::Relaxed);

    // The screen cannot be made.
    app.no_screen.store(true, Ordering::Relaxed);
    assert!(lacks(&server.document("ann", "shopping").await));
    let log = app.log();
    assert!(
        log.len() == 1
            && log[0].starts_with("SCREEN_FAILED")
            && log[0].ends_with("the database is down"),
        "{log:?}"
    );
    // The page asks for it, and is told that it did not come. The log has that too.
    let mut tab = server.tab("ann", "shopping").await;
    let events = paint(&mut tab).await;
    assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
    assert_eq!(app.codes(), ["REPLY_FAILED"]);
    app.no_screen.store(false, Ordering::Relaxed);

    // A state of another release. It is not an empty list, and nothing is saved over it.
    let later = json!({ "lists": [{ "name": "Party" }] });
    let thread: Thread = serde_json::from_value(json!({ "state": later })).unwrap();
    let id = ThreadId::of(&visitor("ann"), "later");
    store.save("ann", id.as_str(), None, &thread).await.unwrap();
    assert!(lacks(&server.document("ann", "later").await));
    assert_eq!(app.codes(), ["STATE_UNREADABLE"]);
    let mut tab = server.tab("ann", "later").await;
    let refused = tab.run(tab.saying("Milk")).await.unwrap_err();
    assert_eq!(
        (refused.status, refused.code.as_str()),
        (500, "STATE_UNREADABLE")
    );
    assert_eq!(app.codes(), ["STATE_UNREADABLE"]);
    assert_eq!(server.state("ann", "later").await, later);

    // A list that is larger than a document holds: the thread has it from before the cap, or from another route.
    let large: Vec<String> = (0..9)
        .map(|n| format!("{n}{}", "z".repeat(60_000)))
        .collect();
    let thread: Thread = serde_json::from_value(json!({ "state": { "items": large } })).unwrap();
    let id = ThreadId::of(&visitor("ann"), "large");
    store.save("ann", id.as_str(), None, &thread).await.unwrap();
    let html = server.document("ann", "large").await;
    assert!(lacks(&html) && !html.contains("zzzz"), "{}", html.len());
    let log = app.log();
    assert!(log.len() == 1 && log[0].starts_with("NOT_DRAWN"), "{log:?}");
}

#[tokio::test]
async fn a_place_that_the_page_does_not_have_stops_the_server_before_it_listens() {
    let store = || Arc::new(MemoryThreadStore::new()) as Arc<dyn ThreadStore>;
    let wrong = Server::start_at(Shop::default(), store(), &["order"]).err();
    let Some(StartError::Page(error)) = wrong else {
        panic!(
            "a place that the markup does not have was let through: {:?}",
            wrong.map(|error| error.to_string())
        );
    };
    let says = error.to_string();
    assert!(
        says.contains("RENDER-106") && says.contains("\"order\""),
        "{says}"
    );
    assert!(matches!(
        Server::start_at(Shop::default(), store(), &["orders", "side"]).err(),
        Some(StartError::Page(_))
    ));
    assert!(matches!(
        Server::start_at(Shop::default(), store(), &[]).err(),
        Some(StartError::NoPlace)
    ));
    assert!(Server::start_at(Shop::default(), store(), &["orders"]).is_ok());
}

#[tokio::test]
async fn a_screen_that_waits_does_not_hold_up_another_page_and_a_drawing_runs_beside_the_requests()
{
    let server = Arc::new(shop());
    let mut tab = server.tab("ann", "shopping").await;
    for n in 0..40 {
        say(&mut tab, &format!("item {n}")).await;
    }
    server.talk.app().slow_screen.store(true, Ordering::Relaxed);
    // Twelve pages at once, each with a screen that waits 200 ms: they wait together and not in a row.
    let started = std::time::Instant::now();
    let loads = (0..12).map(|_| {
        let server = Arc::clone(&server);
        tokio::spawn(async move { server.document("ann", "shopping").await })
    });
    for load in loads.collect::<Vec<_>>() {
        assert!(load.await.unwrap().contains("item 39"));
    }
    let took = started.elapsed();
    assert!(took < Duration::from_millis(1_500), "{took:?}");
    assert!(server.talk.app().log().is_empty());
}

/// Notes of a team, which are in a table of the application's and in no thread.
#[derive(Default)]
struct Notes {
    table: Mutex<Vec<String>>,
    log: Mutex<Vec<String>>,
}

impl Conversation for Notes {
    type Owner = Visitor;
    type State = ();

    async fn screen(
        &self,
        _: &Visitor,
        (): &(),
        entered: &Entered,
        catalogs: &[Arc<Catalog>],
    ) -> Result<Screen, Failed> {
        let notes = self.table.lock().unwrap().clone();
        Ok(list_surface(&notes, entered.text("orders", "draft"), catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if let Some(add) = turn.pressed("add") {
            let note = add.context["name"].as_str().unwrap_or_default();
            self.table
                .lock()
                .unwrap()
                .push(format!("{}: {note}", turn.owner.0));
            turn.entered.set("orders", "draft", json!(""));
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

#[tokio::test]
async fn an_application_whose_data_is_elsewhere_has_no_state_and_each_page_is_brought_to_the_data_as_it_is(
) {
    let server = Server::start(Notes::default(), Arc::new(MemoryThreadStore::new()));
    let (mut ann, mut bob, mut cho) = (
        server.tab("ann", "notes").await,
        server.tab("bob", "notes").await,
        server.tab("cho", "notes").await,
    );
    for page in [&mut ann, &mut bob, &mut cho] {
        paint(page).await;
    }
    add(&mut ann, "Order tea").await;
    add(&mut bob, "Call the plumber").await;
    // Ann's page has her last run, so it gets changes: from what it shows to the table as it is, with bob's note.
    let events = add(&mut ann, "Water the plants").await;
    let all = [
        "ann: Order tea",
        "bob: Call the plumber",
        "ann: Water the plants",
    ];
    assert_eq!(rows(&ann), all);
    assert!(
        !kinds(&events).iter().any(|kind| kind.starts_with("STATE")),
        "{:?}",
        kinds(&events)
    );
    assert!(
        kinds(&events).contains(&"ACTIVITY_DELTA".to_owned()),
        "{:?}",
        kinds(&events)
    );
    // Cho has pressed nothing since the page came, and asks for the screen.
    paint(&mut cho).await;
    assert_eq!(rows(&cho), all);
    // Ann's second page, which no run of hers has reached.
    let mut second = server.tab("ann", "notes").await;
    second.reload().await.unwrap();
    add(&mut second, "Lock up").await;
    assert_eq!(rows(&second).len(), 4);
    add(&mut ann, "Sleep").await;
    assert_eq!(rows(&ann).last().unwrap(), "ann: Sleep");
    assert_eq!(rows(&ann).len(), 5);
    // Each person has a thread of their own, and none of them holds the notes.
    for who in ["ann", "bob", "cho"] {
        let state = server.state(who, "notes").await;
        assert!(state.is_null() || state == json!({}), "{who}: {state}");
    }
    assert!(server.document("bob", "notes").await.contains("ann: Sleep"));
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

#[derive(Clone)]
struct App {
    talk: Conversations<Shop>,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.talk.endpoint().clone()
    }
}

/// A handler of the application's own, which refuses a visitor before any run and leaves the rest to the conversation.
async fn own_agent(
    State(app): State<App>,
    request: RunRequest<Visitor>,
) -> Result<RunStream, Rejection> {
    const CLOSED: Rejection = Rejection::ByApplication {
        status: 403,
        code: "SHOP_CLOSED",
        message: "The shop is closed for you.",
    };
    if request.owner.0 == "mallory" {
        return Err(CLOSED);
    }
    app.talk.run(request).await
}

#[tokio::test]
async fn an_application_that_has_outgrown_the_route_writes_its_own_handler_and_keeps_the_conversation(
) {
    let server = shop();
    let router = Router::new()
        .route("/agent", post(own_agent))
        .with_state(App {
            talk: server.talk.clone(),
        });
    let tab = |who: &str| {
        let id = ThreadId::of(&visitor(who), "shopping");
        let page = TestPage::new(router.clone(), "/agent").header("x-visitor", who);
        SurfacePage::new(
            page.on_thread(id.as_str()).naming_runs(),
            vec![Arc::clone(&server.catalog)],
        )
    };
    server.talk.open(&visitor("ann"), "shopping").await;
    let mut ann = tab("ann");
    say(&mut ann, "Milk").await;
    assert_eq!(rows(&ann), ["Milk"]);
    let mut mallory = tab("mallory");
    let refused = mallory.run(mallory.saying("Milk")).await.unwrap_err();
    assert_eq!(
        (refused.status, refused.code.as_str()),
        (403, "SHOP_CLOSED")
    );
    // The store is the endpoint's: a route that deletes a conversation needs nothing else.
    let id = ThreadId::of(&visitor("ann"), "shopping");
    server
        .talk
        .endpoint()
        .store()
        .delete("ann", id.as_str())
        .await
        .unwrap();
    assert!(server.stored("ann", "shopping").await.is_none());
}

/// The lines of the README are from the example, which `e2e/agent-ui/served.test.mjs` runs in a browser.
#[test]
fn the_readme_shows_the_application_of_the_example() {
    let read = |name: &str| {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
        std::fs::read_to_string(path).expect("the file is there")
    };
    let words = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
    let example = "../../e2e/agent-ui/served-page/server/src";
    let example = [
        read(&format!("{example}/main.rs")),
        read(&format!("{example}/agent.rs")),
    ];
    let example = words(&example.join("\n"));
    let readme = read("README.md");
    let section = readme.split("## A conversation, in one trait").nth(1);
    let section = section
        .and_then(|it| it.split("\n## ").next())
        .expect("a section");
    let blocks: Vec<&str> = section
        .split("```rust\n")
        .skip(1)
        .filter_map(|part| part.split("```").next())
        .collect();
    assert_eq!(blocks.len(), 5);
    for block in blocks {
        assert!(
            example.contains(&words(block)),
            "not in the example:\n{block}"
        );
    }
    // The first screen of the README has the names that a reader needs to write both halves.
    let first = readme
        .split("## Build a surface")
        .next()
        .expect("the beginning");
    for name in [
        "type Owner",
        "type State",
        "screen",
        "reply",
        "failed",
        "turn.show()",
        "turn.said()",
        "turn.pressed(",
        "turn.refused()",
        "turn.ask(",
        "serve(&visitor",
        "Setup {",
        "talk.agent()",
        "THREAD_NOT_YOURS",
        "`()`",
    ] {
        assert!(first.contains(name), "{name}");
    }
}

#[tokio::test]
async fn a_drawing_for_a_document_does_not_hold_up_what_else_the_server_does() {
    // One thread runs everything here, as on the smallest server. A list that takes long to write as HTML.
    let store = Arc::new(MemoryThreadStore::new());
    let rows: Vec<String> = (0..3_000).map(|n| format!("row {n}")).collect();
    let thread: Thread = serde_json::from_value(json!({ "state": { "items": rows } })).unwrap();
    let id = ThreadId::of(&visitor("ann"), "long");
    store.save("ann", id.as_str(), None, &thread).await.unwrap();
    let server = Arc::new(Server::start(
        Shop::default(),
        store as Arc<dyn ThreadStore>,
    ));
    // How long one drawing takes, with nothing beside it.
    let started = std::time::Instant::now();
    assert!(server.document("ann", "long").await.contains("row 2999"));
    let one = started.elapsed();

    // Something else that the server does meanwhile: it is given a turn every few milliseconds, and notes the
    // longest time that it was kept waiting.
    let done = Arc::new(AtomicBool::new(false));
    let is_done = Arc::clone(&done);
    let beside = tokio::spawn(async move {
        let mut longest = Duration::ZERO;
        while !is_done.load(Ordering::Relaxed) {
            let before = std::time::Instant::now();
            tokio::time::sleep(Duration::from_millis(2)).await;
            longest = longest.max(before.elapsed());
        }
        longest
    });
    for _ in 0..4 {
        assert!(server.document("ann", "long").await.contains("row 2999"));
    }
    done.store(true, Ordering::Relaxed);
    let longest = beside.await.unwrap();
    assert!(
        one > Duration::from_millis(20),
        "the drawing is too short to tell: {one:?}"
    );
    assert!(
        longest < one / 2,
        "something waited {longest:?} for a drawing of {one:?}"
    );
    assert!(server.talk.app().log().is_empty());
}

#[tokio::test]
async fn two_tabs_that_press_at_the_same_moment_lose_nothing_and_do_nothing_twice() {
    let server = shop();
    let (mut first, mut second) = (
        server.tab("ann", "shopping").await,
        server.tab("ann", "shopping").await,
    );
    paint(&mut first).await;
    second.reload().await.unwrap();
    paint(&mut second).await;
    let mut expected = Vec::new();
    for round in 0..20 {
        first.write("orders", "/draft", format!("{round}-a"));
        second.write("orders", "/draft", format!("{round}-b"));
        let (a, b) = (
            first.pressing("orders", "add"),
            second.pressing("orders", "add"),
        );
        let (a, b) = tokio::join!(first.run(a), second.run(b));
        // One thread has one run at a time. The other press is refused before anything of it is kept, and the page
        // that made it still has the word: the person presses again.
        for (tab, (page, result)) in [(&mut first, a), (&mut second, b)].into_iter().enumerate() {
            let word = format!("{round}-{}", ["a", "b"][tab]);
            match result {
                Ok(_) => expected.push(word),
                Err(refused) => {
                    assert_eq!(refused.code, "THREAD_BUSY");
                    assert_eq!(page.surface("orders").data()["draft"], word.as_str());
                    add(page, &word).await;
                    expected.push(word);
                }
            }
        }
        assert_eq!(
            server.state("ann", "shopping").await,
            json!({ "items": expected }),
            "{round}"
        );
    }
    assert_eq!(expected.len(), 40);
    assert!(server.talk.app().log().is_empty());
}

/// A screen of two surfaces, the second in a place of its own, and for a while a third.
#[derive(Default)]
struct Two {
    with_note: AtomicBool,
    log: Mutex<Vec<String>>,
}

impl Conversation for Two {
    type Owner = Visitor;
    type State = ();

    async fn screen(
        &self,
        _: &Visitor,
        (): &(),
        _: &Entered,
        catalogs: &[Arc<Catalog>],
    ) -> Result<Screen, Failed> {
        let label = |id: &str, text: &str| -> Result<Surface, Failed> {
            let mut surface = Surface::new(id, catalogs)?;
            surface.component("root", "Text", json!({ "text": text }))?;
            Ok(surface)
        };
        let screen =
            Screen::from(label("orders", "Three orders")?).at("side", label("total", "42 in all")?);
        if self.with_note.load(Ordering::Relaxed) {
            return Ok(screen.and(label("note", "Closed on Monday")?));
        }
        Ok(screen)
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

#[tokio::test]
async fn a_screen_puts_each_surface_into_its_place_and_one_that_leaves_the_screen_leaves_the_page()
{
    // The page of the fixture has one place. So the page is not asked whether it has the second one, and says
    // which place a surface was put into that it lacks: the second surface, and not the first.
    let page = orders();
    let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
    let render = |_: &RenderCtx| page.render(&Orders {}, &RenderCtx::new());
    let read: &dyn Fn(&str) -> Option<Vec<u8>> = &file;
    let setup = |places: &'static [&'static str]| Setup {
        catalogs: &[CATALOG],
        manifest: &manifest,
        file: read,
        page: &render,
        places,
        origin: ORIGIN,
        path: "/orders",
        label: "Assistant",
        locale: "en",
        endpoint: RunEndpoint::new(MemoryThreadStore::new()),
        policy: DefaultTrustPolicy::new(),
    };
    let talk = Conversations::new(Two::default(), setup(&["orders", "side"])).expect("it starts");
    let ctx = talk
        .serve(&visitor("ann"), "orders", RenderCtx::new())
        .await;
    let lacks = page
        .render(&Orders {}, &ctx)
        .expect_err("the page has no second place")
        .to_string();
    assert!(
        lacks.contains("RENDER-106") && lacks.contains("\"side\"") && !lacks.contains("\"orders\""),
        "{lacks}"
    );
    assert!(talk.app().log.lock().unwrap().is_empty());
    // A place that the conversation was not set up with: the page leaves without its surfaces, and the log says why.
    let talk = Conversations::new(Two::default(), setup(&["orders"])).expect("it starts");
    let ctx = talk
        .serve(&visitor("ann"), "orders", RenderCtx::new())
        .await;
    let html = page
        .render(&Orders {}, &ctx)
        .expect("a page")
        .into_parts_unchecked()
        .html;
    assert!(
        html.contains(r#"<div data-forma-place="orders"><template data-forma-thread="#)
            && html.contains(" data-more>"),
        "{html}"
    );
    let log = std::mem::take(&mut *talk.app().log.lock().unwrap());
    assert!(
        log.len() == 1 && log[0].starts_with("SCREEN_FAILED") && log[0].contains("\"side\""),
        "{log:?}"
    );

    // On the page: both surfaces, and a third one for as long as the screen makes it.
    let talk = Conversations::new(Two::default(), setup(&["orders", "side"])).expect("it starts");
    let router = Router::new().route("/agent", talk.agent());
    let id = talk.open(&visitor("ann"), "orders").await;
    let tab = TestPage::new(router, "/agent").header("x-visitor", "ann");
    let mut tab = SurfacePage::new(
        tab.on_thread(id.as_str()).naming_runs(),
        vec![Arc::clone(&talk.catalogs()[0])],
    );
    paint(&mut tab).await;
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["orders", "total"]);
    talk.app().with_note.store(true, Ordering::Relaxed);
    paint(&mut tab).await;
    assert_eq!(
        tab.surface_ids().collect::<Vec<_>>(),
        ["note", "orders", "total"]
    );
    talk.app().with_note.store(false, Ordering::Relaxed);
    paint(&mut tab).await;
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["orders", "total"]);
    // And on a page that is loaded now: the thread has no surface that the screen does not make.
    tab.reload().await.unwrap();
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["orders", "total"]);
    assert!(talk.app().log.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_tool_that_the_page_runs_is_called_by_the_agent_and_its_result_comes_with_the_next_request(
) {
    let server = shop();
    let router = Router::new().route("/agent", server.talk.agent());
    let id = server.talk.open(&visitor("ann"), "trip").await;
    let page = TestPage::new(router, "/agent").header("x-visitor", "ann");
    let mut page = page.on_thread(id.as_str()).naming_runs().tool("book");
    // The first run of a thread, and its agent shows nothing: that is no state that was changed and not shown.
    let events = page.run(page.saying("a seat")).await.unwrap();
    assert!(
        matches!(events.last(), Some(Event::RunFinished(_))),
        "{events:?}"
    );
    assert_eq!(page.calls().len(), 1, "the call waits for the page");
    page.run(page.returning(|_| Ok(json!("12A"))))
        .await
        .unwrap();
    assert_eq!(page.last_words(), "Your seat is 12A.");
    assert_eq!(server.talk.app().log(), Vec::<String>::new());
}
