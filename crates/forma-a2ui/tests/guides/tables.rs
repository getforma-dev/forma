//! The Rust of `docs/agent-ui/tables.md`, word for word, and tests that hold what the guide says of it.
//!
//! The page of the tests is the fixture of `kit`, with the views of Forma Data beside it: `fixtures/data-catalog` is
//! what `@getforma/build` writes for an application that names the package `@getforma/a2ui-data`.

use std::sync::Mutex;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use forma_a2ui::conversation::{Conversations, Setup};
use forma_server::{assets, RenderCtx};
use ring::digest::{digest, SHA384};
use rust_embed::Embed;

use crate::kit::{refused, words, Home, Server, You};

const GUIDE: &str = include_str!("../../../../docs/agent-ui/tables.md");

/// The first block of the guide: the smallest table.
mod smallest {
    use std::sync::Arc;

    use forma_a2ui::conversation::Failed;
    use forma_a2ui::data::Table;
    use forma_a2ui::dataset::{Column, Dataset};
    use forma_a2ui::typed::path;
    use forma_a2ui::{Catalog, Surface};
    use serde::Serialize;

    /// A bread, as a query of your database would return it.
    #[derive(Serialize)]
    struct Bread {
        bread: String,
        sold: u32,
    }

    /// The screen of the week: one table.
    fn week(breads: &[Bread], catalogs: &[Arc<Catalog>]) -> Result<Surface, Failed> {
        let columns = [Column::text("bread", "Bread"), Column::number("sold", "Sold")];
        let table = Dataset::from_records(columns, breads)?;
        let mut surface = Surface::new("week", catalogs)?;
        surface
            .add("root", Table::new().title("Bread this week").data(path("/app/breads")))?
            .data("/app/breads", table.placed())?;
        Ok(surface)
    }

    /// The screen of the block with two breads, for the tests below.
    pub(super) fn screen(catalogs: &[Arc<Catalog>]) -> Result<Surface, Failed> {
        let breads = [("Rye", 412), ("Wheat", 367)];
        week(&breads.map(|(bread, sold)| Bread { bread: bread.to_owned(), sold }), catalogs)
    }
}

use std::sync::Arc;

use forma_a2ui::basic::{Column, Row};
use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};
use forma_a2ui::dataset::{self, Dataset, DatasetError, Figure, Good, Order};
use forma_a2ui::typed::path;
use forma_a2ui::{basic, data, Catalog, Surface};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The rows that a person sees first, and how many more a press brings.
const ROWS: usize = 5;

/// A bread, as a query of your database would return it.
#[derive(Serialize)]
struct Bread {
    bread: String,
    sold: u32,
    /// In euros. Nothing for a bread that is given away.
    takings: Option<f64>,
    /// The day it was first baked, as `2019-03-04`.
    since: String,
}

/// How a person looks at the table. It is what a thread remembers.
#[derive(Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct View {
    by: String,
    descending: bool,
    rows: usize,
}

impl Default for View {
    fn default() -> Self {
        Self { by: "sold".to_owned(), descending: true, rows: ROWS }
    }
}

/// The bakery: what the till recorded this week, and the loaves of the week before.
struct Bakery {
    breads: Vec<Bread>,
    last_week: u32,
    /// What `failed` heard, for the tests.
    log: Mutex<Vec<String>>,
}

/// The table of the week, as one person looks at it.
fn table(breads: &[Bread], view: &View) -> Result<Dataset, DatasetError> {
    let columns = [
        dataset::Column::text("bread", "Bread"),
        dataset::Column::number("sold", "Sold"),
        dataset::Column::number("takings", "Takings").unit("EUR"),
        dataset::Column::date("since", "Baked since"),
    ];
    let order = if view.descending { Order::Descending } else { Order::Ascending };
    // The share and the order are of all the records, and the cut comes last.
    Ok(Dataset::from_records(columns, breads)?
        .share_of("sold", "Share")?
        .sorted_by(&view.by, order)?
        .first(view.rows)?
        .as_of("2027-01-31T18:00:00Z")?
        .source("the till"))
}

/// The two figures of the week: the loaves with those of the week before, and the takings.
fn figures(bakery: &Bakery) -> Result<[Figure; 2], DatasetError> {
    let loaves: u32 = bakery.breads.iter().map(|bread| bread.sold).sum();
    let takings: f64 = bakery.breads.iter().filter_map(|bread| bread.takings).sum();
    let sold = Figure::new(loaves)?.previous(bakery.last_week)?.period("the week before").good(Good::Up);
    // A sum of amounts has more decimals than an amount, and the first HTML shows every one that is placed. So round it.
    Ok([sold, Figure::new((takings * 100.0).round() / 100.0)?.unit("EUR")])
}

/// The screen of the week: two figures side by side, and the table under them.
fn week(bakery: &Bakery, view: &View, catalogs: &[Arc<Catalog>]) -> Result<Surface, Failed> {
    let [sold, taken] = figures(bakery)?;
    let breads = table(&bakery.breads, view)?;
    // A press on a heading writes `/view`, and the event `sort_rows` brings what stands there.
    let sorted = data::Table::new()
        .title("Bread this week")
        .data(path("/app/breads"))
        .sort_by(path("/view/by"))
        .descending(path("/view/descending"))
        .sort(data::TableSort::new())
        .more(data::TableMore::new());
    let mut surface = Surface::new("week", catalogs)?;
    surface
        .add("root", Column::new().children(["figures", "breads"]))?
        .add("figures", Row::new().children(["sold", "taken"]))?
        .add("sold", data::Figure::new().label("Loaves sold").figure(path("/app/sold")).weight(1))?
        .add("taken", data::Figure::new().label("Takings").figure(path("/app/taken")).weight(1))?
        .add("breads", sorted)?
        .data("/app/sold", sold.placed())?
        .data("/app/taken", taken.placed())?
        .data("/app/breads", breads.placed())?
        .data("/view", json!({ "by": view.by, "descending": view.descending }))?;
    Ok(surface)
}

/// The keys of the columns, with that of the share.
const COLUMNS: [&str; 5] = ["bread", "soldShare", "sold", "takings", "since"];

impl Conversation for Bakery {
    type Owner = You;
    type State = View;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(week(self, showing.state, showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if let Some(press) = turn.pressed("sort_rows") {
            // The key is what the page sent. Only a column of the table is taken.
            let named = press.text("by");
            let by = COLUMNS.into_iter().find(|key| *key == named);
            let descending = press.context.get("descending") == Some(&json!(true));
            if let Some(by) = by {
                turn.state.by = by.to_owned();
                turn.state.descending = descending;
            }
        }
        if turn.pressed("more_rows").is_some() {
            turn.state.rows = (turn.state.rows + ROWS).min(self.breads.len());
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

/// Twelve breads that are nobody's, and what a till could have recorded of them in a week.
fn bakery() -> Bakery {
    let week = [
        ("Rye", 412, Some(1318.4), "2012-03-01"),
        ("Wheat", 367, Some(990.9), "2012-03-01"),
        ("Spelt", 198, Some(752.4), "2015-09-14"),
        ("Seeded", 305, Some(1128.5), "2016-02-01"),
        ("Sourdough", 288, Some(1209.6), "2018-05-07"),
        ("Baguette", 521, Some(1042.0), "2013-06-10"),
        ("Ciabatta", 143, Some(414.7), "2019-03-04"),
        ("Pretzel", 264, Some(396.0), "2014-10-20"),
        ("Milk roll", 179, Some(214.8), "2020-01-13"),
        ("Raisin", 96, Some(316.8), "2021-11-08"),
        ("Potato", 88, Some(281.6), "2023-04-17"),
        // Given away at the end of the day, so it has no takings.
        ("Day-old", 37, None, "2024-09-02"),
    ];
    let breads = week.map(|(bread, sold, takings, since)| Bread {
        bread: bread.to_owned(),
        sold,
        takings,
        since: since.to_owned(),
    });
    Bakery { breads: breads.into(), last_week: 2_754, log: Mutex::default() }
}

/// The views of Forma Data, as a build writes them.
#[derive(Embed)]
#[folder = "tests/fixtures/data-catalog/"]
struct DataViews;

/// The page of `kit`.
#[derive(Embed)]
#[folder = "tests/fixtures/served-page/"]
struct Built;

/// A file of the build, from either folder.
fn file(name: &str) -> Option<Vec<u8>> {
    let found = assets::asset_bytes::<Built>(name).or_else(|| assets::asset_bytes::<DataViews>(name));
    found.map(|bytes| bytes.to_vec())
}

/// The manifest of a build that names both catalogs: that of the page, with the views of Forma Data listed in it as
/// the build lists every file, by its digest.
fn manifest() -> String {
    let read = |text: String| serde_json::from_str::<Value>(&text).expect("JSON");
    let mut whole = read(assets::asset::<Built>("manifest.json").expect("the manifest"));
    let data = read(assets::asset::<DataViews>("manifest.json").expect("the manifest"));
    for (id, listed) in data["catalogs"].as_object().expect("the catalogs") {
        for name in listed["views"].as_object().expect("the views").values().filter_map(Value::as_str) {
            let integrity = format!("sha384-{}", STANDARD.encode(digest(&SHA384, &file(name).expect("a view"))));
            whole["assets"][name] = json!({ "immutable": true, "integrity": integrity });
        }
        whole["catalogs"][id] = listed.clone();
    }
    whole.to_string()
}

/// The server of a conversation that draws with both catalogs.
fn start<C: Conversation<Owner = You>>(app: C) -> Server<C> {
    let (page, manifest) = (crate::kit::page(), manifest());
    let talk = crate::kit::with_setup(&page, |setup| {
        let catalogs = &[basic::CATALOG, data::CATALOG];
        Conversations::new(app, Setup { catalogs, manifest: &manifest, file: &file, ..setup })
    });
    Server::of(talk.expect("it starts"))
}

/// The first HTML of the page for the thread `name`.
async fn document<C: Conversation<Owner = You>>(server: &Server<C>, name: &str) -> String {
    let ctx = server.talk.serve(&You, name, RenderCtx::new()).await;
    crate::kit::page().render(&Home {}, &ctx).expect("the page").into_parts_unchecked().html
}

/// The smallest table, as a conversation.
struct Small;

impl Conversation for Small {
    type Owner = You;
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(smallest::screen(showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        panic!("{failure}");
    }
}

/// The words of the surface in a document.
fn shown(html: &str) -> String {
    words(html.split("data-forma-place").nth(1).expect("the place"))
}

#[tokio::test]
async fn the_smallest_table_is_in_the_first_html_with_its_caption_its_headings_and_its_rows() {
    let server = start(Small);
    let html = document(&server, "week").await;
    assert_eq!(shown(&html), r#"="orders" Assistant Bread this week Bread Sold Rye 412 Wheat 367"#);
    // A table as a screen reader walks it: a caption, a heading for each column and for each row.
    for part in ["<table><caption", r#"<th scope="col""#, r#"<th scope="row""#] {
        assert!(html.contains(part), "{part}");
    }
    // Without the two events its headings are no buttons.
    assert!(!html.split("<thead>").nth(1).unwrap_or_default().contains("<button"), "{html}");
}

/// A row of the table in the guide that shows what the first HTML has.
fn row(cells: &[&str]) -> String {
    format!("| {} |", cells.join(" | "))
}

#[tokio::test]
async fn the_first_html_has_each_number_as_the_data_holds_it_its_unit_in_the_heading_and_the_order_in_aria_sort() {
    let server = start(bakery());
    let html = document(&server, "week").await;
    let expected = [
        &["Bread", "Share percent", "Sold", "Takings EUR", "Baked since"][..],
        &["Baguette", "18", "521", "1042", "2013-06-10"],
        &["Rye", "14.2", "412", "1318.4", "2012-03-01"],
        &["Wheat", "12.7", "367", "990.9", "2012-03-01"],
        &["Seeded", "10.5", "305", "1128.5", "2016-02-01"],
        &["Sourdough", "9.9", "288", "1209.6", "2018-05-07"],
    ];
    let rows: Vec<String> = expected.iter().map(|cells| cells.join(" ")).collect();
    let whole = format!(
        r#"="orders" Assistant Loaves sold 2898 Takings 8065.7 EUR Bread this week {} 2027-01-31T18:00:00Z the till"#,
        rows.join(" ")
    );
    assert_eq!(shown(&html), whole);
    // The guide shows the same rows, and the two figures.
    for cells in expected {
        assert!(GUIDE.contains(&row(cells)), "{}", row(cells));
    }
    assert!(GUIDE.contains("`2898`") && GUIDE.contains("`8065.7`"));
    // How the rows stand is in the data, and so in the first HTML, before anybody pressed.
    assert!(html.contains(r#"data-forma-key="sold" aria-sort="descending""#), "{html}");
    assert_eq!(html.matches(r#"aria-sort="none""#).count(), 4);
    let headings = html.split("<thead>").nth(1).and_then(|rest| rest.split("</thead>").next()).unwrap_or_default();
    assert_eq!(headings.matches("<button").count(), 5, "a button in each heading");
    // That it is cut is not in the first HTML: the page says it.
    assert!(!shown(&html).contains("of 12") && !shown(&html).contains("rows"), "{}", shown(&html));
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

#[tokio::test]
async fn what_is_placed_says_what_it_is_and_an_empty_cell_is_empty_and_never_zero() {
    let bakery = bakery();
    let placed =
        table(&bakery.breads, &View { by: "takings".to_owned(), descending: false, rows: 12 }).unwrap().placed();
    // Five columns, the share after the names. The unit is the column's, and the order is marked on its heading.
    let columns = json!([
        { "key": "bread", "label": "Bread" },
        { "key": "soldShare", "label": "Share", "kind": "number", "unit": "percent" },
        { "key": "sold", "label": "Sold", "kind": "number" },
        { "key": "takings", "label": "Takings", "kind": "number", "unit": "EUR", "sorted": "ascending" },
        { "key": "since", "label": "Baked since", "kind": "date" },
    ]);
    assert_eq!(placed["columns"], columns);
    let keys: Vec<&str> = columns.as_array().unwrap().iter().filter_map(|column| column["key"].as_str()).collect();
    assert_eq!(keys, COLUMNS);
    // The bread without takings comes last either way, with an empty cell.
    let rows = placed["rows"].as_array().unwrap();
    assert_eq!(rows[0]["name"], "Milk roll");
    assert_eq!(
        rows[11],
        json!({ "key": "Day-old", "name": "Day-old", "cells": [{ "value": 1.3 }, { "value": 37 }, {}, { "text": "2024-09-02" }] })
    );
    assert_eq!((placed["asOf"].as_str(), placed["source"].as_str()), (Some("2027-01-31T18:00:00Z"), Some("the till")));
    assert_eq!(placed.get("total"), None, "all twelve are there");
    // The shares are of all the records, also in a table that is cut to five.
    let cut = table(&bakery.breads, &View::default()).unwrap().placed();
    assert_eq!((cut["rows"].as_array().map(Vec::len), cut["total"].as_u64()), (Some(5), Some(12)));
    assert_eq!(cut["rows"][0]["cells"][0], json!({ "value": 18 }));
    let shares: f64 = rows.iter().filter_map(|row| row["cells"][0]["value"].as_f64()).sum();
    assert!((shares - 100.0).abs() < 0.5, "{shares}");

    // The two figures.
    let [sold, taken] = figures(&bakery).unwrap();
    assert_eq!(sold.placed(), json!({ "value": 2898, "previous": 2754, "period": "the week before", "good": "up" }));
    assert_eq!(taken.placed(), json!({ "value": 8065.7, "unit": "EUR" }));
    // One that nobody rounded is placed with every decimal, also an amount, and that is what the first HTML has.
    let unrounded = Figure::new(1.1 + 2.2).unwrap().unit("EUR").placed();
    assert_eq!(unrounded.to_string(), r#"{"unit":"EUR","value":3.3000000000000003}"#);
    let guide = GUIDE.split_whitespace().collect::<Vec<_>>().join(" ");
    let says = "Until then, and for a number without a currency, every decimal that you place is shown.";
    assert!(guide.contains(says), "{says}");
}

#[tokio::test]
async fn a_record_that_does_not_fit_its_columns_is_refused_with_its_place_and_without_its_words() {
    let columns = || [dataset::Column::text("bread", "Bread"), dataset::Column::number("sold", "Sold")];
    let said = |records: &[Value]| Dataset::from_records(columns(), records).unwrap_err().to_string();
    let wrong = said(&[json!({ "bread": "Rye", "sold": 412 }), json!({ "bread": "Wheat", "sold": "a secret" })]);
    assert_eq!(wrong, r#"record 1: its "sold" is a text, and the column takes a number"#);
    assert!(GUIDE.contains(&wrong));
    let twice = said(&[json!({ "bread": "Rye", "sold": 1 }), json!({ "bread": "Rye", "sold": 2 })]);
    assert!(twice.starts_with("record 1: its key is the key of record 0 too") && twice.contains("from_keyed_records"));
    // And in a conversation: the page leaves without the table, and the log has the sentence.
    let other = table(&bakery().breads, &View { by: "price".to_owned(), ..View::default() }).unwrap_err().to_string();
    assert_eq!(other, r#"there is no column "price". There is bread, soldShare, sold, takings, since"#);
    // Records that are a part say how many there are, and take no share.
    let part = Dataset::from_records(columns(), [json!({ "bread": "Rye", "sold": 412 })]).unwrap().total(12).unwrap();
    assert_eq!(part.placed()["total"], 12);
    assert!(part.share_of("sold", "Share").is_err());
}

#[tokio::test]
async fn a_press_on_a_heading_sorts_all_records_on_the_server_and_a_press_on_the_button_brings_more_rows() {
    let server = start(bakery());
    let mut tab = server.tab("week").await;
    let names = |tab: &forma_a2ui::testing::SurfacePage| {
        let rows = tab.surface("week").data()["app"]["breads"]["rows"].as_array().cloned().unwrap_or_default();
        rows.iter().map(|row| row["name"].as_str().unwrap_or_default().to_owned()).collect::<Vec<_>>()
    };
    assert_eq!(names(&tab), ["Baguette", "Rye", "Wheat", "Seeded", "Sourdough"]);
    // The page writes what was pressed, and raises the event of the table.
    tab.write("week", "/view/by", "takings");
    tab.write("week", "/view/descending", false);
    tab.run(tab.raising("week", "breads", "sort", "/")).await.unwrap();
    // The smallest of all twelve, and not of the five that the page had.
    assert_eq!(names(&tab), ["Milk roll", "Potato", "Raisin", "Pretzel", "Ciabatta"]);
    let columns = tab.surface("week").data()["app"]["breads"]["columns"].clone();
    assert_eq!((columns[3]["sorted"].as_str(), columns[2].get("sorted")), (Some("ascending"), None));
    assert_eq!(server.state("week").await, json!({ "by": "takings", "descending": false, "rows": 5 }));

    // A key that is no column changes nothing.
    tab.write("week", "/view/by", "__proto__");
    tab.run(tab.raising("week", "breads", "sort", "/")).await.unwrap();
    assert_eq!(server.state("week").await["by"], "takings");
    // The mark is how the rows stand, as the data says, and not what was pressed.
    let columns = tab.surface("week").data()["app"]["breads"]["columns"].clone();
    assert_eq!(columns[3]["sorted"], "ascending");
    assert_eq!(names(&tab), ["Milk roll", "Potato", "Raisin", "Pretzel", "Ciabatta"]);

    // More rows, five at a time, and never more than there are.
    for rows in [10, 12, 12] {
        let events = tab.run(tab.raising("week", "breads", "more", "/")).await.unwrap();
        assert!(refused(&events).is_empty());
        assert_eq!(names(&tab).len(), rows);
    }
    assert_eq!(tab.surface("week").data()["app"]["breads"].get("total"), None, "with all of them it says no total");
    assert_eq!(server.state("week").await["rows"], 12, "and the thread does not count past them");
    // A second tab has the table as the first one left it: how a person looks at it is the thread's.
    let second = server.tab("week").await;
    assert_eq!(names(&second).len(), 12);
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

/// A screen whose records do not fit their columns.
struct Wrong(Mutex<Vec<String>>);

impl Conversation for Wrong {
    type Owner = You;
    type State = ();

    async fn screen(&self, _: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let columns = [dataset::Column::text("bread", "Bread"), dataset::Column::number("sold", "Sold")];
        let records = [json!({ "bread": "Rye", "sold": 412 }), json!({ "bread": "Wheat", "sold": "a secret" })];
        Dataset::from_records(columns, records)?;
        Ok(Screen::empty())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.0.lock().unwrap().push(failure.to_string());
    }
}

#[tokio::test]
async fn each_of_the_three_places_that_does_not_name_the_second_catalog_says_so_in_its_own_way() {
    // The server: `Setup::catalogs` without it. The table is refused where it is added.
    let only_basic = Server::start(Small);
    let refusal = smallest::screen(only_basic.talk.catalogs()).err().map(|failed| failed.to_string());
    let refusal = refusal.unwrap_or_default();
    assert!(refusal.contains("is not here"), "{refusal}");
    assert!(GUIDE.contains("\"is not here\""));
    // The build: the manifest of the page alone. The server does not start.
    let page = crate::kit::page();
    let unbuilt = crate::kit::with_setup(&page, |setup| {
        Conversations::new(Small, Setup { catalogs: &[basic::CATALOG, data::CATALOG], ..setup }).err()
    });
    let unbuilt = unbuilt.expect("it does not start").to_string();
    assert!(unbuilt.contains("lists no views for the catalog") && unbuilt.contains(dataset::CATALOG_ID), "{unbuilt}");
    assert!(GUIDE.contains("lists no views for the catalog"));
    // The page: one that was built with the Basic Catalog alone. Its request is answered with an error.
    let server = start(Wrong(Mutex::default()));
    server.talk.app().0.lock().unwrap().clear();
    let both = start(bakery());
    let id = both.talk.open(&You, "week").await;
    let route = axum::Router::new().route("/agent", both.talk.agent());
    let page = || forma_ag_ui::testing::TestPage::new(route.clone(), "/agent").on_thread(id.as_str()).naming_runs();
    let asks_for_the_screen = |mut request: forma_ag_ui::types::RunAgentInput| {
        request.forwarded_props = Some(json!({ "forma": { "paint": { "version": 1 } } }));
        request
    };
    let mut tab = forma_a2ui::testing::SurfacePage::new(page(), vec![Arc::clone(&both.talk.catalogs()[0])]);
    let named = tab.run(asks_for_the_screen(tab.request())).await.unwrap();
    // And a page of somebody else that names none, which is taken to have the first one of the server (FORMA-691).
    let mut silent = page();
    let unnamed = silent.run(asks_for_the_screen(silent.request())).await.unwrap();
    for events in [named, unnamed] {
        assert_eq!(json!(events.last())["code"], "REPLY_FAILED", "{events:?}");
        assert!(!json!(events).to_string().contains(dataset::CATALOG_ID), "it is sent nothing that it cannot draw");
    }
    let log = std::mem::take(&mut *both.talk.app().log.lock().unwrap());
    assert_eq!(log.len(), 2, "{log:?}");
    for line in &log {
        assert!(line.starts_with("REPLY_FAILED") && line.contains("is not here"), "{line}");
        assert!(line.contains(basic::CATALOG_ID) && GUIDE.contains("`REPLY_FAILED`"), "{line}");
    }
    // Each is told what to do: the lists of the one that has them, and to the other that it has to name its own.
    let words = ["The server and this page both name", "This page names no catalogs"];
    for (at, line) in log.iter().enumerate() {
        assert_eq!(words.map(|words| line.contains(words)), [at == 0, at == 1], "{line}");
    }

    // And records that do not fit: the page leaves without the table, and the log has the sentence.
    let html = document(&server, "week").await;
    assert!(!html.contains("a2ui-surface"), "{html}");
    let log = std::mem::take(&mut *server.talk.app().0.lock().unwrap());
    let sentence = r#"record 1: its "sold" is a text, and the column takes a number"#;
    assert!(matches!(&log[..], [one] if one.starts_with("SCREEN_FAILED") && one.ends_with(sentence)), "{log:?}");
    // The two lines of the build that the guide names are those of the example that a browser test builds, and
    // the stylesheet is where the package has it.
    let read =
        |file: &str| std::fs::read_to_string(format!("{}/../../{file}", env!("CARGO_MANIFEST_DIR"))).expect(file);
    let catalogs = "catalogs: ['@getforma/a2ui/basic', '@getforma/a2ui-data'],";
    assert!(read("examples/agent-ui/board/build.mjs").contains(catalogs) && GUIDE.contains(catalogs));
    let package: Value = serde_json::from_str(&read("packages/a2ui-data/package.json")).expect("JSON");
    assert_eq!(package["exports"]["./data.css"], "./dist/data.css");
    assert!(GUIDE.contains("'node_modules/@getforma/a2ui-data/dist/data.css'"));
}
