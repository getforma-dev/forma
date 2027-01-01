# @getforma/a2ui-data

Forma Data: a catalog for A2UI 1.0 with a `Table` and a `Figure`, for an agent that shows numbers which your
application holds. The standard's Basic Catalog has neither. The application places the data, with its headings and
units, and the agent points at it. So no model writes a number.

It is not a chart library, and it does not fetch or sort anything: the page shows the rows that your server placed,
in the order in which it placed them. It stands on [`@getforma/a2ui`](../a2ui/README.md), which draws the screen.

**Experimental, and not published yet.** The package is built in the open on its own 0.x line, and is not part of the
coordinated Forma release. A name may still change. It speaks A2UI 1.0.

## The smallest that works

Install it beside `@getforma/a2ui`. The page names the catalog after the first one, and imports its stylesheet after
`basic.css`:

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

A page with `conversation` has one line for it: `catalogs: [basicCatalog, dataCatalog]`. On the server, with
[`forma-a2ui`](../../crates/forma-a2ui/README.md) and its feature `data`, the table is ten lines:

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

`Table` is of the module `forma_a2ui::data`, `Dataset`, `Column` and `Order` are of `forma_a2ui::dataset`, `path` is
of `forma_a2ui::typed`, and `Surface` is of `forma_a2ui` itself. `catalogs` is made from the document
`forma_a2ui::data::CATALOG`, as
[Three places for a second catalog](../../docs/agent-ui/tables.md#three-places-for-a-second-catalog) has it, and
`records` is what your query returned. The page then shows this. With scripts off the same rows are there, each
number as the data holds it and its unit in the heading:

| Depot | Share | Parcels |
|---|---:|---:|
| Northgate | 45.2% | 12,840 |
| Harbour | 34.8% | 9,870 |
| Hillcrest | 20.0% | 5,690 |

## What it exports

| Entry | What it is | Where it is explained |
|---|---|---|
| `@getforma/a2ui-data` | `dataCatalog`, with `Table` and `Figure`. `createDataCatalog({ words })` for a page in another language, and `DATA_CATALOG_ID` | [Tables and figures](../../docs/agent-ui/tables.md), [In another language](../../docs/agent-ui/tables.md#in-another-language) |
| `@getforma/a2ui-data/data.css` | The stylesheet of the two components. It reads the properties of the page that `basic.css` reads, and comes after it | [Three places for a second catalog](../../docs/agent-ui/tables.md#three-places-for-a-second-catalog) |
| `@getforma/a2ui-data/views.json` | The compiled views, for a server. The Forma build copies them when `catalogs` names the package, and no page loads them | [The same section](../../docs/agent-ui/tables.md#three-places-for-a-second-catalog) |
| `@getforma/a2ui-data/catalog.json` | The catalog's document, as it is served at its id | [What is placed, as data](../../docs/agent-ui/tables.md#what-is-placed-as-data) |

| The component | What it shows | Where it is explained |
|---|---|---|
| `Table` | The rows that your server placed, with a heading for each column and each row, units, and an empty cell as a dash. Its events `sort_rows` and `more_rows` go to your server | [Sorting by a press, and more rows](../../docs/agent-ui/tables.md#sorting-by-a-press-and-more-rows) |
| `Figure` | One number with its label, and the change from the number before | [A figure, with the number before](../../docs/agent-ui/tables.md#a-figure-with-the-number-before) |

Not built yet: the two charts of the design, and sorting in the page.
[A model draws the screen](../../docs/agent-ui/models.md#a-second-catalog-a-table-from-your-records) has how a model
draws with this catalog and is told no number.

## Before the first release

It is not on npm yet. Until it is, the packages are built and packed from a clone of the repository:
[the quickstart has the lines](../../docs/agent-ui/quickstart.md#before-the-first-release), and what to add to them
for this package.

## License, and the rest

MIT. Report a vulnerability privately, as [SECURITY.md](../../SECURITY.md) says.

- [The guides](../../docs/agent-ui/README.md), and [the board](../../examples/agent-ui/board/README.md), a whole
  application with figures and a table.
- `npm run gallery -w packages/a2ui-data` in the repository shows every state of both components.
