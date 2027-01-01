//! The Rust of `docs/agent-ui/first-response.md`, word for word, and tests that hold what the guide says of it.

use std::sync::Mutex;

use axum::body::{to_bytes, Body};
use axum::http::Request;
use forma_a2ui::conversation::{Conversations, Setup, ThreadId};
use tower::ServiceExt;

use crate::kit::{Home, Server, You};

const GUIDE: &str = include_str!("../../../../docs/agent-ui/first-response.md");

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::get;
use axum::Router;
use forma_a2ui::basic::{call, Button, Column, List, Text, TextField, TextVariant};
use forma_a2ui::conversation::{Conversation, Failed, Failure, Options, Screen, Showing, Turn};
use forma_a2ui::typed::{path, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use forma_server::{PageHandle, PageResponse, PolicyExtensions, RenderCtx};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The seats at the table, and the longest name.
const SEATS: usize = 8;
const LONGEST: usize = 40;

/// What a thread remembers: who comes to the dinner, and when it is.
#[derive(Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Dinner {
    guests: Vec<String>,
    /// The evening, as a moment in time.
    at: String,
}

impl Default for Dinner {
    fn default() -> Self {
        Self { guests: Vec::new(), at: "2027-03-06T18:30:00Z".to_owned() }
    }
}

/// The dinner of one person.
struct Host {
    /// What `failed` heard, for the tests.
    log: Mutex<Vec<String>>,
}

/// The screen of the guests: when the dinner is, who comes, and a field for one more.
fn guests(dinner: &Dinner, draft: &str, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let rows: Vec<Value> = dinner.guests.iter().map(|name| json!({ "name": name })).collect();
    // The browser writes the day, in the language of the page and in the time zone that both sides name.
    let when = call::FormatDate::new().value(path("/at")).format("EEEE, d MMMM, HH:mm");
    let add = Event::new("add").context("name", path("/draft"));
    let mut surface = Surface::new("guests", catalogs)?;
    surface
        .add("root", Column::new().children(["count", "when", "names", "draft", "add"]))?
        .add("count", Text::new().text(format!("{} of {SEATS} seats are taken", rows.len())))?
        .add("when", Text::new().text(when).variant(TextVariant::Caption))?
        .add("names", List::new().children(path("/guests").each("guest")))?
        .add("guest", Text::new().text(path("name")))?
        .add("draft", TextField::new().label("One more guest").value(path("/draft")))?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .data("/guests", json!(rows))?
        .data("/at", json!(dinner.at))?
        .data("/draft", json!(draft))?
        .send_data_model();
    Ok(surface)
}

/// A second surface, for another place of the page: the seats that are free.
fn seats(dinner: &Dinner, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let free = SEATS.saturating_sub(dinner.guests.len());
    let mut surface = Surface::new("seats", catalogs)?;
    surface.add("root", Text::new().text(format!("{free} seats are free.")))?;
    Ok(surface)
}

impl Conversation for Host {
    type Owner = You;
    type State = Dinner;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let draft = showing.entered.text("guests", "draft");
        Ok(guests(showing.state, draft, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let typed = turn.pressed("add").and_then(|add| add.context.get("name")?.as_str().map(str::to_owned));
        let name: String = typed.unwrap_or_default().trim().chars().take(LONGEST).collect();
        if name.is_empty() {
            return Ok(());
        }
        if turn.state.guests.len() >= SEATS {
            turn.refuse("TABLE_FULL");
            return Ok(());
        }
        turn.state.guests.push(name.clone());
        turn.entered.set("guests", "draft", json!(""));
        turn.show().await?;
        turn.say(format!("{name} has a seat.")).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

#[derive(Clone)]
struct App {
    talk: Conversations<Host>,
    page: PageHandle<Home>,
}

/// The page of the dinner. `serve` puts the screen of this person's thread into its place.
async fn dinner(State(app): State<App>) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Dinner on Saturday");
    let ctx = app.talk.serve(&You, "dinner", ctx).await;
    app.page.render(&Home {}, &ctx).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

/// What the `Setup` of this application has as its `options`: the time zone in which the evening is written.
fn options() -> Options<'static> {
    Options { time_zone: Some("Europe/Lisbon"), ..Options::default() }
}

/// The same for an application whose pictures come from a second origin.
fn with_pictures() -> Options<'static> {
    let origins = &["https://app.example", "https://pictures.example"];
    Options { media_origins: Some(origins), ..options() }
}

/// The context of its page: the policy of the response has to allow that origin too.
fn allowing_pictures() -> RenderCtx {
    RenderCtx::new().with_policy(PolicyExtensions::new().img_src("https://pictures.example"))
}

/// The dinner of the other kind: with a second surface, in a place of its own.
struct Hall(Host);

impl Conversation for Hall {
    type Owner = You;
    type State = Dinner;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let draft = showing.entered.text("guests", "draft");
        let list = guests(showing.state, draft, showing.catalogs)?;
        Ok(Screen::from(list).at("seats", seats(showing.state, showing.catalogs)?))
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.0.failed(failure);
    }
}

/// The application as it listens: the page at `/`, and the route of the agent.
fn application(options: Options<'_>) -> (Router, Server<Host>) {
    let page = crate::kit::page();
    let app = Host { log: Mutex::default() };
    let talk = crate::kit::with_setup(&page, |setup| Conversations::new(app, Setup { options, ..setup }));
    let talk = talk.expect("it starts");
    let routes = Router::new().route("/", get(dinner)).route("/agent", talk.agent());
    (routes.with_state(App { talk: talk.clone(), page }), Server::of(talk))
}

/// The first response of the page: its headers, by their names, and its HTML.
async fn load(routes: &Router) -> (Vec<(String, String)>, String) {
    let response = routes.clone().oneshot(Request::get("/").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let value = |value: &axum::http::HeaderValue| value.to_str().unwrap_or_default().to_owned();
    let headers = response.headers().iter().map(|(name, header)| (name.to_string(), value(header))).collect();
    let html = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (headers, String::from_utf8(html.to_vec()).unwrap())
}

/// The value of a header.
fn header<'a>(headers: &'a [(String, String)], name: &str) -> &'a str {
    headers.iter().find(|(header, _)| header == name).map_or("", |(_, value)| value)
}

/// What stands in the place of the page.
fn place(html: &str) -> &str {
    let rest = html.split(r#"<div data-forma-place="orders">"#).nth(1).expect("the place");
    rest.split("</div></main>").next().unwrap_or_default()
}

/// A person adds a guest, with the field and the button.
async fn add(tab: &mut forma_a2ui::testing::SurfacePage, name: &str) {
    tab.write("guests", "/draft", name);
    tab.run(tab.pressing("guests", "add")).await.unwrap();
}

#[tokio::test]
async fn the_first_response_has_the_screen_before_any_script_and_is_stored_nowhere() {
    let (routes, _) = application(options());
    let (headers, html) = load(&routes).await;
    // The screen is markup in its place: a frame with the label, then the components.
    let place = place(&html);
    assert!(place.starts_with(r#"<section class="a2ui-surface" data-a2ui-surface="guests" aria-label="Assistant">"#));
    assert!(place.contains("<!--f:t0-->0 of 8 seats are taken<!--/f:t0-->"), "{place}");
    assert!(place.contains(r#"<input type="text" data-control"#) && place.contains(">Add<"));
    assert!(html.contains(r#"<html lang="en">"#));
    // Beside it one block of data, which the script of the page reads. It is no script that runs.
    assert_eq!(html.matches("<script").count(), 1, "{html}");
    assert_eq!(place.matches(r#"<script type="application/json">"#).count(), 1);
    // And the thread, with the label, for the page's `conversation`: the page names neither.
    let id = ThreadId::of(&You, "dinner");
    let mark = format!(r#"<template data-forma-thread="{id}" data-label="Assistant"></template>"#);
    assert!(place.ends_with(&mark), "{place}");

    // The headers of every page of `forma-server`, which the guide names.
    assert_eq!(header(&headers, "cache-control"), "no-store");
    let policy = header(&headers, "content-security-policy");
    let nonce = policy.split("script-src 'nonce-").nth(1).and_then(|rest| rest.split('\'').next()).unwrap_or_default();
    assert!(nonce.len() >= 22, "{policy}");
    for directive in
        ["default-src 'none'", "'strict-dynamic'", "img-src 'self' data:", "require-trusted-types-for 'script'"]
    {
        assert!(policy.contains(directive), "{directive}: {policy}");
    }
    for named in ["Cache-Control: no-store", "Content-Security-Policy", "img-src"] {
        assert!(GUIDE.contains(named), "the guide names {named}");
    }
    // A second response has another nonce: nothing of it can be kept and sent again.
    let (again, _) = load(&routes).await;
    assert!(!header(&again, "content-security-policy").contains(nonce));
}

#[tokio::test]
async fn a_page_that_is_loaded_again_gets_the_thread_as_it_is_and_hears_when_it_has_more_than_the_document() {
    let (routes, server) = application(options());
    let (_, html) = load(&routes).await;
    assert!(!html.contains("data-more"), "a thread on which nothing happened has nothing more");
    // A reload, Back and a second tab are the same to the server: a document for the thread as it is.
    let mut tab = server.tab("dinner").await;
    add(&mut tab, "Ada").await;
    add(&mut tab, "Grace").await;
    let (_, html) = load(&routes).await;
    let place = place(&html);
    assert!(place.contains("<!--f:t0-->2 of 8 seats are taken<!--/f:t0-->"), "{place}");
    let (ada, grace) = (place.find("<!--f:t0-->Ada<!--/f:t0-->"), place.find("<!--f:t0-->Grace<!--/f:t0-->"));
    assert!(matches!((ada, grace), (Some(ada), Some(grace)) if ada < grace), "{place}");
    // What was said is not in the document. The place says that the thread has more, and the page asks for it.
    assert!(!html.contains("has a seat."));
    assert!(place.ends_with(r#" data-label="Assistant" data-more></template>"#), "{place}");
    let second = server.tab("dinner").await;
    assert_eq!(second.last_words(), "Grace has a seat.");
    // A field of the document is as the thread has it: what one tab has typed and not sent is that tab's alone.
    tab.write("guests", "/draft", "Ed");
    let (_, html) = load(&routes).await;
    assert!(!html.contains("Ed"), "{html}");
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

#[tokio::test]
async fn what_only_a_browser_knows_is_left_empty_and_the_block_says_what_the_server_drew_with() {
    let (routes, _) = application(options());
    let (_, html) = load(&routes).await;
    // The evening is a date that the page writes: its place is there, and empty.
    assert!(html.contains(r#"data-a2ui-id="when" data-variant="caption"><!--f:t0--><!--/f:t0--></span>"#), "{html}");
    let block =
        html.split(r#"<script type="application/json">"#).nth(1).and_then(|rest| rest.split("</script>").next());
    let block: Value = serde_json::from_str(block.expect("the block")).expect("JSON");
    // The call is in the message, for the page to work out, and the moment is data.
    let when = &block["messages"][0]["createSurface"]["components"][2];
    assert_eq!(when["text"]["@call"], "formatDate");
    assert_eq!(block["messages"][0]["createSurface"]["dataModel"]["at"], "2027-03-06T18:30:00Z");
    // So the line gets its text only when the script runs, and what stands under it moves. The guide says so.
    let guide = GUIDE.split_whitespace().collect::<Vec<_>>().join(" ");
    let says = "A line that the server left empty, such as a date or the hint under a field, gets its text when the \
                script runs, and what stands under it moves down.";
    assert!(guide.contains(says), "{says}");
    // What both sides have to say the same stands in the block, and the page compares it with its own.
    let said = |block: &Value| (block["locale"].clone(), block["timeZone"].clone(), block["mediaOrigins"].clone());
    assert_eq!(said(&block), (json!("en"), json!("Europe/Lisbon"), json!(["https://app.example"])));
    // A second origin for pictures is in the block when the options name it, and in the policy when the handler does.
    let (_, server) = application(with_pictures());
    let ctx = server.talk.serve(&You, "dinner", allowing_pictures()).await;
    let parts = crate::kit::page().render(&Home {}, &ctx).expect("the page").into_parts_unchecked();
    let block = parts.html.split(r#"<script type="application/json">"#).nth(1).unwrap_or_default();
    assert!(block.contains(r#""mediaOrigins":["https://app.example","https://pictures.example"]"#), "{block}");
    let policy = parts.headers.iter().find(|(name, _)| name == "content-security-policy").expect("the policy");
    let policy = policy.1.to_str().unwrap_or_default();
    assert!(policy.contains("img-src 'self' data: https://pictures.example"), "{policy}");
    // Without the option no time zone is said, which is what a page without `timeZone` has.
    let (routes, _) = application(Options::default());
    let (_, html) = load(&routes).await;
    let block =
        html.split(r#"<script type="application/json">"#).nth(1).and_then(|rest| rest.split("</script>").next());
    let block: Value = serde_json::from_str(block.expect("the block")).expect("JSON");
    assert_eq!(block.get("timeZone"), None);
    // The functions that a server works out itself. The guide names those that it leaves to the page.
    let computed: Vec<&str> = block["computed"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    for late in ["formatDate", "formatNumber", "formatCurrency", "pluralize"] {
        assert!(!computed.contains(&late) && GUIDE.contains(&format!("`{late}`")), "{late}");
    }
    assert!(computed.contains(&"formatString"));
}

#[tokio::test]
async fn a_handler_that_sets_another_language_sends_the_page_without_its_screen_and_the_log_says_why() {
    let (_, server) = application(options());
    let ctx = server.talk.serve(&You, "dinner", RenderCtx::new().with_lang("pt")).await;
    let html = crate::kit::page().render(&Home {}, &ctx).expect("the page").into_parts_unchecked().html;
    // The page has its place, with the thread in it and nothing drawn. Its script asks for the screen.
    assert!(html.contains(r#"<html lang="pt">"#) && !html.contains("a2ui-surface"), "{html}");
    assert!(place(&html).starts_with("<template data-forma-thread="), "{html}");
    let log = std::mem::take(&mut *server.talk.app().log.lock().unwrap());
    assert!(matches!(&log[..], [one] if one.starts_with("NOT_DRAWN") && one.contains("\"pt\"")), "{log:?}");
    assert!(GUIDE.contains("`NOT_DRAWN`"));
    let tab = server.tab("dinner").await;
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["guests"]);
}

#[tokio::test]
async fn a_second_place_has_to_be_in_the_markup_before_the_server_listens_and_its_surface_comes_to_the_page() {
    let page = crate::kit::page();
    let hall = || Hall(Host { log: Mutex::default() });
    let places: &[&'static str] = &["orders", "seats"];
    // The page of these tests has one place. So a conversation with two does not start, and says which is missing.
    let refused = crate::kit::with_setup(&page, |setup| Conversations::new(hall(), Setup { places, ..setup }).err());
    let refused = refused.expect("it does not start").to_string();
    assert!(refused.contains("RENDER-106") && refused.contains("\"seats\""), "{refused}");
    assert!(GUIDE.contains("`RENDER-106`"));
    // With a page that is not asked, the conversation starts, and a page gets both surfaces.
    let unasked = |_: &RenderCtx| Ok(page.render(&Home {}, &RenderCtx::new())?);
    let talk =
        crate::kit::with_setup(&page, |setup| Conversations::new(hall(), Setup { places, page: &unasked, ..setup }));
    let server = Server::of(talk.expect("it starts"));
    let tab = server.tab("dinner").await;
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["guests", "seats"]);
    assert_eq!(tab.surface("seats").component("root").unwrap()["text"], "8 seats are free.");
    // And the document is not sent without the place of the second one.
    let ctx = server.talk.serve(&You, "dinner", RenderCtx::new()).await;
    let lacks = page.render(&Home {}, &ctx).expect_err("no second place").to_string();
    assert!(lacks.contains("RENDER-106") && lacks.contains("\"seats\""), "{lacks}");
    assert!(server.talk.app().0.log.lock().unwrap().is_empty());
}
