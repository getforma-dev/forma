//! A table of data and a figure, as the catalog "Forma Data" draws them
//! (docs/design/agent-ui/DATA-CATALOG.md, section 3).
//!
//! An application has records: what a query returns. A `Table`, a chart and a `Figure` of that catalog are bound to
//! one object in the data that says what it is, with its headings and units beside the numbers. [`Dataset`] makes that
//! object from records, and [`Figure`] the one for a single number. Neither is a component: place what they give in
//! the data of a surface, and bind a component to the path. The components are `Table` and `Figure` of the module `data`,
//! with the feature of that name: `data::Figure` is what a person sees, and [`Figure`] here the numbers that it shows.
//!
//! ```
//! use forma_a2ui::dataset::{Column, Dataset, Order};
//! use serde_json::json;
//!
//! let records = [
//!     json!({ "depot": "Northgate", "parcels": 12840 }),
//!     json!({ "depot": "Harbour", "parcels": 9870 }),
//!     json!({ "depot": "Hillcrest", "parcels": 5690 }),
//! ];
//! let table = Dataset::from_records([Column::text("depot", "Depot"), Column::number("parcels", "Parcels")], &records)?
//!     .share_of("parcels", "Share")?
//!     .sorted_by("parcels", Order::Descending)?
//!     .first(2)?
//!     .placed();
//!
//! assert_eq!(table["rows"][0], json!({ "key": "Northgate", "name": "Northgate", "cells": [{ "value": 45.2 }, { "value": 12840 }] }));
//! // The share counts every record, and the table says that it is cut.
//! assert_eq!(table["rows"].as_array().map(Vec::len), Some(2));
//! assert_eq!(table["total"], 3);
//! # Ok::<(), forma_a2ui::dataset::DatasetError>(())
//! ```
//!
//! **What it holds.** A `Dataset` keeps every record it was given until it is placed, because an order and a share
//! are about all of them. It keeps them as rows of its own, not as the records: about 200 bytes for a record of
//! six short columns, so 200 MB for a million (`tests/dataset_memory.rs` holds the number). An iterator that keeps
//! only the rows it will place would do for the same answers, with a sum for the share and the best rows for the
//! order, if the order and the cut were named before the records. It is not built: an application that has a
//! million records asks its database for the first 200 in order and for the sum, and says how many there are with
//! [`Dataset::total`].

use std::cmp::Ordering;
use std::fmt;

use serde::Serialize;
use serde_json::{json, Map, Number, Value};

use crate::evaluator::{is_date, is_date_time};

/// The id of the catalog "Forma Data", whose `Table` and `Figure` read what [`Dataset`] and [`Figure`] place.
pub const CATALOG_ID: &str = "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json";

/// The rows that a table is cut to when it is placed, unless [`Dataset::first`] says otherwise.
pub const ROWS: usize = 200;

/// The rows of lists that one surface holds (docs/design/agent-ui/SECURITY.md, section 6). A column, a row and a
/// cell each count as one.
pub(crate) const SURFACE_ROWS: usize = 10_000;

/// What the cells of a column hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Words. A number is written as it stands.
    Text,
    /// Numbers. A page writes them in the person's language, with the column's unit.
    Number,
    /// Days, each as `2026-12-07`.
    Date,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Number => "number",
            Self::Date => "date",
        }
    }
}

/// Which way the rows stand by a column.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Order {
    /// The smallest first.
    Ascending,
    /// The largest first.
    Descending,
}

/// One column: the member of a record that it reads, and its heading.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Column {
    key: String,
    label: String,
    kind: Kind,
    unit: Option<String>,
}

impl Column {
    fn new(key: impl Into<String>, label: impl Into<String>, kind: Kind) -> Self {
        Self {
            key: key.into(),
            label: label.into(),
            kind,
            unit: None,
        }
    }

    /// A column of words. `key` is the member of each record, and `label` the heading as a person reads it.
    pub fn text(key: impl Into<String>, label: impl Into<String>) -> Self {
        Self::new(key, label, Kind::Text)
    }

    /// A column of numbers. A page writes each with every decimal that its record has, up to 15 digits, so round what
    /// you worked out before. Whole numbers are exact up to 2^53, which is 9,007,199,254,740,992: a page and a server
    /// read a number as JavaScript does, and a larger one is its neighbour there. Give such a number as a text.
    pub fn number(key: impl Into<String>, label: impl Into<String>) -> Self {
        Self::new(key, label, Kind::Number)
    }

    /// A column of days, each written as `2026-12-07`.
    pub fn date(key: impl Into<String>, label: impl Into<String>) -> Self {
        Self::new(key, label, Kind::Date)
    }

    /// For numbers: a currency code such as `EUR`, `percent`, where 96.2 means 96.2 %, or a short unit such as `kg`.
    ///
    /// A currency is one that the browser knows by its three capitals. Its amounts are rounded to its own decimals,
    /// two for `EUR`. Any other three capitals, such as `TEU`, are a unit like `kg`.
    #[must_use]
    pub fn unit(mut self, unit: impl Into<String>) -> Self {
        self.unit = Some(unit.into());
        self
    }
}

/// Why records did not become a table, or a number no figure.
///
/// **Its text holds nothing of a record**: it names the record by its place, the column, and the kind of the value. So
/// it can go into a log as it is, also when the records are about people. [`key`](Self::key) has the key, for you.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatasetError {
    record: Option<usize>,
    key: Option<String>,
    message: String,
}

impl DatasetError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            record: None,
            key: None,
            message: message.into(),
        }
    }

    fn at(record: usize, message: impl Into<String>) -> Self {
        Self {
            record: Some(record),
            ..Self::new(message)
        }
    }

    fn of(key: &str, message: impl Into<String>) -> Self {
        Self {
            key: Some(key.to_owned()),
            ..Self::new(message)
        }
    }

    /// The record that was wrong, by its place among those that were given. The first is 0. `None` when the table as
    /// a whole was wrong, or when only [`key`](Self::key) names the record.
    #[must_use]
    pub fn record(&self) -> Option<usize> {
        self.record
    }

    /// The key of the record that was wrong, once the records have keys: they may stand in another order by then. It is
    /// data of yours, and the text of the error does not hold it.
    #[must_use]
    pub fn key(&self) -> Option<&str> {
        self.key.as_deref()
    }
}

impl fmt::Display for DatasetError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match (self.record, &self.key) {
            (Some(record), _) => write!(formatter, "record {record}: {}", self.message),
            (None, Some(_)) => write!(formatter, "the record that `key()` names: {}", self.message),
            (None, None) => formatter.write_str(&self.message),
        }
    }
}

impl std::error::Error for DatasetError {}

/// What one cell holds. A number stays the number that the record had, so 45310 is not written as 45310.0.
#[derive(Debug, Clone, PartialEq)]
enum Cell {
    Empty,
    Number(Number),
    Text(Box<str>),
}

#[derive(Debug, Clone, PartialEq)]
struct Row {
    /// `None` when the name of the row is its key.
    key: Option<Box<str>>,
    name: Box<str>,
    cells: Box<[Cell]>,
}

impl Row {
    fn key(&self) -> &str {
        self.key.as_deref().unwrap_or(&self.name)
    }
}

/// One table of data: columns, and rows of cells in their order.
///
/// It is made from all the records, put in order and given shares while it has them all, and cut when it is placed.
/// So an order and a share never speak of a part.
#[derive(Debug, Clone, PartialEq)]
pub struct Dataset {
    columns: Vec<Column>,
    rows: Vec<Row>,
    sorted: Option<(usize, Order)>,
    first: usize,
    total: Option<usize>,
    has_share: bool,
    as_of: Option<String>,
    source: Option<String>,
}

impl Dataset {
    /// A table of these columns, with a row for each record. The first column names each row, and that name is the
    /// row's key, so no two records may share it.
    ///
    /// A record is anything that is written as a JSON object: a `serde_json::Value`, a map, or a struct that derives
    /// `Serialize`. A column reads the member of its key. Members that no column names are passed over.
    ///
    /// | Column | Takes | An empty cell |
    /// |---|---|---|
    /// | Text | A text, or a number, which is written as it stands | No member, or null |
    /// | Number | A number. A number that JSON cannot hold, such as NaN, is written as null by `serde` | The same |
    /// | Date | A text such as `2026-12-07` | The same |
    ///
    /// # Errors
    ///
    /// - There is no column, two columns have one key, or a column that holds no numbers has a unit.
    /// - A record is no object, has no value for the first column, or has a value that its column does not take.
    /// - Two records have one key.
    pub fn from_records<R>(
        columns: impl IntoIterator<Item = Column>,
        records: R,
    ) -> Result<Self, DatasetError>
    where
        R: IntoIterator,
        R::Item: Serialize,
    {
        Self::read(columns, None, records)
    }

    /// As [`Dataset::from_records`], for records whose first column does not tell them apart: two depots of one
    /// name. `key` is the member that does, a text or a number. No column has to show it.
    ///
    /// # Errors
    ///
    /// As [`Dataset::from_records`], and when a record has no such member.
    pub fn from_keyed_records<R>(
        key: &str,
        columns: impl IntoIterator<Item = Column>,
        records: R,
    ) -> Result<Self, DatasetError>
    where
        R: IntoIterator,
        R::Item: Serialize,
    {
        Self::read(columns, Some(key), records)
    }

    fn read<R>(
        columns: impl IntoIterator<Item = Column>,
        key: Option<&str>,
        records: R,
    ) -> Result<Self, DatasetError>
    where
        R: IntoIterator,
        R::Item: Serialize,
    {
        let columns: Vec<Column> = columns.into_iter().collect();
        let Some((first, others)) = columns.split_first() else {
            return Err(DatasetError::new(
                "a table needs a column. The first one names each row",
            ));
        };
        for (index, column) in columns.iter().enumerate() {
            if column.key.is_empty() {
                return Err(DatasetError::new(format!(
                    "column {index} has an empty key"
                )));
            }
            if columns[..index].iter().any(|other| other.key == column.key) {
                return Err(DatasetError::new(format!(
                    "two columns have the key {:?}",
                    column.key
                )));
            }
            if column.unit.is_some() && (column.kind != Kind::Number || index == 0) {
                return Err(DatasetError::new(format!(
                    "the column {:?} has a unit, and only a column of numbers after the first takes one",
                    column.key
                )));
            }
        }

        let mut rows = Vec::new();
        for (index, record) in records.into_iter().enumerate() {
            let refuse = |message: String| DatasetError::at(index, message);
            let written = serde_json::to_value(record)
                .map_err(|error| refuse(format!("it cannot be written as JSON: {error}")))?;
            let Value::Object(members) = written else {
                return Err(refuse(format!(
                    "it is {}, and a record is an object with a member for each column",
                    what(&written)
                )));
            };
            let name = match cell_of(first, members.get(&first.key)).map_err(refuse)? {
                Cell::Empty => {
                    return Err(refuse(format!(
                        "it has no {:?}, which names its row",
                        first.key
                    )))
                }
                Cell::Number(number) => number.to_string().into_boxed_str(),
                Cell::Text(text) => text,
            };
            let key = match key {
                None => None,
                Some(member) => Some(match members.get(member) {
                    Some(Value::String(text)) => text.as_str().into(),
                    Some(Value::Number(number)) => number.to_string().into_boxed_str(),
                    other => {
                        return Err(refuse(format!(
                            "its key {member:?} is {}, and a key is a text or a number",
                            other.map_or("missing", what)
                        )))
                    }
                }),
            };
            if key.as_deref().unwrap_or(&name).is_empty() {
                return Err(refuse(
                    "its key is empty, and a row is told apart by it".to_owned(),
                ));
            }
            let cells: Result<Box<[Cell]>, String> = others
                .iter()
                .map(|column| cell_of(column, members.get(&column.key)))
                .collect();
            rows.push(Row {
                key,
                name,
                cells: cells.map_err(refuse)?,
            });
        }

        // Two rows of one key are one row to a page, which leaves the second out. Found by the order of the keys, so no key is held twice.
        let mut order: Vec<usize> = (0..rows.len()).collect();
        order.sort_unstable_by(|&one, &other| {
            rows[one].key().cmp(rows[other].key()).then(one.cmp(&other))
        });
        if let Some(pair) = order
            .windows(2)
            .find(|pair| rows[pair[0]].key() == rows[pair[1]].key())
        {
            return Err(DatasetError {
                key: Some(rows[pair[1]].key().to_owned()),
                ..DatasetError::at(
                    pair[1],
                    format!(
                        "its key is the key of record {} too. Name the member that tells them apart, with from_keyed_records",
                        pair[0]
                    ),
                )
            });
        }

        // A list grows by doubling. What it has too many would be held for as long as the table is.
        rows.shrink_to_fit();
        Ok(Self {
            first: ROWS.min(most_rows(columns.len())),
            columns,
            rows,
            sorted: None,
            total: None,
            has_share: false,
            as_of: None,
            source: None,
        })
    }

    /// How many records the table holds.
    #[must_use]
    pub fn len(&self) -> usize {
        self.rows.len()
    }

    /// Whether it holds no record.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    fn column(&self, key: &str) -> Result<usize, DatasetError> {
        let found = self.columns.iter().position(|column| column.key == key);
        found.ok_or_else(|| {
            let keys: Vec<&str> = self
                .columns
                .iter()
                .map(|column| column.key.as_str())
                .collect();
            DatasetError::new(format!(
                "there is no column {key:?}. There is {}",
                keys.join(", ")
            ))
        })
    }

    /// Puts all records in order by one column, and marks the column so: the heading then says how the rows stand.
    ///
    /// Numbers stand by their value, days by their date, and words by their characters, capitals before small
    /// letters: no language is asked. An empty cell comes last either way. Records that are alike keep their order.
    ///
    /// # Errors
    ///
    /// There is no column of that key.
    pub fn sorted_by(mut self, column: &str, order: Order) -> Result<Self, DatasetError> {
        let index = self.column(column)?;
        // The first column is the name of the row, and the others are its cells.
        let cell = index.checked_sub(1);
        if self.columns[index].kind == Kind::Number {
            let value = |row: &Row| match cell.map(|cell| row.cells.get(cell)) {
                None => row.name.parse().ok(),
                Some(Some(Cell::Number(number))) => number.as_f64(),
                Some(_) => None,
            };
            self.rows
                .sort_by(|one, other| match (value(one), value(other)) {
                    (Some(one), Some(other)) => {
                        let found = one.partial_cmp(&other).unwrap_or(Ordering::Equal);
                        if order == Order::Ascending {
                            found
                        } else {
                            found.reverse()
                        }
                    }
                    // What is missing is last in both orders.
                    (one, other) => other.is_some().cmp(&one.is_some()),
                });
        } else {
            let words = |row: &Row| match cell.map(|cell| row.cells.get(cell)) {
                None => Some(row.name.clone()),
                Some(Some(Cell::Text(text))) => Some(text.clone()),
                Some(_) => None,
            };
            self.rows
                .sort_by_cached_key(|row| Sorted(words(row), order));
        }
        self.sorted = Some((index, order));
        Ok(self)
    }

    /// Adds a column of shares: what part each record's number is of the sum of all records, in percent, to one
    /// decimal. It stands after the first column, before the other numbers, under the heading `label`, and its key is
    /// the column's with `Share` after it. A component sees only the rows it was sent, so only here can a share be
    /// of the whole.
    ///
    /// # Errors
    ///
    /// - There is no such column, it is the first one, or it holds no numbers.
    /// - Its unit is `percent`: a share of shares says nothing.
    /// - A record has no value there or a negative one, or the sum is 0 or has no end. That a column holds averages cannot be seen.
    /// - [`Dataset::total`] said that there are more records than these.
    pub fn share_of(
        mut self,
        column: &str,
        label: impl Into<String>,
    ) -> Result<Self, DatasetError> {
        let index = self.column(column)?;
        let of = &self.columns[index];
        let Some(cell) = index.checked_sub(1).filter(|_| of.kind == Kind::Number) else {
            return Err(DatasetError::new(format!(
                "{column:?} holds no numbers to take a share of"
            )));
        };
        if of.unit.as_deref() == Some("percent") {
            return Err(DatasetError::new(format!(
                "{column:?} is in percent already, and a share of shares says nothing"
            )));
        }
        let key = format!("{column}Share");
        if self.columns.iter().any(|other| other.key == key) {
            return Err(DatasetError::new(format!(
                "there is a column {key:?} already"
            )));
        }
        if let Some(total) = self.more() {
            return Err(DatasetError::new(format!(
                "a share needs every record, and these are {} of {total}",
                self.rows.len()
            )));
        }
        let mut values = Vec::with_capacity(self.rows.len());
        for row in &self.rows {
            let value = match row.cells.get(cell) {
                Some(Cell::Number(number)) => number.as_f64(),
                _ => None,
            };
            match value {
                Some(value) if value >= 0.0 => values.push(value),
                Some(_) => {
                    return Err(DatasetError::of(
                        row.key(),
                        format!("its {column:?} is negative, and a part of a whole is not"),
                    ))
                }
                None => {
                    return Err(DatasetError::of(
                        row.key(),
                        format!("it has no {column:?}, so the whole is not known"),
                    ))
                }
            }
        }
        let sum: f64 = values.iter().sum();
        if !sum.is_finite() {
            return Err(DatasetError::new(format!(
                "the sum of {column:?} is more than a number can hold, so no part of it is known"
            )));
        }
        if sum == 0.0 && !values.is_empty() {
            return Err(DatasetError::new(format!(
                "the sum of {column:?} is 0, and nothing is a part of that"
            )));
        }
        for (row, value) in self.rows.iter_mut().zip(values) {
            let share =
                number_of((value / sum * 1000.0).round() / 10.0).map_or(Cell::Empty, Cell::Number);
            let mut cells = std::mem::take(&mut row.cells).into_vec();
            cells.insert(0, share);
            row.cells = cells.into_boxed_slice();
        }
        self.columns
            .insert(1, Column::number(key, label).unit("percent"));
        self.sorted = self
            .sorted
            .map(|(sorted, order)| (sorted + usize::from(sorted > 0), order));
        self.has_share = true;
        Ok(self)
    }

    /// How many rows are placed at most: the first ones, in the order they stand. Without it, [`ROWS`].
    ///
    /// # Errors
    ///
    /// So many rows of these columns are more than a surface holds: 10,000 rows of lists, of which a column, a row
    /// and a cell are one each. A table of six columns can have 1,665 rows.
    pub fn first(mut self, rows: usize) -> Result<Self, DatasetError> {
        let columns = self.columns.len();
        let most = most_rows(columns);
        if rows > most {
            return Err(DatasetError::new(format!(
                "{rows} rows of {columns} columns are more than a surface holds. It holds {most}"
            )));
        }
        self.first = rows;
        Ok(self)
    }

    /// Says how many rows there are in all, when the records are the first of more: what a query with a limit
    /// returned. The table then says so, and a page offers more.
    ///
    /// # Errors
    ///
    /// It is less than the records that the table holds, or the table has a column of shares, which needs them all.
    pub fn total(mut self, total: usize) -> Result<Self, DatasetError> {
        if total < self.rows.len() {
            return Err(DatasetError::new(format!(
                "a total of {total} is less than the {} records that are here",
                self.rows.len()
            )));
        }
        if self.has_share && total > self.rows.len() {
            return Err(DatasetError::new(format!(
                "its column of shares needs every record, and these would be {} of {total}",
                self.rows.len()
            )));
        }
        self.total = Some(total);
        Ok(self)
    }

    /// The total, when it says that these records are a part.
    fn more(&self) -> Option<usize> {
        self.total.filter(|total| *total > self.rows.len())
    }

    /// When the data was read, as a date and a time such as `2026-12-14T06:00:00Z`.
    ///
    /// # Errors
    ///
    /// It is no date and time by ISO 8601.
    pub fn as_of(mut self, moment: &str) -> Result<Self, DatasetError> {
        self.as_of = Some(moment_of(moment)?);
        Ok(self)
    }

    /// Where the data is from, in a few words: "dispatch log". It is in the first HTML. That a table is cut is not,
    /// so an application whose readers may have no scripts says it here.
    #[must_use]
    pub fn source(mut self, source: impl Into<String>) -> Self {
        self.source = Some(source.into());
        self
    }

    /// The table as the data of a surface holds it: its first rows, and `total` when there are more.
    #[must_use]
    pub fn placed(&self) -> Value {
        let columns = self.columns.iter().enumerate().map(|(index, column)| {
            let mut written = Map::new();
            written.insert("key".to_owned(), json!(column.key));
            written.insert("label".to_owned(), json!(column.label));
            if column.kind != Kind::Text {
                written.insert("kind".to_owned(), json!(column.kind.name()));
            }
            if let Some(unit) = &column.unit {
                written.insert("unit".to_owned(), json!(unit));
            }
            match self.sorted {
                Some((sorted, Order::Ascending)) if sorted == index => {
                    written.insert("sorted".to_owned(), json!("ascending"));
                }
                Some((sorted, Order::Descending)) if sorted == index => {
                    written.insert("sorted".to_owned(), json!("descending"));
                }
                _ => {}
            }
            Value::Object(written)
        });
        let rows = self.rows.iter().take(self.first).map(|row| {
            let cells = row.cells.iter().map(|cell| match cell {
                Cell::Empty => json!({}),
                Cell::Number(number) => json!({ "value": number }),
                Cell::Text(text) => json!({ "text": text }),
            });
            json!({ "key": row.key(), "name": row.name, "cells": cells.collect::<Vec<_>>() })
        });
        let mut placed = Map::new();
        placed.insert("columns".to_owned(), columns.collect());
        placed.insert("rows".to_owned(), rows.collect());
        let total = self.total.unwrap_or(0).max(self.rows.len());
        // Against the rows that are placed, and not against the cut: a query with a limit gives fewer than either.
        if total > self.first.min(self.rows.len()) {
            placed.insert("total".to_owned(), json!(total));
        }
        if let Some(as_of) = &self.as_of {
            placed.insert("asOf".to_owned(), json!(as_of));
        }
        if let Some(source) = &self.source {
            placed.insert("source".to_owned(), json!(source));
        }
        Value::Object(placed)
    }
}

/// How many rows of so many columns a surface holds: the columns are rows of a list too, and each row has a cell less than there are columns.
fn most_rows(columns: usize) -> usize {
    (SURFACE_ROWS / columns.max(1)).saturating_sub(1)
}

/// Words in an order, with what is missing last whichever way it goes.
#[derive(PartialEq, Eq)]
struct Sorted(Option<Box<str>>, Order);

impl Ord for Sorted {
    fn cmp(&self, other: &Self) -> Ordering {
        match (&self.0, &other.0, self.1) {
            (Some(one), Some(other), Order::Ascending) => one.cmp(other),
            (Some(one), Some(other), Order::Descending) => other.cmp(one),
            (Some(_), None, _) => Ordering::Less,
            (None, Some(_), _) => Ordering::Greater,
            (None, None, _) => Ordering::Equal,
        }
    }
}

impl PartialOrd for Sorted {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// What a JSON value is, in a word, for a refusal.
fn what(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "true or false",
        Value::Number(_) => "a number",
        Value::String(_) => "a text",
        Value::Array(_) => "a list",
        Value::Object(_) => "an object",
    }
}

/// The cell that a column makes of one member of a record.
fn cell_of(column: &Column, value: Option<&Value>) -> Result<Cell, String> {
    // What it is and never what it says: the error goes to a log, and the value may be a person's name.
    let other = |value: &Value, takes: &str| {
        let shown = what(value);
        Err(format!(
            "its {:?} is {shown}, and the column takes {takes}",
            column.key
        ))
    };
    match (value, column.kind) {
        (None | Some(Value::Null), _) => Ok(Cell::Empty),
        (Some(Value::String(text)), Kind::Text) => Ok(Cell::Text(text.as_str().into())),
        (Some(Value::Number(number)), Kind::Text) => Ok(Cell::Text(number.to_string().into())),
        (Some(Value::Number(number)), Kind::Number) => Ok(Cell::Number(number.clone())),
        (Some(Value::String(text)), Kind::Date) if is_date(text) => {
            Ok(Cell::Text(text.as_str().into()))
        }
        (Some(value), Kind::Text) => other(value, "a text or a number"),
        (Some(value), Kind::Number) => other(value, "a number"),
        (Some(value), Kind::Date) => other(value, "a day such as \"2026-12-07\""),
    }
}

/// A number as JSON holds it. A whole one is written without a point.
fn number_of(value: f64) -> Option<Number> {
    // Below 2^53 every whole number is one `f64`, so nothing is lost on the way.
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        #[allow(clippy::cast_possible_truncation)]
        return Some(Number::from(value as i64));
    }
    Number::from_f64(value)
}

fn moment_of(moment: &str) -> Result<String, DatasetError> {
    if is_date_time(moment) {
        return Ok(moment.to_owned());
    }
    Err(DatasetError::new(format!(
        "{moment:?} is no date and time. Write it as \"2026-12-14T06:00:00Z\""
    )))
}

/// Which way is good news for a [`Figure`]. It chooses a colour and never a word.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Good {
    /// More is better: parcels delivered.
    Up,
    /// Less is better: parcels lost.
    Down,
}

/// One number that matters, with the number of the period before, as the data of a surface holds it for the
/// component `Figure` of the catalog "Forma Data" (`data::Figure`). The page works out the change, so it cannot disagree with the
/// two numbers.
///
/// ```
/// use forma_a2ui::dataset::{Figure, Good};
/// use serde_json::json;
///
/// let figure = Figure::new(48210)?.previous(45310)?.period("week 49").good(Good::Up);
/// assert_eq!(figure.placed(), json!({ "value": 48210, "previous": 45310, "period": "week 49", "good": "up" }));
/// assert!(Figure::new(f64::NAN).is_err());
/// # Ok::<(), forma_a2ui::dataset::DatasetError>(())
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct Figure {
    value: Number,
    text: Option<String>,
    unit: Option<String>,
    previous: Option<Number>,
    period: Option<String>,
    good: Option<Good>,
    as_of: Option<String>,
}

impl Figure {
    /// The number now.
    ///
    /// # Errors
    ///
    /// It is no number that JSON holds: NaN, or without an end.
    pub fn new(value: impl Into<f64>) -> Result<Self, DatasetError> {
        Ok(Self {
            value: finite(value.into(), "the value")?,
            text: None,
            unit: None,
            previous: None,
            period: None,
            good: None,
            as_of: None,
        })
    }

    /// How the application itself writes the number, with its unit: "48,210 parcels". A page then shows this and
    /// writes nothing of its own.
    #[must_use]
    pub fn text(mut self, text: impl Into<String>) -> Self {
        self.text = Some(text.into());
        self
    }

    /// As for a column: a currency code, `percent`, or a short unit.
    #[must_use]
    pub fn unit(mut self, unit: impl Into<String>) -> Self {
        self.unit = Some(unit.into());
        self
    }

    /// The number of the period before. Leave it out when it is not known: the figure then shows no change.
    ///
    /// # Errors
    ///
    /// As [`Figure::new`].
    pub fn previous(mut self, previous: impl Into<f64>) -> Result<Self, DatasetError> {
        self.previous = Some(finite(previous.into(), "the number of the period before")?);
        Ok(self)
    }

    /// The period before, in words: "week 49".
    #[must_use]
    pub fn period(mut self, period: impl Into<String>) -> Self {
        self.period = Some(period.into());
        self
    }

    /// Which way is good news. Without it a change has no colour.
    #[must_use]
    pub fn good(mut self, good: Good) -> Self {
        self.good = Some(good);
        self
    }

    /// When the number was read, as for [`Dataset::as_of`].
    ///
    /// # Errors
    ///
    /// It is no date and time by ISO 8601.
    pub fn as_of(mut self, moment: &str) -> Result<Self, DatasetError> {
        self.as_of = Some(moment_of(moment)?);
        Ok(self)
    }

    /// The figure as the data of a surface holds it.
    #[must_use]
    pub fn placed(&self) -> Value {
        let mut placed = Map::new();
        placed.insert("value".to_owned(), json!(self.value));
        let texts = [
            ("text", &self.text),
            ("unit", &self.unit),
            ("period", &self.period),
            ("asOf", &self.as_of),
        ];
        if let Some(previous) = &self.previous {
            placed.insert("previous".to_owned(), json!(previous));
        }
        for (name, text) in texts {
            if let Some(text) = text {
                placed.insert(name.to_owned(), json!(text));
            }
        }
        match self.good {
            Some(Good::Up) => placed.insert("good".to_owned(), json!("up")),
            Some(Good::Down) => placed.insert("good".to_owned(), json!("down")),
            None => None,
        };
        Value::Object(placed)
    }
}

fn finite(value: f64, what: &str) -> Result<Number, DatasetError> {
    number_of(value).ok_or_else(|| {
        DatasetError::new(format!(
            "{what} is {value}, which is no number that a figure can show"
        ))
    })
}
