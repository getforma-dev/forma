//! A screen that is drawn while the model writes it: what goes out early, and what is left when it goes wrong.
#![allow(clippy::print_stdout)] // the counts are part of the report

use std::collections::VecDeque;
use std::future::{pending, poll_fn, Future};
use std::path::Path;
use std::pin::pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::task::{Context, Poll, Waker};

use forma_a2ui::agent::{
    Attempt, DrawError, Drawing, Message, ModelKit, ModelRequest, Outcome, Piece, Provider,
    Recorded, Reply, ReplyParts, Stream, StreamingProvider, ToolCall, Usage,
};
use forma_a2ui::{ValidationConfig, Validator};
use serde_json::{json, Value};

#[path = "support/flat.rs"]
mod support;
use support::flat;

const INSTRUCTIONS: &str =
    include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
const DOCUMENT: &str =
    include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

fn kit() -> &'static ModelKit {
    static KIT: OnceLock<ModelKit> = OnceLock::new();
    KIT.get_or_init(|| {
        let document = serde_json::from_str(DOCUMENT).expect("the catalog is JSON");
        ModelKit::new(&document, INSTRUCTIONS).expect("the catalog and its instructions")
    })
}

fn empty_page() -> Validator {
    Validator::new(vec![kit().catalog().clone()], ValidationConfig::outgoing())
}

fn now<F: Future>(future: F) -> F::Output {
    match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(output) => output,
        Poll::Pending => panic!("nothing here waits"),
    }
}

fn usage() -> Usage {
    Usage::new(Some(100), Some(10))
}

fn whole(arguments: &str) -> Reply {
    Reply {
        calls: vec![ToolCall {
            name: "draw_surface".to_owned(),
            arguments: arguments.to_owned(),
        }],
        cut_off: false,
        usage: usage(),
    }
}

/// One call of the tool, with its arguments cut at these places.
fn pieces(arguments: &str, cuts: &[usize]) -> Vec<Piece> {
    let bytes = arguments.as_bytes();
    let mut pieces = vec![Piece::Call {
        name: "draw_surface".to_owned(),
    }];
    let ends = cuts.iter().copied().chain([bytes.len()]);
    let mut from = 0;
    for end in ends {
        let end = end.clamp(from, bytes.len());
        pieces.push(Piece::Arguments(bytes[from..end].to_vec()));
        from = end;
    }
    pieces.push(Piece::End {
        cut_off: false,
        usage: usage(),
    });
    pieces
}

/// The connection to the model was lost, or the recording has no more answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Lost;

type Step = Result<Piece, Lost>;

/// A model whose first answer comes piece by piece, when the test says so, and whose repairs are recorded.
#[derive(Default)]
struct Model {
    arriving: Arc<Mutex<VecDeque<Step>>>,
    /// What it gives again and again once the rest is read.
    for_ever: Option<Piece>,
    repairs: Recorded,
    /// The kind of request it never answers.
    silent: Option<Silent>,
    /// How many answers are open: asked for, and not dropped.
    open: Arc<AtomicUsize>,
    /// How many pieces were read.
    read: Arc<AtomicUsize>,
}

#[derive(PartialEq)]
enum Silent {
    Drawing,
    Repair,
}

impl Model {
    fn new(pieces: Vec<Piece>, repairs: Vec<Reply>) -> Self {
        let model = Self {
            repairs: Recorded::new(repairs),
            ..Self::default()
        };
        model.give(pieces.into_iter().map(Ok));
        model
    }

    fn give(&self, steps: impl IntoIterator<Item = Step>) {
        self.arriving
            .lock()
            .expect("no test panics with it")
            .extend(steps);
    }

    /// Whether all that was given was read: for an answer that was given whole, its end too.
    fn is_read(&self) -> bool {
        self.arriving
            .lock()
            .expect("no test panics with it")
            .is_empty()
    }
}

struct Open {
    arriving: Arc<Mutex<VecDeque<Step>>>,
    for_ever: Option<Piece>,
    open: Arc<AtomicUsize>,
    read: Arc<AtomicUsize>,
}

impl Drop for Open {
    fn drop(&mut self) {
        self.open.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Provider for Model {
    type Error = Lost;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, Lost> {
        if self.silent == Some(Silent::Repair) {
            return pending().await;
        }
        self.repairs.answer(request).await.map_err(|_| Lost)
    }
}

impl StreamingProvider for Model {
    type Parts = Open;

    async fn stream(&self, _: &ModelRequest<'_>) -> Result<Open, Lost> {
        if self.silent == Some(Silent::Drawing) {
            return pending().await;
        }
        self.open.fetch_add(1, Ordering::SeqCst);
        Ok(Open {
            arriving: Arc::clone(&self.arriving),
            for_ever: self.for_ever.clone(),
            open: Arc::clone(&self.open),
            read: Arc::clone(&self.read),
        })
    }
}

impl ReplyParts for Open {
    type Error = Lost;

    /// Waits while the test has given nothing more.
    fn next(&mut self) -> impl Future<Output = Step> + Send {
        poll_fn(|_| {
            let next = self
                .arriving
                .lock()
                .expect("no test panics with it")
                .pop_front();
            let next = next.or_else(|| self.for_ever.clone().map(Ok));
            self.read
                .fetch_add(usize::from(next.is_some()), Ordering::SeqCst);
            next.map_or(Poll::Pending, Poll::Ready)
        })
    }
}

/// What a surface holds, to compare two of them.
fn held(page: &Validator, id: &str) -> Value {
    let Some(surface) = page.surface(id) else {
        return Value::Null;
    };
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable();
    let components: Vec<_> = ids.iter().map(|id| surface.component(id)).collect();
    json!({ "catalog": surface.catalog_id(), "returns": surface.sends_data_model(), "components": components, "data": surface.data() })
}

fn ids(page: &Validator, id: &str) -> Vec<String> {
    let surface = page.surface(id);
    let mut ids: Vec<String> = surface
        .into_iter()
        .flat_map(|surface| surface.component_ids().map(str::to_owned))
        .collect();
    ids.sort_unstable();
    ids
}

fn outcomes(attempts: &[Attempt]) -> Vec<Outcome> {
    attempts
        .iter()
        .map(|attempt| attempt.outcome.clone())
        .collect()
}

struct Streamed {
    result: Result<(), DrawError<Lost>>,
    /// What was given to send, each time.
    sent: Vec<Vec<Value>>,
    /// How many of those times came while the answer still arrived.
    early: usize,
    /// What the surface held after each of the early times, as far as it was looked at.
    steps: Vec<Value>,
    attempts: Vec<Attempt>,
    /// The validator that the kit was given.
    record: Validator,
    /// A page that got every message that was given to send, and took each of them.
    page: Validator,
}

impl Streamed {
    /// What was sent when the answer was over, to take the page to the judged screen or back.
    fn settled(&self) -> &[Vec<Value>] {
        &self.sent[self.early..]
    }
}

/// How many times a surface is compared after a message. To compare each time costs the square of a long answer.
const LOOKED_AT: usize = 64;

/// Draws on a copy of `before` to the end. Each message that is given goes to a page of its own at once, which
/// has to take it: so nothing is ever given that is not whole and right at that moment.
fn stream_on(before: &Validator, drawing: &Drawing, id: &str, model: &Model) -> Streamed {
    let (mut record, mut page) = (before.clone(), before.clone());
    let (mut attempts, mut sent, mut steps) = (Vec::new(), Vec::new(), Vec::new());
    let mut early = 0;
    let result = {
        let mut stream = kit().stream(model, &mut record, drawing, &mut attempts);
        loop {
            match now(stream.next()) {
                Ok(Some(messages)) => {
                    assert!(
                        !messages.is_empty(),
                        "nothing is given when there is nothing"
                    );
                    for message in &messages {
                        assert_eq!(page.check(message), Ok(()), "the page takes {message}");
                    }
                    sent.push(messages);
                    if !model.is_read() {
                        early = sent.len();
                    }
                    if sent.len() <= LOOKED_AT {
                        assert_eq!(
                            held(stream.page(), id),
                            held(&page, id),
                            "the record is the page"
                        );
                        steps.extend((early == sent.len()).then(|| held(&page, id)));
                    }
                }
                Ok(None) => break Ok(()),
                Err(error) => break Err(error),
            }
        }
    };
    assert_eq!(held(&record, id), held(&page, id), "the record is the page");
    assert_eq!(
        model.open.load(Ordering::SeqCst),
        0,
        "the answer is let go of"
    );
    Streamed {
        result,
        sent,
        early,
        steps,
        attempts,
        record,
        page,
    }
}

/// A page that takes each message it is sent, and counts them.
struct Page {
    holds: Mutex<Validator>,
    got: AtomicUsize,
}

impl Page {
    fn new() -> Self {
        Self {
            holds: Mutex::new(empty_page()),
            got: AtomicUsize::new(0),
        }
    }

    fn holds(&self) -> std::sync::MutexGuard<'_, Validator> {
        self.holds.lock().expect("no test panics with it")
    }
}

/// The loop of an application: it sends what it is given until the drawing is over. As one future it can wait
/// for the model, and be dropped where it waits.
async fn send_all(mut stream: Stream<'_, Model>, page: &Page) -> Result<(), DrawError<Lost>> {
    while let Some(messages) = stream.next().await? {
        for message in &messages {
            assert_eq!(
                page.holds().check(message),
                Ok(()),
                "the page takes {message}"
            );
        }
        page.got.fetch_add(messages.len(), Ordering::SeqCst);
    }
    Ok(())
}

fn main_surface() -> Drawing {
    Drawing::new("main", vec![Message::User("Show my orders.".to_owned())])
}

/// A screen with a text from the application's data, a note of the model's own, and a button.
const ORDERS: &str = r#"{"components":[{"id":"root","component":"Column","children":["title","sum","again"]},{"id":"title","component":"Text","text":"Orders"},{"id":"sum","component":"Text","text":{"@path":"/app/orders"}},{"id":"again","component":"Button","child":"again_label","action":{"event":{"name":"reload"}}},{"id":"again_label","component":"Text","text":{"@path":"/note"}}],"dataModel":{"note":"Again"}}"#;

fn orders() -> Drawing {
    main_surface().with_data(json!({ "orders": 41 }))
}

/// The places just after these texts.
fn after(text: &str, marks: &[&str]) -> Vec<usize> {
    let place = |mark: &&str| text.find(mark).expect("the mark is in the text") + mark.len();
    marks.iter().map(place).collect()
}

#[test]
fn the_first_component_is_on_the_page_before_the_reply_ends() {
    // The clock of this test: the model writes the next piece when the test gives it.
    let cuts = after(
        ORDERS,
        &[
            "\"compo",
            "\"sum\",\"again\"]}",
            "\"id\":\"ti",
            "\"Orders\"},{\"id\":\"sum\",\"component\":\"Text\",\"text\":{\"@path\":\"/app/or",
            "\"reload\"}}}",
            "\"dataModel\":{\"note\":\"Ag",
        ],
    );
    let slow = pieces(ORDERS, &cuts);
    let model = Model::default();
    let drawing = orders();
    let (mut record, page) = (empty_page(), Page::new());
    let mut attempts = Vec::new();
    let mut stands = Vec::new();
    {
        let stream = kit().stream(&model, &mut record, &drawing, &mut attempts);
        let mut run = pin!(send_all(stream, &page));
        let pieces = slow.len();
        for (tick, piece) in slow.into_iter().enumerate() {
            model.give([Ok(piece)]);
            let over = match run.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
                Poll::Pending => false,
                Poll::Ready(result) => result.map(|()| true).expect("it is valid"),
            };
            assert_eq!(over, tick == pieces - 1, "the drawing ends with the answer");
            let holds = page.holds();
            let note = holds
                .surface("main")
                .map(|surface| surface.data()["note"].clone());
            let got = page.got.swap(0, Ordering::SeqCst);
            stands.push((got, ids(&holds, "main").join(" "), note.unwrap_or_default()));
        }
    }
    let page = page.holds.into_inner().expect("no test panics with it");
    let stands: Vec<(usize, &str, &Value)> = stands
        .iter()
        .map(|(given, ids, note)| (*given, ids.as_str(), note))
        .collect();
    let (nothing, again) = (Value::Null, json!("Again"));
    assert_eq!(
        stands,
        [
            // The call is named. Then a piece that ends inside the first name.
            (0, "", &nothing),
            (0, "", &nothing),
            // The surface and its first component, in one message.
            (1, "root", &nothing),
            // A piece that ends inside a name gives nothing.
            (0, "root", &nothing),
            (1, "root title", &nothing),
            // Two components became complete in this piece, and are one message.
            (1, "again root sum title", &nothing),
            (1, "again again_label root sum title", &nothing),
            (1, "again again_label root sum title", &again),
            // The end brings nothing: the parts were the screen.
            (0, "again again_label root sum title", &again),
        ]
    );
    assert_eq!(held(&record, "main"), held(&page, "main"));
    assert_eq!(
        held(&page, "main")["data"],
        json!({ "app": { "orders": 41 }, "note": "Again" })
    );
    assert_eq!(outcomes(&attempts), [Outcome::Valid]);
    assert_eq!(record.complete("main"), Ok(()));
}

#[test]
fn what_one_piece_completes_is_one_message_and_a_whole_answer_is_the_message_of_draw() {
    let (drawing, before) = (orders(), empty_page());
    let streamed = stream_on(
        &before,
        &drawing,
        "main",
        &Model::new(pieces(ORDERS, &[]), vec![]),
    );
    assert_eq!(streamed.result, Ok(()));
    let mut page = before.clone();
    let mut attempts = Vec::new();
    let drawn = now(kit().draw(
        &Recorded::new([whole(ORDERS)]),
        &mut page,
        &drawing,
        &mut attempts,
    ));
    assert_eq!(streamed.sent, [drawn.expect("it is valid")]);
    assert_eq!(streamed.attempts, attempts);

    // Cut after the second component and inside the data: the surface with two, then three, then the data.
    let cuts = after(ORDERS, &["\"Orders\"},", "\"dataModel\":{"]);
    let streamed = stream_on(
        &before,
        &drawing,
        "main",
        &Model::new(pieces(ORDERS, &cuts), vec![]),
    );
    let kinds = |message: &&Value| {
        let message = message.as_object().expect("an object");
        let kind = message
            .keys()
            .find(|key| *key != "version")
            .expect("a kind");
        let count = message[kind]["components"].as_array().map_or(0, Vec::len);
        format!("{kind} {count}")
    };
    let sent: Vec<String> = streamed
        .sent
        .iter()
        .flatten()
        .map(|message| kinds(&message))
        .collect();
    assert_eq!(
        sent,
        ["createSurface 2", "updateComponents 3", "updateDataModel 0"]
    );
    assert_eq!(streamed.sent.len(), 3);
    // What the application adds is in the first of them, and only there.
    let first = &streamed.sent[0][0]["createSurface"];
    assert_eq!(first["dataModel"], json!({ "app": { "orders": 41 } }));
    assert_eq!(
        streamed.sent[2][0]["updateDataModel"],
        json!({ "surfaceId": "main", "path": "/note", "value": "Again" })
    );
    assert_eq!(held(&streamed.page, "main"), held(&page, "main"));
}

fn read(path: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(path);
    std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// A recorded run of `spec/agent-ui/corpus/model/`: the page before it, what was asked, and each answer.
struct Recording {
    name: String,
    before: Validator,
    surface: String,
    drawing: Drawing,
    answers: Vec<String>,
}

fn recordings() -> Vec<Recording> {
    let requests: Value =
        serde_json::from_str(&read("spec/agent-ui/corpus/model/requests.json")).expect("JSON");
    let recorded = read("spec/agent-ui/corpus/model/replies.jsonl");
    let runs = recorded.lines().map(|line| {
        let run: Value = serde_json::from_str(line).expect("a line of JSON");
        let name = run["run"].as_str().expect("a name").to_owned();
        let request = name.split('.').next().unwrap_or_default();
        let requests = requests.as_array().expect("a list").iter();
        let request = requests
            .clone()
            .find(|known| known["id"] == request)
            .expect("its request");
        let mut before = empty_page();
        for message in request["shown"].as_array().into_iter().flatten() {
            assert_eq!(
                before.check(message),
                Ok(()),
                "{name}: the screen before it"
            );
        }
        let replies = run["replies"].as_array().expect("replies").iter();
        fn text(reply: &Value) -> &str {
            reply["messages"].as_str().expect("text")
        }
        // The study asked for the messages of the standard. Each answer goes in without them.
        let answers: Vec<String> = replies
            .clone()
            .map(|reply| flat(&serde_json::from_str(text(reply)).expect("JSON")).to_string())
            .collect();
        let first = replies.clone().next().map(text).expect("an answer");
        let named = first.split("\"surfaceId\"").nth(1).expect("a surface");
        let surface = named.split('"').nth(1).expect("its id");
        let asked = Message::User(request["ask"].as_str().expect("text").to_owned());
        Recording {
            drawing: Drawing::new(surface, vec![asked]),
            surface: surface.to_owned(),
            name,
            before,
            answers,
        }
    });
    runs.collect()
}

/// What `draw` makes of the answers, each as a whole.
fn drawn(recording: &Recording, answers: &[&str]) -> (Result<(), ()>, Vec<Attempt>, Validator) {
    let model = Recorded::new(answers.iter().map(|answer| whole(answer)));
    let (mut page, mut attempts) = (recording.before.clone(), Vec::new());
    let result = now(kit().draw(&model, &mut page, &recording.drawing, &mut attempts));
    (result.map(drop).map_err(drop), attempts, page)
}

/// Draws the first answer in these pieces, and holds the result to what `draw` makes of it as a whole.
fn same_as_whole(recording: &Recording, cuts: &[usize]) -> Streamed {
    let answers: Vec<&str> = recording.answers.iter().map(String::as_str).collect();
    let (result, attempts, whole_page) = drawn(recording, &answers);
    let repairs = answers[1..].iter().map(|answer| whole(answer)).collect();
    let model = Model::new(pieces(answers[0], cuts), repairs);
    let id = recording.surface.as_str();
    let streamed = stream_on(&recording.before, &recording.drawing, id, &model);
    let name = &recording.name;
    assert_eq!(
        streamed.result.is_ok(),
        result.is_ok(),
        "{name} cut at {cuts:?}"
    );
    assert_eq!(streamed.attempts, attempts, "{name} cut at {cuts:?}");
    assert_eq!(
        held(&streamed.page, id),
        held(&whole_page, id),
        "{name} cut at {cuts:?}: the page"
    );
    streamed
}

fn recording_like(other: &Recording) -> Recording {
    Recording {
        name: other.name.clone(),
        before: other.before.clone(),
        surface: other.surface.clone(),
        drawing: other.drawing.clone(),
        answers: other.answers.clone(),
    }
}

/// Whether every component and every member of the data that a page holds is one of these screens, whole.
fn is_made_of(page: &Value, screens: &[Value]) -> bool {
    let components = page["components"].as_array().into_iter().flatten();
    let members = page["data"].as_object().into_iter().flatten();
    let has = |component: &Value| {
        screens.iter().any(|screen| {
            screen["components"]
                .as_array()
                .is_some_and(|all| all.contains(component))
        })
    };
    let holds = |(name, value): (&String, &Value)| {
        screens
            .iter()
            .any(|screen| screen["data"].get(name) == Some(value))
    };
    components.clone().all(has) && members.clone().all(holds)
}

/// A screen that has what is hard to cut: characters of two, three and four bytes, escapes, a pair of
/// surrogates, numbers, nested data, and blanks between its parts.
const HARD: &str = r#" { "dataModel" : {"greeting":"Grüße, 世界 😀 \"quoted\" \\ \/ \u00e9\ud83d\ude00\n","count":-12.5e-1,"big":123456789012345678,"rows":[{"n":1,"t":"}]"},{"n":2,"t":"[{"}],"flags":{"a":true,"b":false,"c":null},"empty":{}} ,
  "components" : [ {"id":"root","component":"Column","children":["hello","rows"]},{"id":"hello","component":"Text","text":{"@path":"/greeting"}},
  {"id":"rows","component":"List","children":{"componentId":"row","path":"/rows"}} , {"id":"row","component":"Text","text":{"@path":"t"}} ] } "#;

/// A change to that screen, as hard: the components first, then what changes in the data, one of them a
/// member that is taken away.
const HARD_CHANGE: &str = r#"{"components":[{"id":"hello","component":"Text","text":"é]}"},{"id":"root","component":"Column","children":["hello","rows","more"]},
  {"id":"more","component":"Text","text":"More \ud83d\ude00"}], "updateDataModel" : [ {"path":"/count","value":7}, {"path":"/rows/0/t","value":"{[\"}"} ,{"path":"/flags/c","value":null},{"value":"Grüße","path":"/greeting"}]}"#;

#[test]
fn every_cut_gives_the_whole_answer_and_never_half_a_message() {
    let all = recordings();
    let by_name = |name: &str| {
        all.iter()
            .find(|run| run.name == name)
            .expect("it is recorded")
    };
    let hard = Recording {
        name: "hard".to_owned(),
        before: empty_page(),
        surface: "main".to_owned(),
        drawing: Drawing::new("main", vec![Message::User("Greet.".to_owned())]),
        answers: vec![HARD.to_owned()],
    };
    let hard_change = Recording {
        name: "a hard change".to_owned(),
        before: same_as_whole(&hard, &[]).page,
        answers: vec![HARD_CHANGE.to_owned()],
        ..recording_like(&hard)
    };
    // A screen with letters of more than one byte, a change of a screen that is there, one with data, and the
    // two hard ones.
    let chosen = [
        by_name("b02.schema.haiku-5-5.2"),
        by_name("b10.schema.haiku-5-5.1"),
        by_name("b01.schema.sonnet-5-6.1"),
        &hard,
        &hard_change,
    ];
    let mut cuts = 0;
    for recording in chosen {
        let (name, text, id) = (
            &recording.name,
            &recording.answers[0],
            recording.surface.as_str(),
        );
        let whole = held(&same_as_whole(recording, &[]).page, id);
        let before = held(&recording.before, id);
        assert_ne!(whole, before, "{name}: it is drawn");
        // What may stand on a page: what the screen holds before the answer and after each message that the
        // application writes from it.
        let mut screens = vec![before.clone()];
        let mut page = recording.before.clone();
        let model = Recorded::new([crate::whole(text)]);
        let written = now(kit().draw(
            &model,
            &mut recording.before.clone(),
            &recording.drawing,
            &mut Vec::new(),
        ));
        for message in written.expect("it is valid") {
            assert_eq!(page.check(&message), Ok(()), "{name}");
            screens.push(held(&page, id));
        }
        let holds = |streamed: &Streamed, cut: &dyn std::fmt::Debug| {
            assert_eq!(streamed.result, Ok(()), "{name} at {cut:?}");
            assert_eq!(
                streamed.settled(),
                Vec::<Vec<Value>>::new(),
                "{name} at {cut:?}: the parts were the screen"
            );
            for step in &streamed.steps {
                // Whatever is on the page at any moment is whole: each component and each member of the data is
                // one that a screen on the way has.
                assert!(
                    is_made_of(step, &screens),
                    "{name} at {cut:?}: something half in {step}"
                );
            }
        };
        let mut early = 0;
        // Every byte, also those inside a character.
        for cut in 0..=text.len() {
            let streamed = same_as_whole(recording, &[cut]);
            holds(&streamed, &cut);
            early += usize::from(streamed.early > 0);
            cuts += 1;
        }
        assert!(
            early * 2 > text.len(),
            "{name}: {early} of {} cuts show something early",
            text.len()
        );
        // One byte at a time.
        let each: Vec<usize> = (1..text.len()).collect();
        let streamed = same_as_whole(recording, &each);
        holds(&streamed, &"each byte");
        assert!(streamed.early > 3, "{name}: {} messages", streamed.early);
    }
    println!("{cuts} cuts of {} answers", chosen.len());
}

/// xorshift, so that a failure can be run again.
struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        usize::try_from(self.0 % limit.max(1) as u64).expect("it is below a usize")
    }
}

#[test]
fn random_pieces_of_every_recorded_answer_give_what_the_whole_answer_gives() {
    let mut random = Random(0x516_2026_1224);
    let all = recordings();
    let (mut runs, mut early, mut repaired) = (0, 0, 0);
    for recording in &all {
        let text = &recording.answers[0];
        for round in 0..6 {
            // Few large pieces, or many small ones.
            let count = [1, 3, 8, 40, 200, text.len() / 2][round];
            let mut cuts: Vec<usize> = (0..count).map(|_| random.below(text.len() + 1)).collect();
            cuts.sort_unstable();
            let streamed = same_as_whole(recording, &cuts);
            runs += 1;
            early += usize::from(streamed.early > 0);
            repaired += usize::from(streamed.attempts.len() > 1);
        }
    }
    println!(
        "{runs} runs of {} answers: {early} gave something early, {repaired} went through a repair",
        all.len()
    );
    assert_eq!(runs, 144 * 6);
    assert!(early > runs / 2);
    assert!(
        repaired > 0,
        "some recorded answers are wrong, and are repaired or not"
    );
}

/// A screen in four parts: its data, and three components. On a page that shows a screen it is a change:
/// what changes in the data, and the components that differ.
fn four_parts(on_a_screen: bool) -> [String; 4] {
    let (data, children) = match on_a_screen {
        false => (
            r#""dataModel":{"sum":41,"note":"All of today""#,
            r#"["title","body"]"#,
        ),
        true => (
            r#""updateDataModel":[{"path":"/sum","value":41},{"path":"/note","value":"All of today""#,
            r#"["title","old","body"]"#,
        ),
    };
    [
        data.to_owned(),
        format!(r#"{{"id":"root","component":"Column","children":{children}}}"#),
        r#"{"id":"title","component":"Text","text":"Orders"}"#.to_owned(),
        r#"{"id":"body","component":"Text","text":{"@path":"/sum"}}"#.to_owned(),
    ]
}

/// The data first, as a model that is drawn while it writes is asked to write it.
fn answer_of(parts: &[String; 4], on_a_screen: bool) -> String {
    let [data, components @ ..] = parts;
    let closes = if on_a_screen { "}]" } else { "}" };
    format!(
        "{{{data}{closes},\"components\":[{}]}}",
        components.join(",")
    )
}

/// The same with one part wrong, each behind something that is right: a member of the data that is not a
/// model's or a path that is none, a component that no catalog has, and a member that names another surface.
fn wrong_at(place: usize, on_a_screen: bool) -> String {
    let mut parts = four_parts(on_a_screen);
    match (place, on_a_screen) {
        (0, false) => parts[0] = parts[0].replace("\"note\"", "\"app\""),
        (0, true) => parts[0] = parts[0].replace("\"/note\"", "\"note\""),
        (3, _) => {
            let right = answer_of(&parts, on_a_screen);
            let open = right.strip_suffix('}').expect("an object");
            return format!("{open},\"surfaceId\":\"checkout\"}}");
        }
        _ => parts[place + 1] = parts[place + 1].replacen("\"Text\"", "\"Bogus\"", 1),
    }
    answer_of(&parts, on_a_screen)
}

/// A page that shows a screen which an earlier drawing left.
fn page_with_a_screen() -> Validator {
    let mut page = empty_page();
    let old = json!({ "version": "1.0", "createSurface": { "surfaceId": "main", "catalogId": BASIC, "components": [
        { "id": "root", "component": "Column", "children": ["title", "old"] },
        { "id": "title", "component": "Text", "text": "Before" },
        { "id": "old", "component": "Text", "text": { "@path": "/was" } }
    ], "dataModel": { "was": "there" } } });
    assert_eq!(page.check(&old), Ok(()));
    assert_eq!(page.complete("main"), Ok(()));
    page
}

#[test]
fn a_wrong_part_at_any_place_ends_at_the_repaired_screen_or_where_the_page_was() {
    let seven: Vec<usize> = (1..200).map(|piece| piece * 7).collect();
    for on_a_screen in [false, true] {
        let before = if on_a_screen {
            page_with_a_screen()
        } else {
            empty_page()
        };
        let right = answer_of(&four_parts(on_a_screen), on_a_screen);
        let drawing = main_surface();
        let (mut whole_page, mut none) = (before.clone(), Vec::new());
        let drawn = now(kit().draw(
            &Recorded::new([whole(&right)]),
            &mut whole_page,
            &drawing,
            &mut none,
        ));
        assert!(drawn.is_ok(), "{drawn:?}");

        for place in 0..4 {
            let wrong = wrong_at(place, on_a_screen);
            let case = format!("part {place} wrong, on a screen: {on_a_screen}");

            // A repair that is right. What the page shows stays, and it gets the rest.
            let mut repair = whole(&right);
            repair.usage = Usage::new(Some(250), Some(20));
            let model = Model::new(pieces(&wrong, &seven), vec![repair.clone()]);
            let streamed = stream_on(&before, &drawing, "main", &model);
            assert_eq!(streamed.result, Ok(()), "{case}");
            let [Outcome::Refused(codes), Outcome::Valid] = &outcomes(&streamed.attempts)[..]
            else {
                panic!("{case}: {:?}", streamed.attempts);
            };
            let costs: Vec<Usage> = streamed.attempts.iter().map(|call| call.usage).collect();
            assert_eq!(costs, [usage(), repair.usage], "{case}: each its own cost");
            assert_eq!(
                held(&streamed.page, "main"),
                held(&whole_page, "main"),
                "{case}: the page"
            );
            let sent = json!(streamed.sent).to_string();
            assert!(
                !sent.contains("Bogus")
                    && !sent.contains("deleteSurface")
                    && !sent.contains("checkout"),
                "{case}: {sent}"
            );
            // The page had what stands before the mistake while the model wrote again, and then got the rest.
            // Before the last mistake stands the whole screen, so nothing is left to send.
            assert!(streamed.early > 0, "{case}");
            assert_eq!(streamed.settled().len(), usize::from(place < 3), "{case}");
            let shown = &streamed.steps[streamed.early - 1];
            assert_ne!(
                shown,
                &held(&before, "main"),
                "{case}: something of the answer was on the page"
            );

            // No repair is right. The page is taken back, and then the error comes.
            let model = Model::new(pieces(&wrong, &seven), vec![whole(&wrong), whole(&wrong)]);
            let streamed = stream_on(&before, &drawing, "main", &model);
            let Err(DrawError::Refused(problems)) = &streamed.result else {
                panic!("{case}: {:?}", streamed.result);
            };
            assert_eq!(&vec![problems[0].code.clone()], codes, "{case}");
            assert_eq!(streamed.attempts.len(), 3, "{case}");
            assert_eq!(
                streamed.settled().len(),
                1,
                "{case}: it is taken back at once"
            );
            assert_eq!(
                held(&streamed.page, "main"),
                held(&before, "main"),
                "{case}: the page is as before"
            );
            let sent = json!(streamed.sent).to_string();
            assert!(
                !sent.contains("Bogus") && !sent.contains("checkout"),
                "{case}"
            );
            let mut record = streamed.record;
            assert_eq!(
                record.complete("main"),
                Ok(()),
                "{case}: nothing of the drawing is left open"
            );
        }
    }
}

#[test]
fn data_that_only_a_wrong_answer_wrote_is_taken_back() {
    // Nothing but data was shown before the mistake, so the components are the same all the time.
    let wrong = r#"{"updateDataModel":[{"path":"/half","value":1}],"components":[{"id":"title","component":"Bogus"}]}"#;
    let right = r#"{"updateDataModel":[{"path":"/whole","value":2}]}"#;
    let before = page_with_a_screen();
    let cases = [
        (vec![whole(wrong), whole(wrong)], json!({ "was": "there" })),
        (vec![whole(right)], json!({ "was": "there", "whole": 2 })),
    ];
    for (repairs, expected) in cases {
        let is_repaired = repairs.len() == 1;
        let cut = after(wrong, &["\"value\":1}"]);
        let model = Model::new(pieces(wrong, &cut), repairs);
        let streamed = stream_on(&before, &main_surface(), "main", &model);
        assert_eq!(streamed.result.is_ok(), is_repaired);
        assert_eq!(streamed.early, 1);
        assert_eq!(streamed.steps[0]["data"]["half"], json!(1), "it was shown");
        let mut wanted = held(&before, "main");
        wanted["data"] = expected;
        assert_eq!(held(&streamed.page, "main"), wanted);
    }
}

/// An entry that is no change is wrong like any other part: what is right behind it does not go out, in the
/// same piece or in a later one, and the answer is refused as a whole.
#[test]
fn nothing_goes_out_behind_a_change_to_the_data_that_is_none() {
    let right = r#"{"updateDataModel":[{"path":"/whole","value":2}]}"#;
    let before = page_with_a_screen();
    for entry in [r#"{"value":{"lost":1}}"#, r#"{"path":"/a"}"#, "7"] {
        let wrong = format!(
            r#"{{"updateDataModel":[{{"path":"/half","value":1}},{entry},{{"path":"/late","value":3}}],"components":[{{"id":"title","component":"Text","text":"Late"}}]}}"#
        );
        let each = after(
            &wrong,
            &["\"value\":1}", entry, "\"value\":3}", "\"Late\"}"],
        );
        let at_once = after(&wrong, &["\"Late\"}"]);
        for cut in [each, at_once] {
            let model = Model::new(pieces(&wrong, &cut), vec![whole(right)]);
            let streamed = stream_on(&before, &main_surface(), "main", &model);
            assert_eq!(streamed.result, Ok(()));
            assert_eq!(
                outcomes(&streamed.attempts),
                [
                    Outcome::Refused(vec![forma_a2ui::types::ErrorCode::ValidationFailed]),
                    Outcome::Valid
                ]
            );
            assert_eq!(streamed.early, 1, "{entry}, {cut:?}");
            assert_eq!(
                streamed.steps[0]["data"],
                json!({ "was": "there", "half": 1 })
            );
            assert_eq!(
                streamed.steps[0]["components"],
                held(&before, "main")["components"]
            );
        }
    }
}

#[test]
fn a_surface_that_is_painted_anew_returns_its_data_if_it_did_before() {
    // The application said so when it created the surface, and says nothing of it with this drawing.
    let mut before = empty_page();
    let old = json!({ "version": "1.0", "createSurface": { "surfaceId": "main", "catalogId": BASIC, "sendDataModel": true, "components": [
        { "id": "root", "component": "Text", "text": "Before" }
    ] } });
    assert_eq!(before.check(&old), Ok(()));
    let more = r#"{"components":[{"id":"root","component":"Column","children":["new"]},{"id":"new","component":"Text","text":"New"}"#;
    let other = r#"{"components":[{"id":"root","component":"Text","text":"After"}]}"#;

    // The provider fails: the surface is as before, also in this.
    let model = Model::default();
    model.give(pieces(more, &[]).into_iter().take(2).map(Ok));
    model.give([Err(Lost)]);
    let failed = stream_on(&before, &main_surface(), "main", &model);
    assert_eq!(failed.result, Err(DrawError::Provider(Lost)));
    // The answer is cut off, and the repaired screen leaves out what was shown.
    let model = Model::new(pieces(more, &[]), vec![whole(other)]);
    let repaired = stream_on(&before, &main_surface(), "main", &model);
    assert_eq!(repaired.result, Ok(()));

    for (streamed, text) in [(failed, "Before"), (repaired, "After")] {
        let last = streamed.sent.last().expect("the surface anew");
        assert_eq!(
            last[1]["createSurface"]["sendDataModel"],
            json!(true),
            "{text}: {last:?}"
        );
        let mut wanted = held(&before, "main");
        wanted["components"][0]["text"] = json!(text);
        assert_eq!(held(&streamed.page, "main"), wanted);
    }
}

#[test]
fn a_repair_that_leaves_out_what_is_shown_paints_the_surface_anew() {
    // The first answer shows `title` and then goes wrong. The repaired screen has no `title`.
    let wrong = wrong_at(2, false);
    let other = r#"{"components":[{"id":"root","component":"Text","text":"Nothing to show"}]}"#;
    let drawing = main_surface().with_send_data_model();
    let shown = after(&wrong, &["\"Orders\"}"]);
    let model = Model::new(pieces(&wrong, &shown), vec![whole(other)]);
    let streamed = stream_on(&empty_page(), &drawing, "main", &model);
    assert_eq!(streamed.result, Ok(()));
    assert_eq!(
        ids(&streamed.page, "main"),
        ["root"],
        "no component is left behind"
    );
    let last = streamed.sent.last().expect("the repaired screen");
    assert_eq!(
        last[0],
        json!({ "version": "1.0", "deleteSurface": { "surfaceId": "main" } })
    );
    // In one go, and as the application asked for the surface.
    assert_eq!(last[1]["createSurface"]["sendDataModel"], json!(true));
    assert_eq!(last.len(), 2);
    let mut record = streamed.record;
    assert_eq!(record.complete("main"), Ok(()));
}

#[test]
fn an_answer_that_is_not_written_as_usual_is_judged_as_a_whole_answer_is() {
    let root = r#"{"id":"root","component":"Text","text":"Hello"}"#;
    let cases = [
        // As a formatter writes it.
        (
            format!("{{\n  \"components\": [\n    {root}\n  ],\n  \"dataModel\": {{\n    \"a\": 1\n  }}\n}}\n"),
            true,
        ),
        // A member of the data that is null, and one without a name, which no path leads to.
        (
            format!(r#"{{"dataModel":{{"a":null,"":1,"b":2}},"components":[{root}]}}"#),
            true,
        ),
        // The components twice: the second list counts, as for every reader of JSON.
        (
            format!(
                r#"{{"components":[{{"id":"root","component":"Text","text":"First"}}],"components":[{root}]}}"#
            ),
            true,
        ),
        // The data twice, and the second has less.
        (
            format!(
                r#"{{"dataModel":{{"a":1,"b":2}},"components":[{root}],"dataModel":{{"b":3}}}}"#
            ),
            true,
        ),
        // An id twice in one message, which a page refuses.
        (format!(r#"{{"components":[{root},{root}]}}"#), false),
        // What only the application may say, after the components and before them.
        (
            format!(r#"{{"components":[{root}],"sendDataModel":true}}"#),
            false,
        ),
        (
            format!(r#"{{"surfaceId":"checkout","components":[{root}]}}"#),
            false,
        ),
        // The data as changes, where no screen is up.
        (
            format!(r#"{{"components":[{root}],"updateDataModel":[{{"path":"/a","value":1}}]}}"#),
            false,
        ),
        // The messages of the standard, as the kit took them before the tool was flat.
        (
            format!(
                r#"{{"messages":[{{"version":"1.0","createSurface":{{"surfaceId":"main","catalogId":"{BASIC}","components":[{root}]}}}}]}}"#
            ),
            false,
        ),
        // The components as one object and not a list.
        (format!(r#"{{"components":{root}}}"#), false),
    ];
    for (answer, valid) in cases {
        let recording = Recording {
            name: answer.clone(),
            before: empty_page(),
            surface: "main".to_owned(),
            drawing: main_surface(),
            answers: vec![answer.clone()],
        };
        for cuts in [vec![], vec![answer.len() / 2], (1..answer.len()).collect()] {
            let streamed = same_as_whole(&recording, &cuts);
            assert_eq!(streamed.result.is_ok(), valid, "{answer}");
            assert_eq!(streamed.page.surface("main").is_some(), valid, "{answer}");
        }
    }
}

#[test]
fn model_output_cannot_turn_on_send_data_model_while_it_arrives() {
    let hostile = ORDERS.replace(
        "\"components\":[",
        "\"sendDataModel\":true,\"components\":[",
    );
    let each: Vec<usize> = (1..hostile.len()).collect();
    let again = vec![whole(&hostile), whole(&hostile)];
    let streamed = stream_on(
        &empty_page(),
        &orders(),
        "main",
        &Model::new(pieces(&hostile, &each), again),
    );
    assert!(
        matches!(streamed.result, Err(DrawError::Refused(_))),
        "{:?}",
        streamed.result
    );
    assert_eq!(
        streamed.sent,
        Vec::<Vec<Value>>::new(),
        "no page was sent a surface that returns its data"
    );
    // And the same screen without it is on the page from its first component on.
    let streamed = stream_on(
        &empty_page(),
        &orders(),
        "main",
        &Model::new(pieces(ORDERS, &each), vec![]),
    );
    assert_eq!(streamed.result, Ok(()));
    assert_eq!(
        streamed.sent[0][0]["createSurface"].get("sendDataModel"),
        None
    );
}

#[test]
fn the_applications_data_for_a_screen_that_is_there_goes_out_with_the_first_part_and_comes_back_with_a_failure(
) {
    let mut before = empty_page();
    let (mut attempts, first) = (Vec::new(), orders());
    let drawn = now(kit().draw(
        &Recorded::new([whole(ORDERS)]),
        &mut before,
        &first,
        &mut attempts,
    ));
    assert!(drawn.is_ok());
    let change = r#"{"components":[{"id":"title","component":"Text","text":"Today"},{"id":"sum","component":"Bogus"}]}"#;
    let drawing = main_surface().with_data(json!({ "orders": 42 }));
    let model = Model::new(
        pieces(change, &after(change, &["\"Today\"},"])),
        vec![whole(change), whole(change)],
    );
    let streamed = stream_on(&before, &drawing, "main", &model);
    assert!(matches!(streamed.result, Err(DrawError::Refused(_))));
    let kinds: Vec<Vec<&str>> = streamed
        .sent
        .iter()
        .map(|messages| {
            messages
                .iter()
                .flat_map(|message| {
                    message
                        .as_object()
                        .expect("an object")
                        .keys()
                        .map(String::as_str)
                })
                .filter(|key| *key != "version")
                .collect()
        })
        .collect();
    // The new data with the first component, and both taken back before the error.
    assert_eq!(
        kinds,
        [
            vec!["updateDataModel", "updateComponents"],
            vec!["updateComponents", "updateDataModel"]
        ]
    );
    assert_eq!(
        streamed.sent[0][0]["updateDataModel"]["value"],
        json!({ "orders": 42 })
    );
    assert_eq!(held(&streamed.page, "main"), held(&before, "main"));
    assert_eq!(
        held(&streamed.page, "main")["data"]["app"],
        json!({ "orders": 41 })
    );
}

#[test]
fn leaving_at_any_point_ends_the_request_and_leaves_what_was_sent() {
    let each: Vec<usize> = (1..ORDERS.len()).step_by(5).collect();
    let all = pieces(ORDERS, &each);
    let drawing = orders();
    let mut seen = Vec::new();
    for leave_after in 0..=all.len() {
        let model = Model::default();
        // The provider says what the request cost before it writes.
        model.give([Ok(Piece::Usage(Usage::new(Some(900), None)))]);
        model.give(all.iter().take(leave_after).cloned().map(Ok));
        let (mut record, page) = (empty_page(), Page::new());
        let mut attempts = Vec::new();
        let over = {
            let stream = kit().stream(&model, &mut record, &drawing, &mut attempts);
            let mut run = pin!(send_all(stream, &page));
            let over = match run.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
                Poll::Pending => false,
                Poll::Ready(result) => result.map(|()| true).expect("it is valid"),
            };
            assert_eq!(over, leave_after == all.len());
            assert_eq!(
                model.open.load(Ordering::SeqCst),
                usize::from(!over),
                "the answer is open while it is read"
            );
            // Here the run is dropped where it waits for the model, as a server drops it when the person is gone.
            over
        };
        let page = page.holds.into_inner().expect("no test panics with it");
        assert_eq!(
            model.open.load(Ordering::SeqCst),
            0,
            "after {leave_after} pieces: the request is let go of"
        );
        assert_eq!(
            held(&record, "main"),
            held(&page, "main"),
            "after {leave_after} pieces: the record is the page"
        );
        let expected = if over {
            Outcome::Valid
        } else {
            Outcome::Unfinished
        };
        assert_eq!(
            outcomes(&attempts),
            [expected],
            "after {leave_after} pieces"
        );
        let known = if over {
            usage()
        } else {
            Usage::new(Some(900), None)
        };
        assert_eq!(
            attempts[0].usage, known,
            "after {leave_after} pieces: what was known of the cost"
        );
        if !over {
            assert_eq!(attempts[0].to_string(), "unfinished, 900 tokens in, ? out");
        }
        // Every component on the page is a whole one of the screen.
        let whole_screen = held(
            &stream_on(
                &empty_page(),
                &drawing,
                "main",
                &Model::new(pieces(ORDERS, &[]), vec![]),
            )
            .page,
            "main",
        );
        assert!(
            is_made_of(&held(&page, "main"), &[whole_screen]),
            "after {leave_after} pieces"
        );
        seen.push(ids(&page, "main").len());
    }
    assert!(seen.windows(2).all(|pair| pair[0] <= pair[1]), "{seen:?}");
    assert_eq!((seen[0], seen[seen.len() - 1]), (0, 5));
}

/// One call of `next`, dropped if it has to wait. Gives the messages to a page.
fn once(
    stream: &mut Stream<'_, Model>,
    page: &mut Validator,
) -> Poll<Result<bool, DrawError<Lost>>> {
    let next = pin!(stream.next()).poll(&mut Context::from_waker(Waker::noop()));
    next.map_ok(|messages| {
        for message in messages.iter().flatten() {
            assert_eq!(page.check(message), Ok(()), "the page takes {message}");
        }
        messages.is_some()
    })
}

#[test]
fn a_next_that_was_dropped_while_it_waited_never_ends_as_a_whole_screen() {
    let drawing = main_surface();
    for on_a_screen in [false, true] {
        let before = if on_a_screen {
            page_with_a_screen()
        } else {
            empty_page()
        };
        let right = answer_of(&four_parts(on_a_screen), on_a_screen);
        let each: Vec<usize> = (1..right.len()).step_by(9).collect();
        let all = pieces(&right, &each);
        // It waits for the request to be taken, for each piece, and for a repair.
        let mut models = vec![Model {
            silent: Some(Silent::Drawing),
            ..Model::default()
        }];
        models.extend((0..all.len()).map(|given| Model::new(all[..given].to_vec(), vec![])));
        models.push(Model {
            silent: Some(Silent::Repair),
            ..Model::new(pieces(&wrong_at(3, on_a_screen), &each), vec![])
        });
        let mut halves = 0;
        for (index, model) in models.iter().enumerate() {
            let case = format!("model {index}, on a screen: {on_a_screen}");
            let (mut record, mut page) = (before.clone(), before.clone());
            let mut attempts = Vec::new();
            let mut stream = kit().stream(model, &mut record, &drawing, &mut attempts);
            while let Poll::Ready(next) = once(&mut stream, &mut page) {
                assert_eq!(next, Ok(true), "{case}");
            }
            assert_eq!(model.open.load(Ordering::SeqCst), 0, "{case}: let go of");
            let is_half = held(&page, "main") != held(&before, "main");
            halves += usize::from(is_half);

            // The rest is there now, and nobody reads it. The page is taken back, and then the error comes, once.
            model.give(all.iter().cloned().map(Ok));
            if is_half {
                assert_eq!(
                    once(&mut stream, &mut page),
                    Poll::Ready(Ok(true)),
                    "{case}"
                );
            }
            let error = Err(DrawError::Unfinished);
            assert_eq!(once(&mut stream, &mut page), Poll::Ready(error), "{case}");
            assert_eq!(
                once(&mut stream, &mut page),
                Poll::Ready(Ok(false)),
                "{case}"
            );
            drop(stream);
            assert_eq!(held(&page, "main"), held(&before, "main"), "{case}");
            assert_eq!(held(&record, "main"), held(&before, "main"), "{case}");
            assert!(!outcomes(&attempts).contains(&Outcome::Valid), "{case}");
            // The call that was waited for is in the record too: it may have to be paid for.
            let outcomes = outcomes(&attempts);
            let calls = if model.silent == Some(Silent::Repair) {
                2
            } else {
                1
            };
            assert_eq!(outcomes.len(), calls, "{case}: {outcomes:?}");
            assert_eq!(outcomes.last(), Some(&Outcome::Unfinished), "{case}");
        }
        assert!(halves > 10, "{halves} times something was shown");
    }
}

#[test]
fn what_a_model_may_not_send_is_in_no_record_also_when_a_validator_would_take_it() {
    // A binding to data that the application does not have, and a pattern that a page refuses to match. A
    // validator takes both, so only the kit keeps them from a page.
    let title = r#"{"id":"title","component":"Text","text":"Orders"}"#;
    let made_up = r#"{"id":"title","component":"Text","text":{"@path":"/app/nothing"}}"#;
    let pattern = r#"{"id":"title","component":"TextField","label":"Code","value":{"@path":"/note"},"@checks":[{"condition":{"@call":"not","args":{"value":{"@call":"regex","args":{"value":{"@path":"/note"},"pattern":"(\\d+)+$"}}}},"message":"No codes here."}]}"#;
    let drawing = orders();
    for wrong in [made_up, pattern] {
        let answer = ORDERS.replace(title, wrong);
        assert_ne!(answer, ORDERS);
        let each: Vec<usize> = (1..answer.len()).step_by(9).collect();
        let all = pieces(&answer, &each);
        // Wherever the run is dropped, the record holds what the page was sent, and neither holds the component.
        for leave_after in 0..all.len() {
            let model = Model::default();
            model.give(all.iter().take(leave_after).cloned().map(Ok));
            let (mut record, page) = (empty_page(), Page::new());
            let mut attempts = Vec::new();
            {
                let stream = kit().stream(&model, &mut record, &drawing, &mut attempts);
                let mut run = pin!(send_all(stream, &page));
                assert!(run
                    .as_mut()
                    .poll(&mut Context::from_waker(Waker::noop()))
                    .is_pending());
            }
            let page = page.holds.into_inner().expect("no test panics with it");
            assert_eq!(
                held(&record, "main"),
                held(&page, "main"),
                "after {leave_after} pieces"
            );
            assert!(
                !ids(&record, "main").contains(&"title".to_owned()),
                "after {leave_after} pieces"
            );
        }
        // To its end, the model is told why, and the page gets the screen of the repair.
        let streamed = stream_on(
            &empty_page(),
            &drawing,
            "main",
            &Model::new(all, vec![whole(ORDERS)]),
        );
        assert_eq!(streamed.result, Ok(()));
        assert_eq!(streamed.attempts.len(), 2);
        assert!(
            !json!(streamed.sent).to_string().contains(&wrong[20..60]),
            "it was never sent"
        );
        assert!(streamed.early > 0, "what stands before it was");
    }
}

#[test]
fn a_provider_that_fails_in_the_middle_takes_back_what_was_shown() {
    let half = pieces(ORDERS, &[400]);
    let model = Model::default();
    model.give(half.into_iter().take(2).map(Ok));
    model.give([Err(Lost)]);
    let streamed = stream_on(&empty_page(), &orders(), "main", &model);
    assert_eq!(streamed.result, Err(DrawError::Provider(Lost)));
    assert_eq!(outcomes(&streamed.attempts), [Outcome::NoAnswer]);
    assert_eq!(
        streamed.sent.len(),
        2,
        "a part of the screen, and then its removal"
    );
    assert_eq!(
        streamed.sent[1],
        [json!({ "version": "1.0", "deleteSurface": { "surfaceId": "main" } })]
    );
    assert!(streamed.page.surface("main").is_none() && streamed.record.surface("main").is_none());
    assert_eq!(model.open.load(Ordering::SeqCst), 0);
}

#[test]
fn an_answer_that_never_ends_or_nests_without_end_is_read_to_its_cap_and_no_further() {
    const CAP: usize = 1_048_576;
    let endless = |unit: &dyn Fn(usize) -> String, size: usize| {
        let begins = r#"{"components":["#.to_owned();
        // More than twice what may be read. Nothing ever says that it is over.
        let mut text = begins.into_bytes();
        let mut units = 0;
        while text.len() < 2 * CAP + size {
            text.extend(unit(units).bytes());
            units += 1;
        }
        let model = Model::new(
            vec![Piece::Call {
                name: "draw_surface".to_owned(),
            }],
            vec![whole(ORDERS)],
        );
        model.give(
            text.chunks(size)
                .map(|piece| Ok(Piece::Arguments(piece.to_vec()))),
        );
        let started = std::time::Instant::now();
        let streamed = stream_on(&empty_page(), &orders(), "main", &model);
        let read = model.read.load(Ordering::SeqCst);
        assert!(
            read <= CAP / size + 3,
            "{read} pieces of {size} bytes were read"
        );
        // It is judged as an answer that is too large, and the model is asked once more.
        assert_eq!(
            outcomes(&streamed.attempts),
            [Outcome::Unreadable, Outcome::Valid]
        );
        assert_eq!(
            streamed.attempts[0].usage,
            Usage::default(),
            "nothing was known of its cost"
        );
        assert_eq!(streamed.result, Ok(()));
        assert_eq!(ids(&streamed.page, "main").len(), 5);
        (streamed.sent.len(), started.elapsed())
    };
    // A text without an end, lists that open without an end, and components without an end, in large pieces
    // and in small ones.
    let component = |at: usize| format!(r#"{{"id":"c{at}","component":"Text","text":"x"}},"#);
    let units: [&dyn Fn(usize) -> String; 3] =
        [&|_| " ".to_owned(), &|_| "[".to_owned(), &component];
    let large = units.map(|unit| endless(unit, 65_536));
    let small = units.map(|unit| endless(unit, 16));
    println!("to the cap, messages and time: {large:?} in large pieces, {small:?} in small ones");
    // Pieces that bring nothing, calls without an end, and a cost that is said again and again: each has an end too.
    let name = || "draw_surface".to_owned();
    let hollow = [
        Piece::Arguments(Vec::new()),
        Piece::Call { name: name() },
        Piece::Usage(usage()),
    ];
    for piece in hollow {
        let mut model = Model::new(vec![Piece::Call { name: name() }], vec![whole(ORDERS)]);
        model.for_ever = Some(piece);
        let streamed = stream_on(&empty_page(), &orders(), "main", &model);
        let attempts = outcomes(&streamed.attempts);
        assert_eq!(attempts, [Outcome::Unreadable, Outcome::Valid]);
        assert!(model.read.load(Ordering::SeqCst) <= CAP + 2);
    }
    // A page holds 10,000 components, so that many go out one by one and none after them. Then the repaired screen.
    assert_eq!(
        small[2].0,
        10_000 + 1,
        "each component that a page takes, the first with its surface, and the repair"
    );
    // What costs the square of its length would take minutes here.
    assert!(
        large
            .iter()
            .chain(&small)
            .all(|(_, time)| time.as_secs() < 30),
        "{large:?} {small:?}"
    );
}

#[test]
fn an_answer_that_was_cut_off_or_calls_another_tool_is_never_drawn_however_much_arrived() {
    let mut cut_off = pieces(ORDERS, &[300]);
    cut_off.pop();
    cut_off.push(Piece::End {
        cut_off: true,
        usage: usage(),
    });
    let model = Model::new(cut_off, vec![whole(ORDERS)]);
    let streamed = stream_on(&empty_page(), &orders(), "main", &model);
    assert_eq!(
        outcomes(&streamed.attempts),
        [Outcome::Unreadable, Outcome::Valid]
    );
    assert_eq!(streamed.result, Ok(()));

    // Another tool, also after the right one, and arguments of no call at all.
    let other = |name: &str| Piece::Call {
        name: name.to_owned(),
    };
    let text = Piece::Arguments(ORDERS.as_bytes().to_vec());
    let end = Piece::End {
        cut_off: false,
        usage: usage(),
    };
    for calls in [
        vec![other("delete_everything"), text.clone(), end.clone()],
        vec![text.clone(), end.clone()],
        vec![
            other("draw_surface"),
            text.clone(),
            other("delete_everything"),
            end.clone(),
        ],
    ] {
        let early = calls.len() == 4;
        let model = Model::new(calls, vec![whole("[]"), whole("[]")]);
        let streamed = stream_on(&empty_page(), &orders(), "main", &model);
        assert_eq!(streamed.result, Err(DrawError::Refused(Vec::new())));
        assert_eq!(
            outcomes(&streamed.attempts),
            [
                Outcome::Unreadable,
                Outcome::Unreadable,
                Outcome::Unreadable
            ]
        );
        // What the right call showed is taken back when the answer turns out to be no answer.
        assert_eq!(streamed.sent.len(), if early { 2 } else { 0 });
        assert!(streamed.page.surface("main").is_none());
    }
}

#[test]
fn a_mistake_of_the_application_costs_no_call_and_is_returned_once() {
    let drawing = main_surface().with_data(json!({ "__proto__": 1 }));
    let model = Model::new(pieces(ORDERS, &[]), vec![]);
    let (mut record, mut attempts) = (empty_page(), Vec::new());
    let mut stream = kit().stream(&model, &mut record, &drawing, &mut attempts);
    assert!(matches!(now(stream.next()), Err(DrawError::Application(_))));
    assert_eq!(now(stream.next()), Ok(None));
    drop(stream);
    assert_eq!((attempts.len(), model.read.load(Ordering::SeqCst)), (0, 0));
}

#[test]
fn only_a_kit_that_streams_tells_the_model_the_order_and_every_other_prompt_is_unchanged() {
    let rules = read("crates/forma-a2ui/src/agent/rules.md");
    let asked = |kit: &ModelKit| {
        let model = Recorded::new([whole(ORDERS)]).in_pieces_of(7);
        let (mut page, mut attempts) = (empty_page(), Vec::new());
        let drawing = orders();
        let mut stream = kit.stream(&model, &mut page, &drawing, &mut attempts);
        while now(stream.next()).expect("it is valid").is_some() {}
        model.asked().remove(0).system
    };
    let plain = kit().clone().with("Keep it short.");
    assert_eq!(
        asked(&plain),
        format!("{rules}\n{INSTRUCTIONS}\nKeep it short.")
    );
    let order = "\n## Order\n- The screen is drawn while you write it. Write the data first, then `components` in the order a person reads the screen, from the top down.\n";
    let streaming = format!("{rules}{order}\n{INSTRUCTIONS}\nKeep it short.");
    assert_eq!(asked(&plain.clone().streaming()), streaming);
    assert_eq!(
        asked(&kit().clone().streaming().with("Keep it short.")),
        streaming
    );
    assert_eq!(order.matches(". ").count() + 1, 2, "two sentences");
}

#[test]
fn a_stream_can_run_on_a_server_with_threads() {
    fn sendable<T: Send>(value: T) -> T {
        value
    }
    let model = Recorded::new([whole(ORDERS)]).in_pieces_of(64);
    let (mut page, mut attempts) = (empty_page(), Vec::new());
    let drawing = orders();
    let mut stream = sendable(kit().stream(&model, &mut page, &drawing, &mut attempts));
    let mut times = 0;
    while now(sendable(stream.next())).expect("it is valid").is_some() {
        times += 1;
    }
    assert!(times > 3, "{times}");
}

/// The lines of the README are from the example, which `e2e/agent-ui/streaming.test.mjs` runs in a browser.
#[test]
fn the_readme_shows_how_the_example_server_sends_a_drawing() {
    let words = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
    let example = words(&read("crates/forma-a2ui/examples/surface_server.rs"));
    let readme = read("crates/forma-a2ui/README.md");
    let section = readme.split("#### In a run of forma-ag-ui").nth(1);
    let section = section
        .and_then(|it| it.split("\n### ").next())
        .expect("a section");
    let blocks: Vec<&str> = section
        .split("```rust\n")
        .skip(1)
        .filter_map(|part| part.split("```").next())
        .collect();
    assert_eq!(blocks.len(), 4);
    for block in blocks {
        assert!(
            example.contains(&words(block)),
            "not in the example:\n{block}"
        );
    }
}
