//! The Rust of `docs/agent-ui/conversation.md`, word for word, and tests that hold what the guide says of it.

use axum::body::{to_bytes, Body};
use axum::http::Request;
use forma_ag_ui::types::ResumeEntryStatus as Status;
use tower::ServiceExt;

use forma_a2ui::conversation::ThreadId;
use forma_ag_ui::testing::TestPage;

use crate::kit::{kinds, refused, Hiccup, Home, Server, You};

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
use forma_a2ui::basic::{self, Button, Column, List, Row, Text, TextField};
use forma_a2ui::conversation::{
    Conversation, Conversations, Failed, Failure, Screen, Setup, Showing, StartError, Turn,
};
use forma_a2ui::typed::{path, Accessibility, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use forma_ag_ui::types::Interrupt;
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
    /// The question that was answered last. Its answer can come a second time, and is then not acted on again.
    answered: String,
}

struct Packer;

/// The screen of the list: what is on it, each with a button, then a field for one more thing, and two buttons.
fn list(packing: &Packing, draft: &str, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let row = |name: &String| json!({ "name": name, "take_off": format!("Take off {name}") });
    let rows: Vec<Value> = packing.things.iter().map(row).collect();
    // The press brings what stands in the field: its context is bound to the same place in the data.
    let add = Event::new("add").context("name", path("/draft"));
    // The button of a row brings the name in that row. A screen reader says the name too, where the same words on
    // every button would sound the same.
    let take_off = Event::new("take_off").context("name", path("name"));
    let named = Accessibility::new().label(path("take_off"));
    let mut surface = Surface::new("packing", catalogs)?;
    surface
        .add("root", Column::new().children(["count", "things", "draft", "add", "empty"]))?
        .add("count", Text::new().text(format!("{} to pack", rows.len())))?
        .add("things", List::new().children(path("/things").each("thing")))?
        .add("thing", Row::new().children(["name", "take_off"]))?
        .add("name", Text::new().text(path("name")))?
        .add("take_off", Button::new().child("take_off_label").action(take_off).accessibility(named))?
        .add("take_off_label", Text::new().text("Take off"))?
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
        // The answer to the question below. Only a yes empties the list, and only once: a page that did not hear of
        // the run which took its answer sends it again, and `answered` says whether that run did its work.
        if let Some(answer) = turn.answers().into_iter().next().cloned() {
            let is_new = turn.state.answered != answer.interrupt.id;
            if is_new && answer.is_yes() {
                turn.state.things.clear();
            }
            turn.state.answered = answer.interrupt.id;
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
        if let Some(press) = turn.pressed("take_off") {
            // The name is what the page sent. One that is not on the list, or not any more, takes nothing off it.
            let name = press.text("name");
            if let Some(at) = turn.state.things.iter().position(|thing| *thing == name) {
                turn.state.things.remove(at);
            }
            return turn.show().await;
        }
        // One more thing: typed into the field and sent with the button, or said in words.
        let said = turn.said().map(str::to_owned);
        let typed = turn.pressed("add").map(|add| add.text("name").to_owned());
        // A person typed it, so it is held to what a thing can be.
        let thing: String = typed.or(said).unwrap_or_default().trim().chars().take(LONGEST).collect();
        if thing.is_empty() {
            return Ok(()); // nothing was said or typed, or the press was refused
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

/// One more message for the second surface: components that come, or that come anew.
fn later(components: Value) -> Value {
    json!({ "version": "1.0", "updateComponents": { "surfaceId": "forgotten", "components": components } })
}

/// A second surface, which is written while the run is open: one message of A2UI after another.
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
    // A Text reads Markdown in what a person typed, and HTML stays text.
    tab.run(tab.saying("1. Rope")).await.unwrap();
    tab.run(tab.saying("# Hat")).await.unwrap();
    tab.run(tab.saying("<b>Map</b>")).await.unwrap();
    let html = document().await;
    assert!(html.contains("<li>Rope</li></ol>") && html.contains("Hat</h1>"), "{html}");
    assert!(html.contains("&lt;b&gt;Map") && !html.contains("<b>"), "{html}");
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
async fn nothing_is_added_for_an_empty_field() {
    let server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    for typed in ["", "   "] {
        tab.write("packing", "/draft", typed);
        tab.run(tab.pressing("packing", "add")).await.unwrap();
        assert!(shown(&tab).0.is_empty(), "{:?}", shown(&tab));
    }
    assert!(tab.messages().all(|message| !matches!(message, forma_ag_ui::types::Message::Assistant(_))), "no words");
    tab.write("packing", "/draft", "Socks");
    tab.run(tab.pressing("packing", "add")).await.unwrap();
    assert_eq!(shown(&tab).0, ["Socks"]);
}

#[tokio::test]
async fn the_button_of_a_row_takes_its_own_thing_off_and_a_row_that_is_gone_takes_nothing() {
    let server = Server::start(Packer);
    let mut first = server.tab("packing").await;
    for thing in ["Socks", "Map", "Hat"] {
        first.run(first.saying(thing)).await.unwrap();
    }
    let mut second = server.tab("packing").await;
    let off = |tab: &forma_a2ui::testing::SurfacePage, row| tab.raising("packing", "take_off", "action", row);
    // A path without a slash is read from the row.
    second.run(off(&second, "/things/1")).await.unwrap();
    assert_eq!(shown(&second).0, ["Socks", "Hat"]);
    // The first tab still shows the map. Its press is taken, because the thread has such a button, and finds nothing.
    assert_eq!(shown(&first).0, ["Socks", "Map", "Hat"]);
    let events = first.run(off(&first, "/things/1")).await.unwrap();
    assert!(refused(&events).is_empty());
    assert_eq!(shown(&first).0, ["Socks", "Hat"]);
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Hat"], "answered": "" }));
}

/// What `reply` is told of a press that the conversation refused, on a screen that has lost its button by then.
mod refusing {
    use std::sync::{Arc, Mutex};

    use forma_a2ui::basic::{Button, Column, Text};
    use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};
    use forma_a2ui::typed::Event;
    use forma_a2ui::Surface;

    use crate::kit::You;

    /// For each call of `reply`: what was said, whether the button was pressed, and whether the press was refused.
    pub(super) type Calls = Arc<Mutex<Vec<(Option<String>, bool, bool)>>>;

    pub(super) struct Once(pub(super) Calls);

    impl Conversation for Once {
        type Owner = You;
        /// Whether the button was used.
        type State = bool;

        async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
            let mut surface = Surface::new("once", showing.catalogs)?;
            if *showing.state {
                surface.add("root", Text::new().text("Done"))?;
            } else {
                surface
                    .add("root", Column::new().children(["go"]))?
                    .add("go", Button::new().child("go_label").action(Event::new("go")))?
                    .add("go_label", Text::new().text("Go"))?;
            }
            Ok(surface.into())
        }

        async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
            let is_pressed = turn.pressed("go").is_some();
            let call = (turn.said().map(str::to_owned), is_pressed, turn.refused().is_some());
            self.0.lock().unwrap().push(call);
            if is_pressed {
                turn.state = true;
                turn.show().await?;
            }
            Ok(())
        }

        fn failed(&self, _: &Failure<'_>) {}
    }
}

#[tokio::test]
async fn reply_is_called_for_a_refused_press_and_only_refused_says_so() {
    let calls = refusing::Calls::default();
    let server = Server::start(refusing::Once(Arc::clone(&calls)));
    let mut first = server.tab("once").await;
    let mut second = server.tab("once").await;
    second.run(second.pressing("once", "go")).await.unwrap();
    let events = first.run(first.pressing("once", "go")).await.unwrap();
    assert_eq!(refused(&events), ["PRESS_REFUSED"]);
    assert_eq!(*calls.lock().unwrap(), [(None, true, false), (None, false, true)]);
    assert!(first.surface("once").component("go").is_none(), "the page is sent the screen as it is");
}

#[tokio::test]
async fn after_a_start_that_lost_the_threads_an_old_page_is_refused_and_keeps_its_screen() {
    let mut server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    tab.run(tab.saying("Socks")).await.unwrap();
    server.start_again(Packer);
    for request in [tab.saying("Map"), tab.pressing("packing", "empty")] {
        let refused = tab.run(request).await.unwrap_err();
        // `scripts/agent-ui-guides.test.mjs` holds what a person reads for this code.
        assert_eq!((refused.status, refused.code.as_str()), (403, "THREAD_NOT_YOURS"));
        assert_eq!(shown(&tab).0, ["Socks"], "no screen comes, and the old one stays");
    }
    // The page that is loaded again begins with an empty thread, and works.
    let mut tab = server.tab("packing").await;
    assert!(shown(&tab).0.is_empty());
    tab.run(tab.saying("Map")).await.unwrap();
    assert_eq!(shown(&tab).0, ["Map"]);
}

#[tokio::test]
async fn a_state_that_a_page_sends_is_not_read() {
    let server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    tab.run(tab.saying("Socks")).await.unwrap();
    let mut forged = tab.saying("Map");
    forged.state = Some(json!({ "things": ["Gold"] }));
    tab.run(forged).await.unwrap();
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Map"], "answered": "" }));
}

#[tokio::test]
async fn the_agent_asks_before_it_empties_the_list_and_only_a_yes_does_it() {
    let server = Server::start(Packer);
    let mut tab = server.tab("packing").await;
    tab.run(tab.saying("Socks")).await.unwrap();
    // The no of our page, the no of another client, something that says neither, and the yes.
    let no = json!({ "approved": false });
    let neither = json!({ "note": "later" });
    for (answer, payload, left) in [
        (Status::Cancelled, None, 1),
        (Status::Resolved, Some(&no), 1),
        (Status::Resolved, Some(&neither), 1),
        (Status::Resolved, None, 0),
    ] {
        let events = tab.run(tab.pressing("packing", "empty")).await.unwrap();
        assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
        let [question] = tab.questions() else { panic!("one question: {:?}", tab.questions()) };
        assert_eq!(question.message.as_deref(), Some("Empty the list? It cannot be brought back."));
        // Until it is answered the thread takes nothing else: a sentence gets the question again, and is not heard.
        tab.run(tab.saying("Map")).await.unwrap();
        assert_eq!(tab.questions().len(), 1);
        assert_eq!(shown(&tab).0, ["Socks"], "nothing is done before the answer");
        tab.run(tab.answering(&answer, payload)).await.unwrap();
        assert_eq!(shown(&tab).0.len(), left, "{answer:?} {payload:?}");
        assert!(tab.questions().is_empty());
    }
}

#[tokio::test]
async fn an_answer_that_comes_again_does_its_work_after_a_run_that_failed_and_nothing_when_it_was_done() {
    let store = Arc::new(Hiccup::default());
    let server = Server::start_on(Packer, Arc::clone(&store));
    let mut tab = server.tab("packing").await;
    tab.run(tab.saying("Socks")).await.unwrap();
    tab.run(tab.pressing("packing", "empty")).await.unwrap();
    let yes = tab.answering(&Status::Resolved, None);
    let again = |tab: &forma_a2ui::testing::SurfacePage| {
        let mut request = tab.request();
        request.resume.clone_from(&yes.resume);
        request
    };

    // The run that takes the yes fails where `show` saves: the store is away for a moment. Nothing was emptied, and the
    // thread has the answer all the same.
    store.fail_save(2);
    let events = tab.run(yes.clone()).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_ERROR"));
    assert_eq!(tab.failed(), Some("THREAD_NOT_SAVED"));
    assert_eq!(server.state("packing").await["things"], json!(["Socks"]));

    // The person sends the same answer again. It is none that the thread waits for, and it does its work now.
    crate::kit::open(&mut tab).await;
    let events = tab.run(again(&tab)).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
    assert_eq!((tab.failed(), shown(&tab).0.len()), (None, 0));
    assert!(tab.questions().is_empty());

    // A tab that never heard of that run sends it once more, after something was added. Nothing is done a second time.
    tab.run(tab.saying("Map")).await.unwrap();
    tab.run(again(&tab)).await.unwrap();
    assert_eq!(shown(&tab).0, ["Map"]);
    assert_eq!(server.state("packing").await["things"], json!(["Map"]));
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
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Map", "Hat"], "answered": "" }));

    // The second tab takes the second screen away. The first one still shows its button.
    second.run(second.pressing("forgotten", "done")).await.unwrap();
    let events = first.run(first.pressing("forgotten", "done")).await.unwrap();
    assert_eq!(refused(&events), ["PRESS_REFUSED"]);
    assert_eq!(first.surface_ids().collect::<Vec<_>>(), ["packing"], "the page is as the thread is");
    assert_eq!(server.state("packing").await, json!({ "things": ["Socks", "Map", "Hat"], "answered": "" }));
}

/// An agent that says one thing and then takes long.
struct Slow(Arc<tokio::sync::Notify>);

impl Conversation for Slow {
    type Owner = You;
    type State = Packing;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(list(showing.state, "", showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.say("Socks are in the top drawer.").await?;
        self.0.notify_one();
        std::future::pending().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

#[tokio::test]
async fn what_the_agent_had_said_stays_when_the_person_leaves_in_the_middle_and_nobody_says_that_the_rest_is_missing() {
    let said = Arc::new(tokio::sync::Notify::new());
    let server = Server::start(Slow(Arc::clone(&said)));
    let mut first = server.tab("packing").await;
    // As the guide on testing has it: the request is dropped once the agent is where the test wants it.
    tokio::select! {
        _ = first.run(first.saying("Where are my socks")) => panic!("the agent takes long"),
        () = said.notified() => {}
    }
    let second = server.tab("packing").await;
    assert_eq!(second.last_words(), "Socks are in the top drawer.");
    assert_eq!((second.refused(), second.failed()), (None, None));
}
