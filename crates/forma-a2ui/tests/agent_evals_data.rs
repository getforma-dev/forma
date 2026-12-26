//! A model draws with two catalogs in one screen: the requests of `evals/agent-ui/requests-data.json`, what each is
//! owed, and the recorded answers held to the bar of gate G6 without its rule about seconds.
//! `evals/agent-ui/README.md` has the method and the numbers.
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

use std::collections::BTreeMap;
use std::sync::OnceLock;

use forma_a2ui::agent::{Message, Outcome, Recorded, Reply, ToolCall};
use serde_json::{json, Value};

use corpus::{json_of, read, root, Corpus, DATA_REQUESTS};
use owed::{holds, missing};
use replay::{
    asked, held, in_pieces, now, paint, repairs_in_all, replay, runs_of, told_in_all, Ran, Random,
};
use screen::{Screen, Stage};

/// The round with the text that ships: the requests that were open during the search, and the ones held back.
const RECORDINGS: [&str; 2] = [
    "evals/agent-ui/recording/data-open.jsonl",
    "evals/agent-ui/recording/data-held.jsonl",
];

/// The last round of the search, on two of the open requests. Its text was the one that ships, so its first answers
/// count for the second rule of the bar.
const SEARCH: &str = "evals/agent-ui/recording/data-search.jsonl";

/// The bar of gate G6 without its rule about seconds, in percent of the runs, on at least so many runs.
const VALID_AT_ONCE: f64 = 95.0;
const VALID_AFTER_REPAIRS: f64 = 98.0;
const EVERYTHING_OWED: f64 = 90.0;
const RUNS: usize = 100;

fn corpus() -> &'static (Corpus, Stage) {
    static CORPUS: OnceLock<(Corpus, Stage)> = OnceLock::new();
    CORPUS.get_or_init(|| {
        let corpus = Corpus::with(&root().join(DATA_REQUESTS), Vec::new());
        let stage = Stage::new(&corpus);
        (corpus, stage)
    })
}

fn reply(arguments: &Value) -> Reply {
    let call = ToolCall {
        name: "draw_surface".to_owned(),
        arguments: arguments.to_string(),
    };
    Reply {
        calls: vec![call],
        ..Reply::default()
    }
}

/// The screen that a request has after the kit drew this answer to it, as a person finds it.
fn screen_after(id: &str, answer: &Value) -> Screen {
    let (corpus, stage) = corpus();
    let request = corpus.request(id);
    let mut page = corpus.page(request);
    let model = Recorded::new([reply(answer)]);
    let kit = &corpus.kit(request).whole;
    let drawn = now(kit.draw(&model, &mut page, &corpus.drawing(request), &mut Vec::new()));
    assert!(drawn.is_ok(), "{id}: {drawn:?}");
    Screen::read(&page, &request.surface, stage).unwrap_or_else(|why| panic!("{id}: {why}"))
}

fn text(id: &str, words: &str) -> Value {
    json!({ "id": id, "component": "Text", "text": words })
}

fn figure(id: &str, label: &str, path: &str) -> Value {
    json!({ "id": id, "component": "Figure", "label": label, "figure": { "@path": path } })
}

fn table(id: &str, title: &str, path: &str) -> Value {
    json!({ "id": id, "component": "Table", "title": title, "data": { "@path": path } })
}

fn column(children: &[&str], mut more: Vec<Value>) -> Value {
    let mut components = vec![json!({ "id": "root", "component": "Column", "children": children })];
    components.append(&mut more);
    json!({ "components": components })
}

/// For each request an answer of our own that serves it. No model wrote one of them.
fn good_answers() -> Vec<(&'static str, Value)> {
    let week = |heading: &str| {
        column(
            &["heading", "numbers", "depots"],
            vec![
                text("heading", heading),
                json!({ "id": "numbers", "component": "Row", "children": ["delivered", "on_time"] }),
                figure("delivered", "Parcels delivered", "/app/delivered"),
                figure("on_time", "Delivered on time", "/app/on_time"),
                table("depots", "Parcels by depot", "/app/depots"),
            ],
        )
    };
    let more = json!({ "id": "orders", "component": "Table", "title": "Orders of today", "data": { "@path": "/app/orders" },
        "more": { "event": { "name": "more_rows" } } });
    let sorts = json!({ "id": "stock", "component": "Table", "title": "Stock by product", "data": { "@path": "/app/stock" },
        "sortBy": { "@path": "/sort/by" }, "descending": { "@path": "/sort/descending" },
        "sort": { "event": { "name": "sort_rows", "context": { "by": { "@path": "/sort/by" }, "descending": { "@path": "/sort/descending" } } } } });
    vec![
        ("d01", week("## Week 50")),
        ("d02", column(&["heading", "note", "list"], vec![
            text("heading", "## Overdue loans"),
            text("note", "Reminders go out on Monday."),
            table("list", "Loans past their due date", "/app/overdue"),
        ])),
        ("d03", column(&["orders"], vec![more])),
        ("d04", column(&["rating", "branches"], vec![
            figure("rating", "Average rating", "/app/rating"),
            table("branches", "Branches in November", "/app/branches"),
        ])),
        ("d05", week("## Depots in week 50")),
        ("d06", column(&["said"], vec![text("said", "The December report went to Priya Raman this morning.")])),
        ("d07", column(&["said", "list"], vec![
            text("said", "12,400 parcels came back undelivered in November. These are the newest 200."),
            table("list", "Parcels that came back", "/app/returned"),
        ])),
        ("d08", json!({ "components": [sorts] })),
        ("d09", column(&["line", "numbers"], vec![
            text("line", "The night of 14 December"),
            json!({ "id": "numbers", "component": "Row", "children": ["rooms", "occupancy", "revenue"] }),
            figure("rooms", "Rooms sold", "/app/rooms"),
            figure("occupancy", "Occupancy", "/app/occupancy"),
            figure("revenue", "Room revenue", "/app/revenue"),
        ])),
        ("d10", column(&["one", "best", "two", "low"], vec![
            text("one", "## Best sellers"),
            table("best", "Sold this month", "/app/best"),
            text("two", "## Running low"),
            table("low", "Fewer than ten left", "/app/low"),
        ])),
    ]
}

/// The lists were written before any model answered. Each can be met: an answer of our own meets it.
#[test]
fn what_each_request_is_owed_can_be_met_and_is_missed_by_a_screen_without_it() {
    let (corpus, _) = corpus();
    let answers = good_answers();
    assert_eq!(answers.len(), corpus.requests.len());
    for (id, answer) in &answers {
        let request = corpus.request(id);
        let screen = screen_after(id, answer);
        assert_eq!(
            missing(&request.owed, &screen),
            Vec::<String>::new(),
            "{id}"
        );
        // The same screen with every table and figure taken away, and with nothing but one word.
        let bare = column(&["only"], vec![text("only", "Done.")]);
        let lacking = missing(&request.owed, &screen_after(id, &bare));
        assert!(
            !lacking.is_empty(),
            "{id}: a screen that says only \"Done.\" owes nothing"
        );
    }
    // Five are held back, and five are open.
    let held = corpus
        .requests
        .iter()
        .filter(|request| request.held)
        .count();
    assert_eq!((corpus.requests.len(), held), (10, 5));
}

fn check(screen: &Screen, check: Value) -> bool {
    holds(&check, screen).is_ok()
}

/// Each fact of a table and of a figure in a form that holds and in forms that do not, on one screen.
#[test]
fn each_check_on_a_table_and_a_figure_holds_when_the_screen_has_it_and_fails_when_it_does_not() {
    let (_, answer) = good_answers().swap_remove(3);
    let screen = screen_after("d04", &answer);
    let table = |facts: Value| check(&screen, json!({ "table": facts }));
    let figure = |facts: Value| check(&screen, json!({ "figure": facts }));

    assert!(table(json!({})) && figure(json!({})));
    assert!(
        !check(&screen, json!({ "table": "none" })) && !check(&screen, json!({ "figure": "none" }))
    );
    assert!(
        table(json!({ "called": "november" })) && table(json!({ "called": ["week", "branches"] }))
    );
    assert!(!table(json!({ "called": "week" })));
    assert!(
        table(json!({ "columns": ["Branch", "Revenue", "Rating"] }))
            && table(json!({ "columns": ["rating"] }))
    );
    assert!(
        !table(json!({ "columns": ["Branch", "Profit"] })) && !table(json!({ "columns": ["Rat"] }))
    );
    assert!(
        table(json!({ "rows": 4 })) && !table(json!({ "rows": 3 })) && !table(json!({ "rows": 5 }))
    );
    assert!(
        table(json!({ "bound": "/app/branches" })) && !table(json!({ "bound": "/app/rating" }))
    );
    // A row by its name, and what it has under a heading: a number as a number, however it is written.
    let row =
        |named: &str, holds: Value| table(json!({ "row": { "named": named, "holds": holds } }));
    assert!(row(
        "Market Hall",
        json!({ "Revenue": 22975.25, "Rating": 4.1 })
    ));
    assert!(
        row("market hall", json!({ "Revenue": 22975.250 }))
            && row("Station", json!({ "Revenue": 9870 }))
    );
    assert!(row("Station", json!({})) && !row("Station", json!({ "Revenue": "about 9870" })));
    assert!(!row("Market", json!({})), "a part of a name is another row");
    assert!(
        !row("Market Hall", json!({ "Revenue": 22975 }))
            && !row("Market Hall", json!({ "Revenue": 2975.25 }))
    );
    assert!(
        !row("Market Hall", json!({ "Rating": 22975.25 })),
        "under another heading"
    );
    assert!(
        !row("Market Hall", json!({ "Profit": 22975.25 })),
        "under a heading that is not there"
    );
    assert!(
        !row("Market Hall", json!({ "Branch": "Market Hall" })),
        "the first column is the name"
    );
    // A cell without a value is empty, and is neither 0 nor any number.
    assert!(row(
        "Quay Street",
        json!({ "Rating": null, "Revenue": 15210 })
    ));
    assert!(
        !row("Quay Street", json!({ "Rating": 0 })) && !row("Old Mill", json!({ "Rating": null }))
    );
    // Several rows: each has to be there.
    let rows = |rows: Value| table(json!({ "row": rows }));
    assert!(rows(
        json!([{ "named": "Station" }, { "named": "Old Mill", "holds": { "Rating": 4.6 } }])
    ));
    assert!(!rows(
        json!([{ "named": "Station" }, { "named": "Old Mill", "holds": { "Rating": 4.1 } }])
    ));
    // The table is whole, so nothing is said under it.
    assert!(!table(json!({ "count": "4" })));
    // Every fact has to hold of one and the same table.
    assert!(!table(json!({ "rows": 4, "bound": "/app/rating" })));

    assert!(
        figure(json!({ "called": "rating" })) && figure(json!({ "called": ["score", "average"] }))
    );
    assert!(!figure(json!({ "called": "revenue" })));
    assert!(
        figure(json!({ "shows": 4.3 }))
            && figure(json!({ "shows": "4.3" }))
            && !figure(json!({ "shows": 4 }))
    );
    assert!(!figure(json!({ "shows": 43 })) && !figure(json!({ "shows": 4.31 })));
    assert!(figure(json!({ "before": false })) && !figure(json!({ "before": 4.1 })));
    assert!(figure(json!({ "unit": "" })) && !figure(json!({ "unit": "percent" })));
    assert!(
        figure(json!({ "bound": "/app/rating" })) && !figure(json!({ "bound": "/app/branches" }))
    );

    // A figure with a unit and a number before, and a table that is cut.
    let (_, answer) = good_answers().swap_remove(0);
    let week = screen_after("d01", &answer);
    let figure = |facts: Value| check(&week, json!({ "figure": facts }));
    assert!(figure(
        json!({ "called": "on time", "shows": 96.2, "unit": "percent", "before": 95 })
    ));
    assert!(
        !figure(json!({ "called": "on time", "shows": 48210 })),
        "the number of another figure"
    );
    assert!(
        !figure(json!({ "called": "on time", "before": false }))
            && !figure(json!({ "called": "on time", "before": 96.2 }))
    );
    assert!(figure(
        json!({ "called": "delivered", "shows": 48210, "unit": "", "before": 45310 })
    ));
    assert!(check(
        &week,
        json!({ "table": { "row": { "named": "Northgate", "holds": { "Share": 26.6, "Parcels": 12840 } } } })
    ));
    assert!(!check(
        &week,
        json!({ "table": { "row": { "named": "Northgate", "holds": { "Share": 12840 } } } })
    ));

    let (_, answer) = good_answers().swap_remove(2);
    let orders = screen_after("d03", &answer);
    let table = |facts: Value| check(&orders, json!({ "table": facts }));
    assert!(
        table(json!({ "rows": 200, "count": "200 of 1,864" }))
            && table(json!({ "count": "1,864 rows" }))
    );
    assert!(
        !table(json!({ "count": "200 of 1,865" })) && !table(json!({ "count": "20 of 1,864" }))
    );
    // What stands under a table that is cut is on the screen, and so is the button that a page writes there.
    assert!(check(&orders, json!({ "reads": "200 of 1,864 rows" })));
    assert!(check(
        &orders,
        json!({ "control": "button", "called": "show more rows", "sends": { "event": "more_rows" } })
    ));
    assert!(!check(
        &orders,
        json!({ "control": "button", "called": "show more rows", "sends": { "event": "sort_rows" } })
    ));
    assert!(
        check(&orders, json!({ "control": "button", "times": 1 }))
            && !check(&orders, json!({ "control": "button", "times": 2 }))
    );
    // Without the action there is no button, and a table that is whole has none either.
    let plain = column(
        &["orders"],
        vec![self::table("orders", "Orders", "/app/orders")],
    );
    assert!(!check(
        &screen_after("d03", &plain),
        json!({ "control": "button" })
    ));
    assert!(
        !check(&screen, json!({ "control": "button" }))
            && !check(&screen, json!({ "reads": "of 4 rows" }))
    );

    // The headings of a table that sorts are buttons, and a press of one sends what the table says.
    let (_, answer) = good_answers().swap_remove(7);
    let stock = screen_after("d08", &answer);
    let sorts = json!({ "event": "sort_rows", "with": { "by": null, "descending": null } });
    assert!(check(
        &stock,
        json!({ "control": "button", "called": "price", "sends": sorts })
    ));
    assert!(
        check(&stock, json!({ "control": "button", "times": 3 }))
            && !check(&stock, json!({ "control": "button", "times": 4 }))
    );
    assert!(!check(
        &stock,
        json!({ "control": "button", "called": "price", "sends": { "event": "more_rows" } })
    ));
    assert!(check(
        &stock,
        json!({ "table": { "columns": ["In stock"], "row": { "named": "Rye loaf", "holds": { "Price": 4.5 } } } })
    ));
    assert!(
        check(&stock, json!({ "reads": "in the shop today" })),
        "what the change left alone is still there"
    );
}

/// What the kit says about each request, for a reader of the lists: a line for each table and figure, and no cell.
#[test]
fn a_model_is_told_one_line_for_each_table_and_figure_of_a_request_and_none_of_its_cells() {
    let (corpus, _) = corpus();
    for request in &corpus.requests {
        let model = Recorded::new([]);
        let kit = &corpus.kit(request).whole;
        let mut page = corpus.page(request);
        let asked = now(kit.draw(&model, &mut page, &corpus.drawing(request), &mut Vec::new()));
        assert!(asked.is_err(), "nothing is recorded");
        let Some(Message::User(said)) = model.asked()[0].messages.last().cloned() else {
            panic!("{}: what the kit says", request.id);
        };
        for (name, _, table) in &request.tables {
            let line = said
                .lines()
                .find(|line| line.starts_with(&format!("/app/{name}: Dataset")));
            assert!(line.is_some(), "{}: {said}", request.id);
            for row in table.placed()["rows"].as_array().expect("rows") {
                let name = row["name"].as_str().expect("a name");
                // A heading may be a word of a cell: "Parcel" and "P-4000". The whole name of a row is never told.
                assert!(!said.contains(name), "{}: {name}", request.id);
                for cell in row["cells"].as_array().expect("cells") {
                    let number = cell
                        .get("value")
                        .filter(|value| value.as_f64().is_some_and(|it| it >= 1000.0));
                    assert!(
                        number.is_none_or(|it| !said.contains(&it.to_string())),
                        "{}: {cell}",
                        request.id
                    );
                }
            }
        }
        for (name, _, _) in &request.figures {
            assert!(
                said.contains(&format!("\n/app/{name}: Figure")),
                "{}: {said}",
                request.id
            );
        }
        // The sentences are there when the application places its data, and are not when it does not.
        let sentences = request.tables.iter().map(|(_, sentence, _)| sentence);
        for sentence in sentences.chain(request.figures.iter().map(|(_, sentence, _)| sentence)) {
            assert_eq!(
                said.contains(sentence.as_str()),
                request.again,
                "{}: {sentence}",
                request.id
            );
        }
    }
    // One request changes a screen without its data placed again.
    let without = corpus.requests.iter().filter(|request| !request.again);
    let without: Vec<&str> = without.map(|request| request.id.as_str()).collect();
    assert_eq!(without, ["d08"]);
}

fn recorded() -> &'static Vec<Value> {
    static RUNS: OnceLock<Vec<Value>> = OnceLock::new();
    RUNS.get_or_init(|| {
        let files = RECORDINGS.iter();
        files.flat_map(|file| runs_of(&read(file))).collect()
    })
}

fn ran() -> &'static Vec<Ran<'static>> {
    static RAN: OnceLock<Vec<Ran<'static>>> = OnceLock::new();
    RAN.get_or_init(|| {
        let (corpus, stage) = corpus();
        let runs = recorded().iter();
        runs.map(|run| replay(corpus, stage, run)).collect()
    })
}

#[allow(clippy::cast_precision_loss)] // a hundred runs
fn percent(hits: usize, of: usize) -> f64 {
    100.0 * hits as f64 / of as f64
}

#[test]
fn the_recorded_answers_with_two_catalogs_meet_the_bar() {
    let (corpus, stage) = corpus();
    let ran = ran();
    println!("{}", report::tables(ran, true));
    let count = |holds: &dyn Fn(&Ran<'_>) -> bool| ran.iter().filter(|ran| holds(ran)).count();
    let (runs, at_once, valid, served) = (
        ran.len(),
        count(&|ran| ran.valid_at_once()),
        count(&|ran| ran.valid()),
        count(&|ran| ran.serves()),
    );
    // Every run that was ever made with the text that ships counts for the first answers.
    let search: Vec<Value> = runs_of(&read(SEARCH));
    let search: Vec<Ran<'_>> = search
        .iter()
        .map(|run| replay(corpus, stage, run))
        .collect();
    let all = runs + search.len();
    let all_at_once = at_once + search.iter().filter(|ran| ran.valid_at_once()).count();
    assert!(runs >= RUNS, "{runs} runs are too few to say anything");
    assert!(
        percent(all_at_once, all) >= VALID_AT_ONCE,
        "{all_at_once} of {all} first answers are valid"
    );
    assert!(
        percent(valid, runs) >= VALID_AFTER_REPAIRS,
        "{valid} of {runs} runs end in a valid answer"
    );
    assert!(
        percent(served, runs) >= EVERYTHING_OWED,
        "{served} of {runs} runs show everything that their request is owed"
    );

    // A request that no run serves has a cause that is not chance. Each model drew each request.
    let mut by: BTreeMap<&str, usize> = BTreeMap::new();
    let mut models: BTreeMap<(&str, &str), usize> = BTreeMap::new();
    for one in ran {
        *by.entry(one.request.id.as_str()).or_default() += usize::from(one.serves());
        *models
            .entry((one.request.id.as_str(), one.model.as_str()))
            .or_default() += 1;
    }
    assert_eq!(by.len(), corpus.requests.len(), "every request was asked");
    assert_eq!(models.len(), 3 * corpus.requests.len(), "of three models");
    let never: Vec<&&str> = by
        .iter()
        .filter(|(_, served)| **served == 0)
        .map(|(id, _)| id)
        .collect();
    assert!(never.is_empty(), "no run serves {never:?}");

    // The README has these numbers. When one moves and the bar still holds, change it here and there.
    assert_eq!((runs, at_once, valid, served), (100, 100, 100, 92));
    assert_eq!((all, all_at_once), (112, 112));
    assert_eq!(search.iter().filter(|ran| ran.serves()).count(), 12);
    // What was not served: the smallest model, on two of the requests that were held back.
    let missed: Vec<(&str, &str)> = ran
        .iter()
        .filter(|ran| !ran.serves())
        .map(|ran| (ran.request.id.as_str(), ran.model.as_str()))
        .collect();
    let smallest = "claude-haiku-5-5";
    assert_eq!(
        missed,
        [vec![("d06", smallest); 4], vec![("d09", smallest); 4]].concat()
    );
}

/// Rule 1. What `draw` returns is all that an application sends: a page with both catalogs takes each message of it,
/// and has the screen that was judged. No component of the second catalog goes out without its catalog.
#[test]
fn a_page_with_both_catalogs_takes_what_the_kit_wrote_from_each_recorded_answer() {
    let (corpus, _) = corpus();
    let mut of_the_second = 0;
    for one in ran() {
        let id = one.request.surface.as_str();
        assert!(
            one.valid(),
            "{}: the recording has no run without a screen",
            one.name
        );
        let kit = &corpus.kit(one.request).whole;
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
        assert_eq!(held(&page, id), held(&one.after, id), "{}", one.name);
        let surface = page.surface(id).expect("the surface");
        for component in surface
            .component_ids()
            .filter_map(|id| surface.component(id))
        {
            let kind = component["component"].as_str().unwrap_or_default();
            let second = ["Table", "Figure"].contains(&kind);
            let named = component.get("@catalogId").and_then(Value::as_str);
            assert_eq!(
                named,
                second.then(|| kit.catalogs()[1].id()),
                "{}: {component}",
                one.name
            );
            of_the_second += usize::from(second);
        }
    }
    assert!(
        of_the_second > 150,
        "{of_the_second} tables and figures were drawn"
    );
}

/// No cell, in what the models of the recording were told: the first call of every run, and every repair.
#[test]
fn no_cell_of_a_placed_table_is_in_what_a_recorded_run_was_told() {
    let (corpus, _) = corpus();
    let mut calls = 0;
    for run in recorded().iter().chain(&runs_of(&read(SEARCH))) {
        let request = corpus.request(run["request"].as_str().expect("a request"));
        let mut cells: Vec<String> = Vec::new();
        for (_, _, table) in &request.tables {
            for row in table.placed()["rows"].as_array().expect("rows") {
                cells.push(row["name"].as_str().expect("a name").to_owned());
                for cell in row["cells"].as_array().expect("cells") {
                    cells.extend(cell.get("text").and_then(Value::as_str).map(str::to_owned));
                    // A small number stands in any text. A large one is a cell and nothing else.
                    let value = cell
                        .get("value")
                        .filter(|it| it.as_f64().is_some_and(|it| it >= 1000.0));
                    cells.extend(value.map(Value::to_string));
                }
            }
        }
        for (_, _, figure) in &request.figures {
            let placed = figure.placed();
            let numbers = [&placed["value"], &placed["previous"]];
            let large = numbers
                .iter()
                .filter(|it| it.as_f64().is_some_and(|it| it >= 1000.0));
            cells.extend(large.map(|it| it.to_string()));
        }
        for asked in asked(corpus, run).1 {
            calls += 1;
            let said = asked.messages.iter().filter_map(|message| match message {
                Message::User(text) | Message::Assistant(text) => Some(text.as_str()),
                _ => None,
            });
            let told = format!("{}\n{}", asked.system, said.collect::<Vec<_>>().join("\n"));
            for cell in &cells {
                assert!(
                    !told.contains(cell.as_str()),
                    "{}: a model was told {cell}",
                    run["run"]
                );
            }
        }
    }
    assert!(calls >= 112, "{calls} calls");
}

/// The text that the recording answers is the text of today, or the recording says nothing about today's.
#[test]
fn the_models_of_the_recording_with_two_catalogs_were_told_what_they_are_told_now() {
    let (corpus, _) = corpus();
    let record = json_of("evals/agent-ui/recording/data-told.json");
    let search = runs_of(&read(SEARCH));
    let every: Vec<Value> = recorded().iter().chain(&search).cloned().collect();
    for run in &every {
        assert_eq!(
            run["told"], record["told"],
            "{}: recorded with another text than the rest",
            run["run"]
        );
        assert!(
            run["began"]
                .as_u64()
                .is_some_and(|began| began > 1_700_000_000),
            "{}: when it began",
            run["run"]
        );
    }
    let names = |record: &Value| [record["told"].clone(), record["repairs"].clone()];
    let now = [
        json!(told_in_all(corpus)),
        json!(repairs_in_all(corpus, &every)),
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
        "What a model with two catalogs is told has changed since the answers were recorded. `told` is the first call: the system text, the tool, a request, \
         or what the kit says about a surface and the data. `repairs` is what it hears about a wrong answer. They are {told} and {repairs} now, and were {} and {}. \
         Record again: evals/agent-ui/README.md, \"Recording again\". If only the wording changed, add {{\"told\": {told}, \"repairs\": {repairs}, \"reason\": \"...\"}} \
         to \"accepted\" in evals/agent-ui/recording/data-told.json.",
        then[0],
        then[1]
    );
}

/// The recorded answers through `stream`, the first one cut at random places: the loop judges them as `draw` does,
/// the kit writes the same catalogs, and the page ends with the same surface.
#[test]
fn the_recorded_answers_with_two_catalogs_in_random_pieces_end_in_the_same_surface() {
    let (corpus, _) = corpus();
    let mut random = Random(0x0605_2026_1225);
    let (mut streams, mut early) = (0, 0);
    for (run, whole) in recorded().iter().zip(ran()) {
        for count in [4, 60] {
            streams += 1;
            early += usize::from(in_pieces(corpus, run, whole, &mut random, count));
        }
    }
    println!("{streams} streams, {early} of them gave something before the end");
    assert_eq!(streams, 200);
    assert!(early > streams / 2);
    // None of these answers was refused, so one is made here: the loop is the one that the other recording holds.
    assert!(ran().iter().all(|ran| ran
        .attempts
        .iter()
        .all(|attempt| attempt.outcome == Outcome::Valid)));
}

/// `packages/a2ui/e2e/two-catalogs.spec.ts` has a server draw the screen of one recorded answer, a page take it over,
/// and a press sort its table. The screen there is the one that the kit writes from that answer here.
#[test]
fn the_screen_that_the_browser_test_draws_is_the_one_of_a_recorded_answer() {
    let fixture = json_of("packages/a2ui/e2e/fixtures/recorded-two-catalogs.json");
    let name = fixture["run"].as_str().expect("the run");
    let ran = ran()
        .iter()
        .find(|ran| ran.name == name)
        .expect("a recorded run");
    let now = paint(&ran.after, &ran.request.surface).expect("its surface");
    assert_eq!(
        fixture["messages"],
        json!([now]),
        "Write it anew: record_surfaces paint evals/agent-ui/recording/data-held.jsonl {name} --requests evals/agent-ui/requests-data.json"
    );
    // It has a component of each catalog, and the table can be sorted.
    let components = now["createSurface"]["components"]
        .as_array()
        .expect("components");
    let of_the_second = components
        .iter()
        .filter(|it| it.get("@catalogId").is_some())
        .count();
    assert!(of_the_second >= 1 && of_the_second < components.len());
    assert!(components
        .iter()
        .any(|it| it["sort"]["event"]["name"] == "sort_rows"));
}
