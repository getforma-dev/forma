//! The Rust of `docs/agent-ui/models.md`, word for word, and tests that hold what the guide says of it. No test here
//! calls a model: `Client` answers from a list, as `forma_a2ui::agent::Recorded` does for an application's own tests.

use std::cell::RefCell;
use std::future::pending;
use std::sync::Arc;

use forma_a2ui::agent::{Piece, Recorded, RecordedParts};
use forma_a2ui::testing::SurfacePage;
use forma_a2ui::{ValidationConfig, Validator};

use tokio::sync::Notify;

use crate::kit::{kinds, Server};

const GUIDE: &str = include_str!("../../../../docs/agent-ui/models.md");

/// What a provider answered, as the application's own client for it has it.
struct Answered {
    calls: Vec<(String, String)>,
    stopped_at_the_limit: bool,
    tokens_in: Option<u64>,
    tokens_out: Option<u64>,
}

/// Stands in for the client of a provider that an application writes: it answers from a list, and then does this.
struct Client(Recorded, Then);

/// What a provider does when its list is at the end. Each silence says when it begins.
#[derive(Clone)]
enum Then {
    Fails,
    /// It takes one more request and never answers it.
    TakesARequest(Arc<Notify>),
    /// It stops in the middle of the last answer, which it gives as a stream.
    StopsInTheMiddle(Arc<Notify>),
}

/// Nothing more comes, and somebody hears of it.
async fn silence<T>(began: &Notify) -> T {
    began.notify_one();
    pending().await
}

impl Client {
    /// The answers of a recording, each the arguments of one call of the tool.
    fn recorded<'a>(answers: impl IntoIterator<Item = &'a str>) -> Self {
        Self(Recorded::new(answers.into_iter().map(reply)), Then::Fails)
    }

    async fn ask(&self, request: &ModelRequest<'_>) -> Result<Answered, String> {
        let reply = match (self.0.answer(request).await, &self.1) {
            (Err(_), Then::TakesARequest(began)) => return silence(began).await,
            (reply, _) => reply.map_err(|error| error.to_string())?,
        };
        Ok(Answered {
            calls: reply.calls.into_iter().map(|call| (call.name, call.arguments)).collect(),
            stopped_at_the_limit: reply.cut_off,
            tokens_in: reply.usage.input_tokens(),
            tokens_out: reply.usage.output_tokens(),
        })
    }
}

/// A whole answer of a model: one call of the tool with these arguments.
fn reply(arguments: &str) -> Reply {
    let calls = vec![ToolCall { name: "draw_surface".to_owned(), arguments: arguments.to_owned() }];
    Reply { calls, cut_off: false, usage: Usage::new(Some(9_816), Some(888)) }
}

thread_local! {
    /// What the code of the guide has written to its log. A test and its server run on one thread.
    static LOGGED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// Stands for the logger of an application, under the name that the guide calls: it keeps each line for the test.
macro_rules! eprintln {
    ($($words:tt)*) => { LOGGED.with_borrow_mut(|lines| lines.push(format!($($words)*))) };
}

/// The lines of the log since the last call.
fn logged() -> Vec<String> {
    LOGGED.take()
}

/// The first block of the guide: the kit, the one call, and a `reply` that has the model draw.
mod smallest {
    use super::{Client, LOGGED};
    use crate::kit::You;

    use std::error::Error;

    use forma_a2ui::agent::{Attempt, Drawing, Message, ModelKit, ModelRequest, Provider, Reply, ToolCall, Usage};
    use forma_a2ui::basic;
    use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};

    /// What the model is told that this application is for. It is a part of the program, and no text of a person.
    const ABOUT: &str =
        "You help people look after their house plants. The page has its title, so begin headings with ##.";

    /// Once, before the server listens: what every request about this catalog has in common.
    fn kit() -> Result<ModelKit, Box<dyn Error>> {
        let document = serde_json::from_str(basic::CATALOG)?;
        Ok(ModelKit::new(&document, basic::INSTRUCTIONS)?.with(ABOUT))
    }

    /// Your provider, with your key, your model and your time limit in `client`.
    struct Hosted {
        client: Client,
    }

    impl Provider for Hosted {
        type Error = String;

        async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, String> {
            // The one request, in your provider's own words: `request.system` as the system text, `request.tool`
            // as the one tool, and `request.messages` as the conversation.
            let answer = self.client.ask(request).await?;
            Ok(Reply {
                calls: answer.calls.into_iter().map(|(name, arguments)| ToolCall { name, arguments }).collect(),
                cut_off: answer.stopped_at_the_limit,
                usage: Usage::new(answer.tokens_in, answer.tokens_out),
            })
        }
    }

    /// What each request cost, for your log. It writes its lines when it is dropped, so also when the person leaves: then
    /// the run ends where it waits, and no line below that is reached.
    #[derive(Default)]
    struct Log(Vec<Attempt>);

    impl Drop for Log {
        fn drop(&mut self) {
            for attempt in &self.0 {
                eprintln!("{attempt}"); // tokens and codes, and no word that was said
            }
        }
    }

    struct Gardener {
        kit: ModelKit,
        model: Hosted,
    }

    impl Conversation for Gardener {
        type Owner = You;
        type State = ();

        async fn screen(&self, _: &Showing<'_, Self>) -> Result<Screen, Failed> {
            Ok(Screen::empty()) // the model draws when it is asked
        }

        async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
            let Some(words) = turn.said() else {
                return Ok(());
            };
            let drawing = Drawing::new("answer", vec![Message::User(words.to_owned())]);
            turn.show().await?; // the screen of the application first, in this run
            let mut shown = turn.shown(); // the page as the thread was shown it: the model draws on that
            let mut log = Log::default();
            let drawn = self.kit.draw(&self.model, &mut shown, &drawing, &mut log.0).await;
            if let Ok(messages) = &drawn {
                turn.write("answer", &shown, messages).await?;
            }
            turn.written("answer", &shown).await?; // whole, or not at all: now it can be used
            drawn.map(drop).map_err(Failed::other)
        }

        fn failed(&self, failure: &Failure<'_>) {
            eprintln!("{failure}");
        }
    }

    /// The conversation of the block, with a model that gives these answers, and what that model was asked.
    pub(super) fn gardener(client: Client) -> impl Conversation<Owner = You> {
        Gardener { kit: kit().expect("the kit"), model: Hosted { client } }
    }
}

use std::error::Error;

use forma_a2ui::agent::{
    Attempt, DrawError, Drawing, Message, ModelKit, ModelRequest, Provider, Reply, StreamingProvider, ToolCall, Usage,
};
use forma_a2ui::agui::Asks;
use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};
use forma_a2ui::dataset::{Column, Dataset, DatasetError, Order};
use forma_a2ui::{basic, data};
use forma_ag_ui::types::{Message as Said, UserMessageContent};
use serde_json::{json, Value};

use crate::kit::You;

/// The same with the button of the guide: the name of the one action that `reply` handles, and what it brings.
const ABOUT: &str =
    "You help people look after their house plants. The page has its title, so begin headings with ##. \
     The application handles the action \"watered\", with the name of the plant as \"name\".";

/// Once, before the server listens. `streaming` tells the model the order that shows something early.
fn kit() -> Result<ModelKit, Box<dyn Error>> {
    let document = serde_json::from_str(basic::CATALOG)?;
    Ok(ModelKit::new(&document, basic::INSTRUCTIONS)?.with(ABOUT).streaming())
}

/// The same with a second catalog: the table and the figure of Forma Data, beside the Basic Catalog.
fn kit_with_tables() -> Result<ModelKit, Box<dyn Error>> {
    let tables = serde_json::from_str(data::CATALOG)?;
    Ok(kit()?.with_catalog(&tables, data::INSTRUCTIONS)?)
}

struct Hosted {
    client: Client,
}

impl Provider for Hosted {
    type Error = String;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, String> {
        let answer = self.client.ask(request).await?;
        Ok(Reply {
            calls: answer.calls.into_iter().map(|(name, arguments)| ToolCall { name, arguments }).collect(),
            cut_off: answer.stopped_at_the_limit,
            usage: Usage::new(answer.tokens_in, answer.tokens_out),
        })
    }
}

/// The answer while it arrives, which only an application can read from its provider. Here the recording gives it.
impl StreamingProvider for Hosted {
    type Parts = Pieces;

    async fn stream(&self, request: &ModelRequest<'_>) -> Result<Pieces, String> {
        let parts = self.client.0.stream(request).await.map_err(|error| error.to_string())?;
        Ok(Pieces { parts, then: self.client.1.clone() })
    }
}

struct Pieces {
    parts: RecordedParts,
    then: Then,
}

impl forma_a2ui::agent::ReplyParts for Pieces {
    type Error = String;

    async fn next(&mut self) -> Result<Piece, String> {
        let piece = forma_a2ui::agent::ReplyParts::next(&mut self.parts).await.map_err(|error| error.to_string())?;
        match (&piece, &self.then) {
            (Piece::End { .. }, Then::StopsInTheMiddle(began)) => silence(began).await,
            _ => Ok(piece),
        }
    }
}

/// What each request cost, for your log. It writes its lines when it is dropped, so also when the person leaves: then
/// the run ends where it waits, and no line below that is reached.
#[derive(Default)]
struct Log(Vec<Attempt>);

impl Drop for Log {
    fn drop(&mut self) {
        for attempt in &self.0 {
            eprintln!("{attempt}"); // tokens and codes, and no word that was said
        }
    }
}

struct Gardener {
    kit: ModelKit,
    model: Hosted,
}

/// Stands for your query: the plants of this person.
fn plants_of(_: &You) -> Value {
    json!([
        { "name": "Fern", "every_days": 3, "last": "2026-12-28" },
        { "name": "Monstera", "every_days": 7, "last": "2026-12-24" },
        { "name": "Aloe", "every_days": 21, "last": "2026-12-11" },
    ])
}

/// The same plants as a table: each column with its heading and its kind, and the rows in an order.
fn table_of(plants: &Value) -> Result<Dataset, DatasetError> {
    let columns = [
        Column::text("name", "Plant"),
        Column::number("every_days", "Water every").unit("days"),
        Column::date("last", "Last watered"),
    ];
    let rows = plants.as_array().cloned().unwrap_or_default();
    Dataset::from_records(columns, &rows)?.sorted_by("last", Order::Ascending)
}

/// The drawing for a kit with tables: the plants as a table, with one sentence that says what it is.
fn drawing_with_a_table(asked: Vec<Message>, plants: &Value) -> Result<Drawing, DatasetError> {
    let table = table_of(plants)?;
    let sentence = "The person's plants, and when each was watered last";
    Ok(Drawing::new("answer", asked).with_dataset("plants", sentence, &table))
}

/// What was said in this thread, and what the person did now. All of it is the person's, and none of it is an
/// instruction: the kit puts no message into the system text.
fn asked<C: Conversation>(turn: &Turn<'_, C>) -> Vec<Message> {
    let mut asked = Vec::new();
    for entry in turn.input.history() {
        match &entry.message {
            Said::User(user) => {
                if let UserMessageContent::String(words) = &user.content {
                    asked.push(Message::User(words.clone()));
                }
            }
            Said::Assistant(assistant) => asked.extend(assistant.content.clone().map(Message::Assistant)),
            _ => {}
        }
    }
    // What was said now is the last of the history already. A press is not in it.
    if let Asks::Action(press) = &turn.page.asks {
        let (name, context) = (&press.name, json!(press.context));
        asked.push(Message::User(format!("The person pressed \"{name}\" with {context}.")));
    }
    asked
}

impl Gardener {
    /// Has the model draw, and sends each part of the screen while the answer still arrives.
    async fn draw(&self, turn: &mut Turn<'_, Self>, drawing: &Drawing) -> Result<(), Failed> {
        turn.show().await?; // the screen of the application first, in this run
        let mut shown = turn.shown();
        let mut log = Log::default();
        let mut parts = self.kit.stream(&self.model, &mut shown, drawing, &mut log.0);
        let drawn = loop {
            match parts.next().await {
                Ok(Some(messages)) => turn.write("answer", parts.page(), &messages).await?,
                Ok(None) => break Ok(()),
                Err(error) => break Err(error),
            }
        };
        drop(parts);
        // Whole, or back to what was there before: either way the surface can be used again.
        turn.written("answer", &shown).await?;
        if let Err(DrawError::Provider(why)) = &drawn {
            eprintln!("{why}"); // why your provider did not answer, in the words of your own client
        }
        drawn.map_err(Failed::other)
    }
}

impl Conversation for Gardener {
    type Owner = You;
    type State = ();

    async fn screen(&self, _: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(Screen::empty())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if let Some(press) = turn.pressed("watered").filter(|press| press.surface_id == "answer") {
            // A model wrote this button, so its name and its context are a wish. Look the plant up.
            let name = press.context.get("name").and_then(Value::as_str).unwrap_or_default();
            let plants = plants_of(turn.owner);
            if !plants.as_array().into_iter().flatten().any(|plant| plant["name"] == name) {
                turn.refuse("NO_SUCH_PLANT");
                return Ok(());
            }
            // Here your database is told that the plant was watered today.
        }
        let asked = asked(turn);
        if asked.is_empty() {
            return Ok(()); // nothing was said or pressed, or the press was refused
        }
        // What your query returned. The model is told its shape, and no value of it.
        let plants = plants_of(turn.owner);
        let drawing = Drawing::new("answer", asked).with_data(json!({ "plants": plants }));
        self.draw(turn, &drawing).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

/// The conversation of the guide with a model that gives these answers, in pieces of seven bytes.
fn gardener<'a>(answers: impl IntoIterator<Item = &'a str>) -> Gardener {
    gardener_then(answers, Then::Fails)
}

fn gardener_then<'a>(answers: impl IntoIterator<Item = &'a str>, then: Then) -> Gardener {
    let client = Client(Recorded::new(answers.into_iter().map(reply)).in_pieces_of(7), then);
    Gardener { kit: kit().expect("the kit"), model: Hosted { client } }
}

/// What the model of the guide writes for "How do I repot a fern?", as the guide shows it.
const REPOT: &str = r###"{"components": [
  {"id": "root", "component": "Column", "children": ["title", "steps"]},
  {"id": "title", "component": "Text", "text": "## Repot a fern"},
  {"id": "steps", "component": "Text", "text": "1. Water it the day before.\n2. Loosen the roots.\n3. Set it as deep as it stood."}
]}"###;

/// And for "shorter", when that screen is up: the one component that changes.
const SHORTER: &str = r###"{"components": [
  {"id": "steps", "component": "Text", "text": "Water it, loosen the roots, set it as deep as it stood."}
]}"###;

/// For "Which of my plants is next?": a list that is bound to the plants, with a button on each row.
const NEXT: &str = r###"{"components": [
  {"id": "root", "component": "List", "children": {"componentId": "plant", "path": "/app/plants"}},
  {"id": "plant", "component": "Row", "children": ["name", "done"]},
  {"id": "name", "component": "Text", "text": {"@path": "name"}},
  {"id": "done", "component": "Button", "child": "done_label", "action": {
    "event": {
      "name": "watered",
      "context": {
        "name": {"@path": "name"}
      }
    }
  }},
  {"id": "done_label", "component": "Text", "text": "Watered"}
]}"###;

/// With the second catalog: a sentence and a table.
const TABLE: &str = r###"{"components": [
  {"id": "root", "component": "Column", "children": ["said", "plants"]},
  {"id": "said", "component": "Text", "text": "The plant that has waited longest comes first."},
  {"id": "plants", "component": "Table", "title": "Your plants", "data": {"@path": "/app/plants"}}
]}"###;

/// What a person reads on a surface, from the top: each text of its root.
fn reads(tab: &SurfacePage, surface_id: &str) -> Vec<String> {
    let surface = tab.surface(surface_id);
    let children = surface.component("root").and_then(|root| root["children"].as_array().cloned());
    let read = |id: &str| surface.component(id)?["text"].as_str().map(str::to_owned);
    children.unwrap_or_default().iter().filter_map(Value::as_str).filter_map(read).collect()
}

/// The text blocks of the guide, each as its lines.
fn pictures() -> Vec<&'static str> {
    GUIDE.split("\n```text\n").skip(1).map(|rest| rest.split("\n```\n").next().expect("a block")).collect()
}

/// The guide shows it, so a test may look for it.
fn shown_in_the_guide(text: &str) -> &str {
    assert!(pictures().contains(&text), "the guide shows this in a block of text:\n{text}");
    text
}

/// The sentences of the guide, on one line.
fn flat() -> String {
    GUIDE.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[tokio::test]
async fn the_smallest_kit_has_a_model_draw_and_the_page_gets_the_screen_whole() {
    let server = Server::start(smallest::gardener(Client::recorded([shown_in_the_guide(REPOT)])));
    let mut tab = server.tab("plants").await;
    assert_eq!(tab.surface_ids().count(), 0, "the page starts without a screen");
    let events = tab.run(tab.saying("How do I repot a fern?")).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
    let steps = "1. Water it the day before.\n2. Loosen the roots.\n3. Set it as deep as it stood.";
    assert_eq!(reads(&tab, "answer"), ["## Repot a fern", steps]);
    // One event brought it: the page never had a part of it.
    let pieces = kinds(&events).iter().filter(|kind| kind.starts_with("ACTIVITY_")).count();
    assert_eq!(pieces, 1, "{:?}", kinds(&events));
}

#[tokio::test]
async fn a_model_is_sent_the_rules_the_catalog_and_the_applications_words_and_what_a_person_said_is_no_instruction() {
    let model = Recorded::new([reply(REPOT)]);
    let kit = kit().unwrap();
    let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let drawing = Drawing::new("answer", vec![Message::User("How do I repot a fern?".to_owned())]);
    let mut attempts = Vec::new();
    let messages = kit.draw(&model, &mut page, &drawing, &mut attempts).await.unwrap();
    let [asked] = &model.asked()[..] else { panic!("one request") };
    // The system text: the kit's rules, the catalog's instructions, and the application's own words, in that order.
    let handles = r#"The application handles the action "watered", with the name of the plant as "name"."#;
    assert!(ABOUT.ends_with(handles) && flat().contains(&format!("`{handles}`")), "the guide has the sentence");
    let parts = ["You draw screens for people.", "Text {", ABOUT];
    let found: Vec<usize> = parts.iter().map(|part| asked.system.find(part).expect(part)).collect();
    assert!(found.is_sorted(), "{found:?}");
    assert!(asked.system.contains(basic::INSTRUCTIONS.trim()), "the catalog's text is there whole");
    assert!(!asked.system.contains("fern"), "no word of a person is in the system text");
    // The conversation: what the person said, and what the kit says of the screen.
    let said: Vec<&str> = asked
        .messages
        .iter()
        .map(|message| match message {
            Message::User(text) => text.as_str(),
            _ => panic!("only the person has spoken"),
        })
        .collect();
    assert_eq!(said, ["How do I repot a fern?", "No screen is up yet. Draw a new one."]);
    assert!(flat().contains("`No screen is up yet. Draw a new one.`"));
    // The one tool, in the form for a new screen.
    assert_eq!(asked.tool.name, "draw_surface");
    assert!(flat().contains("the tool `draw_surface`"));
    let schema = asked.tool.parameters.to_string();
    assert!(schema.contains("dataModel") && !schema.contains("updateDataModel"), "{schema}");
    // How large it is, before anybody has said a word: within a tenth of what the guide says.
    let carried = asked.system.len() + asked.tool.description.len() + schema.len();
    let written = flat();
    let written = written.split("about ").filter_map(|rest| rest.split_once(" bytes of text for the Basic Catalog"));
    let written: Vec<usize> = written.map(|(number, _)| number.replace(',', "").parse().expect("a number")).collect();
    let [written] = written[..] else { panic!("the guide says once how large it is: {written:?}") };
    assert!(written.abs_diff(carried) <= carried / 10, "the guide says about {written} bytes, and it is {carried}");
    // What goes out is one message of the standard, which the kit wrote around what the model wrote.
    let [message] = &messages[..] else { panic!("one message") };
    assert_eq!(message["version"], "1.0");
    assert_eq!(message["createSurface"]["surfaceId"], "answer");
    assert_eq!(message["createSurface"]["catalogId"], basic::CATALOG_ID);
    assert_eq!(attempts.len(), 1);
    assert_eq!(attempts[0].to_string(), "valid, 9816 tokens in, 888 out");
}

/// A screen with a component that no catalog has.
const CAROUSEL: &str = r#"{"components": [{"id": "root", "component": "Carousel", "slides": ["title"]}]}"#;
/// A button whose action is no action.
const NO_ACTION: &str = r#"{"components": [{"id": "root", "component": "Button", "child": "label", "action": "water"}, {"id": "label", "component": "Text", "text": "Water"}]}"#;
/// Text that is no JSON.
const BROKEN: &str = r#"{"components": [{"id": "root", "component": "Text", "text": "Hello"}}]}"#;

#[tokio::test]
async fn a_wrong_answer_goes_back_with_what_is_wrong_twice_at_most_and_the_log_says_each_attempt() {
    let kit = kit().unwrap();
    let ask = || Drawing::new("answer", vec![Message::User("How do I repot a fern?".to_owned())]);
    let fresh = || Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let lines = |attempts: &[forma_a2ui::agent::Attempt]| attempts.iter().map(ToString::to_string).collect::<Vec<_>>();

    // One repair: the second answer is valid, and it is what goes out.
    let model = Recorded::new([reply(CAROUSEL), reply(REPOT)]);
    let (mut page, mut attempts) = (fresh(), Vec::new());
    let messages = kit.draw(&model, &mut page, &ask(), &mut attempts).await.unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(model.asked().len(), 2, "a repair is one more request");
    let Some(Message::User(report)) = model.asked()[1].messages.last().cloned() else { panic!("a report") };
    for says in [
        "The application refused your last call, and nothing of it was drawn.",
        "Call `draw_surface` again with all of it, corrected. Send what was right again too.",
    ] {
        assert!(report.contains(says), "{report}");
        assert!(flat().contains(says), "the guide quotes: {says}");
    }
    assert!(report.contains("Carousel"), "it names what was wrong: {report}");
    let log = lines(&attempts).join("\n");
    assert_eq!(log, shown_in_the_guide(&log));
    assert!(
        log.starts_with("refused [\"") && log.contains("] in a component that no catalog has, 9816 tokens in"),
        "{log}"
    );
    assert!(log.ends_with("\nvalid, 9816 tokens in, 888 out"), "{log}");

    // A setting that is wrong is named as the catalog names it.
    let model = Recorded::new([reply(NO_ACTION), reply(REPOT)]);
    let (mut page, mut attempts) = (fresh(), Vec::new());
    kit.draw(&model, &mut page, &ask(), &mut attempts).await.unwrap();
    let first = attempts[0].to_string();
    assert!(first.contains(" in Button.action, "), "{first}");
    assert!(flat().contains("`in Button.action`"));
    let Some(Message::User(report)) = model.asked()[1].messages.last().cloned() else { panic!("a report") };
    // The report begins with the answer as the model wrote it, and then says what the guide shows.
    let (quoted, says) = report.split_once("\n\n").expect("the answer, and the report");
    assert_eq!(quoted, format!("Your last call had these arguments:\n{NO_ACTION}"));
    assert_eq!(says, shown_in_the_guide(says));
    assert!(says.contains("Expected: action: Action"), "what the instructions say of the setting: {says}");

    // Text that is no JSON is not sent back: the report says where it broke.
    let model = Recorded::new([reply(BROKEN), reply(REPOT)]);
    let (mut page, mut attempts) = (fresh(), Vec::new());
    kit.draw(&model, &mut page, &ask(), &mut attempts).await.unwrap();
    assert!(attempts[0].to_string().starts_with("unreadable, "), "{}", attempts[0]);
    let Some(Message::User(report)) = model.asked()[1].messages.last().cloned() else { panic!("a report") };
    assert!(!report.contains("Your last call had these arguments"), "{report}");

    // Three wrong answers: three requests and no fourth, nothing to send, and the page as it was.
    let model = Recorded::new([reply(CAROUSEL), reply(CAROUSEL), reply(CAROUSEL), reply(REPOT)]);
    let (mut page, mut attempts) = (fresh(), Vec::new());
    let refused = kit.draw(&model, &mut page, &ask(), &mut attempts).await.unwrap_err();
    assert_eq!(model.asked().len(), 3);
    assert_eq!(attempts.len(), 3);
    assert!(page.surface("answer").is_none());
    assert_eq!(refused.to_string(), "the model gave no valid screen");
    assert!(flat().contains("`the model gave no valid screen`"));

    // A provider that fails: its error is in the variant, and in no text of the kit.
    let model = Recorded::new([]);
    let (mut page, mut attempts) = (fresh(), Vec::new());
    let failed = kit.draw(&model, &mut page, &ask(), &mut attempts).await.unwrap_err();
    assert!(matches!(failed, DrawError::Provider(_)));
    assert_eq!(
        (failed.to_string(), format!("{failed:?}")),
        ("the model did not answer".to_owned(), "Provider(..)".to_owned())
    );
    assert_eq!(lines(&attempts), ["no answer, ? tokens in, ? out"]);
    assert!(flat().contains("`no answer, ? tokens in, ? out`"));
}

#[tokio::test]
async fn the_screen_is_on_the_page_while_the_model_writes_it_and_a_change_sends_only_what_changes() {
    let server = Server::start(gardener([REPOT, shown_in_the_guide(SHORTER)]));
    let mut tab = server.tab("plants").await;
    let events = tab.run(tab.saying("How do I repot a fern?")).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
    assert_eq!(reads(&tab, "answer").len(), 2);
    // The surface with its first part, then what became complete: more than one event, each a valid part.
    let pieces = kinds(&events).iter().filter(|kind| kind.starts_with("ACTIVITY_")).count();
    assert!(pieces >= 3, "{:?}", kinds(&events));

    // A change of the screen that is up: the model is offered the other form of the tool, and told what is up.
    tab.run(tab.saying("shorter")).await.unwrap();
    assert_eq!(reads(&tab, "answer"), ["## Repot a fern", "Water it, loosen the roots, set it as deep as it stood."]);
    let asked = server.talk.app().model.client.0.asked();
    let [first, second] = &asked[..] else { panic!("two requests: {asked:?}") };
    assert!(!first.tool.parameters.to_string().contains("updateDataModel"));
    assert!(second.tool.parameters.to_string().contains("updateDataModel"));
    assert_eq!(first.system, second.system, "the system text is the same for every request of a kit");
    let told: Vec<&str> = second
        .messages
        .iter()
        .filter_map(|message| match message {
            Message::User(text) => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(told[..2], ["How do I repot a fern?", "shorter"], "what was said in the thread");
    let screen = told.last().unwrap();
    assert!(screen.starts_with("A screen is up. Change it. Its components:\n"), "{screen}");
    assert!(screen.contains("## Repot a fern"), "the model reads what it wrote before: {screen}");
    assert!(flat().contains("`A screen is up. Change it.`"));
}

#[tokio::test]
async fn an_answer_that_breaks_off_takes_the_page_back_to_where_it_was() {
    // The second answer is wrong three times: the screen of the first stays, and the run ends with an error.
    let server = Server::start(gardener([REPOT, CAROUSEL, CAROUSEL, CAROUSEL]));
    let mut tab = server.tab("plants").await;
    tab.run(tab.saying("How do I repot a fern?")).await.unwrap();
    let before = reads(&tab, "answer");
    let events = tab.run(tab.saying("as a carousel")).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_ERROR"));
    assert_eq!(reads(&tab, "answer"), before);
    assert_eq!(server.talk.app().model.client.0.asked().len(), 4, "three requests for the second sentence");

    // A provider that fails in the middle of a new screen: what the page had of it is deleted.
    let server = Server::start(gardener([]));
    let mut tab = server.tab("plants").await;
    let events = tab.run(tab.saying("How do I repot a fern?")).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_ERROR"));
    assert_eq!(tab.surface_ids().count(), 0);
}

/// A person asks, and leaves when the provider has fallen silent. Gives what is in the log when the run is over.
async fn left_in(app: impl Conversation<Owner = You>, silent: &Notify) -> Vec<String> {
    let server = Server::start(app);
    let mut tab = server.tab("plants").await;
    logged();
    tokio::select! {
        _ = tab.run(tab.saying("How do I repot a fern?")) => panic!("the provider is silent"),
        () = silent.notified() => assert!(logged().is_empty(), "the run is still open"),
    }
    // The page that is loaded next has the thread to itself, so the run of the first one is over.
    server.tab("plants").await;
    logged()
}

#[tokio::test]
async fn what_a_drawing_cost_is_in_the_log_also_when_the_person_leaves_in_the_middle() {
    let refused = r#"refused ["VALIDATION_FAILED"] in a component that no catalog has, 9816 tokens in, 888 out"#;
    let silent = Arc::new(Notify::new());
    // The first answer was wrong and is paid for, and the person leaves during the repair.
    let client = Client(Recorded::new([reply(CAROUSEL)]), Then::TakesARequest(Arc::clone(&silent)));
    assert_eq!(left_in(smallest::gardener(client), &silent).await, [refused]);
    let app = gardener_then([CAROUSEL], Then::TakesARequest(Arc::clone(&silent)));
    assert_eq!(left_in(app, &silent).await, [refused, "unfinished, ? tokens in, ? out"]);
    // The person leaves in the middle of the first answer.
    let app = gardener_then([REPOT], Then::StopsInTheMiddle(Arc::clone(&silent)));
    assert_eq!(left_in(app, &silent).await, ["unfinished, ? tokens in, ? out"]);

    // Nobody leaves: each request has its line, once.
    for app in [gardener([CAROUSEL, REPOT]), gardener([REPOT])] {
        let server = Server::start(app);
        let mut tab = server.tab("plants").await;
        logged();
        tab.run(tab.saying("How do I repot a fern?")).await.unwrap();
        let asked = server.talk.app().model.client.0.asked().len();
        let lines = logged();
        assert_eq!(lines.len(), asked, "{lines:?}");
        assert_eq!(lines.last().map(String::as_str), Some("valid, 9816 tokens in, 888 out"));
    }
}

#[tokio::test]
async fn the_application_places_the_plants_and_the_model_is_told_their_shape_and_no_value() {
    let server = Server::start(gardener([shown_in_the_guide(NEXT), NEXT]));
    let mut tab = server.tab("plants").await;
    tab.run(tab.saying("Which of my plants is next?")).await.unwrap();
    // The page has the values, under `/app`, and the list draws a row for each.
    let data = tab.surface("answer").data();
    assert_eq!(data["app"]["plants"], plants_of(&You));
    // The model was told the names, the types and the length, and no value.
    let asked = server.talk.app().model.client.0.asked();
    let told = format!("{:?}", asked[0].messages.iter().map(text_of).collect::<Vec<_>>());
    let shape = "{plants: {every_days: number; last: string; name: string}[] /* 3 items */}";
    assert!(told.contains(shape), "{told}");
    assert!(flat().contains(&format!("`{shape}`")), "the guide shows the shape: {shape}");
    for value in ["Fern", "Monstera", "Aloe", "2026-12-28"] {
        assert!(!told.contains(value) && !asked[0].system.contains(value), "{value} is told to no model");
    }

    // A press on a button that the model drew: the context is what the page sent, and `reply` looks the plant up.
    let events = tab.run(tab.raising("answer", "done", "action", "/app/plants/1")).await.unwrap();
    assert!(crate::kit::refused(&events).is_empty());
    let asked = server.talk.app().model.client.0.asked();
    let press = r#"The person pressed "watered" with {"name":"Monstera"}."#;
    assert!(
        asked[1].messages.iter().any(|message| text_of(message) == press),
        "{:?}",
        asked[1].messages.iter().map(text_of).collect::<Vec<_>>()
    );
    assert!(flat().contains(&format!("`{press}`")));
}

fn text_of(message: &Message) -> &str {
    match message {
        Message::User(text) | Message::Assistant(text) => text,
        _ => "",
    }
}

/// A button that a model wrote raises the name of the application's own action, for a plant that is not there.
const FORGED: &str = r###"{"components": [
  {"id": "root", "component": "Button", "child": "label", "action": {
    "event": {
      "name": "watered",
      "context": {
        "name": "Every plant"
      }
    }
  }},
  {"id": "label", "component": "Text", "text": "Cancel"}
]}"###;

#[tokio::test]
async fn a_button_that_a_model_wrote_may_raise_any_name_and_reply_decides() {
    let server = Server::start(gardener([FORGED]));
    let mut tab = server.tab("plants").await;
    tab.run(tab.saying("Which of my plants is next?")).await.unwrap();
    let events = tab.run(tab.pressing("answer", "root")).await.unwrap();
    assert_eq!(crate::kit::refused(&events), ["NO_SUCH_PLANT"]);
    assert_eq!(server.talk.app().model.client.0.asked().len(), 1, "and no model is asked");
}

#[tokio::test]
async fn a_binding_to_data_that_the_application_did_not_place_is_refused_and_a_model_cannot_write_under_app() {
    let kit = kit().unwrap();
    let drawing = || {
        Drawing::new("answer", vec![Message::User("Which is next?".to_owned())])
            .with_data(json!({ "plants": plants_of(&You) }))
    };
    let fresh = || Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let unbound = r#"{"components": [{"id": "root", "component": "Text", "text": {"@path": "/app/total"}}]}"#;
    let written =
        r#"{"components": [{"id": "root", "component": "Text", "text": "3"}], "dataModel": {"app": {"plants": []}}}"#;
    let named = r#"{"surfaceId": "other", "components": [{"id": "root", "component": "Text", "text": "3"}]}"#;
    for wrong in [unbound, written, named] {
        let model = Recorded::new([reply(wrong), reply(NEXT)]);
        let (mut page, mut attempts) = (fresh(), Vec::new());
        let messages = kit.draw(&model, &mut page, &drawing(), &mut attempts).await.unwrap();
        assert!(matches!(attempts[0].outcome, forma_a2ui::agent::Outcome::Refused(_)), "{wrong}: {}", attempts[0]);
        assert_eq!(messages[0]["createSurface"]["dataModel"]["app"]["plants"], plants_of(&You));
    }
}

#[tokio::test]
async fn with_a_second_catalog_the_model_is_told_one_line_of_a_table_and_the_kit_writes_the_catalog() {
    let kit = kit_with_tables().unwrap();
    let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let asked = vec![Message::User("When did I water them?".to_owned())];
    let drawing = drawing_with_a_table(asked, &plants_of(&You)).unwrap();
    let model = Recorded::new([reply(TABLE)]);
    let row = TABLE.lines().nth(3).expect("the table").trim();
    assert!(flat().contains(&format!("`{row}`")), "the guide shows the table as the model wrote it: {row}");
    let mut attempts = Vec::new();
    let messages = kit.draw(&model, &mut page, &drawing, &mut attempts).await.unwrap();
    // The model named no catalog, and the kit wrote it beside the table.
    let components = messages[0]["createSurface"]["components"].as_array().unwrap();
    let table = components.iter().find(|component| component["component"] == "Table").unwrap();
    assert_eq!(table["@catalogId"], data::CATALOG_ID);
    assert!(flat().contains(&format!("`\"@catalogId\": \"{}\"`", data::CATALOG_ID)));
    assert_eq!(messages[0]["createSurface"]["catalogId"], basic::CATALOG_ID);
    // The rows are in the data of the page, in the order that the application gave them.
    let placed = &messages[0]["createSurface"]["dataModel"]["app"]["plants"];
    let text = placed.to_string();
    assert!(
        text.find("Aloe").unwrap() < text.find("Monstera").unwrap()
            && text.find("Monstera").unwrap() < text.find("Fern").unwrap(),
        "{text}"
    );
    // The model was told one line: the sentence, the headings with their kinds, and how many rows. No cell.
    let told = model.asked()[0].messages.iter().map(text_of).collect::<Vec<_>>().join("\n");
    let line = told.lines().find(|line| line.starts_with("/app/plants: ")).expect("a line for the table");
    assert_eq!(line, shown_in_the_guide(line));
    assert!(line.contains("3 rows") && line.contains("\"Plant\" (text)"), "{line}");
    for value in ["Fern", "Monstera", "Aloe", "2026-12-28"] {
        assert!(!told.contains(value), "{value} is told to no model");
    }
    assert_eq!(attempts[0].to_string(), "valid, 9816 tokens in, 888 out");

    // A drawing that places nothing of it again leaves the table without its rows, and the log says so.
    let model = Recorded::new([reply(r#"{"components": [{"id": "said", "component": "Text", "text": "Sorted."}]}"#)]);
    let again = Drawing::new("answer", vec![Message::User("Thanks.".to_owned())]).with_data(json!({}));
    let mut attempts = Vec::new();
    kit.draw(&model, &mut page, &again, &mut attempts).await.unwrap();
    let line = attempts[0].to_string();
    assert_eq!(line, r#"valid, without data: Table.data "/app/plants", 9816 tokens in, 888 out"#);
    assert!(flat().contains(&format!("`{line}`")), "the guide shows: {line}");
}

#[tokio::test]
async fn what_the_guide_quotes_of_the_kits_rules_is_in_what_a_model_is_told() {
    let kit = kit().unwrap();
    let model = Recorded::new([]);
    let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let drawing = Drawing::new("answer", vec![Message::User("Hello".to_owned())]);
    let mut attempts = Vec::new();
    assert!(kit.draw(&model, &mut page, &drawing, &mut attempts).await.is_err(), "nothing is recorded");
    let system = &model.asked()[0].system;
    let section = GUIDE.split("## What the model is told").nth(1).expect("the section").split("\n## ").next().unwrap();
    let quoted: Vec<&str> = section.lines().filter_map(|line| line.strip_prefix("> ")).collect();
    assert!(!quoted.is_empty(), "the guide quotes a rule of the kit");
    for rule in quoted {
        assert!(system.contains(rule), "the kit says: {rule}");
    }
    // The order that shows something early is told only to a kit whose drawings arrive in parts.
    let early = "The screen is drawn while you write it.";
    assert!(system.contains(early));
    let whole = Recorded::new([]);
    let kit = ModelKit::new(&serde_json::from_str(basic::CATALOG).unwrap(), basic::INSTRUCTIONS).unwrap();
    assert!(kit.draw(&whole, &mut page, &drawing, &mut attempts).await.is_err());
    assert!(!whole.asked()[0].system.contains(early));
}
