//! A conversation that the server holds: one trait, one call for the page's handler, and the route of the agent
//! (FORMA-600). The pages here are those of the testing kit, which say what `conversation` of
//! `@getforma/a2ui/conversation` says: no state, and the last run that they have.
//!
//! `fixtures/served-page` is what `@getforma/build` writes for an application whose page has the place `orders`.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::{to_bytes, Body};
use axum::extract::{FromRef, FromRequestParts, Request, State};
use axum::http::{request::Parts, StatusCode};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::Response;
use axum::routing::post;
use axum::Router;
use forma_a2ui::agent::{Drawing, Message, ModelKit, Recorded, Reply, ToolCall, Usage};
use forma_a2ui::conversation::{
    Conversation, Conversations, Failed, Failure, Options, Screen, Setup, Showing, StartError,
    ThreadId, Turn, NOT_FINISHED, REFUSED,
};
use forma_a2ui::testing::SurfacePage;
use forma_a2ui::{Catalog, Surface, Validator};
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::{Event, Interrupt, ResumeEntryStatus, RunAgentInput, Tool};
use forma_ag_ui::{
    BoxFuture, DefaultTrustPolicy, Limits, MemoryThreadStore, Owner, Rejection, RunBudget,
    RunEndpoint, RunError, RunRequest, RunStream, SequenceError, StoreError, Stored, Thread,
    ThreadStore,
};
use forma_ir::PageProps;
use forma_server::{assets, load_ir_modules, PageHandle, RenderCtx};
use rust_embed::Embed;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Semaphore;

#[derive(Embed)]
#[folder = "tests/fixtures/served-page/"]
struct Built;

const CATALOG: &str =
    include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
const INSTRUCTIONS: &str =
    include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
const ORIGIN: &str = "https://app.example";
/// What a model answers when it is asked for a plan.
const PLANNED: &str = r#"{"components":[{"id":"root","component":"Column","children":["title","done"]},{"id":"title","component":"Text","text":"Monday: soup"},{"id":"done","component":"Button","child":"done_label","action":{"event":{"name":"plan_done"}}},{"id":"done_label","component":"Text","text":"Done"}]}"#;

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
    /// For `show and wait`: the agent says that it has shown the list, and waits for the test.
    shown: Gate,
    go_on: Gate,
    /// What the model answers in place of `PLANNED`, one for each time that it is asked.
    answers: Mutex<Vec<String>>,
    /// The plan is never written to its end, or its run waits for the test before it ends.
    leaves_a_half: AtomicBool,
    no_end: AtomicBool,
    /// The plan returns what a person types into it.
    plan_returns: AtomicBool,
}

/// Shut until somebody opens it, once for each time.
struct Gate(Semaphore);

impl Default for Gate {
    fn default() -> Self {
        Self(Semaphore::new(0))
    }
}

impl Gate {
    fn open(&self) {
        self.0.add_permits(1);
    }
    async fn pass(&self) {
        self.0.acquire().await.unwrap().forget();
    }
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

/// A question that asks for more than a yes, and the answer to it in the next run, as an application writes both.
mod more_than_a_yes {
    use super::{json, Shop, Turn};

    use std::collections::BTreeMap;

    use forma_ag_ui::types::{Interrupt, ResumeEntryStatus};

    pub(crate) fn ask(turn: &mut Turn<'_, Shop>) {
        let schema = json!({
            "type": "object",
            "properties": { "note": { "type": "string", "title": "Note" }, "keep": { "type": "integer", "title": "Things to keep" } },
            "required": ["keep"],
        });
        turn.ask([Interrupt {
            id: format!("{}/tidy", turn.input.run_id()),
            reason: "input".to_owned(),
            message: Some("How much of the list stays?".to_owned()),
            response_schema: schema.as_object().cloned().map(BTreeMap::from_iter),
            ..Interrupt::default()
        }]);
    }

    pub(crate) fn answered(turn: &mut Turn<'_, Shop>) {
        let answer = turn.input.answers().first().map(|answer| &answer.entry);
        let answer = answer.filter(|entry| entry.status == ResumeEntryStatus::Resolved);
        if let Some(entered) = answer.and_then(|entry| entry.payload.as_ref()) {
            // What a page sent, and held to no schema here: read it as anything else that a page sends.
            let keep = entered["keep"].as_u64().unwrap_or(u64::MAX);
            turn.state
                .items
                .truncate(usize::try_from(keep).unwrap_or(usize::MAX));
        }
    }
}

impl Conversation for Shop {
    type Owner = Visitor;
    type State = List;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        if self.slow_screen.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        if self.no_screen.load(Ordering::Relaxed) {
            return Err(Failed::other("the database is down"));
        }
        let draft = showing.entered.text("orders", "draft");
        let list = Screen::from(list_surface(&showing.state.items, draft, showing.catalogs)?);
        if showing.state.notes != "a plan by hand" {
            return Ok(list);
        }
        let mut plan = Surface::new("plan", showing.catalogs)?;
        plan.component("root", "Text", json!({ "text": "Written by hand" }))?;
        Ok(list.and(plan))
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
        if turn.input.answers().iter().any(|answer| {
            answer.entry.status == ResumeEntryStatus::Resolved && answer.entry.payload.is_none()
        }) {
            turn.state.items.clear();
        }
        more_than_a_yes::answered(turn);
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
            Some("clear the list") if turn.input.answers().is_empty() => turn.ask([Interrupt {
                id: format!("{}/clear", turn.input.run_id()),
                reason: "approval".to_owned(),
                message: Some("Clear the list?".to_owned()),
                ..Interrupt::default()
            }]),
            Some("clear the list") => {}
            Some("tidy the list") => more_than_a_yes::ask(turn),
            Some("hello") => return turn.say("Hello.").await,
            // The page goes in the middle of a sentence, and with it the run.
            Some("a long story") => {
                let id = format!("{}/story", turn.input.run_id());
                turn.run.text_start(id.clone()).await?;
                turn.run.text_content(id, "Once upon a ti").await?;
                self.shown.open();
                std::future::pending::<()>().await;
            }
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
            Some("a chart") => {
                let mut chart = Surface::new("chart", &turn.page.catalogs)?;
                let of = "https://example.com/catalogs/charts/v1/catalog.json";
                chart.component("root", "Chart", json!({ "@catalogId": of }))?;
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
            Some("show and wait") => {
                turn.state.items.push("Shown".to_owned());
                let shown = turn.show().await;
                self.shown.open();
                self.go_on.pass().await;
                return shown;
            }
            // The mistake of an agent that shows nothing and does not look at what `show` said.
            Some("go on anyway") => {
                turn.state.items.push("Lost".to_owned());
                self.go_on.pass().await;
                let _ = turn.show().await;
                let _ = turn.say("It is on the list.").await;
                return Ok(());
            }
            Some("remember") => {
                turn.state.items.push("Tea".to_owned());
                turn.state.notes = "hazelnut".to_owned();
            }
            Some("the wrong name") => turn.entered.set("shopping", "draft", json!("")),
            Some("one id") => return Ok(turn.run.text("always-the-same", "Hello.").await?),
            Some("a plan by hand") => {
                turn.show().await?;
                turn.state.notes = "a plan by hand".to_owned();
            }
            Some("plan" | "plan, if you can") => {
                turn.show().await?;
                let document = serde_json::from_str(CATALOG).unwrap();
                let kit = ModelKit::new(&document, INSTRUCTIONS).unwrap().streaming();
                let answers = std::mem::take(&mut *self.answers.lock().unwrap());
                let answers = if answers.is_empty() {
                    vec![PLANNED.to_owned()]
                } else {
                    answers
                };
                let replies = answers.into_iter().map(|arguments| Reply {
                    calls: vec![ToolCall {
                        name: "draw_surface".to_owned(),
                        arguments,
                    }],
                    cut_off: false,
                    usage: Usage::new(Some(100), Some(10)),
                });
                let model = Recorded::new(replies).in_pieces_of(9);
                let mut shown = turn.shown();
                let asked = vec![Message::User("A plan for the week.".to_owned())];
                let (mut drawing, mut attempts) = (Drawing::new("plan", asked), Vec::new());
                if self.plan_returns.load(Ordering::Relaxed) {
                    drawing = drawing.with_send_data_model();
                }
                let mut parts = kit.stream(&model, &mut shown, &drawing, &mut attempts);
                let drawn = loop {
                    match parts.next().await {
                        Ok(Some(messages)) => {
                            turn.write("plan", parts.page(), &messages).await?;
                            if self.leaves_a_half.load(Ordering::Relaxed) {
                                // The page goes, and with it the run.
                                self.shown.open();
                                std::future::pending::<()>().await;
                            }
                        }
                        Ok(None) => break Ok(()),
                        Err(error) => break Err(Failed::other(error)),
                    }
                };
                turn.written("plan", &shown).await?;
                if self.no_end.load(Ordering::Relaxed) {
                    self.shown.open();
                    self.go_on.pass().await;
                }
                // An agent for which the plan is only an addition goes on without it.
                return if said.as_deref() == Some("plan, if you can") {
                    Ok(())
                } else {
                    drawn
                };
            }
            // A plan that is never written to its end, because the run may send no more: of words, or of the plan.
            Some(
                what @ ("words without an end"
                | "words without an end, unheard"
                | "words without an end, renamed"
                | "words without an end, and a change"
                | "a plan without an end"),
            ) => {
                turn.show().await?;
                let mut page = turn.shown();
                if page.surface("plan").is_none() {
                    write_plan(turn, &mut page, "createSurface", &json!({})).await?;
                }
                let half = json!({ "components": [{ "id": "title", "component": "Text", "text": "Half a plan" }] });
                write_plan(turn, &mut page, "updateComponents", &half).await?;
                let long = "z".repeat(500_000);
                for _ in 0..40 {
                    match what {
                        "words without an end" => turn.say(long.clone()).await?,
                        "words without an end, renamed" => {
                            let said = turn.say(long.clone()).await;
                            said.map_err(Failed::other)?;
                        }
                        "a plan without an end" => {
                            let data = json!({ "path": "/long", "value": long });
                            write_plan(turn, &mut page, "updateDataModel", &data).await?;
                        }
                        // The mistake of an agent that does not look at what `say` said.
                        _ => drop(turn.say(long.clone()).await),
                    }
                }
                match what {
                    "words without an end, unheard" => {}
                    "words without an end, and a change" => {
                        turn.state.items.push("Lost".to_owned());
                    }
                    _ => unreachable!("20 MB went out"),
                }
                return Ok(());
            }
            Some("a plan with very much in it") => {
                turn.show().await?;
                let mut page = turn.shown();
                let much = json!({ "dataModel": { "much": vec![1; 110_000] } });
                write_plan(turn, &mut page, "createSurface", &much).await?;
                return turn.written("plan", &page).await;
            }
            // The second change waits for the end, because the page has no room for changes. Then there is none for the end.
            Some("a plan whose end is too much") => {
                turn.show().await?;
                let mut page = turn.shown();
                for (title, action) in [("Tuesday", "plan_two"), ("Wednesday", "plan_three")] {
                    let next = json!({ "components": [
                        { "id": "title", "component": "Text", "text": title },
                        { "id": "done", "component": "Button", "child": "done_label", "action": { "event": { "name": action } } },
                    ] });
                    write_plan(turn, &mut page, "updateComponents", &next).await?;
                }
                for _ in 0..143 {
                    turn.say("z".repeat(100_000)).await?;
                }
                let ended = turn.written("plan", &page).await;
                assert!(is_run_too_large(&ended), "{ended:?}");
                return ended;
            }
            // The mistake of an agent that writes on when the run did not take a part of the plan.
            Some("a plan with a hole") => {
                turn.show().await?;
                let mut page = turn.shown();
                for _ in 0..143 {
                    turn.say("z".repeat(100_000)).await?;
                }
                for title in ["y".repeat(500_000), "Tuesday".to_owned()] {
                    let next = json!({ "components": [
                        { "id": "title", "component": "Text", "text": title },
                        { "id": "done", "component": "Button", "child": "done_label", "action": { "event": { "name": "plan_two" } } },
                    ] });
                    drop(write_plan(turn, &mut page, "updateComponents", &next).await);
                }
                drop(turn.written("plan", &page).await);
                return Ok(());
            }
            Some("a shorter plan") => {
                turn.show().await?;
                let mut page = turn.shown();
                let root = json!({ "id": "root", "component": "Column", "children": ["title"] });
                let less = json!({ "components": [root] });
                write_plan(turn, &mut page, "updateComponents", &less).await?;
                return turn.written("plan", &page).await;
            }
            // The application's own code changes a surface that a model wrote.
            Some("a number in the plan") => {
                let old = turn.surfaces.shown(&turn.page, "plan");
                let old = old.expect("the page has the plan");
                let mut new = old.clone();
                new.data("/number", json!(7))?;
                let update = turn.surfaces.show(Some(&old), &new)?;
                turn.surfaces.keep(&mut turn.run);
                return Ok(update.send(&mut turn.run).await?);
            }
            Some("a thing after very many words") => {
                for _ in 0..142 {
                    turn.say("z".repeat(100_000)).await?;
                }
                turn.state.items.push("y".repeat(300_000));
                let shown = turn.show().await;
                assert!(is_run_too_large(&shown), "{shown:?}");
                return shown;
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

/// Writes one message of the plan, as an agent does that has no kit.
async fn write_plan(
    turn: &mut Turn<'_, Shop>,
    page: &mut Validator,
    kind: &str,
    body: &Value,
) -> Result<(), Failed> {
    let mut body = body.clone();
    body["surfaceId"] = json!("plan");
    if kind == "createSurface" {
        body["catalogId"] = json!(turn.page.catalogs[0].id());
        body["components"] = serde_json::from_str::<Value>(PLANNED).unwrap()["components"].take();
    }
    let message = json!({ "version": "1.0", kind: body });
    page.check(&message)?;
    turn.write("plan", page, &[message]).await
}

fn is_run_too_large(result: &Result<(), Failed>) -> bool {
    let Err(Failed::Run(RunError::Sequence(why))) = result else {
        return false;
    };
    *why == SequenceError::RunTooLarge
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
        Self::start_on(app, store, places, ORIGIN)
    }

    /// The same, for an application that names this as its public origin.
    fn start_on(
        app: C,
        store: Arc<dyn ThreadStore>,
        places: &[&'static str],
        origin: &str,
    ) -> Result<Self, StartError> {
        Self::start_with(app, store, places, origin, &[CATALOG], None)
    }

    /// The same, for an application that draws with these catalogs, and with these words where it has its own.
    fn start_with(
        app: C,
        store: Arc<dyn ThreadStore>,
        places: &[&'static str],
        origin: &str,
        catalogs: &[&str],
        messages: Option<&str>,
    ) -> Result<Self, StartError> {
        // More requests in a minute than a person makes: a test makes them in a moment.
        let endpoint = RunEndpoint::new(store).limits(Limits {
            requests_per_minute: 10_000,
            ..Limits::default()
        });
        Self::start_behind(app, endpoint, places, origin, catalogs, messages)
    }

    /// The same, behind an endpoint of the test's own: one with a ledger, say.
    fn start_behind(
        app: C,
        endpoint: RunEndpoint,
        places: &[&'static str],
        origin: &str,
        catalogs: &[&str],
        messages: Option<&str>,
    ) -> Result<Self, StartError> {
        let options = Options {
            // What else a page may send: the result of the one tool that it runs.
            policy: DefaultTrustPolicy::new().allow_page_tool(book(), |_| true),
            messages,
            ..Options::default()
        };
        Self::start_as(app, endpoint, places, origin, catalogs, options)
    }

    /// The same, with these options.
    fn start_as(
        app: C,
        endpoint: RunEndpoint,
        places: &[&'static str],
        origin: &str,
        catalogs: &[&str],
        options: Options<'_>,
    ) -> Result<Self, StartError> {
        let page = orders();
        let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
        // A catalog beside the one of the fixture has no component here, and so no view: the build lists it with none.
        let mut listed: Value = serde_json::from_str(&manifest).expect("JSON");
        for document in catalogs.iter().skip(1) {
            let id = serde_json::from_str::<Value>(document).expect("JSON")["catalogId"].clone();
            listed["catalogs"][id.as_str().expect("an id")] = json!({ "views": {} });
        }
        let manifest = listed.to_string();
        let setup = Setup {
            catalogs,
            manifest: &manifest,
            file: &file,
            page: &|ctx| Ok(page.render(&Orders {}, ctx)?),
            places,
            origin,
            path: "/orders",
            label: "Assistant",
            locale: "en",
            endpoint,
            options,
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
        self.tab_of(who, name, vec![Arc::clone(&self.catalog)])
            .await
    }

    /// The same, of a page that was built with these catalogs.
    async fn tab_of(&self, who: &str, name: &str, catalogs: Vec<Arc<Catalog>>) -> SurfacePage {
        let router = Router::new().route("/agent", self.talk.agent());
        let id = self.talk.open(&visitor(who), name).await;
        let page = TestPage::new(router, "/agent").header("x-visitor", who);
        SurfacePage::new(page.on_thread(id.as_str()).naming_runs(), catalogs)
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

/// Whether a run told the person that an earlier one left a surface unfinished, which it took away.
fn told_not_finished(events: &[Event]) -> bool {
    let is_told = |event: &&Event| matches!(event, Event::Custom(it) if it.name == NOT_FINISHED && it.value == json!({ "version": 1, "surfaces": ["plan"] }));
    let times = events.iter().filter(is_told).count();
    assert!(times < 2, "it is told {times} times");
    times == 1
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

/// The same, on a page that may come before the server has seen that the page of an open run has gone.
async fn say_when_free(page: &mut SurfacePage, words: &str) -> Vec<Event> {
    for _ in 0..500 {
        match page.run(page.saying(words)).await {
            Ok(events) => return events,
            Err(busy) => assert_eq!(busy.code, "THREAD_BUSY"),
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("the run does not end");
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
async fn a_sentence_from_before_a_question_is_not_said_again_with_the_answer_and_a_new_one_is() {
    let server = shop();
    let mut page = server.tab("ann", "asks").await;
    say(&mut page, "clear the list").await;
    let mut yes = page.answering(&ResumeEntryStatus::Resolved, None);
    page.run(yes.clone()).await.unwrap();
    // The same answer again, as from a page that did not hear of its run.
    yes.run_id = "again".to_owned();
    page.run(yes).await.unwrap();
    // Words that waited behind the question come with its answer.
    say(&mut page, "clear the list").await;
    let mut both = page.saying("Milk");
    both.resume = page.answering(&ResumeEntryStatus::Cancelled, None).resume;
    page.run(both).await.unwrap();
    // Asked again with no answer in it, as after a run that failed: said again.
    let mut fail = page.saying("fail");
    page.run(fail.clone()).await.unwrap();
    fail.run_id = "once more".to_owned();
    page.run(fail).await.unwrap();
    let seen = server.talk.app().seen.lock().unwrap().clone();
    let said: Vec<&str> = seen
        .iter()
        .filter_map(|line| line.split_once("said ")?.1.split(" pressed").next())
        .collect();
    let (clear, fail) = (r#"Some("clear the list")"#, r#"Some("fail")"#);
    assert_eq!(
        said,
        [clear, "None", "None", clear, r#"Some("Milk")"#, fail, fail]
    );
}

#[tokio::test]
async fn a_request_without_words_says_nothing_again_and_gets_the_screen() {
    let server = shop();
    let mut page = server.tab("ann", "list").await;
    // The run failed, so the history ends with what she said.
    say(&mut page, "fail").await;
    let seen = || server.talk.app().seen.lock().unwrap().len();
    assert_eq!(seen(), 1);
    let mut none = page.saying("");
    none.messages.clear();
    let events = page.run(none).await.unwrap();
    assert_eq!(seen(), 1);
    assert!(run_error(&events).is_none() && page.surface_ids().any(|id| id == "orders"));
}

#[tokio::test]
async fn the_log_says_which_catalogs_both_sides_have_when_a_surface_names_another_one() {
    let server = shop();
    let mut page = server.tab("ann", "week").await;
    let events = say(&mut page, "a chart").await;
    assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
    let log = server.talk.app().log().join("\n");
    let both = format!(
        "The server and this page both name [{:?}]",
        server.catalog.id()
    );
    for words in ["charts/v1/catalog.json", &both, "the page's script"] {
        assert!(log.contains(words), "{words}: {log}");
    }
    say(&mut page, "fail").await;
    assert!(!server.talk.app().log().join("").contains("both name"));
}

/// A catalog of the application's own, in one version. It has no component: what is held is which pages a server takes.
fn club(version: &str) -> String {
    let id = format!("https://example.com/catalogs/club/{version}/catalog.json");
    json!({ "protocolVersion": "1.0", "catalogId": id, "components": {} }).to_string()
}

fn catalog(document: &str) -> Arc<Catalog> {
    Arc::new(Catalog::from_json(&serde_json::from_str(document).unwrap()).unwrap())
}

#[tokio::test]
async fn a_page_of_another_release_is_refused_before_the_agent_does_anything_by_each_way_that_a_page_asks(
) {
    let store = || Arc::new(MemoryThreadStore::new());
    let start = |catalogs: &[&str]| {
        Server::start_with(
            Shop::default(),
            store(),
            &["orders"],
            ORIGIN,
            catalogs,
            None,
        )
        .expect("it starts")
    };
    let (v1, v2) = (club("v1"), club("v2"));
    let server = start(&[CATALOG, &v2]);
    let standard = || Arc::clone(&server.catalog);
    // A page of this release, with a row on its list and a question of the agent that is open.
    let mut current = server
        .tab_of("ann", "week", vec![standard(), catalog(&v2)])
        .await;
    paint(&mut current).await;
    add(&mut current, "Milk").await;
    say(&mut current, "clear the list").await;
    assert_eq!(current.questions().len(), 1);
    let kept = json!(server.stored("ann", "week").await);
    let seen = server.talk.app().seen.lock().unwrap().len();
    server.talk.app().log();

    // A tab of the release before, on the same thread: it has the first version of the club's catalog.
    let mut old = server
        .tab_of("ann", "week", vec![standard(), catalog(&v1)])
        .await;
    let sentence = old.saying("hello");
    let press = current.pressing("orders", "add");
    let mut answer = old.request();
    answer.resume = current.answering(&ResumeEntryStatus::Resolved, None).resume;
    let mut replay = old.request();
    replay.forwarded_props = Some(json!({ "forma": { "replay": { "version": 1 } } }));
    let mut screen = old.request();
    screen.forwarded_props = Some(json!({ "forma": { "paint": { "version": 1 } } }));
    for (way, request) in [
        ("a sentence", sentence),
        ("a press", press),
        ("an answer", answer),
        ("a replay", replay),
        ("the screen", screen),
    ] {
        let refused = old.run(request).await.expect_err(way);
        assert_eq!(
            (refused.status, refused.code.as_str()),
            (422, "A2UI_CATALOG_MISMATCH"),
            "{way}"
        );
        // `reply` was not called, and the thread is what it was: its list, its question, its runs.
        assert_eq!(server.talk.app().seen.lock().unwrap().len(), seen, "{way}");
        assert_eq!(json!(server.stored("ann", "week").await), kept, "{way}");
        // The log says which catalog, which version the page has and which the server has.
        let log = server.talk.app().log();
        let [line] = &log[..] else {
            panic!("{way}: one line, and not {log:?}")
        };
        assert!(
            line.starts_with("A2UI_CATALOG_MISMATCH in the thread week."),
            "{line}"
        );
        for words in [
            "the version \"v1\"",
            "draws with \"https://example.com/catalogs/club/v2/catalog.json\"",
            "another release",
        ] {
            assert!(line.contains(words), "{way}: {words} in {line}");
        }
    }
    assert_eq!(old.surface_ids().count(), 0);
    // What a page of a test does when it opens is refused at its first request, which is the one for the thread.
    let refused = old.open().await.expect_err("a page that opens");
    assert_eq!(refused.code, "A2UI_CATALOG_MISMATCH");
    assert_eq!(server.talk.app().log().len(), 1);
    // Nothing of it was answered for the person: the page of this release still has the question, and its yes counts.
    let yes = current.answering(&ResumeEntryStatus::Resolved, None);
    current.run(yes).await.expect("the answer");
    assert_eq!(rows(&current), Vec::<String>::new());

    // A page that does not name the club's catalog at all goes on as before: it may have been built without it.
    let mut without = server.tab("ann", "week").await;
    assert_eq!(
        kinds(&say(&mut without, "hello").await)
            .last()
            .map(String::as_str),
        Some("RUN_FINISHED")
    );
    // So does one that names a catalog which this server has in no version, beside one that both have.
    let other = catalog(&club("v1").replace("/club/", "/choir/"));
    let mut stranger = server.tab_of("ann", "week", vec![standard(), other]).await;
    assert_eq!(
        kinds(&say(&mut stranger, "hello").await)
            .last()
            .map(String::as_str),
        Some("RUN_FINISHED")
    );
    // And a page that has both versions is of this release.
    let mut both = server
        .tab_of("ann", "week", vec![standard(), catalog(&v1), catalog(&v2)])
        .await;
    assert_eq!(
        kinds(&say(&mut both, "hello").await)
            .last()
            .map(String::as_str),
        Some("RUN_FINISHED")
    );
    assert_eq!(server.talk.app().log(), Vec::<String>::new());

    // A server that has both versions serves the older page with its own.
    let patient = start(&[CATALOG, &v2, &v1]);
    let mut old = patient
        .tab_of(
            "ann",
            "week",
            vec![Arc::clone(&patient.catalog), catalog(&v1)],
        )
        .await;
    assert_eq!(
        kinds(&say(&mut old, "hello").await)
            .last()
            .map(String::as_str),
        Some("RUN_FINISHED")
    );
    assert_eq!(patient.talk.app().seen.lock().unwrap().len(), 1);
    // With no catalog in common a page is refused as before, and nothing more is in the log.
    let mut alone = server.tab_of("ann", "week", vec![catalog(&v1)]).await;
    let refused = alone
        .run(alone.saying("hello"))
        .await
        .expect_err("nothing in common");
    assert_eq!(
        (refused.status, refused.code.as_str()),
        (422, "A2UI_CATALOG_MISMATCH")
    );
    assert_eq!(server.talk.app().log(), Vec::<String>::new());
}

/// A ledger that says yes, and counts how often it was asked.
#[derive(Clone, Default)]
struct Counted(Arc<AtomicUsize>);

impl RunBudget for Counted {
    fn allow<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, bool> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { true })
    }
}

/// FORMA-664: the five refusals of a conversation come before the ledger is asked.
#[tokio::test]
async fn a_request_that_the_conversation_refuses_takes_nothing_from_the_ledger() {
    let ledger = Counted::default();
    let asked = || ledger.0.load(Ordering::SeqCst);
    let store = Arc::new(MemoryThreadStore::new());
    let endpoint = RunEndpoint::new(Arc::clone(&store)).budget(ledger.clone());
    let (v1, v2) = (club("v1"), club("v2"));
    let catalogs = [CATALOG, v2.as_str()];
    let server = Server::start_behind(
        Shop::default(),
        endpoint,
        &["orders"],
        ORIGIN,
        &catalogs,
        None,
    )
    .expect("it starts");
    let standard = || Arc::clone(&server.catalog);
    let router = Router::new().route("/agent", server.talk.agent());

    // A run is asked for once.
    let mut anns = server
        .tab_of("ann", "week", vec![standard(), catalog(&v2)])
        .await;
    say(&mut anns, "Milk").await;
    assert_eq!(asked(), 1);
    let seen = || server.talk.app().seen.lock().unwrap().len();
    let kept = json!(server.stored("ann", "week").await);

    // 1. The thread of somebody else: the page that ann left open, under the sign-in of bob.
    let id = ThreadId::of(&visitor("ann"), "week");
    let left = TestPage::new(router.clone(), "/agent").header("x-visitor", "bob");
    let mut left = SurfacePage::new(left.on_thread(id.as_str()), vec![standard()]);
    // 2. A thread that no server made.
    let made_up = ThreadId::of(&visitor("ann"), "made-up");
    let stray = TestPage::new(router.clone(), "/agent").header("x-visitor", "ann");
    let mut stray = SurfacePage::new(stray.on_thread(made_up.as_str()), vec![standard()]);
    // 3. A state that this release cannot read.
    let other = server.talk.open(&visitor("ann"), "other").await;
    let stored = store.load("ann", other.as_str()).await.unwrap().unwrap();
    let mut thread = json!(stored.thread);
    thread["state"] = json!({ "items": 5 });
    let thread: Thread = serde_json::from_value(thread).unwrap();
    let over = Some(stored.revision);
    store
        .save("ann", other.as_str(), over, &thread)
        .await
        .unwrap();
    let mut unreadable = server.tab("ann", "other").await;
    // 4. A page without a catalog in common, and 5. a page of another release.
    let mut alone = server.tab_of("ann", "week", vec![catalog(&v1)]).await;
    let mut old = server
        .tab_of("ann", "week", vec![standard(), catalog(&v1)])
        .await;

    let refusals = [
        (&mut left, 403, "THREAD_NOT_YOURS"),
        (&mut stray, 403, "THREAD_NOT_YOURS"),
        (&mut unreadable, 500, "STATE_UNREADABLE"),
        (&mut alone, 422, "A2UI_CATALOG_MISMATCH"),
        (&mut old, 422, "A2UI_CATALOG_MISMATCH"),
    ];
    for (nth, (page, status, code)) in refusals.into_iter().enumerate() {
        let refused = page.run(page.saying("Tea")).await.unwrap_err();
        assert_eq!((refused.status, refused.code.as_str()), (status, code));
        assert_eq!(
            (asked(), seen()),
            (1, 1),
            "refusal {} took one from the ledger, or ran",
            nth + 1
        );
    }
    assert_eq!(json!(server.stored("ann", "week").await), kept);
    // The very next run is asked for.
    say(&mut anns, "Tea").await;
    assert_eq!((asked(), seen()), (2, 2));
}

/// FORMA-664: a page that opens asks no model, so its ledger is not asked. What a request calls itself counts for
/// nothing: one that says it only wants the screen, and brings more, is asked for as any other.
#[tokio::test]
async fn a_page_that_opens_takes_nothing_from_the_ledger_and_nothing_is_done_under_its_name() {
    let (ledger, store) = (Counted::default(), Arc::new(MemoryThreadStore::new()));
    let asked = || ledger.0.load(Ordering::SeqCst);
    let endpoint = || {
        let limits = Limits {
            requests_per_minute: 10_000,
            ..Limits::default()
        };
        RunEndpoint::new(Arc::clone(&store)).limits(limits)
    };
    let start = |endpoint| {
        Server::start_behind(
            Shop::default(),
            endpoint,
            &["orders"],
            ORIGIN,
            &[CATALOG],
            None,
        )
        .expect("it starts")
    };
    let server = start(endpoint().budget(ledger.clone()));
    let seen = || server.talk.app().seen.lock().unwrap().len();
    let mut page = server.tab("ann", "week").await;
    say(&mut page, "Milk").await;
    assert_eq!((asked(), seen()), (1, 1));

    // Each load of the page does both of its requests, and has the screen.
    for _ in 0..3 {
        let mut opened = server.tab("ann", "week").await;
        opened.open().await.expect("it opens");
        assert_eq!(rows(&opened), ["Milk"]);
    }
    assert_eq!((asked(), seen()), (1, 1), "a page that opened took one");

    // The same page for a person whose ledger is empty, who cannot do anything else.
    let spent = start(endpoint().budget(Empty));
    let mut poor = spent.tab("ann", "week").await;
    poor.open().await.expect("it opens");
    assert_eq!(rows(&poor), ["Milk"]);
    let more = poor.run(poor.saying("Tea")).await.unwrap_err();
    assert_eq!((more.status, more.code.as_str()), (429, "BUDGET_SPENT"));

    // What a request brings that says it only wants the screen. Each is sent where the ledger is empty.
    let wants = |mut request: RunAgentInput| {
        let props = request.forwarded_props.get_or_insert_with(|| json!({}));
        props["forma"]["paint"] = json!({ "version": 1 });
        request
    };
    poor.write("orders", "/draft", "Bread");
    let press = wants(poor.pressing("orders", "add"));
    let pressed_on = |member: &str, id: &str| {
        let mut press = press.clone();
        let props = press.forwarded_props.as_mut().expect("a press");
        props["a2uiAction"]["userAction"][member] = json!(id);
        press
    };
    let mut brought = vec![
        (
            "week",
            "a press on another surface",
            pressed_on("surfaceId", "plan"),
        ),
        (
            "week",
            "a press on what is gone",
            pressed_on("sourceComponentId", "nobody"),
        ),
        ("week", "a press", press),
        ("week", "words", wants(poor.saying("Tea"))),
    ];
    // An answer for the first time, and one that the thread has taken already.
    for (thread, times) in [("asks", 1), ("asked", 2)] {
        let mut page = server.tab("ann", thread).await;
        say(&mut page, "clear the list").await;
        let mut answer = wants(page.answering(&ResumeEntryStatus::Resolved, None));
        if times == 2 {
            page.run(answer.clone()).await.expect("a run");
            answer.run_id = "again".to_owned();
        }
        brought.push((thread, "an answer", answer));
    }
    // The result of a tool of the page.
    let id = server.talk.open(&visitor("ann"), "trip").await;
    let router = Router::new().route("/agent", server.talk.agent());
    let tab = TestPage::new(router, "/agent").header("x-visitor", "ann");
    let mut tab = tab.on_thread(id.as_str()).naming_runs().tool("book");
    tab.run(tab.saying("a seat")).await.expect("a run");
    let result = wants(tab.returning(|_| Ok(json!("12A"))));
    brought.push(("trip", "the result of a tool", result));

    for (thread, what, request) in brought {
        let before = json!(spent.stored("ann", thread).await);
        let mut page = spent.tab("ann", thread).await;
        let Err(refused) = page.run(request).await else {
            panic!("{thread}: {what} was done for nothing");
        };
        assert_eq!(refused.code, "BUDGET_SPENT", "{thread}: {what}");
        assert_eq!(json!(spent.stored("ann", thread).await), before);
    }

    // New words in front of a sentence that the thread has are no news at the end: they are dropped, and the page has
    // its screen.
    let mut hidden = wants(poor.request());
    hidden
        .messages
        .retain(|message| matches!(message, forma_ag_ui::types::Message::User(_)));
    assert_eq!(hidden.messages.len(), 1, "the page has the sentence");
    let tea = json!({ "id": "tea", "role": "user", "content": "Tea" });
    hidden
        .messages
        .insert(0, serde_json::from_value(tea).expect("a message"));
    poor.run(hidden).await.expect("the screen");
    let thread = spent.stored("ann", "week").await.expect("a thread");
    assert!(!json!(thread).to_string().contains("Tea"));
    assert_eq!(spent.talk.app().seen.lock().unwrap().len(), 0);
}

/// A ledger that has nothing left.
struct Empty;

impl RunBudget for Empty {
    fn allow<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, bool> {
        Box::pin(async { false })
    }
}

/// A store that another server writes to: so many saves find that the thread has changed.
struct Contested {
    threads: MemoryThreadStore,
    changes: AtomicUsize,
}

impl ThreadStore for Contested {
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
        let left = self.changes.load(Ordering::SeqCst);
        if left > 0 {
            self.changes.store(left - 1, Ordering::SeqCst);
            return Box::pin(async { Err(StoreError::Conflict) });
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

/// D76: what `conversation` of the page does in `packages/a2ui/src/conversation/index.ts`, `MAX_CHANGES` included.
#[tokio::test]
async fn a_page_of_a_test_begins_again_where_the_thread_changed_and_gives_up_the_fifth_time() {
    let store = Arc::new(Contested {
        threads: MemoryThreadStore::new(),
        changes: AtomicUsize::new(0),
    });
    let server = Server::start(Shop::default(), Arc::<Contested>::clone(&store));
    let mut page = server.tab("ann", "week").await;
    say(&mut page, "Milk").await;
    let mut opened = server.tab("ann", "week").await;
    store.changes.store(4, Ordering::SeqCst);
    let events = opened.open().await.expect("the fifth time it opens");
    let ends = kinds(&events).into_iter().filter(|it| it == "RUN_FINISHED");
    assert_eq!((rows(&opened), ends.count()), (vec!["Milk".to_owned()], 2));
    store.changes.store(5, Ordering::SeqCst);
    let refused = opened.open().await.expect_err("it gives up");
    assert_eq!(
        (refused.status, refused.code.as_str()),
        (409, "THREAD_CHANGED")
    );
    assert_eq!(store.changes.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_page_of_a_test_opens_as_a_page_does_and_has_the_code_of_what_the_agent_refused() {
    let server = shop();
    let runs = |events: &[Event]| {
        kinds(events)
            .iter()
            .filter(|kind| *kind == "RUN_FINISHED")
            .count()
    };
    // Two requests, as the script of a page makes them: the thread, and then the screen as it is.
    let mut page = server.tab("ann", "week").await;
    let events = page.open().await.expect("it opens");
    assert_eq!(runs(&events), 2, "{:?}", kinds(&events));
    assert_eq!((rows(&page), page.refused()), (Vec::<String>::new(), None));
    add(&mut page, "Milk").await;

    // What the agent refuses in a run that came to its end is the code that a person is told a sentence for.
    let events = say(&mut page, "full").await;
    assert_eq!(page.refused(), Some("LIST_FULL"));
    assert_eq!(
        refused(&events),
        ["LIST_FULL"],
        "the event of `REFUSED` is what the page reads it from"
    );
    // It is that of the last run: the next one refuses nothing.
    say(&mut page, "hello").await;
    assert_eq!(page.refused(), None);
    // A button that the server does not offer any more: a second tab asked for a plan, and the first still shows its own.
    let mut second = server.tab("ann", "week").await;
    second.open().await.expect("it opens");
    assert_eq!(
        (rows(&second), second.last_words()),
        (vec!["Milk".to_owned()], "Hello.")
    );
    let mut gone = second.pressing("orders", "add");
    gone.forwarded_props.as_mut().expect("a press")["a2uiAction"]["userAction"]
        ["sourceComponentId"] = json!("nobody");
    second.run(gone).await.expect("a run");
    assert_eq!(second.refused(), Some("PRESS_REFUSED"));

    // While a question of the agent is open a page paints nothing: it has the question, and one request did it.
    say(&mut page, "clear the list").await;
    let mut third = server.tab("ann", "week").await;
    let events = third.open().await.expect("it opens");
    assert_eq!(
        (runs(&events), third.questions().len()),
        (1, 1),
        "{:?}",
        kinds(&events)
    );
    // A thread that nobody opened is refused at the first request, and the page has nothing.
    let router = Router::new().route("/agent", server.talk.agent());
    let stranger = TestPage::new(router, "/agent")
        .header("x-visitor", "ann")
        .naming_runs();
    let mut stranger = SurfacePage::new(stranger, vec![Arc::clone(&server.catalog)]);
    let refused = stranger
        .open()
        .await
        .expect_err("no request makes a thread");
    assert_eq!((refused.status, stranger.surface_ids().count()), (403, 0));
}

/// A conversation whose screen has a rule that an address does not pass, and no sentence of the agent for it.
struct Invitations;

impl Conversation for Invitations {
    type Owner = Visitor;
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let no_address = json!({ "@call": "email", "args": { "value": "nobody" } });
        let held = json!({ "child": "send", "action": { "event": { "name": "send" } }, "@checks": [{ "condition": no_address }] });
        let mut surface = Surface::new("orders", showing.catalogs)?;
        surface.component("root", "Button", held)?.component(
            "send",
            "Text",
            json!({ "text": "שלח" }),
        )?;
        Ok(surface.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.show().await
    }

    fn failed(&self, _: &Failure<'_>) {}
}

#[tokio::test]
async fn the_first_html_has_the_words_of_the_application_for_what_the_server_writes_by_itself() {
    let start = |messages: Option<&str>| {
        let store = Arc::new(MemoryThreadStore::new());
        Server::start_with(
            Invitations,
            store,
            &["orders"],
            ORIGIN,
            &[CATALOG],
            messages,
        )
    };
    let english = "Please enter a valid email address (e.g. user@example.com).";
    let plain = start(None)
        .expect("it starts")
        .document("ann", "week")
        .await;
    assert!(plain.contains(english), "{plain}");
    // The file that the page gives to `conversation` as `messages`, with the names that only a page says too.
    let words = r#"{ "lang": "he", "email": "נא להזין כתובת דואר.", "close": "סגור", "icons": { "home": "בית" } }"#;
    let own = start(Some(words))
        .expect("it starts")
        .document("ann", "week")
        .await;
    assert!(
        own.contains("נא להזין כתובת דואר.") && !own.contains(english),
        "{own}"
    );
    // The button is held back for the same reason in both.
    let held = |html: &str| html.matches("aria-disabled=\"true\"").count();
    assert_eq!((held(&own), held(&plain)), (1, 1));
    // What is no list of words stops the start.
    let refused = start(Some("[1]")).err().expect("it does not start");
    assert!(matches!(&refused, StartError::Messages(_)), "{refused}");
    assert_eq!(
        refused.to_string(),
        "Options::messages: the messages are no JSON object"
    );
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
async fn a_run_that_may_send_no_more_in_the_middle_of_a_surface_takes_it_back_to_what_it_was() {
    let server = shop();
    let is_too_large = |events: &[Event]| {
        assert_eq!(run_error(events).as_deref(), Some("RUN_TOO_LARGE"));
        let log = server.talk.app().log();
        assert!(
            matches!(&*log, [one] if one.contains("as much as a page reads")),
            "{log:?}"
        );
    };
    // There was no plan, so there is none now, for the page and for the thread.
    let has_plan = |tab: &SurfacePage| tab.surface_ids().any(|id| id == "plan");
    let mut tab = server.tab("ann", "week").await;
    is_too_large(&say(&mut tab, "words without an end").await);
    assert!(!has_plan(&tab));

    // The page is loaded again: with 14 MB of words in it, it could send no request.
    let mut tab = server.tab("ann", "week").await;
    tab.reload().await.unwrap();
    assert!(!has_plan(&tab));

    // There was one, and it is there again as it was, and can be used.
    say(&mut tab, "plan").await;
    let shows = |tab: &SurfacePage| {
        let plan = tab.surface("plan");
        let title = &plan.component("title").unwrap()["text"];
        assert_eq!((title, plan.data()), (&json!("Monday: soup"), json!({})));
    };
    shows(&tab);
    is_too_large(&say(&mut tab, "a plan without an end").await);
    shows(&tab);
    let mut loaded = server.tab("ann", "week").await;
    loaded.reload().await.unwrap();
    for mut tab in [tab, loaded] {
        shows(&tab);
        let events = tab.run(tab.pressing("plan", "done")).await.unwrap();
        assert!(refused(&events).is_empty());
        shows(&tab);
    }
    assert!(server.talk.app().log().is_empty());
}

/// Both tabs show the plan as it was, and its button is one that the thread offers. The first one has so many words
/// in it that it can send no request.
async fn have_the_plan_as_it_was(full: &SurfacePage, loaded: &mut SurfacePage) {
    let title = |tab: &SurfacePage| tab.surface("plan").component("title").unwrap()["text"].clone();
    assert_eq!([title(full), title(loaded)], ["Monday: soup"; 2]);
    let events = loaded.run(loaded.pressing("plan", "done")).await.unwrap();
    assert!(refused(&events).is_empty());
    assert_eq!(title(loaded), "Monday: soup");
}

#[tokio::test]
async fn a_surface_whose_end_the_run_did_not_take_goes_back_to_what_it_was() {
    let server = shop();
    let mut tab = server.tab("ann", "week").await;
    say(&mut tab, "a plan with very much in it").await;
    let events = say(&mut tab, "a plan whose end is too much").await;
    assert_eq!(run_error(&events).as_deref(), Some("RUN_TOO_LARGE"));
    // The page had the half of it that was not held back.
    let painted = events.iter().filter(|event| {
        matches!(event, Event::ActivitySnapshot(it) if json!(it.content).to_string().contains("Tuesday"))
    });
    assert_eq!(painted.count(), 1);
    let mut loaded = server.tab("ann", "week").await;
    loaded.reload().await.unwrap();
    have_the_plan_as_it_was(&tab, &mut loaded).await;
}

#[tokio::test]
async fn a_surface_goes_back_also_when_the_agent_does_not_say_that_the_run_took_no_more() {
    for how in ["unheard", "renamed", "and a change"] {
        let server = shop();
        let mut tab = server.tab("ann", "week").await;
        say(&mut tab, "plan").await;
        let events = say(&mut tab, &format!("words without an end, {how}")).await;
        assert_eq!(
            run_error(&events).as_deref(),
            Some("RUN_TOO_LARGE"),
            "{how}"
        );
        let mut loaded = server.tab("ann", "week").await;
        loaded.reload().await.unwrap();
        // The next run takes away what was never written to its end.
        say(&mut loaded, "nothing").await;
        have_the_plan_as_it_was(&tab, &mut loaded).await;
    }
}

#[tokio::test]
async fn a_surface_of_which_the_run_did_not_take_a_part_is_never_written_on_and_goes_back() {
    let server = shop();
    let mut tab = server.tab("ann", "week").await;
    say(&mut tab, "plan").await;
    let events = say(&mut tab, "a plan with a hole").await;
    assert_eq!(run_error(&events).as_deref(), Some("RUN_TOO_LARGE"));
    let mut loaded = server.tab("ann", "week").await;
    loaded.reload().await.unwrap();
    have_the_plan_as_it_was(&tab, &mut loaded).await;
}

#[tokio::test]
async fn a_state_that_was_saved_when_the_run_took_no_more_is_on_the_page_after_the_next_run() {
    let server = shop();
    let mut tab = server.tab("ann", "week").await;
    say(&mut tab, "Milk").await;
    let events = say(&mut tab, "a thing after very many words").await;
    assert_eq!(run_error(&events).as_deref(), Some("RUN_TOO_LARGE"));
    let items = |state: &Value| state["items"].as_array().map(Vec::len);
    assert_eq!(items(&server.state("ann", "week").await), Some(2));
    assert_eq!(rows(&tab), ["Milk"]);
    let mut loaded = server.tab("ann", "week").await;
    loaded.reload().await.unwrap();
    assert_eq!(rows(&loaded), ["Milk"]);
    say(&mut loaded, "nothing").await;
    assert_eq!(rows(&loaded).len(), 2);
}

/// The page of the test holds a server to a surface with nothing in it that the root does not reach, unless the paint
/// says that an update left it behind.
#[tokio::test]
async fn a_plan_that_an_update_took_a_line_off_is_painted_again_and_again_and_is_no_mistake() {
    let server = shop();
    let mut tab = server.tab("ann", "week").await;
    say(&mut tab, "plan").await;
    say(&mut tab, "a shorter plan").await;
    let mut other = tab;
    for _ in 0..2 {
        // Another tab has nothing yet, so it gets all of it, with what was left behind.
        other = server.tab("ann", "week").await;
        say(&mut other, "a shorter plan").await;
        let ids: Vec<_> = other.surface("plan").component_ids().collect();
        assert_eq!(ids.len(), 4, "{ids:?}");
    }
    // What was left behind is no reason for the server either to paint in full again.
    let events = say(&mut other, "a number in the plan").await;
    let kinds = kinds(&events);
    assert!(kinds.contains(&"ACTIVITY_DELTA".to_owned()), "{kinds:?}");
    assert_eq!(other.surface("plan").data(), json!({ "number": 7 }));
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

    // The handler gave the page another language than the surfaces are drawn in.
    let german = RenderCtx::new().with_lang("de");
    let ctx = server.talk.serve(&visitor("ann"), "shopping", german).await;
    let page = server.page.render(&Orders {}, &ctx).expect("a page");
    let html = page.into_parts_unchecked().html;
    assert!(
        html.contains(r#"<html lang="de""#) && html.contains(NO_SURFACE),
        "{html}"
    );
    assert_eq!(app.codes(), ["NOT_DRAWN"]);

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

/// What the agent's route answers to a request that a proxy passed on: the `Host` is the proxy's, and the browser
/// sent no `Sec-Fetch-Site`.
async fn behind_a_proxy(server: &Server<Shop>, origin: &str) -> StatusCode {
    let page = server.tab("ann", "shopping").await;
    let body = serde_json::to_vec(&page.saying("Tea")).unwrap();
    let request = Request::post("/agent")
        .header("host", "10.0.0.7:8080")
        .header("origin", origin)
        .header("x-visitor", "ann")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let router = Router::new().route("/agent", server.talk.agent());
    let response = tower::ServiceExt::oneshot(router, request).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let body = String::from_utf8_lossy(&body);
    match status {
        StatusCode::OK => assert!(body.contains("RUN_FINISHED"), "{body}"),
        _ => assert!(body.contains("CROSS_SITE"), "{status}: {body}"),
    }
    status
}

#[tokio::test]
async fn the_origin_of_the_setup_is_let_in_behind_a_proxy_and_no_other_origin_is() {
    let server = shop();
    assert_eq!(behind_a_proxy(&server, ORIGIN).await, StatusCode::OK);
    assert_eq!(
        server.state("ann", "shopping").await["items"],
        json!(["Tea"])
    );
    // Nothing else is let in by it: not another site, not another scheme or port of this one, and no `null`.
    for other in [
        "https://evil.example",
        "null",
        "http://app.example",
        "https://app.example:8443",
        "https://app.example.evil.example",
        "https://sub.app.example",
    ] {
        let status = behind_a_proxy(&server, other).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{other}");
    }
    assert_eq!(
        server.state("ann", "shopping").await["items"],
        json!(["Tea"])
    );
}

#[tokio::test]
async fn an_origin_that_a_browser_writes_otherwise_stops_the_start_and_the_error_says_what_to_write(
) {
    let start = |origin: &str| {
        let store = Arc::new(MemoryThreadStore::new()) as Arc<dyn ThreadStore>;
        let started = Server::start_on(Shop::default(), store, &["orders"], origin);
        match started.err() {
            None => None,
            Some(StartError::Origin(says)) => Some(says),
            Some(other) => panic!("{origin:?} stops the start with {other}"),
        }
    };
    // As a browser writes `location.origin`.
    for origin in [
        "https://shop.example",
        "https://shop.example:8443",
        "http://shop.example:443",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://[::1]:3000",
        "http://[::ffff:102:304]",
        "http://[::102:304]",
        "http://[1:0:0:2::3]",
        "http://[1:0:2:3:4:5:6:7]",
        // A last part that is no number in hexadecimal either.
        "https://shop.0xyz",
    ] {
        assert_eq!(start(origin), None, "{origin}");
    }
    // The same origin, written differently: the error names the value and what to write.
    for (origin, written) in [
        ("https://shop.example/app", "https://shop.example"),
        ("https://shop.example/", "https://shop.example"),
        ("https://shop.example?a=1", "https://shop.example"),
        ("https://Shop.Example", "https://shop.example"),
        ("HTTPS://shop.example", "https://shop.example"),
        ("https://shop.example:443", "https://shop.example"),
        ("http://shop.example:80", "http://shop.example"),
        ("http://shop.example:080", "http://shop.example"),
        ("https://shop.example:", "https://shop.example"),
        ("http://[0:0:0:0:0:0:0:1]:3000", "http://[::1]:3000"),
        ("http://[::ffff:1.2.3.4]", "http://[::ffff:102:304]"),
        ("http://[::1.2.3.4]", "http://[::102:304]"),
        ("http://[1:0:2:3:4:5:6::]", "http://[1:0:2:3:4:5:6:0]"),
    ] {
        let says = start(origin).unwrap_or_else(|| panic!("{origin:?} was taken"));
        let named = says.contains(&format!("Setup::origin is {origin:?}"));
        let expected = says.contains(&format!("writes that origin as {written:?}"));
        assert!(named && expected, "{origin}: {says}");
        // Only a path is sent elsewhere.
        let has_path = origin == "https://shop.example/app";
        assert_eq!(says.contains("Setup::path"), has_path, "{says}");
    }
    // No origin at all.
    for origin in [
        "",
        "*",
        "null",
        "shop.example",
        "//shop.example",
        "ftp://shop.example",
        "https://",
        "https:///app",
        "https://*.shop.example",
        "https://user@shop.example",
        "https://shop.example:99999",
        "https://shop.example:port",
        "https://shop.example:+80",
        "https://shop example",
        "https://127.1",
        "http://0x7f000001",
        "http://127.0.0.0x1",
        "http://127.0.0.0X1",
        "http://127.0.0.0x",
        "https://[::1",
        "https://gr\u{f6}\u{df}e.example",
        "https://shop.example\nhttps://evil.example",
    ] {
        let says = start(origin).unwrap_or_else(|| panic!("{origin:?} was taken"));
        let named = says.contains(&format!("Setup::origin is {origin:?}, which is no origin"));
        assert!(
            named && says.contains("\"https://shop.example\""),
            "{origin}: {says}"
        );
        // Who wrote a name as people read it is told how to find the spelling of a browser.
        let is_international = origin.contains("gr\u{f6}\u{df}e");
        assert_eq!(says.contains("xn--"), is_international, "{says}");
    }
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

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let notes = self.table.lock().unwrap().clone();
        let draft = showing.entered.text("orders", "draft");
        Ok(list_surface(&notes, draft, showing.catalogs)?.into())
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
        if turn.said() == Some("keep too much") {
            // One value more than a thread keeps under one name.
            turn.run.keep("notes.index", json!(vec![0; 400_000]));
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

#[tokio::test]
async fn the_answer_to_a_question_with_a_schema_is_in_the_next_run() {
    let server = shop();
    let mut page = server.tab("ann", "week").await;
    for name in ["Milk", "Eggs", "Tea"] {
        say(&mut page, name).await;
    }
    say(&mut page, "tidy the list").await;
    let schema = page.questions()[0].response_schema.clone().unwrap();
    assert_eq!(schema["required"], json!(["keep"]));
    let entered = json!({ "keep": 2, "note": "for the week" });
    let answer = page.answering(&ResumeEntryStatus::Resolved, Some(&entered));
    page.run(answer).await.unwrap();
    assert_eq!(rows(&page), ["Milk", "Eggs"]);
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

    assert!(
        one > Duration::from_millis(20),
        "the drawing is too short to tell: {one:?}"
    );

    // Something else that the server does meanwhile: it is given a turn every few milliseconds, and notes the
    // longest time that it was kept waiting. A busy machine can hold up anything once. A drawing that is in the way
    // is in the way each time.
    let mut waits = Vec::new();
    for _ in 0..5 {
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
        waits.push(beside.await.unwrap());
        if waits.last().is_some_and(|longest| *longest < one / 2) {
            break;
        }
    }
    let least = waits.iter().min().unwrap();
    assert!(
        *least < one / 2,
        "something waited {waits:?} for drawings of {one:?}"
    );
    assert!(server.talk.app().log().is_empty());
}

/// Whether the label of a plan may be given: until then a drawing of one takes its time.
static MAY_DRAW: AtomicBool = AtomicBool::new(false);
/// How many plans have begun to be drawn.
static BEGUN: AtomicUsize = AtomicUsize::new(0);

async fn begun(plans: usize) {
    while BEGUN.load(Ordering::Relaxed) < plans {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

fn label_when_told(id: &str) -> Option<String> {
    if id == "plan" {
        BEGUN.fetch_add(1, Ordering::Relaxed);
    }
    let begun = std::time::Instant::now();
    // Not for ever: a runtime that ends waits for what it draws.
    while id == "plan"
        && !MAY_DRAW.load(Ordering::Relaxed)
        && begun.elapsed() < Duration::from_secs(20)
    {
        std::thread::sleep(Duration::from_millis(5));
    }
    None
}

#[tokio::test(flavor = "multi_thread")]
async fn a_page_waits_a_moment_for_its_drawing_and_for_no_other_page_of_one_person() {
    // Everybody but ben has a plan on the page, which is drawn when the test says so.
    let store = Arc::new(MemoryThreadStore::new());
    let state = json!({ "state": { "items": ["Milk"], "notes": "a plan by hand" } });
    let thread: Thread = serde_json::from_value(state).unwrap();
    let crowd: Vec<String> = (0..12).map(|n| format!("visitor {n}")).collect();
    for who in &crowd {
        let id = ThreadId::of(&visitor(who), "week");
        store.save(who, id.as_str(), None, &thread).await.unwrap();
    }
    let endpoint = RunEndpoint::new(store as Arc<dyn ThreadStore>);
    let options = Options {
        label_of: Some(label_when_told),
        ..Options::default()
    };
    let server = Server::start_as(
        Shop::default(),
        endpoint,
        &["orders"],
        ORIGIN,
        &[CATALOG],
        options,
    )
    .expect("it starts");
    let server = Arc::new(server);
    let load = |who: &str, name: &'static str| {
        let (server, who) = (Arc::clone(&server), who.to_owned());
        tokio::spawn(async move { server.document(&who, name).await })
    };
    let (surface, more) = ("data-a2ui-surface=\"orders\"", " data-more>");
    let limit = Duration::from_secs(10);

    // One person loads twenty pages, and others have theirs meanwhile, whole. Two people may share a place, so of
    // four others one or two may have to wait for her, and never all.
    let many: Vec<_> = (0..20).map(|_| load(&crowd[0], "week")).collect();
    begun(1).await;
    let mut whole = 0;
    for other in ["ben", "cleo", "dan", "eve"].map(|who| load(who, "list")) {
        let html = tokio::time::timeout(limit, other).await;
        let html = html.expect("a page in time").unwrap();
        whole += usize::from(html.contains(surface));
    }
    assert!(whole > 0);
    assert_eq!(BEGUN.load(Ordering::Relaxed), 1);

    // As many people as there are turns, and more: a page leaves without its surfaces, and asks for them.
    let crowded: Vec<_> = crowd[1..].iter().map(|who| load(who, "week")).collect();
    begun(4).await;
    let html = tokio::time::timeout(limit, load("ben", "list")).await;
    let html = html.expect("a page in time").unwrap();
    assert!(!html.contains(surface) && html.contains(more), "{html}");
    let log = server.talk.app().log();
    assert!(
        log.iter()
            .any(|line| line.starts_with("NOT_DRAWN") && line.contains("no turn to draw in 1s")),
        "{log:?}"
    );

    // Those whose turn it was are drawn to their end, and then there is room again.
    MAY_DRAW.store(true, Ordering::Relaxed);
    let mut whole = 0;
    for page in many.into_iter().chain(crowded) {
        whole += usize::from(page.await.unwrap().contains(surface));
    }
    assert!(whole >= 4, "{whole}");
    assert!(server.document("ben", "list").await.contains(surface));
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

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let label = |id: &str, text: &str| -> Result<Surface, Failed> {
            let mut surface = Surface::new(id, showing.catalogs)?;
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
    let render = |_: &RenderCtx| Ok(page.render(&Orders {}, &RenderCtx::new())?);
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
        options: Options::default(),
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

/// A form that becomes a receipt once it was sent, or something else each time that it is asked for.
#[derive(Default)]
struct Order {
    log: Mutex<Vec<String>>,
}

#[derive(Default, Serialize, Deserialize)]
struct Sent {
    times: usize,
}

impl Conversation for Order {
    type Owner = Visitor;
    type State = Sent;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        if showing.state.times == 0 {
            return Ok(list_surface(&[], "", showing.catalogs)?.into());
        }
        let mut receipt = Surface::new("receipt", showing.catalogs)?;
        receipt.component("root", "Text", json!({ "text": "Thank you" }))?;
        Ok(receipt.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if turn.pressed("add").is_some() {
            turn.state.times += 1;
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

/// The press of a page that has a surface from its document alone, which this kit does not read.
fn press_on_the_document(page: &SurfacePage) -> forma_ag_ui::types::RunAgentInput {
    let mut request = page.request();
    request.forwarded_props = Some(json!({ "a2uiAction": { "userAction": {
        "name": "add", "surfaceId": "orders", "sourceComponentId": "add", "timestamp": "2026-12-25T10:00:00Z", "context": { "name": "Milk" },
    } } }));
    request
}

/// The surfaces that a run took off the page.
fn taken_away(events: &[Event]) -> Vec<String> {
    let all = json!(events);
    let mut gone = Vec::new();
    for event in all.as_array().unwrap() {
        let operations = event["content"]["a2ui_operations"].as_array();
        let deleted = operations.into_iter().flatten();
        gone.extend(
            deleted.filter_map(|it| Some(it["deleteSurface"]["surfaceId"].as_str()?.to_owned())),
        );
    }
    gone
}

#[tokio::test]
async fn a_surface_that_only_the_document_showed_leaves_the_page_with_the_first_press_and_cannot_be_pressed_again(
) {
    let server = Server::start(Order::default(), Arc::new(MemoryThreadStore::new()));
    let html = server.document("ann", "order").await;
    assert!(html.contains(r#"data-a2ui-surface="orders""#), "{html}");
    // The first press on the page as it was served. No run has shown the form before.
    let mut tab = server.tab("ann", "order").await;
    let first = tab.run(press_on_the_document(&tab)).await.unwrap();
    assert_eq!(taken_away(&first), ["orders"]);
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["receipt"]);
    // A page that lost that answer still shows the form. Its button is not offered any more, and the form is
    // taken away again.
    let mut lost = server.tab("ann", "order").await;
    let again = lost.run(press_on_the_document(&lost)).await.unwrap();
    assert_eq!(refused(&again), ["PRESS_REFUSED"]);
    assert_eq!(taken_away(&again), ["orders"]);
    assert_eq!(server.state("ann", "order").await, json!({ "times": 1 }));
    let log = std::mem::take(&mut *server.talk.app().log.lock().unwrap());
    assert!(
        log.len() == 1 && log[0].starts_with("PRESS_REFUSED"),
        "{log:?}"
    );

    // Two documents of one thread, one with the form and one with the receipt: each press leaves the receipt alone.
    server.document("bob", "order").await;
    let mut before = server.tab("bob", "order").await;
    paint(&mut before).await;
    let mut elsewhere = server.tab("bob", "order").await;
    elsewhere
        .run(press_on_the_document(&elsewhere))
        .await
        .unwrap();
    assert!(server.document("bob", "order").await.contains("Thank you"));
    let events = paint(&mut before).await;
    assert_eq!(taken_away(&events), ["orders"]);
    assert_eq!(before.surface_ids().collect::<Vec<_>>(), ["receipt"]);
}

#[tokio::test]
async fn a_surface_that_a_page_has_whole_and_whose_removal_it_loses_is_taken_away_again() {
    let server = Server::start(Order::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "order").await;
    paint(&mut tab).await;
    // The page says that it has all of the last run. It then loses the answer that takes the form away.
    let mut press = tab.pressing("orders", "add");
    press.run_id = "lost".to_owned();
    let forma = &mut press.forwarded_props.as_mut().unwrap()["forma"];
    assert!(forma["follows"]["runId"].is_string());
    forma["surface"] = json!({ "version": 1, "surfaceId": "orders" });
    let router = Router::new().route("/agent", server.talk.agent());
    let id = ThreadId::of(&visitor("ann"), "order");
    let other = TestPage::new(router, "/agent").header("x-visitor", "ann");
    let mut other = other.on_thread(id.as_str());
    let lost = other.run(press).await.unwrap();
    assert_eq!(taken_away(&lost), ["orders"]);
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["orders"]);
    let events = paint(&mut tab).await;
    assert_eq!(taken_away(&events), ["orders"]);
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["receipt"]);
}

#[tokio::test]
async fn a_store_that_fails_under_the_agent_is_said_once_and_the_page_is_shown_nothing_that_is_not_kept(
) {
    let store = Arc::new(Faulty::default());
    let server = Server::start(Shop::default(), Arc::clone(&store) as Arc<dyn ThreadStore>);
    let app = server.talk.app();
    let mut tab = server.tab("ann", "shopping").await;
    say(&mut tab, "Milk").await;
    let kept = json!({ "items": ["Milk"] });
    let said = || {
        let log = app.log();
        assert!(
            log.len() == 1
                && log[0].starts_with("STORE_FAILED in the thread shopping.")
                && log[0].ends_with("the disk is full"),
            "{log:?}"
        );
    };

    // The thread cannot be read, and then it cannot be saved with the word that came: no run begins.
    for broken in [&store.no_load, &store.no_save] {
        broken.store(true, Ordering::Relaxed);
        let refused = tab.run(tab.saying("Eggs")).await.unwrap_err();
        assert_eq!(
            (refused.status, refused.code.as_str()),
            (503, "STORE_FAILED")
        );
        said();
        broken.store(false, Ordering::Relaxed);
    }

    // It fails in the middle of a run, where `show` saves. Nothing is sent, also when the agent does not look.
    let breaks = async {
        // The run has begun when the agent waits.
        while app.go_on.0.available_permits() > 0 || app.seen.lock().unwrap().len() < 2 {
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        store.no_save.store(true, Ordering::Relaxed);
        app.go_on.open();
    };
    let request = tab.saying("go on anyway");
    let (events, ()) = tokio::join!(tab.run(request), breaks);
    let events = events.unwrap();
    assert_eq!(run_error(&events).as_deref(), Some("THREAD_NOT_SAVED"));
    assert_eq!(kinds(&events), ["RUN_STARTED", "RUN_ERROR"]);
    said();
    store.no_save.store(false, Ordering::Relaxed);
    assert_eq!(server.state("ann", "shopping").await, kept);

    // It fails at the end of a run whose state it has. The page shows that state, and hears of the end.
    let breaks = async {
        app.shown.pass().await;
        store.no_save.store(true, Ordering::Relaxed);
        app.go_on.open();
    };
    let request = tab.saying("show and wait");
    let (events, ()) = tokio::join!(tab.run(request), breaks);
    assert_eq!(
        run_error(&events.unwrap()).as_deref(),
        Some("THREAD_NOT_SAVED")
    );
    said();
    store.no_save.store(false, Ordering::Relaxed);
    assert_eq!(
        server.state("ann", "shopping").await,
        json!({ "items": ["Milk", "Shown"] })
    );

    // The thread is deleted under an open run. The store has not failed, and the run was not kept.
    let id = ThreadId::of(&visitor("ann"), "shopping");
    let deletes = async {
        app.shown.pass().await;
        store.delete("ann", id.as_str()).await.unwrap();
        app.go_on.open();
    };
    let request = tab.saying("show and wait");
    let (events, ()) = tokio::join!(tab.run(request), deletes);
    assert_eq!(
        run_error(&events.unwrap()).as_deref(),
        Some("THREAD_NOT_SAVED")
    );
    let log = app.log();
    assert!(
        log.len() == 1 && log[0].starts_with("STORE_FAILED") && log[0].contains("deleted"),
        "{log:?}"
    );

    // What a page sends as the name of a thread is no word for a log.
    store.no_load.store(true, Ordering::Relaxed);
    let router = Router::new().route("/agent", server.talk.agent());
    let page = TestPage::new(router, "/agent").header("x-visitor", "ann");
    let mut page = page.on_thread("shopping\nSTORE_FIXED in the thread");
    page.run(page.saying("hello")).await.unwrap_err();
    let log = app.log();
    assert!(
        log.len() == 1 && log[0].starts_with("STORE_FAILED in the thread ?: "),
        "{log:?}"
    );
}

#[tokio::test]
async fn show_has_saved_the_state_by_the_time_that_the_page_can_see_it() {
    let server = shop();
    let app = server.talk.app();
    let mut tab = server.tab("ann", "shopping").await;
    say(&mut tab, "Milk").await;
    let looks = async {
        app.shown.pass().await;
        // The agent still works, as with a model. If the process ended now, the thread would have what the page shows.
        let state = server.state("ann", "shopping").await;
        let html = server.document("ann", "shopping").await;
        app.go_on.open();
        (state, html)
    };
    let request = tab.saying("show and wait");
    let (events, (state, html)) = tokio::join!(tab.run(request), looks);
    assert!(run_error(&events.unwrap()).is_none());
    assert_eq!(state, json!({ "items": ["Milk", "Shown"] }));
    // A page that is loaded meanwhile shows it too, and asks for the rest.
    assert!(html.contains("Shown") && html.contains(" data-more></template>"));
    assert_eq!(rows(&tab), ["Milk", "Shown"]);
    assert!(app.log().is_empty());
}

/// Writes down every byte of a response.
async fn listen(State(sent): State<Arc<Mutex<Vec<u8>>>>, request: Request, next: Next) -> Response {
    let (parts, body) = next.run(request).await.into_parts();
    let body = to_bytes(body, usize::MAX).await.unwrap();
    sent.lock().unwrap().extend_from_slice(&body);
    Response::from_parts(parts, Body::from(body))
}

#[tokio::test]
async fn no_byte_that_a_browser_gets_has_a_word_that_only_the_state_has() {
    let server = shop();
    let sent = Arc::new(Mutex::new(Vec::new()));
    let router = Router::new()
        .route("/agent", server.talk.agent())
        .layer(from_fn_with_state(Arc::clone(&sent), listen));
    let id = server.talk.open(&visitor("ann"), "shopping").await;
    let tab = || {
        let page = TestPage::new(router.clone(), "/agent").header("x-visitor", "ann");
        SurfacePage::new(
            page.on_thread(id.as_str()).naming_runs(),
            vec![Arc::clone(&server.catalog)],
        )
    };
    let mut first = tab();
    say(&mut first, "remember").await;
    let state = server.state("ann", "shopping").await;
    assert_eq!(state, json!({ "items": ["Tea"], "notes": "hazelnut" }));
    // A press of a page that has the last run, a page that is behind, a replay, the screen alone, a press that is
    // not taken, a question and its answer, and two runs that fail.
    add(&mut first, "Milk").await;
    let mut second = tab();
    say(&mut second, "Eggs").await;
    second.reload().await.unwrap();
    paint(&mut second).await;
    let mut old = second.pressing("orders", "add");
    old.forwarded_props.as_mut().unwrap()["a2uiAction"]["userAction"]["name"] = json!("remove");
    assert_eq!(refused(&second.run(old).await.unwrap()), ["PRESS_REFUSED"]);
    for words in ["fail", "forget to show", "huge", "clear the list"] {
        say(&mut second, words).await;
    }
    let mut third = tab();
    third.reload().await.unwrap();
    third
        .run(third.answering(&ResumeEntryStatus::Cancelled, None))
        .await
        .unwrap();
    let mut all = String::from_utf8(sent.lock().unwrap().clone()).unwrap();
    all.push_str(&server.document("ann", "shopping").await);
    // The rows are in it many times, and the note of the agent never.
    assert!(all.matches("Tea").count() > 4 && all.contains("Eggs"));
    for word in ["hazelnut", "STATE_SNAPSHOT", "STATE_DELTA"] {
        let at = all
            .find(word)
            .map(|at| &all[at.saturating_sub(300)..at + 40]);
        assert_eq!(at, None, "{word}");
    }
    assert_eq!(
        server.state("ann", "shopping").await["notes"],
        "hazelnut",
        "it was there all the time"
    );
}

/// A conversation in words over a state of any type.
struct Small<S> {
    change: fn(&mut S, &str),
    rows: fn(&S) -> Vec<String>,
    log: Mutex<Vec<String>>,
}

impl<S> Small<S> {
    fn new(change: fn(&mut S, &str), rows: fn(&S) -> Vec<String>) -> Self {
        let log = Mutex::default();
        Self { change, rows, log }
    }
}

impl<S> Conversation for Small<S>
where
    S: Serialize + DeserializeOwned + Default + Send + Sync + 'static,
{
    type Owner = Visitor;
    type State = S;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(list_surface(&(self.rows)(showing.state), "", showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if let Some(words) = turn.said().map(str::to_owned) {
            (self.change)(&mut turn.state, &words);
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

#[tokio::test]
async fn none_is_a_state_like_every_other_and_is_kept() {
    let app = Small::<Option<String>>::new(
        |draft, words| *draft = (words != "forget").then(|| words.to_owned()),
        |draft| draft.iter().cloned().collect(),
    );
    let server = Server::start(app, Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "draft").await;
    for (words, state, shown) in [
        ("Milk", json!("Milk"), vec!["Milk"]),
        ("forget", Value::Null, vec![]),
        ("Eggs", json!("Eggs"), vec!["Eggs"]),
        ("forget", Value::Null, vec![]),
    ] {
        say(&mut tab, words).await;
        assert_eq!(
            (rows(&tab), server.state("ann", "draft").await),
            (shown.iter().map(|it| (*it).to_owned()).collect(), state)
        );
        // Nor does the next request or the next document bring the old one back.
        paint(&mut tab).await;
        assert_eq!(rows(&tab), shown);
        assert_eq!(
            server.document("ann", "draft").await.contains("Milk"),
            shown == ["Milk"]
        );
    }
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

/// An average that is no number before there is something to divide by, and a list that its author leaves out of the
/// JSON when it is empty, and forgot to say what it is then.
#[derive(Default, Serialize, Deserialize)]
struct Slips {
    average: f64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    names: Vec<String>,
}

#[tokio::test]
async fn a_state_that_does_not_read_back_is_refused_and_the_thread_keeps_the_one_it_has() {
    let app = Small::<Slips>::new(
        |state, words| match words {
            "divide" => state.average = f64::NAN,
            "empty" => state.names.clear(),
            name => {
                state.names.push(name.to_owned());
                state.average = 2.5;
            }
        },
        |state| {
            state
                .names
                .iter()
                .map(|name| format!("{name} {}", state.average))
                .collect()
        },
    );
    let server = Server::start(app, Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "notes").await;
    say(&mut tab, "Milk").await;
    let kept = json!({ "average": 2.5, "names": ["Milk"] });
    assert_eq!(server.state("ann", "notes").await, kept);
    for words in ["divide", "empty"] {
        let events = say(&mut tab, words).await;
        assert_eq!(
            run_error(&events).as_deref(),
            Some("STATE_NOT_KEPT"),
            "{words}"
        );
        assert_eq!(kinds(&events), ["RUN_STARTED", "RUN_ERROR"], "{words}");
        let log = std::mem::take(&mut *server.talk.app().log.lock().unwrap());
        assert!(
            log.len() == 1 && log[0].starts_with("STATE_NOT_KEPT"),
            "{log:?}"
        );
        assert_eq!(server.state("ann", "notes").await, kept, "{words}");
    }
    // The thread is not dead: it is shown, and goes on.
    assert!(server.document("ann", "notes").await.contains("Milk 2.5"));
    say(&mut tab, "Eggs").await;
    assert_eq!(rows(&tab), ["Milk 2.5", "Eggs 2.5"]);
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

/// A set has no order of its own: the same one, read again from the store, is written in another order.
#[derive(Default)]
struct Names(Mutex<Vec<String>>);

impl Conversation for Names {
    type Owner = Visitor;
    type State = HashSet<String>;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let count = format!("{} names", showing.state.len());
        Ok(list_surface(&[count], "", showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let words = turn.said().unwrap_or_default().to_owned();
        if words != "huge" {
            turn.state
                .extend((0..20).map(|nth| format!("{words} {nth}")));
            turn.show().await?;
        }
        if words == "fill" {
            return Ok(());
        }
        turn.state.insert("x".repeat(1_500_000));
        assert!(matches!(turn.show().await, Err(Failed::TooLarge)));
        if words == "change after it" {
            turn.state.insert("one more".to_owned());
        }
        turn.say("That is too much.").await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.0.lock().unwrap().push(failure.code.to_owned());
    }
}

#[tokio::test]
async fn a_set_that_was_put_back_after_a_refusal_is_not_taken_for_a_change_and_a_change_still_is() {
    let server = Server::start(Names::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "names").await;
    say(&mut tab, "fill").await;
    // Put back to the state of the request, and to the one that the same reply had shown before.
    for (words, shown) in [("huge", "20 names"), ("show first", "40 names")] {
        let events = say(&mut tab, words).await;
        assert_eq!(run_error(&events), None, "{words}");
        assert_eq!(refused(&events), ["TOO_LARGE"], "{words}");
        let log = std::mem::take(&mut *server.talk.app().0.lock().unwrap());
        assert_eq!(log, ["TOO_LARGE"], "{words}");
        assert_eq!(rows(&tab), [shown], "{words}");
    }
    // What the reply changes after the refusal is not saved, and that is still said.
    let events = say(&mut tab, "change after it").await;
    assert_eq!(run_error(&events).as_deref(), Some("STATE_NOT_SHOWN"));
    let log = server.talk.app().0.lock().unwrap().clone();
    assert_eq!(log, ["TOO_LARGE", "STATE_NOT_SHOWN"]);
    let kept = server.state("ann", "names").await;
    assert_eq!(kept.as_array().unwrap().len(), 60);
}

#[tokio::test]
async fn a_reply_that_wrote_a_table_and_forgot_to_show_is_shown_and_one_that_shows_is_shown_once() {
    /// The team notes, with an agent that forgets the last line.
    #[derive(Default)]
    struct Forgets(Notes, std::sync::atomic::AtomicUsize);
    impl Conversation for Forgets {
        type Owner = Visitor;
        type State = ();
        async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
            self.1.fetch_add(1, Ordering::Relaxed);
            let notes = self.0.table.lock().unwrap().clone();
            Ok(list_surface(&notes, "", showing.catalogs)?.into())
        }
        async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
            if let Some(said) = turn.said() {
                self.0.table.lock().unwrap().push(said.to_owned());
                return Ok(());
            }
            turn.show().await
        }
        fn failed(&self, failure: &Failure<'_>) {
            self.0.failed(failure);
        }
    }
    let server = Server::start(Forgets::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "notes").await;
    paint(&mut tab).await;
    let events = say(&mut tab, "Order tea").await;
    assert_eq!(rows(&tab), ["Order tea"]);
    assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
    // The press is answered with `show`, and the screen is made once for it.
    let before = server.talk.app().1.load(Ordering::Relaxed);
    tab.run(tab.pressing("orders", "add")).await.unwrap();
    assert_eq!(server.talk.app().1.load(Ordering::Relaxed), before + 1);
    assert!(server.talk.app().0.log.lock().unwrap().is_empty());
}

#[tokio::test]
async fn what_an_agent_sets_in_a_field_for_nothing_and_an_event_that_the_thread_does_not_take_are_in_the_log(
) {
    let server = shop();
    let mut tab = server.tab("ann", "shopping").await;
    // A name that is copied from an example. The run is as it was, and the log has why the field was not emptied.
    let events = say(&mut tab, "the wrong name").await;
    assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
    let log = server.talk.app().log();
    assert!(
        log.len() == 1 && log[0].starts_with("NOT_ENTERED") && log[0].contains("\"shopping\""),
        "{log:?}"
    );
    // An id that is used twice on a thread ends the run. The page has not gone, so the log has why.
    say(&mut tab, "one id").await;
    assert!(server.talk.app().log().is_empty());
    let events = say(&mut tab, "one id").await;
    assert!(run_error(&events).is_some());
    let log = server.talk.app().log();
    assert!(
        log.len() == 1 && log[0].starts_with("REPLY_FAILED") && log[0].contains("always-the-same"),
        "{log:?}"
    );

    /// A surface that does not return its data.
    #[derive(Default)]
    struct Deaf(Mutex<Vec<String>>);
    impl Conversation for Deaf {
        type Owner = Visitor;
        type State = ();
        async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
            let mut surface = Surface::new("orders", showing.catalogs)?;
            let draft = json!({ "label": "To buy", "value": { "@path": "/draft" } });
            surface
                .component("root", "TextField", draft)?
                .data("/draft", json!(showing.entered.text("orders", "draft")))?;
            Ok(surface.into())
        }
        async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
            turn.entered.set("orders", "draft", json!(""));
            turn.show().await
        }
        fn failed(&self, failure: &Failure<'_>) {
            self.0.lock().unwrap().push(failure.to_string());
        }
    }
    let server = Server::start(Deaf::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "orders").await;
    say(&mut tab, "hello").await;
    let log = server.talk.app().0.lock().unwrap().clone();
    assert!(
        log.len() == 1 && log[0].starts_with("NOT_ENTERED") && log[0].contains("send_data_model()"),
        "{log:?}"
    );
}

/// A change of the plan that is up: a title that is right, and in a second component a wrong one or none.
fn new_plan(wrong: bool) -> String {
    let second = if wrong { "Nonsense" } else { "Text" };
    json!({ "components": [
        { "id": "title", "component": "Text", "text": "Tuesday: stew" },
        { "id": "done_label", "component": second, "text": "Finished" },
    ] })
    .to_string()
}

fn title(page: &SurfacePage) -> String {
    let title = page.surface("plan").component("title");
    title.unwrap()["text"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn a_model_that_fails_leaves_the_surface_that_was_up_and_a_press_on_it_is_taken() {
    let server = shop();
    let app = server.talk.app();
    let mut tab = server.tab("ann", "week").await;
    say(&mut tab, "plan").await;
    assert_eq!(title(&tab), "Monday: soup");

    // Each try has a title that is right, which goes out, and then a component that no catalog has.
    *app.answers.lock().unwrap() = vec![new_plan(true); 3];
    let events = say(&mut tab, "plan").await;
    assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
    assert!(
        json!(events).to_string().contains("Tuesday: stew"),
        "a part has to go out before the model fails"
    );
    assert_eq!(app.codes(), ["REPLY_FAILED"]);
    // The page is back at what it was, and so is the thread: the button works, and nothing is taken away.
    assert_eq!(title(&tab), "Monday: soup");
    let events = tab.run(tab.pressing("plan", "done")).await.unwrap();
    assert!(refused(&events).is_empty() && taken_away(&events).is_empty());
    assert_eq!(title(&tab), "Monday: soup");
    assert!(app.log().is_empty());

    *app.answers.lock().unwrap() = vec![new_plan(false)];
    say(&mut tab, "plan").await;
    assert_eq!(title(&tab), "Tuesday: stew");
}

#[tokio::test]
async fn a_surface_that_the_thread_does_not_know_leaves_the_page_with_the_first_press_on_it() {
    // The store fails after the plan was sent, so the page has a plan and the thread has none.
    let store = Arc::new(Faulty::default());
    let server = Server::start(Shop::default(), Arc::clone(&store) as Arc<dyn ThreadStore>);
    let app = server.talk.app();
    let mut tab = server.tab("ann", "week").await;
    app.no_end.store(true, Ordering::Relaxed);
    let breaks = async {
        app.shown.pass().await;
        store.no_save.store(true, Ordering::Relaxed);
        app.go_on.open();
    };
    let request = tab.saying("plan");
    let (events, ()) = tokio::join!(tab.run(request), breaks);
    assert_eq!(
        run_error(&events.unwrap()).as_deref(),
        Some("THREAD_NOT_SAVED")
    );
    store.no_save.store(false, Ordering::Relaxed);
    app.no_end.store(false, Ordering::Relaxed);
    app.log();
    let press_on_the_plan = async |tab: &mut SurfacePage| {
        assert_eq!(title(tab), "Monday: soup");
        let events = tab.run(tab.pressing("plan", "done")).await.unwrap();
        assert_eq!(refused(&events), ["PRESS_REFUSED"]);
        assert!(!told_not_finished(&events));
        assert_eq!(taken_away(&events), ["plan"]);
        // The screen's own surface is not known either in the second case below, and stays all the same.
        assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["orders"]);
        assert_eq!(app.codes(), ["PRESS_REFUSED"]);
    };
    press_on_the_plan(&mut tab).await;

    // The thread is deleted while a tab is open, and the next document makes it again.
    say(&mut tab, "plan").await;
    let id = ThreadId::of(&visitor("ann"), "week");
    store.delete("ann", id.as_str()).await.unwrap();
    server.document("ann", "week").await;
    press_on_the_plan(&mut tab).await;
    let events = add(&mut tab, "Milk").await;
    assert!(refused(&events).is_empty());
    assert_eq!(rows(&tab), ["Milk"]);
}

#[tokio::test]
async fn a_page_that_was_loaded_again_in_the_middle_of_a_drawing_hears_that_it_was_not_finished() {
    let server = shop();
    let app = server.talk.app();
    let mut tab = server.tab("ann", "week").await;
    say(&mut tab, "Milk").await;
    app.leaves_a_half.store(true, Ordering::Relaxed);
    let request = tab.saying("plan");
    tokio::select! {
        ended = tab.run(request) => panic!("the plan is never finished: {ended:?}"),
        () = app.shown.pass() => {}
    }
    // The page that comes next, as soon as the server has seen that the first one is gone.
    let mut loaded = server.tab("ann", "week").await;
    let mut tries = 0;
    while let Err(busy) = loaded.reload().await {
        assert_eq!(busy.code, "THREAD_BUSY");
        tries += 1;
        assert!(tries < 500, "the run does not end");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(loaded.surface_ids().any(|id| id == "plan"));
    let events = paint(&mut loaded).await;
    assert_eq!(taken_away(&events), ["plan"]);
    assert!(told_not_finished(&events) && refused(&events).is_empty());
    assert_eq!(rows(&loaded), ["Milk"]);
    // It is said once.
    assert!(!told_not_finished(&paint(&mut loaded).await));

    // Where the next request is for something else, that is done, and the person hears of the plan all the same.
    let request = loaded.saying("plan");
    tokio::select! {
        ended = loaded.run(request) => panic!("the plan is never finished: {ended:?}"),
        () = app.shown.pass() => {}
    }
    let mut other = server.tab("ann", "week").await;
    let events = say_when_free(&mut other, "Eggs").await;
    assert!(told_not_finished(&events) && refused(&events).is_empty());
    assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
    assert_eq!(other.surface_ids().collect::<Vec<_>>(), ["orders"]);
    assert_eq!(rows(&other), ["Milk", "Eggs"]);
    assert!(!told_not_finished(&add(&mut other, "Tea").await));

    // Where the person asks for the plan again and gets it, whole, there is nothing to tell: neither then nor later. The
    // same where the screen makes it. A model that fails leaves nothing of it, and then the person hears.
    for (words, answers, is_told) in [
        ("plan", vec![], false),
        ("a plan by hand", vec![], false),
        ("plan, if you can", vec![new_plan(true); 3], true),
    ] {
        app.leaves_a_half.store(true, Ordering::Relaxed);
        let mut tab = server.tab("ann", words).await;
        let request = tab.saying("plan");
        tokio::select! {
            ended = tab.run(request) => panic!("the plan is never finished: {ended:?}"),
            () = app.shown.pass() => {}
        }
        app.leaves_a_half.store(false, Ordering::Relaxed);
        *app.answers.lock().unwrap() = answers;
        let mut again = server.tab("ann", words).await;
        let events = say_when_free(&mut again, words).await;
        assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED", "{words}");
        // The half has gone all the same. A model that fails takes away what it wrote as well.
        assert_eq!(taken_away(&events)[0], "plan", "{words}");
        assert_eq!(told_not_finished(&events), is_told, "{words}");
        assert_eq!(again.surface_ids().any(|id| id == "plan"), !is_told);
        assert!(!told_not_finished(&paint(&mut again).await), "{words}");
    }
}

/// The messages that a run named as never finished, and how often it said so.
fn half_said(events: &[Event]) -> Vec<Value> {
    let told = events.iter().filter_map(|event| match event {
        Event::Custom(event) if event.name == NOT_FINISHED => Some(event.value.clone()),
        _ => None,
    });
    told.collect()
}

#[tokio::test]
async fn a_page_that_was_loaded_again_in_the_middle_of_words_hears_once_that_the_rest_is_missing() {
    let server = shop();
    let app = server.talk.app();
    let begin = async |tab: &mut SurfacePage| {
        let request = tab.saying("a long story");
        let id = format!("{}/story", request.run_id);
        tokio::select! {
            ended = tab.run(request) => panic!("the story is never finished: {ended:?}"),
            () = app.shown.pass() => {}
        }
        // As a page of before reads it: it takes away what `surfaces` names, and there is nothing.
        json!({ "version": 1, "surfaces": [], "messages": [id] })
    };
    let when_free = async |tab: &mut SurfacePage| loop {
        match tab.reload().await {
            Ok(events) => return events,
            Err(busy) => assert_eq!(busy.code, "THREAD_BUSY"),
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    };

    // By the page that is loaded again: its document says that there is more, the thread has the half sentence, and the
    // request for the screen tells of it.
    let mut tab = server.tab("ann", "week").await;
    let told = begin(&mut tab).await;
    let mut loaded = server.tab("ann", "week").await;
    let thread = when_free(&mut loaded).await;
    assert!(json!(thread).to_string().contains("Once upon a ti"));
    assert!(
        half_said(&thread).is_empty(),
        "a replay runs nothing and saves nothing"
    );
    assert_eq!(half_said(&paint(&mut loaded).await), [told]);
    // It is said once, on this page and on every other.
    for page in [&mut loaded, &mut server.tab("ann", "week").await] {
        assert!(half_said(&paint(page).await).is_empty());
        assert!(half_said(&add(page, "Milk").await).is_empty());
    }

    // By another tab that has the talk, with the next answer, which brings it the half sentence too: what was asked for is
    // done all the same.
    let mut other = server.tab("ann", "week").await;
    when_free(&mut other).await;
    let told = begin(&mut loaded).await;
    let events = say_when_free(&mut other, "Eggs").await;
    assert!(json!(events).to_string().contains("Once upon a ti"));
    assert_eq!(half_said(&events), [told]);
    assert!(refused(&events).is_empty() && rows(&other).contains(&"Eggs".to_owned()));
    assert!(half_said(&paint(&mut other).await).is_empty());

    // By a run that goes the same way, it was not told yet, and both wait for the next one.
    let first = begin(&mut other).await;
    let mut third = server.tab("ann", "week").await;
    when_free(&mut third).await;
    let second = begin(&mut third).await;
    let mut last = server.tab("ann", "week").await;
    when_free(&mut last).await;
    let ids = [&first["messages"][0], &second["messages"][0]];
    let events = paint(&mut last).await;
    assert_eq!(
        half_said(&events),
        [json!({ "version": 1, "surfaces": [], "messages": ids })]
    );

    // Nothing is said after an answer that was whole.
    say(&mut last, "hello").await;
    let mut whole = server.tab("ann", "week").await;
    when_free(&mut whole).await;
    assert!(half_said(&paint(&mut whole).await).is_empty());
}

#[tokio::test]
async fn a_page_that_does_not_show_what_broke_off_is_not_told_of_it_and_the_next_one_that_does_is()
{
    let server = shop();
    let app = server.talk.app();
    let untold = async || {
        let thread = server.stored("ann", "week").await.expect("a thread");
        thread.kept("forma.conversation.untold").cloned()
    };
    let (mut first, mut second) = (
        server.tab("ann", "week").await,
        server.tab("ann", "week").await,
    );
    let begin = async |tab: &mut SurfacePage| {
        let request = tab.saying("a long story");
        let id = format!("{}/story", request.run_id);
        tokio::select! {
            ended = tab.run(request) => panic!("the story is never finished: {ended:?}"),
            () = app.shown.pass() => {}
        }
        id
    };
    let half = begin(&mut first).await;

    // A tab that was opened before the first words has none of them, and its answers bring none.
    for words in ["Milk", "Eggs"] {
        let events = say_when_free(&mut second, words).await;
        assert!(half_said(&events).is_empty(), "{words}");
        assert!(!json!(events).to_string().contains("Once upon a ti"));
        assert_eq!(untold().await, Some(json!([half])), "{words}");
    }
    assert!(half_said(&add(&mut second, "Tea").await).is_empty());

    // Its own answer breaks off too. A page that is loaded then shows both, and is told of both, in their order.
    let own = begin(&mut second).await;
    let mut loaded = server.tab("ann", "week").await;
    while let Err(busy) = loaded.reload().await {
        assert_eq!(busy.code, "THREAD_BUSY");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(
        half_said(&paint(&mut loaded).await),
        [json!({ "version": 1, "surfaces": [], "messages": [half, own] })]
    );
    assert_eq!(untold().await, None);
    assert!(half_said(&say(&mut loaded, "hello").await).is_empty());

    // It waits for as long as the thread has the message, and no longer: a thread keeps 200.
    let mut third = server.tab("ann", "month").await;
    let mut fourth = server.tab("ann", "month").await;
    begin(&mut third).await;
    let kept = async || {
        let thread = server.stored("ann", "month").await.expect("a thread");
        thread.kept("forma.conversation.untold").is_some()
    };
    say_when_free(&mut fourth, "hello").await;
    assert!(kept().await);
    for _ in 0..101 {
        say(&mut fourth, "hello").await;
    }
    assert!(!kept().await);
}

#[tokio::test]
async fn a_press_on_a_surface_that_was_never_finished_is_told_as_that_and_not_as_a_page_that_is_out_of_date(
) {
    let server = shop();
    let app = server.talk.app();
    let mut tab = server.tab("ann", "week").await;
    app.leaves_a_half.store(true, Ordering::Relaxed);
    let request = tab.saying("plan");
    tokio::select! {
        ended = tab.run(request) => panic!("the plan is never finished: {ended:?}"),
        () = app.shown.pass() => {}
    }
    app.leaves_a_half.store(false, Ordering::Relaxed);
    let mut loaded = server.tab("ann", "week").await;
    let mut tries = 0;
    while let Err(busy) = loaded.reload().await {
        assert_eq!(busy.code, "THREAD_BUSY");
        tries += 1;
        assert!(tries < 500, "the run does not end");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    // The button has come to the page, and to nobody's record of what can be pressed.
    let mut press = loaded.pressing("orders", "add");
    let action = &mut press.forwarded_props.as_mut().unwrap()["a2uiAction"]["userAction"];
    for (member, value) in [
        ("surfaceId", "plan"),
        ("sourceComponentId", "done"),
        ("name", "plan_done"),
    ] {
        action[member] = json!(value);
    }
    let events = loaded.run(press).await.expect("a run");
    // The surface has gone with the button, so that the page was out of date would be the wrong word.
    assert_eq!(taken_away(&events), ["plan"]);
    assert!(told_not_finished(&events) && refused(&events).is_empty());
    // The log has the press all the same.
    assert!(app.log().iter().any(|line| line.contains("PRESS_REFUSED")));
}

#[tokio::test]
async fn a_tab_that_missed_the_run_in_which_a_model_wrote_a_surface_gets_it_with_its_next_press() {
    let server = shop();
    let mut tab = server.tab("ann", "week").await;
    paint(&mut tab).await;
    let mut older = server.tab("ann", "week").await;
    paint(&mut older).await;
    // With the button, so that no word is said which would tell the older tab that it is behind.
    tab.run(tab.pressing("orders", "plan")).await.unwrap();
    assert_eq!(older.surface_ids().collect::<Vec<_>>(), ["orders"]);
    add(&mut older, "Milk").await;
    assert_eq!(rows(&older), ["Milk"]);
    assert_eq!(title(&older), "Monday: soup");
    // What it has now can be used, and is not sent a second time to a page that follows.
    let events = add(&mut older, "Eggs").await;
    assert!(!json!(events).to_string().contains("Monday: soup"));
    let events = older.run(older.pressing("plan", "done")).await.unwrap();
    assert!(refused(&events).is_empty());
    assert!(server.talk.app().log().is_empty());
}

#[tokio::test]
async fn a_tab_that_was_only_asked_again_gets_the_surface_that_it_lacks_with_its_answer() {
    let server = shop();
    let mut tab = server.tab("ann", "week").await;
    paint(&mut tab).await;
    let mut other = server.tab("ann", "week").await;
    paint(&mut other).await;
    tab.run(tab.pressing("orders", "plan")).await.unwrap();
    say(&mut tab, "clear the list").await;

    // The other tab knows of neither. Its sentence brings the question, and no word of the plan. Twice, because the
    // second time it names the run that asked it.
    for _ in 0..2 {
        let events = say(&mut other, "hello").await;
        assert_eq!(kinds(&events), ["RUN_STARTED", "RUN_FINISHED"]);
        let Some(Event::RunFinished(end)) = events.last() else {
            panic!("{events:?}")
        };
        let forma = &end.metadata.as_ref().expect("a mark")["forma"];
        assert_eq!(forma, &json!({ "askedAgain": { "version": 1 } }));
    }
    assert_eq!(other.surface_ids().collect::<Vec<_>>(), ["orders"]);
    let answer = other.answering(&ResumeEntryStatus::Cancelled, None);
    other.run(answer).await.unwrap();
    assert_eq!(title(&other), "Monday: soup");
    let events = other.run(other.pressing("plan", "done")).await.unwrap();
    assert!(refused(&events).is_empty());

    // A page that has all of the thread is asked again too, and has it still.
    say(&mut other, "clear the list").await;
    say(&mut other, "hello").await;
    let answer = other.answering(&ResumeEntryStatus::Cancelled, None);
    let events = other.run(answer).await.unwrap();
    assert!(!json!(events).to_string().contains("Monday: soup"));
    assert!(server.talk.app().log().is_empty());
}

/// A plan with a field for a note of the person.
fn plan_with_a_note() -> String {
    json!({
        "components": [
            { "id": "root", "component": "Column", "children": ["title", "note", "done"] },
            { "id": "title", "component": "Text", "text": "Monday: soup" },
            { "id": "note", "component": "TextField", "label": "Note", "value": { "@path": "/note" } },
            { "id": "done", "component": "Button", "child": "done_label", "action": { "event": { "name": "plan_done" } } },
            { "id": "done_label", "component": "Text", "text": "Done" },
        ],
        "dataModel": { "note": "" },
    })
    .to_string()
}

#[tokio::test]
async fn what_a_person_typed_into_a_surface_of_a_model_survives_a_run_that_failed_and_one_of_another_tab(
) {
    for returns in [false, true] {
        let server = shop();
        let app = server.talk.app();
        app.plan_returns.store(returns, Ordering::Relaxed);
        *app.answers.lock().unwrap() = vec![plan_with_a_note()];
        let mut tab = server.tab("ann", "week").await;
        say(&mut tab, "plan").await;
        assert_eq!(tab.surface("plan").sends_data_model(), returns);
        let note = |tab: &SurfacePage| tab.surface("plan").data()["note"].clone();

        // After a run that failed the page names none, so it is sent everything.
        tab.write("plan", "/note", "typed by ann");
        let events = say(&mut tab, "fail").await;
        assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
        let events = add(&mut tab, "Milk").await;
        assert!(json!(events).to_string().contains("Monday: soup"));
        assert_eq!(note(&tab), "typed by ann", "returns: {returns}");

        // Another tab has a run, which does not touch the plan.
        let mut other = server.tab("ann", "week").await;
        other.reload().await.unwrap();
        add(&mut other, "Eggs").await;
        add(&mut tab, "Tea").await;
        assert_eq!(rows(&tab), ["Milk", "Eggs", "Tea"]);
        assert_eq!(note(&tab), "typed by ann", "returns: {returns}");

        // It draws the plan anew. An older tab gets that plan, and nothing of the old one is written over it.
        *app.answers.lock().unwrap() = vec![new_plan(false)];
        let events = say(&mut other, "plan").await;
        assert_eq!(run_error(&events), None, "{:?}", app.log());
        add(&mut tab, "Jam").await;
        assert_eq!(title(&tab), "Tuesday: stew");
        assert_eq!(tab.surface("plan").data(), other.surface("plan").data());
    }
}

/// FORMA-666: a second tab that is sent the thread at the head of its run, and one that asks for the thread, keep what
/// a person typed into a surface that the thread still has as the tab has it. A page that is loaded again is a new
/// page. `packages/a2ui/e2e/second-tab.spec.ts` has the same in a browser.
#[tokio::test]
async fn a_second_tab_with_a_field_half_filled_in_keeps_it_when_the_thread_comes_with_the_same_surface(
) {
    let server = shop();
    let app = server.talk.app();
    *app.answers.lock().unwrap() = vec![plan_with_a_note()];
    let mut first = server.tab("ann", "week").await;
    say(&mut first, "plan").await;
    let mut second = server.tab("ann", "week").await;
    second.reload().await.unwrap();
    let note = |tab: &SurfacePage| tab.surface("plan").data()["note"].clone();
    // The plan does not return its data, so only the page has what is typed into it.
    assert!(!second.surface("plan").sends_data_model());
    second.write("plan", "/note", "half a sen");

    // The first tab says something, so the thread has words that the second one lacks.
    say(&mut first, "Milk").await;
    let carries_the_plan = |events: &[Event]| {
        let sent = json!(events);
        let snapshots = sent.as_array().unwrap().iter();
        let mut activities = snapshots
            .filter(|event| event["type"] == "MESSAGES_SNAPSHOT")
            .flat_map(|event| event["messages"].as_array().unwrap().clone());
        activities.any(|message| message["id"] == "a2ui-surface-plan")
    };
    // Its next run begins with the thread, and the plan is in it as it was.
    let events = say(&mut second, "Tea").await;
    assert!(carries_the_plan(&events), "{:?}", kinds(&events));
    assert_eq!(rows(&second), ["Milk", "Tea"]);
    assert_eq!(note(&second), "half a sen");
    assert_eq!(title(&second), "Monday: soup");

    // It asks for its thread alone, as a page does that stayed open.
    say(&mut first, "Jam").await;
    let mut replay = second.request();
    replay.forwarded_props = Some(json!({ "forma": { "replay": { "version": 1 } } }));
    let events = second.run(replay).await.unwrap();
    assert!(carries_the_plan(&events), "{:?}", kinds(&events));
    assert_eq!(rows(&second), ["Milk", "Tea", "Jam"]);
    assert_eq!(note(&second), "half a sen");

    // The other tab has the plan drawn anew: that plan comes, and what was typed into the old one goes with it.
    *app.answers.lock().unwrap() = vec![new_plan(false)];
    say(&mut first, "plan").await;
    say(&mut second, "Salt").await;
    assert_eq!(title(&second), "Tuesday: stew");
    assert_eq!(second.surface("plan").data(), first.surface("plan").data());

    // A page that is loaded again is a new page, with nothing that anybody typed.
    second.write("orders", "/draft", "half a wo");
    second.reload().await.unwrap();
    assert_eq!(second.surface("orders").data()["draft"], "");
    assert_eq!(app.log(), Vec::<String>::new());
}

/// FORMA-664: what a run keeps under one name has a cap, and a conversation ends such a run as any that failed.
#[tokio::test]
async fn a_run_that_keeps_more_under_one_name_than_a_thread_keeps_ends_with_its_code_and_the_log_names_the_name(
) {
    let server = Server::start(Notes::default(), Arc::new(MemoryThreadStore::new()));
    let mut ann = server.tab("ann", "notes").await;
    paint(&mut ann).await;
    add(&mut ann, "Tea").await;
    let before = server.stored("ann", "notes").await.unwrap();

    let events = say(&mut ann, "keep too much").await;
    assert_eq!(run_error(&events).as_deref(), Some("KEPT_TOO_LARGE"));
    assert_eq!(ann.failed(), Some("KEPT_TOO_LARGE"));
    // Nothing of that run went to the page, and the log says which name it was.
    assert_eq!(kinds(&events)[1..], ["RUN_ERROR"], "{:?}", kinds(&events));
    let log = std::mem::take(&mut *server.talk.app().log.lock().unwrap());
    let [line] = &log[..] else {
        panic!("one line, and not {log:?}")
    };
    assert!(
        line.starts_with("REPLY_FAILED in the thread notes.") && line.contains("`notes.index`"),
        "{line}"
    );
    // The thread has the words that the page brought, and of the run nothing: no name, and the offers as they were.
    let after = server.stored("ann", "notes").await.unwrap();
    assert_eq!(after.kept("notes.index"), None);
    assert_eq!(after.kept("forma.a2ui"), before.kept("forma.a2ui"));
    assert!(after.is_cut());
    // The next run has the page and the thread at one again.
    let events = say(&mut ann, "hello").await;
    assert_eq!(run_error(&events), None);
    assert_eq!(rows(&ann), ["ann: Tea"]);
    assert!(!server.stored("ann", "notes").await.unwrap().is_cut());
}

/// A kiosk that sends an order once it was allowed, and keeps its own record of what it sent, by the id of the
/// question.
#[derive(Default)]
struct Kiosk {
    sent: Mutex<Vec<String>>,
    /// What `turn.answers()` gave to each reply: the id of the question, and whether the thread waited for the answer.
    answers: Mutex<Vec<String>>,
    /// The run fails before the order is sent, or after it, and in both cases before `show`.
    fails: Mutex<Option<&'static str>>,
}

impl Conversation for Kiosk {
    type Owner = Visitor;
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let sent = self.sent.lock().unwrap().clone();
        let draft = showing.entered.text("orders", "draft");
        Ok(list_surface(&sent, draft, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if turn.said() == Some("order") {
            turn.ask([Interrupt {
                id: format!("{}/order", turn.input.run_id()),
                reason: "approval".to_owned(),
                message: Some("Send the order?".to_owned()),
                ..Interrupt::default()
            }]);
        }
        let waited_for = turn.input.answers().len();
        let fails = *self.fails.lock().unwrap();
        let answers: Vec<_> = turn.answers().into_iter().cloned().collect();
        for (at, answer) in answers.iter().enumerate() {
            let id = answer.interrupt.id.clone();
            let kind = if at < waited_for { "first" } else { "again" };
            self.answers.lock().unwrap().push(format!("{kind} {id}"));
            if answer.entry.status != ResumeEntryStatus::Resolved {
                continue;
            }
            if fails == Some("before") {
                return Err(Failed::other("the shop does not answer"));
            }
            // The thread cannot say whether the order went out. The record of the application can.
            let mut sent = self.sent.lock().unwrap();
            if !sent.contains(&id) {
                sent.push(id);
            }
            drop(sent);
            if fails == Some("after") {
                return Err(Failed::other("the printer has no paper"));
            }
        }
        turn.show().await
    }

    fn failed(&self, _: &Failure<'_>) {}
}

/// FORMA-666, D83: an answer is taken when its run begins, also when that run fails before anything was shown. The
/// page sends it again, `Turn::answers` gives it again with the question as the server kept it, and the application
/// looks at its own record.
#[tokio::test]
async fn an_answer_is_taken_by_a_run_that_fails_before_show_and_the_same_answer_again_is_in_answers(
) {
    for fails in ["before", "after"] {
        let server = Server::start(Kiosk::default(), Arc::new(MemoryThreadStore::new()));
        let app = server.talk.app();
        let mut tab = server.tab("ann", "kiosk").await;
        paint(&mut tab).await;
        tab.write("orders", "/draft", "half a wo");
        say(&mut tab, "order").await;
        let [question] = tab.questions() else {
            panic!("one question")
        };
        let id = question.id.clone();
        let yes = tab.answering(&ResumeEntryStatus::Resolved, None);

        // The run that takes the yes fails before `show`: before the order went out, or after it.
        *app.fails.lock().unwrap() = Some(fails);
        let events = tab.run(yes.clone()).await.unwrap();
        assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
        assert_eq!(tab.failed(), Some("REPLY_FAILED"));
        let done = usize::from(fails == "after");
        assert_eq!(app.sent.lock().unwrap().len(), done, "{fails}");
        // The thread took the answer all the same: it asks nothing any more.
        let thread = server.stored("ann", "kiosk").await.unwrap();
        assert!(thread.interrupts().is_empty(), "{fails}");
        // The page has what it had: the question, and what the person typed.
        assert_eq!(tab.questions().len(), 1);
        assert_eq!(tab.surface("orders").data()["draft"], "half a wo");

        // The person sends the same answer again. The thread does not wait for it, and `answers()` has it, with the
        // question as the server kept it.
        *app.fails.lock().unwrap() = None;
        let again = tab.answering(&ResumeEntryStatus::Resolved, None);
        assert_eq!(again.resume, yes.resume);
        let events = tab.run(again).await.unwrap();
        assert_eq!(run_error(&events), None, "{fails}");
        assert_eq!(
            *app.answers.lock().unwrap(),
            [format!("first {id}"), format!("again {id}")],
            "{fails}"
        );
        // The order went out once, whichever run sent it, and the page shows it.
        let once = std::slice::from_ref(&id);
        assert_eq!(*app.sent.lock().unwrap(), once, "{fails}");
        assert_eq!(rows(&tab), once);
        assert!(tab.questions().is_empty());
        assert_eq!(tab.surface("orders").data()["draft"], "half a wo");

        // A tab that never heard of either run sends it a third time, and nothing goes out twice.
        let mut late = tab.request();
        late.resume.clone_from(&yes.resume);
        tab.run(late).await.unwrap();
        assert_eq!(*app.sent.lock().unwrap(), once, "{fails}");
        assert_eq!(app.answers.lock().unwrap().len(), 3);
    }
}

/// An application with a table for each list of each person. Its conversation remembers nothing.
#[derive(Default)]
struct Lists(Mutex<BTreeMap<(String, String), Vec<String>>>);

impl Conversation for Lists {
    type Owner = Visitor;
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let list = (showing.owner.0.clone(), showing.thread.to_owned());
        let rows = self.0.lock().unwrap().get(&list).cloned();
        Ok(list_surface(&rows.unwrap_or_default(), "", showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let list = (turn.owner.0.clone(), turn.thread().to_owned());
        let said = turn.said().map(str::to_owned);
        self.0.lock().unwrap().entry(list).or_default().extend(said);
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        panic!("{failure}");
    }
}

#[tokio::test]
async fn an_application_reads_its_database_by_the_name_of_the_thread() {
    let server = Server::start(Lists::default(), Arc::new(MemoryThreadStore::new()));
    // The second name is in the id as a digest alone.
    let lists = [("list-42", "Milk"), ("Für die Küche / 7", "Salt")];
    for (name, item) in lists {
        let mut tab = server.tab("ann", name).await;
        say(&mut tab, item).await;
        assert_eq!(rows(&tab), [item], "{name}");
    }
    for (name, item) in lists {
        let html = server.document("ann", name).await;
        let shown = lists.map(|(_, each)| html.contains(&format!(">{each}<")));
        assert_eq!(shown, lists.map(|(_, each)| each == item), "{name}: {html}");
        let mut tab = server.tab("ann", name).await;
        paint(&mut tab).await;
        assert_eq!(rows(&tab), [item], "{name}");
    }
    assert!(!server.document("bob", "list-42").await.contains("Milk"));
}

/// One picture, which is not on the application's own origin.
struct Album;

impl Conversation for Album {
    type Owner = Visitor;
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let picture =
            json!({ "url": "https://pictures.example/lake.png", "description": "A lake" });
        let mut surface = Surface::new("album", showing.catalogs)?;
        surface.component("root", "Image", picture)?;
        Ok(surface.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        panic!("{failure}");
    }
}

#[tokio::test]
async fn a_document_shows_pictures_of_the_origins_that_the_setup_names_and_says_them_and_the_time_zone(
) {
    let page = orders();
    let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
    let both: &[&str] = &[ORIGIN, "https://pictures.example"];
    let document = async |media_origins, time_zone| {
        let setup = Setup {
            catalogs: &[CATALOG],
            manifest: &manifest,
            file: &file,
            page: &|ctx| Ok(page.render(&Orders {}, ctx)?),
            places: &["orders"],
            origin: ORIGIN,
            path: "/orders",
            label: "Assistant",
            locale: "en",
            endpoint: RunEndpoint::new(Arc::new(MemoryThreadStore::new()) as Arc<dyn ThreadStore>),
            options: Options {
                media_origins,
                time_zone,
                ..Options::default()
            },
        };
        let talk = Conversations::new(Album, setup).expect("it starts");
        let ctx = talk.serve(&visitor("ann"), "album", RenderCtx::new()).await;
        let response = page.render(&Orders {}, &ctx).expect("a page");
        response.into_parts_unchecked().html
    };
    let picture = r#"src="https://pictures.example/lake.png""#;

    let html = document(Some(both), Some("Europe/Berlin")).await;
    assert!(html.contains(picture), "{html}");
    // The page compares what it says itself with these.
    assert!(html.contains(r#""mediaOrigins":["https://app.example","https://pictures.example"]"#));
    assert!(html.contains(r#""timeZone":"Europe/Berlin""#));

    let html = document(None, None).await;
    assert!(!html.contains(picture), "{html}");
    assert!(html.contains(r#""mediaOrigins":["https://app.example"]"#));
    assert!(!html.contains("timeZone"), "{html}");
}

#[tokio::test]
async fn each_surface_of_a_document_has_the_label_that_the_setup_gives_it_by_its_id() {
    let page = orders();
    let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
    // Two surfaces: the list, and a plan beside it.
    let store = Arc::new(MemoryThreadStore::new());
    let state = json!({ "state": { "items": ["Milk"], "notes": "a plan by hand" } });
    let thread: Thread = serde_json::from_value(state).unwrap();
    let id = ThreadId::of(&visitor("ann"), "week");
    store.save("ann", id.as_str(), None, &thread).await.unwrap();
    let setup = Setup {
        catalogs: &[CATALOG],
        manifest: &manifest,
        file: &file,
        page: &|ctx| Ok(page.render(&Orders {}, ctx)?),
        places: &["orders"],
        origin: ORIGIN,
        path: "/orders",
        label: "Assistant",
        locale: "en",
        endpoint: RunEndpoint::new(store as Arc<dyn ThreadStore>),
        options: Options {
            label_of: Some(|id| (id == "plan").then(|| "Ann's <plan>".to_owned())),
            ..Options::default()
        },
    };
    let talk = Conversations::new(Shop::default(), setup).expect("it starts");
    let ctx = talk.serve(&visitor("ann"), "week", RenderCtx::new()).await;
    let response = page.render(&Orders {}, &ctx).expect("a page");
    let html = response.into_parts_unchecked().html;
    for frame in [
        r#"data-a2ui-surface="orders" aria-label="Assistant"><p class="a2ui-surface-label">Assistant</p>"#,
        r#"data-a2ui-surface="plan" aria-label="Ann's &lt;plan&gt;"><p class="a2ui-surface-label">Ann's &lt;plan&gt;</p>"#,
    ] {
        assert!(html.contains(frame), "{frame}\n{html}");
    }
    // The label of the page's script stays the one for all.
    assert!(html.contains(r#" data-label="Assistant""#), "{html}");
}

#[tokio::test]
async fn a_server_writes_the_signs_of_a_text_for_a_page_that_shows_them() {
    let page = orders();
    let manifest = assets::asset::<Built>("manifest.json").expect("the manifest");
    let document = async |plain| {
        let store = Arc::new(MemoryThreadStore::new());
        let thread = json!({ "state": { "items": ["Milk and **eggs**"] } });
        let thread: Thread = serde_json::from_value(thread).unwrap();
        let id = ThreadId::of(&visitor("ann"), "week");
        store.save("ann", id.as_str(), None, &thread).await.unwrap();
        let setup = Setup {
            catalogs: &[CATALOG],
            manifest: &manifest,
            file: &file,
            page: &|ctx| Ok(page.render(&Orders {}, ctx)?),
            places: &["orders"],
            origin: ORIGIN,
            path: "/orders",
            label: "Assistant",
            locale: "en",
            endpoint: RunEndpoint::new(store as Arc<dyn ThreadStore>),
            options: Options {
                plain,
                ..Options::default()
            },
        };
        let talk = Conversations::new(Shop::default(), setup).expect("it starts");
        let ctx = talk.serve(&visitor("ann"), "week", RenderCtx::new()).await;
        let response = page.render(&Orders {}, &ctx).expect("a page");
        response.into_parts_unchecked().html
    };
    let (elements, signs) = ("Milk and <strong>eggs</strong>", ">Milk and **eggs**<");
    let html = document(&[]).await;
    assert!(html.contains(elements) && !html.contains(signs), "{html}");
    // A name that no catalog has is none of ours, and stops nothing.
    let html = document(&["Text", "Note"]).await;
    assert!(html.contains(signs) && !html.contains(elements), "{html}");
}

/// The build of an application with a catalog of its own, which brings the Basic Catalog with it.
#[derive(Embed)]
#[folder = "../forma-server/tests/fixtures/catalog-views/"]
struct Reports;

#[tokio::test]
async fn a_page_may_name_its_catalogs_in_another_order_than_the_server() {
    let page = orders();
    let manifest = assets::asset::<Reports>("manifest.json").expect("the manifest");
    let reports =
        assets::asset::<Reports>("catalogs/reports/v1/catalog.json").expect("the document");
    let setup = Setup {
        catalogs: &[CATALOG, &reports],
        manifest: &manifest,
        file: &|name| assets::asset_bytes::<Reports>(name).map(|bytes| bytes.to_vec()),
        page: &|ctx| Ok(page.render(&Orders {}, ctx)?),
        places: &["orders"],
        origin: ORIGIN,
        path: "/orders",
        label: "Assistant",
        locale: "en",
        endpoint: RunEndpoint::new(Arc::new(MemoryThreadStore::new()) as Arc<dyn ThreadStore>),
        options: Options::default(),
    };
    let talk = Conversations::new(Shop::default(), setup).expect("it starts");
    let id = talk.open(&visitor("ann"), "week").await;
    for its_own in [[0, 1], [1, 0]] {
        let router = Router::new().route("/agent", talk.agent());
        let tab = TestPage::new(router, "/agent").header("x-visitor", "ann");
        let catalogs = its_own.map(|at| Arc::clone(&talk.catalogs()[at]));
        let mut tab = SurfacePage::new(tab.on_thread(id.as_str()).naming_runs(), catalogs.into());
        let events = paint(&mut tab).await;
        assert_eq!(
            kinds(&events).last().unwrap(),
            "RUN_FINISHED",
            "{its_own:?}"
        );
        add(&mut tab, "Milk").await;
        assert!(rows(&tab).contains(&"Milk".to_owned()));
    }
    assert!(talk.app().log().is_empty());
}

/// Three surfaces that say how often something was done, for FORMA-647. What is to be done comes with a press, in the
/// data of the surface, so a run says no words and another tab sees nothing of it.
#[derive(Default)]
struct Desk {
    /// What a surface shows and no thread holds, as a row of a database.
    outside: AtomicUsize,
    log: Mutex<Vec<String>>,
    /// The agent is at work, and the page leaves before it has an answer.
    at_work: Gate,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Done {
    left: usize,
    right: usize,
    /// No surface shows it.
    hidden: usize,
    has_third: bool,
    is_huge: bool,
}

impl Desk {
    fn surface(
        id: &str,
        done: usize,
        outside: usize,
        typed: [&str; 2],
        catalogs: &[Arc<Catalog>],
    ) -> Result<Surface, Failed> {
        // Each third time it has one component more, so what changes is not the data alone.
        let (children, more): (&[&str], _) = match done % 3 {
            2 => (&["title", "note", "go", "more"], true),
            _ => (&["title", "note", "go"], false),
        };
        let go = json!({ "event": { "name": "go", "context": { "what": { "@path": "/what" } } } });
        let mut surface = Surface::new(id, catalogs)?;
        surface
            .component("root", "Column", json!({ "children": children }))?
            .component("title", "Text", json!({ "text": { "@path": "/done" } }))?
            .component(
                "note",
                "TextField",
                json!({ "label": "Note", "value": { "@path": "/note" } }),
            )?
            .component("go", "Button", json!({ "child": "title", "action": go }))?
            .data("/done", json!(format!("{id}: {done}")))?
            .data("/outside", json!(outside))?
            .data("/note", json!(typed[0]))?
            .data("/what", json!(typed[1]))?
            .send_data_model();
        if more {
            surface.component("more", "Text", json!({ "text": format!("{done}") }))?;
        }
        Ok(surface)
    }

    fn surfaces(
        &self,
        done: &Done,
        typed: impl Fn(&str) -> [String; 2],
        catalogs: &[Arc<Catalog>],
    ) -> Result<Vec<Surface>, Failed> {
        let outside = self.outside.load(Ordering::Relaxed);
        let third = done.has_third.then_some(("third", 0, 0));
        let all = [("left", done.left, 0), ("right", done.right, outside)];
        let surfaces = all.into_iter().chain(third).map(|(id, times, outside)| {
            let [note, what] = typed(id);
            let mut surface = Self::surface(id, times, outside, [&note, &what], catalogs)?;
            if done.is_huge {
                surface.data("/huge", json!("x".repeat(1_500_000)))?;
            }
            Ok(surface)
        });
        surfaces.collect()
    }
}

impl Conversation for Desk {
    type Owner = Visitor;
    type State = Done;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let typed =
            |id: &str| ["note", "what"].map(|name| showing.entered.text(id, name).to_owned());
        let surfaces = self.surfaces(showing.state, typed, showing.catalogs)?;
        Ok(surfaces.into_iter().fold(Screen::empty(), Screen::and))
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let Some(press) = turn.pressed("go") else {
            return turn.show().await;
        };
        turn.entered.set(&press.surface_id, "what", json!(""));
        match press.text("what") {
            "left" => turn.state.left += 1,
            "right" => turn.state.right += 1,
            "both" => {
                turn.state.left += 1;
                turn.state.right += 1;
            }
            "hidden" => turn.state.hidden += 1,
            "outside" => drop(self.outside.fetch_add(1, Ordering::Relaxed)),
            "third" => turn.state.has_third = !turn.state.has_third,
            "in the middle" => {
                turn.state.left += 1;
                turn.show().await?;
                turn.state.right += 1;
                turn.state.hidden += 1;
            }
            "away and back" => {
                turn.state.has_third = false;
                turn.show().await?;
                turn.state.has_third = true;
            }
            "fail" => {
                turn.state.right += 1;
                turn.show().await?;
                return Err(Failed::other("the database is gone"));
            }
            "fail early" => return Err(Failed::other("the database does not answer")),
            "wait" => {
                self.at_work.open();
                std::future::pending::<()>().await;
            }
            "write first" => {
                // By hand, on a surface of the screen, which then says something else.
                let mut page = turn.shown();
                if page.surface("left").is_some() {
                    let message = json!({ "version": "1.0", "updateDataModel": { "surfaceId": "left", "path": "/done", "value": "by hand" } });
                    page.check(&message).unwrap();
                    turn.write("left", &page, &[message]).await?;
                    turn.written("left", &page).await?;
                }
            }
            "too much" => {
                turn.state.is_huge = true;
                let refused = turn.show().await;
                assert!(matches!(refused, Err(Failed::TooLarge)));
                return Ok(());
            }
            _ => {}
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

/// Has the agent do it, with a press on this surface.
async fn press(tab: &mut SurfacePage, surface_id: &str, what: &str) -> Vec<Event> {
    tab.write(surface_id, "/what", what);
    let events = tab.run(tab.pressing(surface_id, "go")).await;
    events.expect("a run")
}

/// The events of each surface, by its id: `paint`, or how many messages a change has.
fn brought(events: &[Event]) -> Vec<(String, String)> {
    let of = |id: &str| id.trim_start_matches("a2ui-surface-").to_owned();
    let events = events.iter().filter_map(|event| match event {
        Event::ActivitySnapshot(it) => Some((of(&it.message_id), "paint".to_owned())),
        Event::ActivityDelta(it) => Some((of(&it.message_id), it.patch.len().to_string())),
        _ => None,
    });
    events.collect()
}

fn told(list: &[(&str, &str)]) -> Vec<(String, String)> {
    let told = list
        .iter()
        .map(|(id, how)| ((*id).to_owned(), (*how).to_owned()));
    told.collect()
}

/// What a surface shows, without what a person typed.
fn seen(surface: &forma_a2ui::SurfaceState) -> Value {
    let mut data = surface.data();
    data["note"].take();
    data["what"].take();
    // A component that an update took off is still there, and nothing shows it.
    let root = surface.component("root").unwrap();
    let parts = root["children"].as_array().unwrap().iter();
    let parts = parts.map(|part| surface.component(part.as_str().unwrap()).unwrap().clone());
    json!({ "data": data, "parts": parts.collect::<Vec<Value>>() })
}

/// What a page shows.
fn picture(tab: &SurfacePage) -> BTreeMap<String, Value> {
    let ids = tab.surface_ids();
    ids.map(|id| (id.to_owned(), seen(tab.surface(id))))
        .collect()
}

/// The same of the screen for the state that the thread has.
async fn screen_of(server: &Server<Desk>) -> BTreeMap<String, Value> {
    let done: Done = serde_json::from_value(server.state("ann", "desk").await).unwrap();
    let catalogs = vec![Arc::clone(&server.catalog)];
    let nothing = |_: &str| [String::new(), String::new()];
    let surfaces = server.talk.app().surfaces(&done, nothing, &catalogs);
    let mut page = Validator::new(catalogs, forma_a2ui::ValidationConfig::outgoing());
    for surface in surfaces.unwrap() {
        page.check(&json!(surface.paint().unwrap())).unwrap();
    }
    let ids = page.surface_ids();
    ids.map(|id| (id.to_owned(), seen(page.surface(id).unwrap())))
        .collect()
}

/// FORMA-647: the page names every surface that it has as the thread has it, and each is sent what changed of it.
#[tokio::test]
async fn every_surface_of_a_screen_is_sent_what_changed_and_one_that_did_not_change_is_sent_nothing(
) {
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "desk").await;
    let all = told(&[("left", "paint"), ("right", "paint")]);
    assert_eq!(brought(&paint(&mut tab).await), all);

    tab.write("right", "/note", "half a sen");
    // Each press empties `/what` on its own surface, which is one message of the change.
    for (on, what, expected) in [
        // What was typed beside it is on the page, and goes to the thread once.
        ("left", "left", &[("left", "2"), ("right", "1")][..]),
        ("left", "right", &[("left", "1"), ("right", "1")]),
        ("right", "nothing", &[("right", "1")]),
        ("left", "hidden", &[("left", "1")]),
        ("left", "outside", &[("left", "1"), ("right", "1")]),
        // A surface that is new is painted, and takes none of the others with it.
        ("left", "third", &[("left", "1"), ("third", "paint")]),
        (
            "third",
            "both",
            &[("left", "2"), ("right", "2"), ("third", "1")],
        ),
        ("left", "in the middle", &[("left", "3"), ("right", "2")]),
        (
            "left",
            "away and back",
            &[("left", "1"), ("third", "paint"), ("third", "paint")],
        ),
        ("left", "left", &[("left", "2")]),
    ] {
        let events = press(&mut tab, on, what).await;
        assert_eq!(brought(&events), told(expected), "{what} on {on}");
        assert_eq!(picture(&tab), screen_of(&server).await, "{what} on {on}");
        assert_eq!(tab.surface("right").data()["note"], "half a sen");
    }
    // The thread has what the page has: a page that gets all of it from there shows the same.
    let mut loaded = server.tab("ann", "desk").await;
    loaded.reload().await.unwrap();
    assert_eq!(picture(&loaded), picture(&tab));
    assert_eq!(loaded.surface("right").data()["note"], "half a sen");
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

/// FORMA-689: what was typed into the surface that was used is in the thread's own record of it, so a page that is loaded
/// again shows it. The page that has it is sent nothing for it.
#[tokio::test]
async fn what_a_person_typed_into_the_surface_that_they_used_is_there_when_the_page_is_loaded_again(
) {
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "desk").await;
    paint(&mut tab).await;
    let typed = |tab: &SurfacePage| {
        let of = |id: &str| tab.surface(id).data();
        ["left", "right"].map(|id| (of(id)["note"].clone(), of(id)["what"].clone()))
    };
    tab.write("left", "/note", "Ada");
    press(&mut tab, "right", "x").await;
    tab.write("left", "/note", "Bob");
    let events = press(&mut tab, "left", "x").await;
    // One message for the field that the screen empties, which goes before what was typed there. None for the other.
    assert_eq!(brought(&events), told(&[("left", "1")]));
    assert!(!json!(events).to_string().contains("Bob"));
    let shown = [(json!("Bob"), json!("")), (json!(""), json!(""))];
    assert_eq!(typed(&tab), shown);
    let mut loaded = server.tab("ann", "desk").await;
    loaded.reload().await.unwrap();
    assert_eq!(typed(&loaded), shown);

    // With words in place of a press the page names the one that was painted last. Nothing of it changes, so nothing
    // is sent at all.
    tab.write("right", "/note", "Cleo");
    assert_eq!(brought(&say(&mut tab, "hello").await), []);
    loaded.reload().await.unwrap();
    assert_eq!(typed(&loaded).map(|(note, _)| note), ["Bob", "Cleo"]);
    // The page that stayed open is still sent changes, and the other one comes to the same picture.
    let events = press(&mut tab, "left", "left").await;
    assert_eq!(brought(&events), told(&[("left", "2")]));
    press(&mut loaded, "right", "right").await;
    assert_eq!(typed(&loaded).map(|(note, _)| note), ["Bob", "Cleo"]);
    assert_eq!(picture(&loaded), screen_of(&server).await);
}

/// Sends the press, and leaves as soon as `reached` says that the server is there. Gives the events of a run that came to
/// its end before, as one does whose press was not taken.
async fn leave_at(tab: &mut SurfacePage, on: &str, reached: &Gate) -> Option<Vec<Event>> {
    let request = tab.pressing(on, "go");
    tokio::select! {
        ended = tab.run(request) => Some(ended.expect("a run")),
        () = reached.pass() => None,
    }
}

/// Waits for the end of a run whose page has left.
async fn is_over(server: &Server<Desk>) {
    let mut tries = 0;
    while let Err(busy) = server.tab("ann", "desk").await.reload().await {
        assert_eq!(busy.code, "THREAD_BUSY");
        tries += 1;
        assert!(tries < 2_000, "the run does not end");
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
}

/// What a page that is sent its thread has in this surface.
async fn data_in_thread(server: &Server<Desk>, surface_id: &str) -> Value {
    let mut loaded = server.tab("ann", "desk").await;
    loaded.reload().await.unwrap();
    loaded.surface(surface_id).data()
}

/// A store whose save a test holds up: the one that is this many away.
#[derive(Default)]
struct Held {
    threads: MemoryThreadStore,
    away: AtomicUsize,
    reached: Gate,
    go_on: Gate,
}

impl ThreadStore for Held {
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
        Box::pin(async move {
            let away = self.away.load(Ordering::SeqCst);
            self.away.store(away.saturating_sub(1), Ordering::SeqCst);
            if away == 1 {
                self.reached.open();
                self.go_on.pass().await;
            }
            self.threads.save(owner, id, over, thread).await
        })
    }
    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.threads.delete(owner, id)
    }
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.threads.delete_owner(owner)
    }
}

/// D92: a page returns every member of the data, and can send anything. What it returned gets into the thread together
/// with the screen that answers it, so the screen has the last word on each member that it places. A run that showed
/// nothing leaves the thread as it was.
#[tokio::test]
async fn what_a_page_returns_gets_into_the_thread_with_the_screen_that_answers_it_and_never_alone()
{
    let store = Arc::new(Held::default());
    let server = Server::start(Desk::default(), Arc::clone(&store) as Arc<dyn ThreadStore>);
    let mut tab = server.tab("ann", "desk").await;
    paint(&mut tab).await;
    tab.write("left", "/note", "Ada");
    press(&mut tab, "left", "x").await;
    let before = data_in_thread(&server, "left").await;
    assert_eq!(
        before,
        json!({ "done": "left: 0", "note": "Ada", "outside": 0, "what": "" })
    );
    let forge = |tab: &mut SurfacePage, what: &str| {
        tab.write("left", "/done", "left: 999");
        tab.write("left", "/outside", 12_345);
        tab.write("left", "/more", json!({ "total": "0.00" }));
        tab.write("left", "/note", "Bob");
        tab.write("left", "/what", what);
    };
    // It fails before it shows anything.
    forge(&mut tab, "fail early");
    let events = tab.run(tab.pressing("left", "go")).await.unwrap();
    assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
    assert_eq!(data_in_thread(&server, "left").await, before);

    // The page leaves while the agent is at work.
    paint(&mut tab).await;
    press(&mut tab, "left", "x").await;
    let before = data_in_thread(&server, "left").await;
    forge(&mut tab, "wait");
    let ended = leave_at(&mut tab, "left", &server.talk.app().at_work).await;
    assert!(ended.is_none(), "{ended:?}");
    is_over(&server).await;
    assert_eq!(data_in_thread(&server, "left").await, before);

    // It leaves when the state is saved, and before the screen is sent. What the run is saved with first is its begin.
    let mut tab = server.tab("ann", "desk").await;
    paint(&mut tab).await;
    press(&mut tab, "left", "x").await;
    let before = data_in_thread(&server, "left").await;
    forge(&mut tab, "left");
    store.away.store(2, Ordering::SeqCst);
    let ended = leave_at(&mut tab, "left", &store.reached).await;
    assert!(ended.is_none(), "{ended:?}");
    store.go_on.open();
    is_over(&server).await;
    assert_eq!(server.state("ann", "desk").await["left"], 1);
    assert_eq!(data_in_thread(&server, "left").await, before);

    // And a run that shows its screen: what was typed is there, and nothing else of it.
    let mut tab = server.tab("ann", "desk").await;
    paint(&mut tab).await;
    press(&mut tab, "left", "x").await;
    for what in ["hidden", "x"] {
        forge(&mut tab, what);
        tab.run(tab.pressing("left", "go")).await.unwrap();
        let shown = json!({ "done": "left: 1", "note": "Bob", "outside": 0, "what": "" });
        assert_eq!(data_in_thread(&server, "left").await, shown, "{what}");
        assert_eq!(tab.surface("left").data(), shown, "{what}");
    }
}

/// FORMA-689: no document brings what was typed, so it says that the thread has more. Until the page has that, an empty
/// field is the document's and no word of the person.
#[tokio::test]
async fn a_document_says_that_something_was_typed_and_a_page_that_has_only_the_document_takes_it_from_nobody(
) {
    const MORE: &str = " data-more></template>";
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "desk").await;
    paint(&mut tab).await;
    press(&mut tab, "left", "left").await;
    let html = server.document("ann", "desk").await;
    assert!(html.contains("left: 1") && !html.contains(MORE), "{html}");
    for (typed_in, pressed_on) in [("right", "left"), ("left", "left")] {
        tab.write(typed_in, "/note", "Ada");
        press(&mut tab, pressed_on, "x").await;
        assert!(server.document("ann", "desk").await.contains(MORE));
        tab.write(typed_in, "/note", "");
        press(&mut tab, pressed_on, "x").await;
        let html = server.document("ann", "desk").await;
        assert!(!html.contains(MORE), "emptied again: {html}");
    }
    tab.write("left", "/note", "Ada");
    press(&mut tab, "right", "x").await;
    tab.write("right", "/note", "Bob");
    press(&mut tab, "right", "x").await;
    assert!(server.document("ann", "desk").await.contains(MORE));

    // A page that did not get its thread, and is used all the same: it returns what its document has.
    let pressing = |tab: &SurfacePage, typed: &str, from_document: &[&str]| {
        let of = |id: &str, done: &str, note: &str, what: &str| json!({ "done": format!("{id}: {done}"), "outside": 0, "note": note, "what": what });
        let mut request = tab.request();
        request.forwarded_props = Some(json!({
            "a2uiAction": { "userAction": {
                "name": "go", "surfaceId": "left", "sourceComponentId": "go", "timestamp": "2026-12-25T10:00:00Z", "context": { "what": "left" },
            } },
            "forma": { "a2ui": {
                "version": 1,
                "a2uiRendererCapabilities": { "1.0": { "supportedCatalogIds": [server.catalog.id()] } },
                "a2uiRendererDataModel": { "version": "1.0", "surfaces": {
                    "left": of("left", "1", "", "left"), "right": of("right", "0", typed, ""),
                } },
            } },
        }));
        if !from_document.is_empty() {
            request.forwarded_props.as_mut().unwrap()["forma"]["a2ui"]["fromDocument"] =
                json!(from_document);
        }
        request
    };
    let both = ["left", "right"];
    let notes = |tab: &SurfacePage| both.map(|id| tab.surface(id).data()["note"].clone());
    let mut loaded = server.tab("ann", "desk").await;
    loaded.run(pressing(&loaded, "", &both)).await.unwrap();
    assert_eq!(server.state("ann", "desk").await["left"], 2);
    assert_eq!(notes(&loaded), ["Ada", "Bob"]);
    assert_eq!(data_in_thread(&server, "right").await["note"], "Bob");
    assert_eq!(picture(&loaded), screen_of(&server).await);

    // What they typed there since goes before. The document is the one of then, so the row that it has is an older one.
    let mut loaded = server.tab("ann", "desk").await;
    loaded.run(pressing(&loaded, "Cleo", &both)).await.unwrap();
    assert_eq!(notes(&loaded), ["Ada", "Cleo"]);
    assert_eq!(picture(&loaded), screen_of(&server).await);

    // A run was cut when it had brought the first surface and not the other. So the person emptied the first, and the
    // other is still the document's. Names of surfaces that the page did not return say nothing.
    let mut cut = server.tab("ann", "desk").await;
    let named = ["right", "right", "nowhere", ""];
    cut.run(pressing(&cut, "", &named)).await.unwrap();
    assert_eq!(notes(&cut), ["", "Cleo"]);
    assert_eq!(data_in_thread(&server, "right").await["note"], "Cleo");

    // A page that does not say so returns an empty field as what the person left there.
    let mut other = server.tab("ann", "desk").await;
    other.run(pressing(&other, "", &[])).await.unwrap();
    assert_eq!(notes(&other), ["", ""]);
}

/// A form over a row of a database, as the guide on screens has it: what the person entered stands in a field, and before
/// that the row. The second surface shows the row too, and does not return its data.
#[derive(Default)]
struct Filled {
    row: Mutex<String>,
}

impl Filled {
    fn has(&self, name: &str) {
        name.clone_into(&mut self.row.lock().unwrap());
    }
}

impl Conversation for Filled {
    type Owner = Visitor;
    type State = usize;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let go = |what: &str| json!({ "event": { "name": what } });
        let field = |name: &str| json!({ "label": name, "value": { "@path": format!("/{name}") } });
        let row = json!(*self.row.lock().unwrap());
        let name = showing.entered.get("form", "name").cloned();
        let mut form = Surface::new("form", showing.catalogs)?;
        form.component(
            "root",
            "Column",
            json!({ "children": ["name", "remark", "title", "save", "keep", "other"] }),
        )?
        .component("name", "TextField", field("name"))?
        .component("remark", "TextField", field("remark"))?
        .component("title", "Text", json!({ "text": "Who" }))?
        .component(
            "save",
            "Button",
            json!({ "child": "title", "action": go("save") }),
        )?
        .component(
            "keep",
            "Button",
            json!({ "child": "title", "action": go("keep") }),
        )?
        .component(
            "other",
            "Button",
            json!({ "child": "title", "action": go("other") }),
        )?
        .data("/name", name.unwrap_or_else(|| row.clone()))?
        .data("/remark", json!(showing.entered.text("form", "remark")))?
        .send_data_model();
        let mut card = Surface::new("card", showing.catalogs)?;
        card.component("root", "Text", json!({ "text": { "@path": "/name" } }))?
            .data("/name", row)?;
        Ok(Screen::from(form).and(card))
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let name = turn.entered.text("form", "name").to_owned();
        if turn.pressed("save").is_some() {
            self.has(&name);
            turn.entered.forget("form");
        }
        if turn.pressed("keep").is_some() {
            turn.entered.set("form", "remark", json!("kept"));
        }
        turn.state += 1;
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        panic!("{failure}");
    }
}

/// The press of a page that has its document alone, in which these fields stand.
fn pressing_on_document(
    tab: &SurfacePage,
    catalog: &Catalog,
    button: &str,
    form: Value,
) -> RunAgentInput {
    let mut request = tab.request();
    request.forwarded_props = Some(json!({
        "a2uiAction": { "userAction": {
            "name": button, "surfaceId": "form", "sourceComponentId": button, "timestamp": "2026-12-25T10:00:00Z", "context": {},
        } },
        "forma": { "a2ui": {
            "version": 1,
            "fromDocument": ["form"],
            "a2uiRendererCapabilities": { "1.0": { "supportedCatalogIds": [catalog.id()] } },
            "a2uiRendererDataModel": { "version": "1.0", "surfaces": { "form": form } },
        } },
    }));
    request
}

/// D92: a field that nobody touched differs from the thread too, when the row that it is filled from has changed. That is
/// no word of a person, so the older value goes before the newer one nowhere.
#[tokio::test]
async fn a_row_that_changed_since_the_last_run_is_not_taken_for_what_a_person_typed() {
    const MORE: &str = " data-more></template>";
    for (case, is_first_from_document) in [("the page asked", false), ("from the document", true)] {
        let app = Filled::default();
        app.has("Ann Lee");
        let server = Server::start(app, Arc::new(MemoryThreadStore::new()));
        let mut tab = server.tab("ann", "form").await;
        if is_first_from_document {
            // The first request of the thread: what it returns is what the document brought.
            let html = server.document("ann", "form").await;
            assert!(html.contains("Ann Lee") && !html.contains(MORE), "{html}");
            let untouched = json!({ "name": "Ann Lee", "remark": "" });
            let request = pressing_on_document(&tab, &server.catalog, "other", untouched);
            tab.run(request).await.unwrap();
        } else {
            paint(&mut tab).await;
        }
        tab.run(tab.pressing("form", "other")).await.unwrap();

        // Somebody else changes the row. The card shows it too, and returns nothing.
        server.talk.app().has("Ann Smith");
        let html = server.document("ann", "form").await;
        assert!(
            html.contains("Ann Smith") && !html.contains("Ann Lee"),
            "{case}"
        );
        assert!(!html.contains(MORE), "{case}: {html}");

        // The press from that document, whose thread did not come, saves what the person saw.
        let mut loaded = server.tab("ann", "form").await;
        let seen = json!({ "name": "Ann Smith", "remark": "" });
        let request = pressing_on_document(&loaded, &server.catalog, "save", seen);
        loaded.run(request).await.unwrap();
        assert_eq!(
            *server.talk.app().row.lock().unwrap(),
            "Ann Smith",
            "{case}"
        );

        // And where the page does ask, for another field that somebody typed into, the row is the one of now.
        loaded.write("form", "/remark", "by the door");
        loaded.run(loaded.pressing("form", "other")).await.unwrap();
        server.talk.app().has("Ann Young");
        assert!(
            server.document("ann", "form").await.contains(MORE),
            "{case}"
        );
        let mut opened = server.tab("ann", "form").await;
        opened.open().await.unwrap();
        let now = json!({ "name": "Ann Young", "remark": "by the door" });
        assert_eq!(opened.surface("form").data(), now, "{case}");
        let mut pressed = server.tab("ann", "form").await;
        let seen = json!({ "name": "Ann Young", "remark": "" });
        let request = pressing_on_document(&pressed, &server.catalog, "other", seen);
        pressed.run(request).await.unwrap();
        assert_eq!(pressed.surface("form").data(), now, "{case}");

        // That field is emptied, and the row changes once more: what differs is nobody's.
        pressed.write("form", "/remark", "");
        pressed
            .run(pressed.pressing("form", "other"))
            .await
            .unwrap();
        server.talk.app().has("Ann Abel");
        let html = server.document("ann", "form").await;
        assert!(html.contains("Ann Abel") && !html.contains(MORE), "{case}");

        // A document from before the row changed brings what the thread has, and that is nobody's word either, beside
        // something that is.
        let mut old = server.tab("ann", "form").await;
        let seen = json!({ "name": "Ann Young", "remark": "ring twice" });
        let request = pressing_on_document(&old, &server.catalog, "other", seen);
        old.run(request).await.unwrap();
        server.talk.app().has("Ann Zed");
        let mut opened = server.tab("ann", "form").await;
        opened.open().await.unwrap();
        let now = json!({ "name": "Ann Zed", "remark": "ring twice" });
        assert_eq!(opened.surface("form").data(), now, "{case}");
    }
}

/// The other half: what a person typed into such a field, and what the agent set there, is theirs until it is forgotten.
#[tokio::test]
async fn what_was_entered_goes_before_the_row_until_the_agent_forgets_it() {
    const MORE: &str = " data-more></template>";
    let store = Arc::new(Held::default());
    let app = Filled::default();
    app.has("Ann Lee");
    let server = Server::start(app, Arc::clone(&store) as Arc<dyn ThreadStore>);
    let mut tab = server.tab("ann", "form").await;
    // The first thing that happens on the thread is typed into the document.
    assert!(!server.document("ann", "form").await.contains(MORE));
    let typed = json!({ "name": "Bea", "remark": "" });
    let request = pressing_on_document(&tab, &server.catalog, "other", typed);
    tab.run(request).await.unwrap();
    server.talk.app().has("Ann Smith");
    for _ in 0..2 {
        // It stays so when nobody touches it again.
        assert!(server.document("ann", "form").await.contains(MORE));
        let mut loaded = server.tab("ann", "form").await;
        loaded.open().await.unwrap();
        assert_eq!(loaded.surface("form").data()["name"], "Bea");
        loaded.run(loaded.pressing("form", "other")).await.unwrap();
    }
    // A press from the document leaves it too, and one that empties the field there does not.
    let mut loaded = server.tab("ann", "form").await;
    for (seen, stands) in [("Ann Smith", "Bea"), ("", "")] {
        let seen = json!({ "name": seen, "remark": "" });
        let request = pressing_on_document(&loaded, &server.catalog, "other", seen);
        loaded.run(request).await.unwrap();
        assert_eq!(loaded.surface("form").data()["name"], stands);
    }

    // What the agent set stands in no row either.
    loaded.run(loaded.pressing("form", "keep")).await.unwrap();
    let mut opened = server.tab("ann", "form").await;
    opened.open().await.unwrap();
    let set = json!({ "name": "", "remark": "kept" });
    assert_eq!(opened.surface("form").data(), set);

    // It is saved, and somebody changes the row after that.
    opened.write("form", "/name", "Cleo");
    opened.run(opened.pressing("form", "save")).await.unwrap();
    assert_eq!(
        opened.surface("form").data(),
        json!({ "name": "Cleo", "remark": "" })
    );
    server.talk.app().has("Dan");
    let html = server.document("ann", "form").await;
    assert!(html.contains("Dan") && !html.contains(MORE), "{html}");

    // The page leaves when the state is saved and before the screen is sent: the thread has none of what was typed, and
    // does not say that it has.
    let mut tab = server.tab("ann", "form").await;
    tab.open().await.unwrap();
    tab.write("form", "/name", "Eve");
    store.away.store(2, Ordering::SeqCst);
    let request = tab.pressing("form", "other");
    tokio::select! {
        ended = tab.run(request) => panic!("{ended:?}"),
        () = store.reached.pass() => {}
    }
    store.go_on.open();
    let mut tab = server.tab("ann", "form").await;
    while tab.reload().await.is_err() {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    assert_eq!(tab.surface("form").data()["name"], "Dan");
    tab.open().await.unwrap();
    server.talk.app().has("Fay");
    let html = server.document("ann", "form").await;
    assert!(html.contains("Fay") && !html.contains(MORE), "{html}");
}

/// What a screen makes of its one field.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
enum Made {
    /// What was entered, without the spaces around it.
    #[default]
    Cleaned,
    /// Nothing, while the agent works.
    Empty,
    /// The form is away, while the agent works.
    Away,
    /// The row, whatever was entered.
    Row,
}

/// An agent that shows several screens in one run, and a screen that does not leave the field as it came.
#[derive(Default)]
struct Working {
    shows: Mutex<Vec<Made>>,
    row: Mutex<String>,
    heard: Mutex<String>,
}

impl Working {
    fn shows(&self, shows: &[Made]) {
        shows.clone_into(&mut self.shows.lock().unwrap());
    }

    fn has(&self, row: &str) {
        row.clone_into(&mut self.row.lock().unwrap());
    }
}

impl Conversation for Working {
    type Owner = Visitor;
    type State = Made;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        if *showing.state == Made::Away {
            let mut wait = Surface::new("wait", showing.catalogs)?;
            wait.component("root", "Text", json!({ "text": "Working" }))?;
            return Ok(wait.into());
        }
        let note = match showing.state {
            Made::Empty => String::new(),
            Made::Row => self.row.lock().unwrap().clone(),
            _ => showing.entered.text("form", "note").trim().to_owned(),
        };
        let go = |what: &str| json!({ "child": "title", "action": { "event": { "name": what } } });
        let field = json!({ "label": "Note", "value": { "@path": "/note" } });
        let inside = json!({ "children": ["note", "go", "set", "forget", "title"] });
        let mut form = Surface::new("form", showing.catalogs)?;
        form.component("root", "Column", inside)?
            .component("note", "TextField", field)?
            .component("go", "Button", go("go"))?
            .component("set", "Button", go("set"))?
            .component("forget", "Button", go("forget"))?
            .component("title", "Text", json!({ "text": "Go" }))?
            .data("/note", json!(note))?
            .send_data_model();
        Ok(form.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        *self.heard.lock().unwrap() = turn.entered.text("form", "note").to_owned();
        if turn.pressed("set").is_some() {
            turn.entered.set("form", "note", json!("typed"));
        }
        if turn.pressed("forget").is_some() {
            turn.entered.forget("form");
        }
        let shows = self.shows.lock().unwrap().clone();
        for made in shows {
            turn.state = made;
            turn.show().await?;
        }
        Ok(())
    }

    fn failed(&self, failure: &Failure<'_>) {
        panic!("{failure}");
    }
}

/// D92: what the screen makes of a field does not say that nobody entered it. It may clean what was typed, and an agent may
/// show a screen without it while it works.
#[tokio::test]
async fn what_was_entered_is_noted_also_where_the_screen_cleans_it_or_lacks_it_while_the_agent_works(
) {
    const MORE: &str = " data-more></template>";
    for shows in [
        &[Made::Cleaned][..],
        &[Made::Empty, Made::Cleaned],
        &[Made::Away, Made::Cleaned],
    ] {
        for from in ["this request", "the run before", "the agent"] {
            let case = format!("{shows:?}, from {from}");
            let server = Server::start(Working::default(), Arc::new(MemoryThreadStore::new()));
            let mut tab = server.tab("ann", "form").await;
            paint(&mut tab).await;
            let mut button = "go";
            match from {
                "the agent" => button = "set",
                _ => {
                    tab.write("form", "/note", " typed ");
                    // A request may return whatever it likes. The screen has no such member.
                    tab.write("form", "/invented", "x");
                }
            }
            if from == "the run before" {
                server.talk.app().shows(&[Made::Cleaned]);
                tab.run(tab.pressing("form", "go")).await.unwrap();
            }
            server.talk.app().shows(shows);
            tab.run(tab.pressing("form", button)).await.unwrap();
            assert_eq!(tab.surface("form").data()["note"], "typed", "{case}");
            let thread = server.stored("ann", "form").await.unwrap();
            let kept = thread.kept("forma.a2ui").expect("the surfaces");
            assert_eq!(kept["entered"], json!({ "form": ["note"] }), "{case}");

            let html = server.document("ann", "form").await;
            assert!(html.contains(MORE), "{case}: {html}");
            let mut opened = server.tab("ann", "form").await;
            opened.open().await.unwrap();
            assert_eq!(opened.surface("form").data()["note"], "typed", "{case}");

            // The press on a page that has its document alone, in which the field is empty.
            let mut loaded = server.tab("ann", "form").await;
            let untouched = json!({ "note": "" });
            let request = pressing_on_document(&loaded, &server.catalog, "go", untouched);
            loaded.run(request).await.unwrap();
            assert_eq!(*server.talk.app().heard.lock().unwrap(), "typed", "{case}");
            assert_eq!(loaded.surface("form").data()["note"], "typed", "{case}");

            // Where the last screen of a run has it empty, the thread has nothing that the document lacks.
            server.talk.app().shows(&[Made::Cleaned, Made::Empty]);
            loaded.run(loaded.pressing("form", "go")).await.unwrap();
            assert_eq!(loaded.surface("form").data()["note"], "", "{case}");
            let html = server.document("ann", "form").await;
            assert!(!html.contains(MORE), "{case}: {html}");
        }
    }
}

/// D92: a screen that shows the row whatever was entered shows the newer one on every page, and the agent reads no older
/// one once it has forgotten what was entered.
#[tokio::test]
async fn a_screen_that_shows_the_row_whatever_was_entered_has_the_newer_one_on_every_page() {
    let app = Working::default();
    app.has("Ann Lee");
    app.shows(&[Made::Row]);
    let server = Server::start(app, Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "form").await;
    paint(&mut tab).await;
    tab.write("form", "/note", "Bea");
    for (button, row) in [("go", "Ann Smith"), ("forget", "Ann Young")] {
        tab.run(tab.pressing("form", button)).await.unwrap();
        server.talk.app().has(row);
        assert!(server.document("ann", "form").await.contains(row));
        if button == "go" {
            tab = server.tab("ann", "form").await;
            tab.open().await.unwrap();
            assert_eq!(tab.surface("form").data()["note"], row);
        }
    }
    let html = server.document("ann", "form").await;
    assert!(!html.contains(" data-more></template>"), "{html}");
    let mut loaded = server.tab("ann", "form").await;
    let seen = json!({ "note": "Ann Young" });
    let request = pressing_on_document(&loaded, &server.catalog, "go", seen);
    loaded.run(request).await.unwrap();
    assert_eq!(*server.talk.app().heard.lock().unwrap(), "Ann Young");
    assert_eq!(loaded.surface("form").data()["note"], "Ann Young");
}

/// A screen whose field is of no interest to the agent: the surface does not return its data.
#[derive(Default)]
struct Quiet {
    /// What it shows from elsewhere.
    outside: AtomicUsize,
    log: Mutex<Vec<String>>,
}

impl Conversation for Quiet {
    type Owner = Visitor;
    type State = usize;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let go = json!({ "event": { "name": "go" } });
        let mut surface = Surface::new("quiet", showing.catalogs)?;
        surface
            .component(
                "root",
                "Column",
                json!({ "children": ["note", "go", "title"] }),
            )?
            .component(
                "note",
                "TextField",
                json!({ "label": "Note", "value": { "@path": "/note" } }),
            )?
            .component("go", "Button", json!({ "child": "title", "action": go }))?
            .component(
                "title",
                "Text",
                json!({ "text": format!("{}", showing.state) }),
            )?
            .data("/outside", json!(self.outside.load(Ordering::Relaxed)))?
            .data("/note", json!(showing.entered.text("quiet", "note")))?;
        Ok(surface.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.state += 1;
        if turn.said().is_some() {
            turn.entered.set("quiet", "note", json!("set"));
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.code.to_owned());
    }
}

/// What is typed there stays on the page, and the thread has none of it, also when a request says what it is.
#[tokio::test]
async fn a_surface_that_does_not_return_its_data_leaves_what_is_typed_there_out_of_the_thread() {
    let server = Server::start(Quiet::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "quiet").await;
    paint(&mut tab).await;
    tab.write("quiet", "/note", "a secret");
    let mut pressed = tab.pressing("quiet", "go");
    pressed.forwarded_props.as_mut().unwrap()["forma"]["a2ui"] = json!({
        "version": 1,
        "a2uiRendererCapabilities": { "1.0": { "supportedCatalogIds": [server.catalog.id()] } },
        "a2uiRendererDataModel": { "version": "1.0", "surfaces": { "quiet": { "note": "a secret" } } },
    });
    let events = tab.run(pressed).await.unwrap();
    assert_eq!(brought(&events), told(&[("quiet", "1")]));
    assert_eq!(tab.surface("quiet").data()["note"], "a secret");
    let thread = json!(server.stored("ann", "quiet").await);
    assert!(!thread.to_string().contains("a secret"), "{thread}");
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

/// D92: of such a surface the thread has nothing that somebody entered, whatever else differs there. So no document sends
/// its page for more because of it: not when what it shows from elsewhere has changed, and not for what the agent set there
/// for nothing.
#[tokio::test]
async fn a_surface_that_does_not_return_its_data_sends_no_page_for_more() {
    let server = Server::start(Quiet::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "quiet").await;
    paint(&mut tab).await;
    tab.run(tab.pressing("quiet", "go")).await.unwrap();
    server.talk.app().outside.store(7, Ordering::Relaxed);
    let html = server.document("ann", "quiet").await;
    assert!(html.contains(r#""outside":7"#), "{html}");
    assert!(!html.contains(" data-more>"), "{html}");

    let mut tab = server.tab("ann", "set").await;
    say(&mut tab, "set it").await;
    assert_eq!(tab.surface("quiet").data()["note"], "set");
    assert_eq!(*server.talk.app().log.lock().unwrap(), ["NOT_ENTERED"]);
    let thread = server.stored("ann", "set").await.unwrap();
    let kept = thread.kept("forma.a2ui").expect("the surfaces");
    assert!(kept.get("entered").is_none(), "{kept}");
}

/// What is noted for the thread takes room there as every change does. So a page that types and uses one surface for
/// ever is sent all of it now and then, and the thread stays small and right.
#[tokio::test]
async fn a_thread_does_not_grow_with_what_is_typed_into_one_surface_again_and_again() {
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = server.tab("ann", "desk").await;
    paint(&mut tab).await;
    let mut paints = 0;
    for n in 0..600 {
        tab.write("right", "/note", format!("note {n}"));
        let events = say(&mut tab, "hello").await;
        paints += brought(&events).len();
        assert_eq!(tab.surface("right").data()["note"], format!("note {n}"));
    }
    // 256 messages is the most between two full paints, and nothing is sent in between.
    assert_eq!(paints, 2);
    let thread = server.stored("ann", "desk").await.unwrap();
    let messages = |activity: &forma_ag_ui::types::ActivityMessage| {
        activity.content["a2ui_operations"]
            .as_array()
            .unwrap()
            .len()
    };
    assert!(thread
        .activities()
        .all(|activity| messages(activity) <= 257));
    let mut loaded = server.tab("ann", "desk").await;
    loaded.reload().await.unwrap();
    assert_eq!(loaded.surface("right").data()["note"], "note 599");

    // Long notes reach another bound first: a thread keeps what one event can give to a page that is loaded again. So
    // it is with words, after which the screen changes nothing, with a press, and for what was typed beside the surface
    // that was used, which the page is sent back.
    for (typed_in, pressed_on) in [
        ("right", None),
        ("left", Some("left")),
        ("left", Some("right")),
    ] {
        let case = format!("typed in {typed_in}, pressed on {pressed_on:?}");
        let mut paints = 0;
        for letter in ["a", "b", "c", "d", "e"] {
            let note = letter.repeat(300_000);
            tab.write(typed_in, "/note", note.clone());
            let events = match pressed_on {
                Some(surface_id) => press(&mut tab, surface_id, "x").await,
                None => say(&mut tab, "hello").await,
            };
            assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
            let painted = (typed_in.to_owned(), "paint".to_owned());
            paints += usize::from(brought(&events).contains(&painted));
            loaded.reload().await.unwrap();
            let ids: Vec<&str> = loaded.surface_ids().collect();
            assert_eq!(ids, ["left", "right"], "{letter}, {case}");
            for tab in [&tab, &loaded] {
                let shown = &tab.surface(typed_in).data()["note"];
                assert!(*shown == *note, "{letter}, {case}");
            }
        }
        // Three notes fit, so the surface is not sent whole each time.
        assert!((1..=3).contains(&paints), "{paints} paints, {case}");
    }
}

/// A name counts for the last run of the thread and no other, and a run that failed leaves none.
#[tokio::test]
async fn a_page_that_lacks_a_run_is_painted_in_full_whatever_it_names() {
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let all = told(&[("left", "paint"), ("right", "paint")]);
    let (mut one, mut two) = (
        server.tab("ann", "desk").await,
        server.tab("ann", "desk").await,
    );
    paint(&mut one).await;
    paint(&mut two).await;
    // Two tabs that take turns: each has missed a run, and then has it all.
    for (tab, what) in [(&mut one, "right"), (&mut two, "left")] {
        assert_eq!(brought(&press(tab, "left", what).await), all);
        assert_eq!(picture(tab), screen_of(&server).await);
        assert_eq!(
            brought(&press(tab, "left", "x").await),
            told(&[("left", "1")])
        );
    }
    // The run drew the other surface, and failed after that.
    let events = press(&mut two, "left", "fail").await;
    assert_eq!(run_error(&events).as_deref(), Some("REPLY_FAILED"));
    assert_eq!(brought(&press(&mut two, "left", "x").await), all);
    assert_eq!(picture(&two), screen_of(&server).await);
    // A page that is loaded again names what the thread gave it only after a run of its own.
    two.reload().await.unwrap();
    assert_eq!(brought(&press(&mut two, "right", "x").await), all);
    assert_eq!(
        brought(&press(&mut two, "right", "x").await),
        told(&[("right", "1")])
    );
}

/// BRIDGE.md 2.7. No run here says a word, so nothing but the removal tells a tab that a surface has gone.
#[tokio::test]
async fn a_surface_that_one_tab_took_away_leaves_the_other_with_its_next_run_however_late_that_is()
{
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let (mut one, mut two) = (server.tab("ann", "desk").await, older_tab(&server).await);
    let has = |tab: &SurfacePage| tab.surface_ids().any(|id| id == "third");
    paint(&mut one).await;
    press(&mut one, "left", "third").await;
    paint(&mut two).await;
    assert!(has(&one) && has(&two));
    press(&mut one, "left", "third").await;
    // The first tab has it all, so the server is done with the removal as far as that one goes.
    press(&mut one, "left", "x").await;
    press(&mut one, "left", "x").await;
    assert!(!has(&one) && has(&two));
    press(&mut two, "left", "x").await;
    assert!(!has(&two));
    assert_eq!(picture(&two), screen_of(&server).await);
}

/// The run of a tab that had missed one came to its end, and showed nothing. The tab names that run, which is the last
/// one of the thread, and still has the surfaces of before the run that it missed.
#[tokio::test]
async fn a_page_whose_run_could_not_bring_it_what_it_lacks_is_painted_in_full_with_the_next_one() {
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let all = told(&[("left", "paint"), ("right", "paint")]);
    let (mut one, mut two) = (
        server.tab("ann", "desk").await,
        server.tab("ann", "desk").await,
    );
    paint(&mut one).await;
    paint(&mut two).await;
    paint(&mut one).await;
    press(&mut two, "left", "both").await;
    for _ in 0..2 {
        let events = press(&mut one, "left", "too much").await;
        assert_eq!(refused(&events), ["TOO_LARGE"]);
        assert_eq!(kinds(&events).last().unwrap(), "RUN_FINISHED");
        assert_eq!(brought(&events), []);
    }
    assert_eq!(brought(&press(&mut one, "left", "left").await), all);
    assert_eq!(picture(&one), screen_of(&server).await);
    // That run brought it all, so from here on it is sent changes. And a run that shows nothing takes nothing from a
    // page that lacks nothing.
    assert_eq!(
        brought(&press(&mut one, "left", "x").await),
        told(&[("left", "1")])
    );
    press(&mut one, "left", "too much").await;
    let events = press(&mut one, "left", "right").await;
    assert_eq!(brought(&events), told(&[("left", "1"), ("right", "2")]));
    assert_eq!(picture(&one), screen_of(&server).await);
}

/// A tab may claim what is not so: that it has the thread's last run, and every surface as that run left it. Nobody but
/// that tab sees a wrong picture for it, and only until it is painted again.
#[tokio::test]
async fn a_name_that_is_not_true_spoils_only_the_picture_of_the_page_that_sent_it() {
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let (mut liar, mut other) = (
        server.tab("ann", "desk").await,
        server.tab("ann", "desk").await,
    );
    paint(&mut liar).await;
    paint(&mut other).await;
    for _ in 0..2 {
        press(&mut other, "left", "right").await;
    }
    let last_run = server.stored("ann", "desk").await.unwrap();
    liar.write("left", "/what", "left");
    let mut claims = liar.pressing("left", "go");
    let names = json!(["right", "third", "__proto__", "", "right", "left"]);
    claims.forwarded_props.as_mut().unwrap()["forma"] = json!({
        "follows": { "version": 1, "runId": last_run.last_run() },
        "surface": { "version": 1, "surfaceId": "left", "others": names },
    });
    let events = liar.run(claims).await.unwrap();
    // It is sent what changed since the run that it says it has. So it lacks a component that came with that one. The
    // data is right even so, because a page returns what it has of that.
    assert_eq!(brought(&events), told(&[("left", "2"), ("right", "1")]));
    assert_ne!(picture(&liar), screen_of(&server).await);
    press(&mut other, "right", "x").await;
    assert_eq!(picture(&other), screen_of(&server).await);
    liar.reload().await.unwrap();
    assert_eq!(picture(&liar), screen_of(&server).await);
    // Nothing of what it named is in the thread.
    let thread = server.stored("ann", "desk").await.unwrap();
    let ids: Vec<&str> = thread.activities().map(|it| it.id.as_str()).collect();
    assert_eq!(ids, ["a2ui-surface-left", "a2ui-surface-right"]);
}

/// A tab of a page from before FORMA-647, which names one surface.
async fn older_tab(server: &Server<Desk>) -> SurfacePage {
    async fn forget_the_others(request: Request, next: Next) -> Response {
        let (parts, body) = request.into_parts();
        let body = to_bytes(body, usize::MAX).await.unwrap();
        let mut input: Value = serde_json::from_slice(&body).unwrap();
        if let Some(surface) = input.pointer_mut("/forwardedProps/forma/surface") {
            surface.as_object_mut().unwrap().remove("others");
        }
        next.run(Request::from_parts(parts, Body::from(input.to_string())))
            .await
    }
    let router = Router::new().route("/agent", server.talk.agent());
    let router = router.layer(axum::middleware::from_fn(forget_the_others));
    let id = server.talk.open(&visitor("ann"), "desk").await;
    let page = TestPage::new(router, "/agent").header("x-visitor", "ann");
    let catalogs = vec![Arc::clone(&server.catalog)];
    SurfacePage::new(page.on_thread(id.as_str()).naming_runs(), catalogs)
}

/// BRIDGE.md 6: a page of before with this server.
#[tokio::test]
async fn an_older_page_is_sent_what_changed_of_the_surface_that_it_names_and_the_others_in_full() {
    let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
    let mut tab = older_tab(&server).await;
    paint(&mut tab).await;
    for (on, what, expected) in [
        ("left", "left", [("left", "2"), ("right", "paint")]),
        ("right", "nothing", [("left", "paint"), ("right", "1")]),
        ("left", "both", [("left", "3"), ("right", "paint")]),
    ] {
        let events = press(&mut tab, on, what).await;
        assert_eq!(brought(&events), told(&expected), "{what} on {on}");
        assert_eq!(picture(&tab), screen_of(&server).await, "{what} on {on}");
    }
}

/// The generator of Steele, Lea and Flood (`SplitMix64`).
fn by_chance(seed: &mut u64, below: usize) -> usize {
    *seed = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mixed = (*seed ^ (*seed >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    let mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    usize::try_from((mixed ^ (mixed >> 31)) % below as u64).unwrap()
}

/// Two tabs, one of them of an older page every other time, and whatever they do and return in whatever order: after each run that came to its end and showed the screen, the page,
/// the thread and the screen of the state are one picture. After one that failed or that its page left, the thread and the
/// screen are. `FORMA_CHANCES` makes more programs of it.
#[tokio::test]
async fn whatever_two_tabs_do_the_page_the_thread_and_the_state_have_one_picture() {
    const DONE: [&str; 14] = [
        "left",
        "right",
        "both",
        "hidden",
        "outside",
        "third",
        "in the middle",
        "away and back",
        "fail",
        "too much",
        "nothing",
        "fail early",
        "wait",
        "write first",
    ];
    let programs = std::env::var("FORMA_CHANCES").map_or(20, |many| many.parse().unwrap());
    let (mut changes, mut paints, mut nothing) = (0, 0, 0);
    for program in 0..programs {
        let mut seed = program;
        let server = Server::start(Desk::default(), Arc::new(MemoryThreadStore::new()));
        let second = match program % 2 {
            0 => server.tab("ann", "desk").await,
            _ => older_tab(&server).await,
        };
        let mut tabs = [server.tab("ann", "desk").await, second];
        for tab in &mut tabs {
            paint(tab).await;
        }
        let mut done = Vec::new();
        for _ in 0..14 {
            // Mostly the tab that had the last run.
            let at = usize::from(by_chance(&mut seed, 4) == 0);
            let tab = &mut tabs[at];
            let what = DONE[by_chance(&mut seed, DONE.len())];
            let typed = ["left", "right"][by_chance(&mut seed, 2)];
            if by_chance(&mut seed, 3) == 0 {
                tab.write(typed, "/note", format!("note {}", done.len()));
            }
            let on = ["left", "right", "third"][by_chance(&mut seed, 3)];
            let on = if tab.surface_ids().any(|id| id == on) {
                on
            } else {
                "left"
            };
            // A page can return anything, also for what the application placed.
            if by_chance(&mut seed, 4) == 0 {
                tab.write(on, "/done", format!("forged {}", done.len()));
                tab.write(on, "/outside", 1_000 + done.len());
            }
            let does = by_chance(&mut seed, 8);
            let events = match does {
                0 => {
                    done.push(format!("{at} is loaded again"));
                    tab.reload().await.unwrap();
                    paint(tab).await
                }
                1 => {
                    done.push(format!("{at} is painted"));
                    paint(tab).await
                }
                _ => {
                    done.push(format!("{at}: {what} on {on}"));
                    if what == "wait" {
                        tab.write(on, "/what", what);
                        let ended = leave_at(tab, on, &server.talk.app().at_work).await;
                        is_over(&server).await;
                        ended.unwrap_or_default()
                    } else {
                        press(tab, on, what).await
                    }
                }
            };
            // However the run ended, the thread has the screen and nothing that only a page said.
            let screen = screen_of(&server).await;
            let mut loaded = server.tab("ann", "desk").await;
            loaded.reload().await.unwrap();
            assert_eq!(
                picture(&loaded),
                screen,
                "program {program}, the thread: {done:#?}"
            );
            let shows = kinds(&events).contains(&"RUN_FINISHED".to_owned())
                && !refused(&events).contains(&"TOO_LARGE".to_owned());
            if !shows {
                continue;
            }
            for (_, how) in brought(&events) {
                *if how == "paint" {
                    &mut paints
                } else {
                    &mut changes
                } += 1;
            }
            nothing += usize::from(brought(&events).len() < 2);
            assert_eq!(picture(tab), screen, "program {program}: {done:#?}");
            // What was typed is the thread's too, beside the surface of the press and in it.
            for id in ["left", "right"].into_iter().filter(|_| does > 1) {
                let note = |tab: &SurfacePage| tab.surface(id).data()["note"].clone();
                assert_eq!(
                    note(&loaded),
                    note(tab),
                    "program {program}, {id}: {done:#?}"
                );
            }
        }
    }
    let least = usize::try_from(programs).unwrap();
    assert!(
        changes > least && paints > least && 3 * nothing > least,
        "{changes} changes, {paints} paints, {nothing} with a surface that was sent nothing"
    );
}
