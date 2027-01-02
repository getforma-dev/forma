//! The Rust of `docs/agent-ui/questions.md`, word for word, and tests that hold what the guide says of it.

use std::sync::{Arc, Mutex};

use axum::Router;
use forma_a2ui::conversation::{Conversations, ThreadId};
use forma_a2ui::testing::SurfacePage;
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::{ResumeEntry, ResumeEntryStatus as Status, RunAgentInput};

use crate::kit::{kinds, refused, Hiccup};

const GUIDE: &str = include_str!("../../../../docs/agent-ui/questions.md");

/// The first block of the guide: a yes or a no before a booking is cancelled.
mod smallest {
    use crate::kit::You;

    use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};
    use forma_ag_ui::types::Interrupt;
    use serde_json::json;

    use super::{desk, Desk};

    pub(super) struct Clerk;

    impl Conversation for Clerk {
        type Owner = You;
        type State = Desk;

        async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
            Ok(desk(showing.state, showing.catalogs)?.into())
        }

        async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
            // The answer. What to cancel is what this server kept with the question, and only the yes is the page's.
            // It can come a second time, from a page that did not hear of the run which took it: a room that is
            // gone is cancelled already, so nothing is done twice.
            if let Some(answer) = turn.answers().into_iter().next().cloned() {
                let kept = answer.interrupt.metadata.as_ref().and_then(|kept| kept.get("room")?.as_str());
                if let Some(room) = kept.filter(|_| answer.is_yes()) {
                    turn.state.bookings.retain(|booking| booking.room != room);
                }
                return turn.show().await;
            }
            if let Some(press) = turn.pressed("cancel") {
                // The room is what the page sent. One that is not booked, or not any more, is not asked about.
                let room = press.text("room");
                if turn.state.bookings.iter().any(|booking| booking.room == room) {
                    // The run ends with the question, and the next request brings the answer.
                    turn.ask([Interrupt {
                        id: format!("{}/cancel", turn.input.run_id()),
                        reason: "approval".to_owned(),
                        message: Some(format!("Cancel {room}? It cannot be brought back.")),
                        metadata: Some([("room".to_owned(), json!(room))].into()),
                        ..Interrupt::default()
                    }]);
                }
            }
            Ok(())
        }

        fn failed(&self, failure: &Failure<'_>) {
            eprintln!("{failure}");
        }
    }
}

use std::collections::BTreeMap;
use std::io::Write;
use std::time::{Duration, SystemTime};

use forma_a2ui::basic::{Button, Column, List, Row, Text};
use forma_a2ui::conversation::{Conversation, Failed, Failure, Options, Screen, Setup, Showing, Turn};
use forma_a2ui::typed::{path, Accessibility, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use forma_ag_ui::types::{Interrupt, ResumeEntryStatus, Tool};
use forma_ag_ui::{result_reads_as, rfc3339, Answer, Audit, DefaultTrustPolicy, JsonLines};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::kit::You;

/// The rooms of the house, and the most people that one takes.
const ROOMS: [&str; 3] = ["Room 1", "Room 2", "Room 3"];
const MOST_PEOPLE: u64 = 12;

/// One booking. A room is booked once.
#[derive(Clone, Serialize, Deserialize)]
struct Booking {
    room: String,
    day: String,
    people: u64,
}

/// What a thread remembers: the bookings of this person.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Desk {
    bookings: Vec<Booking>,
    /// The last of the questions that were answered last. Their answers can come a second time, and are then not
    /// acted on again.
    #[serde(default)]
    answered: String,
}

impl Default for Desk {
    fn default() -> Self {
        let booking = |room: &str, day: &str, people| Booking { room: room.to_owned(), day: day.to_owned(), people };
        let bookings = vec![booking("Room 1", "2027-01-12", 4), booking("Room 2", "2027-01-14", 6)];
        Self { bookings, answered: String::new() }
    }
}

/// The screen: each booking with a button that cancels it, and below them a button for all and one for a new booking.
fn desk(desk: &Desk, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let row = |booking: &Booking| {
        let line = format!("{} on {}, for {}", booking.room, booking.day, booking.people);
        json!({ "room": booking.room, "line": line, "cancel": format!("Cancel {}", booking.room) })
    };
    let rows: Vec<Value> = desk.bookings.iter().map(row).collect();
    let cancel = Event::new("cancel").context("room", path("room"));
    let named = Accessibility::new().label(path("cancel"));
    let mut surface = Surface::new("desk", catalogs)?;
    surface
        .add("root", Column::new().children(["bookings", "cancel_all", "book"]))?
        .add("bookings", List::new().children(path("/bookings").each("booking")))?
        .add("booking", Row::new().children(["line", "cancel"]))?
        .add("line", Text::new().text(path("line")))?
        .add("cancel", Button::new().child("cancel_label").action(cancel).accessibility(named))?
        .add("cancel_label", Text::new().text("Cancel"))?
        .add("cancel_all", Button::new().child("cancel_all_label").action(Event::new("cancel_all")))?
        .add("cancel_all_label", Text::new().text("Cancel all"))?
        .add("book", Button::new().child("book_label").action(Event::new("book")))?
        .add("book_label", Text::new().text("Book a room"))?
        .data("/bookings", json!(rows))?;
    Ok(surface)
}

/// The agent. How long a person has for an answer is from your configuration.
struct Clerk {
    time_to_answer: Duration,
}

impl Clerk {
    /// The question before the booking at `at` is cancelled. What it is about is kept with it, on the server.
    fn whether_to_cancel(turn: &Turn<'_, Self>, at: usize, room: &str) -> Interrupt {
        Interrupt {
            id: format!("{}/cancel/{at}", turn.input.run_id()),
            reason: "approval".to_owned(),
            message: Some(format!("Cancel {room}? It cannot be brought back.")),
            metadata: Some([("room".to_owned(), json!(room))].into()),
            ..Interrupt::default()
        }
    }

    /// The question with fields. The schema says what is asked for, and the page makes a field of each property.
    fn which_room(&self, turn: &Turn<'_, Self>) -> Interrupt {
        let schema = json!({
            "type": "object",
            "properties": {
                "day": { "type": "string", "format": "date", "title": "Day" },
                "people": { "type": "integer", "minimum": 1, "maximum": MOST_PEOPLE, "title": "People" },
                "note": { "type": "string", "maxLength": 200, "title": "A note for the invitation" },
            },
            "required": ["day", "people"],
        });
        Interrupt {
            id: format!("{}/book", turn.input.run_id()),
            reason: "input".to_owned(),
            message: Some("Which day, and for how many people?".to_owned()),
            response_schema: schema.as_object().cloned().map(BTreeMap::from_iter),
            expires_at: Some(rfc3339(SystemTime::now() + self.time_to_answer)),
            ..Interrupt::default()
        }
    }
}

/// Cancels the booking that a question was about, if its answer is a yes.
async fn cancel(turn: &mut Turn<'_, Clerk>, answer: &Answer) -> Result<(), Failed> {
    let kept = answer.interrupt.metadata.as_ref().and_then(|kept| kept.get("room")?.as_str());
    let Some(room) = kept.filter(|_| answer.is_yes()) else {
        return Ok(()); // a no, or a question whose time was over
    };
    let bookings = &mut turn.state.bookings;
    // On record before it begins: what is done, and under which answer.
    let done = turn.input.tool("cancel_booking").under(answer).run(async {
        bookings.retain(|booking| booking.room != room);
        Ok::<(), Failed>(())
    });
    done.await
}

/// Books what the form brought, and gives the booking. No schema holds what a page sent, so each value is read and
/// bounded here, as anything else that a page sends.
async fn book(turn: &mut Turn<'_, Clerk>, answer: &Answer) -> Result<Option<Booking>, Failed> {
    let entered = answer.entry.payload.as_ref();
    let is_no = entered.and_then(|entered| entered.get("approved")).is_some_and(|approved| approved != true);
    if is_no || answer.entry.status != ResumeEntryStatus::Resolved {
        return Ok(None); // a no, or a question whose time was over
    }
    // A yes without its fields is a yes to the message alone, from a page that could not show them.
    let day = entered.and_then(|entered| entered["day"].as_str()).filter(|day| is_a_day(day));
    let people = entered.and_then(|entered| entered["people"].as_u64());
    let people = people.filter(|people| (1..=MOST_PEOPLE).contains(people));
    let (Some(day), Some(people)) = (day, people) else {
        turn.refuse("BOOKING_NOT_VALID");
        return Ok(None);
    };
    let booked: Vec<&str> = turn.state.bookings.iter().map(|booking| booking.room.as_str()).collect();
    let Some(room) = ROOMS.into_iter().find(|room| !booked.contains(room)) else {
        turn.refuse("NO_ROOM_FREE");
        return Ok(None);
    };
    let booking = Booking { room: room.to_owned(), day: day.to_owned(), people };
    let bookings = &mut turn.state.bookings;
    let done = turn.input.tool("book_room").under(answer).run(async {
        bookings.push(booking.clone());
        Ok::<(), Failed>(())
    });
    done.await?;
    Ok(Some(booking))
}

/// A day as the form sends it: `2027-01-14`.
fn is_a_day(day: &str) -> bool {
    let parts: Vec<&str> = day.split('-').collect();
    let lengths: Vec<usize> = parts.iter().map(|part| part.len()).collect();
    lengths == [4, 2, 2] && parts.iter().all(|part| part.bytes().all(|digit| digit.is_ascii_digit()))
}

/// The tool of the page, as the server describes it. The page offers one of this name.
fn copy_invitation() -> Tool {
    Tool {
        name: "copy_invitation".to_owned(),
        description: "Copies the invitation to the clipboard of the person".to_owned(),
        parameters: Some(
            json!({ "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] }),
        ),
        ..Tool::default()
    }
}

/// What the tool may give back. A result that does not read as this refuses its request.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Copied {
    #[allow(dead_code)]
    copied: bool,
}

/// Has the page copy the invitation. The run ends with the call, and the next request brings what the tool gave.
async fn invite(turn: &mut Turn<'_, Clerk>, booking: &Booking) -> Result<(), Failed> {
    let text = format!("{} on {}, for {} people.", booking.room, booking.day, booking.people);
    // Only a tool that this page offers is called: nobody could answer another one.
    if !turn.call("copy_invitation", &json!({ "text": text })).await? {
        return turn.say(format!("{} is booked.", booking.room)).await;
    }
    Ok(())
}

impl Conversation for Clerk {
    type Owner = You;
    type State = Desk;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(desk(showing.state, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        // The answers: one for each question that was open, in the order in which they were asked.
        let answers: Vec<Answer> = turn.answers().into_iter().cloned().collect();
        if let Some(last) = answers.last().map(|answer| answer.interrupt.id.clone()) {
            // A page that did not hear of the run which took its answers sends them again. What `show` saved says
            // whether that run did its work: the question that was answered last.
            if turn.state.answered == last {
                return Ok(());
            }
            let mut booked = None;
            for answer in &answers {
                match answer.interrupt.reason.as_str() {
                    "approval" => cancel(turn, answer).await?,
                    _ => booked = book(turn, answer).await?,
                }
            }
            turn.state.answered = last;
            turn.show().await?;
            return match booked {
                Some(booking) => invite(turn, &booking).await,
                None => Ok(()),
            };
        }
        // What the tool of the page gave back, or why it did not run.
        if let Some(result) = turn.result("copy_invitation") {
            let copied = result.error.is_none();
            let words = if copied { "The invitation is on your clipboard." } else { "The invitation was not copied." };
            return turn.say(words).await;
        }
        if turn.pressed("cancel_all").is_some() {
            // Several questions at once: the person answers all of them, and the answers come together.
            let bookings = turn.state.bookings.iter().enumerate();
            let questions: Vec<Interrupt> =
                bookings.map(|(at, booking)| Self::whether_to_cancel(turn, at, &booking.room)).collect();
            turn.ask(questions);
        }
        if let Some(press) = turn.pressed("cancel") {
            // The room is what the page sent. One that is not booked, or not any more, is not asked about.
            let room = press.text("room");
            if let Some(at) = turn.state.bookings.iter().position(|booking| booking.room == room) {
                turn.ask([Self::whether_to_cancel(turn, at, room)]);
            }
        }
        if turn.pressed("book").is_some() {
            turn.ask([self.which_room(turn)]);
        }
        Ok(())
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}

/// The record: one line of JSON for each thing that was asked, answered and done. `to` is a file that was opened to
/// append. A name that is not listed here is written as its size, because a model may have made it up.
fn record(to: impl Write + Send + 'static) -> Audit {
    Audit::new(JsonLines::new(to)).names(&["approval", "input", "cancel", "cancel_all", "book"])
}

/// What this page needs of `Setup` beside the usual: the record, and the one tool that the page may answer.
fn with_record_and_tool(setup: Setup<'_>, audit: Audit) -> Setup<'_> {
    Setup {
        endpoint: setup.endpoint.audit(audit),
        options: Options {
            // The result has to read as `Copied`, or its request is refused.
            policy: DefaultTrustPolicy::new().allow_page_tool(copy_invitation(), result_reads_as::<Copied>),
            ..Options::default()
        },
        ..setup
    }
}

/// A writer that a test reads again.
#[derive(Clone, Default)]
struct Written(Arc<Mutex<Vec<u8>>>);

impl Write for Written {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A server with a conversation of the guide, its record, and the tabs of its one person.
struct Served<C: Conversation<Owner = You>> {
    talk: Conversations<C>,
    router: Router,
    audit: Audit,
    written: Written,
    /// Where the threads are, which a test can disturb.
    store: Arc<Hiccup>,
}

impl<C: Conversation<Owner = You, State = Desk>> Served<C> {
    fn start(app: C) -> Self {
        let written = Written::default();
        let audit = record(written.clone());
        let own = audit.clone();
        let store = Arc::new(Hiccup::default());
        let talk = crate::kit::with_setup_on(&crate::kit::page(), Arc::clone(&store), |setup| {
            Conversations::new(app, with_record_and_tool(setup, own))
        });
        let talk = talk.expect("it starts");
        let router = Router::new().route("/agent", talk.agent());
        Self { talk, router, audit, written, store }
    }

    /// A tab on the thread `rooms`, which offers the tool of the guide or does not.
    async fn tab(&self, offers_the_tool: bool) -> SurfacePage {
        let id = self.talk.open(&You, "rooms").await;
        let page = TestPage::new(self.router.clone(), "/agent").on_thread(id.as_str()).naming_runs();
        let page = if offers_the_tool { page.tool("copy_invitation") } else { page };
        let mut tab = SurfacePage::new(page, vec![Arc::clone(&self.talk.catalogs()[0])]);
        crate::kit::open(&mut tab).await;
        tab
    }

    /// The rooms that are booked, as the store has them.
    async fn booked(&self) -> Vec<String> {
        let id = ThreadId::of(&You, "rooms");
        let stored = self.talk.endpoint().store().load("you", id.as_str()).await;
        let state = stored.expect("the store works").expect("a thread").thread.state().cloned().unwrap_or_default();
        let bookings = state["bookings"].as_array().cloned().unwrap_or_default();
        bookings.iter().map(|booking| booking["room"].as_str().unwrap().to_owned()).collect()
    }

    /// The records so far, each as JSON.
    fn records(&self) -> Vec<Value> {
        assert!(self.audit.flush(Duration::from_secs(5)), "the record is written");
        let written = String::from_utf8(self.written.0.lock().unwrap().clone()).unwrap();
        written.lines().filter(|line| !line.is_empty()).map(|line| serde_json::from_str(line).unwrap()).collect()
    }
}

fn clerk() -> Clerk {
    Clerk { time_to_answer: Duration::from_secs(600) }
}

/// The request that answers each open question of a tab in its own way.
fn answering(tab: &SurfacePage, answers: &[(Status, Option<Value>)]) -> RunAgentInput {
    let questions = tab.questions();
    let entry = |(question, (status, payload)): (&Interrupt, &(Status, Option<Value>))| ResumeEntry {
        interrupt_id: question.id.clone(),
        status: status.clone(),
        payload: payload.clone(),
        metadata: None,
    };
    let mut request = tab.request();
    request.resume = Some(questions.iter().zip(answers).map(entry).collect());
    request
}

/// The sentences of the guide, on one line.
fn flat() -> String {
    GUIDE.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The text blocks of the guide.
fn pictures() -> Vec<&'static str> {
    GUIDE.split("\n```text\n").skip(1).map(|rest| rest.split("\n```\n").next().expect("a block")).collect()
}

#[tokio::test]
async fn the_agent_asks_before_it_cancels_and_what_is_cancelled_is_what_the_server_kept() {
    asks_before_it_cancels(&Served::start(smallest::Clerk)).await;
    asks_before_it_cancels(&Served::start(clerk())).await;
}

async fn asks_before_it_cancels<C: Conversation<Owner = You, State = Desk>>(server: &Served<C>) {
    let mut tab = server.tab(false).await;
    assert_eq!(server.booked().await, ["Room 1", "Room 2"]);
    // The no of our page, the no of another client, something that says neither, and the yes.
    let no = json!({ "approved": false });
    let neither = json!({ "note": "later" });
    for (answer, payload, left) in [
        (Status::Cancelled, None, 2),
        (Status::Resolved, Some(&no), 2),
        (Status::Resolved, Some(&neither), 2),
        (Status::Resolved, None, 1),
    ] {
        let events = tab.run(tab.raising("desk", "cancel", "action", "/bookings/1")).await.unwrap();
        assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"), "the run ends with the question");
        let [question] = tab.questions() else { panic!("one question: {:?}", tab.questions()) };
        assert_eq!(question.message.as_deref(), Some("Cancel Room 2? It cannot be brought back."));
        assert!(flat().contains("`Cancel Room 2? It cannot be brought back.`"));
        // While the question is open the thread takes nothing else: a press is not taken, and the question comes again.
        tab.run(tab.raising("desk", "cancel", "action", "/bookings/0")).await.unwrap();
        assert_eq!(tab.questions().len(), 1);
        assert_eq!(server.booked().await.len(), 2, "nothing is done before the answer");
        // The answer names the question and carries a yes or a no. Nothing in it says which room.
        tab.run(tab.answering(&answer, payload)).await.unwrap();
        assert_eq!(server.booked().await.len(), left, "{answer:?} {payload:?}");
        assert!(tab.questions().is_empty());
    }
    assert_eq!(
        server.booked().await,
        ["Room 1"],
        "the room of the question, and not the one that was pressed meanwhile"
    );
    // A room that is not booked is not asked about.
    tab.run(tab.raising("desk", "cancel", "action", "/bookings/0")).await.unwrap();
    tab.run(tab.answering(&Status::Resolved, None)).await.unwrap();
    assert!(server.booked().await.is_empty());
}

#[tokio::test]
async fn a_question_with_fields_brings_what_was_entered_and_the_server_checks_it_again() {
    let server = Served::start(clerk());
    let mut tab = server.tab(false).await;
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    let [question] = tab.questions() else { panic!("one question") };
    assert_eq!(question.message.as_deref(), Some("Which day, and for how many people?"));
    // The fields are those of the schema, in the order of the alphabet.
    let schema = json!(question.response_schema);
    let fields: Vec<&String> = schema["properties"].as_object().unwrap().keys().collect();
    assert_eq!(fields, ["day", "note", "people"]);
    // The page writes `(optional)` behind the name of a field that is not required.
    assert_eq!(schema["required"], json!(["day", "people"]));
    assert!(flat().contains("**Day**, **A note for the invitation (optional)** and **People**"));
    assert!(question.expires_at.is_some());

    // What a form would not send: too many people, a day that is none, a yes without its fields.
    let wrong = [json!({ "day": "2027-02-03", "people": 40 }), json!({ "day": "tomorrow", "people": 4 })];
    for entered in wrong.iter().map(Some).chain([None]) {
        let events = tab.run(tab.answering(&Status::Resolved, entered)).await.unwrap();
        assert_eq!(refused(&events), ["BOOKING_NOT_VALID"], "{entered:?}");
        assert_eq!(server.booked().await.len(), 2);
        tab.run(tab.pressing("desk", "book")).await.unwrap();
    }
    // A no books nothing, and says nothing: that of our form, and those of another client, also with every field in it.
    let no = json!({ "approved": false });
    // What is not `true` is a no, however another client writes it.
    let noes = [json!(false), json!("false"), json!("no"), json!(0), Value::Null];
    let filled_in = noes.map(|no| json!({ "approved": no, "day": "2027-02-03", "people": 4 }));
    let resolved = [&no].into_iter().chain(&filled_in).map(|payload| (Status::Resolved, Some(payload)));
    for (status, payload) in resolved.chain([(Status::Cancelled, None)]) {
        let events = tab.run(tab.answering(&status, payload)).await.unwrap();
        assert!(refused(&events).is_empty(), "{payload:?}");
        assert_eq!(server.booked().await.len(), 2, "{payload:?}");
        if status == Status::Resolved {
            tab.run(tab.pressing("desk", "book")).await.unwrap();
        }
    }

    // What was entered is booked, in the first room that is free, also beside a yes. This page has no tool, so the agent
    // says so.
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    let entered = json!({ "approved": true, "day": "2027-02-03", "people": 5, "note": "Bring the plans." });
    tab.run(tab.answering(&Status::Resolved, Some(&entered))).await.unwrap();
    assert_eq!(server.booked().await, ["Room 1", "Room 2", "Room 3"]);
    assert_eq!(tab.last_words(), "Room 3 is booked.");
    assert!(tab.calls().is_empty(), "a tool that the page does not offer is not called");

    // And when no room is free, that has a code of its own.
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    let events = tab.run(tab.answering(&Status::Resolved, Some(&entered))).await.unwrap();
    assert_eq!(refused(&events), ["NO_ROOM_FREE"]);
}

/// The answers to what `asks` brings up come three times: in a run that fails where `show` saves, then again, and then
/// once more. `done` are the rooms that are booked when the work is done.
async fn comes_again<C: Conversation<Owner = You, State = Desk>>(
    server: &Served<C>,
    asks: impl FnOnce(&SurfacePage) -> RunAgentInput,
    entered: Option<&Value>,
    done: &[&str],
) {
    let mut tab = server.tab(false).await;
    tab.run(asks(&tab)).await.unwrap();
    let yes = tab.answering(&Status::Resolved, entered);
    let again = |tab: &SurfacePage| {
        let mut request = tab.request();
        request.resume.clone_from(&yes.resume);
        request
    };

    // The run that takes the answer fails where `show` saves: nothing is done, and the thread has the answer.
    server.store.fail_save(2);
    let events = tab.run(yes.clone()).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_ERROR"));
    assert_eq!(tab.failed(), Some("THREAD_NOT_SAVED"));
    assert_eq!(server.booked().await, ["Room 1", "Room 2"]);

    // The person sends it again, and it does its work now.
    crate::kit::open(&mut tab).await;
    let events = tab.run(again(&tab)).await.unwrap();
    assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
    assert_eq!(tab.failed(), None);
    assert_eq!(server.booked().await, done, "the second answer did what the first one allowed");

    // And once more, from a page that did not hear of that run: nothing is done a second time.
    let events = tab.run(again(&tab)).await.unwrap();
    assert!(refused(&events).is_empty(), "nothing is tried, so nothing is refused");
    assert_eq!(server.booked().await, done, "no second booking, and nothing else cancelled");
}

#[tokio::test]
async fn answers_that_come_again_do_their_work_after_a_run_that_failed_and_nothing_when_it_was_done() {
    // A yes to cancel Room 2, for the first agent of the guide.
    let cancels = |tab: &SurfacePage| tab.raising("desk", "cancel", "action", "/bookings/1");
    comes_again(&Served::start(smallest::Clerk), cancels, None, &["Room 1"]).await;
    // A booking with its fields, for the whole one: a second one would take the next free room.
    let entered = json!({ "day": "2027-02-03", "people": 5 });
    let books = |tab: &SurfacePage| tab.pressing("desk", "book");
    comes_again(&Served::start(clerk()), books, Some(&entered), &["Room 1", "Room 2", "Room 3"]).await;
    assert!(flat().contains("`turn.answers()`"));
}

#[tokio::test]
async fn an_invitation_that_was_lost_with_its_run_is_not_offered_again_and_the_room_is_booked_once() {
    let server = Served::start(clerk());
    let mut tab = server.tab(true).await;
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    let yes = tab.answering(&Status::Resolved, Some(&json!({ "day": "2027-02-03", "people": 5 })));
    // The answer and the booking are saved, and the run breaks off with the call of the tool.
    server.store.fail_save(3);
    let events = tab.run(yes.clone()).await.unwrap();
    assert!(kinds(&events).iter().any(|kind| kind == "TOOL_CALL_START"), "{:?}", kinds(&events));
    assert_eq!(tab.failed(), Some("THREAD_NOT_SAVED"));
    assert_eq!(server.booked().await, ["Room 1", "Room 2", "Room 3"]);

    // The same answer again: the person has the screen with the room, and nothing is booked or called.
    crate::kit::open(&mut tab).await;
    let mut again = tab.request();
    again.resume = yes.resume;
    let events = tab.run(again).await.unwrap();
    assert_eq!(tab.failed(), None);
    // No room is free any more, so a second booking would show as a refusal and not as a room.
    assert!(refused(&events).is_empty(), "nothing is tried, so nothing is refused");
    assert!(!kinds(&events).iter().any(|kind| kind == "TOOL_CALL_START"), "{:?}", kinds(&events));
    assert!(tab.calls().is_empty());
    assert_eq!(server.booked().await, ["Room 1", "Room 2", "Room 3"]);
    assert_eq!(tab.surface("desk").data()["bookings"][2]["line"], "Room 3 on 2027-02-03, for 5");
    assert!(flat()
        .contains("the same answer again leaves the person with the room on the screen, and without the invitation."));
}

#[tokio::test]
async fn after_its_time_a_question_takes_only_a_no() {
    let server = Served::start(Clerk { time_to_answer: Duration::ZERO });
    let mut tab = server.tab(false).await;
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    // The time is written to the second.
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    let entered = json!({ "day": "2027-02-03", "people": 5 });
    let late = tab.run(tab.answering(&Status::Resolved, Some(&entered))).await.unwrap_err();
    assert_eq!((late.status, late.code.as_str()), (409, "INTERRUPT_EXPIRED"));
    assert!(flat().contains("`INTERRUPT_EXPIRED`"));
    assert_eq!(server.booked().await.len(), 2, "reply was not called");
    assert_eq!(tab.questions().len(), 1, "and the question still waits");
    tab.run(tab.answering(&Status::Cancelled, None)).await.unwrap();
    assert!(tab.questions().is_empty());
    assert_eq!(server.booked().await.len(), 2);
}

#[tokio::test]
async fn a_second_tab_gets_the_question_and_only_the_first_answer_counts() {
    let server = Served::start(clerk());
    let mut first = server.tab(false).await;
    first.run(first.raising("desk", "cancel", "action", "/bookings/0")).await.unwrap();
    // A tab that opens now has the question too.
    let mut second = server.tab(false).await;
    assert_eq!(second.questions().len(), 1);
    second.run(second.answering(&Status::Cancelled, None)).await.unwrap();
    assert_eq!(server.booked().await.len(), 2, "the second tab said no");
    // The first tab still shows the question. Its yes comes too late, and cancels nothing.
    let late = first.run(first.answering(&Status::Resolved, None)).await.unwrap_err();
    assert_eq!((late.status, late.code.as_str()), (409, "INTERRUPT_ANSWERED"));
    assert!(flat().contains("`INTERRUPT_ANSWERED`"));
    assert_eq!(server.booked().await.len(), 2);
}

#[tokio::test]
async fn several_questions_are_answered_together_each_in_its_own_way() {
    let server = Served::start(clerk());
    let mut tab = server.tab(false).await;
    tab.run(tab.pressing("desk", "cancel_all")).await.unwrap();
    let asked: Vec<&str> = tab.questions().iter().filter_map(|question| question.message.as_deref()).collect();
    assert_eq!(asked, ["Cancel Room 1? It cannot be brought back.", "Cancel Room 2? It cannot be brought back."]);
    // An answer to one of two is no answer: nothing of it runs.
    let half = tab.run(answering(&tab, &[(Status::Resolved, None)])).await.unwrap_err();
    assert_eq!((half.status, half.code.as_str()), (409, "INTERRUPT_UNCOVERED"));
    assert_eq!(server.booked().await.len(), 2);
    // A yes to the first and a no to the second.
    tab.run(answering(&tab, &[(Status::Resolved, None), (Status::Cancelled, None)])).await.unwrap();
    assert_eq!(server.booked().await, ["Room 2"]);
}

#[tokio::test]
async fn the_agent_calls_a_tool_of_the_page_and_the_next_request_brings_what_it_gave() {
    let server = Served::start(clerk());
    let entered = json!({ "day": "2027-02-03", "people": 5 });
    let says = |words: &'static str| {
        assert!(flat().contains(&format!("\"{words}\"")), "the guide says: {words}");
        words
    };
    for (gave, words) in [
        (Ok(json!({ "copied": true })), says("The invitation is on your clipboard.")),
        (Err("the person did not allow it".to_owned()), says("The invitation was not copied.")),
    ] {
        let mut tab = server.tab(true).await;
        tab.run(tab.raising("desk", "cancel", "action", "/bookings/0")).await.unwrap();
        tab.run(tab.answering(&Status::Resolved, None)).await.unwrap();
        tab.run(tab.pressing("desk", "book")).await.unwrap();
        let events = tab.run(tab.answering(&Status::Resolved, Some(&entered))).await.unwrap();
        // The run ends in order with the call open. The booking is kept, whatever becomes of the tool.
        assert_eq!(kinds(&events).last().map(String::as_str), Some("RUN_FINISHED"));
        let [call] = &tab.calls()[..] else { panic!("one call waits for the page") };
        assert_eq!(call.function.name, "copy_invitation");
        let arguments: Value = serde_json::from_str(&call.function.arguments).unwrap();
        assert!(arguments["text"].as_str().unwrap().ends_with("on 2027-02-03, for 5 people."), "{arguments}");
        assert_eq!(server.booked().await.len(), 2);
        let gave = gave.clone();
        tab.run(tab.returning(move |_| gave.clone())).await.unwrap();
        assert_eq!(tab.last_words(), words);
    }

    // A result that does not read as the server said it would refuses its request.
    let mut tab = server.tab(true).await;
    tab.run(tab.raising("desk", "cancel", "action", "/bookings/0")).await.unwrap();
    tab.run(tab.answering(&Status::Resolved, None)).await.unwrap();
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    tab.run(tab.answering(&Status::Resolved, Some(&entered))).await.unwrap();
    let wrong = tab.run(tab.returning(|_| Ok(json!({ "copied": true, "role": "admin" })))).await.unwrap_err();
    assert!((400..500).contains(&wrong.status), "{wrong:?}");
}

#[tokio::test]
async fn the_record_has_who_approved_what_before_the_work_begins_and_no_word_of_the_question() {
    let server = Served::start(clerk());
    let mut tab = server.tab(true).await;
    // A page that opens is a run too. The record of the guide begins after it.
    let opened = server.records().len();
    tab.run(tab.raising("desk", "cancel", "action", "/bookings/1")).await.unwrap();
    tab.run(tab.answering(&Status::Resolved, None)).await.unwrap();
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    let entered = json!({ "day": "2027-02-03", "people": 5 });
    tab.run(tab.answering(&Status::Resolved, Some(&entered))).await.unwrap();
    tab.run(tab.returning(|_| Ok(json!({ "copied": true })))).await.unwrap();

    let records = server.records().split_off(opened);
    // Of a question the record has the size, as the guide shows it for the first one.
    let asked = records.iter().find(|record| record["event"] == "approval.asked").expect("a question");
    assert_eq!(asked["message"], json!({ "bytes": 41 }));
    assert!(flat().contains(r#"`"message": {"bytes": 41}`"#));
    // One line for each thing: the event, and the one member of it that the guide shows beside it.
    let line = |record: &Value| {
        let event = record["event"].as_str().unwrap_or_default().to_owned();
        let shown = ["name", "outcome", "tool", "how"].iter().filter_map(|member| record[*member].as_str());
        let shown: Vec<&str> = shown.collect();
        format!("{event:<19}{}", shown.join(", ")).trim_end().to_owned()
    };
    let lines: Vec<String> = records.iter().map(line).collect();
    let picture = lines.join("\n");
    assert!(pictures().contains(&picture.as_str()), "the guide shows the record of this conversation:\n{picture}");
    // Every record says who, on which thread and in which run.
    for record in &records {
        assert_eq!(record["owner"], "you", "{record}");
        assert!(record["thread"].is_string() && record["run"].is_string() && record["time"].is_string(), "{record}");
    }
    // The approval is used before the tool is settled.
    let at = |event: &str| lines.iter().position(|line| line.starts_with(event)).expect(event);
    assert!(at("approval.asked") < at("approval.answered") && at("approval.answered") < at("approval.used"));
    assert!(at("approval.used") < at("tool.settled"));
    // No word of a question, of an answer or of the invitation is in it.
    let all = serde_json::to_string(&records).unwrap();
    for words in ["brought back", "Which day", "2027-02-03", "people.", "Room 2"] {
        assert!(!all.contains(words), "{words} is in the record: {all}");
    }

    // A person who says no to the tool, as the page says it beside the result.
    let mut tab = server.tab(true).await;
    tab.run(tab.raising("desk", "cancel", "action", "/bookings/0")).await.unwrap();
    tab.run(tab.answering(&Status::Resolved, None)).await.unwrap();
    tab.run(tab.pressing("desk", "book")).await.unwrap();
    tab.run(tab.answering(&Status::Resolved, Some(&entered))).await.unwrap();
    let mut no = tab.returning(|_| Err("the person did not allow it".to_owned()));
    let calls = json!({ tab.calls()[0].id.clone(): "refused" });
    no.forwarded_props.get_or_insert_with(|| json!({}))["forma"]["consent"] = json!({ "version": 1, "calls": calls });
    tab.run(no).await.unwrap();
    let records = server.records();
    let settled = records.iter().rfind(|record| record["event"] == "tool.settled").expect("the tool is settled");
    assert_eq!((&settled["place"], &settled["outcome"]), (&json!("page"), &json!("notRun")));
    assert!(flat().contains("and `notRun` when the person said no"));
}
