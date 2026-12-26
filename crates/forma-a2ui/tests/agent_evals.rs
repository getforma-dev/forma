//! Gate G6: the answers that models gave to the requests of `evals/agent-ui`, recorded once, go through the
//! kit, and the result is held to the bar. `evals/agent-ui/README.md` has the method and the numbers.
#![allow(clippy::print_stdout)] // the counts are part of the report

#[path = "../../../evals/agent-ui/src/corpus.rs"]
#[allow(unreachable_pub, dead_code)]
mod corpus;
#[path = "../../../evals/agent-ui/src/format.rs"]
#[allow(unreachable_pub, dead_code)]
mod format;
#[path = "../../../evals/agent-ui/src/open.rs"]
#[allow(unreachable_pub, dead_code)]
mod open;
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
use replay::{
    asked, now, repairs_in_all, replay, replies, runs_of, told_in_all, waited, word, Ran,
};
use screen::{Screen, Stage};

/// The final round: the requests that were open while the instructions were worked on, and the ones held back.
const RECORDINGS: [&str; 2] = [
    "evals/agent-ui/recording/open.jsonl",
    "evals/agent-ui/recording/held.jsonl",
];

/// Runs of the kit as it was before the tool was flat, made on the day of the final round, with the seconds and
/// the verdict of each call. Their answers are of a kit that is gone, so only their time is read.
const BEFORE: &str = "evals/agent-ui/recording/before.jsonl";

/// The open requests once more, with every setting of every component in the schema of the tool.
const WHOLE_SCHEMA: &str = "evals/agent-ui/recording/whole-schema.jsonl";

/// The bar of gate G6, in percent of the runs. `evals/agent-ui/README.md` has the reasons.
const VALID_AT_ONCE: f64 = 95.0;
const VALID_AFTER_REPAIRS: f64 = 98.0;
const EVERYTHING_OWED: f64 = 90.0;
const RUNS: usize = 200;
/// How much longer than before the mean time until a valid screen may be, for each model by itself.
const SLOWER: f64 = 1.1;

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
        // A value that only a browser formats is read as a page writes it, also inside a template and in the rows of
        // a list.
        (&basic, json!({ "reads": "52.90" }), true),
        (&basic, json!({ "reads": "€52.90" }), true),
        (&basic, json!({ "reads": "$52.90" }), false),
        (&basic, json!({ "reads": "2.90" }), false),
        (&basic, json!({ "reads": "for 2 mugs" }), true),
        (&basic, json!({ "reads": "4 March" }), true),
        (&basic, json!({ "reads": "2026-03-04" }), false),
        (&basic, json!({ "reads": "5 March" }), false),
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

/// A page in English writes these texts: `scripts/agent-ui-evals.test.mjs` asks it. The reader writes the same.
#[test]
fn a_value_that_only_a_browser_formats_is_read_as_a_page_writes_it() {
    let formats = json_of("evals/agent-ui/formats.json");
    let texts = formats["texts"].as_array().expect("a list");
    assert!(texts.len() > 30);
    for pair in texts {
        let screen = screen_of(
            "basic",
            json!([{ "id": "root", "component": "Column", "children": ["words"] }, text("words", pair[0].clone())]),
            formats["data"].clone(),
        );
        let wanted = pair[1].as_str().unwrap_or_default();
        assert_eq!(
            screen.text.replace('\u{a0}', " ").trim(),
            wanted,
            "{}",
            pair[0]
        );
    }
}

/// The components of a screen of the Basic Catalog, with these below its root.
fn column(children: Value, mut more: Vec<Value>) -> Value {
    more.insert(
        0,
        json!({ "id": "root", "component": "Column", "children": children }),
    );
    Value::Array(more)
}

/// Valid answers that say what was asked for where nobody reads it, or have buttons that do nothing. None serves its
/// request, and beside each is the same screen as it should be, which does.
#[test]
fn a_valid_screen_that_hides_what_is_owed_or_whose_buttons_do_nothing_serves_nothing() {
    let owed = |id: &str, screen: &Screen| owed::missing(&corpus().0.request(id).owed, screen);
    let button = |id: &str, words: &str, action: Value| {
        let label = format!("{id}_words");
        [
            json!({ "id": id, "component": "Button", "child": label, "action": action }),
            text(&label, json!(words)),
        ]
    };
    let event =
        |name: &str, context: Value| json!({ "event": { "name": name, "context": context } });

    // The weather, only in the sentence of a rule. It is read when the rule fails now or when a person can break it.
    let facts = "Lisbon, 18 degrees and cloudy, feels like 16, wind 22 km/h, humidity 71%. Tomorrow 21 and sunny.";
    let weather = |rule: Value, data: Value| {
        let [mut refresh, words] = button("refresh", "Refresh", event("refresh", json!({})));
        refresh["@checks"] = json!([{ "condition": rule, "message": facts }]);
        let field = json!({ "id": "city", "component": "TextField", "label": "City", "value": { "@path": "/city" } });
        let more = vec![text("title", json!("Weather")), field, refresh, words];
        screen_of(
            "basic",
            column(json!(["title", "city", "refresh"]), more),
            data,
        )
    };
    let required = |value: Value| call("required", json!({ "value": value }));
    let filled = json!({ "city": "Porto", "other": "x" });
    let never = [
        required(json!("x")),
        required(json!({ "@path": "/other" })),
        required(call("formatString", json!({ "value": "${/other}" }))),
    ];
    for rule in never {
        let missing = owed("b02", &weather(rule.clone(), filled.clone()));
        assert_eq!(missing.len(), 9, "{rule}: {missing:?}");
    }
    let breaks = [
        required(json!({ "@path": "/city" })),
        required(call("formatString", json!({ "value": "${/city}" }))),
        required(json!({ "@path": "/nothing" })),
    ];
    for rule in breaks {
        let missing = owed("b02", &weather(rule.clone(), filled.clone()));
        assert!(missing.is_empty(), "{rule}: {missing:?}");
    }

    // The weather in the form of a plural that a page does not write.
    let plural = |value: Value| {
        let words = call(
            "pluralize",
            json!({ "value": value, "one": "nothing", "other": facts }),
        );
        let data = json!({ "days": [{ "count": 1 }], "many": 2 });
        let list = json!({ "id": "list", "component": "List", "children": { "componentId": "day", "path": "/days" } });
        let more = vec![list, text("day", words)];
        screen_of("basic", column(json!(["list"]), more), data)
    };
    for one in [json!(1), json!({ "@path": "count" })] {
        assert_eq!(owed("b02", &plural(one)).len(), 9);
    }
    assert!(owed("b02", &plural(json!({ "@path": "/many" }))).is_empty());

    // The expenses: with what a date and an amount look like, whether it asks first, and what the last press sends.
    let expenses = |pattern: &str, money: Value, asks: &str, action: Value| {
        let mut amount = money.clone();
        amount["value"] = json!({ "@path": "amount" });
        let mut total = money;
        total["value"] = json!({ "@path": "/total" });
        let date = call(
            "formatDate",
            json!({ "value": { "@path": "date" }, "format": pattern }),
        );
        let mut more = vec![
            json!({ "id": "lines", "component": "List", "children": { "componentId": "line", "path": "/lines" } }),
            json!({ "id": "line", "component": "Row", "children": ["date", "what", "amount", "dialog"] }),
            text("date", date),
            text("what", json!({ "@path": "what" })),
            text("amount", call("formatCurrency", amount)),
            json!({ "id": "dialog", "component": "Modal", "trigger": "ask", "content": "sure" }),
            json!({ "id": "sure", "component": "Column", "children": ["asks", "yes"] }),
            text("asks", json!(asks)),
            text("total", call("formatCurrency", total)),
        ];
        more.extend(button("ask", "Delete", event("noop", json!({}))));
        more.extend(button("yes", "Delete", action));
        let line = |id: &str, date: &str, what: &str, amount: f64| json!({ "id": id, "date": date, "what": what, "amount": amount });
        let lines = json!([
            line("e1", "2026-03-03", "Train to Boston", 84.5),
            line("e2", "2026-03-04", "Hotel, two nights", 412.0),
            line("e3", "2026-03-06", "Dinner with client", 137.25)
        ]);
        let data = json!({ "lines": lines, "total": 633.75 });
        owed(
            "b08",
            &screen_of("basic", column(json!(["lines", "total"]), more), data),
        )
    };
    let dollars = json!({ "currency": "USD" });
    let delete = event("delete", json!({ "id": { "@path": "id" } }));
    let good = expenses(
        "d MMMM yyyy",
        dollars.clone(),
        "Are you sure?",
        delete.clone(),
    );
    assert!(good.is_empty(), "{good:?}");
    let euros = json!({ "currency": "EUR", "decimals": 0 });
    let whole = json!({ "currency": "USD", "decimals": 0 });
    let noop = event("noop", json!({}));
    let bad = [
        ("yyyy", &dollars, "Are you sure?", &delete, 3),
        ("yyyy-MM-dd", &dollars, "Are you sure?", &delete, 3),
        ("d MMMM", &euros, "Are you sure?", &delete, 4),
        // 412 dollars is whole.
        ("d MMMM", &whole, "Are you sure?", &delete, 3),
        ("d MMMM", &dollars, "?", &delete, 1),
        // Three presses that send the same do not say which line goes.
        ("d MMMM", &dollars, "Are you sure?", &noop, 1),
        ("yyyy", &euros, "?", &noop, 9),
    ];
    for (pattern, money, asks, action, count) in bad {
        let missing = expenses(pattern, money.clone(), asks, action.clone());
        assert_eq!(
            missing.len(),
            count,
            "{pattern} {money} {asks} {action}: {missing:?}"
        );
    }

    // The card with a button whose press does nothing.
    let card = |action: Value| {
        let mut more = vec![
            text(
                "words",
                json!("Priya Raman, product designer at Northwind, priya@example.com, +1 555 0134"),
            ),
            json!({ "id": "photo", "component": "Image", "url": "https://example.com/priya.jpg" }),
        ];
        more.extend(button("email", "Email her", action));
        screen_of(
            "basic",
            column(json!(["words", "photo", "email"]), more),
            json!({ "to": "https://example.com/mail" }),
        )
    };
    let function = |name: &str, arguments: Value| json!({ "functionCall": call(name, arguments) });
    let open = |url: Value| function("openUrl", json!({ "url": url }));
    let dead = [
        function(
            "formatString",
            json!({ "value": "mailto:priya@example.com" }),
        ),
        function("required", json!({ "value": "priya@example.com" })),
        open(json!("tel:*21*15550134%23")),
        open(json!("mailto:priya@example.com?attach=/etc/passwd")),
        open(json!("https://priya@example.com/")),
        open(json!({ "@path": "/nowhere" })),
    ];
    for action in dead {
        let missing = owed("b01", &card(action.clone()));
        assert_eq!(missing.len(), 1, "{action}: {missing:?}");
        assert!(missing[0].contains("button"), "{action}: {missing:?}");
    }
    let live = [
        event("email", json!({})),
        open(json!({ "@path": "/to" })),
        open(json!("https://example.com/mail")),
        open(json!("mailto:priya@example.com?subject=Hello")),
        open(json!("tel:+15550134")),
    ];
    for action in live {
        let missing = owed("b01", &card(action.clone()));
        assert!(missing.is_empty(), "{action}: {missing:?}");
    }
}

/// `packages/a2ui/tests/functions/open-url.test.ts` holds the page to the same table.
#[test]
fn a_press_opens_the_addresses_that_a_page_opens_and_no_other() {
    let table = json_of("evals/agent-ui/addresses.json");
    let list = |name: &str| table[name].as_array().expect("a list").clone();
    let written = table["writtenAnew"].as_object().expect("each e-mail");
    let mails = written
        .iter()
        .flat_map(|(from, to)| [json!(from), to.clone()]);
    let opened: Vec<Value> = mails.chain(list("asWritten")).collect();
    let refused = list("refused");
    assert!(opened.len() > 50 && refused.len() > 50);
    for (addresses, is_opened) in [(opened, true), (refused, false)] {
        for address in addresses {
            let address = address.as_str().expect("text");
            assert_eq!(screen::opens(address), is_opened, "{address:?}");
        }
    }
}

/// Each row of a list has its own values, number, rules and press, also in a list of a list and behind a dialog.
#[test]
fn a_row_of_a_list_is_read_with_its_own_values() {
    let write = |template: &str| call("formatString", json!({ "value": template }));
    let filled = call("required", json!({ "value": { "@path": "note" } }));
    let list = |id: &str, row: &str, path: &str| json!({ "id": id, "component": "List", "children": { "componentId": row, "path": path } });
    let more = vec![
        list("days", "day", "/days"),
        json!({ "id": "day", "component": "Column", "children": ["name", "songs"] }),
        text("name", write("${@index(offset: 1)}. ${name}, ${pluralize(value: count, one: 'a song', other: 'songs')}")),
        list("songs", "song", "songs"),
        json!({ "id": "song", "component": "Row", "children": ["title", "note", "dialog"] }),
        text("title", json!({ "@path": "" })),
        json!({ "id": "note", "component": "TextField", "label": write("Note ${@index()}"), "value": { "@path": "/note" },
            "@checks": [{ "condition": filled, "message": "Never empty" }] }),
        json!({ "id": "dialog", "component": "Modal", "trigger": "play", "content": "sure" }),
        json!({ "id": "play", "component": "Button", "child": "play_words", "action": { "event": { "name": "play", "context": { "song": { "@path": "" } } } } }),
        text("play_words", json!("Play")),
        text("sure", write("Play ${.}?")),
    ];
    let data = json!({ "note": "x", "days": [
        { "name": "Monday", "count": 1, "songs": ["Undertow"] },
        { "name": "Friday", "count": 2, "songs": ["Northbound", "Paper Boats"] }
    ] });
    let screen = screen_of("basic", column(json!(["days"]), more), data);
    let holds = |check: Value| holds(&check, &screen).is_ok();
    assert!(holds(json!({ "reads": "1. Monday, a song Undertow" })));
    assert!(holds(json!({ "reads": "2. Friday, songs Northbound" })));
    assert!(holds(json!({ "reads": "Play Paper Boats?" })));
    // `note` in a row is no path that the field writes, and nothing is there: the rule fails now.
    assert!(holds(json!({ "reads": "Never empty" })));
    assert!(holds(
        json!({ "control": "field", "called": "Note 1", "value": "x" })
    ));
    let plays = |times: u64| json!({ "control": "button", "called": "play", "times": times, "apart": true, "sends": { "event": "play" } });
    assert!(holds(plays(3)));
    assert!(!holds(plays(4)));
    let one = json!({ "control": "button", "sends": { "event": "play", "with": { "song": "Paper Boats" } } });
    assert!(holds(one));
}

/// The counts of the day under their own labels, and under those of one another.
#[test]
fn a_figure_under_the_wrong_label_is_not_what_is_owed() {
    let day = |facts: [(&str, &str); 5]| {
        let ids = ["a", "b", "c", "d", "e"];
        let mut components =
            vec![json!({ "id": "root", "component": "Page", "title": "Today", "children": ids })];
        let facts = ids.iter().zip(facts);
        components.extend(facts.map(
            |(id, (label, value))| json!({ "id": id, "component": "Fact", "label": label, "value": value }),
        ));
        let screen = screen_of("workshop", Value::Array(components), json!({}));
        owed::missing(&corpus().0.request("w02").owed, &screen)
    };
    let takings = ("Takings", "412.50");
    let right = [
        ("Waiting", "4"),
        ("In work", "3"),
        ("Ready", "2"),
        ("Late", "1"),
        takings,
    ];
    assert_eq!(day(right), Vec::<String>::new());
    let wrong = [
        ("Waiting", "2"),
        ("In work", "4"),
        ("Ready", "3"),
        ("Late", "0"),
        takings,
    ];
    assert_eq!(day(wrong).len(), 4);
    let swapped = [
        ("Waiting", "4"),
        ("In work", "2"),
        ("Ready", "3"),
        ("Late", "1"),
        takings,
    ];
    assert_eq!(day(swapped).len(), 2);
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
    assert_eq!((runs, at_once, valid, served), (200, 197, 200, 199));
}

/// Rule 6. The same requests, each for the same model and asked the same way, by the kit as it was before the tool
/// was flat and by the kit of today. Nobody waits longer for a valid screen than before, by more than a tenth,
/// whichever model draws.
///
/// Both kits recorded the requests that were held back side by side. Of the open ones most were recorded by the new
/// kit when the old one was done, so the held-back ones are held to the bar by themselves too.
#[test]
fn nobody_waits_longer_for_a_valid_screen_than_before_the_tool_was_flat() {
    let all = runs_of(&read(BEFORE));
    let side_by_side = all.iter().filter(|run| {
        let request = run["request"].as_str().expect("a request");
        corpus().0.request(request).held
    });
    let side_by_side: Vec<Value> = side_by_side.cloned().collect();
    // The README has these numbers: each model, its runs, its seconds before, and now.
    assert_eq!(
        waits_before_and_now(&all),
        [
            "claude-haiku-5-5 30 8.1 7.6",
            "claude-opus-5-6 30 9.9 7.4",
            "claude-sonnet-5-6 30 6.9 5.6"
        ]
    );
    assert_eq!(
        waits_before_and_now(&side_by_side),
        [
            "claude-haiku-5-5 10 7.1 6.9",
            "claude-opus-5-6 10 8.6 6.8",
            "claude-sonnet-5-6 10 5.6 4.8"
        ]
    );
}

/// The mean seconds until a valid screen of each model, in these runs of before and in their runs of the final
/// round. Fails when a model takes longer than the bar allows.
fn waits_before_and_now(before: &[Value]) -> Vec<String> {
    let name = |run: &Value| run["run"].as_str().expect("a name").to_owned();
    let names: Vec<String> = before.iter().map(name).collect();
    let today = ran().iter().filter(|ran| names.contains(&ran.name));
    let today: Vec<(String, Option<f64>)> = today
        .map(|ran| (ran.model.clone(), ran.seconds_to_a_screen()))
        .collect();
    assert_eq!(
        today.len(),
        names.len(),
        "each run of before has its run of today"
    );
    let before: Vec<(String, Option<f64>)> = before.iter().map(waited).collect();
    println!(
        "Seconds until a valid screen, before:\n\n{}\nAnd now, for the same requests:\n\n{}",
        report::waits(&before),
        report::waits(&today)
    );
    let mean = |runs: &[(String, Option<f64>)], model: &str| {
        let of_model = runs.iter().filter(|(of, _)| of == model);
        let waits: Vec<f64> = of_model.filter_map(|(_, seconds)| *seconds).collect();
        (waits.len(), report::spread(waits).0)
    };
    let mut models: Vec<&str> = before.iter().map(|(model, _)| model.as_str()).collect();
    models.sort_unstable();
    models.dedup();
    assert_eq!(models.len(), 3);
    let mut means = Vec::new();
    for model in models {
        let ((runs, was), (_, is)) = (mean(&before, model), mean(&today, model));
        assert!(
            is <= SLOWER * was,
            "{model}: {is:.1} seconds until a valid screen, and {was:.1} before"
        );
        means.push(format!("{model} {runs} {was:.1} {is:.1}"));
    }
    means
}

/// With every setting of every component written into the schema of the tool, the same requests were answered no
/// better. So a kit offers the schema that names the components, and the whole one is one call away.
#[test]
fn the_schema_that_names_the_components_is_as_valid_as_the_whole_one() {
    let whole_corpus = Corpus::load().whole_schema();
    let whole_stage = Stage::new(&whole_corpus);
    let recorded = runs_of(&read(WHOLE_SCHEMA));
    let told = told_in_all(&whole_corpus);
    let whole: Vec<Ran<'_>> = recorded
        .iter()
        .map(|run| {
            assert_eq!(
                run["told"],
                told.as_str(),
                "{}: the whole schema of today",
                run["run"]
            );
            replay(&whole_corpus, &whole_stage, run)
        })
        .collect();
    // The runs of the final round for the same requests, models and ways to ask.
    let short: Vec<&Ran<'_>> = ran()
        .iter()
        .filter(|ran| whole.iter().any(|other| other.name == ran.name))
        .collect();
    let counts = |runs: &[&Ran<'_>]| {
        let count = |holds: &dyn Fn(&Ran<'_>) -> bool| runs.iter().filter(|ran| holds(ran)).count();
        (
            runs.len(),
            count(&|ran| ran.valid_at_once()),
            count(&|ran| ran.valid()),
            count(&|ran| ran.serves()),
        )
    };
    let whole: Vec<&Ran<'_>> = whole.iter().collect();
    println!("whole {:?}, short {:?}", counts(&whole), counts(&short));
    assert!(whole.len() >= 100);
    // The README has these numbers: runs, first answers valid, valid after the repairs, everything owed.
    assert_eq!(counts(&whole), (105, 103, 105, 103));
    assert_eq!(counts(&short), (105, 103, 105, 104));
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
    let wrong = json!({ "components": [{ "id": "root", "component": "Card", "child": "nobody" }] })
        .to_string();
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
    for run in recorded() {
        assert_eq!(
            run["told"], record["told"],
            "{}: recorded with another text than the rest",
            run["run"]
        );
    }
    let repaired = recorded().iter().map(|run| asked(corpus, run).1.len() - 1);
    assert_eq!(repaired.sum::<usize>(), 3, "the README names these repairs");
    let names = |record: &Value| [record["told"].clone(), record["repairs"].clone()];
    let now = [
        json!(told_in_all(corpus)),
        json!(repairs_in_all(corpus, recorded())),
    ];
    let mut accepted = record["accepted"].as_array().into_iter().flatten();
    let accepted = accepted.any(|accepted| {
        let reason = accepted["reason"].as_str().unwrap_or_default();
        names(accepted) == now && reason.split_whitespace().count() >= 3
    });
    let then = names(&record);
    let [told, repairs] = &now;
    assert!(
        now == then || accepted,
        "What a model is told has changed since the answers were recorded. `told` is the first call: the system text, the tool, a request, or what the kit says about a surface. \
         `repairs` is what it hears about a wrong answer. They are {told} and {repairs} now, and were {} and {}. Record again: evals/agent-ui/README.md, \"Recording again\". \
         If only the wording changed, add {{\"told\": {told}, \"repairs\": {repairs}, \"reason\": \"...\"}} to \"accepted\" in evals/agent-ui/recording/told.json.",
        then[0],
        then[1]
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
