# Tables and figures from your own records

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

The standard's Basic Catalog has no table. Forma Data is a second catalog with two components, a `Table` and a
`Figure`, for numbers that your application holds. Your code places the numbers, with their headings and units, and
the screen points at them. So no agent, and no model behind one, writes a number. This page builds the week of a
bakery: what was sold of each bread, with two figures above the table, sorting by a press and a button for more rows.

You have read [A conversation](conversation.md) and know how a screen is built from
[Screens](screens.md). What is new here is where the numbers come from.

## The smallest table

```rust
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
```

`Column` and `Dataset` are of `forma_a2ui::dataset`, `Table` is of `forma_a2ui::data`, `path` of
`forma_a2ui::typed`, and `Failed` of `forma_a2ui::conversation`. `screen` of your trait hands the surface on with
`Ok(week(&breads, showing.catalogs)?.into())`. With two records a person sees this, also before any script has run:

| Bread | Sold |
|---|---:|
| Rye | 412 |
| Wheat | 367 |

Two things are kept apart, and their names say which is which.

| | Is | Of the module |
|---|---|---|
| `Dataset`, and `Figure` | The numbers, as data: one object that says what it is, with its headings and units | `forma_a2ui::dataset` |
| `Table`, and `Figure` | The component that shows them. It is bound to that object by a path, and holds no number | `forma_a2ui::data` |

A component is bound to the object whole, so a heading can never stand over the numbers of another table. Place it
under `/app`: that is where a model is told of your data and may not write, when one draws for you later.

## Three places for a second catalog

A catalog is named where the server draws, where the page is built, and where the page runs.

**The server.** Turn on the feature `data` of `forma-a2ui` in your `Cargo.toml`, beside `basic` and `conversation`.
In the `Setup`, `catalogs` names both documents, the one of your surfaces first:

```rust
let catalogs = &[basic::CATALOG, data::CATALOG];
```

**The build.** One line of `admin/build.ts` names it:

| In `build.ts` | What it does |
|---|---|
| `catalogs: ['@getforma/a2ui/basic', '@getforma/a2ui-data'],` | Brings the compiled views of both catalogs, such as `@getforma/a2ui-data/views.json`, to the server, which draws the first HTML with them. Beside a catalog of your own the list is `['src/catalogs/club/catalog.ts', '@getforma/a2ui-data']` |

**The look.** `data.css` is the look of the two components. It reads the same properties of your page as `basic.css`,
and has to come after it. There are two ways, and one of them is for both sheets:

| Way | What you write |
|---|---|
| Import them in the page | `import '@getforma/a2ui/basic.css';` and then `import '@getforma/a2ui-data/data.css';` in the script of the page. The build links them to the page, before your own stylesheet. `basic.css` then leaves `input` of `cssEntries` |
| One file, which is one request. The starter does this | `'node_modules/@getforma/a2ui-data/dist/data.css'` in `input` of `cssEntries`, after `basic.css` and before your own |

With Tailwind 4 the first way needs one more import before the two, a file that says the order of the layers. Without
it Tailwind's reset wins over both sheets: tables, fields and buttons lose their lines and their padding, and the build
warns with the line to write. [How it looks](look.md#beside-tailwind) has it too, and what to do on a page with a
reset of its own. `data.css` has one name of its own, `--a2ui-color-success` for good news, beside
`--a2ui-color-error` for bad.

**The page.** Its script names the catalog beside the first one:

```ts
// assistant.ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';
import { dataCatalog } from '@getforma/a2ui-data';

const main = document.querySelector('main')!;
export const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog, dataCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  tell: tellPerson(main.querySelector('#notice')!),
});
```

| The place that lacks it | What happens |
|---|---|
| The server | `add` refuses the table: its catalog "is not here" |
| The build | The server does not start, and says that the manifest lists no views for the catalog |
| The page | The agent refuses its requests, and your log hears [`REPLY_FAILED`](troubleshooting.md#a-run-that-ends-with-an-error) with the catalogs that both sides have. When the page has loaded the person reads `This cannot be used right now.`, and after a press or a sentence `The assistant could not finish. Look at the page before you try again.` |

A press on a heading or on the button for more rows goes to the agent like every press, so the page needs no line
for the table.

The starter of the quickstart has the package already: it is among its `archives`, and installed in `admin`. For an
application of your own, [the quickstart](quickstart.md#before-the-first-release) has the lines that install from
your clone, and what to add to them for this package.

## Columns, units, and a cell that is empty

The table of the bakery has four columns, and a fifth that is worked out.

```rust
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
```

A `Bread` now has four members: `bread`, `sold`, `takings`, which is an `Option`, and `since`, a day as
`2019-03-04`. A `View` is what the thread remembers: the key of a column, a direction, and a number of rows.

| | |
|---|---|
| A record | Anything that `serde` writes as an object: a struct that derives `Serialize`, a map, a `serde_json::Value`. A column reads the member of its key, and members that no column names are passed over |
| `Column::text`, `number`, `date` | What the cells hold. A day is a text such as `2019-03-04` |
| `.unit("EUR")` | A currency by its three letters, `percent`, where 96.2 means 96.2 %, or a short unit such as `kg`. The page writes each number with it |
| The first column | Names each row, and is its key. Where two records have one name, `Dataset::from_keyed_records` takes the member that tells them apart |
| A member that is `None`, null, or not there | An empty cell. The page shows a dash and a screen reader says "no value". It is never 0 |
| `as_of`, `source` | When the numbers were read, and where they are from, in a few words. Both stand under the table |

A record that does not fit is refused, with its place and without its words, so the sentence can go into a log:
`record 1: its "sold" is a text, and the column takes a number`. It is a `DatasetError`. The `?` of the first block
makes the error of `screen` of it, and your log has the sentence.

## An order and a share, of all the records

`sorted_by` puts the records in order by one column, and marks that column, so its heading says how the rows stand.
`share_of` adds a column after the names: what part each record's number is of the sum, in percent, to one decimal.

Both are about every record, and `first` cuts afterwards. That order matters. A page holds the five rows that it was
sent, and the largest of five is not the largest of twelve, nor is a share of five a share of the week. So the
records are sorted, and the shares worked out, where all of them are.

With the twelve breads of [the example](../../crates/forma-a2ui/tests/guides/tables.rs), sorted by what was sold, the
first HTML has this:

| Bread | Share percent | Sold | Takings EUR | Baked since |
|---|---:|---:|---:|---|
| Baguette | 18 | 521 | 1042 | 2013-06-10 |
| Rye | 14.2 | 412 | 1318.4 | 2012-03-01 |
| Wheat | 12.7 | 367 | 990.9 | 2012-03-01 |
| Seeded | 10.5 | 305 | 1128.5 | 2016-02-01 |
| Sourdough | 9.9 | 288 | 1209.6 | 2018-05-07 |

Each number stands as the data holds it, with its unit in the heading. When the script of the page runs, it writes
them in the language of your page, which is `locale` of your `Setup`: a number with its separators, an amount with the
sign of its currency and rounded to its decimals, a day as that language writes one. Until then, and for a number
without a currency, every decimal that you place is shown. So round an average or a sum before you place it.

## A table that is cut, and the button for more

A table is cut to its first 200 rows when it is placed, and `first` sets another number. What is placed then says how
many rows there are in all, and the page writes `5 of 12 rows` under the table. That sentence is the page's, and is
not in the first HTML. Where your readers may have no scripts, say it in `source`.

With a million records, do not hand them all to `Dataset`. Ask your database for the first rows in order and for the
count, and say the count with `.total(count)`. A share needs every record, so such a table has none.

## Sorting by a press, and more rows

A `Table` has two events of its own. With them its headings are buttons, and a button stands under its rows while
there are more.

```rust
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
```

`Column` and `Row` here are the two of `forma_a2ui::basic`: the surface is of the Basic Catalog, and `add` writes the
name of the other catalog beside each `data::Table` and `data::Figure`. `reply` takes the two events:

```rust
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
```

`COLUMNS` is the keys of the five columns. That of the share is the key of its column with `Share` after it:
`soldShare`. `ROWS` is 5.

| A person | The page | Your server |
|---|---|---|
| Presses a heading | Writes the key and the direction to the two paths, and raises `sort_rows`. For the column that the rows stand by, the other way round. Else the largest first for numbers, and the smallest first for the rest | Gets `by` and `descending`, sorts all the records, and sends the rows with the mark on the new column |
| Presses **Show more rows** | Raises `more_rows` | Sends more rows |

The page never sorts and never hides a row. The mark on a heading is how the rows stand, as the data says, and never
what was pressed. So while your server answers, and when it does not, the rows and the mark stay as they were.

## A figure, with the number before

A `Table` has no line for a sum. Place the sum as a `Figure`, as the takings here:

```rust
/// The two figures of the week: the loaves with those of the week before, and the takings.
fn figures(bakery: &Bakery) -> Result<[Figure; 2], DatasetError> {
    let loaves: u32 = bakery.breads.iter().map(|bread| bread.sold).sum();
    let takings: f64 = bakery.breads.iter().filter_map(|bread| bread.takings).sum();
    let sold = Figure::new(loaves)?.previous(bakery.last_week)?.period("the week before").good(Good::Up);
    // A sum of amounts has more decimals than an amount, and the first HTML shows every one that is placed. So round it.
    Ok([sold, Figure::new((takings * 100.0).round() / 100.0)?.unit("EUR")])
}
```

This `Figure` is the one of `forma_a2ui::dataset`, the numbers, and `data::Figure` above is the component with its
label. The first HTML has `2898` and `8065.7`, with `EUR` beside the second.

| | |
|---|---|
| `previous`, `period` | The number of the period before, and that period in words. The page works out the change from the two numbers, so the sentence under the figure cannot disagree with them |
| `good` | Which way is good news: `Good::Up`, `Good::Down`. It chooses a colour, and never a word |
| `unit`, `as_of` | As for a column, and as for a table |
| `text` | The number in your own words, such as `7 h 24 min`, where no unit says it |

The change is the page's sentence, in the language of your page, so it comes when the script has run.

## For everyone who reads it

| | A table | A figure |
|---|---|---|
| A screen reader | A table with its caption, a heading for each column and for each row, and `aria-sort` on the heading that the rows stand by. An empty cell is "no value" | The label, the number, and the change as one sentence |
| A keyboard | A heading that sorts is a button. The box of the table takes the focus only while it scrolls | Nothing to stop at |
| Without colour | The order is a mark beside the heading | The change is an arrow and a word. `good` only adds a colour |
| On a telephone | The table scrolls sideways when it must, and its first column stays in sight. No cell scrolls, and a long word breaks | It wraps. An amount below 0 keeps its sign on its line |
| On paper | As wide as the sheet, and without its buttons | As on the screen |
| Without scripts | All of it, with each number as the data holds it. Not the sentence that says that it is cut, and no sorting | The number and its unit, without the change |

## What is placed, as data

`placed()` gives one object for a table, and the page reads nothing else. A server that is not written in Rust
places the same object. This is the table of the bakery with three of its columns and two of its rows, as JSON:

```text
{ "asOf": "2027-01-31T18:00:00Z", "source": "the till", "total": 12,
  "columns": [{ "key": "bread", "label": "Bread" },
              { "key": "sold", "label": "Sold", "kind": "number", "sorted": "descending" },
              { "key": "takings", "label": "Takings", "kind": "number", "unit": "EUR" }],
  "rows": [{ "key": "Baguette", "name": "Baguette", "cells": [{ "value": 521 }, { "value": 1042 }] },
           { "key": "Rye", "name": "Rye", "cells": [{ "value": 412 }, { "value": 1318.4 }] }] }
```

| Field | What it is |
|---|---|
| `columns` | In order. The first one names each row. `kind` is `text`, `number` or `date`. `unit` is a currency code, `percent` or a short unit such as `kg`. Three capitals that the browser knows as a currency are one, and `TEU` is a unit like `kg`. `sorted` says how the rows stand by that column now |
| `rows` | In the order to show them. `name` is the cell of the first column, and `cells` has one for each column after it. A cell is `{ "value": 521 }`, `{ "text": "2026-12-07" }` for words or a day, or `{}` for nothing. A number with a `text` of its own is shown in those words |
| `total` | How many rows there are in all, when these are the first of more |
| `asOf`, `source` | When the data was read, and where it is from, in a few words. A time without a zone is written as it stands |

A figure is `{ "value": 2898, "previous": 2750, "period": "the week before", "good": "up" }`, with `unit`, `text` and
`asOf` as above. Beside a `text` the number before is left out of the sentence, because it has no such words.

A component is written as
`{"id": "root", "component": "Table", "title": "Bread this week", "data": {"@path": "/app/breads"}}`, and in a surface
of the Basic Catalog it names its own catalog as `"@catalogId"`, with the id
`https://getforma.dev/a2ui/catalogs/data/v1/catalog.json`. The document at that address is
`@getforma/a2ui-data/catalog.json`. The builders of the crate write the id, and so does the kit for a model. Both
components take a `weight`, their share of a Row.

A number keeps up to 15 digits, and whole numbers are exact up to 2^53. A currency is rounded to its own decimals,
as `€0.05` for 0.0467, and only an amount that would then read 0 is written in full. Where the rest matters, give the
number a `text`.

## In another language

The numbers and the days are in the language of your page, as said above, whatever the browser of the person is set
to. The two components have a few words of their own, and those are English until you give them:

```ts
// catalog.ts
import { createDataCatalog } from '@getforma/a2ui-data';

export const dataCatalog = createDataCatalog({
  words: {
    lang: 'de',
    none: 'Keine Zeilen.',
    count: '{shown} von {total} Zeilen',
    more: 'Mehr Zeilen zeigen',
    empty: 'kein Wert',
    sortable: 'Ein Druck auf eine Spaltenüberschrift sortiert danach.',
    up: 'plus {amount}',
    down: 'minus {amount}',
    same: 'unverändert',
    points: '{amount} Punkte',
    since: '{change} gegenüber {period} ({previous})',
    before: '{change} gegenüber {previous}',
  },
});
```

The script of the page then names this catalog in place of `dataCatalog` of the package. Give all of the words, or a
page mixes two languages. Your headings, your units and your `period` are yours to translate, where you place them.

## What does not work yet

- **Charts.** A line over time and bars to compare are designed and not built. Until then a table with a column of
  shares says what the parts of a whole are.
- **Sorting in the page.** Every press on a heading is a request to your server, also for a table of five rows, and
  without scripts nothing sorts.
- **The first HTML does not say that a table is cut**, as said above.

## Where to go from here

- [The board](../../examples/agent-ui/board/README.md) is a whole application with figures and a table, where the
  records are in a store that all visitors share and a thread remembers nothing.
- [How it looks](look.md#the-names) has the names that both stylesheets read, and
  [the design of the catalog](../design/agent-ui/DATA-CATALOG.md) says why it has these two components.
- [A model draws the screen](models.md#a-second-catalog-a-table-from-your-records) has how a model draws with both
  catalogs and is told no number.
- [`tables.rs`](../../crates/forma-a2ui/tests/guides/tables.rs) is the whole agent of this page, where tests run
  every line of Rust on it.
