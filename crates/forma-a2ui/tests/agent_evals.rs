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

use std::sync::OnceLock;

use forma_a2ui::{ValidationConfig, Validator};
use serde_json::{json, Value};

use corpus::Corpus;
use owed::{holds, plain, stands_in};
use screen::{Screen, Stage};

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
    let kit = if catalog == "basic" { &corpus.basic } else { &corpus.workshop };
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
    let children = ["title", "sum", "photo", "name", "news", "often", "volume", "when", "save", "send", "tabs", "ask", "lines"];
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
    screen_of("workshop", components, json!({ "open": "J-104", "phone": "+1 555 0142", "urgent": false, "day": "tomorrow", "app": { "waiting": 4, "jobs": jobs } }))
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
        (&basic, json!({ "either": [[{ "reads": "13 dollars" }], [{ "reads": "12 dollars" }, { "control": "tab", "called": "Team" }]] }), true),
        (&basic, json!({ "either": [[{ "reads": "13 dollars" }], [{ "reads": "12 dollars" }, { "control": "tab", "called": "Business" }]] }), false),
        // Controls, by kind and by name.
        (&basic, json!({ "control": "button", "called": "save" }), true),
        (&basic, json!({ "control": "button", "called": "store" }), false),
        (&basic, json!({ "control": "button", "called": ["store", "save"] }), true),
        (&basic, json!({ "control": "field", "called": "save" }), false),
        (&basic, json!({ "control": "button" , "times": 3 }), true),
        (&basic, json!({ "control": "button" , "times": 4 }), false),
        (&basic, json!({ "control": "tab", "called": "Team" }), true),
        (&basic, json!({ "control": "tab", "called": "Business" }), false),
        (&basic, json!({ "control": "picture", "called": "https://example.com/priya.jpg" }), true),
        (&basic, json!({ "control": "picture", "called": "https://example.com/ada.jpg" }), false),
        (&basic, json!({ "control": "field", "called": "name", "value": "Ada" }), true),
        (&basic, json!({ "control": "field", "called": "name", "value": "Bob" }), false),
        (&basic, json!({ "control": "switch", "called": "news", "value": "on" }), true),
        (&basic, json!({ "control": "switch", "called": "news", "value": "off" }), false),
        (&basic, json!({ "control": "any", "called": "news", "value": "on" }), true),
        (&basic, json!({ "control": "any", "called": "save" }), false),
        (&basic, json!({ "control": "choice", "called": "often", "options": ["daily", "weekly"], "value": ["weekly"] }), true),
        (&basic, json!({ "control": "choice", "options": ["daily", "monthly"] }), false),
        (&basic, json!({ "control": "choice", "value": ["daily"] }), false),
        (&basic, json!({ "control": "choice", "value": ["daily", "weekly"] }), false),
        (&basic, json!({ "control": "slider", "range": [0, 10], "value": "3" }), true),
        (&basic, json!({ "control": "slider", "range": [1, 10] }), false),
        (&basic, json!({ "control": "slider", "value": "4" }), false),
        (&basic, json!({ "control": "date", "range": ["2026-04-01", "2026-06-30"], "value": "2026-05-02" }), true),
        (&basic, json!({ "control": "date", "range": ["2026-04-01", "2026-07-31"] }), false),
        // What a press sends, and whether it can be pressed.
        (&basic, json!({ "control": "button", "called": "save", "off": false, "sends": true }), true),
        (&basic, json!({ "control": "button", "called": "save", "off": true }), false),
        (&basic, json!({ "control": "button", "called": "send it", "off": true, "sends": true }), true),
        (&basic, json!({ "control": "button", "called": "save", "sends": { "event": "save_order", "with": { "order": "A-2291", "who": "Ada" } } }), true),
        (&basic, json!({ "control": "button", "called": "save", "sends": { "event": "save_order", "with": { "who": "Bob" } } }), false),
        (&basic, json!({ "control": "button", "called": "save", "sends": { "event": "save_order", "with": { "what": null } } }), false),
        (&basic, json!({ "control": "button", "called": "save", "sends": { "event": "store_order" } }), false),
        (&basic, json!({ "control": "button", "called": "send it", "sends": { "event": "save_order" } }), false),
        // The same on the catalog of an application.
        (&workshop, json!({ "reads": "Dana Okafor" }), true),
        (&workshop, json!({ "reads": "In work" }), true),
        (&workshop, json!({ "reads": "129.50" }), true),
        (&workshop, json!({ "reads": "29.50" }), false),
        (&workshop, json!({ "reads": "4" }), true),
        (&workshop, json!({ "lacks": "4" }), false),
        (&workshop, json!({ "control": "button", "called": "J-10", "sends": { "event": "open_job", "with": { "job": "J-104" } } }), true),
        (&workshop, json!({ "control": "button", "called": "J-10", "sends": { "event": "run" } }), false),
        (&workshop, json!({ "control": "button", "called": "ready", "sends": { "event": "run", "with": { "does": "mark_ready", "job": "J-104" } } }), true),
        (&workshop, json!({ "control": "button", "called": "ready", "sends": { "event": "run", "with": { "does": "mark_ready", "job": "J-105" } } }), false),
        (&workshop, json!({ "control": "field", "called": "phone", "value": "+1 555 0142" }), true),
        (&workshop, json!({ "control": "any", "called": "urgent", "value": "off" }), true),
        (&workshop, json!({ "control": "any", "called": "urgent", "value": "on" }), false),
        (&workshop, json!({ "control": "choice", "options": ["today", "tomorrow"], "value": ["tomorrow"] }), true),
        (&workshop, json!({ "control": "choice", "options": ["today", "next week"] }), false),
    ];
    for (screen, check, wanted) in &cases {
        assert_eq!(holds(check, screen).is_ok(), *wanted, "{check}\non a screen that reads: {}\nand has: {:#?}", screen.text, screen.controls);
    }
}

#[test]
fn a_valid_screen_that_shows_nothing_meets_no_check_that_asks_for_something() {
    let empty = screen_of("basic", json!([{ "id": "root", "component": "Column", "children": [] }]), json!({}));
    assert_eq!(empty.text, "");
    assert!(empty.controls.is_empty());
    for check in [json!({ "reads": "a" }), json!({ "control": "button" }), json!({ "control": "any" })] {
        assert!(holds(&check, &empty).is_err(), "{check}");
    }
    // A text that is bound to nothing is no text, and a button without words has no name.
    let blank = screen_of("basic", json!([
        { "id": "root", "component": "Column", "children": ["words", "press"] },
        text("words", json!({ "@path": "/nothing" })),
        { "id": "press", "component": "Button", "child": "label", "action": { "event": { "name": "go" } } },
        text("label", json!({ "@path": "/nothing" })),
    ]), json!({}));
    assert!(holds(&json!({ "reads": "nothing" }), &blank).is_err());
    assert!(holds(&json!({ "control": "button", "called": "go" }), &blank).is_err());
    assert!(holds(&json!({ "control": "button" }), &blank).is_ok());
}

#[test]
fn words_are_compared_plain_and_a_number_is_not_found_inside_a_longer_one() {
    assert_eq!(plain("## Your **Total**:\n  52.90 `EUR`"), "your total: 52.9 eur");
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
