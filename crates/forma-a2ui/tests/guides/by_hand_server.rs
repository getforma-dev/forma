//! The Rust of `docs/agent-ui/by-hand-server.md` that draws, word for word, and tests that hold what the page says of
//! it: a surface in the runs of `forma-ag-ui`, what a page holds, a press, returned data, a function, and a model.
//! What the page shows of `forma-ag-ui` alone stands in `crates/forma-ag-ui/tests/by_hand/main.rs`, and that crate's
//! own tests run it.

use std::fmt;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use axum::extract::{FromRef, State};
use axum::routing::post;
use axum::Router;
use forma_a2ui::agent::{Drawing, Message, ModelKit, Recorded, Reply, StreamingProvider, ToolCall, Usage};
use forma_a2ui::agui::{allow_surfaces, Asks, PageRequest, PageSurfaces};
use forma_a2ui::basic::{self, Button, Column, List, Text, TextField};
use forma_a2ui::eval::{resolve_dynamic, Budget, Evaluation};
use forma_a2ui::testing::SurfacePage;
use forma_a2ui::typed::{path, Event};
use forma_a2ui::{
    decode_action, read_data_model, ActionError, Catalog, CatalogError, IssuedActions, Problem, Scope, ServedCatalogs,
    Surface, ValidationConfig, Validator,
};
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::UserMessageContent;
use forma_ag_ui::{
    reads_as, DefaultTrustPolicy, MemoryThreadStore, Rejection, Run, RunEndpoint, RunError, RunRequest, RunStream,
    ThreadSink, ThreadSinkError, TrustedInput,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::kit::{eprintln, logged, You as Session};

const GUIDE: &str = include_str!("../../../../docs/agent-ui/by-hand-server.md");

/// What the person says to have the plan drawn.
const PLAN: &str = "plan the week";

/// The state of the list. The page keeps it and sends it with each request, at first as `{}`.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Shopping {
    items: Vec<String>,
}

/// The surface for a state. `draft` is what stands in the field.
fn screen(catalogs: &[Arc<Catalog>], shopping: &Shopping, draft: &str) -> Result<Surface, Vec<Problem>> {
    let rows: Vec<Value> = shopping.items.iter().map(|name| json!({ "name": name })).collect();
    let add = Event::new("add").context("name", path("/draft"));
    let mut surface = Surface::new("shopping", catalogs)?;
    surface
        .add("root", Column::new().children(["items", "draft", "add"]))?
        .add("items", List::new().children(path("/items").each("item")))?
        .add("item", Text::new().text(path("name")))?
        .add("draft", TextField::new().label("To buy").value(path("/draft")))?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .data("/items", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model(); // so that a request says what was typed
    Ok(surface)
}

/// What the routes share: the endpoint, the catalogs that the server draws with, and a model with its kit.
#[derive(Clone)]
struct Shop {
    endpoint: RunEndpoint,
    served: Arc<ServedCatalogs>,
    kit: Arc<ModelKit>,
    model: Arc<Recorded>,
}

impl FromRef<Shop> for RunEndpoint {
    fn from_ref(shop: &Shop) -> Self {
        shop.endpoint.clone()
    }
}

async fn agent(State(shop): State<Shop>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    // What this person's thread has kept of its surfaces. A thread id alone says nothing: anyone can send it.
    let surfaces = PageSurfaces::of(request.input());
    // What the request says of the page. An HTTP 422 when the page has none of the server's catalogs.
    let page = PageRequest::read(request.input(), &shop.served, &surfaces, SystemTime::now())?;
    request
        .respond(move |input, run| async move {
            if let Err(error) = reply(&input, &page, run, surfaces).await {
                eprintln!("{error}"); // for your log: the page has its RUN_ERROR
            }
        })
        .await
}

/// One run: what the person did, the state after it, and the surface for that state.
async fn reply(
    input: &TrustedInput,
    page: &PageRequest,
    mut run: Run<ThreadSink>,
    mut surfaces: PageSurfaces,
) -> Result<(), Failed> {
    let mut shopping = read(input.state()).unwrap_or_default();
    // What the person typed: user input, and only of a surface that was built with `send_data_model`.
    let typed = page.data.as_ref().and_then(|data| data.surfaces.get("shopping")?.get("draft")?.as_str());
    let mut draft = typed.unwrap_or_default();
    // What the page shows, when it asks for changes only. It can say anything, so this may find nothing.
    let shown = page.shown("shopping").and_then(read);
    let old = shown.and_then(|shown| screen(&page.catalogs, &shown, draft).ok());
    // What was taken away in a run that the page lost. This server takes nothing away, and yours may.
    for gone in surfaces.remove_again(page) {
        gone.send(&mut run).await?;
    }
    match &page.asks {
        // Only what a surface of this thread offers now gets here, with the context that it was offered with.
        Asks::Action(action) if action.name == "add" => {
            shopping.items.push(action.text("name").to_owned());
            draft = "";
        }
        Asks::Question => shopping.items.extend(said(input)),
        // `Paint`, and `Refused`: the page gets the surface as it is.
        _ => {}
    }
    run.state_snapshot(json!(shopping)).await?;
    let new = screen(&page.catalogs, &shopping, draft)?;
    let update = surfaces.show(old.as_ref(), &new)?;
    surfaces.keep(&mut run); // before the page can press anything on it
    update.send(&mut run).await?;
    run.complete().await?;
    Ok(())
}

/// The state as the list, if it reads as one. What a page sends can be anything.
fn read(state: &Value) -> Option<Shopping> {
    Shopping::deserialize(state).ok()
}

/// What the person said in words, if the request brings a sentence.
fn said(input: &TrustedInput) -> Option<String> {
    match &input.question()?.content {
        UserMessageContent::String(words) => Some(words.clone()),
        UserMessageContent::Array(_) => None,
    }
}

/// Why a run ended early. The run is dropped then, which ends its stream with an error.
#[derive(Debug)]
enum Failed {
    Surface(Vec<Problem>),
    Run(RunError<ThreadSinkError>),
    Model(String),
}

impl From<Vec<Problem>> for Failed {
    fn from(problems: Vec<Problem>) -> Self {
        Self::Surface(problems)
    }
}

impl From<RunError<ThreadSinkError>> for Failed {
    fn from(error: RunError<ThreadSinkError>) -> Self {
        Self::Run(error)
    }
}

impl fmt::Display for Failed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Surface(problems) => write!(f, "the surface cannot be painted: {problems:?}"),
            Self::Run(error) => error.fmt(f),
            Self::Model(error) => write!(f, "the model drew nothing: {error}"),
        }
    }
}

/// The policy of the endpoint: the surfaces are let in, and the state of a page if it reads as the list.
fn policy() -> DefaultTrustPolicy {
    allow_surfaces(DefaultTrustPolicy::new().allow_state(reads_as::<Shopping>))
}

/// Has a model draw the surface `plan` in a run, and sends each part as soon as the model has written it.
async fn plan<P: StreamingProvider>(
    (kit, model): (&ModelKit, &P),
    drawing: &Drawing,
    page: &PageRequest,
    surfaces: &mut PageSurfaces,
    run: &mut Run<ThreadSink>,
) -> Result<(), Failed>
where
    P::Error: fmt::Display,
{
    // A surface that a model never wrote to its end, because its run was stopped. Nothing on it can be used.
    for half in surfaces.unwritten() {
        surfaces.remove(&half).send(run).await?;
    }
    // What the page was shown, as far as this server knows. The model draws on it.
    let mut shown = surfaces.page(&page.catalogs);
    let mut attempts = Vec::new();
    let mut parts = kit.stream(model, &mut shown, drawing, &mut attempts);
    let drawn = loop {
        match parts.next().await {
            Ok(Some(messages)) => {
                let update = surfaces.add(page, parts.page(), "plan", &messages)?;
                surfaces.keep(run); // nothing on the plan can be pressed while it is written
                update.send(run).await?;
            }
            Ok(None) => break Ok(()),
            Err(error) => break Err(Failed::Model(error.to_string())),
        }
    };
    // It is whole: the screen, or what was there before a model that failed. Only now can it be used.
    let rest = surfaces.written(&shown, "plan")?;
    surfaces.keep(run);
    rest.send(run).await?;
    for attempt in &attempts {
        eprintln!("{attempt}"); // tokens and codes, and no word that was said
    }
    drawn
}

/// The route that has the model draw: the list first, and then the plan beside it.
async fn planner(State(shop): State<Shop>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    let mut surfaces = PageSurfaces::of(request.input());
    let page = PageRequest::read(request.input(), &shop.served, &surfaces, SystemTime::now())?;
    request
        .respond(move |input, mut run| async move {
            // A press on the plan, when it was written to its end, is an action like any other.
            if let Asks::Action(action) = &page.asks {
                eprintln!("pressed {} on {}", action.name, action.surface_id);
                let _ = run.complete().await;
                return;
            }
            let shopping = read(input.state()).unwrap_or_default();
            let items: Vec<Value> = shopping.items.iter().map(|name| json!({ "name": name })).collect();
            let drawing =
                Drawing::new("plan", vec![Message::User(PLAN.to_owned())]).with_data(json!({ "items": items }));
            let drawn = plan((&shop.kit, &*shop.model), &drawing, &page, &mut surfaces, &mut run).await;
            if let Err(error) = &drawn {
                eprintln!("{error}");
            }
            let _ = run.complete().await;
        })
        .await
}

/// The Basic Catalog, as a server reads it once.
fn catalog() -> Result<Arc<Catalog>, CatalogError> {
    let document = serde_json::from_str(basic::CATALOG).expect("the document is JSON");
    Ok(Arc::new(Catalog::from_json(&document)?))
}

/// The routes of the list, with a model that gives these answers.
fn routes(answers: &[&str]) -> Router {
    let reply = |arguments: &&str| Reply {
        calls: vec![ToolCall { name: "draw_surface".to_owned(), arguments: (*arguments).to_owned() }],
        cut_off: false,
        usage: Usage::default(),
    };
    let document = serde_json::from_str(basic::CATALOG).expect("the document is JSON");
    let kit = ModelKit::new(&document, basic::INSTRUCTIONS).expect("a kit").streaming();
    let shop = Shop {
        endpoint: RunEndpoint::new(MemoryThreadStore::new()).policy(policy()),
        served: Arc::new(ServedCatalogs::new(vec![catalog().expect("a catalog")])),
        kit: Arc::new(kit),
        model: Arc::new(Recorded::new(answers.iter().map(reply)).in_pieces_of(7)),
    };
    Router::new().route("/agent", post(agent)).route("/plan", post(planner)).with_state(shop)
}

/// Holds what one page shows, for a server that sends its messages by another way than `PageSurfaces`.
fn held(catalogs: Vec<Arc<Catalog>>, messages: &[Value]) -> Result<Validator, Vec<Problem>> {
    let mut page = Validator::new(catalogs, ValidationConfig::outgoing()); // one for each page
    for message in messages {
        page.check(message)?; // send it only after this
    }
    page.complete("orders")?; // the run ends: everything that was named must be there
    Ok(page)
}

/// The order that a press sends. `issued` is what the surfaces of this thread offer: it is kept with the thread, and
/// `issued.issue(&surface)` records each surface that is sent.
fn order_of(
    pressed: &Value,
    issued: &mut IssuedActions,
    catalogs: &[Arc<Catalog>],
) -> Result<Option<u64>, ActionError> {
    // Taken only when a surface of this thread offers it now, with the context that it was offered with.
    let action = decode_action(pressed, issued, catalogs)?;
    if action.name != "send_order" {
        return Ok(None);
    }
    issued.take_once(&action)?; // where a retry must not run it twice
                                // What the server wrote out comes back as it wrote it. What it bound is what the page sent.
    Ok(action.context.get("order").and_then(Value::as_u64))
}

/// What a person typed into the field of the surface `orders`, from the data that the page returned.
fn note_of(returned: &Value, issued: &IssuedActions) -> Result<String, Vec<Problem>> {
    // Only of a surface of this thread that was built with `send_data_model`. It is user input.
    let data = read_data_model(returned, issued)?;
    let note = data.surfaces.get("orders").and_then(|orders| orders.get("note")?.as_str());
    Ok(note.unwrap_or_default().to_owned())
}

/// What a page would show for a setting that is bound to the data, or that is a call.
fn text_of(setting: &Value, data: &Value, catalogs: &[Arc<Catalog>]) -> String {
    let budget = Budget::new(); // one for each drawing
    let scope = Scope::new(catalogs, Some(catalogs[0].id()));
    let evaluation = Evaluation { data, catalogs: scope, path: "/", index: None, budget: &budget };
    resolve_dynamic(setting, &evaluation).to_text().into_owned()
}

/// A surface with a button that sends an order, and a field for a note.
fn orders(catalogs: &[Arc<Catalog>]) -> Surface {
    let send = Event::new("send_order").context("order", 7).context("note", path("/note"));
    let mut surface = Surface::new("orders", catalogs).expect("a surface");
    surface
        .add("root", Column::new().children(["note", "send"]))
        .and_then(|it| it.add("note", TextField::new().label("Note").value(path("/note"))))
        .and_then(|it| it.add("send", Button::new().child("label").action(send)))
        .and_then(|it| it.add("label", Text::new().text("Send")))
        .and_then(|it| it.data("/note", json!("")))
        .expect("the components are right")
        .send_data_model();
    surface
}

/// A page of the list, with the state that such a page keeps.
fn tab(router: Router) -> SurfacePage {
    SurfacePage::new(TestPage::new(router, "/agent").with_state(json!({})), vec![catalog().expect("a catalog")])
}

/// The rows of the list on a page.
fn items(page: &SurfacePage) -> Value {
    page.surface("shopping").data()["items"].clone()
}

#[rustfmt::skip] // as the page has it
mod shown {
    use super::*;

    #[tokio::test]
    async fn what_a_person_types_and_presses_is_on_the_list() {
        let page = TestPage::new(routes(&[]), "/agent").with_state(json!({}));
        let mut page = SurfacePage::new(page, vec![catalog().unwrap()]);

        page.run(page.saying("milk")).await.unwrap();
        page.write("shopping", "/draft", "bread");
        page.run(page.pressing("shopping", "add")).await.unwrap();
        assert_eq!(page.surface("shopping").data()["items"], json!([{"name": "milk"}, {"name": "bread"}]));
    }
}

#[tokio::test]
async fn a_page_that_has_the_surface_gets_what_changed_and_any_other_page_gets_all_of_it() {
    let router = routes(&[]);
    let mut page = tab(router.clone());
    let first = page.run(page.saying("milk")).await.unwrap();
    let second = page.run(page.saying("eggs")).await.unwrap();
    let kinds = |events: &[forma_ag_ui::types::Event]| crate::kit::kinds(events).join(" ");
    assert!(kinds(&first).contains("ACTIVITY_SNAPSHOT"), "{}", kinds(&first));
    assert!(kinds(&second).contains("ACTIVITY_DELTA"), "{}", kinds(&second));
    assert!(!kinds(&second).contains("ACTIVITY_SNAPSHOT"), "{}", kinds(&second));
    assert_eq!(items(&page), json!([{ "name": "milk" }, { "name": "eggs" }]));

    // A page that says nothing of what it shows asks for a paint, and gets the whole surface.
    let mut other = tab(router);
    let painted = other.run(other.request()).await.unwrap();
    assert!(kinds(&painted).contains("ACTIVITY_SNAPSHOT"), "{}", kinds(&painted));
    assert_eq!(items(&other), json!([]));
}

#[tokio::test]
async fn a_press_that_the_thread_does_not_offer_changes_nothing() {
    let mut page = tab(routes(&[]));
    page.run(page.saying("milk")).await.unwrap();
    page.write("shopping", "/draft", "bread");
    // The press of the button, written by hand for a component that offers nothing: the list and not its button.
    let mut forged = page.pressing("shopping", "add");
    let props = forged.forwarded_props.as_mut().expect("a press has its props");
    assert_eq!(props["a2uiAction"]["userAction"]["sourceComponentId"], "add");
    props["a2uiAction"]["userAction"]["sourceComponentId"] = json!("items");
    page.run(forged).await.unwrap();
    assert_eq!(items(&page), json!([{ "name": "milk" }]));
    // The button itself is taken.
    page.run(page.pressing("shopping", "add")).await.unwrap();
    assert_eq!(items(&page), json!([{ "name": "milk" }, { "name": "bread" }]));
}

/// A plan as a model writes it: it binds to the list under `/app`, and has a button.
const PLANNED: &str = r#"{"components":[{"id":"root","component":"Column","children":["title","things","done"]},{"id":"title","component":"Text","text":"This week"},{"id":"things","component":"List","children":{"componentId":"thing","path":"/app/items"}},{"id":"thing","component":"Text","text":{"@path":"name"}},{"id":"done","component":"Button","child":"done_label","action":{"event":{"name":"plan_done"}}},{"id":"done_label","component":"Text","text":"Done"}]}"#;

/// A page of the list that talks to the route with the model.
fn planning(router: Router) -> SurfacePage {
    SurfacePage::new(TestPage::new(router, "/plan").with_state(json!({})), vec![catalog().expect("a catalog")])
}

#[tokio::test]
async fn a_model_draws_in_a_run_part_by_part_and_the_surface_is_whole_and_usable_at_the_end() {
    let _ = logged();
    let mut page = planning(routes(&[PLANNED]));
    let events = page.run(page.saying(PLAN)).await.unwrap();
    // The surface went out in full once, and then each part as a change.
    let kinds = crate::kit::kinds(&events);
    assert_eq!(kinds.iter().filter(|kind| *kind == "ACTIVITY_SNAPSHOT").count(), 1, "{kinds:?}");
    assert!(kinds.iter().filter(|kind| *kind == "ACTIVITY_DELTA").count() >= 2, "{kinds:?}");
    let plan = page.surface("plan");
    assert_eq!(plan.component("title").map(|title| &title["text"]), Some(&json!("This week")));
    // The line of the attempt has the outcome and no word that was said.
    let log = logged();
    assert_eq!(log.len(), 1, "{log:?}");
    assert!(log[0].starts_with("valid"), "{log:?}");
    assert!(!log[0].contains("This week") && !log[0].contains(PLAN), "{log:?}");
    // Written to its end, its button is offered: a press on it is taken, and reaches the agent as an action.
    let pressed = page.pressing("plan", "done");
    assert_eq!(json!(pressed.forwarded_props)["a2uiAction"]["userAction"]["name"], "plan_done");
    page.run(pressed).await.unwrap();
    assert_eq!(logged(), ["pressed plan_done on plan"]);
}

#[tokio::test]
async fn a_model_that_gives_no_valid_screen_leaves_no_surface_and_the_log_has_why() {
    let _ = logged();
    let wrong = r#"{"components":[{"id":"root","component":"Carousel"}]}"#;
    let mut page = planning(routes(&[wrong, wrong, wrong]));
    page.run(page.saying(PLAN)).await.unwrap();
    assert!(!page.surface_ids().any(|id| id == "plan"));
    let log = logged();
    assert_eq!(log.iter().filter(|line| line.starts_with("refused")).count(), 3, "{log:?}");
    assert!(log.last().is_some_and(|line| line.starts_with("the model drew nothing")), "{log:?}");
}

#[test]
fn a_validator_holds_what_a_page_shows_and_refuses_what_a_page_would() {
    let catalogs = vec![catalog().unwrap()];
    let paint = json!(orders(&catalogs).paint().unwrap());
    let page = held(catalogs.clone(), std::slice::from_ref(&paint)).unwrap();
    assert!(page.surface("orders").is_some_and(|orders| orders.component("send").is_some()));

    // A component that no catalog has is refused, and nothing of the message is kept.
    let mut wrong = paint.clone();
    wrong["createSurface"]["components"][0]["component"] = json!("Carousel");
    let problems = held(catalogs.clone(), &[wrong]).unwrap_err();
    assert!(problems[0].to_string().contains("Carousel"), "{problems:?}");
    // A child that never came is found when the run ends, and not before.
    let mut half = paint;
    half["createSurface"]["components"].as_array_mut().unwrap().pop();
    let problems = held(catalogs, &[half]).unwrap_err();
    assert!(problems[0].to_string().contains("label"), "{problems:?}");
}

#[test]
fn an_older_version_of_a_catalog_is_served_to_a_page_that_names_it_until_its_day() {
    let document: Value = serde_json::from_str(basic::CATALOG).unwrap();
    let version = |number: u32| {
        let mut document = document.clone();
        document["catalogId"] = json!(format!("https://example.com/club/v{number}/catalog.json"));
        Arc::new(Catalog::from_json(&document).unwrap())
    };
    let (old, new) = (version(1), version(2));
    let now = SystemTime::now();
    let until = now + Duration::from_secs(60);
    let served = ServedCatalogs::new(vec![new]).older(old, until);
    assert!(GUIDE.contains("`ServedCatalogs::new(vec![new]).older(old, until)`"));

    let page = |number: u32| json!({ "1.0": { "supportedCatalogIds": [format!("https://example.com/club/v{number}/catalog.json")] } });
    let given = |page: Option<&Value>, at: SystemTime| {
        let agreed = served.agree(page, at).ok()?;
        Some(agreed.iter().map(|catalog| catalog.id().to_owned()).collect::<Vec<_>>())
    };
    let (first, second) = ("https://example.com/club/v1/catalog.json", "https://example.com/club/v2/catalog.json");
    assert_eq!(given(Some(&page(1)), now), Some(vec![first.to_owned()]));
    assert_eq!(given(Some(&page(2)), now), Some(vec![second.to_owned()]));
    // A page that names none gets the version of today, and after its day nobody gets the old one.
    assert_eq!(given(None, now), Some(vec![second.to_owned()]));
    assert_eq!(given(Some(&page(1)), until), None);
}

#[test]
fn a_press_is_taken_once_for_what_was_offered_and_what_was_typed_comes_back_as_data() {
    let catalogs = [catalog().unwrap()];
    let mut issued = IssuedActions::default();
    issued.issue(&orders(&catalogs));
    let press = |name: &str, context: Value| {
        json!({
            "name": name, "surfaceId": "orders", "sourceComponentId": "send",
            "timestamp": "2027-01-01T10:00:00Z", "context": context,
        })
    };
    let sent = press("send_order", json!({ "order": 7, "note": "by Friday" }));
    assert_eq!(order_of(&sent, &mut issued, &catalogs), Ok(Some(7)));
    // The same press again, as from a retry, and one with another order than the server wrote out.
    assert_eq!(order_of(&sent, &mut issued, &catalogs), Err(ActionError::Repeated));
    let forged = press("send_order", json!({ "order": 8, "note": "" }));
    assert!(matches!(order_of(&forged, &mut issued, &catalogs), Err(ActionError::Context { .. })));
    let unknown = press("delete_all", json!({}));
    assert_eq!(order_of(&unknown, &mut issued, &catalogs), Err(ActionError::NotIssued));

    let returned = json!({ "version": "1.0", "surfaces": { "orders": { "note": "by Friday" } } });
    assert_eq!(note_of(&returned, &issued).as_deref(), Ok("by Friday"));
    // The data of a surface that this thread does not have is not read.
    let other = json!({ "version": "1.0", "surfaces": { "invoices": { "note": "x" } } });
    assert!(note_of(&other, &issued).is_err());
}

#[test]
fn a_binding_and_a_call_are_worked_out_as_a_page_works_them_out() {
    let catalogs = [catalog().unwrap()];
    let data = json!({ "user": { "name": "Ada" } });
    assert_eq!(text_of(&json!({ "@path": "/user/name" }), &data, &catalogs), "Ada");
    let greeting = json!({ "@call": "formatString", "args": { "value": "Hello, ${/user/name}!" } });
    assert_eq!(text_of(&greeting, &data, &catalogs), "Hello, Ada!");
    // A function that needs the language data of a browser gives nothing on a server.
    let amount = json!({ "@call": "formatCurrency", "args": { "value": 12, "currency": "EUR" } });
    assert_eq!(text_of(&amount, &data, &catalogs), "");
}

#[test]
fn the_names_and_the_codes_of_the_page_are_those_of_the_crates() {
    // The kinds of a request, as the page lists them, and the compiler.
    let _ = |asks: Asks| matches!(asks, Asks::Action(_) | Asks::Refused(_) | Asks::Question | Asks::Paint);
    for kind in ["Asks::Action", "Asks::Question", "Asks::Paint", "Asks::Refused"] {
        assert!(GUIDE.contains(&format!("`{kind}`")), "{kind}");
    }
    // The code of a page that has none of the server's catalogs.
    let served = ServedCatalogs::new(vec![catalog().unwrap()]);
    let page = json!({ "1.0": { "supportedCatalogIds": ["https://example.com/other/v1/catalog.json"] } });
    let refused = Rejection::from(served.agree(Some(&page), SystemTime::now()).unwrap_err());
    assert!(
        matches!(refused, Rejection::ByApplication { status: 422, code: "A2UI_CATALOG_MISMATCH", .. }),
        "{refused:?}"
    );
    assert!(GUIDE.contains("An HTTP 422 when the page has none of the server's catalogs."));
}
