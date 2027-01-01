//! A table and a figure made from an application's records (FORMA-604, docs/design/agent-ui/DATA-CATALOG.md section 3):
//! what is placed, what an order and a share count, and every refusal with the record it is about.

use std::sync::Arc;

use forma_a2ui::data::Table;
use forma_a2ui::dataset::{Column, Dataset, DatasetError, Figure, Good, Order, ROWS};
use forma_a2ui::typed::path;
use forma_a2ui::{Catalog, Problem, Surface};
use serde::Serialize;
use serde_json::{json, Value};

fn depots() -> Vec<Value> {
    vec![
        json!({ "id": "d1", "depot": "Harbour", "parcels": 9870, "late": 1.5, "opened": "2019-03-01" }),
        json!({ "id": "d2", "depot": "Northgate", "parcels": 12840, "late": 0.4, "opened": "2021-11-15" }),
        json!({ "id": "d3", "depot": "Hillcrest", "parcels": 5690, "late": null, "opened": "2016-06-30" }),
        json!({ "id": "d4", "depot": "Eastfield", "parcels": 0, "opened": null }),
    ]
}

fn columns() -> [Column; 4] {
    [
        Column::text("depot", "Depot"),
        Column::number("parcels", "Parcels"),
        Column::number("late", "Late").unit("percent"),
        Column::date("opened", "Opened"),
    ]
}

fn table() -> Dataset {
    Dataset::from_records(columns(), depots()).expect("a table")
}

fn names(placed: &Value) -> Vec<&str> {
    let rows = placed["rows"].as_array().expect("rows");
    rows.iter().filter_map(|row| row["name"].as_str()).collect()
}

fn refusal<T: std::fmt::Debug>(result: Result<T, DatasetError>) -> String {
    result.expect_err("a refusal").to_string()
}

#[test]
fn records_become_columns_and_rows_of_cells_in_their_order() {
    let placed = table().placed();
    assert_eq!(
        placed,
        json!({
            "columns": [
                { "key": "depot", "label": "Depot" },
                { "key": "parcels", "label": "Parcels", "kind": "number" },
                { "key": "late", "label": "Late", "kind": "number", "unit": "percent" },
                { "key": "opened", "label": "Opened", "kind": "date" },
            ],
            "rows": [
                { "key": "Harbour", "name": "Harbour", "cells": [{ "value": 9870 }, { "value": 1.5 }, { "text": "2019-03-01" }] },
                { "key": "Northgate", "name": "Northgate", "cells": [{ "value": 12840 }, { "value": 0.4 }, { "text": "2021-11-15" }] },
                // What is null and what is not there are both an empty cell, and never 0. A 0 is a 0.
                { "key": "Hillcrest", "name": "Hillcrest", "cells": [{ "value": 5690 }, {}, { "text": "2016-06-30" }] },
                { "key": "Eastfield", "name": "Eastfield", "cells": [{ "value": 0 }, {}, {}] },
            ],
        })
    );
    // A whole number stays whole on its way, so the first HTML shows 9870 and not 9870.0.
    assert!(placed.to_string().contains(r#"{"value":9870}"#));
}

#[test]
fn a_record_is_anything_that_is_written_as_an_object_and_a_key_may_be_another_member() {
    #[derive(Serialize)]
    struct Week {
        week: &'static str,
        parcels: u32,
        note: Option<&'static str>,
        nothing: f64,
    }
    let weeks = [
        Week {
            week: "2026-11-30",
            parcels: 45310,
            note: None,
            nothing: f64::NAN,
        },
        Week {
            week: "2026-12-07",
            parcels: 48210,
            note: Some("strike"),
            nothing: 1.0,
        },
    ];
    let columns = [
        Column::date("week", "Week of"),
        Column::number("parcels", "Parcels"),
        Column::text("note", "Note"),
        Column::number("nothing", "Nothing"),
    ];
    let placed = Dataset::from_records(columns, &weeks)
        .expect("a table")
        .placed();
    assert_eq!(
        placed["rows"],
        json!([
            // A number that JSON cannot hold is no value.
            { "key": "2026-11-30", "name": "2026-11-30", "cells": [{ "value": 45310 }, {}, {}] },
            { "key": "2026-12-07", "name": "2026-12-07", "cells": [{ "value": 48210 }, { "text": "strike" }, { "value": 1.0 }] },
        ])
    );

    let keyed = Dataset::from_keyed_records("id", [Column::text("depot", "Depot")], depots());
    let placed = keyed.expect("a table").placed();
    assert_eq!(
        placed["rows"][1],
        json!({ "key": "d2", "name": "Northgate", "cells": [] })
    );
    // A number names a row and is its key as it is written. A member that no column names is passed over.
    let numbered = Dataset::from_keyed_records(
        "n",
        [Column::number("year", "Year")],
        [json!({ "n": 7, "year": 2026, "more": [1] })],
    );
    assert_eq!(
        numbered.expect("a table").placed()["rows"],
        json!([{ "key": "7", "name": "2026", "cells": [] }])
    );
}

#[test]
fn an_order_counts_every_record_before_the_cut_and_marks_its_column() {
    let largest = table()
        .sorted_by("parcels", Order::Descending)
        .expect("an order");
    let placed = largest.first(2).expect("two rows").placed();
    assert_eq!(names(&placed), ["Northgate", "Harbour"]);
    assert_eq!(placed["total"], 4);
    assert_eq!(
        placed["columns"][1],
        json!({ "key": "parcels", "label": "Parcels", "kind": "number", "sorted": "descending" })
    );
    assert!(placed["columns"][0].get("sorted").is_none());

    let order = |column: &str, order| {
        let placed = table().sorted_by(column, order).expect("an order").placed();
        names(&placed).join(" ")
    };
    assert_eq!(
        order("parcels", Order::Ascending),
        "Eastfield Hillcrest Harbour Northgate"
    );
    // What is missing is last in both orders.
    assert_eq!(
        order("late", Order::Ascending),
        "Northgate Harbour Hillcrest Eastfield"
    );
    assert_eq!(
        order("late", Order::Descending),
        "Harbour Northgate Hillcrest Eastfield"
    );
    assert_eq!(
        order("opened", Order::Ascending),
        "Hillcrest Harbour Northgate Eastfield"
    );
    assert_eq!(
        order("opened", Order::Descending),
        "Northgate Harbour Hillcrest Eastfield"
    );
    assert_eq!(
        order("depot", Order::Descending),
        "Northgate Hillcrest Harbour Eastfield"
    );
    // A later order takes the mark of an earlier one.
    let twice = table()
        .sorted_by("parcels", Order::Ascending)
        .and_then(|table| table.sorted_by("depot", Order::Ascending));
    let placed = twice.expect("an order").placed();
    assert_eq!(placed["columns"][0]["sorted"], "ascending");
    assert!(placed["columns"][1].get("sorted").is_none());
    assert_eq!(
        refusal(table().sorted_by("parcel", Order::Ascending)),
        r#"there is no column "parcel". There is depot, parcels, late, opened"#
    );
}

#[test]
fn a_share_is_of_all_records_and_stands_before_the_other_numbers() {
    let shared = table().share_of("parcels", "Share").expect("shares");
    let cut = shared
        .clone()
        .sorted_by("parcels", Order::Descending)
        .and_then(|table| table.first(1));
    let placed = cut.expect("one row").placed();
    // 12,840 of 28,400, though one row is placed.
    assert_eq!(
        placed["rows"],
        json!([{ "key": "Northgate", "name": "Northgate", "cells": [{ "value": 45.2 }, { "value": 12840 }, { "value": 0.4 }, { "text": "2021-11-15" }] }])
    );
    assert_eq!(
        placed["columns"][1],
        json!({ "key": "parcelsShare", "label": "Share", "kind": "number", "unit": "percent" })
    );
    assert_eq!(placed["columns"][2]["sorted"], "descending");
    assert_eq!(placed["total"], 4);

    let all = shared.clone().placed();
    let shares: Vec<&Value> = all["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| &row["cells"][0]["value"])
        .collect();
    assert_eq!(shares, [&json!(34.8), &json!(45.2), &json!(20), &json!(0)]);
    // The order that was there keeps its column, and the shares can be the order.
    let before = table()
        .sorted_by("late", Order::Ascending)
        .and_then(|table| table.share_of("parcels", "Share"));
    assert_eq!(
        before.expect("shares").placed()["columns"][3]["sorted"],
        "ascending"
    );
    let by_share = shared
        .clone()
        .sorted_by("parcelsShare", Order::Ascending)
        .expect("an order")
        .placed();
    assert_eq!(
        names(&by_share),
        ["Eastfield", "Hillcrest", "Harbour", "Northgate"]
    );

    assert_eq!(
        refusal(table().share_of("late", "Share")),
        r#""late" is in percent already, and a share of shares says nothing"#
    );
    assert_eq!(
        refusal(table().share_of("opened", "Share")),
        r#""opened" holds no numbers to take a share of"#
    );
    assert_eq!(
        refusal(table().share_of("depot", "Share")),
        r#""depot" holds no numbers to take a share of"#
    );
    assert_eq!(
        refusal(table().share_of("gone", "Share")),
        r#"there is no column "gone". There is depot, parcels, late, opened"#
    );
    assert_eq!(
        refusal(shared.share_of("parcels", "Again")),
        r#"there is a column "parcelsShare" already"#
    );

    let with = |parcels: Value| {
        let records = [
            json!({ "depot": "Harbour", "parcels": 3 }),
            json!({ "depot": "Quay", "parcels": parcels }),
        ];
        let table = Dataset::from_records(
            [
                Column::text("depot", "Depot"),
                Column::number("parcels", "Parcels"),
            ],
            records,
        )
        .expect("a table");
        table
            .sorted_by("depot", Order::Descending)
            .and_then(|table| table.share_of("parcels", "Share"))
    };
    let missing = with(Value::Null).expect_err("a refusal");
    // By its key: the records stand in another order by now.
    assert_eq!((missing.key(), missing.record()), (Some("Quay"), None));
    assert_eq!(
        missing.to_string(),
        r#"the record that `key()` names: it has no "parcels", so the whole is not known"#
    );
    assert_eq!(
        refusal(with(json!(-1))),
        r#"the record that `key()` names: its "parcels" is negative, and a part of a whole is not"#
    );
    let nothing = Dataset::from_records(
        [
            Column::text("depot", "Depot"),
            Column::number("parcels", "Parcels"),
        ],
        [json!({ "depot": "Quay", "parcels": 0 })],
    );
    assert_eq!(
        refusal(nothing.expect("a table").share_of("parcels", "Share")),
        r#"the sum of "parcels" is 0, and nothing is a part of that"#
    );
    // Each is a number, and their sum is none: every share would be 0.
    let endless = Dataset::from_records(
        [
            Column::text("depot", "Depot"),
            Column::number("parcels", "Parcels"),
        ],
        [
            json!({ "depot": "Quay", "parcels": 1e308 }),
            json!({ "depot": "Pier", "parcels": 1e308 }),
        ],
    );
    assert_eq!(
        refusal(endless.expect("a table").share_of("parcels", "Share")),
        r#"the sum of "parcels" is more than a number can hold, so no part of it is known"#
    );
    // No records are no sum to be wrong about.
    let none = Dataset::from_records(
        [
            Column::text("depot", "Depot"),
            Column::number("parcels", "Parcels"),
        ],
        Vec::<Value>::new(),
    );
    assert_eq!(
        none.expect("a table")
            .share_of("parcels", "Share")
            .expect("shares")
            .placed()["columns"][1]["key"],
        "parcelsShare"
    );
}

#[test]
fn a_table_is_cut_when_it_is_placed_and_says_how_many_rows_there_are() {
    let records =
        |count: usize| (0..count).map(|index| json!({ "n": format!("r{index}"), "v": index }));
    let columns = || [Column::text("n", "Name"), Column::number("v", "Value")];
    let placed = |count: usize| {
        Dataset::from_records(columns(), records(count))
            .expect("a table")
            .placed()
    };
    let rows = |placed: &Value| placed["rows"].as_array().map(Vec::len);

    // None, one, as many as are placed, and one more.
    assert_eq!((rows(&placed(0)), placed(0).get("total")), (Some(0), None));
    assert_eq!((rows(&placed(1)), placed(1).get("total")), (Some(1), None));
    assert_eq!(ROWS, 200);
    assert_eq!(
        (rows(&placed(200)), placed(200).get("total")),
        (Some(200), None)
    );
    assert_eq!(
        (rows(&placed(201)), placed(201).get("total")),
        (Some(200), Some(&json!(201)))
    );
    assert_eq!(placed(201)["rows"][199]["key"], "r199");

    let table = Dataset::from_records(columns(), records(300)).expect("a table");
    assert_eq!((table.len(), table.is_empty()), (300, false));
    let more = table.clone().first(300).expect("all of them").placed();
    assert_eq!((rows(&more), more.get("total")), (Some(300), None));
    // A surface holds 10,000 rows of lists: 2 columns, and a row and a cell for each record.
    assert_eq!(
        rows(&table.clone().first(4_999).expect("the most").placed()),
        Some(300)
    );
    assert_eq!(
        refusal(table.clone().first(5_000)),
        "5000 rows of 2 columns are more than a surface holds. It holds 4999"
    );

    // What a query with a limit returned: the table says how many there are.
    let part = table.clone().total(12_400).expect("a total").placed();
    assert_eq!((rows(&part), &part["total"]), (Some(200), &json!(12_400)));
    // Fewer than the cut, which is what a limit of 100 gives: a part is a part whatever the cut is.
    let limited = |count: usize, total: usize| {
        let table = Dataset::from_records(columns(), records(count)).expect("a table");
        let placed = table.total(total).expect("a total").placed();
        (rows(&placed), placed.get("total").cloned())
    };
    assert_eq!(limited(100, 150), (Some(100), Some(json!(150))));
    assert_eq!(limited(50, 201), (Some(50), Some(json!(201))));
    assert_eq!(limited(0, 150), (Some(0), Some(json!(150))));
    assert_eq!(limited(100, 100), (Some(100), None));
    let whole = table
        .clone()
        .first(300)
        .and_then(|table| table.total(300))
        .expect("a total")
        .placed();
    assert_eq!(whole.get("total"), None);
    assert_eq!(
        refusal(table.clone().total(299)),
        "a total of 299 is less than the 300 records that are here"
    );
    // A share is of the whole, and a part does not know it.
    assert_eq!(
        refusal(
            table
                .clone()
                .total(301)
                .and_then(|table| table.share_of("v", "Share"))
        ),
        "a share needs every record, and these are 300 of 301"
    );
    assert_eq!(
        refusal(
            table
                .clone()
                .share_of("v", "Share")
                .and_then(|table| table.total(301))
        ),
        "its column of shares needs every record, and these would be 300 of 301"
    );
    assert!(table
        .share_of("v", "Share")
        .and_then(|table| table.total(300))
        .is_ok());

    // A table of many columns is cut to what a surface holds, without being told.
    let wide = (0..100).map(|index| Column::number(format!("c{index}"), "C"));
    let wide = Dataset::from_records(wide, (0..150).map(|index| json!({ "c0": index })))
        .expect("a table")
        .placed();
    assert_eq!((rows(&wide), &wide["total"]), (Some(99), &json!(150)));
}

#[test]
fn when_it_was_read_and_where_it_is_from_stand_beside_the_rows() {
    let placed = table()
        .as_of("2026-12-14T06:00:00Z")
        .expect("a moment")
        .source("dispatch log")
        .placed();
    assert_eq!(
        (&placed["asOf"], &placed["source"]),
        (&json!("2026-12-14T06:00:00Z"), &json!("dispatch log"))
    );
    assert_eq!(
        refusal(table().as_of("14 December")),
        r#""14 December" is no date and time. Write it as "2026-12-14T06:00:00Z""#
    );
    assert_eq!(
        refusal(table().as_of("2026-12-14")),
        r#""2026-12-14" is no date and time. Write it as "2026-12-14T06:00:00Z""#
    );
}

#[test]
fn every_refusal_says_what_was_wrong_and_in_which_record() {
    let with = |record: Value| {
        let records = vec![json!({ "depot": "Harbour", "parcels": 1 }), record];
        Dataset::from_records(columns(), records).expect_err("a refusal")
    };
    let cases = [
        (
            json!([1, 2]),
            "record 1: it is a list, and a record is an object with a member for each column",
        ),
        (
            json!("Quay"),
            "record 1: it is a text, and a record is an object with a member for each column",
        ),
        (
            json!({ "parcels": 4 }),
            r#"record 1: it has no "depot", which names its row"#,
        ),
        (
            json!({ "depot": null }),
            r#"record 1: it has no "depot", which names its row"#,
        ),
        (
            json!({ "depot": "" }),
            "record 1: its key is empty, and a row is told apart by it",
        ),
        (
            json!({ "depot": true }),
            r#"record 1: its "depot" is true or false, and the column takes a text or a number"#,
        ),
        (
            json!({ "depot": "Quay", "parcels": "many" }),
            r#"record 1: its "parcels" is a text, and the column takes a number"#,
        ),
        (
            json!({ "depot": "Quay", "parcels": "12" }),
            r#"record 1: its "parcels" is a text, and the column takes a number"#,
        ),
        (
            json!({ "depot": "Quay", "parcels": [1] }),
            r#"record 1: its "parcels" is a list, and the column takes a number"#,
        ),
        (
            json!({ "depot": "Quay", "opened": "last year" }),
            r#"record 1: its "opened" is a text, and the column takes a day such as "2026-12-07""#,
        ),
        (
            json!({ "depot": "Quay", "opened": "2026-02-30" }),
            r#"record 1: its "opened" is a text, and the column takes a day such as "2026-12-07""#,
        ),
        (
            json!({ "depot": "Quay", "opened": 20_261_207 }),
            r#"record 1: its "opened" is a number, and the column takes a day such as "2026-12-07""#,
        ),
        (
            json!({ "depot": "Harbour" }),
            r#"record 1: its key is the key of record 0 too. Name the member that tells them apart, with from_keyed_records"#,
        ),
    ];
    for (record, says) in cases {
        let error = with(record);
        assert_eq!(error.to_string(), says);
        // The key is there for the application, where the record has one that another has too.
        let key = says.contains("the key of record").then_some("Harbour");
        assert_eq!((error.record(), error.key()), (Some(1), key));
    }
    let keyed = |record: Value| {
        refusal(Dataset::from_keyed_records(
            "id",
            columns(),
            [json!({ "id": 1, "depot": "Quay" }), record],
        ))
    };
    assert_eq!(
        keyed(json!({ "depot": "Quay" })),
        r#"record 1: its key "id" is missing, and a key is a text or a number"#
    );
    assert_eq!(
        keyed(json!({ "id": {}, "depot": "Quay" })),
        r#"record 1: its key "id" is an object, and a key is a text or a number"#
    );
    assert_eq!(
        keyed(json!({ "id": "1", "depot": "Pier" })),
        r#"record 1: its key is the key of record 0 too. Name the member that tells them apart, with from_keyed_records"#
    );

    // The error goes to a log as it is, so it holds nothing of what a record says, whatever was wrong with it.
    let person = "Ann Smith, 14 Mill Lane";
    let two = [
        Column::text("depot", "Depot"),
        Column::number("owed", "Owed"),
    ];
    let owes = |depot: Value, owed: Value| json!({ "depot": depot, "owed": owed });
    let of = |records: [Value; 2]| Dataset::from_records(two.clone(), records);
    let share = |owed: Value| {
        let table = of([owes(json!("Quay"), json!(1)), owes(json!(person), owed)]);
        table.expect("a table").share_of("owed", "Share")
    };
    for error in [
        of([
            owes(json!("Quay"), json!(1)),
            owes(json!("Pier"), json!(person)),
        ]),
        of([owes(json!(person), json!(1)), owes(json!(person), json!(2))]),
        share(Value::Null),
        share(json!(-14)),
    ] {
        let said = refusal(error);
        assert!(
            !said.contains("Ann") && !said.contains("14") && said.contains("record"),
            "{said}"
        );
    }

    // What is wrong with the columns is about no record.
    let none: [Value; 0] = [];
    let no_columns = Dataset::from_records([], &none).expect_err("a refusal");
    assert_eq!(
        (no_columns.to_string().as_str(), no_columns.record()),
        ("a table needs a column. The first one names each row", None)
    );
    assert_eq!(
        refusal(Dataset::from_records(
            [Column::text("a", "A"), Column::text("a", "B")],
            &none
        )),
        r#"two columns have the key "a""#
    );
    assert_eq!(
        refusal(Dataset::from_records([Column::text("", "A")], &none)),
        "column 0 has an empty key"
    );
    assert_eq!(
        refusal(Dataset::from_records(
            [Column::text("a", "A"), Column::text("b", "B").unit("kg")],
            &none
        )),
        r#"the column "b" has a unit, and only a column of numbers after the first takes one"#
    );
    assert_eq!(
        refusal(Dataset::from_records(
            [Column::number("a", "A").unit("kg")],
            &none
        )),
        r#"the column "a" has a unit, and only a column of numbers after the first takes one"#
    );
}

#[test]
fn a_figure_holds_two_numbers_and_never_their_difference() {
    let figure = Figure::new(48_210)
        .and_then(|figure| figure.previous(45_310))
        .expect("a figure");
    let placed = figure
        .period("week 49")
        .good(Good::Up)
        .unit("EUR")
        .text("EUR 48,210")
        .as_of("2026-12-14T06:00:00Z")
        .expect("a moment")
        .placed();
    assert_eq!(
        placed,
        json!({ "value": 48210, "previous": 45310, "text": "EUR 48,210", "unit": "EUR", "period": "week 49", "asOf": "2026-12-14T06:00:00Z", "good": "up" })
    );
    assert_eq!(placed["value"].to_string(), "48210");
    assert_eq!(
        Figure::new(96.2)
            .expect("a figure")
            .good(Good::Down)
            .placed(),
        json!({ "value": 96.2, "good": "down" })
    );
    assert_eq!(
        Figure::new(-0.5).expect("a figure").placed(),
        json!({ "value": -0.5 })
    );

    assert_eq!(
        refusal(Figure::new(f64::NAN)),
        "the value is NaN, which is no number that a figure can show"
    );
    assert_eq!(
        refusal(Figure::new(1).and_then(|figure| figure.previous(f64::INFINITY))),
        "the number of the period before is inf, which is no number that a figure can show"
    );
    assert_eq!(
        refusal(Figure::new(1).and_then(|figure| figure.as_of("yesterday"))),
        r#""yesterday" is no date and time. Write it as "2026-12-14T06:00:00Z""#
    );
}

/// The catalog "Forma Data", as `@getforma/a2ui-data` generates its document.
fn data_catalog() -> Vec<Arc<Catalog>> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/a2ui-data/src/generated/catalog.json"
    );
    let text = std::fs::read_to_string(path).expect("the document of the catalog");
    let document: Value = serde_json::from_str(&text).expect("JSON");
    vec![Arc::new(Catalog::from_json(&document).expect("a catalog"))]
}

/// What an application's handler answers with when something is wrong: its own type, which takes both.
#[derive(Debug)]
#[allow(dead_code)]
enum Failure {
    Data(DatasetError),
    Surface(Vec<Problem>),
}
impl From<DatasetError> for Failure {
    fn from(error: DatasetError) -> Self {
        Self::Data(error)
    }
}
impl From<Vec<Problem>> for Failure {
    fn from(problems: Vec<Problem>) -> Self {
        Self::Surface(problems)
    }
}

/// The first table of `packages/a2ui-data/README.md`, line for line: `packages/a2ui-data/tests/catalog.test.ts` holds the two together.
#[rustfmt::skip]
fn first_table(records: Vec<Value>, catalogs: Vec<Arc<Catalog>>) -> Result<Surface, Failure> {
    // README
    let depot = Column::text("depot", "Depot");
    let parcels = Column::number("parcels", "Parcels");
    let table = Dataset::from_records([depot, parcels], &records)?
        .share_of("parcels", "Share")?
        .sorted_by("parcels", Order::Descending)?
        .source("dispatch log");
    let shown = Table::new().title("Parcels by depot").data(path("/app/depots"));
    let mut surface = Surface::new("depots", &catalogs)?;
    surface.add("root", shown)?;
    surface.data("/app/depots", table.placed())?;
    // README
    Ok(surface)
}

#[test]
fn the_first_table_of_the_readme_is_a_surface_of_the_catalog() {
    let records = vec![
        json!({ "depot": "Harbour", "parcels": 9870, "revenue": 39480 }),
        json!({ "depot": "Northgate", "parcels": 12840, "revenue": 51360.5 }),
        json!({ "depot": "Hillcrest", "parcels": 5690, "revenue": null }),
    ];
    let surface = first_table(records, data_catalog()).expect("a surface");
    let paint = serde_json::to_value(surface.paint().expect("a message")).expect("JSON");
    let placed = &paint["createSurface"]["dataModel"]["app"]["depots"];
    assert_eq!(placed["source"], "dispatch log");
    assert_eq!(
        placed["rows"],
        json!([
            { "key": "Northgate", "name": "Northgate", "cells": [{ "value": 45.2 }, { "value": 12840 }] },
            { "key": "Harbour", "name": "Harbour", "cells": [{ "value": 34.8 }, { "value": 9870 }] },
            { "key": "Hillcrest", "name": "Hillcrest", "cells": [{ "value": 20 }, { "value": 5690 }] },
        ])
    );
}

#[test]
fn what_is_placed_is_what_the_catalog_declares_for_a_table_and_a_figure() {
    let catalogs = data_catalog();
    let mut surface = Surface::new("s", &catalogs).expect("a surface");
    let whole = table()
        .share_of("parcels", "Share")
        .and_then(|table| table.sorted_by("late", Order::Ascending));
    let whole = whole
        .and_then(|table| table.as_of("2026-12-14T06:00:00Z"))
        .expect("a table")
        .source("dispatch log");
    let cut = whole.clone().first(2).expect("two rows");
    // Written in place, the data is held to the catalog's own type of it.
    for (id, placed) in [
        ("whole", whole.placed()),
        ("cut", cut.placed()),
        (
            "none",
            Dataset::from_records(columns(), Vec::<Value>::new())
                .expect("a table")
                .placed(),
        ),
    ] {
        let added = surface.component(id, "Table", json!({ "title": "Depots", "data": placed }));
        assert!(added.is_ok(), "{id}: {:?}", added.err());
    }
    let figure = Figure::new(96.2)
        .and_then(|figure| figure.previous(95))
        .expect("a figure")
        .unit("percent")
        .period("November")
        .good(Good::Up);
    let added = surface.component(
        "figure",
        "Figure",
        json!({ "label": "On time", "figure": figure.placed() }),
    );
    assert!(added.is_ok(), "{:?}", added.err());

    // And the catalog would say so: a row without its cells, and a number as words.
    let wrong = surface.component(
        "wrong",
        "Table",
        json!({ "title": "Depots", "data": { "columns": [], "rows": [{ "key": "a" }] } }),
    );
    assert!(wrong.is_err());
    let wrong = surface.component(
        "wrong",
        "Figure",
        json!({ "label": "On time", "figure": { "value": "many" } }),
    );
    assert!(wrong.is_err());
}

/// The example of the crate's README: its lines run here, and each of them stands there.
#[test]
fn the_example_of_the_readme_gives_what_it_says() -> Result<(), DatasetError> {
    let readme = include_str!("../README.md");
    let records = [
        json!({ "depot": "Northgate", "parcels": 12840, "revenue": 51360.5 }),
        json!({ "depot": "Harbour", "parcels": 9870, "revenue": null }),
    ];
    let columns = [
        Column::text("depot", "Depot"),
        Column::number("parcels", "Parcels"),
        Column::number("revenue", "Revenue").unit("EUR"),
    ];
    let table = Dataset::from_records(columns, &records)?
        .share_of("parcels", "Share")?
        .sorted_by("parcels", Order::Descending)?
        .as_of("2026-12-14T06:00:00Z")?
        .source("dispatch log");
    let first = json!([{ "value": 56.5 }, { "value": 12840 }, { "value": 51360.5 }]);
    assert_eq!(table.placed()["rows"][0]["cells"], first);
    assert_eq!(table.placed()["rows"][1]["cells"][2], json!({}));
    let figure = Figure::new(48210)?
        .previous(45310)?
        .period("week 49")
        .good(Good::Up);
    let placed = json!({ "value": 48210, "previous": 45310, "period": "week 49", "good": "up" });
    assert_eq!(figure.placed(), placed);
    for line in [
        r#"    json!({ "depot": "Northgate", "parcels": 12840, "revenue": 51360.5 }),"#,
        r#"    json!({ "depot": "Harbour", "parcels": 9870, "revenue": null }),"#,
        r#"let columns = [Column::text("depot", "Depot"), Column::number("parcels", "Parcels"), Column::number("revenue", "Revenue").unit("EUR")];"#,
        "let table = Dataset::from_records(columns, &records)?",
        r#"    .share_of("parcels", "Share")?"#,
        r#"    .sorted_by("parcels", Order::Descending)?"#,
        r#"    .as_of("2026-12-14T06:00:00Z")?"#,
        r#"assert_eq!(table.placed()["rows"][0]["cells"], json!([{ "value": 56.5 }, { "value": 12840 }, { "value": 51360.5 }]));"#,
        r#"assert_eq!(table.placed()["rows"][1]["cells"][2], json!({}));"#,
        r#"let figure = Figure::new(48210)?.previous(45310)?.period("week 49").good(Good::Up);"#,
        r#"assert_eq!(figure.placed(), json!({ "value": 48210, "previous": 45310, "period": "week 49", "good": "up" }));"#,
    ] {
        assert!(readme.contains(line), "the README has no line {line:?}");
    }
    Ok(())
}
