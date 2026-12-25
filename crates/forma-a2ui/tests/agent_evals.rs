//! Gate G6: the answers that models gave to the requests of `evals/agent-ui`, recorded once, go through the
//! kit, and the result is held to the bar. `evals/agent-ui/README.md` has the method and the numbers.
#![allow(clippy::print_stdout)] // the counts are part of the report

#[path = "../../../evals/agent-ui/src/corpus.rs"]
#[allow(unreachable_pub, dead_code)]
mod corpus;
#[path = "../../../evals/agent-ui/src/owed.rs"]
#[allow(unreachable_pub, dead_code)]
mod owed;
#[path = "../../../evals/agent-ui/src/replay.rs"]
#[allow(unreachable_pub, dead_code)]
mod replay;
#[path = "../../../evals/agent-ui/src/report.rs"]
#[allow(unreachable_pub, dead_code)]
mod report;
#[path = "../../../evals/agent-ui/src/screen.rs"]
#[allow(unreachable_pub, dead_code)]
mod screen;

use std::collections::{BTreeMap, VecDeque};
use std::sync::{Mutex, OnceLock};

use forma_a2ui::agent::{
    ModelRequest, Outcome, Piece, Provider, Recorded, Reply, ReplyParts, StreamingProvider,
};
use forma_a2ui::{ValidationConfig, Validator};
use serde_json::{json, Value};

use corpus::{json_of, read, Corpus};
use owed::{holds, plain, stands_in};
use replay::{now, replay, replies, runs_of, told_in_all, word, Ran};
use screen::{Screen, Stage};

/// The final round: the requests that were open while the instructions were worked on, and the ones held back.
const RECORDINGS: [&str; 2] = [
    "evals/agent-ui/recording/open.jsonl",
    "evals/agent-ui/recording/held.jsonl",
];

/// The bar of gate G6, in percent of the runs. `evals/agent-ui/README.md` has the reasons.
const VALID_AT_ONCE: f64 = 95.0;
const VALID_AFTER_REPAIRS: f64 = 98.0;
const EVERYTHING_OWED: f64 = 90.0;
const RUNS: usize = 200;

fn corpus() -> &'static (Corpus, Stage) {
    static CORPUS: OnceLock<(Corpus, Stage)> = OnceLock::new();
    CORPUS.get_or_init(|| {
        let corpus = Corpus::load();
        let stage = Stage::new(&corpus);
        (corpus, stage)
    })
}

/// The screen that these components and this data make, read as a person finds it.
fn screen_of(catalog: &str, components: Value, data: Value) -> Screen {
    let (corpus, stage) = corpus();
    let kit = corpus.kit_named(catalog);
    let mut page = Validator::new(vec![kit.catalog().clone()], ValidationConfig::outgoing());
    let body = json!({ "surfaceId": "s", "catalogId": kit.catalog().id(), "components": components, "dataModel": data });
    let taken = page.check(&json!({ "version": "1.0", "createSurface": body }));
    assert_eq!(taken, Ok(()));
    assert_eq!(page.complete("s"), Ok(()));
    Screen::read(&page, "s", stage).unwrap_or_else(|why| panic!("{why}"))
}

fn text(id: &str, words: Value) -> Value {
    json!({ "id": id, "component": "Text", "text": words })
}

fn call(name: &str, arguments: Value) -> Value {
    json!({ "@call": name, "args": arguments })
}

/// A screen of the Basic Catalog with one of everything that the checks read.
fn basic_screen() -> Screen {
    let required = |path: &str| json!([{ "condition": call("required", json!({ "value": { "@path": path } })), "message": "Say who you are." }]);
    let children = [
        "title", "sum", "photo", "name", "news", "often", "volume", "when", "save", "send", "tabs",
        "ask", "lines",
    ];
    let components = json!([
        { "id": "root", "component": "Column", "children": children },
        text("title", json!("## Your **order** A-2291")),
        text("sum", call("formatString", json!({ "value": "Total: ${formatCurrency(value:${/total}, currency:'EUR')} for ${/count} ${pluralize(value:${/count}, one:'mug', other:'mugs')}" }))),
        { "id": "photo", "component": "Image", "url": "https://example.com/priya.jpg", "description": "Priya at her desk" },
        { "id": "name", "component": "TextField", "label": "Your name", "value": { "@path": "/name" } },
        { "id": "news", "component": "CheckBox", "label": "Send me news", "value": { "@path": "/news" } },
        { "id": "often", "component": "ChoicePicker", "label": "How often", "value": { "@path": "/often" },
          "options": [{ "label": "Daily", "value": "daily" }, { "label": "Weekly", "value": "weekly" }] },
        { "id": "volume", "component": "Slider", "label": "Volume", "min": 0, "max": 10, "value": { "@path": "/volume" } },
        { "id": "when", "component": "DateTimeInput", "label": "Day", "enableDate": true, "value": { "@path": "/day" }, "min": "2026-04-01", "max": "2026-06-30" },
        { "id": "save", "component": "Button", "child": "save_words", "action": { "event": { "name": "save_order", "context": { "order": "A-2291", "who": { "@path": "/name" } } } } },
        text("save_words", json!("Save")),
        { "id": "send", "component": "Button", "child": "send_words", "@checks": required("/missing"), "action": { "functionCall": call("openUrl", json!({ "url": "mailto:priya@example.com" })) } },
        text("send_words", json!("Send it")),
        { "id": "tabs", "component": "Tabs", "tabs": [{ "title": "Basic", "child": "basic" }, { "title": "Team", "child": "team" }] },
        text("basic", json!("Free for one user")),
        text("team", json!("12 dollars a user")),
        { "id": "ask", "component": "Modal", "trigger": "ask_open", "content": "ask_sure" },
        { "id": "ask_open", "component": "Button", "child": "ask_words", "action": { "event": { "name": "noop" } } },
        text("ask_words", json!("Delete")),
        text("ask_sure", json!("Are you sure?")),
        { "id": "lines", "component": "List", "children": { "componentId": "line", "path": "/lines" } },
        text("line", call("formatDate", json!({ "value": { "@path": "day" }, "format": "d MMMM" }))),
    ]);
    let data = json!({ "total": 52.9, "count": 2, "name": "Ada", "news": true, "often": ["weekly"], "volume": 3, "day": "2026-05-02",
        "lines": [{ "day": "2026-03-03" }, { "day": "2026-03-04" }] });
    screen_of("basic", components, data)
}

fn workshop_screen() -> Screen {
    let components = json!([
        { "id": "root", "component": "Page", "title": "Today", "children": ["count", "jobs", "phone", "urgent", "day", "ready"] },
        { "id": "count", "component": "Fact", "label": "Waiting", "value": { "@path": "/app/waiting" } },
        { "id": "jobs", "component": "JobTable", "jobs": { "@path": "/app/jobs" }, "selected": { "@path": "/open" },
          "open": { "event": { "name": "open_job", "context": { "job": { "@path": "/open" } } } } },
        { "id": "phone", "component": "Field", "label": "Phone", "value": { "@path": "/phone" }, "kind": "phone" },
        { "id": "urgent", "component": "Switch", "label": "Urgent", "on": { "@path": "/urgent" } },
        { "id": "day", "component": "Choice", "label": "When", "chosen": { "@path": "/day" }, "options": [{ "value": "today", "label": "Today" }, { "value": "tomorrow", "label": "Tomorrow" }] },
        { "id": "ready", "component": "Command", "label": "It is ready", "does": "mark_ready",
          "run": { "event": { "name": "run", "context": { "does": "mark_ready", "job": { "@path": "/app/jobs/0/id" } } } } },
    ]);
    let jobs = json!([{ "id": "J-104", "bike": "Raleigh Pioneer", "owner": "Dana Okafor", "status": "in_work", "due": "2026-06-11", "price": 129.5 }]);
    screen_of(
        "workshop",
        components,
        json!({ "open": "J-104", "phone": "+1 555 0142", "urgent": false, "day": "tomorrow", "app": { "waiting": 4, "jobs": jobs } }),
    )
}

/// Each check in a form that holds and in forms that do not, on the same screen.
#[test]
fn each_check_holds_when_the_screen_has_it_and_fails_when_it_does_not() {
    let basic = basic_screen();
    let workshop = workshop_screen();
    let cases = [
        // Words. Markdown, capitals and the zeros of a decimal do not count.
        (&basic, json!({ "reads": "your order a-2291" }), true),
        (&basic, json!({ "reads": "Your invoice" }), false),
        (&basic, json!({ "reads": ["Your invoice", "order"] }), true),
        // A value that only a browser formats is read as it is, also inside a template and in the rows of a list.
        (&basic, json!({ "reads": "52.90" }), true),
        (&basic, json!({ "reads": "2.90" }), false),
        (&basic, json!({ "reads": "for 2 mugs" }), true),
        (&basic, json!({ "reads": "2026-03-04" }), true),
        (&basic, json!({ "reads": "2026-03-05" }), false),
        // What is behind a tab and in a dialog is on the screen.
        (&basic, json!({ "reads": "12 dollars" }), true),
        (&basic, json!({ "reads": "Are you sure" }), true),
        (&basic, json!({ "lacks": "13 dollars" }), true),
        (&basic, json!({ "lacks": "12 dollars" }), false),
        (&basic, json!({ "lacks": ["13 dollars", "sure"] }), false),
        // What a rule says when it fails counts as words on the screen.
        (&basic, json!({ "reads": "Say who you are" }), true),
        // One of several ways to draw it.
        (
            &basic,
            json!({ "either": [[{ "reads": "13 dollars" }], [{ "reads": "12 dollars" }, { "control": "tab", "called": "Team" }]] }),
            true,
        ),
        (
            &basic,
            json!({ "either": [[{ "reads": "13 dollars" }], [{ "reads": "12 dollars" }, { "control": "tab", "called": "Business" }]] }),
            false,
        ),
        // Controls, by kind and by name.
        (
            &basic,
            json!({ "control": "button", "called": "save" }),
            true,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "store" }),
            false,
        ),
        (
            &basic,
            json!({ "control": "button", "called": ["store", "save"] }),
            true,
        ),
        (
            &basic,
            json!({ "control": "field", "called": "save" }),
            false,
        ),
        (&basic, json!({ "control": "button" , "times": 3 }), true),
        (&basic, json!({ "control": "button" , "times": 4 }), false),
        (&basic, json!({ "control": "tab", "called": "Team" }), true),
        (
            &basic,
            json!({ "control": "tab", "called": "Business" }),
            false,
        ),
        (
            &basic,
            json!({ "control": "picture", "called": "https://example.com/priya.jpg" }),
            true,
        ),
        (
            &basic,
            json!({ "control": "picture", "called": "https://example.com/ada.jpg" }),
            false,
        ),
        (
            &basic,
            json!({ "control": "field", "called": "name", "value": "Ada" }),
            true,
        ),
        (
            &basic,
            json!({ "control": "field", "called": "name", "value": "Bob" }),
            false,
        ),
        (
            &basic,
            json!({ "control": "switch", "called": "news", "value": "on" }),
            true,
        ),
        (
            &basic,
            json!({ "control": "switch", "called": "news", "value": "off" }),
            false,
        ),
        (
            &basic,
            json!({ "control": "any", "called": "news", "value": "on" }),
            true,
        ),
        (&basic, json!({ "control": "any", "called": "save" }), false),
        (
            &basic,
            json!({ "control": "choice", "called": "often", "options": ["daily", "weekly"], "value": ["weekly"] }),
            true,
        ),
        (
            &basic,
            json!({ "control": "choice", "options": ["daily", "monthly"] }),
            false,
        ),
        (
            &basic,
            json!({ "control": "choice", "value": ["daily"] }),
            false,
        ),
        (
            &basic,
            json!({ "control": "choice", "value": ["daily", "weekly"] }),
            false,
        ),
        (
            &basic,
            json!({ "control": "slider", "range": [0, 10], "value": "3" }),
            true,
        ),
        (
            &basic,
            json!({ "control": "slider", "range": [1, 10] }),
            false,
        ),
        (&basic, json!({ "control": "slider", "value": "4" }), false),
        (
            &basic,
            json!({ "control": "date", "range": ["2026-04-01", "2026-06-30"], "value": "2026-05-02" }),
            true,
        ),
        (
            &basic,
            json!({ "control": "date", "range": ["2026-04-01", "2026-07-31"] }),
            false,
        ),
        // What a press sends, and whether it can be pressed.
        (
            &basic,
            json!({ "control": "button", "called": "save", "off": false, "sends": true }),
            true,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "save", "off": true }),
            false,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "send it", "off": true, "sends": true }),
            true,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "save", "sends": { "event": "save_order", "with": { "order": "A-2291", "who": "Ada" } } }),
            true,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "save", "sends": { "event": "save_order", "with": { "who": "Bob" } } }),
            false,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "save", "sends": { "event": "save_order", "with": { "what": null } } }),
            false,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "save", "sends": { "event": "store_order" } }),
            false,
        ),
        (
            &basic,
            json!({ "control": "button", "called": "send it", "sends": { "event": "save_order" } }),
            false,
        ),
        // The same on the catalog of an application.
        (&workshop, json!({ "reads": "Dana Okafor" }), true),
        (&workshop, json!({ "reads": "In work" }), true),
        (&workshop, json!({ "reads": "129.50" }), true),
        (&workshop, json!({ "reads": "29.50" }), false),
        (&workshop, json!({ "reads": "4" }), true),
        (&workshop, json!({ "lacks": "4" }), false),
        (
            &workshop,
            json!({ "control": "button", "called": "J-10", "sends": { "event": "open_job", "with": { "job": "J-104" } } }),
            true,
        ),
        (
            &workshop,
            json!({ "control": "button", "called": "J-10", "sends": { "event": "run" } }),
            false,
        ),
        (
            &workshop,
            json!({ "control": "button", "called": "ready", "sends": { "event": "run", "with": { "does": "mark_ready", "job": "J-104" } } }),
            true,
        ),
        (
            &workshop,
            json!({ "control": "button", "called": "ready", "sends": { "event": "run", "with": { "does": "mark_ready", "job": "J-105" } } }),
            false,
        ),
        (
            &workshop,
            json!({ "control": "field", "called": "phone", "value": "+1 555 0142" }),
            true,
        ),
        (
            &workshop,
            json!({ "control": "any", "called": "urgent", "value": "off" }),
            true,
        ),
        (
            &workshop,
            json!({ "control": "any", "called": "urgent", "value": "on" }),
            false,
        ),
        (
            &workshop,
            json!({ "control": "choice", "options": ["today", "tomorrow"], "value": ["tomorrow"] }),
            true,
        ),
        (
            &workshop,
            json!({ "control": "choice", "options": ["today", "next week"] }),
            false,
        ),
    ];
    for (screen, check, wanted) in &cases {
        assert_eq!(
            holds(check, screen).is_ok(),
            *wanted,
            "{check}\non a screen that reads: {}\nand has: {:#?}",
            screen.text,
            screen.controls
        );
    }
}

#[test]
fn a_valid_screen_that_shows_nothing_meets_no_check_that_asks_for_something() {
    let empty = screen_of(
        "basic",
        json!([{ "id": "root", "component": "Column", "children": [] }]),
        json!({}),
    );
    assert_eq!(empty.text, "");
    assert!(empty.controls.is_empty());
    for check in [
        json!({ "reads": "a" }),
        json!({ "control": "button" }),
        json!({ "control": "any" }),
    ] {
        assert!(holds(&check, &empty).is_err(), "{check}");
    }
    // A text that is bound to nothing is no text, and a button without words has no name.
    let blank = screen_of(
        "basic",
        json!([
            { "id": "root", "component": "Column", "children": ["words", "press"] },
            text("words", json!({ "@path": "/nothing" })),
            { "id": "press", "component": "Button", "child": "label", "action": { "event": { "name": "go" } } },
            text("label", json!({ "@path": "/nothing" })),
        ]),
        json!({}),
    );
    assert!(holds(&json!({ "reads": "nothing" }), &blank).is_err());
    assert!(holds(&json!({ "control": "button", "called": "go" }), &blank).is_err());
    assert!(holds(&json!({ "control": "button" }), &blank).is_ok());
}

/// An update cannot delete a component. What it left behind is not on the screen.
#[test]
fn a_component_that_an_update_left_behind_is_not_read() {
    let (corpus, stage) = corpus();
    let kit = corpus.kit_named("basic");
    let mut page = Validator::new(vec![kit.catalog().clone()], ValidationConfig::outgoing());
    let card =
        |children: Value| json!({ "id": "root", "component": "Column", "children": children });
    let create = json!({ "surfaceId": "s", "catalogId": kit.catalog().id(), "components": [card(json!(["name", "phone"])), text("name", json!("Ines")), text("phone", json!("+1 555 0177"))] });
    assert_eq!(
        page.check(&json!({ "version": "1.0", "createSurface": create })),
        Ok(())
    );
    let before = Screen::read(&page, "s", stage).expect("a screen");
    assert!(holds(&json!({ "reads": "+1 555 0177" }), &before).is_ok());
    let update = json!({ "surfaceId": "s", "components": [card(json!(["name"]))] });
    assert_eq!(
        page.check(&json!({ "version": "1.0", "updateComponents": update })),
        Ok(())
    );
    assert_eq!(page.complete("s"), Ok(()));
    let after = Screen::read(&page, "s", stage).expect("a screen");
    assert!(holds(&json!({ "lacks": "+1 555 0177" }), &after).is_ok());
    assert!(holds(&json!({ "reads": "Ines" }), &after).is_ok());
}

#[test]
fn words_are_compared_plain_and_a_number_is_not_found_inside_a_longer_one() {
    assert_eq!(
        plain("## Your **Total**:\n  52.90 `EUR`"),
        "your total: 52.9 eur"
    );
    assert_eq!(plain("24.00 and 4.05 and 10.0.2"), "24 and 4.05 and 10.0.2");
    let stands = |text: &str, words: &str| stands_in(&plain(text), &plain(words));
    assert!(stands("Total $52.90", "52.90"));
    assert!(stands("Total $52.9", "52.90"));
    assert!(stands("3 March 2026", "3 march"));
    assert!(!stands("13 March 2026", "3 march"));
    assert!(!stands("Total 152.90", "52.90"));
    assert!(!stands("Total 52.95", "52.9"));
    assert!(!stands("412.50 euros", "4"));
    assert!(!stands("1,234", "234"));
    assert!(stands("at 9:00", "9"));
    assert!(!stands("at 19:00", "9"));
    assert!(!stands("anything", ""));
}

fn recorded() -> &'static Vec<Value> {
    static RUNS: OnceLock<Vec<Value>> = OnceLock::new();
    RUNS.get_or_init(|| {
        RECORDINGS
            .iter()
            .flat_map(|file| runs_of(&read(file)))
            .collect()
    })
}

fn ran() -> &'static Vec<Ran<'static>> {
    static RAN: OnceLock<Vec<Ran<'static>>> = OnceLock::new();
    RAN.get_or_init(|| {
        let (corpus, stage) = corpus();
        recorded()
            .iter()
            .map(|run| replay(corpus, stage, run))
            .collect()
    })
}

#[allow(clippy::cast_precision_loss)] // a few hundred runs
fn percent(hits: usize, of: usize) -> f64 {
    100.0 * hits as f64 / of as f64
}

#[test]
fn the_recorded_answers_meet_the_bar() {
    let ran = ran();
    println!("{}", report::tables(ran, true));
    let count = |holds: &dyn Fn(&Ran<'_>) -> bool| ran.iter().filter(|ran| holds(ran)).count();
    let (runs, at_once, valid, served) = (
        ran.len(),
        count(&|ran| ran.valid_at_once()),
        count(&|ran| ran.valid()),
        count(&|ran| ran.serves()),
    );
    assert!(runs >= RUNS, "{runs} runs are too few to say anything");
    assert!(
        percent(at_once, runs) >= VALID_AT_ONCE,
        "{at_once} of {runs} first answers are valid"
    );
    assert!(
        percent(valid, runs) >= VALID_AFTER_REPAIRS,
        "{valid} of {runs} runs end in a valid answer"
    );
    assert!(
        percent(served, runs) >= EVERYTHING_OWED,
        "{served} of {runs} runs show everything that their request is owed"
    );

    // A request that no run serves has a cause that is not chance.
    let mut by: BTreeMap<&str, usize> = BTreeMap::new();
    for one in ran {
        *by.entry(one.request.id.as_str()).or_default() += usize::from(one.serves());
    }
    let (corpus, _) = corpus();
    assert_eq!(by.len(), corpus.requests.len(), "every request was asked");
    let never: Vec<&&str> = by
        .iter()
        .filter(|(_, served)| **served == 0)
        .map(|(id, _)| id)
        .collect();
    assert!(never.is_empty(), "no run serves {never:?}");

    // The README has these numbers. When one moves and the bar still holds, change it here and there.
    assert_eq!((runs, at_once, valid, served), (210, 205, 210, 210));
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

/// Rule 1. What `draw` returns is all that an application sends, so a page gets each message of it and has to take
/// every one, and after a run that ended without a valid answer it gets nothing.
#[test]
fn nothing_that_was_refused_reaches_a_page() {
    let (corpus, stage) = corpus();
    // The recording may hold no such run, so one is made here: three answers, each with a child that is not there.
    let wrong = json!({ "messages": [{ "version": "1.0", "createSurface": { "surfaceId": "main", "catalogId": corpus.kit_named("basic").catalog().id(),
        "components": [{ "id": "root", "component": "Card", "child": "nobody" }] } }] }).to_string();
    let call = json!({ "tool": [["draw_surface", wrong]], "cutOff": false, "tokensIn": 1, "tokensOut": 1, "seconds": 0 });
    let hopeless = json!({ "run": "hopeless", "request": "b01", "model": "none", "how": "draw", "told": "", "outcomes": [], "calls": [call, call, call] });
    let hopeless = replay(corpus, stage, &hopeless);
    assert_eq!(hopeless.attempts.len(), 3);
    assert!(!hopeless.valid() && !hopeless.serves());

    let mut refused = 0;
    for one in ran().iter().chain([&hopeless]) {
        let id = one.request.surface.as_str();
        let outcomes = one.attempts.iter().map(|attempt| &attempt.outcome);
        refused += outcomes
            .filter(|outcome| **outcome != Outcome::Valid)
            .count();
        if !one.valid() {
            assert!(one.sent.is_empty(), "{}", one.name);
            assert_eq!(
                held(&one.after, id),
                held(&one.before, id),
                "{}: the page is as it was",
                one.name
            );
            continue;
        }
        let mut page = one.before.clone();
        for message in &one.sent {
            assert_eq!(
                page.check(message),
                Ok(()),
                "{}: a page takes {message}",
                one.name
            );
        }
        assert_eq!(page.complete(id), Ok(()), "{}", one.name);
        assert_eq!(
            held(&page, id),
            held(&one.after, id),
            "{}: the page has the screen that was judged",
            one.name
        );
        assert!(
            page.surface(id)
                .is_some_and(|surface| surface.component("root").is_some()),
            "{}",
            one.name
        );
    }
    assert!(refused >= 3);
}

/// The text that a recording answers is the text of today, or the recording says nothing about today's.
#[test]
fn the_models_were_told_what_they_are_told_now() {
    let (corpus, _) = corpus();
    let record = json_of("evals/agent-ui/recording/told.json");
    let then = record["told"]
        .as_str()
        .expect("the name of the text that was recorded");
    for run in recorded() {
        assert_eq!(
            run["told"], then,
            "{}: recorded with another text than the rest",
            run["run"]
        );
    }
    let now = told_in_all(corpus);
    let accepted = record["accepted"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|accepted| {
            accepted["told"] == now.as_str()
                && accepted["reason"]
                    .as_str()
                    .is_some_and(|reason| reason.split_whitespace().count() >= 3)
        });
    assert!(
        now == then || accepted,
        "What a model is told has changed since the answers were recorded: the system text, the tool, a request, or what the kit says about a surface. \
         It is {now} now and was {then}. Record again: evals/agent-ui/README.md, \"Recording again\". \
         If only the wording changed, add {{\"told\": \"{now}\", \"reason\": \"...\"}} to \"accepted\" in evals/agent-ui/recording/told.json."
    );
}

/// A model whose first answer arrives in pieces, and whose repairs are whole.
struct InPieces {
    first: Mutex<VecDeque<Piece>>,
    repairs: Recorded,
}

#[derive(Debug, PartialEq)]
struct Lost;

struct Pieces(VecDeque<Piece>);

impl ReplyParts for Pieces {
    type Error = Lost;

    async fn next(&mut self) -> Result<Piece, Lost> {
        self.0.pop_front().ok_or(Lost)
    }
}

impl Provider for InPieces {
    type Error = Lost;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, Lost> {
        self.repairs.answer(request).await.map_err(|_| Lost)
    }
}

impl StreamingProvider for InPieces {
    type Parts = Pieces;

    async fn stream(&self, _: &ModelRequest<'_>) -> Result<Pieces, Lost> {
        Ok(Pieces(std::mem::take(
            &mut *self.first.lock().expect("no test panics with it"),
        )))
    }
}

/// xorshift64: the same places in every run of the test.
struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        usize::try_from(self.0 % limit.max(1) as u64).expect("below a usize")
    }
}

/// The recorded answers through `stream`, the first one cut at random places: the loop judges them as `draw` does
/// and the page ends with the same surface.
#[test]
fn the_same_answers_in_random_pieces_end_in_the_same_surface() {
    let (corpus, _) = corpus();
    let mut random = Random(0x0515_2026_1225);
    let (mut streams, mut early) = (0, 0);
    for (run, whole) in recorded().iter().zip(ran()) {
        let request = whole.request;
        let id = request.surface.as_str();
        // Few large pieces, then many small ones.
        for count in [4, 60] {
            let mut answers = VecDeque::from(replies(run));
            let first = answers.pop_front().expect("a first answer");
            let mut pieces = VecDeque::new();
            for call in &first.calls {
                pieces.push_back(Piece::Call {
                    name: call.name.clone(),
                });
                let bytes = call.arguments.as_bytes();
                let mut cuts: Vec<usize> =
                    (0..count).map(|_| random.below(bytes.len() + 1)).collect();
                cuts.push(bytes.len());
                cuts.sort_unstable();
                let mut from = 0;
                for end in cuts {
                    pieces.push_back(Piece::Arguments(bytes[from..end].to_vec()));
                    from = end;
                }
            }
            pieces.push_back(Piece::End {
                cut_off: first.cut_off,
                usage: first.usage,
            });
            let model = InPieces {
                first: Mutex::new(pieces),
                repairs: Recorded::new(answers),
            };
            let (mut record, mut page) = (whole.before.clone(), whole.before.clone());
            let mut attempts = Vec::new();
            let drawing = corpus.drawing(request);
            let mut given = 0;
            let result = {
                let mut stream = corpus.kit(request).streaming.stream(
                    &model,
                    &mut record,
                    &drawing,
                    &mut attempts,
                );
                loop {
                    match now(stream.next()) {
                        Ok(Some(messages)) => {
                            for message in &messages {
                                assert_eq!(
                                    page.check(message),
                                    Ok(()),
                                    "{}: the page takes {message}",
                                    whole.name
                                );
                            }
                            given += 1;
                        }
                        Ok(None) => break Ok(()),
                        Err(error) => break Err(error),
                    }
                }
            };
            let name = &whole.name;
            assert_eq!(result.is_ok(), whole.valid(), "{name} in {count} pieces");
            let outcomes = |attempts: &[forma_a2ui::agent::Attempt]| {
                attempts
                    .iter()
                    .map(|attempt| word(&attempt.outcome))
                    .collect::<Vec<_>>()
            };
            assert_eq!(
                outcomes(&attempts),
                outcomes(&whole.attempts),
                "{name} in {count} pieces"
            );
            assert_eq!(
                held(&record, id),
                held(&whole.after, id),
                "{name} in {count} pieces: the surface"
            );
            assert_eq!(
                held(&page, id),
                held(&whole.after, id),
                "{name} in {count} pieces: what the page was sent"
            );
            streams += 1;
            early += usize::from(given > 1);
        }
    }
    println!("{streams} streams, {early} of them gave something before the end");
    assert_eq!(streams, 2 * recorded().len());
    assert!(early > streams / 2);
}
