//! The Rust of `docs/agent-ui/conversation.md`, word for word, and tests that hold what the guide says of it.

use axum::body::{to_bytes, Body};
use axum::http::Request;
use forma_ag_ui::types::ResumeEntryStatus as Status;
use tower::ServiceExt;

use forma_a2ui::conversation::ThreadId;
use forma_ag_ui::testing::TestPage;

use crate::kit::{kinds, refused, Home, Server, You};

/// The first block of the guide: the smallest conversation that works.
mod smallest {
    use crate::kit::You;

    use forma_a2ui::basic::{Column, Text};
    use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};
    use forma_a2ui::Surface;
    use serde::{Deserialize, Serialize};

    /// What a thread remembers.
    #[derive(Default, Serialize, Deserialize)]
    struct Packing {
        things: Vec<String>,
    }

    struct Packer;

    impl Conversation for Packer {
        type Owner = You;
        type State = Packing;

        async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
            let things = &showing.state.things;
            let mut surface = Surface::new("packing", showing.catalogs)?;
            surface
                .add("root", Column::new().children(["count", "things"]))?
                .add("count", Text::new().text(format!("{} to pack", things.len())))?
                .add("things", Text::new().text(things.join(", ")))?;
            Ok(surface.into())
        }

        async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
            if let Some(words) = turn.said() {
                turn.state.things.push(words.to_owned());
            }
            turn.show().await
        }

        fn failed(&self, failure: &Failure<'_>) {
            eprintln!("{failure}");
        }
    }

    /// The conversation of the block, for the test below.
    pub(super) fn packer() -> impl Conversation<Owner = You> {
        Packer
    }
}

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::get;
use axum::Router;
use forma_a2ui::basic::{self, Button, Column, List, Text, TextField};
use forma_a2ui::conversation::{
    Conversation, Conversations, Failed, Failure, Screen, Setup, Showing, StartError, Turn,
};
use forma_a2ui::typed::{path, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use forma_ag_ui::types::{Interrupt, ResumeEntryStatus};
use forma_server::{PageHandle, PageResponse, RenderCtx};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The most that the list takes, and the longest name of a thing.
const MOST: usize = 20;
const LONGEST: usize = 40;
/// What people pack for most trips.
const USUAL: [&str; 3] = ["Passport", "Charger", "Toothbrush"];

/// What a thread remembers.
#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Packing {
    things: Vec<String>,
}

struct Packer;

/// The screen of the list: what is on it, a field for one more thing, and two buttons.
fn list(packing: &Packing, draft: &str, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let rows: Vec<Value> = packing.things.iter().map(|name| json!({ "name": name })).collect();
    // The press brings what stands in the field: its context is bound to the same place in the data.
    let add = Event::new("add").context("name", path("/draft"));
    let mut surface = Surface::new("packing", catalogs)?;
    surface
        .add("root", Column::new().children(["count", "things", "draft", "add", "empty"]))?
        .add("count", Text::new().text(format!("{} to pack", rows.len())))?
        .add("things", List::new().children(path("/things").each("thing")))?
        .add("thing", Text::new().text(path("name")))?
        .add("draft", TextField::new().label("One more thing").value(path("/draft")))?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .add("empty", Button::new().child("empty_label").action(Event::new("empty")))?
        .add("empty_label", Text::new().text("Empty the list"))?
        .data("/things", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model(); // so that each request says what stands in the field
    Ok(surface)
}

impl Conversation for Packer {
    type Owner = You;
    type State = Packing;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let draft = showing.entered.text("packing", "draft");
        Ok(list(showing.state, draft, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        // The answer to the question below. Only a yes empties the list.
        if let Some(answer) = turn.input.answers().first() {
            if answer.entry.status == ResumeEntryStatus::Resolved {
                turn.state.things.clear();
            }
            return turn.show().await;
        }
        if turn.pressed("empty").is_some() {
            // The run ends with the question, and the next request brings the answer.
            turn.ask([Interrupt {
                id: format!("{}/empty", turn.input.run_id()),
                reason: "approval".to_owned(),
                message: Some("Empty the list? It cannot be brought back.".to_owned()),
                ..Interrupt::default()
            }]);
            return Ok(());
        }
        if turn.said() == Some("what did I forget") {
            return forgotten(turn).await;
        }
        if turn.pressed("done").is_some() {
            return turn.remove("forgotten").await;
        }
        // One more thing: typed into the field and sent with the button, or said in words.
        let said = turn.said().map(str::to_owned);
        let typed = turn.pressed("add").and_then(|add| add.context.get("name")?.as_str().map(str::to_owned));
        // A person typed it, so it is held to what a thing can be.
        let thing: String = typed.or(said).unwrap_or_default().trim().chars().take(LONGEST).collect();
        if thing.is_empty() {
            return Ok(());
        }
        if turn.state.things.len() >= MOST {
            // Nothing is changed. The page has words for this code, and keeps what the person typed.
            turn.refuse("LIST_FULL");
            return Ok(());
        }
        turn.state.things.push(thing.clone());
        turn.entered.set("packing", "draft", json!(""));
        turn.show().await?;
        turn.say(format!("{thing} is on the list.")).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

/// One more message for the second screen: components that come, or that come anew.
fn later(components: Value) -> Value {
    json!({ "version": "1.0", "updateComponents": { "surfaceId": "forgotten", "components": components } })
}

/// A second screen, which is written while the run is open: one message of A2UI after another.
async fn forgotten(turn: &mut Turn<'_, Packer>) -> Result<(), Failed> {
    turn.show().await?; // the list first, in this run
    if turn.shown().surface("forgotten").is_some() {
        turn.remove("forgotten").await?; // asked a second time: it is written anew
    }
    let mut page = turn.shown();
    let missing: Vec<&str> =
        USUAL.into_iter().filter(|usual| !turn.state.things.iter().any(|thing| thing == usual)).collect();
    let children: Vec<&str> = ["title"].into_iter().chain(missing.iter().copied()).chain(["done"]).collect();
    let text = |id: &str, text: &str| json!({ "id": id, "component": "Text", "text": text });
    let mut parts = vec![json!({ "version": "1.0", "createSurface": {
        "surfaceId": "forgotten",
        "catalogId": basic::CATALOG_ID,
        "components": [
            { "id": "root", "component": "Column", "children": children },
            text("title", "Often packed, and not on your list"),
        ],
    } })];
    parts.extend(missing.iter().map(|usual| later(json!([text(usual, usual)]))));
    parts.push(later(json!([
        { "id": "done", "component": "Button", "child": "done_label", "action": { "event": { "name": "done" } } },
        text("done_label", "Done"),
    ])));
    for part in parts {
        page.check(&part)?; // nothing that is not valid is sent
        turn.write("forgotten", &page, &[part]).await?;
    }
    // Written to its end: only now can its button be used.
    turn.written("forgotten", &page).await
}

#[derive(Clone)]
struct App {
    talk: Conversations<Packer>,
    page: PageHandle<Home>,
}

/// The page. `serve` puts the screen of this person's thread `packing` into its place.
async fn home(State(app): State<App>) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Packing");
    let ctx = app.talk.serve(&You, "packing", ctx).await;
    app.page.render(&Home {}, &ctx).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

fn routes(setup: Setup<'_>, page: PageHandle<Home>) -> Result<Router, StartError> {
    let talk = Conversations::new(Packer, setup)?;
    let routes = Router::new().route("/", get(home)).route("/agent", talk.agent()).with_state(App { talk, page });
    Ok(routes)
}

/// The things that a tab shows, and what stands in its field.
fn shown(tab: &forma_a2ui::testing::SurfacePage) -> (Vec<String>, String) {
    let data = tab.surface("packing").data();
    let things = data["things"].as_array().cloned().unwrap_or_default();
    let things = things.iter().map(|row| row["name"].as_str().unwrap().to_owned()).collect();
    (things, data["draft"].as_str().unwrap_or_default().to_owned())
}

/// What a person reads on a surface, from the top: each text, and the word on each button.
fn texts(tab: &forma_a2ui::testing::SurfacePage, surface_id: &str) -> Vec<String> {
    let surface = tab.surface(surface_id);
    let children = surface.component("root").and_then(|root| root["children"].as_array().cloned());
    let read = |id: &str| {
        let component = surface.component(id)?;
        let label = component.get("child").and_then(Value::as_str).and_then(|label| surface.component(label));
        label.unwrap_or(component)["text"].as_str().map(str::to_owned)
    };
    children.unwrap_or_default().iter().filter_map(Value::as_str).filter_map(read).collect()
}

#[tokio::test]
async fn the_smallest_conversation_remembers_what_is_said_and_shows_it() {
    let server = Server::start(smallest::packer());
    let mut tab = server.tab("packing").await;
    assert_eq!(texts(&tab, "packing"), ["0 to pack", ""]);
    tab.run(tab.saying("Socks")).await.unwrap();
    tab.run(tab.saying("Map")).await.unwrap();
    assert_eq!(texts(&tab, "packing"), ["2 to pack", "Socks, Map"]);
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Map"] }));
}

#[tokio::test]
async fn the_first_response_has_the_screen_as_the_thread_has_it_and_the_agents_route_answers() {
    let page = crate::kit::page();
    let routes = crate::kit::with_setup(&page.clone(), |setup| routes(setup, page)).expect("it starts");
    let document = || async {
        let response = routes.clone().oneshot(Request::get("/").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let html = to_bytes(response.into_body(), 1 << 20).await.unwrap();
        String::from_utf8(html.to_vec()).unwrap()
    };
    let html = document().await;
    assert!(html.contains(">0 to pack<"), "{html}");
    // The place names the thread, which the handler named and no request did.
    let id = ThreadId::of(&You, "packing");
    assert!(html.contains(&format!("data-forma-thread=\"{id}\"")), "{html}");
    // A page talks with the agent on that route, and the page that is loaded then has what was said in its first HTML.
    let mut tab = TestPage::new(routes.clone(), "/agent").on_thread(id.as_str()).naming_runs();
    tab.run(tab.saying("Socks")).await.unwrap();
    assert_eq!(tab.last_words(), "Socks is on the list.");
    let html = document().await;
    assert!(html.contains(">1 to pack<") && html.contains(">Socks<"), "{html}");
    // A request that names a thread which no handler named is refused: no request makes one.
    let mut stranger = TestPage::new(routes.clone(), "/agent").on_thread(ThreadId::of(&You, "another").as_str());
    let refused = stranger.run(stranger.saying("Socks")).await.unwrap_err();
    assert!((400..500).contains(&refused.status), "{refused:?}");
}

#[tokio::test]
async fn a_person_adds_by_the_button_and_in_words_and_a_full_list_is_refused_with_a_code() {
    let server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    tab.write("packing", "/draft", "  Socks ");
    tab.run(tab.pressing("packing", "add")).await.unwrap();
    // The name is trimmed, the field is emptied, and the agent says what it did.
    assert_eq!(shown(&tab), (vec!["Socks".to_owned()], String::new()));
    assert_eq!(tab.last_words(), "Socks is on the list.");
    let events = tab.run(tab.saying("Map")).await.unwrap();
    assert_eq!(shown(&tab).0, ["Socks", "Map"]);
    assert_eq!(tab.last_words(), "Map is on the list.");
    // No event of a run carries the state: a page has the surfaces and the words.
    assert!(!kinds(&events).iter().any(|kind| kind.starts_with("STATE_")), "{:?}", kinds(&events));
    // A name is held to its length.
    tab.run(tab.saying(&"x".repeat(500))).await.unwrap();
    assert_eq!(shown(&tab).0[2].len(), LONGEST);

    for at in 3..MOST {
        tab.run(tab.saying(&format!("Thing {at}"))).await.unwrap();
    }
    tab.write("packing", "/draft", "One too many");
    let events = tab.run(tab.pressing("packing", "add")).await.unwrap();
    assert_eq!(refused(&events), ["LIST_FULL"]);
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
    let (things, draft) = shown(&tab);
    assert_eq!((things.len(), draft.as_str()), (MOST, "One too many"));
    assert_eq!(server.state("packing").await["things"].as_array().unwrap().len(), MOST);
}

#[tokio::test]
async fn a_state_that_a_page_sends_is_not_read() {
    let server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    tab.run(tab.saying("Socks")).await.unwrap();
    let mut forged = tab.saying("Map");
    forged.state = Some(json!({ "things": ["Gold"] }));
    tab.run(forged).await.unwrap();
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Map"] }));
}

#[tokio::test]
async fn the_agent_asks_before_it_empties_the_list_and_only_a_yes_does_it() {
    let server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    tab.run(tab.saying("Socks")).await.unwrap();
    for (answer, left) in [(Status::Cancelled, 1), (Status::Resolved, 0)] {
        let events = tab.run(tab.pressing("packing", "empty")).await.unwrap();
        assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
        let [question] = tab.questions() else { panic!("one question: {:?}", tab.questions()) };
        assert_eq!(question.message.as_deref(), Some("Empty the list? It cannot be brought back."));
        // Until it is answered the thread takes nothing else: a sentence gets the question again, and is not heard.
        tab.run(tab.saying("Map")).await.unwrap();
        assert_eq!(tab.questions().len(), 1);
        assert_eq!(shown(&tab).0, ["Socks"], "nothing is done before the answer");
        tab.run(tab.answering(&answer, None)).await.unwrap();
        assert_eq!(shown(&tab).0.len(), left);
        assert!(tab.questions().is_empty());
    }
}

#[tokio::test]
async fn a_second_screen_is_written_piece_by_piece_beside_the_first_and_its_button_takes_it_away() {
    let server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    tab.run(tab.saying("Charger")).await.unwrap();
    let events = tab.run(tab.saying("what did I forget")).await.unwrap();
    assert_eq!(texts(&tab, "forgotten"), ["Often packed, and not on your list", "Passport", "Toothbrush", "Done"]);
    assert_eq!(shown(&tab).0, ["Charger"], "the list stays as it was");
    // One message for the surface, one for each thing, one for the button: each is an event of its own.
    let pieces = kinds(&events).iter().filter(|kind| kind.starts_with("ACTIVITY_")).count();
    assert!(pieces >= 4, "{:?}", kinds(&events));
    // Asked a second time, it is written anew and not twice.
    tab.run(tab.saying("Passport")).await.unwrap();
    tab.run(tab.saying("what did I forget")).await.unwrap();
    assert_eq!(texts(&tab, "forgotten"), ["Often packed, and not on your list", "Toothbrush", "Done"]);
    tab.run(tab.pressing("forgotten", "done")).await.unwrap();
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["packing"]);
}

#[tokio::test]
async fn a_second_tab_acts_on_the_list_as_it_is_and_a_button_that_is_gone_is_refused() {
    let server = Server::start(Packer);
    let mut first = server.tab("packing").await;
    first.run(first.saying("Socks")).await.unwrap();
    first.run(first.saying("what did I forget")).await.unwrap();
    // A second tab opens, and has all of it: the list, and the screen that was written.
    let mut second = server.tab("packing").await;
    assert_eq!(shown(&second).0, ["Socks"]);
    assert_eq!(second.surface_ids().collect::<Vec<_>>(), ["forgotten", "packing"]);
    second.run(second.saying("Map")).await.unwrap();
    // The first tab still shows one thing. Its press adds to the list of the thread, and it is sent all of it.
    assert_eq!(shown(&first).0, ["Socks"]);
    first.write("packing", "/draft", "Hat");
    first.run(first.pressing("packing", "add")).await.unwrap();
    assert_eq!(shown(&first).0, ["Socks", "Map", "Hat"]);
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Map", "Hat"] }));

    // The second tab takes the second screen away. The first one still shows its button.
    second.run(second.pressing("forgotten", "done")).await.unwrap();
    let events = first.run(first.pressing("forgotten", "done")).await.unwrap();
    assert_eq!(refused(&events), ["PRESS_REFUSED"]);
    assert_eq!(first.surface_ids().collect::<Vec<_>>(), ["packing"], "the page is as the thread is");
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Map", "Hat"] }));
}
