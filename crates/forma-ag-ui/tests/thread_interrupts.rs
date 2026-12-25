//! What a run stopped to ask, kept with its thread, and the requests that follow.

mod support;

use std::collections::BTreeMap;
use std::future::poll_fn;
use std::pin::pin;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use axum::response::Response;
use forma_ag_ui::types::{Interrupt, ResumeEntryStatus};
use forma_ag_ui::{
    rfc3339, Answer, BoxFuture, MemoryThreadStore, RunBudget, RunEndpoint, RunError, Thread,
    ThreadSinkError, ThreadStore,
};
use futures_core::Stream;
use serde_json::{json, Value};
use support::http::{ask, dropped, events, history, refused, request, with, Server};

/// How often each report was deleted, by the id of the interrupt that allowed it.
type Deleted = Arc<Mutex<BTreeMap<String, usize>>>;

struct App {
    server: Server,
    store: Arc<MemoryThreadStore>,
    deleted: Deleted,
    budget: Arc<AtomicUsize>,
}

struct Ledger(Arc<AtomicUsize>);

impl RunBudget for Ledger {
    fn allow<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, bool> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { true })
    }
}

fn question(id: String, report: &str, expires: SystemTime) -> Interrupt {
    Interrupt {
        id,
        reason: "approval".into(),
        message: Some(format!("Delete the {report} report?")),
        expires_at: Some(rfc3339(expires)),
        metadata: Some([("report".to_owned(), json!(report))].into()),
        ..Default::default()
    }
}

fn question_without_end(id: String) -> Interrupt {
    Interrupt {
        id,
        reason: "approval".into(),
        ..Default::default()
    }
}

fn approves(answer: &Answer) -> bool {
    answer.entry.status == ResumeEntryStatus::Resolved
        && answer.entry.payload == Some(json!({"approved": true}))
}

/// An agent that asks before it deletes the two reports. On a thread called
/// `twice` it then asks about the backups too, and on `late` the time is over at once.
fn app() -> App {
    let (store, deleted) = (Arc::new(MemoryThreadStore::new()), Deleted::default());
    let budget = Arc::new(AtomicUsize::new(0));
    let endpoint = RunEndpoint::new(Arc::clone(&store)).budget(Ledger(Arc::clone(&budget)));
    let ledger = Arc::clone(&deleted);
    let server = Server::new(endpoint, move |input, mut run| {
        let deleted = Arc::clone(&ledger);
        async move {
            let id = |what: &str| format!("{}/{what}", input.run_id());
            let ends = match input.thread_id() {
                "late" => SystemTime::now(),
                _ => SystemTime::now() + Duration::from_secs(600),
            };
            // Whoever does not read on has gone, and the run is dropped.
            let answers = input.answers().iter().chain(input.repeated_answers());
            let answers: Vec<_> = answers.cloned().collect();
            if answers.is_empty() {
                if input.question().is_none() {
                    let _ = run.complete().await;
                    return;
                }
                if run.text(id("m"), "This deletes reports.").await.is_ok() {
                    let ask = |report: &str| question(id(report), report, ends);
                    let _ = run.interrupt(vec![ask("spring"), ask("autumn")]).await;
                }
                return;
            }
            for answer in answers.iter().filter(|answer| approves(answer)) {
                let mut deleted = deleted.lock().unwrap();
                // Done once for each interrupt, whichever run gets to it.
                deleted.entry(answer.interrupt.id.clone()).or_insert(1);
            }
            for answer in input.answers().iter().filter(|answer| approves(answer)) {
                // A run that is given an answer as new twice would show here.
                let given = format!("given {}", answer.interrupt.id);
                *deleted.lock().unwrap().entry(given).or_insert(0) += 1;
            }
            if run.text(id("m"), "Done.").await.is_err() {
                return;
            }
            let asked = answers[0].interrupt.id.contains("backup");
            let _ = match input.thread_id() {
                "twice" if !asked => {
                    let backup = question(id("backup"), "backup", ends);
                    run.interrupt(vec![backup]).await.map(drop)
                }
                _ => run.complete().await.map(drop),
            };
        }
    });
    App {
        server,
        store,
        deleted,
        budget,
    }
}

impl App {
    async fn thread(&self, id: &str) -> Thread {
        let stored = self.store.load("ada", id).await.unwrap();
        stored.map(|stored| stored.thread).unwrap_or_default()
    }

    async fn pending(&self, id: &str) -> Vec<String> {
        let thread = self.thread(id).await;
        thread.interrupts().iter().map(|it| it.id.clone()).collect()
    }

    /// Asks for the deletion, and gives the ids of what the run asked.
    async fn asked(&self, thread: &str) -> Vec<String> {
        open_after(&self.server.run("ada", &ask(thread, "Delete them")).await)
    }

    fn budget_asked(&self) -> usize {
        self.budget.load(Ordering::SeqCst)
    }

    fn count(&self, key: &str) -> usize {
        self.deleted.lock().unwrap().get(key).copied().unwrap_or(0)
    }
}

/// The ids of the interrupts a run ended with.
fn open_after(events: &[Value]) -> Vec<String> {
    let interrupts = &events.last().unwrap()["outcome"]["interrupts"];
    let interrupts = interrupts.as_array().into_iter().flatten();
    interrupts
        .map(|it| it["id"].as_str().unwrap().to_owned())
        .collect()
}

fn yes(id: &str) -> Value {
    json!({"interruptId": id, "status": "resolved", "payload": {"approved": true}})
}

fn no(id: &str) -> Value {
    json!({"interruptId": id, "status": "cancelled"})
}

/// A request that brings answers and no new message.
fn resume(thread: &str, entries: &[Value]) -> Value {
    with(ask(thread, ""), json!({"messages": [], "resume": entries}))
}

#[tokio::test]
async fn a_handler_gets_the_checked_answers_with_what_the_server_kept() {
    let app = app();
    let ids = app.asked("t").await;
    let kept = app.thread("t").await;
    assert_eq!(app.pending("t").await, ids);
    // Kept as JSON, as a store on disk does.
    let read: Thread = serde_json::from_value(serde_json::to_value(&kept).unwrap()).unwrap();
    assert_eq!(read, kept);
    // A thread that was saved before there were interrupts.
    let old: Thread = serde_json::from_value(json!({"runIds": ["r"]})).unwrap();
    assert!(old.has_run("r") && old.interrupts().is_empty());

    let events = app
        .server
        .run("ada", &resume("t", &[no(&ids[1]), yes(&ids[0])]))
        .await;
    assert_eq!(events.last().unwrap()["outcome"]["type"], "success");
    let input = app.server.last_input();
    let given = input.answers().iter();
    let given: Vec<_> = given
        .map(|answer| (&answer.interrupt, approves(answer)))
        .collect();
    let [spring, autumn] = kept.interrupts() else {
        panic!("two interrupts")
    };
    assert_eq!(given, [(spring, true), (autumn, false)]);
    assert!(input.repeated_answers().is_empty());
    assert!(app.pending("t").await.is_empty());
    assert_eq!((app.count(&ids[0]), app.count(&ids[1])), (1, 0));
}

#[tokio::test]
async fn a_refused_answer_costs_no_budget_and_leaves_the_questions_open() {
    let app = app();
    let ids = app.asked("t").await;
    let [a, b] = [ids[0].as_str(), ids[1].as_str()];
    let strange = json!({"interruptId": b, "status": "approved"});
    let before = (app.thread("t").await, app.budget_asked());
    for (entries, code) in [
        (vec![yes(a)], "INTERRUPT_UNCOVERED"),
        (vec![yes(a), yes(b), yes("other")], "INTERRUPT_NOT_PENDING"),
        (vec![yes("other")], "INTERRUPT_NOT_PENDING"),
        (vec![yes(a), no(b), yes(b)], "INTERRUPT_REPEATED"),
        (vec![yes(a), strange], "INTERRUPT_STATUS"),
    ] {
        let response = app.server.post("ada", &resume("t", &entries)).await;
        refused(response, 409, code).await;
        assert_eq!((app.thread("t").await, app.budget_asked()), before);
    }
    assert_eq!(app.server.runs(), 1);
    app.server.run("ada", &resume("t", &[yes(a), yes(b)])).await;
    assert_eq!(app.budget_asked(), before.1 + 1);

    // One whose time went by while the page slept can only be given up.
    let late = app.asked("late").await;
    let answers = [no(&late[0]), yes(&late[1])];
    let response = app.server.post("ada", &resume("late", &answers)).await;
    refused(response, 409, "INTERRUPT_EXPIRED").await;
    assert_eq!(app.pending("late").await, late);
    let answers = [no(&late[0]), no(&late[1])];
    app.server.run("ada", &resume("late", &answers)).await;
    assert_eq!(app.server.last_input().answers().len(), 2);
    assert!(app.pending("late").await.is_empty());
    assert_eq!(app.count(&late[1]), 0);
}

#[tokio::test]
async fn a_page_that_does_not_know_the_questions_is_asked_again() {
    let app = app();
    let ids = app.asked("t").await;
    let (runs, budget) = (app.server.runs(), app.budget_asked());
    let asked = app.thread("t").await;
    let mut hello = Value::Null;
    for _ in 0..3 {
        hello = ask("t", "hello?");
        let events = app.server.run("ada", &hello).await;
        assert_eq!(events.len(), 2, "it says nothing else: {events:?}");
        assert_eq!(open_after(&events), ids);
        assert_eq!(
            events[1]["outcome"]["interrupts"][0]["metadata"],
            json!({"report": "spring"})
        );
        // The agent did not run, and the message waits for the answers too.
        assert_eq!((app.server.runs(), app.budget_asked()), (runs, budget));
        assert_eq!(app.thread("t").await.entries(), asked.entries());
        assert_eq!(app.pending("t").await, ids);
    }
    // The same run id does not count twice.
    refused(app.server.post("ada", &hello).await, 409, "RUN_ID_USED").await;

    let entries = json!([yes(&ids[0]), no(&ids[1])]);
    let answer = with(ask("t", "hello?"), json!({"resume": entries}));
    app.server.run("ada", &answer).await;
    let input = app.server.last_input();
    assert_eq!(input.answers().len(), 2);
    assert_eq!(
        serde_json::to_value(input.question().unwrap()).unwrap(),
        answer["messages"][0]
    );
    assert_eq!(history(&input).last().unwrap(), "user:hello?");
    assert_eq!(app.count(&ids[0]), 1);
}

#[tokio::test]
async fn the_same_answers_again_are_a_retry_and_other_ones_are_refused() {
    let app = app();
    let ids = app.asked("t").await;
    let [a, b] = [ids[0].as_str(), ids[1].as_str()];
    app.server.run("ada", &resume("t", &[yes(a), no(b)])).await;
    for round in 0..3 {
        // In any order. What a page notes about an answer is no part of it.
        let mut noted = no(b);
        noted["metadata"] = json!({"round": round});
        let events = app.server.run("ada", &resume("t", &[noted, yes(a)])).await;
        assert_eq!(events.last().unwrap()["outcome"]["type"], "success");
        let input = app.server.last_input();
        assert!(input.answers().is_empty(), "an answer counts once");
        let again: Vec<_> = input.repeated_answers().iter().map(approves).collect();
        assert_eq!(again, [true, false]);
        let other = json!({"interruptId": a, "status": "resolved", "payload": {"approved": false}});
        for entries in [vec![yes(a), yes(b)], vec![no(a), no(b)], vec![other, no(b)]] {
            let before = app.thread("t").await;
            let response = app.server.post("ada", &resume("t", &entries)).await;
            refused(response, 409, "INTERRUPT_ANSWERED").await;
            assert_eq!(app.thread("t").await, before);
        }
    }
    assert_eq!((app.count(a), app.count(b)), (1, 0));
    assert_eq!(app.count(&format!("given {a}")), 1);
    // The thread goes on, and an ordinary request brings none of it back.
    assert_eq!(app.asked("t").await.len(), 2);
    assert!(app.server.last_input().repeated_answers().is_empty());
}

/// Chrome sends a request again by itself when the connection dies before the response.
#[tokio::test]
async fn a_request_that_the_browser_sends_twice_runs_once() {
    let app = app();
    let ids = app.asked("t").await;
    let answer = resume("t", &[yes(&ids[0]), no(&ids[1])]);
    app.server.run("ada", &answer).await;
    let runs = app.server.runs();
    refused(app.server.post("ada", &answer).await, 409, "RUN_ID_USED").await;
    assert_eq!(app.server.runs(), runs);
    // With a run id of its own it is a retry.
    let again = resume("t", &[yes(&ids[0]), no(&ids[1])]);
    app.server.run("ada", &again).await;
    assert_eq!(app.server.last_input().repeated_answers().len(), 2);
}

#[tokio::test]
async fn an_old_answer_while_the_next_question_is_open_gets_that_question() {
    let app = app();
    let first = app.asked("twice").await;
    let answers = [yes(&first[0]), yes(&first[1])];
    let backup = open_after(&app.server.run("ada", &resume("twice", &answers)).await);
    let runs = app.server.runs();
    // The page never heard of that run, so it sends what it has.
    for _ in 0..3 {
        let events = app.server.run("ada", &resume("twice", &answers)).await;
        assert_eq!(open_after(&events), backup);
        assert_eq!(dropped(&events), [""; 0]);
    }
    let changed = [yes(&first[0]), no(&first[1])];
    let response = app.server.post("ada", &resume("twice", &changed)).await;
    refused(response, 409, "INTERRUPT_ANSWERED").await;
    assert_eq!(app.server.runs(), runs);
    app.server
        .run("ada", &resume("twice", &[yes(&backup[0])]))
        .await;

    // By now nobody remembers what was said to the first two. They approve
    // nothing, and the page hears that they were left out.
    let third = app.asked("twice").await;
    let events = app.server.run("ada", &resume("twice", &answers)).await;
    assert_eq!(open_after(&events), third);
    let named = |id: &String| format!("resumeEntry:{id}");
    assert_eq!(dropped(&events).len(), 2);
    assert!(first.iter().all(|id| dropped(&events).contains(&named(id))));
    for id in &first {
        assert_eq!((app.count(id), app.count(&format!("given {id}"))), (1, 1));
    }
}

/// A second tab still shows a question that was answered elsewhere, and another one since.
#[tokio::test]
async fn an_answer_to_an_older_question_is_refused_when_nothing_is_open() {
    let app = app();
    let first = app.asked("t").await;
    app.server
        .run("ada", &resume("t", &[no(&first[0]), no(&first[1])]))
        .await;
    let second = app.asked("t").await;
    app.server
        .run("ada", &resume("t", &[no(&second[0]), no(&second[1])]))
        .await;
    let before = (app.thread("t").await, app.budget_asked(), app.server.runs());
    for entries in [
        vec![yes(&first[0]), yes(&first[1])],
        vec![yes(&first[0])],
        // Beside one that is remembered, and one that this thread never asked.
        vec![no(&second[0]), no(&second[1]), yes(&first[0])],
        vec![yes("other"), yes(&first[0])],
    ] {
        let response = app.server.post("ada", &resume("t", &entries)).await;
        refused(response, 409, "INTERRUPT_ANSWERED").await;
    }
    let after = (app.thread("t").await, app.budget_asked(), app.server.runs());
    assert_eq!(after, before);
    assert_eq!(app.deleted.lock().unwrap().len(), 0);
    // One that it never asked is left out, and the run says so, as after a restart.
    let events = app.server.run("ada", &resume("t", &[yes("other")])).await;
    assert_eq!(dropped(&events), ["resumeEntry:other"]);
}

#[tokio::test]
async fn an_answer_counts_on_its_own_thread_only() {
    let app = app();
    let ids = app.asked("t").await;
    let answers = [yes(&ids[0]), yes(&ids[1])];
    // On a thread that waits for nothing it is left out, and named.
    let events = app.server.run("ada", &resume("empty", &answers)).await;
    let named = dropped(&events);
    assert_eq!(named.len(), 2);
    assert!(named.iter().all(|name| name.starts_with("resumeEntry:")));
    let input = app.server.last_input();
    assert!(input.answers().is_empty() && input.repeated_answers().is_empty());
    // On one that waits for something else it is refused.
    app.asked("other").await;
    let response = app.server.post("ada", &resume("other", &answers)).await;
    refused(response, 409, "INTERRUPT_NOT_PENDING").await;
    // Another person's thread of the same name knows nothing of it.
    app.server.run("ben", &resume("t", &answers)).await;
    assert!(app.server.last_input().answers().is_empty());
    assert_eq!(app.deleted.lock().unwrap().len(), 0);
    assert_eq!(app.pending("t").await, ids);
}

#[tokio::test]
async fn an_interrupt_id_is_used_once_on_a_thread() {
    let store = Arc::new(MemoryThreadStore::new());
    // This agent asks under the id that the person wrote.
    let endpoint = RunEndpoint::new(Arc::clone(&store));
    let server = Server::new(endpoint, |input, run| async move {
        let Some(question) = input.question() else {
            run.complete().await.unwrap();
            return;
        };
        let id = serde_json::to_value(&question.content).unwrap();
        let id = id.as_str().unwrap().to_owned();
        let asked = run.interrupt(vec![question_without_end(id.clone())]).await;
        if let Err(error) = asked {
            assert!(
                matches!(&error, RunError::Sink(ThreadSinkError::IdUsed { id: used }) if *used == id),
                "{error}"
            );
        }
    });
    for id in ["one", "two", "three"] {
        let events = server.run("ada", &ask("t", id)).await;
        assert_eq!(open_after(&events), [id]);
        server.run("ada", &resume("t", &[yes(id)])).await;
    }
    for id in ["one", "three"] {
        let events = server.run("ada", &ask("t", id)).await;
        let types: Vec<_> = events.iter().map(|event| &event["type"]).collect();
        assert_eq!(types, ["RUN_STARTED", "RUN_ERROR"]);
        let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
        assert!(thread.interrupts().is_empty());
    }
    // Free on another thread, and the first one still takes a new id.
    assert_eq!(
        open_after(&server.run("ada", &ask("u", "one")).await),
        ["one"]
    );
    assert_eq!(
        open_after(&server.run("ada", &ask("t", "four")).await),
        ["four"]
    );
}

/// What a server needs that passes an answer on to an agent of somebody else
/// (docs/design/agent-ui/GATEWAY.md, 3.5): the agent was down, or did not say that it heard.
#[tokio::test]
async fn a_question_raised_again_under_a_new_id_takes_a_new_answer_and_a_failed_run_leaves_its_note(
) {
    let store = Arc::new(MemoryThreadStore::new());
    let endpoint = RunEndpoint::new(Arc::clone(&store));
    let server = Server::new(endpoint, |input, mut run| async move {
        if !input.answers().is_empty() {
            let entries: Vec<_> = input.answers().iter().map(|it| &it.entry).collect();
            run.keep("unsent", json!(entries));
            run.fail("The agent could not be reached.", "DOWN")
                .await
                .unwrap();
            return;
        }
        // The same question each time, under an id of this run.
        let id = format!("{}/ask", input.run_id());
        run.interrupt(vec![question_without_end(id)]).await.unwrap();
    });
    let first = open_after(&server.run("ada", &ask("t", "Delete it")).await);
    let events = server.run("ada", &resume("t", &[yes(&first[0])])).await;
    assert_eq!(events.last().unwrap()["code"], "DOWN");

    // The person goes on without a word of the answer. The server still has it.
    let second = open_after(&server.run("ada", &ask("t", "Are you there?")).await);
    let input = server.last_input();
    assert!(input.answers().is_empty() && input.repeated_answers().is_empty());
    assert_eq!(input.kept("unsent"), Some(&json!([yes(&first[0])])));
    assert_ne!(first, second);

    // The old yes does not answer the question that is open now. A new one does.
    let runs = server.runs();
    let events = server.run("ada", &resume("t", &[yes(&first[0])])).await;
    assert_eq!((open_after(&events), server.runs()), (second.clone(), runs));
    server.run("ada", &resume("t", &[yes(&second[0])])).await;
    let input = server.last_input();
    let given: Vec<_> = input.answers().iter().map(|it| &it.interrupt.id).collect();
    assert_eq!(given, [&second[0]]);
}

/// The rule of docs/design/agent-ui/GATEWAY.md, 3.5, for an answer that its agent never got. The thread
/// has to tell a page that gives the answer again from one that says something else.
#[tokio::test]
async fn a_yes_that_went_nowhere_counts_again_only_when_the_page_gives_it_again() {
    let endpoint = RunEndpoint::new(MemoryThreadStore::new());
    let (is_down, heard) = (Arc::new(AtomicBool::new(false)), Arc::default());
    let (down, agent): (_, Arc<Mutex<Vec<Value>>>) = (Arc::clone(&is_down), Arc::clone(&heard));
    let server = Server::new(endpoint, move |input, mut run| {
        let (is_down, agent) = (down.load(Ordering::SeqCst), Arc::clone(&agent));
        async move {
            let entries =
                |answers: &[Answer]| json!(answers.iter().map(|it| &it.entry).collect::<Vec<_>>());
            let again = entries(input.repeated_answers());
            let given = if input.answers().is_empty() {
                input
                    .kept("unsent")
                    .filter(|unsent| **unsent == again)
                    .cloned()
            } else {
                Some(entries(input.answers()))
            };
            // A run that goes without the answer gives it up.
            run.keep(
                "unsent",
                given.clone().filter(|_| is_down).unwrap_or_default(),
            );
            let _ = match given {
                _ if is_down => run
                    .fail("The agent could not be reached.", "DOWN")
                    .await
                    .map(drop),
                Some(given) => {
                    agent.lock().unwrap().push(given);
                    run.complete().await.map(drop)
                }
                None => {
                    let id = format!("{}/ask", input.run_id());
                    run.interrupt(vec![question_without_end(id)])
                        .await
                        .map(drop)
                }
            };
        }
    });
    let set_down = |down| is_down.store(down, Ordering::SeqCst);
    let heard = || std::mem::take(&mut *heard.lock().unwrap());
    let code = |events: &[Value]| events.last().unwrap()["code"].clone();

    // The same yes again is sent, however often the agent was down.
    let first = open_after(&server.run("ada", &ask("again", "Delete it")).await);
    set_down(true);
    for _ in 0..2 {
        let events = server.run("ada", &resume("again", &[yes(&first[0])])).await;
        assert_eq!(code(&events), "DOWN");
    }
    set_down(false);
    server.run("ada", &resume("again", &[yes(&first[0])])).await;
    assert_eq!(heard(), [json!([yes(&first[0])])]);

    // Other words do not send it, whether they reach the agent or not. The person is asked again and can say no.
    for (thread, words_get_through) in [("words", true), ("lost words", false)] {
        let first = open_after(&server.run("ada", &ask(thread, "Delete it")).await);
        set_down(true);
        let events = server.run("ada", &resume(thread, &[yes(&first[0])])).await;
        assert_eq!(code(&events), "DOWN");
        let response = server.post("ada", &resume(thread, &[no(&first[0])])).await;
        refused(response, 409, "INTERRUPT_ANSWERED").await;
        set_down(!words_get_through);
        let words = ask(thread, "No, stop. Do not delete it.");
        let events = server.run("ada", &words).await;
        assert_eq!(open_after(&events).len(), usize::from(words_get_through));
        set_down(false);
        // The old yes, from a page that still shows its form.
        let events = server.run("ada", &resume(thread, &[yes(&first[0])])).await;
        let second = open_after(&events);
        assert_eq!(second.len(), 1);
        assert_ne!(second, first);
        assert_eq!(heard(), [] as [Value; 0]);
        server.run("ada", &resume(thread, &[no(&second[0])])).await;
        assert_eq!(heard(), [json!([no(&second[0])])]);
    }
}

#[tokio::test]
async fn a_thread_remembers_a_bounded_number_of_interrupt_ids() {
    let store = Arc::new(MemoryThreadStore::new());
    // This agent asks what the person numbered: `0-600` is 600 questions.
    let server = Server::new(
        RunEndpoint::new(Arc::clone(&store)),
        |input, run| async move {
            let Some(question) = input.question() else {
                run.complete().await.unwrap();
                return;
            };
            let range = serde_json::to_value(&question.content).unwrap();
            let (from, to) = range.as_str().unwrap().split_once('-').unwrap();
            let (from, to): (usize, usize) = (from.parse().unwrap(), to.parse().unwrap());
            let ask = |n| question_without_end(format!("ask-{n}"));
            // A refusal ends the run, which the events tell.
            let _ = run.interrupt((from..to).map(ask).collect()).await;
        },
    );
    for (range, count) in [("0-600", 600), ("600-1200", 600)] {
        let ids = open_after(&server.run("ada", &ask("t", range)).await);
        assert_eq!(ids.len(), count);
        let entries: Vec<_> = ids.iter().map(|id| no(id)).collect();
        server.run("ada", &resume("t", &entries)).await;
        assert_eq!(server.last_input().answers().len(), count);
    }
    let thread = store.load("ada", "t").await.unwrap().unwrap().thread;
    let kept = serde_json::to_value(&thread).unwrap()["interruptIds"].take();
    let newest: Vec<_> = (200..1_200).map(|n| format!("ask-{n}")).collect();
    assert_eq!(kept, json!(newest));
    // The oldest and the newest it remembers are taken, and the one before is forgotten.
    for (range, end) in [
        ("1199-1200", "RUN_ERROR"),
        ("200-201", "RUN_ERROR"),
        ("199-200", "RUN_FINISHED"),
    ] {
        let events = server.run("ada", &ask("t", range)).await;
        assert_eq!(events.last().unwrap()["type"], end, "{range}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_tabs_that_answer_at_once_are_one_answer() {
    for round in 0..50 {
        let app = app();
        let ids = app.asked("t").await;
        let same = round % 2 == 0;
        let first = resume("t", &[yes(&ids[0]), yes(&ids[1])]);
        let second = match same {
            true => resume("t", &[yes(&ids[0]), yes(&ids[1])]),
            false => resume("t", &[no(&ids[0]), no(&ids[1])]),
        };
        let server = app.server.clone();
        let other = tokio::spawn(async move { server.post("ada", &second).await });
        let mut taken = 0;
        for response in [app.server.post("ada", &first).await, other.await.unwrap()] {
            if response.status() == 200 {
                events(response).await;
                taken += 1;
            } else {
                assert_eq!(response.status(), 409);
            }
        }
        assert!((1..=2).contains(&taken), "round {round}: {taken}");
        assert!(same || taken == 1, "round {round}: both answers were taken");
        assert!(app.count(&format!("given {}", ids[0])) <= 1);
        assert!(app.pending("t").await.is_empty());
    }
}

/// Reads this many events of a response and drops it, as a lost connection does.
async fn read(response: Response, cut: usize) -> Vec<Value> {
    assert_eq!(response.status(), 200);
    let mut body = pin!(response.into_body().into_data_stream());
    let mut heard = Vec::new();
    while heard.len() < cut {
        let Some(chunk) = poll_fn(|cx| body.as_mut().poll_next(cx)).await else {
            break;
        };
        let chunk = String::from_utf8(chunk.unwrap().to_vec()).unwrap();
        for block in chunk.split_terminator("\n\n") {
            if let Some(data) = block.strip_prefix("data: ") {
                heard.push(serde_json::from_str(data).unwrap());
            }
        }
    }
    heard.truncate(cut);
    heard
}

/// What a page holds that keeps to the standard: its questions stay open until a
/// run starts with the answers, and nothing but an answer goes out before that.
#[derive(Default)]
struct Page {
    open: Vec<String>,
    requests: usize,
}

impl Page {
    /// Sends what the page can send now, and hears `cut` events of the answer.
    async fn send(&mut self, app: &App, thread: &str, cut: usize) -> bool {
        self.requests += 1;
        let input = match self.open.is_empty() {
            true => with(ask(thread, ""), json!({"messages": []})),
            false => resume(
                thread,
                &self.open.iter().map(|id| yes(id)).collect::<Vec<_>>(),
            ),
        };
        self.hear(app, &input, cut).await
    }

    async fn hear(&mut self, app: &App, input: &Value, cut: usize) -> bool {
        // A lost connection takes the server a moment to notice.
        let response = loop {
            let response = app.server.send(request("ada", input.to_string())).await;
            if response.status() != 409 {
                break response;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        };
        let heard = read(response, cut).await;
        if !heard.is_empty() {
            self.open.clear();
        }
        let is_over = heard
            .last()
            .is_some_and(|last| last["type"] == "RUN_FINISHED");
        if is_over {
            self.open = open_after(&heard);
        }
        is_over
    }
}

/// `THREAD_BUSY` leaves nothing behind, so `hear` may send the same request again.
#[tokio::test]
async fn a_connection_lost_at_any_point_never_locks_the_page_out() {
    const EVERY: usize = 9;
    // Which of the three responses is cut, and after how many events.
    for which in 0..3 {
        for cut in 0..EVERY {
            let app = app();
            let mut page = Page::default();
            let cut_of = |response| if response == which { cut } else { usize::MAX };
            let question = ask("twice", "Delete them");
            page.hear(&app, &question, cut_of(0)).await;
            page.send(&app, "twice", cut_of(1)).await;
            page.send(&app, "twice", cut_of(2)).await;
            // From here on the line holds. The page sends what it has until all is quiet.
            let mut rounds = 0;
            while !page.send(&app, "twice", usize::MAX).await || !page.open.is_empty() {
                rounds += 1;
                assert!(
                    rounds < 4,
                    "response {which} cut after {cut}: {:?}",
                    page.open
                );
            }
            let at = format!("response {which} cut after {cut}");
            assert!(app.pending("twice").await.is_empty(), "{at}");
            // What was approved is done, and no answer was handed over twice.
            let asked = app.thread("twice").await;
            let deleted = app.deleted.lock().unwrap().clone();
            assert!(
                deleted.values().all(|count| *count == 1),
                "{at}: {deleted:?}"
            );
            let done = deleted
                .keys()
                .filter(|key| !key.starts_with("given"))
                .count();
            // Without the first question the run was stopped before it asked anything.
            assert!(
                done == 3 || (which == 0 && cut < 5 && done == 0),
                "{at}: {deleted:?}, {asked:?}"
            );
        }
    }
}
