//! The Rust of `docs/agent-ui/testing.md`, word for word. The tests that the guide shows are tests here, and the
//! others hold what the guide says of them.

use axum::Router;
use forma_a2ui::agent::{Drawing, Message, ModelKit, Recorded, Reply, ToolCall, Usage};
use forma_a2ui::basic::{self, Button, Column, Text, TextField};
use forma_a2ui::conversation::{Conversation, Conversations, Failed, Failure, Screen, Setup, Showing, Turn, REFUSED};
use forma_a2ui::typed::{path, Event as Press};
use forma_a2ui::{Surface, ValidationConfig, Validator};
use forma_ag_ui::types::Event;
use serde::{Deserialize, Serialize};

use forma_a2ui::testing::SurfacePage;
use forma_ag_ui::testing::TestPage;
use serde_json::json;

use crate::kit::{page, You};

/// What a thread remembers: the tools that are out.
#[derive(Default, Serialize, Deserialize)]
struct Shelf {
    out: Vec<String>,
}

/// The agent of the shed, by rules: a tool that is named is lent, unless it is out.
struct Shed;

impl Conversation for Shed {
    type Owner = You;
    type State = Shelf;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let out = &showing.state.out;
        let line = if out.is_empty() { "Nothing is out.".to_owned() } else { format!("Out: {}", out.join(", ")) };
        let borrow = Press::new("borrow").context("tool", path("/tool"));
        let mut surface = Surface::new("shelf", showing.catalogs)?;
        surface
            .add("root", Column::new().children(["out", "tool", "borrow"]))?
            .add("out", Text::new().text(path("/out")))?
            .add("tool", TextField::new().label("Which tool?").value(path("/tool")))?
            .add("borrow", Button::new().child("borrow_label").action(borrow))?
            .add("borrow_label", Text::new().text("Borrow it"))?
            .data("/out", json!(line))?
            .data("/tool", json!(""))?;
        Ok(surface.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        let typed = turn.pressed("borrow").and_then(|press| press.context.get("tool")?.as_str().map(str::to_owned));
        let tool = typed.or_else(|| turn.said().map(str::to_owned)).unwrap_or_default().trim().to_owned();
        if tool.is_empty() {
            return Ok(());
        }
        if turn.state.out.contains(&tool) {
            turn.refuse("ALREADY_OUT");
            return Ok(());
        }
        turn.state.out.push(tool.clone());
        turn.show().await?;
        turn.say(format!("{tool} is yours until Friday.")).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

/// What the starter has in its state, without the page.
struct App {
    talk: Conversations<Shed>,
}

/// What `app` of the starter does, with the page of `kit`. `e2e/agent-ui/guides.test.mjs` runs such a test in the
/// starter itself.
fn app(origin: &str) -> App {
    let talk = crate::kit::with_setup(&page(), |setup| Conversations::new(Shed, Setup { origin, ..setup }));
    App { talk: talk.expect("it starts") }
}

/// The conversations of the shed, as `main` makes them.
fn shed() -> Conversations<Shed> {
    app("https://shed.example").talk
}

/// A page for a test, on the thread `shelf` of one person. It does what the script of a page does when it opens.
async fn tab(talk: &Conversations<Shed>) -> SurfacePage {
    // No request makes a thread: the handler of the page does, and here the test.
    let id = talk.open(&You, "shelf").await;
    let router = Router::new().route("/agent", talk.agent());
    let page = TestPage::new(router, "/agent").on_thread(id.as_str()).naming_runs();
    let mut tab = SurfacePage::new(page, talk.catalogs().to_vec());
    tab.reload().await.expect("the thread");
    // Then the screen as it is, which a page asks for after its thread.
    let mut paint = tab.request();
    paint.forwarded_props = Some(json!({ "forma": { "paint": { "version": 1 } } }));
    tab.run(paint).await.expect("the screen");
    tab
}

#[tokio::test]
async fn what_a_person_types_and_presses_is_out_and_the_agent_says_so() {
    let talk = shed();
    let mut page = tab(&talk).await;
    page.write("shelf", "/tool", "Drill");
    page.run(page.pressing("shelf", "borrow")).await.unwrap();
    assert_eq!(page.surface("shelf").data()["out"], "Out: Drill");
    assert_eq!(page.last_words(), "Drill is yours until Friday.");
}

#[tokio::test]
async fn a_second_tab_cannot_borrow_what_the_first_one_has() {
    let talk = shed();
    let mut first = tab(&talk).await;
    first.run(first.saying("Saw")).await.unwrap();

    // A second page on the same thread is a second tab.
    let mut second = tab(&talk).await;
    let events = second.run(second.saying("Saw")).await.unwrap();
    let code = events.iter().find_map(|event| match event {
        Event::Custom(event) if event.name == REFUSED => event.value["code"].as_str(),
        _ => None,
    });
    assert_eq!(code, Some("ALREADY_OUT"));
    assert_eq!(second.surface("shelf").data()["out"], "Out: Saw");
}

/// A model for a test. It gives each request the next of these answers, and no request leaves the machine.
fn recorded() -> Recorded {
    let answer = |arguments: &str| Reply {
        calls: vec![ToolCall { name: "draw_surface".to_owned(), arguments: arguments.to_owned() }],
        cut_off: false,
        usage: Usage::default(),
    };
    Recorded::new([answer(include_str!("testing/no-such-component.json")), answer(include_str!("testing/ladder.json"))])
}

#[tokio::test]
async fn a_wrong_answer_of_the_model_goes_back_once_and_the_second_one_is_drawn() {
    let document = serde_json::from_str(basic::CATALOG).unwrap();
    let kit = ModelKit::new(&document, basic::INSTRUCTIONS).unwrap();
    let model = recorded();
    let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let drawing = Drawing::new("answer", vec![Message::User("Is the ladder there?".to_owned())]);
    let mut attempts = Vec::new();
    kit.draw(&model, &mut page, &drawing, &mut attempts).await.unwrap();

    // The first answer names a component that no catalog has. The kit sent it back with what is wrong.
    assert_eq!(attempts.len(), 2);
    let asked = model.asked();
    assert!(matches!(asked[1].messages.last(), Some(Message::User(_))));
    // No word of the person is in the system text of either request.
    assert!(asked.iter().all(|request| !request.system.contains("ladder")));
    let where_it_is = page.surface("answer").and_then(|surface| surface.component("where")).unwrap();
    assert_eq!(where_it_is["text"], "It is on the shelf. Nobody has it.");
}

const GUIDE: &str = include_str!("../../../../docs/agent-ui/testing.md");

/// The guide says it, so a test may look for it.
fn says(words: &str) -> &str {
    let flat = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(flat(GUIDE).contains(&flat(words)), "the guide says: {words}");
    words
}

#[tokio::test]
async fn what_the_guide_says_of_the_test_page_holds() {
    let talk = shed();
    // A request on a thread that nobody opened is refused: no request makes one.
    let router = Router::new().route("/agent", talk.agent());
    let mut stranger = TestPage::new(router, "/agent").naming_runs();
    let refused = stranger.run(stranger.saying("Saw")).await.unwrap_err();
    assert!((400..500).contains(&refused.status), "{refused:?}");
    says("No request makes a thread");

    // A message that a page would refuse fails the test, with the place. Here a press on a button that is not there.
    let page = tab(&talk).await;
    let gone = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| page.pressing("shelf", "back")));
    assert!(gone.is_err(), "a press that no person could make fails the test");
    says("A press that no person could make");
}
