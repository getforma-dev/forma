//! The agent of the board, by rules: an operator of a bicycle hire asks about the stations.
//!
//! | The operator | The agent |
//! |---|---|
//! | presses a heading of the table | Sorts by that column: the rows come again from the store, in that order |
//! | presses **Show more rows** | Sends ten more |
//! | says `busiest`, `empty` or `full` | Sorts by rides, by bicycles or by free docks, and names the first station |
//! | says the name of a station | Says its numbers |
//!
//! The records are in the application's own store, which every visitor shares. A thread remembers nothing
//! (`State = ()`): the screen is read from the store each time, so no number on it is ever older than the store.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use forma_a2ui::basic::{Column, Row};
use forma_a2ui::conversation::{Failed, Turn};
use forma_a2ui::dataset::{self, Dataset, Figure, Good, Order};
use forma_a2ui::{Catalog, Surface};
use serde::Serialize;
use serde_json::{json, Value};

use crate::Board;

/// What a model is told that this application is for, when a model answers what the rules do not know.
#[cfg(feature = "model")]
pub(crate) const ABOUT: &str = "You help the operator of a bicycle hire. You have no figures of your own: draw a short note that says what to look at on the board.";

/// The id of the catalog Forma Data, of `@getforma/a2ui-data`. A component of it in a surface of the Basic Catalog
/// says so, with `@catalogId`.
const DATA: &str = "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json";
const COLUMNS: [(&str, &str); 4] =
    [("station", "Station"), ("rides", "Rides today"), ("bikes", "Bicycles"), ("free", "Free docks")];

/// A station, as a query of your database would return it.
#[derive(Serialize)]
struct Station {
    station: String,
    rides: u64,
    bikes: u64,
    free: u64,
}

/// How one operator looks at the table. It is kept by who they are, beside the records.
#[derive(Clone)]
struct View {
    by: &'static str,
    descending: bool,
    rows: usize,
}

/// How everybody looks at it first: the busiest ten.
const FIRST: View = View { by: "rides", descending: true, rows: 10 };

/// The application's own store: here in memory, and invented.
pub(crate) struct Store {
    stations: Vec<Station>,
    yesterday: u64,
    views: Mutex<HashMap<String, View>>,
}

impl Store {
    /// Thirty-six stations that are nobody's, with numbers from a rule and no clock: the same on every start.
    pub(crate) fn invented() -> Self {
        let places = [
            "Mill", "Quarry", "Canal", "Orchard", "Tannery", "Foundry", "Heron", "Larch", "Saddler", "Wharf", "Cooper",
            "Thistle",
        ];
        let kinds = ["Lane", "Basin", "Yard"];
        let names = places.iter().flat_map(|place| kinds.map(|kind| format!("{place} {kind}")));
        let stations = names.enumerate().map(|(at, station)| {
            let at = at as u64;
            let (rides, bikes) = (40 + (at * 97 + 13) % 380, (at * 31 + 7) % 19);
            Station { station, rides, bikes, free: 18 - bikes }
        });
        let stations: Vec<Station> = stations.collect();
        let yesterday = stations.iter().map(|station| station.rides).sum::<u64>() * 94 / 100;
        Self { stations, yesterday, views: Mutex::default() }
    }

    fn view(&self, owner: &str) -> View {
        let views = self.views.lock().unwrap_or_else(PoisonError::into_inner);
        views.get(owner).cloned().unwrap_or(FIRST)
    }

    fn look(&self, owner: &str, change: impl FnOnce(&mut View)) {
        // Under one lock: of two presses at the same moment none is lost.
        let mut views = self.views.lock().unwrap_or_else(PoisonError::into_inner);
        change(views.entry(owner.to_owned()).or_insert(FIRST));
    }

    /// The table as this operator looks at it. It is sorted over every record and then cut, so the first row is
    /// the first of all of them, and the table says how many there are.
    fn table(&self, view: &View) -> Result<Dataset, dataset::DatasetError> {
        let [station, numbers @ ..] = COLUMNS;
        let columns = [dataset::Column::text(station.0, station.1)]
            .into_iter()
            .chain(numbers.map(|(key, label)| dataset::Column::number(key, label)));
        let order = if view.descending { Order::Descending } else { Order::Ascending };
        Ok(Dataset::from_records(columns, &self.stations)?
            .sorted_by(view.by, order)?
            .first(view.rows)?
            .source("the hire's own records"))
    }
}

/// The screen: two figures in a row and the table under them. The surface is of the Basic Catalog, and the three
/// components of Forma Data name their own. Each is bound to what the application placed under `/app`.
pub(crate) fn screen(store: &Store, owner: &str, catalogs: &[Arc<Catalog>]) -> Result<Surface, Failed> {
    let view = store.view(owner);
    let rides: u64 = store.stations.iter().map(|station| station.rides).sum();
    let bikes: u64 = store.stations.iter().map(|station| station.bikes).sum();
    let rides =
        Figure::new(rides as u32).and_then(|figure| figure.previous(store.yesterday as u32)).map_err(Failed::other)?;
    let bikes = Figure::new(bikes as u32).map_err(Failed::other)?;
    let table = store.table(&view).map_err(Failed::other)?;
    let at = |path: &str| json!({ "@path": path });
    let sort = json!({ "event": { "name": "sort_rows", "context": { "by": at("/view/by"), "descending": at("/view/descending") } } });
    let mut surface = Surface::new("board", catalogs)?;
    surface
        .add("root", Column::new().children(["figures", "stations"]))?
        .add("figures", Row::new().children(["rides", "bikes"]))?
        .component(
            "rides",
            "Figure",
            json!({ "@catalogId": DATA, "label": "Rides today", "figure": at("/app/rides") }),
        )?
        .component(
            "bikes",
            "Figure",
            json!({ "@catalogId": DATA, "label": "Bicycles at the stations", "figure": at("/app/bikes") }),
        )?
        .component(
            "stations",
            "Table",
            json!({ "@catalogId": DATA, "title": "Stations", "data": at("/app/stations"), "sortBy": at("/view/by"),
                "descending": at("/view/descending"), "sort": sort, "more": { "event": { "name": "more_rows" } } }),
        )?
        .data("/app/rides", rides.period("yesterday").good(Good::Up).placed())?
        .data("/app/bikes", bikes.placed())?
        .data("/app/stations", table.placed())?
        .data("/view", json!({ "by": view.by, "descending": view.descending }))?;
    Ok(surface)
}

/// A column by its key, if the table has it: what a press names is what a page sent.
fn column(named: &Value) -> Option<&'static str> {
    COLUMNS.iter().map(|(key, _)| *key).find(|key| named.as_str() == Some(key))
}

/// What the agent does with one request. It changes how the operator looks at the table, and then the screen is
/// read from the store again.
pub(crate) async fn reply(turn: &mut Turn<'_, Board>, board: &Board) -> Result<(), Failed> {
    let (store, owner) = (&board.store, &turn.owner.0);
    let said = turn.said().map(str::to_lowercase).unwrap_or_default();
    let words = [
        ("busiest", "rides", true, "has had the most rides"),
        ("empty", "bikes", false, "has the fewest bicycles"),
        ("full", "free", false, "has the fewest free docks"),
    ];
    let mut answer = None;
    if let Some(press) = turn.pressed("sort_rows") {
        if let Some(by) = press.context.get("by").and_then(column) {
            let descending = press.context.get("descending") == Some(&json!(true));
            store.look(owner, |view| (view.by, view.descending) = (by, descending));
        }
    } else if turn.pressed("more_rows").is_some() {
        store.look(owner, |view| view.rows = (view.rows + 10).min(store.stations.len()));
    } else if let Some((_, by, descending, has)) = words.into_iter().find(|(word, ..)| said.contains(word)) {
        store.look(owner, |view| (view.by, view.descending) = (by, descending));
        let first = store.table(&store.view(owner)).map_err(Failed::other)?.placed();
        let first = first["rows"][0]["name"].as_str().unwrap_or_default().to_owned();
        answer =
            Some(format!("{first} {has} of the {} stations. The table is in that order now.", store.stations.len()));
    } else if let Some(station) = store.stations.iter().find(|station| said.contains(&station.station.to_lowercase())) {
        let Station { station, rides, bikes, free } = station;
        answer =
            Some(format!("{station} has had {rides} rides today, and has {bikes} bicycles and {free} free docks now."));
    } else if !said.is_empty() {
        // What the rules do not know. A model draws a note beside the board, with the Basic Catalog alone: one
        // that draws a table or a figure itself is FORMA-605.
        #[cfg(feature = "model")]
        if let Some(model) = &board.model {
            return model.draw(turn, "note").await;
        }
        answer = Some("Ask for the busiest, the empty or the full stations, or name one.".to_owned());
    }
    turn.show().await?;
    match answer {
        Some(answer) => turn.say(answer).await,
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{column, Store, View, FIRST};

    #[test]
    fn a_column_is_one_of_the_table_or_none() {
        assert_eq!(column(&json!("bikes")), Some("bikes"));
        for named in [
            json!("__proto__"),
            json!("Bikes"),
            json!(""),
            json!(2),
            json!(null),
            json!(["rides"]),
            json!({ "key": "rides" }),
        ] {
            assert_eq!(column(&named), None, "{named}");
        }
    }

    #[test]
    fn of_two_changes_at_the_same_moment_none_is_lost() {
        let store = Store::invented();
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| (0..2_000).for_each(|_| store.look("ann", |view| view.rows += 1)));
            }
        });
        assert_eq!(store.view("ann").rows, FIRST.rows + 16_000);
    }

    #[test]
    fn the_table_is_sorted_over_every_record_and_then_cut() {
        let store = Store::invented();
        let table =
            store.table(&View { by: "bikes", descending: false, rows: 10 }).expect("the records are a table").placed();
        let rows = table["rows"].as_array().expect("rows");
        let fewest = store.stations.iter().map(|station| station.bikes).min();
        assert_eq!((rows.len(), table["total"].as_u64()), (10, Some(36)));
        assert_eq!(rows[0]["cells"][1]["value"].as_u64(), fewest);
    }
}
