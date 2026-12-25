# Figures, tables and charts: a second catalog of Forma's own (FORMA-506)

**Status: proposed, not decided.** Nothing here is built, and no code changed for it. It is for whoever decides whether to build it, and for whoever then builds the tickets of section 9.
How a catalog is declared is in [DEFINITION.md](DEFINITION.md), the first HTML in [SSR.md](SSR.md), what a surface must hold in [SECURITY.md](SECURITY.md), and the bytes in [ARCHITECTURE.md](ARCHITECTURE.md) section 9.

## The proposal on one page

The Basic Catalog has 18 components and neither a table nor a chart (`a2ui_protocol.md:1244-1263`). Every application that shows data needs both.

| Asked | Proposed | Against it |
|---|---|---|
| The name | The catalog "Forma Data", `https://getforma.dev/a2ui/catalogs/data/v1/catalog.json`, in a package of its own, `@getforma/a2ui-data` | A fifth name in every inventory. It could be an entry of `@getforma/a2ui` (section 7) |
| The scope | Four components: `Figure`, `Table`, `LineChart`, `BarChart`. Three of them read one shape of data | No donut, no heat map, no event feed, no chart grammar. An application that needs one writes it in its own catalog |
| Whether to build | The first ticket alone: `Table` and `Figure`, drawn by the server too. The charts when that one is in use | A table without its charts answers three of the five questions of section 1 |

Three rules carry the rest.

1. **One binding, to data that says what it is.** A component points at one table of data that the application placed. Headings, units and dates travel with the numbers. A model writes a title and a path, and no number.
2. **A chart is a second way to see a table.** Every chart holds its table. The first HTML, a screen reader and a printer get the table. The plot comes when the page runs.
3. **Nothing dear before it is used.** No library. The code that draws a plot is a file of its own, which a page asks for with its first chart.

**Cost if wrong.** A package that nobody imports, and one catalog id that stays served. Nothing in the four packages depends on it. What the first ticket adds to them is of use to any application's catalog: section 7.

The pictures are drawings, made for this document with invented data. They are not screenshots: nothing is built.

| | Light | Dark |
|---|---|---|
| `Figure` | ![Two figures, each with its change in an arrow and in words](data-catalog/figure-light.svg) | ![The same, dark](data-catalog/figure-dark.svg) |
| `Table` | ![A table sorted by its second column, with one empty cell](data-catalog/table-light.svg) | ![The same, dark](data-catalog/table-dark.svg) |
| `LineChart` | ![A line over twelve weeks with a gap where a week has no figure](data-catalog/line-light.svg) | ![The same, dark](data-catalog/line-dark.svg) |

## 1. For whom, and what for

For a person who asks an agent about figures that an application holds: orders, visits, stock, tickets, money. They ask five things, and each has one screen that answers it best.

| | A person asks | The screen that answers it | Component |
|---|---|---|---|
| 1 | How much is it now, and is that more or less than before? | One number, large, with its change in words | `Figure` |
| 2 | How did it change over time? | A line over time, with its lowest and highest point marked | `LineChart` |
| 3 | Which is the largest? How do these compare? | Bars from zero, each with its value | `BarChart` |
| 4 | What is it made of? | The same bars, each with its share of the whole | `BarChart` with `share` |
| 5 | What exactly are the rows? Where is this one? | A table with exact values, which can be sorted | `Table` |

"Why?" is the sixth, and words answer it: `Text`.

**What an application can do today, and where that ends.**

| Wanted | With the Basic Catalog | Where it ends |
|---|---|---|
| One number | `Text` with `formatNumber` or `formatCurrency` | Its change from the period before. None of the 14 functions subtracts or divides, so the application writes that sentence into the data |
| A few rows | `List` with a template of `Row` and `Text` | Nothing is a column: each `Row` is laid out alone, so values do not stand under each other. A screen reader hears one text after the other, with no heading for a cell and no way from row to row. No sorting |
| A chart | `Image`, with a picture that the server drew and a `description` | A picture has no table behind it, one size, one colour scheme, and text that does not grow with the person's own. Each change is another picture |
| A chart, in a catalog of its own | A `browserOnly` component that takes `json` and gives it to a charting library ([DEFINITION.md](DEFINITION.md) section 5) | The server draws nothing for it. No one can check what a model wrote, because `json` has no shape. The library is in the page |
| A feed of events | `List` with a template | Nowhere. So this catalog has no event feed |

## 2. The components

`packages/a2ui-data/src/catalog.ts`, in the vocabulary of [DEFINITION.md](DEFINITION.md) section 5. No component names its parents: by the standard every parent is then allowed (`a2ui_protocol.md:822`), also one of an application's own catalog.

```ts
import { action, boolean, bound, choice, dateTime, defineCatalog, defineComponent, inPage, integer, keyIn, number, object, optional, rows, string, when } from '@getforma/a2ui/define';

// One table of data, as the application placed it. Three components bind to it, and none takes it in parts.
const dataset = object({
  columns: [rows('key', {
    key: [string, 'A short, stable name for the column.'],
    label: [string, 'Its heading, as a person reads it.'],
    kind: [optional(choice('text', 'number', 'date'), 'text'), 'What its cells hold.'],
    unit: [optional(string), 'For numbers: a currency code such as "EUR", or "percent", or a short unit such as "kg".'],
  }), 'The columns, in order. The first one names each row: a thing, a place, a day.'],
  rows: [rows('key', {
    key: [string, 'A short, stable name for the row.'],
    cells: [rows('@index', {
      value: [optional(number), 'The number, in a column of numbers.'],
      text: [optional(string), 'What the cell shows. In a column of dates: the date, as "2026-12-07". Beside a number: how the application itself writes it.'],
    }), 'One cell for each column, in the order of the columns. An empty cell is {}.'],
  }), 'The rows, in the order to show them.'],
  total: [optional(integer), 'How many rows there are in all, when these are the first of more.'],
  asOf: [optional(dateTime), 'When the data was read.'],
  source: [optional(string), 'Where it is from, in a few words.'],
});
const title = [bound(string), 'What is shown, in a few words. Say what it is, not what it means: you have not seen the numbers.'] as const;
const data = [bound(dataset), 'Bind it to a table under /app. Never write rows or numbers yourself.'] as const;
const said = { 'data.rows.cells.said': inPage('') };   // the number or the date of a cell, in the person's language

const Figure = defineComponent({
  description: 'One number that matters, with its name and its change from the period before.',
  props: {
    label: [bound(string), 'What the number is, in a few words.'],
    figure: [bound(object({
      value: [number, 'The number now.'],
      text: [optional(string), 'How the application itself writes it.'],
      unit: [optional(string), 'As for a column.'],
      previous: [optional(number), 'The number of the period before. Left out when it is not known.'],
      period: [optional(string), 'The period before, in words: "week 49".'],
      good: [optional(choice('up', 'down', 'neither'), 'neither'), 'Which way is good news. It chooses a colour and never a word.'],
      asOf: [optional(dateTime), 'When it was read.'],
    })), 'Bind it to a figure under /app. Never write the number yourself.'],
  },
  derive: { said: inPage(''), change: inPage(''), direction: inPage('flat'), tone: inPage('plain') },
});
const Table = defineComponent({
  description: 'Rows and columns of data that the application placed. For exact values, and for finding one row.',
  props: {
    title, data,
    sortBy: [optional(bound(string)), 'The key of the column that the rows are sorted by. Bind it: a press on a heading writes it.'],
    descending: [optional(bound(boolean)), 'Whether the largest comes first. Bind it: a second press on the same heading writes it.'],
    sort: [optional(action('sort_rows', { by: 'sortBy', descending: 'descending' })), 'Raised after a press on a heading. Without it the headings are no buttons.'],
    more: [optional(action('more_rows')), 'Raised by the button under the rows, which is there while `total` says that there are more.'],
  },
  derive: { ...said, count: inPage(''), reach: inPage(''),   // "200 of 12,400 rows"; a `tabindex` for the box, while it scrolls
    'data.columns.by': keyIn('sortBy'),
    'data.columns.sorted': when('data.columns.by', { true: when('descending', { true: 'descending', false: 'ascending' }), false: 'none' }) },
});
const LineChart = defineComponent({
  description: 'How up to four figures changed over time. The first column of the data is the time, and each column of numbers is a line.',
  props: { title, data },
  derive: { ...said, summary: inPage('') },
});
const BarChart = defineComponent({
  description: 'Up to twelve things compared by one figure, as bars from zero. The first column names the things, and the first column of numbers is drawn.',
  props: { title, data, share: [optional(boolean, false), 'Writes beside each bar its share of the sum. For the parts of a whole.'] },
  derive: { ...said, summary: inPage('') },
});
export default defineCatalog({
  catalogId: 'https://getforma.dev/a2ui/catalogs/data/v1/catalog.json', title: 'Forma Data',
  description: 'Figures, tables and two charts for data that an application placed.',
  instructions: 'Take a Figure for one number, a LineChart for change over time, a BarChart to compare up to twelve things or the parts of a whole, and a Table when exact values matter or nothing else fits. Bind `data` and `figure`, and never write a row or a number.',
  components: { Figure, Table, LineChart, BarChart },
});
```

**What became a component, a setting, or nothing.**

| Asked for | Is | Why |
|---|---|---|
| A table with sorting | `Table`. Sorting is two settings and an action | Below |
| Change over time; comparing | `LineChart`; `BarChart`. Not one `Chart` with a kind | Their settings differ, and so do their sentences for a model. `share` on a line means nothing. Upstream's own suites call them so (`core/multi_catalog.yaml:32-33, 129-130`) |
| Parts of a whole | `share`, a setting of `BarChart` | A length is read more exactly than an angle (Cleveland and McGill, 1984). A slice needs an edge and a label to be told apart at all (WCAG 1.4.11), takes no negative value, and its labels do not fit in 320 pixels |
| A figure with its change | `Figure`. The change is no setting: the component works it out from `value` and `previous` | So the change can never disagree with the two numbers |
| A heat map | Left out | Colour alone carries the value there. It waits for an application that needs one |
| An event feed | Left out | `List` with a template draws it (section 1) |
| A line inside a figure | Left out | A second component in the first. `Row` puts a `Figure` beside a `LineChart` |

**Is the vocabulary enough?** Almost. What this declaration asks of it:

| Asked | Has it | Then |
|---|---|---|
| A bound object that holds lists, and a list in each row | Yes ([DEFINITION.md](DEFINITION.md) sections 5 and 7) | |
| A rule on a list in an object, and on a list in a row: `'data.columns.sorted'`, `'data.rows.cells.said'` | Not tried. A rule is named `'list.name'` | The first ticket tries it first. Its size assumes that it works |
| A list in another order than the data's | No | Sorting, below |
| A value that the first HTML shows plainly and the page then writes in the person's language | Half: `inPage` has one fixed first value | A rule of the stylesheet shows the plain number meanwhile (section 5) |
| A setting that takes a path and nothing else | No. The standard has it: a catalog may refer to `DataBinding` (`a2ui_protocol.md:605`) | Not asked for yet (section 3) |
| Functions, a parent from a third catalog, ranges | | None is needed (section 6) |

**Sorting.** A press on a heading writes `sortBy` and `descending`, and raises `sort`. The application's server gets the action ([BRIDGE.md](BRIDGE.md) 3.2) and sends the rows in the new order. Whether it asks a model for that is its own choice. The heading says how the column is sorted with `aria-sort`, from `keyIn` and `when`, so the first HTML says it too.
The page does not sort, for two reasons. A view is given a list in the order of the data, and no rule gives it another: sorting in the page is a third rule, which [DEFINITION.md](DEFINITION.md) section 8 keeps for a new decision. And a page that holds 200 of 12,400 rows and sorts them shows the largest of 200 as the largest.
**Recommended:** the action first. Then the rule, for a table that is whole (no `total`): ticket D5, with its own decision. **Against:** a request for a table of five rows, and no sorting with scripts off.

**What happens with little, with much, and with what is missing.**

| | `Figure` | `Table` | `LineChart` | `BarChart` |
|---|---|---|---|---|
| One row | | One row | One point, with its value | One bar |
| No rows, or nothing at the path yet | A dash in place of the number | The headings, and "No rows." across them | "No data." in place of the plot, and no axes | The same |
| More than it draws | | The rows it was sent, then "200 of 12,400 rows" and the `more` button | 500 points and 4 lines. The sentence says what is left out, and the table has it | The first 12 rows in the data's order, and "12 of 180 shown" |
| Ten thousand rows | | Never reach a page: section 3 | The same | The same |
| A missing value: a cell `{}`, or text where a number belongs | Without `value` a dash. Without `previous` no change | A dash, read out as "no value". Never 0 | The line ends there and begins again. Nothing is drawn across. The sentence counts it | No bar, and a dash where the value stands |
| A negative value | A minus sign. The direction comes from the two numbers | A minus sign | The scale goes below zero, and the zero line is drawn | The bar goes to the other side of the zero line. With `share` no share is written, and the chart says why |
| A column of another unit | | Shown | Not drawn, and said. It is in the table | Only the first column of numbers is drawn |
| A row with fewer cells than columns | | Reported once in development (`DATA_ERROR`). The builder of section 3 never writes one | The row is left out | The same |

## 3. Where the numbers are

**In the application's data, under `/app`.** The application places it with each drawing (`Drawing::with_data`, D27 in [ARCHITECTURE.md](ARCHITECTURE.md)). A model is given the shape of that data: names and types, and no value (`crates/forma-a2ui/src/agent/shape.rs`). So it cannot write a number again. It can only point at one. In the study of FORMA-464, replies that only pointed were valid 32 times of 32, with 37 % fewer output tokens.

```json
{ "parcels": { "asOf": "2026-12-14T06:00:00Z", "source": "dispatch log",
    "columns": [{ "key": "week", "label": "Week of", "kind": "date" }, { "key": "parcels", "label": "Parcels", "kind": "number" }],
    "rows": [{ "key": "w49", "cells": [{ "text": "2026-11-30" }, { "value": 45310 }] },
             { "key": "w50", "cells": [{ "text": "2026-12-07" }, { "value": 48210 }] }] } }
```

A model then writes `{"id": "trend", "component": "LineChart", "title": "Parcels delivered per week", "data": {"@path": "/app/parcels"}}`.

| The shape | For it | Against it |
|---|---|---|
| **Columns, and rows of cells in their order. Chosen** | A view computes nothing, so a server can draw the table. Headings and units come with the numbers. One binding | It is not what a query returns: one function makes it from records (`Dataset::from_records`, ticket D1). A model sees `cells` and not the names of the columns, so it cannot choose columns: the application places one table for each question. Each cell counts as a row against the cap |
| Records with named members, and the model writes the columns | It is what a query returns. A model sees the names and can choose | A view would read `row[column.field]`, which no rule can say: a third rule and an open object type, in the page and in Rust. The model would write headings and units, and nothing checks them |
| One list for each column | Good for a line | No table can be drawn from it without turning it round. One hole moves every value after it |

**The application aggregates, always.** No component sums, averages, groups or samples. Two things a component works out, each from numbers that stand beside it: the change of a `Figure`, and a `share`. The sentence of a chart picks the first, the last, the lowest and the highest value and counts the holes.

**A page is sent a page of rows.** A surface holds 10,000 rows of lists ([SECURITY.md](SECURITY.md) section 6), and a cell is one. So a table of six columns can have about 1,400 rows, and a server refuses a surface past the cap. `Dataset::from_records` cuts at 200 rows unless told otherwise, and writes `total`.

**What keeps a chart from saying what the data does not.**

| Rule | Keeps out |
|---|---|
| One binding. Headings, units, the date and the source are in the same object as the numbers | A heading from one place over numbers from another |
| Bars start at zero, and no setting changes that | A difference that looks larger than it is |
| The ends of a line's scale are written on the axis. Zero is on it when the smallest value is less than half the largest | A slope with no measure |
| One scale for a chart. A column of another unit is not drawn, and the chart says so | Two axes, which can be made to show anything |
| Time is spaced by its dates, not by the number of the row | A month without data that looks like no time at all |
| What is missing is a gap or a dash | A zero that nobody measured, a line across what is unknown |
| What is cut is said: "200 of 12,400 rows", "12 of 180 shown" | A part taken for the whole |
| The sentence under a chart is worked out from the data. No model writes it | A finding that the numbers do not hold |
| The table of a chart is the data it was drawn from | A plot that cannot be checked |

Nothing here stops a wrong title, the wrong table for a question, or an application that added up wrongly. The catalog's instruction tells a model to name what is shown and not what it means.

**A table written in place.** `bound` also takes the data itself, as the standard's types do, and an agent without an application behind it has nothing else. For a model behind our server the instruction says to bind. The evaluation of ticket D6 counts how often one writes rows instead. Only if that is not zero does the vocabulary need "a path and nothing else".

## 4. For everyone

| | `Table` | `LineChart`, `BarChart` | `Figure` |
|---|---|---|---|
| A screen reader hears | A `<table>` with its `<caption>`, `<th scope="col">` and `<th scope="row">`. Each cell with its headings, by the reader's own table keys | A group with the title as its name. Then the sentence. Then "Data table", which opens to the table. The plot is `aria-hidden`: all it shows is in those two | The name, the number, then "up 6.4 % from week 49 (45,310)" |
| A keyboard | A heading that sorts is a `<button>` in its `<th>`. The box that scrolls takes the focus only while it scrolls | One stop: the summary of the table. Nothing in a plot is pressed, and nothing needs a pointer over it | No stop |
| Without colour | Sorted is a mark and `aria-sort` | Lines differ by their dashes and have their names at their ends. One colour for all bars. Values stand in text | An arrow and the word. `good` adds a colour |
| Text at 200 %, and 320 pixels wide | A table may scroll sideways, and a cell may not (WCAG 1.4.10). The first column stays in sight | The plot is drawn for the width it has. Its text is sized in the page's units, and fewer marks are written on a narrow axis. Bars lie flat, so a name is never turned | Wraps |
| Print | As on screen, without the buttons | The plot, the sentence, and the table opened where a stylesheet can open it (`::details-content`, in every current browser since September 2025) | As on screen |
| Reduced motion | Nothing moves | Nothing moves, on drawing or on a change. So there is nothing to turn off | Nothing moves |
| Forced colours | The system's | Marks in `CanvasText` | The system's |

- **A table, not a grid.** A grid is for cells that a person moves between and changes. A screen reader already walks a `<table>` cell by cell. Sorting follows the sortable table of the ARIA Authoring Practices: `aria-sort` on the heading, a button inside it, the mark hidden from the button's name, and one sentence in the caption for all headings.
- **The two parts of a chart's text.** WAI's tutorial for complex images asks for a short text that names the picture and a long one that holds what it shows, and notes that a description reached by `aria-describedby` loses its table. So the title names the figure, and the table is in it, as a table. The marks get no roles: the ARIA graphics module has some, but a plot of 500 points read mark by mark helps nobody, and the table has every one of them.
- **Contrast.** A line or a bar has 3 to 1 against what is behind it, text 4.5 to 1 (WCAG 1.4.11, 1.4.3). The colours come from the properties that `basic.css` reads, and four more for the lines.
- [A11Y-CHECK.md](A11Y-CHECK.md) gains steps for a table and a chart with the first ticket of each.

## 5. How it is drawn

A component is a compiled view, as in the Basic Catalog: one module for the page and for the server (FORMA-510, FORMA-570). A view computes nothing, and a server knows two rules, `keyIn` and `when` ([DEFINITION.md](DEFINITION.md) sections 7 and 8). A scale is arithmetic over all rows. So:

```tsx
<figure class="a2ui-chart" role="group" aria-labelledby={props.domId}>
  <figcaption id={props.domId}>{() => props.title}</figcaption>
  <p class="a2ui-chart-summary">{() => props.summary}</p>
  <svg class="a2ui-chart-plot" aria-hidden="true" ref={plot(props)} />
  <details><summary>Data table</summary><table>…the markup of Table…</table></details>
</figure>
```

`plot` is a function of the page, given to `ref` as `Icon` gives one for its drawing. It asks for `plot.js` with the first chart, as the first icon asks for the default set, and draws with `createElementNS` and `setAttribute`: a scale, round steps, a path, rectangles, text. About 230 lines, and no library.

| | In the first HTML, and with scripts off | When the page has taken over |
|---|---|---|
| `Figure` | The name. The number as JSON writes it, `48210`, or the application's own text | The number in the person's language. The change, as an arrow and in words |
| `Table` | The caption, the headings with `aria-sort`, every cell, `asOf` and the source. Numbers as above. The headings look like buttons and do nothing | Numbers and dates in the person's language. "200 of 12,400 rows". The buttons work |
| `LineChart`, `BarChart` | The title, and the table behind "Data table", which opens without a script. With scripts off the plot's box is not there (`@media (scripting: none)`). With scripts on it is empty, and as high as it will be | The plot and the sentence. Nothing moves down |

- **A plain number, then a written one.** `<data value={() => cell.value as number}>{() => cell.said}</data>`, and in the stylesheet `data:empty::before { content: attr(value) }`. The first HTML shows `48210`, and the page writes `48,210` into the same element. An application that wants no change between the two writes `text` itself, as [SSR.md](SSR.md) section 3 says of every formatted value. Without the stylesheet such a cell is empty until the page runs.
- **No plot from the server: recommended.** A plot there would need a third rule, a scale, held to the last digit in two languages, and round steps need a logarithm. Size L, for a picture that is there a moment earlier. It reopens when somebody needs a chart where no script runs.
- **A policy without inline styles is enough.** Geometry is SVG attributes: `d`, `x`, `y`, `width`, `transform`. Colours and sizes are classes of `@getforma/a2ui-data/data.css`. There is no `style` attribute, no `<style>`, and no HTML sink, so Trusted Types has nothing to refuse. The directive `style-src-attr` is about the `style` attribute. The first chart ticket holds this with a test under the strict policy of [SECURITY.md](SECURITY.md) section 4.
- **What the chart grammars leave to the page.** Vega-Lite draws 200 pixels wide unless told. Its `"container"` width is for single and layered views, and needs a size from outside the plot. Its `fit` "can not always ensure that all content remains visible". Its page on size has no word about a small screen or about text. These components have no size setting at all.

**Bytes, gzip. Estimates: nothing is built.** Two measures stand behind them. All of `SummaryTable`, a table of three columns with one handler, is 710 in a page ([DEFINITION.md](DEFINITION.md) section 11). Four modules of plain logic in `basic/` are 6,506 for 916 lines, about 7 a line (`regex.ts`, `functions.ts`, `date.ts`, and `markdown.ts` with `rich-text.ts`; [ARCHITECTURE.md](ARCHITECTURE.md) section 9). The estimates take 8.

| Part | From | Estimate |
|---|---|---|
| The catalog, its words, and the writing of numbers and dates | 45 lines | 360 |
| `Table`: the view, two handlers, the cell and count values, its rows of the check table | `SummaryTable` and a half | 1,100 |
| `Figure` | A view of 15 lines, 25 of values, its rows of the check table | 600 |
| `LineChart` and `BarChart` before a plot is drawn: two views with their tables, and the function that asks for `plot.js` | The table's markup three times, which a compressor shares | 700 |
| **A page that draws no chart** | | **about 2,800** |
| `plot.js`, with the first chart: scale and steps 40 lines, SVG helpers 20, axis 35, line with gaps and end labels 45, bars 40, the sentence 30, a new width 20 | 230 lines | 1,850 |
| **A page that draws charts** | | **about 4,600** |
| `data.css`, linked | `basic.css` is 4,866 for 18 components | 1,300 |

- These are beside the page of the gate, which counts `@getforma/ag-ui` and `@getforma/a2ui` and stays as it is. Of those the package needs `@getforma/a2ui` with its renderer, 34,771, which a page that draws any surface has. It gets a ratchet of its own in `scripts/agent-ui-size.json`: 3,500 for its entry and 2,500 for `plot.js`, set again from the first measurement.
- **A page takes the whole catalog.** It cannot take the table alone: a page that says it knows a catalog and draws a part of it tells an agent something untrue. A page that draws no chart never asks for `plot.js`. A way to take `Table` alone would save about 1,300 more.

## 6. Three open points of the vocabulary

[DEFINITION.md](DEFINITION.md) section 12 leaves three things out until an application needs one. This catalog needs none.

| Point | Needed here? | What it would cost |
|---|---|---|
| A catalog's own functions | No. How a number is written is a property of the data (`unit`), so a cell, an axis and a screen reader say it alike. Adding up is the application's | M. A word in `define.ts`, the document's `functions`, the signatures for a model. `createCatalog` takes `functions` already. On a server each one is late: nothing in the first HTML ([SSR.md](SSR.md) section 3) |
| A parent from a third catalog | No. The four are leaves, and name no parents | S. The standard's `allowedParents` holds bare names (`a2ui_protocol.md:822`). The generator would be told which other catalogs it may know names from |
| Ranges of numbers | No. No setting here is a number | S. A word in `define.ts`. The document, the page's checker and the text for a model read `minimum` and `maximum` already, because upstream's catalog has them |

Two points that the three do not cover came up, and are in section 2: a list in another order, and a first value that is another setting. A third is in section 7: what a view may know of the page.

## 7. How it ships

**Recommended: a package of its own, `@getforma/a2ui-data`.** [ARCHITECTURE.md](ARCHITECTURE.md) section 10 already says that a new catalog is a new `Catalog` in its own package.

| | A package of its own | An entry `@getforma/a2ui/data` |
|---|---|---|
| For | It is built as an application builds a catalog: `define`, `createCatalog`, a stylesheet, nothing private. Whatever it lacks, every application lacks. Its bytes and its version are its own | No fifth name. It can reach what the package keeps to itself |
| Against | A fifth name in the inventories and in every release. Three things it cannot reach today, below | The byte gate counts every page entry of the package, or gets another exception. The Basic Catalog would no longer be the only catalog that is built with private parts |

What an outside catalog cannot do today, and ticket D1 adds for every catalog:

| Missing | Today | Then |
|---|---|---|
| The page's language and time zone, in a function of `derive` | The processor has them (`locale`, `timeZone`). A view's function is given `props`, the row and `has` | It is given them too. Else a number here and one of `formatNumber` could differ on one surface |
| The application's words | `Messages` is for the package's own sentences | `createDataCatalog({ words })`, with English as the default: "No rows.", "Data table", "up", "no value" |
| A package's catalog in the build | `catalogs` takes the path of a `catalog.ts`, or `'@getforma/a2ui/basic'` | It takes a package that has `./views.json` and the generated files beside it (D42) |

**In the page**, beside the Basic Catalog: `new MessageProcessor({ catalogs: [basicCatalog, dataCatalog] })`, and one more stylesheet.
**On the wire**, in one surface: the surface names the Basic Catalog, and a component of this one says `"@catalogId"` (`a2ui_protocol.md:517-528`). Our page draws such a surface already (A-08 in [acceptance-matrix.md](acceptance-matrix.md)).
**For a model behind our server**, not yet. `ModelKit::new` takes one document, and `@catalogId` is among what a model does not write (`crates/forma-a2ui/src/agent/tool.rs`). Ticket D2: the kit takes several documents, tells the model of all their components, and writes `@catalogId` itself from the component's name. Until then a model draws a `Table` or a `Figure` as a whole surface.
**The id** follows [PROFILE.md](PROFILE.md) ("Catalog ids") and FORMA-503: the document is served at its address, and `v1` never changes once it is released.

## 8. What the wire allows

| The standard says | Where | So |
|---|---|---|
| An agent writes for a catalog that the renderer knows. A renderer lists them, in the order it prefers | `a2ui_protocol.md:541, 1668` | A renderer that does not list this catalog is never sent a `Table`. Our server tells a model only of catalogs that the page and the server share (`ServedCatalogs`) |
| A component whose catalog the renderer lacks is an error, `CATALOG_NOT_FOUND`. There is no fallback to another catalog | `a2ui_protocol.md:526, 1586` | The agent falls back, not the wire |
| A catalog of one's own is the expected case: "most production applications will define their own catalog" | `a2ui_protocol.md:541` | A catalog under our address is to any other renderer a custom catalog like any other |
| Catalogs mix in one surface | `a2ui_protocol.md:517-528` | Section 7 |
| Developers of renderers and agents "must agree on shared catalogs with well-known IDs" | `a2ui_protocol.md:547` | The document is public at its id. A renderer of another make that wants these four reads it there |

**What an agent sends to a renderer without this catalog:** the Basic Catalog, as in section 1. A `Text` for a figure, a `List` of `Row`s for a few rows, an `Image` for a chart if its server can draw one. That is less, and it is the same data.

**What the standard's documents say of charts.** The protocol names none. Its suites use a chart as their example of a second catalog: `LineChart` and `BarChart` in a `chart_catalog` (`core/multi_catalog.yaml:32-33, 129-130`), and a `Chart` with `"values": [1, 2, 3]` written in place (`examples/chart_series.json:16-17`). Upstream also publishes a VegaChart catalog, which a vendored suite names (`core/catalog.yaml:767-771`) and [PROFILE.md](PROFILE.md) declines. It has one component, whose `spec` is a whole Vega-Lite specification as any JSON value. A model then writes the data and the program that draws it. Nobody can check either, there is no table behind the picture, and the page needs the library. This proposal goes the other way on each of the four. By AU-16 it is offered upstream once it has been of use.

## 9. The tickets

Not filed. Each is of use without the next.

| | Ticket | Size | Holds |
|---|---|---|---|
| D1 | `Table` and `Figure`, the package, the data | L | The package and its catalog. `Table`, `Figure`, `data.css`. `Dataset::from_records` in `forma-a2ui`. The three additions of section 7. The rule on a nested list, tried first. Tests: every string as text; no row, one, 200, more than the cap; missing and negative values; the same DOM from the server and from the page; scripts off; 200 % and 320 pixels; both colour schemes as pictures; the size ratchet |
| D2 | A model draws with two catalogs | M | `ModelKit` with several documents, and `@catalogId` written for the model. An example: a `Column` with two `Figure`s, a `Text` and a `Table` |
| D3 | `LineChart` | M | `plot.js`: scale, steps, the line with its gaps, names at the ends, the sentence, a new width. Its table. Tests under the strict policy, in forced colours, in print |
| D4 | `BarChart`, with `share` | S | On D3 |
| D5 | Sorting in the page, for a table that is whole | M | The third rule, "the order of a list by a state", with its decision in [DEFINITION.md](DEFINITION.md) section 8. In the page only: the first HTML keeps the order of the data |
| D6 | What a model does with it | S | Twenty questions about data, as FORMA-515 asks of the Basic Catalog: a valid first reply, the component that fits the question, and no row written in place |

**D1 alone** answers questions 1 and 5 with what the Basic Catalog cannot say, in the first HTML and with scripts off. It answers question 3 as a sorted table. And it proves the shape of the data, on which the two charts only draw.

**With the build**, elsewhere: a fifth name in the inventories and in section 2 of [ARCHITECTURE.md](ARCHITECTURE.md), which needs its own word because the approved plan names four; a row for the catalog in [PROFILE.md](PROFILE.md); the steps of [A11Y-CHECK.md](A11Y-CHECK.md).

## Sources

The standard is cited by line from the vendored files under `spec/vendor/a2ui/upstream/`. The rest was read on 2026-12-25.

| For | Source |
|---|---|
| Sorting a table | W3C, ARIA Authoring Practices Guide, "Sortable Table Example", w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/ |
| The text of a chart | W3C WAI, Images Tutorial, "Complex Images", w3.org/WAI/tutorials/images/complex/ |
| Contrast of lines and slices; a table at 320 pixels | W3C, Understanding WCAG 2.2: 1.4.11 Non-text Contrast, and 1.4.10 Reflow, which excepts data tables, though "individual cells would still need to meet Reflow" |
| Roles for the marks of a chart | W3C, WAI-ARIA Graphics Module 1.0, Recommendation of 2 October 2018 |
| `scripting`, `::details-content`, `style-src-attr` | MDN Web Docs, the pages of those names |
| What a grammar says of size | Vega-Lite documentation, "Customizing Size", vega.github.io/vega-lite/docs/size.html |
| Length against angle | W. S. Cleveland and R. McGill, "Graphical Perception", Journal of the American Statistical Association 79 (387), 1984 |
