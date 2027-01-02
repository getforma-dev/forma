//! What is on record afterwards: who approved what, which tools ran, what a run cost.

mod support;

use std::collections::BTreeSet;
use std::io::{self, Write};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::response::Response;
use axum::routing::post;
use axum::Router;
use forma_ag_ui::types::{Interrupt, TokenUsage, Tool};
use forma_ag_ui::{
    recorded_id, rfc3339, Audit, AuditRecord, AuditSink, BoxFuture, DefaultTrustPolicy, JsonLines,
    Kept, MemoryThreadStore, PersonAction, Rejection, Run, RunEndpoint, RunRequest, RunStream,
    StoreError, Stored, Thread, ThreadSink, ThreadStore, TrustedInput,
};
use serde_json::{json, Map, Value};
use support::http::{ask, events, refused, replay, with, Server};
use tower::ServiceExt;

const WAIT: Duration = Duration::from_secs(20);

/// A file in memory, written by the default sink.
#[derive(Clone, Default)]
struct File(Arc<Mutex<Vec<u8>>>);

impl Write for File {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// The records of a log file. A log begins with an empty line.
fn read(text: &str) -> Vec<Value> {
    let lines = text.lines().filter(|line| !line.is_empty());
    lines
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

/// A log and what is in it.
struct Book {
    audit: Audit,
    file: File,
}

const NAMES: &[&str] = &["approval", "find_order", "approve_refund"];

impl Book {
    fn new() -> Self {
        let file = File::default();
        let audit = Audit::new(JsonLines::new(file.clone())).names(NAMES);
        Self { audit, file }
    }

    fn text(&self) -> String {
        assert!(self.audit.flush(WAIT), "the sink writes");
        String::from_utf8(self.file.0.lock().unwrap().clone()).unwrap()
    }

    fn records(&self) -> Vec<Value> {
        read(&self.text())
    }

    fn of(&self, event: &str) -> Vec<Value> {
        let mut records = self.records();
        records.retain(|record| record["event"] == event);
        records
    }

    /// The records once the run with this id has ended, also one that nobody reads.
    async fn after(&self, run: &str) -> Vec<Value> {
        let begun = Instant::now();
        loop {
            let records = self.records();
            let has_ended = |it: &Value| it["event"] == "run.ended" && it["run"] == run;
            if records.iter().any(has_ended) {
                return records;
            }
            assert!(begun.elapsed() < WAIT, "{run} does not end: {records:#?}");
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }
}

fn kinds(records: &[Value]) -> Vec<&str> {
    let kinds = records.iter().map(|it| it["event"].as_str().unwrap());
    kinds.collect()
}

fn usage(input: u64, output: u64) -> Vec<TokenUsage> {
    vec![TokenUsage {
        provider: Some("acme".into()),
        model: Some("large-1".into()),
        input_tokens: Some(input),
        output_tokens: Some(output),
        ..Default::default()
    }]
}

fn refund_question(id: String, call: &str, order: &str) -> Interrupt {
    Interrupt {
        id,
        reason: "approval".into(),
        message: Some(format!("Refund order {order}?")),
        tool_call_id: Some(call.to_owned()),
        expires_at: Some(rfc3339(
            std::time::SystemTime::now() + Duration::from_secs(600),
        )),
        metadata: Some([("order".to_owned(), json!(order))].into()),
        ..Default::default()
    }
}

/// An agent of a shop. It looks an order up, asks, and refunds what was approved. On a thread
/// called `late` the time of a question is over at once, and on one called `hang` the run stays
/// open after the refund. On one called `schema` the question asks for more than a yes.
async fn shop(input: TrustedInput, mut run: Run<ThreadSink>, refunds: Arc<AtomicUsize>) {
    let id = |what: &str| format!("{}/{what}", input.run_id());
    run.set_usage(usage(100, 20)).unwrap();
    for answer in input.answers().iter().chain(input.repeated_answers()) {
        let call = answer.interrupt.tool_call_id.clone().unwrap();
        let mut said = "The person did not approve it.";
        if answer.is_yes() {
            let refund = async {
                refunds.fetch_add(1, Ordering::SeqCst);
                Ok::<_, io::Error>(())
            };
            let refunded = input.tool("issue_refund").under(answer).run(refund).await;
            refunded.unwrap();
            said = "It is refunded.";
        }
        if input.thread_id().starts_with("hang") {
            std::future::pending::<()>().await;
        }
        if run
            .tool_call_result(id("result"), call, said)
            .await
            .is_err()
        {
            return;
        }
    }
    if input.question().is_none() || !input.answers().is_empty() {
        let _ = run.complete().await;
        return;
    }
    let (look, refund) = (id("find"), id("refund"));
    run.tool_call_start(&look, "find_order").await.unwrap();
    run.tool_call_args(&look, "{\"order\":\"A-1\"}")
        .await
        .unwrap();
    run.tool_call_end(&look).await.unwrap();
    let found = run.tool_call_result(id("found"), &look, "one order").await;
    found.unwrap();
    run.tool_call_start(&refund, "issue_refund").await.unwrap();
    run.tool_call_args(&refund, "{\"order\":\"A-1\"}")
        .await
        .unwrap();
    let mut question = refund_question(id("q"), &refund, "A-1");
    if input.thread_id().starts_with("late") {
        question.expires_at = Some(rfc3339(std::time::SystemTime::now()));
    }
    if input.thread_id().starts_with("schema") {
        question.response_schema = Some([("type".to_owned(), json!("object"))].into());
    }
    let _ = run.interrupt(vec![question]).await;
}

struct Shop {
    server: Server,
    book: Book,
    refunds: Arc<AtomicUsize>,
}

fn shop_over(store: impl ThreadStore + 'static) -> Shop {
    let (book, refunds) = (Book::new(), Arc::new(AtomicUsize::new(0)));
    let endpoint = RunEndpoint::new(store).audit(book.audit.clone());
    let done = Arc::clone(&refunds);
    let server = Server::new(endpoint, move |input, run| {
        shop(input, run, Arc::clone(&done))
    });
    Shop {
        server,
        book,
        refunds,
    }
}

impl Shop {
    fn new() -> Self {
        shop_over(MemoryThreadStore::new())
    }

    /// Asks for a refund, and gives the id of the question.
    async fn asks(&self, user: &str, thread: &str) -> String {
        let events = self.server.run(user, &ask(thread, "Refund A-1")).await;
        let id = &events.last().unwrap()["outcome"]["interrupts"][0]["id"];
        id.as_str().unwrap().to_owned()
    }
}

fn answer(thread: &str, question: &str, payload: Value) -> Value {
    let entry = json!({"interruptId": question, "status": "resolved", "payload": payload});
    with(ask(thread, ""), json!({"messages": [], "resume": [entry]}))
}

fn yes(thread: &str, question: &str) -> Value {
    answer(thread, question, json!({"approved": true}))
}

fn no(thread: &str, question: &str) -> Value {
    let entry = json!({"interruptId": question, "status": "cancelled"});
    with(ask(thread, ""), json!({"messages": [], "resume": [entry]}))
}

/// What the log says of a refund, to somebody who has nothing else.
#[derive(Debug, PartialEq)]
struct Case {
    asked: bool,
    approved_by: Option<String>,
    tools: Vec<(String, String)>,
    tokens: Option<u64>,
}

fn case(records: &[Value], owner: &str, thread: &str) -> Case {
    let mine = records
        .iter()
        .filter(|it| it["owner"] == owner && it["thread"] == thread);
    let mine: Vec<&Value> = mine.collect();
    let find = |event: &str| mine.iter().find(|it| it["event"] == event).copied();
    let asked = find("approval.asked").expect("a question");
    let said = find("approval.answered");
    let run = said.map_or(&asked["run"], |said| &said["run"]);
    if let Some(said) = said {
        assert_eq!(said["question"], asked["question"]);
        assert!(said["time"].as_str() >= asked["time"].as_str());
    }
    let of_run = |event: &'static str| {
        let mine = mine.iter().copied();
        mine.filter(move |it| it["event"] == event && it["run"] == *run)
    };
    let text = |value: &Value| value.as_str().unwrap_or("-").to_owned();
    let approved = said.filter(|it| it["outcome"] == "approved");
    Case {
        // What they were shown is there, by its size.
        asked: asked["message"]["bytes"].as_u64() > Some(0),
        approved_by: approved.map(|it| text(&it["owner"])),
        tools: of_run("tool.settled")
            .map(|it| (text(&it["name"]), text(&it["outcome"])))
            .collect(),
        tokens: of_run("run.ended").next().and_then(|it| {
            let usage = &it["usage"][0];
            Some(usage["inputTokens"].as_u64()? + usage["outputTokens"].as_u64()?)
        }),
    }
}

#[tokio::test]
async fn next_month_somebody_asks_who_approved_this_refund() {
    let shop = Shop::new();
    let q = shop.asks("ada", "approved").await;
    shop.server.run("ada", &yes("approved", &q)).await;
    let q = shop.asks("ben", "declined").await;
    shop.server.run("ben", &no("declined", &q)).await;
    shop.asks("cy", "open").await;

    let records = shop.book.records();
    let pair = |name: &str, outcome: &str| (name.to_owned(), outcome.to_owned());
    let expected = Case {
        asked: true,
        approved_by: Some("ada".into()),
        tools: vec![pair("issue_refund", "ran")],
        tokens: Some(120),
    };
    assert_eq!(case(&records, "ada", "approved"), expected);
    // The agent wrote a result for the call, so that its model hears of the no. It says of no
    // tool that it ran.
    let expected = Case {
        asked: true,
        approved_by: None,
        tools: vec![pair("-", "answered")],
        tokens: Some(120),
    };
    assert_eq!(case(&records, "ben", "declined"), expected);
    let settled = shop.book.of("tool.settled");
    let bens = settled.iter().rev().find(|it| it["owner"] == "ben");
    assert_eq!(bens.unwrap()["consent"]["answer"], "declined");
    let expected = Case {
        asked: true,
        approved_by: None,
        // Of the run that asked.
        tools: vec![pair("find_order", "answered")],
        tokens: Some(120),
    };
    assert_eq!(case(&records, "cy", "open"), expected);
    assert_eq!(shop.refunds.load(Ordering::SeqCst), 1);

    // The order of things, and a number for each.
    let ada: Vec<Value> = records
        .iter()
        .filter(|it| it["owner"] == "ada")
        .cloned()
        .collect();
    assert_eq!(
        kinds(&ada),
        [
            "run.began",
            "tool.settled",
            "approval.asked",
            "run.ended",
            "run.began",
            "approval.answered",
            "approval.used",
            "tool.settled",
            "run.ended",
        ]
    );
    let numbers: Vec<_> = records.iter().map(|it| it["n"].as_u64().unwrap()).collect();
    assert_eq!(numbers, (1..=records.len() as u64).collect::<Vec<_>>());
    let logs: BTreeSet<_> = records.iter().map(|it| it["log"].to_string()).collect();
    assert_eq!(logs.len(), 1);
}

#[tokio::test]
async fn an_approval_and_a_tool_call_each_leave_one_record_with_owner_time_and_name() {
    let shop = Shop::new();
    let q = shop.asks("ada", "t").await;
    // A page that is loaded again, and a second tab that asks something: the question is shown
    // again, and nobody asked anew.
    shop.server.run("ada", &replay("t")).await;
    shop.server.run("ada", &ask("t", "And?")).await;
    let before = shop.book.records();
    assert_eq!(
        kinds(&before),
        ["run.began", "tool.settled", "approval.asked", "run.ended"]
    );

    let first = yes("t", &q);
    shop.server.run("ada", &first).await;
    // The browser sends it a second time by itself.
    refused(shop.server.post("ada", &first).await, 409, "RUN_ID_USED").await;
    // The other tab says the same, or the page did not hear of the first run.
    shop.server.run("ada", &yes("t", &q)).await;
    shop.server.run("ada", &replay("t")).await;

    let records = shop.book.records();
    let one = |event: &str| {
        let mut found = records.iter().filter(|it| it["event"] == event);
        let first = found.next().unwrap();
        assert!(found.next().is_none(), "{event} once: {records:#?}");
        first
    };
    let (asked, said) = (one("approval.asked"), one("approval.answered"));
    for record in [asked, said] {
        assert_eq!(
            (
                &record["owner"],
                &record["thread"],
                &record["question"],
                &record["name"]
            ),
            (&json!("ada"), &json!("t"), &json!(q), &json!("approval"))
        );
        let time = record["time"].as_str().unwrap();
        assert!(time.len() == 24 && time.starts_with("20"), "{time}");
    }
    assert_eq!(said["outcome"], "approved");
    assert_eq!(said["run"], first["runId"]);

    // The work of the agent, each time it did it: the second time it was given the same answer.
    let used = shop.book.of("approval.used");
    let again: Vec<_> = used.iter().map(|it| it["again"] == true).collect();
    assert_eq!(again, [false, true]);
    let ran = shop.book.of("tool.settled");
    let ran: Vec<_> = ran.iter().filter(|it| it["outcome"] == "ran").collect();
    assert_eq!(ran.len(), shop.refunds.load(Ordering::SeqCst));
    assert_eq!(
        (&ran[0]["name"], &ran[0]["place"], &ran[0]["owner"]),
        (&json!("issue_refund"), &json!("server"), &json!("ada"))
    );
    assert_eq!(
        ran[0]["consent"],
        json!({"by": "question", "question": q, "answer": "approved"})
    );
    // The run that asked says that the call of the refund was open.
    let ended = shop.book.of("run.ended");
    let open = ended[0]["open"].as_array().unwrap();
    assert_eq!((open.len(), &open[0]["call"]), (1, &ran[0]["call"]));
}

#[tokio::test]
async fn an_answer_says_what_the_server_took_it_for() {
    let shop = Shop::new();
    let mut outcomes = Vec::new();
    for (n, payload) in [
        json!({"approved": true}),
        json!({"approved": true, "amount": 10}),
        json!({"approved": false}),
        json!({"amount": 10}),
    ]
    .into_iter()
    .enumerate()
    {
        let thread = format!("t{n}");
        let q = shop.asks("ada", &thread).await;
        shop.server.run("ada", &answer(&thread, &q, payload)).await;
        let said = shop.book.of("approval.answered").pop().unwrap();
        assert!(
            said["payload"]["bytes"].as_u64() > Some(10) && said["payload"].get("value").is_none()
        );
        outcomes.push(said["outcome"].clone());
    }
    assert_eq!(outcomes, ["approved", "changed", "declined", "unjudged"]);
}

/// The record and `Answer::is_yes`, by which the agent of this shop refunds, are one rule.
#[tokio::test]
async fn the_record_calls_an_answer_a_yes_exactly_where_the_agent_acts_on_it() {
    let shop = Shop::new();
    for (thread, payload, outcome) in [
        ("none", None, "approved"),
        ("yes", Some(json!({"approved": true})), "approved"),
        ("more", Some(json!({"approved": true, "a": 1})), "changed"),
        ("no", Some(json!({"approved": false})), "declined"),
        ("text", Some(json!({"approved": "true"})), "unjudged"),
        ("other", Some(json!({})), "unjudged"),
        // The page could not show what was asked for beside the yes.
        ("schema", None, "unjudged"),
        ("schema-yes", Some(json!({"approved": true})), "approved"),
    ] {
        let q = shop.asks("ada", thread).await;
        let mut input = no(thread, &q);
        input["resume"][0]["status"] = json!("resolved");
        if let Some(payload) = payload {
            input["resume"][0]["payload"] = payload;
        }
        let before = shop.refunds.load(Ordering::SeqCst);
        shop.server.run("ada", &input).await;
        let said = shop.book.of("approval.answered").pop().unwrap();
        assert_eq!(said["outcome"], outcome, "{thread}");
        let is_done = shop.refunds.load(Ordering::SeqCst) > before;
        let is_yes = ["approved", "changed"].contains(&outcome);
        assert_eq!(is_done, is_yes, "{thread}");
    }
}

#[tokio::test]
async fn a_question_whose_time_ran_out_is_not_on_record_as_a_no() {
    let shop = Shop::new();
    for (thread, outcome) in [("late", "expired"), ("in-time", "declined")] {
        let q = shop.asks("ada", thread).await;
        // The page can send nothing else once the time is over, and sends it twice when it
        // did not hear of the first run.
        shop.server.run("ada", &no(thread, &q)).await;
        shop.server.run("ada", &no(thread, &q)).await;
        let of_thread = |event: &str| {
            let mut records = shop.book.of(event);
            records.retain(|it| it["thread"] == thread);
            records
        };
        let said = of_thread("approval.answered");
        assert_eq!((said.len(), &said[0]["outcome"]), (1, &json!(outcome)));
        // What the agent wrote for the call says the same, each time.
        let consents: Vec<_> = of_thread("tool.settled")
            .iter()
            .filter(|it| it["consent"].is_object())
            .map(|it| it["consent"]["answer"].clone())
            .collect();
        assert_eq!(consents, [outcome, outcome]);
    }
    assert_eq!(shop.refunds.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn an_answer_that_does_not_count_is_on_record_as_one() {
    let shop = Shop::new();
    let last = || shop.book.of("approval.answered").pop().unwrap();

    let q = shop.asks("ada", "late").await;
    let response = shop.server.post("ada", &yes("late", &q)).await;
    refused(response, 409, "INTERRUPT_EXPIRED").await;
    let said = last();
    assert_eq!(
        (
            &said["outcome"],
            &said["code"],
            &said["name"],
            &said["question"]
        ),
        (
            &json!("tooLate"),
            &json!("INTERRUPT_EXPIRED"),
            &json!("approval"),
            &json!(q)
        )
    );

    // Another tab was faster, and said no.
    let q = shop.asks("ada", "t").await;
    shop.server.run("ada", &no("t", &q)).await;
    let response = shop.server.post("ada", &yes("t", &q)).await;
    refused(response, 409, "INTERRUPT_ANSWERED").await;
    assert_eq!(last()["outcome"], "answeredBefore");

    // An older one, beside the question that is open. This thread did ask it.
    let next = shop.asks("ada", "t").await;
    shop.server.run("ada", &no("t", &next)).await;
    let open = shop.asks("ada", "t").await;
    let entry = |id: &str| json!({"interruptId": id, "status": "cancelled"});
    let both = json!({"messages": [], "resume": [entry(&q), entry(&open)]});
    let response = shop.server.post("ada", &with(ask("t", ""), both)).await;
    refused(response, 409, "INTERRUPT_NOT_PENDING").await;
    let said = last();
    assert_eq!(
        (&said["outcome"], &said["question"], &said["entries"]),
        (&json!("answeredBefore"), &json!(q), &json!(2))
    );
    // And one that nobody asked, in the same place.
    let both = json!({"messages": [], "resume": [entry("made-up"), entry(&open)]});
    let response = shop.server.post("ada", &with(ask("t", ""), both)).await;
    refused(response, 409, "INTERRUPT_NOT_PENDING").await;
    assert_eq!(last()["outcome"], "notAsked");

    // Somebody else says yes to a question of Ada's.
    let q = shop.asks("ada", "t2").await;
    shop.server.run("ben", &yes("t2", &q)).await;
    let said = last();
    assert_eq!(
        (&said["outcome"], &said["owner"], &said["question"]),
        (&json!("notAsked"), &json!("ben"), &json!(q))
    );
    // And one who answers a thousand questions that nobody asked leaves one record.
    let entry = |n| json!({"interruptId": format!("made-up-{n}"), "status": "resolved"});
    let flood: Vec<_> = (0..1_000).map(entry).collect();
    let before = shop.book.records().len();
    let request = with(ask("t2", ""), json!({"messages": [], "resume": flood}));
    shop.server.post("ada", &request).await;
    assert_eq!(shop.book.records().len(), before + 1);
    assert_eq!(last()["entries"], 1_000);
    assert_eq!(shop.refunds.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn an_old_question_answered_while_another_is_open_is_on_record() {
    let shop = Shop::new();
    // The thread remembers what the last answer was, and of the one before that there was one.
    let other = shop.asks("ada", "t3").await;
    shop.server.run("ada", &no("t3", &other)).await;
    let next = shop.asks("ada", "t3").await;
    shop.server.run("ada", &no("t3", &next)).await;
    shop.asks("ada", "t3").await;
    let runs = shop.book.of("run.began").len();
    shop.server.run("ada", &yes("t3", &other)).await;
    let said = shop.book.of("approval.answered").pop().unwrap();
    assert_eq!(
        (&said["outcome"], &said["question"]),
        (&json!("answeredBefore"), &json!(other))
    );
    // The page was asked again, which is no run of the agent's.
    assert_eq!(shop.book.of("run.began").len(), runs);
}

#[tokio::test]
async fn what_was_approved_is_on_record_before_the_work_begins() {
    let book = Book::new();
    let (audit, file) = (book.audit.clone(), book.file.clone());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sees = Arc::clone(&seen);
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(book.audit.clone());
    let server = Server::new(endpoint, move |input, run| {
        let (audit, file, sees) = (audit.clone(), file.clone(), Arc::clone(&sees));
        async move {
            let Some(answer) = input.answers().first() else {
                let question = refund_question("q".into(), "c", "A-1");
                let _ = run.interrupt(vec![question]).await;
                return;
            };
            let look = async {
                assert!(audit.flush(WAIT));
                let text = String::from_utf8(file.0.lock().unwrap().clone()).unwrap();
                *sees.lock().unwrap() = read(&text);
                Err::<(), _>("the bank said no")
            };
            let refund = input.tool("issue_refund").under(answer).run(look).await;
            assert_eq!(refund, Err("the bank said no"));
            let _ = run.complete().await;
        }
    });
    server.run("ada", &ask("t", "Refund")).await;
    server.run("ada", &yes("t", "q")).await;
    let seen = seen.lock().unwrap().clone();
    assert_eq!(
        kinds(&seen)[3..],
        ["run.began", "approval.answered", "approval.used"]
    );
    assert_eq!(seen[5]["tool"], "issue_refund");
    // What failed is not on record as done.
    let settled = book.of("tool.settled");
    assert_eq!(
        (settled.len(), &settled[0]["outcome"]),
        (1, &json!("failed"))
    );
    assert_eq!(settled[0]["call"], "c");
}

#[tokio::test]
async fn work_before_the_run_is_on_record_also_when_the_run_never_begins() {
    async fn agent(
        State(_): State<RunEndpoint>,
        request: RunRequest<support::http::User>,
    ) -> Result<RunStream, Rejection> {
        let context = Map::new();
        request.input().record_action(PersonAction::Taken {
            name: "approve_refund",
            surface_id: "s",
            component_id: "c",
            timestamp: "2026-12-25T10:00:00Z",
            context: &context,
        });
        let work = async { Ok::<_, io::Error>(()) };
        let done = request.input().tool("warm_up").run(work).await;
        done.unwrap();
        Err(Rejection::ByApplication {
            status: 403,
            code: "NOT_YOURS",
            message: "This is not yours.",
        })
    }
    let book = Book::new();
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(book.audit.clone());
    let app = Router::new()
        .route("/agent", post(agent))
        .with_state(endpoint);
    let request = support::http::request("ada", ask("t", "Go").to_string());
    refused(app.oneshot(request).await.unwrap(), 403, "NOT_YOURS").await;
    // The tool did run. The press did not count.
    let records = book.records();
    assert_eq!(kinds(&records), ["tool.settled"]);
    assert_eq!(records[0]["name"], "warm_up");
}

/// Opens a run and lets go of its response once `is_there` says so.
async fn cut(response: Response, is_there: impl Fn() -> bool) {
    let begun = Instant::now();
    while !is_there() {
        assert!(begun.elapsed() < WAIT);
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    drop(response);
}

#[tokio::test]
async fn a_run_that_was_cut_after_the_tool_ran_says_both() {
    let shop = Shop::new();
    let q = shop.asks("ada", "hang").await;
    let request = yes("hang", &q);
    let run = request["runId"].as_str().unwrap().to_owned();
    let response = shop.server.post("ada", &request).await;
    cut(response, || shop.refunds.load(Ordering::SeqCst) == 1).await;
    let records = shop.book.after(&run).await;
    let of_run: Vec<Value> = records.into_iter().filter(|it| it["run"] == run).collect();
    assert_eq!(
        kinds(&of_run),
        [
            "run.began",
            "approval.answered",
            "approval.used",
            "tool.settled",
            "run.ended"
        ]
    );
    assert_eq!(of_run[3]["outcome"], "ran");
    let end = &of_run[4];
    assert_eq!(
        (
            &end["outcome"],
            &end["stoppedBy"],
            &end["usage"][0]["inputTokens"]
        ),
        (&json!("cancelled"), &json!("page"), &json!(100))
    );
}

#[tokio::test]
async fn a_tool_that_was_dropped_halfway_is_not_known_to_have_run() {
    let book = Book::new();
    let has_started = Arc::new(AtomicBool::new(false));
    let starts = Arc::clone(&has_started);
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(book.audit.clone());
    let server = Server::new(endpoint, move |input, mut run| {
        let starts = Arc::clone(&starts);
        async move {
            // The agent also calls one without saying more.
            run.tool_call_start("silent", "find_order").await.unwrap();
            run.tool_call_args("silent", "{}").await.unwrap();
            let work = async {
                starts.store(true, Ordering::SeqCst);
                std::future::pending::<Result<(), ()>>().await
            };
            let _ = input.tool("export").call("c").run(work).await;
        }
    });
    let request = ask("t", "Export it");
    let response = server.post("ada", &request).await;
    cut(response, || has_started.load(Ordering::SeqCst)).await;
    let records = book.after(request["runId"].as_str().unwrap()).await;
    assert_eq!(kinds(&records), ["run.began", "tool.settled", "run.ended"]);
    assert_eq!(
        (
            &records[1]["name"],
            &records[1]["outcome"],
            &records[1]["consent"]
        ),
        (&json!("export"), &json!("unknown"), &Value::Null)
    );
    assert_eq!(
        records[2]["open"],
        json!([{"call": "silent", "name": "find_order", "place": "server"}])
    );
}

#[test]
fn a_server_that_died_leaves_a_run_without_an_end_and_the_next_one_another_log() {
    let store = Arc::new(MemoryThreadStore::new());
    let runtime = || tokio::runtime::Runtime::new().unwrap();
    let first = shop_over(Arc::clone(&store));
    let dies = runtime();
    let request = dies.block_on(async {
        let q = first.asks("ada", "hang").await;
        let request = yes("hang", &q);
        let response = first.server.post("ada", &request).await;
        while first.refunds.load(Ordering::SeqCst) == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        std::mem::forget(response); // nobody closes it: the process is gone
        request
    });
    dies.shutdown_background();

    let second = shop_over(store);
    runtime().block_on(async {
        // The page never heard of its run, and sends the answer again.
        let again = with(
            request.clone(),
            json!({"runId": "again", "threadId": "hang"}),
        );
        let response = second.server.post("ada", &again).await;
        cut(response, || second.refunds.load(Ordering::SeqCst) == 1).await;
        second.book.after("again").await;
    });
    let (before, after) = (first.book.records(), second.book.records());
    let of_run: Vec<Value> = before
        .iter()
        .filter(|it| it["run"] == request["runId"])
        .cloned()
        .collect();
    assert_eq!(
        kinds(&of_run),
        [
            "run.began",
            "approval.answered",
            "approval.used",
            "tool.settled"
        ]
    );
    assert_ne!(before[0]["log"], after[0]["log"]);
    // It says that an earlier run had this answer, and no second person approved anything.
    assert_eq!(
        kinds(&after),
        ["run.began", "approval.used", "tool.settled", "run.ended"]
    );
    assert_eq!(after[1]["again"], true);
}

#[tokio::test]
async fn who_stopped_a_run_is_on_record() {
    let book = Book::new();
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(book.audit.clone());
    let server = Server::new(endpoint, |input, mut run| async move {
        match input.thread_id() {
            "cancel" => drop(run.cancel().await),
            "fail" => drop(run.fail("The report failed.", "REPORT_FAILED").await),
            // A `?` in the middle.
            "drop" => {
                run.set_usage(usage(7, 1)).unwrap();
                run.text_start("m").await.unwrap();
            }
            _ => std::panic::resume_unwind(Box::new("no output")),
        }
    });
    let mut ends = Vec::new();
    for thread in ["cancel", "fail", "drop", "panic"] {
        let request = ask(thread, "Go");
        server.run("ada", &request).await;
        let end = book
            .after(request["runId"].as_str().unwrap())
            .await
            .pop()
            .unwrap();
        ends.push([
            end["outcome"].clone(),
            end["stoppedBy"].clone(),
            end["code"].clone(),
        ]);
        if thread == "drop" {
            assert_eq!(end["usage"][0]["inputTokens"], 7);
        }
    }
    let null = Value::Null;
    assert_eq!(
        ends,
        [
            [json!("cancelled"), json!("application"), null.clone()],
            [json!("error"), null.clone(), json!("REPORT_FAILED")],
            [json!("error"), null.clone(), json!("RUN_ABANDONED")],
            [json!("error"), null, json!("RUN_ABANDONED")],
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_page_that_stops_reading_and_a_stop_of_the_application_are_told_apart() {
    async fn agent(
        State(_): State<RunEndpoint>,
        request: RunRequest<support::http::User>,
    ) -> Result<RunStream, Rejection> {
        let is_stopped = request.input().thread_id() == "stopped";
        let write = move |input: TrustedInput, mut run: Run<ThreadSink>| async move {
            if is_stopped {
                std::future::pending::<()>().await;
            }
            let id = format!("{}/m", input.run_id());
            while run.text(id.clone(), "more").await.is_ok() {}
        };
        let stream = request.respond(write).await?;
        if is_stopped {
            // As the route of a stop button does, once the run is on its way.
            let canceller = stream.canceller();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                canceller.cancel();
            });
        }
        Ok(stream)
    }
    let book = Book::new();
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(book.audit.clone());
    let app = Router::new()
        .route("/agent", post(agent))
        .with_state(endpoint);
    for (thread, by) in [("stalled", "stall"), ("stopped", "application")] {
        let request = ask(thread, "Go");
        let request = support::http::request("ada", request.to_string());
        let response = app.clone().oneshot(request).await.unwrap();
        // The response is held, and nobody reads it.
        tokio::time::sleep(Duration::from_secs(60)).await;
        let end = book.of("run.ended").pop().unwrap();
        assert_eq!(
            (&end["thread"], &end["outcome"], &end["stoppedBy"]),
            (&json!(thread), &json!("cancelled"), &json!(by))
        );
        drop(response);
    }
}

/// An agent that calls a tool of the page's once, and is done when it has the result.
fn payment_over(store: impl ThreadStore + 'static) -> (Server, Book) {
    let book = Book::new();
    let pay = Tool {
        name: "pay".into(),
        ..Default::default()
    };
    let policy = DefaultTrustPolicy::new().allow_page_tool(pay, |_| true);
    let endpoint = RunEndpoint::new(store)
        .policy(policy)
        .audit(book.audit.clone());
    let server = Server::new(endpoint, |input, mut run| async move {
        if input.question().is_some() {
            run.tool_call_start("c", "pay").await.unwrap();
            run.tool_call_args("c", "{\"amount\":2}").await.unwrap();
        }
        let _ = run.complete().await;
    });
    (server, book)
}

fn pay() -> Value {
    let offers = json!({"tools": [{"name": "pay", "description": ""}]});
    with(ask("t", "Pay"), offers)
}

/// The page brings the result of the tool, with what it says of the consent.
fn paid(consent: &Value, error: Option<&str>) -> Value {
    let mut result =
        json!({"id": "c-result", "role": "tool", "toolCallId": "c", "content": "paid"});
    if let Some(error) = error {
        result["error"] = json!(error);
    }
    let back = json!({"messages": [result], "forwardedProps": {"forma": {"consent": consent}}});
    with(ask("t", ""), back)
}

/// A tool of the page's, and what the page says of the consent to it.
async fn page_tool(consent: Value, error: Option<&str>) -> (Value, Vec<Value>) {
    let (server, book) = payment_over(MemoryThreadStore::new());
    server.run("ada", &pay()).await;
    let ended = book.of("run.ended").pop().unwrap();
    assert_eq!(
        ended["open"],
        json!([{"call": "c", "name": "pay", "place": "page"}])
    );

    let events = server.run("ada", &paid(&consent, error)).await;
    // The page's answer again, after a lost response.
    server.run("ada", &paid(&consent, error)).await;
    let mut settled = book.of("tool.settled");
    assert_eq!(settled.len(), 1);
    (settled.remove(0), events)
}

#[tokio::test]
async fn a_tool_of_the_page_is_on_record_with_the_consent_the_page_says_it_had() {
    let said = |word: &str| json!({"version": 1, "calls": {"c": word}});
    let (record, events) = page_tool(said("allowed"), None).await;
    assert_eq!(
        [
            &record["name"],
            &record["call"],
            &record["place"],
            &record["outcome"]
        ],
        [&json!("pay"), &json!("c"), &json!("page"), &json!("ran")]
    );
    assert_eq!(record["consent"], json!({"by": "page", "said": "allowed"}));
    assert_eq!(record["arguments"], json!({"bytes": 12}));
    // It is for the record alone, so nothing says that it was dropped.
    assert!(support::http::dropped(&events).is_empty());

    for (word, error, outcome) in [
        ("scope", None, "ran"),
        ("readOnly", None, "ran"),
        ("allowed", Some("the tool failed"), "failed"),
        ("refused", Some("the person did not allow it"), "notRun"),
        ("unanswered", Some("the person did not allow it"), "notRun"),
        ("failed", Some("the person did not allow it"), "notRun"),
        ("notRun", Some("no such tool"), "notRun"),
    ] {
        let (record, _) = page_tool(said(word), error).await;
        assert_eq!(
            (&record["consent"]["said"], &record["outcome"]),
            (&json!(word), &json!(outcome))
        );
    }
    // Another page says nothing, or something that is no word of ours.
    for consent in [
        json!({"version": 2, "calls": {"c": "allowed"}}),
        json!("allowed"),
        json!({"version": 1, "calls": ["c"]}),
        said("the person said: by all means"),
    ] {
        let (record, _) = page_tool(consent, None).await;
        assert_eq!(
            (&record["consent"], &record["outcome"]),
            (&Value::Null, &json!("ran"))
        );
    }
}

/// A word that is in every place where somebody can write.
const MARK: &str = "Ada Lovelace, 12 Main Street";

fn marked() -> Map<String, Value> {
    Map::from_iter([(MARK.to_owned(), json!(MARK))])
}

/// An agent and a person who write the mark wherever they can. `audit` is the log.
async fn marked_conversation(audit: Audit) {
    let form = Tool {
        name: "form".into(),
        ..Default::default()
    };
    let policy = DefaultTrustPolicy::new()
        .allow_state(|_| true)
        .allow_context(MARK)
        .allow_forwarded_prop(MARK)
        .allow_page_tool(form, |_| true);
    let endpoint = RunEndpoint::new(MemoryThreadStore::new())
        .policy(policy)
        .audit(audit);
    let server = Server::new(endpoint, |input, mut run| async move {
        let id = |what: &str| format!("{MARK} {} {what}", input.run_id());
        input.record_action(PersonAction::Taken {
            name: MARK,
            surface_id: MARK,
            component_id: MARK,
            timestamp: MARK,
            context: &marked(),
        });
        let mut used = usage(1, 1);
        (used[0].provider, used[0].model) = (Some(MARK.into()), Some(MARK.into()));
        run.set_usage(used).unwrap();
        run.set_result(json!(MARK));
        run.keep(MARK, json!(MARK));
        run.step_start(MARK).await.unwrap();
        run.step_finish(MARK).await.unwrap();
        run.custom(MARK, json!(MARK)).await.unwrap();
        run.state_snapshot(json!(marked())).await.unwrap();
        run.text(id("text"), MARK).await.unwrap();
        for answer in input.answers() {
            let work = async { Err::<(), _>(MARK) };
            let _ = input.tool("carry_out").under(answer).run(work).await;
        }
        let (call, form) = (id("call"), id("form"));
        run.tool_call_start(&call, MARK).await.unwrap();
        run.tool_call_args(&call, json!(marked()).to_string())
            .await
            .unwrap();
        run.tool_call_end(&call).await.unwrap();
        run.tool_call_result(id("result"), &call, MARK)
            .await
            .unwrap();
        run.tool_call_start(id("open"), MARK).await.unwrap();
        run.tool_call_args(id("open"), json!(marked()).to_string())
            .await
            .unwrap();
        run.tool_call_end(id("open")).await.unwrap();
        if input.answers().is_empty() && input.results().is_empty() {
            let mut question = refund_question(id("q"), &call, MARK);
            question.reason = MARK.into();
            question.response_schema = Some(marked().into_iter().collect());
            let _ = run.interrupt(vec![question]).await;
        } else if input.results().is_empty() {
            run.tool_call_start(&form, "form").await.unwrap();
            run.tool_call_args(&form, json!(marked()).to_string())
                .await
                .unwrap();
            let _ = run.complete().await;
        } else {
            let _ = run.cancel().await;
        }
    });
    let said = |n: usize, messages: Value| {
        json!({
            "threadId": MARK,
            "runId": format!("{MARK} {n}"),
            "parentRunId": MARK,
            "messages": messages,
            "state": marked(),
            "tools": [{"name": "form", "description": MARK}, {"name": MARK, "description": MARK}],
            "context": [{"description": MARK, "value": MARK}],
            "forwardedProps": {MARK: MARK},
        })
    };
    let words = |id: &str| json!([{"id": format!("{MARK} {id}"), "role": "user", "content": MARK, "name": MARK}]);
    let asked = server.run("u-1", &said(1, words("a"))).await;
    let question = asked.last().unwrap()["outcome"]["interrupts"][0]["id"].clone();
    // One that nobody asked, one that counts, and one that was answered before.
    let entry =
        |id: &Value| json!([{"interruptId": id, "status": "resolved", "payload": marked()}]);
    let made_up = with(said(2, words("b")), json!({"resume": entry(&json!(MARK))}));
    refused(
        server.post("u-1", &made_up).await,
        409,
        "INTERRUPT_NOT_PENDING",
    )
    .await;
    let events = server
        .run(
            "u-1",
            &with(said(3, json!([])), json!({"resume": entry(&question)})),
        )
        .await;
    let mut calls = events.iter().rev();
    let call = calls.find(|it| it["toolCallName"] == "form").unwrap()["toolCallId"]
        .as_str()
        .unwrap();
    let consent = json!({"version": 1, "calls": {call: MARK}});
    let result = json!([{"id": format!("{MARK} r"), "role": "tool", "toolCallId": call, "content": MARK, "error": MARK}]);
    let request = said(4, result);
    let request = with(
        request,
        json!({"forwardedProps": {"forma": {"consent": consent, MARK: MARK}}}),
    );
    server.run("u-1", &request).await;
}

#[tokio::test]
async fn the_default_record_holds_no_message_text() {
    let book = Book::new();
    marked_conversation(book.audit.clone()).await;
    let text = book.text();
    // Every part of the mark, however it is written.
    for part in ["Ada", "Lovelace", "Main", "Street"] {
        assert!(!text.contains(part), "{part} is in\n{text}");
    }
    // And there is something in which it could have been: each kind of record, with its sizes.
    let records = book.records();
    let seen: BTreeSet<_> = kinds(&records).into_iter().collect();
    let all = [
        "action.taken",
        "approval.answered",
        "approval.asked",
        "approval.used",
        "run.began",
        "run.ended",
        "tool.settled",
    ];
    assert_eq!(seen.into_iter().collect::<Vec<_>>(), all);
    let asked = book.of("approval.asked").remove(0);
    let message = format!("Refund order {MARK}?");
    assert_eq!(asked["message"], json!({"bytes": message.len()}));
    assert_eq!(asked["unnamed"], MARK.len());
    // A mark in place of an id still joins them, and is what `recorded_id` says.
    assert!(records.iter().all(|it| it["thread"] == *recorded_id(MARK)));
    let said = book.of("approval.answered");
    assert_eq!(said.last().unwrap()["question"], asked["question"]);
    assert_ne!(said[0]["question"], asked["question"]);
}

#[tokio::test]
async fn what_an_application_keeps_is_kept_and_nothing_else() {
    let members = [
        (Kept::Message, "approval.asked", "message"),
        (Kept::ResponseSchema, "approval.asked", "responseSchema"),
        (Kept::Metadata, "approval.asked", "metadata"),
        (Kept::Payload, "approval.answered", "payload"),
        (Kept::Arguments, "tool.settled", "arguments"),
        (Kept::Result, "tool.settled", "result"),
        (Kept::Context, "action.taken", "context"),
    ];
    for (kept, event, member) in members {
        let book = Book::new();
        marked_conversation(book.audit.clone().keep(kept)).await;
        let mut found = 0;
        for record in book.records() {
            for (name, value) in record.as_object().unwrap() {
                if name == member && record["event"] == event && value.get("value").is_some() {
                    assert!(value["value"].to_string().contains(MARK), "{value}");
                    found += 1;
                } else {
                    assert!(!value.to_string().contains("Lovelace"), "{kept:?}: {name}");
                }
            }
        }
        assert!(found > 0, "{kept:?}");
    }
}

#[tokio::test]
async fn content_that_is_too_large_is_only_counted() {
    let book = Book::new();
    let endpoint =
        RunEndpoint::new(MemoryThreadStore::new()).audit(book.audit.clone().keep(Kept::Result));
    let server = Server::new(endpoint, |_, mut run| async move {
        for (call, size) in [("fits", 65_536), ("not", 65_537)] {
            run.tool_call_start(call, "find_order").await.unwrap();
            run.tool_call_args(call, "{}").await.unwrap();
            run.tool_call_end(call).await.unwrap();
            let id = format!("{call}-result");
            run.tool_call_result(id, call, "x".repeat(size))
                .await
                .unwrap();
        }
        let _ = run.complete().await;
    });
    server.run("ada", &ask("t", "Go")).await;
    let settled = book.of("tool.settled");
    assert_eq!(
        settled[0]["result"]["value"].as_str().unwrap().len(),
        65_536
    );
    assert_eq!(settled[1]["result"], json!({"bytes": 65_537}));
}

/// A sink that a test holds back or breaks.
struct Bad<F>(F);

impl<F: FnMut(&AuditRecord) -> io::Result<()> + Send> AuditSink for Bad<F> {
    fn record(&mut self, record: &AuditRecord) -> io::Result<()> {
        (self.0)(record)
    }
}

/// Without the times and what differs by chance.
fn told(events: Vec<Value>) -> String {
    json!(events).to_string()
}

#[tokio::test]
async fn a_sink_that_blocks_holds_up_no_run() {
    let (let_go, held) = mpsc::channel::<()>();
    let written = Arc::new(Mutex::new(Vec::new()));
    let writes = Arc::clone(&written);
    let audit = Audit::new(Bad(move |record: &AuditRecord| {
        let _ = held.recv(); // until the test lets go
        writes.lock().unwrap().push((record.n, record.lost));
        Ok(())
    }))
    .keep(Kept::Result);
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
    // Each run leaves more than 60 kB, so some 140 fill the queue.
    let server = Server::new(endpoint.limits(unlimited()), |_, mut run| async move {
        run.tool_call_start("c", "find_order").await.unwrap();
        run.tool_call_args("c", "{}").await.unwrap();
        run.tool_call_end("c").await.unwrap();
        run.tool_call_result("r", "c", "x".repeat(60_000))
            .await
            .unwrap();
        run.complete().await.unwrap();
    });
    let begun = Instant::now();
    for n in 0..200 {
        let events = server.run("ada", &ask(&format!("t{n}"), "Go")).await;
        assert_eq!(events.last().unwrap()["outcome"]["type"], "success");
    }
    assert!(begun.elapsed() < WAIT, "{:?}", begun.elapsed());
    let lost = audit.lost();
    assert!(lost > 0, "the queue has an end");
    assert!(
        !audit.flush(Duration::from_millis(20)),
        "nothing is written yet"
    );

    drop(let_go);
    assert!(audit.flush(WAIT));
    // The next one says how many are missing before it.
    server.run("ada", &ask("after", "Go")).await;
    assert!(audit.flush(WAIT));
    let written = written.lock().unwrap().clone();
    let missing: u64 = written.iter().map(|(_, lost)| lost).sum();
    assert_eq!((missing, audit.lost()), (lost, lost));
    assert_eq!(written.len() as u64 + lost, 201 * 3);
    assert!(written
        .windows(2)
        .all(|pair| pair[1].0 == pair[0].0 + pair[1].1 + 1));
}

#[tokio::test]
async fn small_values_that_are_kept_count_as_the_memory_they_take() {
    let (let_go, held) = mpsc::channel::<()>();
    let audit = Audit::new(Bad(move |_: &AuditRecord| {
        let _ = held.recv(); // until the test lets go
        Ok(())
    }))
    .keep(Kept::Context);
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
    let server = Server::new(endpoint, |input, run| async move {
        // 64 kB of text, and a megabyte of values.
        let context = Map::from_iter([("a".to_owned(), json!(vec![0; 32_000]))]);
        input.record_action(PersonAction::Taken {
            name: "pick",
            surface_id: "s",
            component_id: "c",
            timestamp: "2026-12-25T10:00:00Z",
            context: &context,
        });
        let _ = run.complete().await;
    });
    for _ in 0..12 {
        server.run("ada", &ask("t", "Go")).await;
    }
    // Twelve of them are more than the 8 MiB that may wait.
    assert!(audit.lost() > 0, "12 MB wait");
    drop(let_go);
    assert!(audit.flush(WAIT));
}

fn unlimited() -> forma_ag_ui::Limits {
    forma_ag_ui::Limits {
        requests_per_minute: usize::MAX,
        ..Default::default()
    }
}

#[tokio::test]
async fn a_sink_that_fails_or_panics_ends_no_run_and_what_it_lost_is_counted() {
    for is_panic in [false, true] {
        let written = Arc::new(Mutex::new(Vec::new()));
        let writes = Arc::clone(&written);
        let audit = Audit::new(Bad(move |record: &AuditRecord| match record.n {
            2 | 3 if is_panic => std::panic::resume_unwind(Box::new("a sink that panics")),
            2 | 3 => Err(io::Error::other("the disk is full")),
            _ => {
                writes.lock().unwrap().push(serde_json::to_value(record)?);
                Ok(())
            }
        }));
        let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
        let server = Server::answering(endpoint);
        for _ in 0..3 {
            let events = server.run("ada", &ask("t", "Go")).await;
            assert_eq!(events.last().unwrap()["outcome"]["type"], "success");
        }
        assert!(audit.flush(WAIT));
        assert_eq!(audit.lost(), 2);
        let written = written.lock().unwrap().clone();
        let numbers: Vec<_> = written.iter().map(|it| (&it["n"], &it["lost"])).collect();
        let null = Value::Null;
        assert_eq!(
            numbers,
            [
                (&json!(1), &null),
                (&json!(4), &json!(2)),
                (&json!(5), &null),
                (&json!(6), &null),
            ]
        );
    }
}

#[tokio::test]
async fn two_runs_at_once_are_told_apart() {
    let shop = Shop::new();
    let one = |user: &'static str, thread: &'static str| {
        let shop = &shop;
        async move {
            let q = shop.asks(user, thread).await;
            shop.server.run(user, &yes(thread, &q)).await;
        }
    };
    tokio::join!(
        one("ada", "a"),
        one("ada", "b"),
        one("ben", "a"),
        one("ben", "b")
    );
    let records = shop.book.records();
    for (owner, thread) in [("ada", "a"), ("ada", "b"), ("ben", "a"), ("ben", "b")] {
        let case = case(&records, owner, thread);
        assert_eq!(case.approved_by.as_deref(), Some(owner));
        assert_eq!(case.tools, [("issue_refund".to_owned(), "ran".to_owned())]);
    }
    let numbers: Vec<_> = records.iter().map(|it| it["n"].as_u64().unwrap()).collect();
    assert_eq!(numbers, (1..=36).collect::<Vec<_>>());
    let times: Vec<_> = records.iter().map(|it| it["time"].to_string()).collect();
    assert!(times.is_sorted(), "{times:?}");
}

/// A store that takes the first save of a run, and not the one at its end.
struct Full(MemoryThreadStore, AtomicUsize);

impl ThreadStore for Full {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.0.load(owner, id)
    }
    fn save<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        match self.1.fetch_add(1, Ordering::SeqCst) {
            0 => self.0.save(owner, id, over, thread),
            _ => Box::pin(async { Err(StoreError::Failed("the disk is full".into())) }),
        }
    }
    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete(owner, id)
    }
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.0.delete_owner(owner)
    }
}

#[tokio::test]
async fn a_question_that_was_not_saved_was_never_asked() {
    let shop = shop_over(Full(MemoryThreadStore::new(), AtomicUsize::new(0)));
    let events = shop.server.run("ada", &ask("t", "Refund A-1")).await;
    assert_eq!(events.last().unwrap()["code"], "THREAD_NOT_SAVED");
    let records = shop.book.records();
    assert_eq!(kinds(&records), ["run.began", "tool.settled", "run.ended"]);
    let end = records.last().unwrap();
    assert_eq!(
        (
            &end["outcome"],
            &end["code"],
            &end["usage"][0]["inputTokens"]
        ),
        (&json!("error"), &json!("THREAD_NOT_SAVED"), &json!(100))
    );
    // And a request that could not be saved began no run.
    let response = shop.server.post("ada", &ask("t2", "Refund A-1")).await;
    refused(response, 503, "STORE_FAILED").await;
    assert_eq!(shop.book.records().len(), 3);
}

/// What a store does after it has written the save that brings an answer or a result.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Then {
    /// Says so when the test lets it.
    Waits,
    Hangs,
    Fails,
    Panics,
    /// Fails, and has not written it.
    HasNothing,
}

/// The third save of a thread brings the answer: the run that asks has two.
struct Slow {
    store: MemoryThreadStore,
    then: Then,
    saves: AtomicUsize,
    word: Arc<Word>,
}

#[derive(Default)]
struct Word {
    has_written: tokio::sync::Notify,
    goes_on: tokio::sync::Notify,
}

fn slow(then: Then) -> (Slow, Arc<Word>) {
    let word = Arc::new(Word::default());
    let store = Slow {
        store: MemoryThreadStore::new(),
        then,
        saves: AtomicUsize::new(0),
        word: Arc::clone(&word),
    };
    (store, word)
}

impl ThreadStore for Slow {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.store.load(owner, id)
    }
    fn save<'a>(
        &'a self,
        owner: &'a str,
        id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            let failed = Err(StoreError::Failed("no word came back".into()));
            let is_third = self.saves.fetch_add(1, Ordering::SeqCst) == 2;
            if is_third && self.then == Then::HasNothing {
                return failed;
            }
            let saved = self.store.save(owner, id, over, thread).await;
            if is_third {
                self.word.has_written.notify_one();
                match self.then {
                    Then::Waits => self.word.goes_on.notified().await,
                    Then::Hangs => std::future::pending().await,
                    Then::Panics => std::panic::resume_unwind(Box::new("a bug in the store")),
                    Then::Fails | Then::HasNothing => return failed,
                }
            }
            saved
        })
    }
    fn delete<'a>(&'a self, owner: &'a str, id: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.store.delete(owner, id)
    }
    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.store.delete_owner(owner)
    }
}

/// Ada's page sends this, hears nothing, and sends it again until it gets through. Gives the
/// records of the first request, and those of the second.
async fn sent_twice(
    server: &Server,
    book: &Book,
    (then, word): (Then, &Word),
    request: impl Fn() -> Value,
) -> (Vec<Value>, Vec<Value>) {
    let before = book.records().len();
    let first = request();
    let run = first["runId"].as_str().unwrap().to_owned();
    if matches!(then, Then::Waits | Then::Hangs) {
        // The connection breaks when the store has it and has not said so.
        let server = server.clone();
        let connection = tokio::spawn(async move { server.post("ada", &first).await });
        word.has_written.notified().await;
        connection.abort();
        assert!(connection.await.unwrap_err().is_cancelled());
        word.goes_on.notify_one();
    } else {
        refused(server.post("ada", &first).await, 503, "STORE_FAILED").await;
    }
    if then == Then::Waits {
        book.after(&run).await;
    }
    // While the thread is busy the page tries again. The clock of the test goes by itself.
    let begun = tokio::time::Instant::now();
    let events = loop {
        assert!(begun.elapsed() < WAIT, "the thread stays closed");
        let response = server.post("ada", &request()).await;
        if response.status() != 409 {
            break events(response).await;
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    };
    assert_eq!(events.last().unwrap()["outcome"]["type"], "success");
    let new = book.records().split_off(before);
    new.into_iter().partition(|it| it["run"] == run)
}

/// Ada says yes, and hears nothing.
async fn yes_and_no_word(then: Then) -> (Vec<Value>, Vec<Value>) {
    let (store, word) = slow(then);
    let shop = shop_over(store);
    let q = shop.asks("ada", "t").await;
    let sent = sent_twice(&shop.server, &shop.book, (then, &word), || yes("t", &q)).await;
    assert_eq!(shop.refunds.load(Ordering::SeqCst), 1);
    // Whoever looks for the yes finds it, before the refund, and once.
    let said = shop.book.of("approval.answered");
    let used = shop.book.of("approval.used");
    assert_eq!(said.len(), 1, "{said:?}");
    assert_eq!(
        (&said[0]["question"], &said[0]["outcome"], &said[0]["owner"]),
        (&json!(q), &json!("approved"), &json!("ada"))
    );
    assert_eq!((used.len(), &used[0]["again"]), (1, &json!(true)));
    assert!(said[0]["n"].as_u64() < used[0]["n"].as_u64());
    sent
}

const AGAIN: [&str; 4] = ["run.began", "approval.used", "tool.settled", "run.ended"];

#[tokio::test(start_paused = true)]
async fn an_answer_that_was_saved_is_on_record_when_the_connection_broke_meanwhile() {
    let (first, second) = yes_and_no_word(Then::Waits).await;
    assert_eq!(
        kinds(&first),
        ["run.began", "approval.answered", "run.ended"]
    );
    assert_eq!(
        (&first[2]["outcome"], &first[2]["stoppedBy"]),
        (&json!("cancelled"), &json!("page"))
    );
    assert_eq!(kinds(&second), AGAIN);
}

#[tokio::test(start_paused = true)]
async fn an_answer_that_a_failing_store_may_have_is_on_record_with_the_failure() {
    // One that hangs also lets go of the thread, or the second yes would never get through.
    for then in [Then::Fails, Then::Hangs, Then::Panics] {
        let (first, second) = yes_and_no_word(then).await;
        assert_eq!(kinds(&first), ["approval.answered"], "{then:?}");
        assert_eq!(first[0]["code"], "STORE_FAILED");
        assert_eq!(kinds(&second), AGAIN);
    }
}

#[tokio::test(start_paused = true)]
async fn a_result_of_a_page_tool_is_on_record_whatever_the_store_says_of_it() {
    let whole = ["run.began", "tool.settled", "run.ended"];
    let failed = ["tool.settled"];
    let again = ["run.began", "run.ended"];
    for (then, of_first, of_second) in [
        (Then::Waits, &whole[..], &again[..]),
        (Then::Fails, &failed, &again),
        (Then::Hangs, &failed, &again),
        (Then::Panics, &failed, &again),
        // It counts the second time, so that has its record too.
        (Then::HasNothing, &failed, &whole),
    ] {
        let (store, word) = slow(then);
        let (server, book) = payment_over(store);
        server.run("ada", &pay()).await;
        let consent = json!({"version": 1, "calls": {"c": "allowed"}});
        let request = || paid(&consent, None);
        let (first, second) = sent_twice(&server, &book, (then, &word), request).await;
        assert_eq!(kinds(&first), of_first, "{then:?}");
        assert_eq!(kinds(&second), of_second, "{then:?}");
        for (records, is_failed) in [(&first, then != Then::Waits), (&second, false)] {
            let settled = records.iter().filter(|it| it["event"] == "tool.settled");
            for record in settled {
                let code = is_failed.then_some("STORE_FAILED");
                assert_eq!(record.get("code").and_then(Value::as_str), code, "{then:?}");
                assert_eq!(
                    [&record["call"], &record["name"], &record["outcome"]],
                    [&json!("c"), &json!("pay"), &json!("ran")]
                );
                assert_eq!(record["consent"], json!({"by": "page", "said": "allowed"}));
            }
        }
    }
}

#[tokio::test]
async fn a_run_that_was_dropped_and_not_saved_says_that_it_was_not_saved() {
    let book = Book::new();
    let store = Full(MemoryThreadStore::new(), AtomicUsize::new(0));
    let endpoint = RunEndpoint::new(store).audit(book.audit.clone());
    let server = Server::new(endpoint, |_, mut run| async move {
        run.set_usage(usage(7, 1)).unwrap();
        run.text_start("m").await.unwrap();
    });
    let request = ask("t", "Go");
    let events = server.run("ada", &request).await;
    assert_eq!(events.last().unwrap()["code"], "THREAD_NOT_SAVED");
    let end = book.records().pop().unwrap();
    assert_eq!(
        (&end["code"], &end["usage"][0]["inputTokens"]),
        (&json!("THREAD_NOT_SAVED"), &json!(7))
    );
}

#[tokio::test]
async fn a_server_without_a_log_says_the_same_to_the_page() {
    let conversation = |endpoint: RunEndpoint| async {
        let done = Arc::new(AtomicUsize::new(0));
        let server = Server::new(endpoint, move |input, run| {
            shop(input, run, Arc::clone(&done))
        });
        let expires = |mut events: Vec<Value>| {
            let end = events.last_mut().unwrap();
            if let Some(asked) = end.pointer_mut("/outcome/interrupts/0/expiresAt") {
                asked.take();
            }
            told(events)
        };
        let first = with(
            ask("t", "Refund"),
            json!({"runId": "r1", "messages": [{"id": "u", "role": "user", "content": "Refund"}]}),
        );
        let second = with(yes("t", "r1/q"), json!({"runId": "r2"}));
        [
            expires(events(server.post("ada", &first).await).await),
            expires(events(server.post("ada", &second).await).await),
        ]
    };
    let book = Book::new();
    let with_log = RunEndpoint::new(MemoryThreadStore::new()).audit(book.audit.clone());
    let without = RunEndpoint::new(MemoryThreadStore::new());
    assert_eq!(conversation(with_log).await, conversation(without).await);
    assert_eq!(book.records().len(), 9);
}

/// A disk that is full in the middle of a line, once.
#[derive(Clone)]
struct Disk(File, Arc<AtomicUsize>);

impl Write for Disk {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        match self.1.fetch_add(1, Ordering::SeqCst) {
            1 => self.0.write(&bytes[..10]),
            2 | 3 => Err(io::Error::other("no space left")),
            _ => self.0.write(bytes),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn a_line_that_was_cut_spoils_no_other_line() {
    let file = File::default();
    let audit = Audit::new(JsonLines::new(Disk(file.clone(), Arc::default())));
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
    let server = Server::answering(endpoint);
    server.run("ada", &ask("t", "Go")).await;
    server.run("ada", &ask("t", "Go")).await;
    assert!(audit.flush(WAIT));
    let text = String::from_utf8(file.0.lock().unwrap().clone()).unwrap();
    let lines: Vec<Option<u64>> = text
        .lines()
        .filter(|line| !line.is_empty())
        .map(|line| serde_json::from_str::<Value>(line).ok()?["n"].as_u64())
        .collect();
    // The first is whole, the second broke off, the third found the disk full.
    assert_eq!(lines, [Some(1), None, Some(4)]);
    assert!(text.ends_with('\n') && audit.lost() == 2, "{text}");
}

#[tokio::test]
async fn a_line_that_the_server_before_left_half_spoils_no_record_of_the_next() {
    let run = |audit: Audit| async move {
        let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
        let server = Server::answering(endpoint);
        server.run("ada", &ask("t", "Go")).await;
        assert!(audit.flush(WAIT));
        assert_eq!(audit.lost(), 0);
    };
    let file = File::default();
    run(Audit::new(JsonLines::new(file.clone()))).await;
    // The process died in the middle of the last line.
    let whole = file.0.lock().unwrap().len();
    file.0.lock().unwrap().truncate(whole - 20);
    run(Audit::new(JsonLines::new(file.clone()))).await;

    let text = String::from_utf8(file.0.lock().unwrap().clone()).unwrap();
    let lines = text.lines().filter(|line| !line.is_empty());
    let read: Vec<Option<Value>> = lines.map(|it| serde_json::from_str(it).ok()).collect();
    let events: Vec<_> = read
        .iter()
        .map(|it| it.as_ref().map(|it| it["event"].as_str().unwrap()))
        .collect();
    let (began, ended) = (Some("run.began"), Some("run.ended"));
    assert_eq!(events, [began, None, began, ended], "{text}");
}

#[test]
fn an_id_is_recorded_as_it_is_or_as_a_mark() {
    let id = "3f0c5b1e-77aa/refund_1.2:c";
    assert_eq!(recorded_id(id), id);
    assert_eq!(recorded_id(&"x".repeat(128)).len(), 128);
    for odd in [
        "",
        "ada@example.com",
        "a b",
        "caf\u{e9}",
        &"x".repeat(129),
        "~1",
    ] {
        let mark = recorded_id(odd).into_owned();
        assert!(mark.len() == 17 && mark.starts_with('~'), "{odd}: {mark}");
        assert_eq!(recorded_id(odd), mark);
        assert_ne!(recorded_id(&format!("{odd}!")), mark);
    }
}
