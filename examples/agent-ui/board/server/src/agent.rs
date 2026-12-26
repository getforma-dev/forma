//! The agent of the board, by rules: an operator of a bicycle hire asks about the stations.
//!
//! | The operator | The agent |
//! |---|---|
//! | presses a heading of the table | Sorts by that column: the rows come again from the store, in that order |
//! | presses **Show more rows** | Sends ten more |
//! | says `busiest`, `empty` or `full` | Sorts by rides, by bicycles or by free docks, and names the first station |
//! | says the name of a station | Says its numbers |
//!
//! With a model, whatever is said goes to it, and it answers with a small screen of its own under the question. The
//! application places the figures and the tables that it may show, and tells it no number and no station.
//!
//! The records are in the application's own store, which every visitor shares. A thread remembers nothing
//! (`State = ()`): the screen is read from the store each time, so no number on it is ever older than the store.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use forma_a2ui::basic::{Column, Row};
use forma_a2ui::conversation::{Failed, Turn};
use forma_a2ui::dataset::{self, Dataset, DatasetError, Figure, Good, Order};
use forma_a2ui::{Catalog, Surface};
use serde::Serialize;
use serde_json::{json, Value};

use crate::Board;

/// What a model is told that this application is for, when a model stands in for the rules.
#[cfg(feature = "model")]
pub(crate) const ABOUT: &str = "You help the operator of a bicycle hire. The board with all stations is on the page already. Answer a question under it with a heading, a sentence, and the figure or the table that is about it. Put them one under the other in a Column, because the place is narrow. Each table stands in its order already, so give it no sort and no more, and draw no button.";

/// The id of the catalog Forma Data, of `@getforma/a2ui-data`. A component of it in a surface of the Basic Catalog
/// says so, with `@catalogId`.
const DATA: &str = "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json";
const COLUMNS: [(&str, &str); 4] =
    [("station", "Station"), ("rides", "Rides today"), ("bikes", "Bicycles"), ("free", "Free docks")];
/// What an operator asks for most: the word for it, the column, whether the largest comes first, and what the first
/// station then has.
const ASKED: [(&str, &str, bool, &str); 3] = [
    ("busiest", "rides", true, "has had the most rides"),
    ("empty", "bikes", false, "has the fewest bicycles"),
    ("full", "free", false, "has the fewest free docks"),
];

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

    /// The rides of today and the bicycles, over all stations.
    fn figures(&self) -> Result<[Figure; 2], DatasetError> {
        let sum = |of: fn(&Station) -> u64| self.stations.iter().map(of).sum::<u64>() as u32;
        let rides = Figure::new(sum(|station| station.rides))?.previous(self.yesterday as u32)?;
        Ok([rides.period("yesterday").good(Good::Up), Figure::new(sum(|station| station.bikes))?])
    }

    /// A table of these columns. It is sorted over every record and then cut, so the first row is the first of all of
    /// them, and the table says how many there are.
    fn table(&self, view: &View, columns: &[(&str, &str)]) -> Result<Dataset, DatasetError> {
        let columns = columns.iter().map(|(key, label)| match *key {
            "station" => dataset::Column::text(*key, *label),
            _ => dataset::Column::number(*key, *label),
        });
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
    let [rides, bikes] = store.figures().map_err(Failed::other)?;
    let table = store.table(&view, &COLUMNS).map_err(Failed::other)?;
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
        .data("/app/rides", rides.placed())?
        .data("/app/bikes", bikes.placed())?
        .data("/app/stations", table.placed())?
        .data("/view", json!({ "by": view.by, "descending": view.descending }))?;
    Ok(surface)
}

/// A column by its key, if the table has it: what a press names is what a page sent.
fn column(named: &Value) -> Option<&'static str> {
    COLUMNS.iter().map(|(key, _)| *key).find(|key| named.as_str() == Some(key))
}

/// Has the model answer. It may show both figures, and a table for each thing that an operator asks for most. It is told
/// one line of each: the sentence, the headings with their order, and how many rows there are.
#[cfg(feature = "model")]
async fn answer(turn: &mut Turn<'_, Board>, store: &Store, model: &crate::model::Model) -> Result<(), Failed> {
    let [rides, bikes] = store.figures().map_err(Failed::other)?;
    let mut tables = Vec::new();
    for (name, by, descending, has) in ASKED {
        let columns: Vec<_> = COLUMNS.into_iter().filter(|(key, _)| ["station", by].contains(key)).collect();
        let table = store.table(&View { by, descending, rows: 5 }, &columns).map_err(Failed::other)?;
        tables.push((name, format!("Stations in order: the first one {has}"), table));
    }
    let place = |drawing: forma_a2ui::agent::Drawing| {
        let drawing = drawing.with_figure("rides", "Rides today at all stations", &rides);
        let drawing = drawing.with_figure("bikes", "Bicycles at all stations now", &bikes);
        tables.iter().fold(drawing, |drawing, (name, sentence, table)| drawing.with_dataset(*name, sentence, table))
    };
    // The place of the answer is under all that was said. So the answer to the question before goes first: it would
    // stand under this question while the model works, and stay there if the model fails.
    turn.show().await?;
    if turn.shown().surface("answer").is_some() {
        turn.remove("answer").await?;
    }
    model.draw(turn, "answer", place).await
}

/// What the agent does with one request. It changes how the operator looks at the table, and then the screen is
/// read from the store again.
pub(crate) async fn reply(turn: &mut Turn<'_, Board>, board: &Board) -> Result<(), Failed> {
    let (store, owner) = (&board.store, &turn.owner.0);
    let said = turn.said().map(str::to_lowercase).unwrap_or_default();
    #[cfg(feature = "model")]
    if let (Some(model), false) = (&board.model, said.is_empty()) {
        return answer(turn, store, model).await;
    }
    let mut answer = None;
    if let Some(press) = turn.pressed("sort_rows") {
        if let Some(by) = press.context.get("by").and_then(column) {
            let descending = press.context.get("descending") == Some(&json!(true));
            store.look(owner, |view| (view.by, view.descending) = (by, descending));
        }
    } else if turn.pressed("more_rows").is_some() {
        store.look(owner, |view| view.rows = (view.rows + 10).min(store.stations.len()));
    } else if let Some((_, by, descending, has)) = ASKED.into_iter().find(|(word, ..)| said.contains(word)) {
        store.look(owner, |view| (view.by, view.descending) = (by, descending));
        let first = store.table(&store.view(owner), &COLUMNS).map_err(Failed::other)?.placed();
        let first = first["rows"][0]["name"].as_str().unwrap_or_default().to_owned();
        answer =
            Some(format!("{first} {has} of the {} stations. The table is in that order now.", store.stations.len()));
    } else if let Some(station) = store.stations.iter().find(|station| said.contains(&station.station.to_lowercase())) {
        let Station { station, rides, bikes, free } = station;
        answer =
            Some(format!("{station} has had {rides} rides today, and has {bikes} bicycles and {free} free docks now."));
    } else if !said.is_empty() {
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

    use super::{column, Store, View, COLUMNS, FIRST};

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
        let table = store
            .table(&View { by: "bikes", descending: false, rows: 10 }, &COLUMNS)
            .expect("the records are a table")
            .placed();
        let rows = table["rows"].as_array().expect("rows");
        let fewest = store.stations.iter().map(|station| station.bikes).min();
        assert_eq!((rows.len(), table["total"].as_u64()), (10, Some(36)));
        assert_eq!(rows[0]["cells"][1]["value"].as_u64(), fewest);
    }
}
