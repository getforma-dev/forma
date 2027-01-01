# @getforma/a2ui-data

Forma Data: a catalog for A2UI 1.0 with a `Table` and a `Figure`, for an agent that shows numbers which your application
holds. The standard's Basic Catalog has neither. The application places the data, with its headings and units, and the
agent points at it. So no model writes a number.

**Experimental and unpublished.** This package is being built in the open on its own 0.x line, beside
[`@getforma/a2ui`](../a2ui/README.md). It is not part of the coordinated Forma release.

| Entry | What it is |
|---|---|
| `@getforma/a2ui-data` | `dataCatalog`, and `createDataCatalog({ words })` for a page in another language |
| `@getforma/a2ui-data/data.css` | The stylesheet of the two components. Link it after `@getforma/a2ui/basic.css`. With the Forma build the two imports below do that |
| `@getforma/a2ui-data/views.json` | The compiled views, for a server. The Forma build copies them, and no page loads them |
| `@getforma/a2ui-data/catalog.json` | The catalog's document, as it is served at its id |

Built: `Table` and `Figure`, in the page and in the first HTML of a server, and a model that draws them beside the
components of the Basic Catalog. Not built yet: the two charts of the design (FORMA-606, FORMA-607), and sorting in the
page (FORMA-608). The design is [DATA-CATALOG.md](../../docs/design/agent-ui/DATA-CATALOG.md).

## A first table

In the page, ten lines:

```ts
// page.ts
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';
import { dataCatalog } from '@getforma/a2ui-data';
import '@getforma/a2ui/basic.css';
import '@getforma/a2ui-data/data.css';

export const processor = new MessageProcessor({ catalogs: [basicCatalog, dataCatalog] });
renderSurfaces(processor, document.querySelector('main')!, { label: 'Dispatch assistant' });
processor.onAction(action => { /* `sort_rows` and `more_rows` go to your server, like every action */ });
// Then, as they arrive: processor.processMessages(messages);
```

With Tailwind 4, or with a reset of your own, a file that says the order of the layers has to be imported before the two
sheets. Without it the reset wins over both: tables, fields and buttons lose their lines and their padding, and the build
does not say so. [How it looks](../a2ui/README.md#how-it-looks) has the line, and what a page with a reset does.

On the server, with [`forma-a2ui`](../../crates/forma-a2ui/README.md) and its feature `data`, ten lines. `Table` is of the
module `forma_a2ui::data`, `Dataset` and `Column` are of `forma_a2ui::dataset`, and `path` is of `forma_a2ui::typed`:

```rust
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
```

A page with `conversation` names the catalog in three places: `catalogs: ['@getforma/a2ui-data']` of the build,
`Setup::catalogs` of the server, and `catalogs` of the page's script. When the log of the server says that the catalog "is not
here", the server or the page does not name it. `REPLY_FAILED` lists those that both have.

`forma_a2ui::data::CATALOG` is the document that `catalogs` is made from. `records` is what your query returned: anything that `serde` writes as an object for each record. The share counts every
record and the order is of all of them, because both are made before the table is cut to its first 200 rows. The page
then shows this, and a server that draws the first HTML writes the same table with scripts off:

| Depot | Share | Parcels |
|---|---:|---:|
| Northgate | 45.2% | 12,840 |
| Harbour | 34.8% | 9,870 |
| Hillcrest | 20.0% | 5,690 |

## What the application places

One object for a table. A component binds to it whole, so a heading can never stand over the numbers of another table.

```json
{ "asOf": "2026-12-14T06:00:00Z", "source": "dispatch log", "total": 12400,
  "columns": [{ "key": "depot", "label": "Depot" }, { "key": "parcels", "label": "Parcels", "kind": "number", "sorted": "descending" },
              { "key": "revenue", "label": "Revenue", "kind": "number", "unit": "EUR" }],
  "rows": [{ "key": "Northgate", "name": "Northgate", "cells": [{ "value": 12840 }, { "value": 51360.5 }] },
           { "key": "Hillcrest", "name": "Hillcrest", "cells": [{ "value": 5690 }, {}] }] }
```

| Field | What it is |
|---|---|
| `columns` | In order. The first one names each row. `kind` is `text`, `number` or `date`. `unit` is a currency code, `percent` (96.2 means 96.2 %) or a short unit such as `kg`. Three capitals that the browser knows as a currency are one, and `TEU` is a unit like `kg`. `sorted` says how the rows stand by that column now |
| `rows` | In the order to show them. `name` is the cell of the first column, and `cells` has one for each column after it. A cell is `{ "value": 12840 }`, `{ "text": "2026-12-07" }` for words or a day, or `{}` for nothing. A number with a `text` of its own is shown in those words |
| `total` | How many rows there are in all, when these are the first of more |
| `asOf`, `source` | When the data was read, and where it is from, in a few words |

And one for a figure: `{ "value": 48210, "previous": 45310, "period": "week 49", "good": "up" }`, with `unit`, `text` and
`asOf` as above. The page works out the change, so it cannot disagree with the two numbers: "up 6.4% from week 49 (45,310)".
Beside a `text` the earlier number is left out, because it has no such words: "down 6.3% from week 49".
`good` says which way is good news. It chooses a colour and never a word.

An agent then writes `{"id": "root", "component": "Table", "title": "Parcels by depot", "data": {"@path": "/app/depots"}}`,
or a `Figure` with a `label` and `figure`. In a surface of the Basic Catalog each of the two says
`"@catalogId": "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json"`. The builders of the crate write it. Both take a `weight`, their share of a Row, as every component of the Basic Catalog does.

**When a model writes the screen**, it names neither the catalog nor a number. On a Rust server the model kit of
`forma-a2ui` takes this catalog beside the Basic Catalog: `ModelKit::new(..)?.with_catalog(&document, data::INSTRUCTIONS)?`, with the
text that a model is told of it. And the application
places each table with one sentence about it: `Drawing::with_dataset("depots", "Parcels by depot in week 50", &table)`.
The model is told that sentence, the headings with their kinds and units, and how many rows there are of how many. It is
told no cell. It answers with a heading, a sentence and a `Table` that is bound to `/app/depots`, and the kit writes
`@catalogId` beside the table. ["A sentence and a table"](../../crates/forma-a2ui/README.md#a-sentence-and-a-table-two-catalogs-on-one-screen)
in the README of the crate has the ten lines, and what three models made of ten such requests.

## What a person can do

| | How | What your server gets |
|---|---|---|
| Sort | The agent sets `sort`, and binds `sortBy` and `descending`. The headings are then buttons. A press writes both and raises the action | `sort_rows`, with the key of the column and the direction. It sends the rows again in that order, with `sorted` on the column |
| See more | The agent sets `more`. While `total` says that there are more rows, a button stands under the table | `more_rows`. It sends more rows |

The page never sorts and never hides a row: it holds a part of the rows, and the largest of a part is not the largest. So
the mark on a heading is how the rows stand, as the data says, and never what was pressed. While your server answers,
and when it does not, the rows and the mark stay as they were.

## Without scripts, and for everyone

- A server draws both components into the first HTML: see [the crate's README](../../crates/forma-a2ui/README.md#write-a-surface-into-the-first-response). Name the package in your build, `catalogs: ['@getforma/a2ui-data']`, and with `ssr` the manifest lists its views.
- The first HTML has every number as the data holds it, `12840`, with its unit in the heading, and every day as `2026-12-07`. When the page runs, it writes them in the person's language: `12,840`, `€51,360.50`, `Dec 7, 2026`. A number with a `text` of its own stays as you wrote it.
- A number has every decimal that you placed, up to 15 digits, and a column fills up to its longest, so round an average before you place it. A currency is rounded to its own decimals, `€0.05` for 0.0467, and only an amount that would then read 0 is written in full. Where the rest matters, give the number a `text`. A long amount below 0 is better without one: only in a number that the page writes does the sign never stand alone at the end of a line. Whole numbers are exact up to 2^53.
- That a table is cut is not in the first HTML. If your readers may have no scripts, say it in `source`.
- A table is a `<table>` with a caption, a heading for each column and each row, and `aria-sort` from the data. An empty cell is a dash, read out as "no value", and never a 0.
- The table scrolls sideways when it must, with a shade at its edge, and its first column stays. No cell scrolls: a long word breaks. On paper the table takes the width of the sheet.

## Words in another language

```ts
import { createDataCatalog } from '@getforma/a2ui-data';

const dataCatalog = createDataCatalog({ words: { lang: 'de', none: 'Keine Zeilen.', count: '{shown} von {total} Zeilen', more: 'Mehr Zeilen zeigen', empty: 'kein Wert' } });
```

| Word | In English |
|---|---|
| `none`, `count`, `more` | "No rows.", "{shown} of {total} rows", "Show more rows" |
| `empty` | "no value", for a screen reader where the eye sees a dash |
| `sortable` | "A press on a column heading sorts by it.", in the caption for a screen reader |
| `up`, `down`, `same`, `points` | "up {amount}", "down {amount}", "no change", "{amount} points" |
| `since`, `before` | "{change} from {period} ({previous})", "{change} from {previous}" |

Numbers and dates are written in the `locale` and the `timeZone` of your `MessageProcessor`, as the standard's own
functions write them. A time without a zone is written as it stands.

## Use it before the first release

It is not on npm yet. Pack it with the two packages beside it, from one commit that you name, and commit the archives to
your application:

```sh
git clone https://github.com/getforma-dev/forma.git && cd forma
git checkout <commit>
npm ci --ignore-scripts
npm run build
mkdir -p <application>/vendor
npm pack --pack-destination <application>/vendor -w packages/ag-ui -w packages/a2ui -w packages/a2ui-data
cd <application>
npm install @getforma/core ./vendor/getforma-ag-ui-0.1.0.tgz ./vendor/getforma-a2ui-0.1.0.tgz ./vendor/getforma-a2ui-data-0.1.0.tgz
```

A server that draws the first HTML needs `catalogs: ['@getforma/a2ui-data']` in the build. The released `@getforma/build` does
not have that option, so pack the build and the compiler of the same commit too:
[the lines](../a2ui/README.md#use-it-before-the-first-release).

## The look

`data.css` reads the properties of the page that `basic.css` reads: `--a2ui-color-background`, `--a2ui-color-on-background`,
`--a2ui-color-muted`, `--a2ui-color-border`, `--a2ui-spacing-m`, `--a2ui-font-scale` and the others, then `--bg`, `--fg`,
`--muted` and `--border` of a Forma page. Two are its own: `--a2ui-color-success` for good news, beside
`--a2ui-color-error` for bad. Everything is in the cascade layer `a2ui`, so a rule of yours that is in no layer wins.
`npm run gallery -w packages/a2ui-data` shows every state of both components.
