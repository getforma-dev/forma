//! The catalog "Forma Data" in the first HTML (FORMA-604, docs/design/agent-ui/DATA-CATALOG.md section 5): a table and a
//! figure are there with every number as text and its unit in sight, drawn by the views that the page draws with.
//!
//! `fixtures/data-catalog` is what `@getforma/build` writes for an application that names the package
//! `@getforma/a2ui-data`: `packages/build/tests/catalog-views.test.ts` holds it to that, and writes it again with
//! `FORMA_WRITE_FIXTURE=1`. Whether a page takes this HTML over node by node is held in a browser, by the group
//! "every entry of the gallery of Forma Data" of `packages/a2ui/e2e/server-parity.spec.ts`.

use std::sync::Arc;

use forma_a2ui::dataset::{Column, Dataset, Figure, Good, Order};
use forma_a2ui::ssr::{render, RenderError, Views};
use forma_a2ui::{Catalog, Surface};
use serde_json::{json, Value};

use super::support::{json_of, page, root, tags_of, tree_of, words_of, Tag};

const FIXTURE: &str = "crates/forma-a2ui/tests/fixtures/data-catalog";

/// The catalog with its views, as a server has them when it starts.
fn stage() -> (Vec<Arc<Catalog>>, Vec<Views>) {
    let document = json_of("packages/a2ui-data/src/generated/catalog.json");
    let catalog = Arc::new(Catalog::from_json(&document).expect("a catalog"));
    let manifest = json_of(&format!("{FIXTURE}/manifest.json"));
    let listed = &manifest["catalogs"][catalog.id()];
    let files = listed["views"].as_object().expect("the views").iter();
    let modules = files.map(|(name, file)| {
        let file = root().join(FIXTURE).join(file.as_str().expect("a file"));
        (name.clone(), std::fs::read(file).expect("a compiled view"))
    });
    let views = Views::new(
        Arc::clone(&catalog),
        &listed["server"],
        modules.collect::<Vec<_>>(),
    );
    (
        vec![catalog],
        vec![views.unwrap_or_else(|errors| panic!("{errors:#?}"))],
    )
}

fn drawn(component: &str, settings: Value, data: Value) -> Result<String, RenderError> {
    let (catalogs, views) = stage();
    let mut surface = Surface::new("s", &catalogs).expect("a surface");
    surface
        .component("root", component, settings)
        .unwrap_or_else(|problems| panic!("{problems:#?}"));
    surface
        .data("/", data)
        .unwrap_or_else(|problems| panic!("{problems:#?}"));
    render(&surface, &views, &page()).map(|html| html.as_str().to_owned())
}

fn depots() -> Dataset {
    let records = [
        json!({ "depot": "Northgate", "parcels": 12840, "revenue": 51360.5, "opened": "2021-11-15" }),
        json!({ "depot": "Harbour", "parcels": 9870, "revenue": -120, "opened": null }),
        json!({ "depot": "Hillcrest", "parcels": 5690, "revenue": null, "opened": "2016-06-30" }),
    ];
    let columns = [
        Column::text("depot", "Depot"),
        Column::number("parcels", "Parcels"),
        Column::number("revenue", "Revenue").unit("EUR"),
        Column::date("opened", "Opened"),
    ];
    let table = Dataset::from_records(columns, &records)
        .and_then(|table| table.share_of("parcels", "Share"));
    let table = table.and_then(|table| table.sorted_by("parcels", Order::Descending));
    table
        .and_then(|table| table.as_of("2026-12-14T06:00:00Z"))
        .expect("a table")
        .source("dispatch log")
}

fn table(more: Value) -> Value {
    let mut settings = json!({ "title": "Parcels by depot", "data": { "@path": "/app/depots" } });
    for (name, value) in more.as_object().into_iter().flatten() {
        settings[name] = value.clone();
    }
    settings
}

/// The tags with this class, in order.
fn with_class<'t>(tags: &'t [Tag], class: &str) -> Vec<&'t Tag> {
    tags.iter()
        .filter(|tag| {
            tag.get("class")
                .is_some_and(|classes| classes.split(' ').any(|each| each == class))
        })
        .collect()
}

#[test]
fn a_table_is_in_the_first_html_with_every_number_as_text_and_its_unit_in_the_heading() {
    let html = drawn(
        "Table",
        table(json!({})),
        json!({ "app": { "depots": depots().placed() } }),
    )
    .expect("HTML");
    let tree = tree_of(&html);
    // Every word, in the order of the page: the caption, a heading with its unit, then each row with its numbers as
    // the data holds them, a day as it is written, and nothing in an empty cell. When it was read and where it is from.
    assert_eq!(
        words_of(tree),
        "Parcels by depot Depot Share percent Parcels Revenue EUR Opened \
         Northgate 45.2 12840 51360.5 2021-11-15 \
         Harbour 34.8 9870 -120 \
         Hillcrest 20 5690 2016-06-30 \
         2026-12-14T06:00:00Z dispatch log"
    );
    let tags = tags_of(tree);
    let named = |name: &str| {
        tags.iter()
            .filter(|tag| tag.name == name)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        (
            named("table").len(),
            named("caption").len(),
            named("tr").len(),
            named("td").len()
        ),
        (1, 1, 4, 12)
    );
    // A heading for each column, which says what its cells hold and how the rows stand by it, and one for each row.
    let headings: Vec<_> = named("th")
        .iter()
        .map(|tag| (tag.get("scope"), tag.get("data-kind"), tag.get("aria-sort")))
        .collect();
    assert_eq!(
        headings,
        [
            (Some("col"), Some("text"), Some("none")),
            (Some("col"), Some("number"), Some("none")),
            (Some("col"), Some("number"), Some("descending")),
            (Some("col"), Some("number"), Some("none")),
            (Some("col"), Some("date"), Some("none")),
            (Some("row"), None, None),
            (Some("row"), None, None),
            (Some("row"), None, None),
        ]
    );
    // Without the action a heading is no button. Nothing can be pressed in this HTML.
    assert_eq!(named("button").len(), 0);
    // A number stands in the element for numbers, where a stylesheet finds it, and what only a page writes is empty.
    assert!(tree.contains(r#"<span class="a2ui-number">"#));
    assert_eq!(with_class(&tags, "a2ui-number").len(), 12);
    assert_eq!(with_class(&tags, "a2ui-said").len(), 16);
    assert_eq!(with_class(&tags, "a2ui-table-count").len(), 1);
    assert!(!tree.contains("no value") && !tree.contains("No rows"));
}

#[test]
fn a_table_that_sorts_and_has_more_rows_has_its_buttons_and_the_one_for_more_is_hidden_until_the_page_runs(
) {
    let actions = json!({
        "sortBy": { "@path": "/sort/by" }, "descending": { "@path": "/sort/descending" },
        "sort": { "event": { "name": "sort_rows", "context": { "by": { "@path": "/sort/by" }, "descending": { "@path": "/sort/descending" } } } },
        "more": { "event": { "name": "more_rows" } },
    });
    let cut = depots().first(2).expect("two rows");
    let html = drawn(
        "Table",
        table(actions),
        json!({ "app": { "depots": cut.placed() } }),
    )
    .expect("HTML");
    let tags = tags_of(tree_of(&html));
    let buttons: Vec<_> = tags.iter().filter(|tag| tag.name == "button").collect();
    // One for each heading, which carries the key of its column for the press, and the one under the rows.
    let keys: Vec<_> = buttons
        .iter()
        .filter_map(|tag| tag.get("data-key"))
        .collect();
    assert_eq!(
        keys,
        ["depot", "parcelsShare", "parcels", "revenue", "opened"]
    );
    let [more] = with_class(&tags, "a2ui-table-more")[..] else {
        panic!("one button for more")
    };
    assert_eq!(
        (more.name.as_str(), more.get("hidden")),
        ("button", Some(""))
    );
    // The rows that were placed, and no sentence about the rest: a server cannot count, and the page says it.
    assert_eq!(tags.iter().filter(|tag| tag.name == "tr").count(), 3);
    assert!(!words_of(tree_of(&html)).contains("of 3"));
}

#[test]
fn a_figure_has_its_name_its_number_and_its_unit_and_no_change_before_the_page_runs() {
    let figure = Figure::new(181_440.5)
        .and_then(|figure| figure.previous(196_200))
        .expect("a figure");
    let figure = figure.unit("EUR").period("week 49").good(Good::Up);
    let settings = json!({ "label": "Revenue this week", "figure": { "@path": "/app/revenue" } });
    let html = drawn(
        "Figure",
        settings.clone(),
        json!({ "app": { "revenue": figure.placed() } }),
    )
    .expect("HTML");
    assert_eq!(words_of(tree_of(&html)), "Revenue this week 181440.5 EUR");
    let tags = tags_of(tree_of(&html));
    let [whole] = with_class(&tags, "a2ui-figure")[..] else {
        panic!("one figure")
    };
    let [change] = with_class(&tags, "a2ui-figure-change")[..] else {
        panic!("one place for the change")
    };
    // The first values of what the page works out: no direction, and no colour.
    assert_eq!(
        (whole.get("data-tone"), change.get("data-direction")),
        (Some("plain"), Some("none"))
    );

    // The application's own words stand in place of the number, and a figure with nothing at its path has its name.
    let own = Figure::new(7.4).expect("a figure").text("7 h 24 min");
    let html = drawn(
        "Figure",
        settings.clone(),
        json!({ "app": { "revenue": own.placed() } }),
    )
    .expect("HTML");
    assert_eq!(words_of(tree_of(&html)), "Revenue this week 7 h 24 min 7.4");
    let html = drawn("Figure", settings, json!({})).expect("HTML");
    assert_eq!(words_of(tree_of(&html)), "Revenue this week");
}

#[test]
fn the_weight_of_a_table_and_of_a_figure_is_written_as_the_basic_catalogs_is() {
    let data = json!({ "app": { "depots": depots().placed(), "week": { "value": 1 } } });
    let figure = |weight: Value| json!({ "label": "Week", "figure": { "@path": "/app/week" }, "weight": weight });
    let style = |component: &str, settings: Value| {
        let html = drawn(component, settings, data.clone()).expect("HTML");
        let tags = tags_of(tree_of(&html));
        let root = tags.iter().find(|tag| tag.get("data-a2ui-id").is_some());
        let style = root.expect("the component").get("style");
        style.map(str::to_owned)
    };
    let grows = |weight: &str| Some(format!("flex-grow: {weight};"));
    assert_eq!(style("Table", table(json!({ "weight": 2 }))), grows("2"));
    assert_eq!(style("Figure", figure(json!(0.5))), grows("0.5"));
    // Without one there is no style, and what a browser writes with an exponent is left to the page.
    assert_eq!(style("Table", table(json!({}))), None);
    assert_eq!(style("Figure", figure(json!(1e21))), None);
}

#[test]
fn every_string_of_a_table_and_a_figure_is_escaped() {
    let hostile = r#"<img src=x onerror=alert(1)>"&'"#;
    let data = json!({ "app": {
        "depots": {
            "asOf": hostile, "source": hostile,
            "columns": [{ "key": hostile, "label": hostile, "unit": hostile }, { "key": "b", "label": hostile, "kind": "number", "unit": hostile }],
            "rows": [{ "key": hostile, "name": hostile, "cells": [{ "text": hostile }] }],
        },
        "figure": { "value": 1, "text": hostile, "unit": hostile, "period": hostile },
    } });
    let html = drawn(
        "Table",
        table(json!({ "title": hostile, "sort": { "event": { "name": "sort_rows" } } })),
        data.clone(),
    )
    .expect("HTML");
    let tree = tree_of(&html);
    assert!(!tree.contains("<img") && !tree.contains("onerror=alert(1)>\""));
    // Nine texts, and three attributes: the key of a column on its heading and on its button, and the key of a row.
    assert_eq!(
        tree.matches("&lt;img src=x onerror=alert(1)&gt;").count(),
        12
    );
    let tags = tags_of(tree);
    let button = tags
        .iter()
        .find(|tag| tag.name == "button")
        .expect("a heading that sorts");
    assert_eq!(
        button.get("data-key"),
        Some("&lt;img src=x onerror=alert(1)&gt;&quot;&amp;'")
    );

    let html = drawn(
        "Figure",
        json!({ "label": hostile, "figure": { "@path": "/app/figure" } }),
        data,
    )
    .expect("HTML");
    let tree = tree_of(&html);
    assert!(!tree.contains("<img"));
    assert_eq!(
        tree.matches("&lt;img src=x onerror=alert(1)&gt;").count(),
        3
    );
}

#[test]
fn a_thousand_rows_are_drawn_and_a_table_past_what_the_first_html_holds_is_left_to_the_page() {
    let records = (0..5_000).map(|index| json!({ "n": format!("r{index}"), "v": index }));
    let whole = Dataset::from_records(
        [Column::text("n", "Name"), Column::number("v", "Value")],
        records,
    )
    .expect("a table");
    let rows = |count: usize| {
        let placed = whole.clone().first(count).expect("so many rows").placed();
        drawn(
            "Table",
            table(json!({})),
            json!({ "app": { "depots": placed } }),
        )
    };
    let html = rows(1_000).expect("HTML");
    assert_eq!(
        tags_of(tree_of(&html))
            .iter()
            .filter(|tag| tag.name == "tr")
            .count(),
        1_001
    );
    // The most rows that a surface holds are more HTML than a first response may carry (`MAX_HTML`). The server then
    // writes nothing of the surface, and the page draws it from the stream.
    assert_eq!(rows(4_999), Err(RenderError::TooLarge));
}
