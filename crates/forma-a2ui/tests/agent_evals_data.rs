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

use std::sync::OnceLock;

use forma_a2ui::agent::{Message, Recorded, Reply, ToolCall};
use serde_json::{json, Value};

use corpus::{root, Corpus, DATA_REQUESTS};
use owed::{holds, missing};
use replay::now;
use screen::{Screen, Stage};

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
}
