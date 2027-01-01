//! The Rust of `docs/agent-ui/components.md`, word for word, and tests that hold what the guide says of it.
//!
//! The catalog of the guide is `e2e/agent-ui/guides/components/src/catalogs/club`, with the files that the build of an
//! application writes beside it. `fixtures/guide-components` has its compiled view, as that build writes it for a
//! server, and `components/club.rs` the builders that the build script of the guide writes. `e2e/agent-ui/guides.test.mjs`
//! holds the first to the build, and a test below holds the second to the document.

use std::error::Error;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use forma_a2ui::agent::{Drawing, Message, ModelKit, Recorded, Reply, ToolCall, Usage};
use forma_a2ui::basic::{Column, List, Text};
use forma_a2ui::conversation::{Conversation, Conversations, Failed, Failure, Screen, Setup, Showing, Turn};
use forma_a2ui::testing::SurfacePage;
use forma_a2ui::typed::path;
use forma_a2ui::{basic, Catalog, Problem, Surface, ValidationConfig, Validator};
use forma_ag_ui::testing::TestPage;
use forma_server::{assets, RenderCtx};
use ring::digest::{digest, SHA384};
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::kit::{refused, Home, Server, You};

/// The builders of the club's catalog. In an application the build script below writes the file, and these lines
/// bring it in: `include!(concat!(env!("OUT_DIR"), "/club.rs"));`.
mod club {
    include!("components/club.rs");
}

/// The build script of the guide, as a function: `build.rs` of an application has these lines and no others.
mod build_script {
    fn main() -> std::io::Result<()> {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap_or_default());
        forma_a2ui::build::write_builders("admin/src/catalogs/club/generated/catalog.json", out.join("club.rs"))
    }

    /// Runs it, as Cargo does before it compiles an application.
    pub(super) fn run() -> std::io::Result<()> {
        main()
    }
}

use club::{Goal, GoalGive, GoalUnit};

/// The folder of the guide's catalog, from this crate.
macro_rules! of_the_catalog {
    ($file:literal) => {
        include_str!(concat!("../../../../e2e/agent-ui/guides/components/src/catalogs/club/", $file))
    };
}

/// The document of the club's catalog, and what a model is told of it: two files that the build of the page wrote.
const CLUB: &str = of_the_catalog!("generated/catalog.json");
const CLUB_INSTRUCTIONS: &str = of_the_catalog!("generated/instructions.md");

/// The most that one person gives at once, in euros.
const MOST: u64 = 500;

/// What a thread remembers: what came in for the roof, in euros.
#[derive(Default, Serialize, Deserialize)]
struct Fund {
    raised: u64,
}

struct Club;

/// The screen of the collection: a heading of the Basic Catalog, and the club's own component under it.
fn fund(raised: u64, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let roof = Goal::new().label("A new roof").raised(path("/raised")).target(5000);
    let roof = roof.amount(path("/gift")).give(GoalGive::new()).note("thanks");
    let mut surface = Surface::new("fund", catalogs)?;
    surface
        .add("root", Column::new().children(["title", "roof"]))?
        .add("title", Text::new().text("## What we collect for"))?
        .add("roof", roof)?
        .add("thanks", Text::new().text("Every gift is on the board in the hall."))?
        .data("/raised", json!(raised))?
        .data("/gift", json!(10))?;
    Ok(surface)
}

impl Conversation for Club {
    type Owner = You;
    type State = Fund;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(fund(showing.state.raised, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let Some(press) = turn.pressed("give") else {
            return Ok(());
        };
        // The amount is what a person typed. It counts as whole euros, from 1 to the most that one person gives.
        let gift = press.context.get("amount").and_then(Value::as_u64).filter(|gift| (1..=MOST).contains(gift));
        let Some(gift) = gift else {
            turn.refuse("GIFT_NOT_VALID");
            return Ok(());
        };
        turn.state.raised += gift;
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

/// A model that draws with both catalogs. What it is told of the club's is the text that the build wrote.
fn kit() -> Result<ModelKit, Box<dyn Error>> {
    let standard = serde_json::from_str(basic::CATALOG)?;
    let club = serde_json::from_str(CLUB)?;
    Ok(ModelKit::new(&standard, basic::INSTRUCTIONS)?.with_catalog(&club, CLUB_INSTRUCTIONS)?)
}

/// The compiled view of the club's catalog, as a build writes it.
#[derive(Embed)]
#[folder = "tests/fixtures/guide-components/"]
struct ClubViews;

/// The page of `kit`.
#[derive(Embed)]
#[folder = "tests/fixtures/served-page/"]
struct Built;

/// A file of the build, from either folder.
fn file(name: &str) -> Option<Vec<u8>> {
    let found = assets::asset_bytes::<Built>(name).or_else(|| assets::asset_bytes::<ClubViews>(name));
    found.map(|bytes| bytes.to_vec())
}

/// The manifest of a build that names the club's catalog: that of the page, with the club's view listed in it as the
/// build lists every file, by its digest. `ids` are the ids that the view is listed under: a second version of the
/// catalog has a view of its own in an application, and here the same one.
fn manifest(ids: &[&str]) -> String {
    let read = |text: String| serde_json::from_str::<Value>(&text).expect("JSON");
    let mut whole = read(assets::asset::<Built>("manifest.json").expect("the manifest"));
    let club = read(assets::asset::<ClubViews>("manifest.json").expect("the manifest"));
    let (_, listed) = club["catalogs"].as_object().expect("the catalogs").iter().next().expect("one catalog");
    for name in listed["views"].as_object().expect("the views").values().filter_map(Value::as_str) {
        let integrity = format!("sha384-{}", STANDARD.encode(digest(&SHA384, &file(name).expect("a view"))));
        whole["assets"][name] = json!({ "immutable": true, "integrity": integrity });
    }
    for &id in ids {
        whole["catalogs"][id] = listed.clone();
    }
    whole.to_string()
}

/// The server of the club, which draws with both catalogs.
fn start() -> Server<Club> {
    start_with(Club)
}

/// A server that draws with both catalogs.
fn start_with<C: Conversation<Owner = You>>(app: C) -> Server<C> {
    let (page, manifest) = (crate::kit::page(), manifest(&[club::CATALOG_ID]));
    let talk = crate::kit::with_setup(&page, |setup| {
        let setup = Setup { manifest: &manifest, file: &file, ..setup };
        Conversations::new(app, Setup { catalogs: &[basic::CATALOG, CLUB], ..setup })
    });
    Server::of(talk.expect("it starts"))
}

/// The first HTML of the page for the thread `name`.
async fn document<C: Conversation<Owner = You>>(server: &Server<C>, name: &str) -> String {
    let ctx = server.talk.serve(&You, name, RenderCtx::new()).await;
    crate::kit::page().render(&Home {}, &ctx).expect("the page").into_parts_unchecked().html
}

/// A piece of HTML without the marks that the page finds its places by.
fn without_marks(html: &str) -> String {
    let mut plain = String::new();
    for (at, part) in html.split("<!--").enumerate() {
        plain.push_str(if at == 0 { part } else { part.split_once("-->").map_or("", |(_, rest)| rest) });
    }
    plain
}

const GUIDE: &str = include_str!("../../../../docs/agent-ui/components.md");

/// The guide says it, so a test may look for it.
fn says(words: &str) -> &str {
    let flat = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(flat(GUIDE).contains(&flat(words)), "the guide says: {words}");
    words
}

#[test]
fn the_builders_are_what_the_build_script_writes_from_the_document() {
    let document: Value = serde_json::from_str(CLUB).expect("JSON");
    let written = forma_a2ui::build::builders(&document).expect("builders");
    assert_eq!(written, include_str!("components/club.rs"), "write it again with the example `write_builders`");
    assert_eq!(club::CATALOG_ID, document["catalogId"]);
    // The script names the document from the root of an application. Here there is none at that place, and the
    // script says which file it looked for.
    let refused = build_script::run().expect_err("no such file from this crate").to_string();
    assert!(refused.contains("admin/src/catalogs/club/generated/catalog.json"), "{refused}");
    says("`build.rs` beside `Cargo.toml`");
}

#[tokio::test]
async fn the_first_html_has_the_goal_as_the_view_draws_it_with_what_only_the_page_works_out_left_empty() {
    let server = start();
    let html = document(&server, "fund").await;
    // The heading is of the Basic Catalog, and the goal of the club's, in one surface.
    assert!(html.contains("What we collect for</h2>"), "{html}");
    let html = without_marks(&html);
    let goal = html.split("<div class=\"goal\"").nth(1).expect("the goal").split("</section>").next().expect("it ends");
    assert!(goal.contains("<strong>A new roof</strong>") && goal.contains("<p>0 of 5000 euros</p>"), "{goal}");
    // A default of the catalog, and a value that a rule of the catalog works out from it: the server has both.
    assert!(goal.contains("euros") && goal.contains("step=\"5\""), "{goal}");
    says("`step` is in the first HTML");
    // What a function of the page works out is what the catalog says that it is until then.
    assert!(goal.contains("<rect height=\"4\" width=\"0\">"), "{goal}");
    says("the bar is empty in the first HTML until the script of the page has run");
    // The child stands where the view puts it.
    let (before, after) = goal.split_once("Every gift is on the board in the hall.").expect("the note");
    assert!(before.contains("<button") && !after.contains("<button"), "{goal}");
}

#[tokio::test]
async fn a_press_brings_what_the_person_typed_and_the_server_holds_it_to_what_a_gift_can_be() {
    let server = start();
    let mut tab = server.tab("fund").await;
    let goal = tab.surface("fund").component("roof").expect("the goal").clone();
    assert_eq!(
        goal["@catalogId"],
        club::CATALOG_ID,
        "`add` names the catalog of a component that is not the surface's"
    );
    assert_eq!(goal["give"], json!({ "event": { "name": "give", "context": { "amount": { "@path": "/gift" } } } }));
    tab.write("fund", "/gift", 20);
    tab.run(tab.pressing("fund", "roof")).await.unwrap();
    assert_eq!(tab.surface("fund").data()["raised"], 20);
    assert_eq!(server.state("fund").await, json!({ "raised": 20 }));
    // A number that is no gift reaches `reply`, which refuses it with the code of the application.
    for wrong in [json!(0), json!(501), json!(2.5), json!(-3)] {
        tab.write("fund", "/gift", wrong.clone());
        let events = tab.run(tab.pressing("fund", "roof")).await.unwrap();
        assert_eq!(refused(&events), ["GIFT_NOT_VALID"], "{wrong}");
    }
    // What is no number at all does not: the catalog says that `amount` is one, and the conversation holds a press to it.
    for wrong in [json!("20"), json!({ "euros": 20 })] {
        tab.write("fund", "/gift", wrong.clone());
        let events = tab.run(tab.pressing("fund", "roof")).await.unwrap();
        assert_eq!(refused(&events), ["PRESS_REFUSED"], "{wrong}");
    }
    assert_eq!(server.state("fund").await, json!({ "raised": 20 }));
}

/// A club that collects for several things, one `Goal` for each. Whatever is pressed, it notes the amount.
struct Goals;

impl Conversation for Goals {
    type Owner = You;
    type State = Vec<Value>;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let goal = Goal::new().label(path("name")).raised(path("raised")).target(40).unit(GoalUnit::Hours);
        let mut surface = Surface::new("goals", showing.catalogs)?;
        surface
            .add("root", List::new().children(path("/goals").each("goal")))?
            .add("goal", goal.amount(path("gift")).give(GoalGive::new()))?
            .data(
                "/goals",
                json!([
                    { "name": "Paint the fence", "raised": 12, "gift": 1 },
                    { "name": "Mow the pitch", "raised": 3, "gift": 2 },
                ]),
            )?;
        Ok(surface.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if let Some(press) = turn.pressed("give") {
            turn.state.push(press.context["amount"].clone());
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

#[tokio::test]
async fn in_a_list_an_action_brings_what_the_row_of_its_component_holds() {
    let server = start_with(Goals);
    let mut tab = server.tab("goals").await;
    assert_eq!(tab.surface("goals").component("goal").expect("the goal")["unit"], "hours");
    says("`.unit(GoalUnit::Hours)`");
    says("bind it to the id in the row, and let the action bring it");
    // The call as the guide on testing writes it: the surface, the component, the setting of the action, and the row.
    for row in ["/goals/1", "/goals/0"] {
        tab.run(tab.raising("goals", "goal", "give", row)).await.unwrap();
    }
    assert_eq!(server.state("goals").await, json!([2, 1]));
}

#[test]
fn a_setting_that_the_catalog_does_not_have_is_refused_with_its_place_and_a_required_one_is_in_the_type() {
    let catalogs: Vec<Arc<Catalog>> = [basic::CATALOG, CLUB]
        .iter()
        .map(|text| Arc::new(Catalog::from_json(&serde_json::from_str(text).expect("JSON")).expect("a catalog")))
        .collect();
    let mut surface = Surface::new("fund", &catalogs).expect("a surface");
    let wrong =
        json!({ "@catalogId": club::CATALOG_ID, "label": "A new roof", "raised": 0, "target": 5000, "colour": "red" });
    let Err(problems) = surface.component("roof", "Goal", wrong) else { panic!("it is refused") };
    assert!(problems.iter().any(|problem| problem.to_string().contains("colour")), "{problems:?}");
    // A target that is no number: the check of `add` finds what the type of a builder cannot say.
    let unit = surface.component(
        "hours",
        "Goal",
        json!({ "@catalogId": club::CATALOG_ID, "label": "x", "raised": 0, "target": 1, "unit": "days" }),
    );
    assert!(unit.is_err());
}

/// One answer of a model: a call of the kit's tool with these components.
fn answer(components: &Value) -> Reply {
    let arguments = json!({ "components": components }).to_string();
    Reply {
        calls: vec![ToolCall { name: "draw_surface".to_owned(), arguments }],
        cut_off: false,
        usage: Usage::default(),
    }
}

#[tokio::test]
async fn a_model_reads_the_sentences_of_the_catalog_and_draws_the_component_without_naming_a_catalog() {
    let kit = kit().expect("a kit");
    let drawn = json!([
        { "id": "root", "component": "Column", "children": ["pitch"] },
        { "id": "pitch", "component": "Goal", "label": "Floodlights", "raised": 300, "target": 1200, "unit": "hours" },
    ]);
    let model = Recorded::new([answer(&drawn)]);
    let mut shown = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let drawing = Drawing::new("answer", vec![Message::User("How far are the floodlights?".to_owned())]);
    let messages = kit.draw(&model, &mut shown, &drawing, &mut Vec::new()).await.expect("it is drawn");
    assert_eq!(messages.len(), 1);
    let pitch = shown.surface("answer").and_then(|surface| surface.component("pitch")).expect("the goal");
    assert_eq!(pitch["@catalogId"], club::CATALOG_ID);
    // What the model was told: the description of the component, each sentence of a setting, and how an action is written.
    let [asked] = &model.asked()[..] else { panic!("one request") };
    for sentence in [
        "How far a collection is: what came in, of what is needed.",
        "What is needed. More than 0.",
        "unit?: \"euros\" | \"hours\" = \"euros\"",
        "Write \"give\" as {\"event\": {\"name\": \"give\"",
    ] {
        assert!(asked.system.contains(sentence), "{sentence}");
    }
    // Nothing of the drawing is in it: not a rule of `derive`, and not a word of the view.
    assert!(!asked.system.contains("filled") && !asked.system.contains("goal-bar"), "what is not in the document");
}

/// The document of the catalog as a release after the first has it: another id, and a better sentence.
fn second_version() -> Arc<Catalog> {
    let next =
        CLUB.replace("/club/v1/", "/club/v2/").replace("What came in so far.", "What came in so far, in the unit.");
    assert!(next.contains("in the unit.") && !next.contains("/club/v1/"), "the document has changed its form");
    Arc::new(Catalog::from_json(&serde_json::from_str(&next).expect("JSON")).expect("a catalog"))
}

/// A page of the thread `fund` that was built with these catalogs, before it has asked for anything.
async fn page_with<C: Conversation<Owner = You>>(server: &Server<C>, catalogs: Vec<Arc<Catalog>>) -> SurfacePage {
    let id = server.talk.open(&You, "fund").await;
    let router = axum::Router::new().route("/agent", server.talk.agent());
    SurfacePage::new(TestPage::new(router, "/agent").on_thread(id.as_str()).naming_runs(), catalogs)
}

/// The builders of this module are those of the first version, so the server here is the older side and the page the
/// newer one. What is held is the same from either side: the two share the Basic Catalog, and not the club's.
#[tokio::test]
async fn a_page_with_another_version_is_not_drawn_for_and_one_with_no_catalog_in_common_is_refused() {
    let server = start();
    let standard = Arc::clone(&server.talk.catalogs()[0]);
    let mut other = page_with(&server, vec![standard, second_version()]).await;
    other.reload().await.expect("the thread");
    let mut paint = other.request();
    paint.forwarded_props = Some(json!({ "forma": { "paint": { "version": 1 } } }));
    // The run ends with an error, and no part of the screen reaches the page.
    let events = other.run(paint).await.expect("a run");
    let failed = events.iter().map(|event| json!(event)).find(|event| event["type"] == "RUN_ERROR");
    assert_eq!(failed.expect("the run failed")["code"], says("`REPLY_FAILED`").trim_matches('`'));
    assert_eq!(other.surface_ids().count(), 0);
    says("The assistant could not finish. Look at the page before you try again.");

    // With no catalog in common the request is refused before any run.
    let mut alone = page_with(&server, vec![second_version()]).await;
    alone.reload().await.expect("the thread");
    let mut paint = alone.request();
    paint.forwarded_props = Some(json!({ "forma": { "paint": { "version": 1 } } }));
    let refused = alone.run(paint).await.expect_err("nothing in common");
    assert_eq!((refused.status, refused.code.as_str()), (422, says("`A2UI_CATALOG_MISMATCH`").trim_matches('`')));

    // A page that is loaded then has the catalogs of the server, and its screen.
    let tab = server.tab("fund").await;
    assert!(tab.surface("fund").component("roof").is_some());
}

/// An agent with a database of its own, which here is a count of what was written to it.
struct Ledger {
    written: Arc<AtomicU32>,
    /// Whether `reply` begins with `turn.show()`.
    shows_first: bool,
    /// Whether the goal is on the screen only when something came in, as a receipt is.
    comes_later: bool,
}

impl Conversation for Ledger {
    type Owner = You;
    type State = Fund;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        if self.comes_later && showing.state.raised == 0 {
            return Ok(Screen::empty());
        }
        Ok(fund(showing.state.raised, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if self.shows_first {
            turn.show().await?;
        }
        self.written.fetch_add(1, Ordering::SeqCst);
        turn.state.raised += 1;
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

#[tokio::test]
async fn on_an_older_page_reply_has_run_before_show_fails_and_one_that_shows_first_has_done_nothing() {
    says("**The thread is as it was, but `reply` has run.**");
    says("begin `reply` with `turn.show().await?`");
    says("That helps only if the component is on the screen already.");
    for (shows_first, comes_later, wanted) in [(false, false, 1), (true, false, 0), (true, true, 1)] {
        let written = Arc::new(AtomicU32::new(0));
        let server = start_with(Ledger { written: Arc::clone(&written), shows_first, comes_later });
        let standard = Arc::clone(&server.talk.catalogs()[0]);
        let mut older = page_with(&server, vec![standard, second_version()]).await;
        older.reload().await.expect("the thread");
        let before = server.state("fund").await;
        // A first `show` that succeeds saves the thread, which has no gift in it yet.
        let before = if comes_later { json!({ "raised": 0 }) } else { before };
        let events = older.run(older.saying("20 for the roof")).await.expect("a run");
        assert!(events.iter().any(|event| json!(event)["code"] == "REPLY_FAILED"), "{events:?}");
        assert_eq!(written.load(Ordering::SeqCst), wanted, "shows first: {shows_first}, comes later: {comes_later}");
        assert_eq!(server.state("fund").await, before, "the thread is as it was");

        // With no catalog in common the request is refused before `reply`.
        let mut alone = page_with(&server, vec![second_version()]).await;
        alone.reload().await.expect("the thread");
        alone.run(alone.saying("20 for the roof")).await.expect_err("nothing in common");
        assert_eq!(written.load(Ordering::SeqCst), wanted);

        // On a page of today it is written once, either way.
        let mut tab = server.tab("fund").await;
        tab.run(tab.saying("20 for the roof")).await.unwrap();
        assert_eq!(written.load(Ordering::SeqCst), wanted + 1);
        assert_eq!(tab.surface("fund").data()["raised"], 1);
    }
}

#[test]
fn a_server_whose_build_did_not_name_the_catalog_does_not_start() {
    // The manifest of the page alone, as a build writes it that was not told of the club's catalog.
    let page = crate::kit::page();
    let unnamed = crate::kit::with_setup(&page, |setup| {
        Conversations::new(Club, Setup { catalogs: &[basic::CATALOG, CLUB], ..setup }).err()
    });
    let said = unnamed.expect("it does not start").to_string();
    assert!(said.contains(club::CATALOG_ID) || said.contains("Goal"), "{said}");
    says("does not start, and says which views are missing");
}
