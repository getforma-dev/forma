# Figures, tables and charts: a second catalog of Forma's own (FORMA-506)

**Status: decided on 2026-12-25, and the first step is built (FORMA-604, FORMA-605).** The name `@getforma/a2ui-data`, the four components and the first step are decided. `Table` and `Figure` are built, in the page and in the first HTML of a server, with `Dataset` in `forma-a2ui`. A model behind our server draws them beside the components of another catalog, from a table that the application placed with a sentence. The two charts and sorting in the page are not built: section 9. Sections 1 to 8 are the design as it was decided. Where the build changed a shape of it, sections 10 and 11 say what and why, and the code is right where the two differ. The pictures are drawings with invented data, made before anything was built. `npm run gallery -w packages/a2ui-data` shows what is built.
How a catalog is declared is in [DEFINITION.md](DEFINITION.md), the first HTML in [SSR.md](SSR.md), what a surface must hold in [SECURITY.md](SECURITY.md), and the bytes in [ARCHITECTURE.md](ARCHITECTURE.md) section 9.

## The design on one page

The Basic Catalog has 18 components and neither a table nor a chart (`a2ui_protocol.md:1244-1263`). Every application that shows data needs both.

| Asked | Proposed | Against it |
|---|---|---|
| The name | The catalog "Forma Data", `https://getforma.dev/a2ui/catalogs/data/v1/catalog.json`, in a package of its own, `@getforma/a2ui-data` | A fifth name in every inventory. It could be an entry of `@getforma/a2ui` (section 7) |
| The scope | Four components: `Figure`, `Table`, `LineChart`, `BarChart`. Three of them read one shape of data | No donut, no heat map, no event feed, no chart grammar. An application that needs one writes it in its own catalog |
| Whether to build | The first two tickets, as one step. D1: `Table` and `Figure`, drawn by the server too. D2: a model may put them beside a heading, a text, or each other. The charts when these are in use | Until the charts, change over time (question 2 of section 1) has no picture, and 3 and 4 are answered by a table |
| What it costs | D1 is L and D2 is M. The charts are M and S. A page loads about 2,800 bytes gzip more, or 4,600 when it draws a chart (estimates, section 5) | D1 without D2 is cheaper, and then a model behind our server draws one `Table` or one `Figure` as a whole surface, with no heading and nothing beside it |

Three rules carry the rest.

1. **One binding, to data that says what it is.** A component points at one table of data that the application placed. Headings, units and dates travel with the numbers. A model writes a title and a path, and no number.
2. **A chart is a second way to see a table.** Every chart holds its table. The first HTML, a screen reader and a printer get the table. The plot comes when the page runs.
3. **Nothing dear before it is used.** No library. The code that draws a plot is a file of its own, which a page asks for with its first chart.

**Cost if wrong.** A package that nobody imports, and one catalog id that stays served. Nothing in the four packages depends on it. What the first ticket adds to them is of use to any application's catalog: section 7.

| | Light | Dark |
|---|---|---|
| `Figure` | ![Two figures, each with its change in an arrow and in words](data-catalog/figure-light.svg) | ![The same, dark](data-catalog/figure-dark.svg) |
| `Table` | ![A table sorted by its second column, with one empty cell](data-catalog/table-light.svg) | ![The same, dark](data-catalog/table-dark.svg) |
| `LineChart` | ![A line over twelve weeks with a gap where a row has no value](data-catalog/line-light.svg) | ![The same, dark](data-catalog/line-dark.svg) |

## 1. For whom, and what for

For a person who asks an agent about figures that an application holds: orders, visits, stock, tickets, money. They ask five things, and each has one screen that answers it best. "Why?" is the sixth, and words answer it: `Text`.

| | A person asks | The screen that answers it | Component |
|---|---|---|---|
| 1 | How much is it now, and is that more or less than before? | One number, large, with its change in words | `Figure` |
| 2 | How did it change over time? | A line over time, with its lowest and highest point marked | `LineChart` |
| 3 | Which is the largest? How do these compare? | Bars from zero, each with its value | `BarChart` |
| 4 | What is it made of? | The same bars, for a column of shares that the application placed | `BarChart` |
| 5 | What exactly are the rows? Where is this one? | A table with exact values, which can be sorted | `Table` |

**What an application can do today, and where that ends.**

| Wanted | With the Basic Catalog | Where it ends |
|---|---|---|
| One number | `Text` with `formatNumber` or `formatCurrency` | Its change from the period before. None of the 14 functions subtracts or divides, so the application writes that sentence into the data |
| A few rows | `List` with a template of `Row` and `Text` | Nothing is a column: each `Row` is laid out alone, so values do not stand under each other. A screen reader hears one text after the other, with no heading for a cell and no way from row to row. No sorting |
| A chart | `Image`, with a picture that the server drew and a `description` | A picture has no table behind it, one size, one colour scheme, and text that does not grow with the person's own. Each change is another picture |
| A chart, in a catalog of its own | A `browserOnly` component that takes `json` and gives it to a charting library ([DEFINITION.md](DEFINITION.md) section 5) | The server draws nothing for it. No one can check what a model wrote, because `json` has no shape. The library is in the page |
| A feed of events | `List` with a template | Nowhere. So this catalog has no event feed |

## 2. The components

`packages/a2ui-data/src/catalog.ts`, in the vocabulary of [DEFINITION.md](DEFINITION.md) section 5. The file as built has `Figure` and `Table`, and other derived values than the listing below: section 10. No component names its parents: by the standard every parent is then allowed (`a2ui_protocol.md:822`), also one of an application's own catalog.

```ts
import { action, boolean, bound, choice, dateTime, defineCatalog, defineComponent, inPage, integer, named, number, object, optional, rows, string } from '@getforma/a2ui/define';

// One table of data, as the application placed it. Three components bind to it, and none takes it in parts.
const Dataset = named('Dataset', object({
  columns: [rows('key', {
    key: [string, 'A short, stable name for the column.'],
    label: [string, 'Its heading, as a person reads it.'],
    kind: [optional(choice('text', 'number', 'date'), 'text'), 'What its cells hold.'],
    unit: [optional(string), 'For numbers: a currency code such as "EUR", or "percent", where 96.2 means 96.2 %, or a short unit such as "kg".'],
    sorted: [optional(choice('none', 'ascending', 'descending'), 'none'), 'How the rows stand by this column now.'],
  }), 'The columns, in order. The first one names each row: a thing, a place, a day.'],
  rows: [rows('key', {
    key: [string, 'A short, stable name for the row.'],
    name: [optional(string), 'What the row is, for the first column. A date is written as "2026-12-07".'],
    cells: [rows('@index', {
      value: [optional(number), 'The number, in a column of numbers.'],
      text: [optional(string), 'What the cell shows: a text, or a date as "2026-12-07". Beside a number: how the application itself writes it, with its unit.'],
    }), 'One cell for each column after the first, in their order. An empty cell is {}.'],
  }), 'The rows, in the order to show them.'],
  total: [optional(integer), 'How many rows there are in all, when these are the first of more.'],
  asOf: [optional(dateTime), 'When the data was read.'], source: [optional(string), 'Where it is from, in a few words.'],
}), 'A table that the application placed.');
const title = [bound(string), 'What is shown, in a few words. Say what it is, not what it means: you have not seen the numbers.'] as const;
const data = [bound(Dataset), 'Bind it to a table under /app. Never write rows or numbers yourself.'] as const;
const said = { 'data.rows.said': inPage(''), 'data.rows.cells.said': inPage('') };   // a number or a date in the person's language: section 5
const Figure = defineComponent({
  description: 'One number that matters, with its name and its change from the period before.',
  props: {
    label: [bound(string), 'What the number is, in a few words.'],
    figure: [bound(object({
      value: [number, 'The number now.'],
      text: [optional(string), 'How the application itself writes it, with its unit.'],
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
    sortBy: [optional(bound(string)), 'The key of the column to sort by. Bind it: a press on a heading writes it. The rows say themselves how they stand.'],
    descending: [optional(bound(boolean)), 'Whether the largest is to come first. Bind it: the same press writes it.'],
    sort: [optional(action('sort_rows', { by: 'sortBy', descending: 'descending' })), 'Raised after a press on a heading. Without it the headings are no buttons.'],
    more: [optional(action('more_rows')), 'Raised by the button under the rows, which is there while `total` says that there are more.'],
  },
  derive: { ...said, count: inPage(''), reach: inPage('') },   // "200 of 12,400 rows"; a `tabindex` for the box, while it scrolls
});
const LineChart = defineComponent({
  description: 'How up to four figures changed over time. The first column of the data has to be dates, and each column of numbers is a line.',
  props: { title, data }, derive: { ...said, summary: inPage('') },
});
const BarChart = defineComponent({
  description: 'Up to twelve things compared by one figure, as bars from zero. The first column names the things, and the first column of numbers is drawn. For the parts of a whole take a table whose first numbers are shares.',
  props: { title, data }, derive: { ...said, summary: inPage('') },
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
| Change over time; comparing | `LineChart`; `BarChart`. Not one `Chart` with a kind | They need other data, and so another sentence for a model: dates, or things. Upstream's own suites call them so (`core/multi_catalog.yaml:32-33, 129-130`) |
| Parts of a whole | Data: a column of shares, which the application places (section 3) | A component has only the rows it was sent, and cannot know that they are the whole. In the data the share is in the first HTML and in the table, for everyone. As bars, because a length is read more exactly than an angle (Cleveland and McGill, 1984). A slice needs an edge and a label to be told apart at all (WCAG 1.4.11), takes no negative value, and its labels do not fit in 320 pixels |
| A figure with its change | `Figure`. The change is no setting: the component works it out from `value` and `previous` | So the change can never disagree with the two numbers |
| A heat map; an event feed | Left out | In a heat map colour alone carries the value. `List` with a template draws a feed (section 1) |

**Is the vocabulary enough?** Almost. The generator refused this declaration for one reason, the first row. FORMA-604 changed that, and it writes all files.

| Asked | Has it | Then |
|---|---|---|
| A rule on a list in an object, and on a list in a row: `'data.rows.said'`, `'data.rows.cells.said'` | Not in the generator: `"data.rows" is not a list of objects. There is none`. It looks for the list among the settings only. The page's renderer and the evaluator in Rust walk such a path already: both were run with it | Built with FORMA-604: `read.ts` finds the list by its path, and `emit.ts` writes the types of its rows and of the functions in `derive`. All three rules may stand on such a list. `keyIn` over a state is refused for a list in each row of another, because nobody could say of which list the state's first value is ([DEFINITION.md](DEFINITION.md) section 8) |
| The first cell of a row as a heading, and the others not | No. The compiler wants one fixed element for a row of a list (BUILD-613) | The name of a row is a field beside its cells, `name` |
| A list in another order than the data's | No | Sorting, below |
| A value that the first HTML shows plainly and the page then writes in the person's language | Half: `inPage` has one fixed first value | The plain value is an element of its own beside it, and a rule of the stylesheet hides it once the other has words (section 5) |
| A setting that takes a path and nothing else | No. The standard has it: a catalog may refer to `DataBinding` (`a2ui_protocol.md:605`) | Not asked for yet (section 3) |

**Sorting.** Two things, kept apart. How the rows stand is in the data: `sorted` of a column, written by whoever put the rows in order, and `aria-sort` is that and nothing else. What a person asks for is in `sortBy` and `descending`. A press on a heading writes both and raises `sort`: the other way round if the rows stand by this column, else the largest first for numbers and the smallest first for the rest. The application's server gets the action ([BRIDGE.md](BRIDGE.md) 3.2) and sends the rows in the new order, with their `sorted`. Whether it asks a model for that is its own choice.
So the mark is right in the first HTML, also when nobody pressed. While the answer is on its way, the old rows stand under the old mark, and after half a second a line along the top of the frame says that the assistant is working (FORMA-624). When the request fails or is refused, both stay, nothing shows what was asked for, and the same press asks the same again.
The page does not sort, for two reasons. A view is given a list in the order of the data, and no rule gives it another: sorting in the page is a third rule, which [DEFINITION.md](DEFINITION.md) section 8 keeps for a new decision. And a page that holds 200 of 12,400 rows and sorts them shows the largest of 200 as the largest.
**Recommended:** the action first. Then the rule, for a table that is whole (no `total`), which must then give `aria-sort` too: ticket D5, with its own decision. **Against:** a request for a table of five rows, and no sorting with scripts off.

**What happens with little, with much, and with what is missing.**

| | `Figure` | `Table` | `LineChart` | `BarChart` |
|---|---|---|---|---|
| One row | | One row | One point, with its value | One bar |
| No rows, or nothing at the path yet | A dash in place of the number | The headings, and "No rows." across them | "No data." in place of the plot, and no axes | The same |
| More than it draws, or ten thousand rows | | The rows it was sent, then "200 of 12,400 rows" and the `more` button. Ten thousand never reach a page: section 3 | 500 points and 4 lines. The sentence says what is left out, and the table has it | The first 12 rows in the data's order, and "12 of 180 rows". Largest first is the application's to place |
| A missing value: a cell `{}`, or a `value` that is no number | Without `value` a dash. Without `previous` no change. From 0 no percentage, and a change of percentages is in points | A dash, read out as "no value". Never 0 | The line ends there and begins again. Nothing is drawn across. The sentence counts it | No bar, and a dash where the value stands |
| A negative value | A minus sign. The direction comes from the two numbers | A minus sign | The scale goes below zero, and the zero line is drawn | The bar goes to the other side of the zero line |
| The first column is not `kind: 'date'`, or no column is `kind: 'number'` | | Shown | No line. "No dates to draw a line over.", or "No numbers to draw.", in place of the plot, and its table | Any first column is drawn, as names. Without numbers as for a line |
| A column of another unit | | Shown | Not drawn, and said. It is in the table | Only the first column of numbers is drawn |
| A row with fewer cells than columns | | The cells it has, and nothing after them: section 10. The builder of section 3 never writes one | The row is left out | The same |

## 3. Where the numbers are

**In the application's data, under `/app`.** The application places it with each drawing (`Drawing::with_data`, D27 in [ARCHITECTURE.md](ARCHITECTURE.md)). A model is given the shape of that data: names and types, and no value (`crates/forma-a2ui/src/agent/shape.rs`). So it cannot write a number again. It can only point at one. In the study of FORMA-464, replies that only pointed were valid 32 times of 32, with 37 % fewer output tokens.

```json
{ "parcels": { "asOf": "2026-12-14T06:00:00Z", "source": "dispatch log",
    "columns": [{ "key": "week", "label": "Week of", "kind": "date", "sorted": "ascending" }, { "key": "parcels", "label": "Parcels", "kind": "number" }],
    "rows": [{ "key": "w49", "name": "2026-11-30", "cells": [{ "value": 45310 }] }, { "key": "w50", "name": "2026-12-07", "cells": [{ "value": 48210 }] }] } }
```

A model then writes `{"id": "trend", "component": "LineChart", "title": "Parcels delivered per week", "data": {"@path": "/app/parcels"}}`.

| The shape | For it | Against it |
|---|---|---|
| **Columns, and rows of cells in their order. Chosen** | A view computes nothing, so a server can draw the table. Headings and units come with the numbers. One binding | It is not what a query returns: one function makes it from records (`Dataset::from_records`, ticket D1). The shape alone tells a model nothing: see below. It cannot choose columns, so the application places one table for each question. Each cell counts as a row against the cap |
| Records with named members, and the model writes the columns | It is what a query returns. A model sees the names and can choose | A view would read `row[column.field]`, which no rule can say: a third rule and an open object type, in the page and in Rust. The model would write headings and units, and nothing checks them |
| One list for each column | Good for a line | No table can be drawn from it without turning it round. One hole moves every value after it |

**What a model is told of a table.** By its shape a series by week and a list of depots read alike: `{columns: {key: string; kind: string; label: string}[]; rows: …}`. A model could tell them apart only by the name under `/app`: not whether there are dates, how many lines there would be, what the unit is, or whether the parts add up. So with D2 the application places a table with a sentence, `Drawing::with_dataset("parcels", "Parcels delivered in each week", dataset)`, and a figure in the same way. In place of the shape the model gets one line, in the user's role as the shape is, with every text quoted:
- `/app/parcels: Dataset, "Parcels delivered in each week". 12 rows. "Week of" (date, ascending), "Parcels" (number)`
- `/app/shares: Dataset, "Each depot's part of all parcels". 5 rows. "Depot" (text), "Share" (number, "percent"), "Parcels" (number)`

A table that is cut says so in this line, `200 of 12,400 rows` in place of `12 rows`. So a model does not name a part as the whole, and knows that `more` is of use.
No cell is in it. A heading is, so an application that makes columns out of values, one for each customer, tells the model those values. Before D2 the application says the same in the conversation, as the comment on `with_data` advises.

**The application aggregates, always.** No component sums, averages, groups or samples. One thing a component works out, from two numbers that stand beside each other: the change of a `Figure`.
**A share needs the whole**, and a component sees only the rows it was sent. `Dataset::from_records` takes all the records, and a `Dataset` keeps them until it is placed. So it makes the column: `share_of("parcels", "Share")` puts the shares, in percent and to one decimal, before the other numbers, under that heading. The cut comes last, when the table is placed. It is an error when a value is missing or negative, when the sum is 0, or when the unit is `percent`. That a column holds averages it cannot see. `sorted_by` puts all records in order, also before the cut, and writes `sorted`.
**The sentence of a chart** is worked out from the rows it has, and says "rows", because the data has no other word for them:
- A line: "12 rows from 21 Sep to 7 Dec 2026. Lowest 38,120 (5 Oct), highest 48,210 (7 Dec). 1 row has no value."
- Several lines: "12 rows from 21 Sep to 7 Dec 2026. Northgate: lowest 9,870 (5 Oct), highest 12,840 (7 Dec). Harbour: lowest …"
- Bars: "5 rows. Highest: Northgate, 12,840. Lowest: Hillcrest, 5,690."
- Any chart that is cut, by itself or by `total`: "12 of 180 rows. Of these the highest: Northgate, 12,840. …" It never claims the highest of all.

**A page is sent a page of rows.** A surface holds 10,000 rows of lists ([SECURITY.md](SECURITY.md) section 6), and a cell is one. So a table of six columns can have about 1,600 rows, and a server refuses a surface past the cap. A `Dataset` is cut to 200 rows when it is placed, unless told otherwise, and `total` is written then.

**What keeps a chart from saying what the data does not.**

| Rule | Keeps out |
|---|---|
| One binding. Headings, units, the date and the source are in the same object as the numbers | A heading from one place over numbers from another |
| Bars start at zero, and no setting changes that | A difference that looks larger than it is |
| The ends of a line's scale are written on the axis. Zero is on it when the smallest value is less than half the largest | A slope with no measure |
| One scale for a chart. A column of another unit is not drawn, and the chart says so | Two axes, which can be made to show anything |
| Time is spaced by its dates, not by the number of the row | A month without data that looks like no time at all |
| What is missing is a gap or a dash | A zero that nobody measured, a line across what is unknown |
| What is cut is said: "200 of 12,400 rows", "12 of 180 rows". A share is made before the cut | A part taken for the whole |
| The sentence and the table of a chart come from the data it was drawn from. No model writes them | A finding that the numbers do not hold, a plot that cannot be checked |

Nothing here stops a wrong title, the wrong table for a question, or an application that added up wrongly. The catalog's instruction tells a model to name what is shown and not what it means.
**A table written in place.** `bound` also takes the data itself, as the standard's types do, and an agent without an application behind it has nothing else. For a model behind our server the instruction says to bind. The evaluation of ticket D6 counts how often one writes rows instead. Only if that is not zero does the vocabulary need "a path and nothing else".

## 4. For everyone

| | `Table` | `LineChart`, `BarChart` | `Figure` |
|---|---|---|---|
| A screen reader hears | A `<table>` with its `<caption>`, `<th scope="col">` and `<th scope="row">`. Each cell with its headings, by the reader's own table keys | A group with the title as its name. Then the sentence. Then "Data table", which opens to the table. The plot is `aria-hidden`: all it shows is in those two | The name, the number, then "up 6.4 % from week 49 (45,310)" |
| A keyboard | A heading that sorts is a `<button>` in its `<th>`. The box that scrolls takes the focus only while it scrolls | One stop: the summary of the table. Nothing in a plot is pressed, and nothing needs a pointer over it | No stop |
| Without colour | Sorted is a mark and `aria-sort`, both from the data | Lines differ by their dashes and have their names at their ends. One colour for all bars. Values stand in text | An arrow and the word. `good` adds a colour |
| Text at 200 %, and 320 pixels wide | A table may scroll sideways, and a cell may not (WCAG 1.4.10). The first column stays in sight | The plot is drawn for the width it has. Its text is sized in the page's units, and fewer marks are written on a narrow axis. Bars lie flat, so a name is never turned | Wraps. An amount below 0 stays on one line with its sign, because a browser breaks behind a sign and the rest reads as an amount above 0: in the sentence it is an element of its own (`change`, `below` and `rest` of the view). One that is longer than a line fills it. A unit of several words breaks between them. A number in the application's own words (`text`) breaks where a browser breaks words, so one that is longer than a line may break behind its sign: leave `text` out, and the page keeps the two together. No character is added, so what is copied is what `Intl` wrote (FORMA-633) |
| Print | As wide as the sheet: smaller text, and long words break. No buttons | The plot, the sentence, and the table opened where a stylesheet can open it (`::details-content`, in every current browser since September 2025) | As on screen |
| Reduced motion; forced colours | Nothing moves; the system's | Nothing moves, on drawing or on a change; marks in `CanvasText` | Nothing moves; the system's |

- **A table, not a grid.** A grid is for cells that a person moves between and changes. A screen reader already walks a `<table>` cell by cell. Sorting follows the sortable table of the ARIA Authoring Practices: `aria-sort` on the heading, a button inside it, the mark hidden from the button's name, and one sentence in the caption for all headings.
- **The two parts of a chart's text.** WAI's tutorial for complex images asks for a short text that names the picture and a long one that holds what it shows, and notes that a description reached by `aria-describedby` loses its table. So the title names the figure, and the table is in it, as a table. The marks get no roles: the ARIA graphics module has some, but a plot of 500 points read mark by mark helps nobody, and the table has every one of them.
- **Contrast.** A line or a bar has 3 to 1 against what is behind it, text 4.5 to 1 (WCAG 1.4.11, 1.4.3). The colours come from the properties that `basic.css` reads, and four more for the lines. [A11Y-CHECK.md](A11Y-CHECK.md) gains steps for a table and a chart with the first ticket of each.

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
| `Figure` | The name. The number as JSON writes it with its unit as the data has it, `48210 EUR`, or the application's own text | The number in the person's language. The change, as an arrow and in words |
| `Table` | The caption, the headings with `aria-sort`, every cell, `asOf` and the source. Numbers as JSON writes them, and the unit in the heading: `Share percent` over `28.4`. The headings look like buttons and do nothing. That the table is cut is not said: below | Numbers and dates in the person's language, each number with its unit, and the headings without. "200 of 12,400 rows". The buttons work |
| `LineChart`, `BarChart` | The title, and the table behind "Data table", which opens without a script. With scripts off the plot's box is not there (`@media (scripting: none)`). With scripts on it is empty, and as high as it will be | The plot and the sentence. Nothing moves down |

- **A plain value, then a written one.** Every cell has the same three elements, so no view asks what kind it is: what the data has as text, what it has as a number, and what the page writes. All that the data has is text of the first HTML, which a person can select, copy and find with scripts off. The stylesheet hides what is said better beside it. It adds nothing but the dash of an empty cell.

```tsx
<td class="a2ui-value"><span class="a2ui-plain">{() => cell.text}</span><span class="a2ui-number">{() => cell.value}</span><span class="a2ui-said">{() => cell.said}</span></td>
```

```css
/* The application's own text goes before the number, and what the page wrote goes before both. */
.a2ui-plain:not(:empty) ~ :is(.a2ui-number, .a2ui-unit), .a2ui-number:empty + .a2ui-unit, .a2ui-value > :has(~ .a2ui-said:not(:empty)),
/* The numbers have their units now, so the headings give theirs up. */
table:has(.a2ui-number:not(:empty) + .a2ui-said:not(:empty)) .a2ui-unit { display: none }
/* Neither a text nor a number. One more rule hides `said` here from the eye only, in the usual way. */
.a2ui-value:not(:has(> .a2ui-plain:not(:empty), > .a2ui-number:not(:empty)))::before { content: '\2013' }
```

| A cell | The first HTML shows | `said`, from the page | Then it shows |
|---|---|---|---|
| Text, or a number with its own `text` | The text | Empty | The text |
| A date | `2026-12-07` | "7 Dec 2026" | `said` |
| A number, also 0 | `45310`, under a heading with `EUR` | "€45,310" | `said`, under a heading without |
| Empty | A dash | "no value" | The dash. The words are there for a screen reader |

- The name of a row has the first and the last of the three, in its `<th scope="row">`. The number of a `Figure` has all three, and its unit after the number: `<span class="a2ui-unit">{() => props.figure.unit}</span>`.
- **The unit is in the first HTML**, as the data has it: `EUR`, `percent`, `kg`. A heading is `{() => column.label} <span class="a2ui-unit">{() => column.unit}</span>`. A number's own `text` holds its unit, because the heading may lose it.
- `said` finds the kind and the unit in `props.data.columns`, at the place of the cell and one. An application that wants no change between the two writes `text` itself, as [SSR.md](SSR.md) section 3 says of every formatted value.
- **What the first HTML does not say:** that a table is cut. The sentence needs the number of rows, which a view cannot count. An application whose readers may have no scripts writes it into `source`, which is there: "dispatch log, the first 200 of 12,400".
- **What moves when the page takes over.** The change of a figure, and the sentence and the button under a table that is cut, have their room in the first HTML: one line each, kept by the stylesheet while `lang` is still empty, and only where scripts run. A change that needs two lines on a narrow screen still moves what stands under it by one. The columns of a table get other widths, because `51360.5` under "Revenue EUR" and `€51,360.50` under "Revenue" are not equally wide. That is the price of a plain value that is written later. An application that wants none of it gives each number a `text`.
- Without the stylesheet nothing is missing, but a value that is there in two ways stands twice, and an empty cell has no dash.
- A copy of this markup was compiled, drawn by the server and taken over by the page. In Chrome the rules held at each step, `window.find` found the numbers and the units of the first HTML, and the page alone drew the same elements.
- **No plot from the server: recommended.** A plot there would need a third rule, a scale, held to the last digit in two languages, and round steps need a logarithm. Size L, for a picture that is there a moment earlier. It reopens when somebody needs a chart where no script runs.
- **A policy without inline styles is enough.** Geometry is SVG attributes: `d`, `x`, `y`, `width`, `transform`. Colours and sizes are classes of `@getforma/a2ui-data/data.css`. There is no `style` attribute, no `<style>`, and no HTML sink, so Trusted Types has nothing to refuse. The directive `style-src-attr` is about the `style` attribute. The first chart ticket holds this with a test under the strict policy of [SECURITY.md](SECURITY.md) section 4.
- **What the chart grammars leave to the page.** Vega-Lite draws 200 pixels wide unless told. Its `"container"` width is for single and layered views, and needs a size from outside the plot. Its `fit` "can not always ensure that all content remains visible". Its page on size has no word about a small screen or about text. These components have no size setting at all.

**Bytes, gzip. Estimates, made before the build. What was measured is in section 10.** Two measures stand behind them. All of `SummaryTable`, a table of three columns with one handler, is 710 in a page ([DEFINITION.md](DEFINITION.md) section 11). Four modules of plain logic in `basic/` are 6,506 for 916 lines, about 7 a line (`regex.ts`, `functions.ts`, `date.ts`, and `markdown.ts` with `rich-text.ts`; [ARCHITECTURE.md](ARCHITECTURE.md) section 9). The estimates take 8.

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

[DEFINITION.md](DEFINITION.md) section 12 leaves three things out until an application needs one. This catalog needs none. It met other points. In section 2: a rule on a nested list, a list in another order, and a first value that is another setting. In section 7: what a view may know of the page.

| Point | Needed here? | What it would cost |
|---|---|---|
| A catalog's own functions | No. How a number is written is a property of the data (`unit`), so a cell, an axis and a screen reader say it alike. Adding up is the application's | M. A word in `define.ts`, the document's `functions`, the signatures for a model. `createCatalog` takes `functions` already. On a server each one is late: nothing in the first HTML ([SSR.md](SSR.md) section 3) |
| A parent from a third catalog | No. The four are leaves, and name no parents | S. The standard's `allowedParents` holds bare names (`a2ui_protocol.md:822`). The generator would be told which other catalogs it may know names from |
| Ranges of numbers | No. No setting here is a number | S. A word in `define.ts`. The document, the page's checker and the text for a model read `minimum` and `maximum` already, because upstream's catalog has them |

## 7. How it ships

**Recommended: a package of its own, `@getforma/a2ui-data`.** [ARCHITECTURE.md](ARCHITECTURE.md) section 10 already says that a new catalog is a new `Catalog` in its own package.

| | A package of its own | An entry `@getforma/a2ui/data` |
|---|---|---|
| For | It is built as an application builds a catalog: `define`, `createCatalog`, a stylesheet, nothing private. Whatever it lacks, every application lacks. Its bytes and its version are its own | No fifth name. It can reach what the package keeps to itself |
| Against | A fifth name in the inventories and in every release. Three things it cannot reach today, below | The byte gate counts every page entry of the package, or gets another exception. The Basic Catalog would no longer be the only catalog that is built with private parts |

What an outside catalog could not do, and FORMA-604 added for every catalog, beside the rule on a nested list (section 2):

| Missing | Before | Now |
|---|---|---|
| The page's language and time zone, in a function of `derive` | The processor has them (`locale`, `timeZone`). A view's function was given `props` and the row | It is given them as its third argument, `PageLocale`. Else a number here and one of `formatNumber` could differ on one surface. 21 bytes gzip in the page of the gate |
| The application's words | `Messages` is for the package's own sentences | `createDataCatalog({ words })`, with English as the default: "No rows.", "no value", "up {amount}". It needs nothing new in `@getforma/a2ui`: the functions of `derive` are made from the words, and laid over the generated parts as `later`, which `createCatalog` takes. No byte in a page that does not use the package ([DEFINITION.md](DEFINITION.md) section 8) |
| A package's catalog in the build | `catalogs` took the path of a `catalog.ts`, or `'@getforma/a2ui/basic'` | It takes the name of a package, with its scope: `catalogs: ['@getforma/a2ui-data']`. The package has `./views.json`, which names the id, the notes for a server, the compiled views and the document. The document goes into the output at the path of its id, and with `ssr` the manifest lists the views (D42) |

**In the page**, beside the Basic Catalog: `new MessageProcessor({ catalogs: [basicCatalog, dataCatalog] })`, and one more stylesheet.
**On the wire**, in one surface: the surface names the Basic Catalog, and a component of this one says `"@catalogId"` (`a2ui_protocol.md:517-528`). Our page draws such a surface already (A-08 in [acceptance-matrix.md](acceptance-matrix.md)).
**For a model behind our server**, built with FORMA-605: section 11. Before it, `ModelKit::new` took one document, and `@catalogId` is among what a model does not write (`crates/forma-a2ui/src/agent/tool.rs`). Ticket D2: the kit takes several documents, tells the model of all their components, and writes `@catalogId` itself from the component's name. It also takes the tables with their sentences (section 3). Until then a model draws a `Table` or a `Figure` as a whole surface. The text about this catalog, written by the generator in the copy of section 2, is about 6,400 bytes, beside 20,568 for the Basic Catalog.
**The id** follows [PROFILE.md](PROFILE.md) ("Catalog ids") and FORMA-503: the document is served at its address, and `v1` never changes once it is released.

## 8. What the wire allows

| The standard says | Where | So |
|---|---|---|
| An agent writes for a catalog that the renderer knows. A renderer lists them, in the order it prefers | `a2ui_protocol.md:541, 1668` | A renderer that does not list this catalog is never sent a `Table`. Our server tells a model only of catalogs that the page and the server share (`ServedCatalogs`) |
| A component whose catalog the renderer lacks is an error, `CATALOG_NOT_FOUND`. There is no fallback to another catalog | `a2ui_protocol.md:526, 1586` | The agent falls back, not the wire |
| Developers of renderers and agents "must agree on shared catalogs with well-known IDs" | `a2ui_protocol.md:547` | The document is public at its id. A renderer of another make that wants these four reads it there |

**What an agent sends to a renderer without this catalog:** the Basic Catalog, as in section 1. A `Text` for a figure, a `List` of `Row`s for a few rows, an `Image` for a chart if its server can draw one. That is less, and it is the same data.
**What the standard's documents say of charts.** The protocol names none. Its suites use a chart as their example of a second catalog: `LineChart` and `BarChart` in a `chart_catalog` (`core/multi_catalog.yaml:32-33, 129-130`), and a `Chart` with `"values": [1, 2, 3]` written in place (`examples/chart_series.json:16-17`). Upstream also publishes a VegaChart catalog, which a vendored suite names (`core/catalog.yaml:767-771`) and [PROFILE.md](PROFILE.md) declines. It has one component, whose `spec` is a whole Vega-Lite specification as any JSON value. A model then writes the data and the program that draws it. Nobody can check either, there is no table behind the picture, and the page needs the library. This proposal goes the other way on each of the four. By AU-16 it is offered upstream once it has been of use.

## 9. The tickets

**D1 and D2 are the first step, and both are built**: FORMA-604 and FORMA-605. Each later one is of use without the next. The charts are FORMA-606 and FORMA-607, and sorting in the page is FORMA-608. D6 is not filed: FORMA-605 measured ten requests of its kind (section 11).

| | Ticket | Size | Holds |
|---|---|---|---|
| D1 | `Table` and `Figure`, the package, the data. **Built, FORMA-604** | L | The package and its catalog. `Table`, `Figure`, `data.css`. `Dataset::from_records` in `forma-a2ui`, with `sorted_by` and `share_of`. In the generator the rule on a nested list: `read.ts` and `emit.ts` (section 2). The three additions of section 7. Tests: every string as text; each kind of cell before and after the page runs; with scripts off every number is text that can be found and copied, and its unit is in sight; shares and order before the cut; the mark while a sort is on its way and after it failed; no row, one, 200, more than the cap; missing and negative values; the same DOM from the server and from the page; scripts off; 200 % and 320 pixels; both colour schemes as pictures; the size ratchet |
| D2 | A model draws with two catalogs. **Built, FORMA-605** | M | `ModelKit` with several documents, and `@catalogId` written for the model. `with_dataset`, and the line for a model in place of the shape, which says when the table is cut. An example: a `Column` with two `Figure`s, a `Text` and a `Table`. In an application: the board of [`examples/agent-ui`](../../../examples/agent-ui/board/README.md), with a model (FORMA-626) |
| D3 | `LineChart` | M | `plot.js`: scale, steps, the line with its gaps, names at the ends, the sentence, a new width. Its table. Tests under the strict policy, in forced colours, in print |
| D4 | `BarChart` | S | On D3 |
| D5 | Sorting in the page, for a table that is whole | M | The third rule, "the order of a list by a state", with its decision in [DEFINITION.md](DEFINITION.md) section 8. In the page only: the first HTML keeps the order of the data |
| D6 | What a model does with it | S | Twenty questions about data, as FORMA-515 asks of the Basic Catalog: a valid first reply, the component that fits the question, and no row written in place |

**D1 and D2** answer questions 1 and 5 with what the Basic Catalog cannot say, in the first HTML and with scripts off, and questions 3 and 4 as a sorted table and a column of shares. And they prove the shape of the data, on which the two charts only draw. **D1 alone** is enough for an application that writes its own surfaces, because on the wire the two catalogs mix already. For a model it is the limit on the first page.
**With the build**, elsewhere: a fifth name in the inventories and in section 2 of [ARCHITECTURE.md](ARCHITECTURE.md), which the decision of 2026-12-25 gave its word (D54); a row for the catalog in [PROFILE.md](PROFILE.md); the steps of [A11Y-CHECK.md](A11Y-CHECK.md), part 6; rows M-36 to M-41 of the [acceptance matrix](acceptance-matrix.md).

## 10. What is built, and what the build changed (FORMA-604)

| Built | Where |
|---|---|
| The catalog, with `Figure` and `Table`. Its document, types, page, notes for a server and text for a model are generated and committed | `packages/a2ui-data/src/catalog.ts`, `src/generated/` |
| The two views, the values that the page works out, the handler of a press | `src/Figure.tsx`, `src/Table.tsx`, with `said.ts` (numbers and dates), `words.ts` and `reach.ts` |
| `dataCatalog`, `createDataCatalog({ words })`, `data.css`, `./views.json`, `./catalog.json` | `src/index.ts`, `src/data.css`, `scripts/views.mjs` |
| `Dataset` and `Figure` for a server: from records, in order, with shares, cut when placed | `crates/forma-a2ui/src/dataset.rs` |
| The same DOM from the server and from the page, for every entry of the package's gallery | Gate G5: `packages/a2ui/e2e/server-parity.spec.ts`, the group "every entry of the gallery of Forma Data" |

The package imports `@getforma/a2ui`, `@getforma/a2ui/define` and `@getforma/core`, and nothing that an application could not import. What it had to work around is the list at the end of this section.

**Shapes that the build changed.** The code is right where it differs from sections 2 to 7.

| | The design said | Built | Why |
|---|---|---|---|
| The catalog's document | Four components | `Figure` and `Table`. The two charts join it with their tickets | A document says what a renderer can draw. `v1` is not released, so it may still grow |
| `reach`, the `tabindex` of the box | An `inPage` value | A `ref` of the box, which looks at its size with a `ResizeObserver` and sets `tabindex`, `role="region"` and `aria-labelledby` while the box scrolls | A function of `derive` is given values. Whether a box scrolls is known to the browser alone, and changes with the window |
| The derived values of `Table` | `said` for a row and a cell, `count`, `reach` | `data.rows.said`, `data.rows.cells.said`, `count`, `offer` and `whole` for the button, `hint` for the caption, `read` for `asOf`, `lang` | The button for more has words and is hidden while there is nothing more. A table whose headings sort says so once, in its caption. The catalog's words need their language |
| The derived values of `Figure` | `said`, `change`, `direction`, `tone` | Those, with `read` and `lang`. `direction` is `none` until both numbers are there, then `up`, `down` or `same` | "flat" would have drawn an arrow in the first HTML for a figure that has no number before |
| The change of a figure | A percentage | To one decimal, "up 6.4%". Between two percentages, points to one decimal. Less than 0.05 has its first digit, "up 0.04%". From 0, and between numbers whose difference has no end, the direction alone. Two numbers that are alike in 15 digits are "no change", and two whole ones only when they are equal | It is read at a glance, and both numbers stand beside it in full. "up 0%" would be untrue |
| The number before, beside a figure in the application's own words | Not said | "down 6.3% from week 49", without the number. Without a period the number stands | `7.9` under "7 h 24 min" says nothing: there is no `text` for the number before |
| How a number is written | In the person's language | With every decimal that it was given, up to 15 digits. A currency is rounded to its own decimals, and an amount that would then read 0 is written in full. Three capitals are a currency only if the browser knows it as one, so `TEU` is a unit | The page says no other number than the first HTML. The browser's own default is three decimals, and 0.0004 kg would be "0 kg" |
| The decimals of a column | Not said | As many as its number with the most, up to six: "7.0%" beside "7.9%". `places`, a derived value, holds them for the cells | Else no digit stands under its like |
| A row with fewer cells than columns, or with more | Reported once in development | Drawn as it is, and not reported. The missing places have no cell, so they have no dash and nobody hears "no value". A cell too many stands under no heading | A view cannot count, and a function of `derive` has no way to report. `Dataset` writes one cell for each column |
| No rows, and a `total` above 0 | "No rows." | "0 of 12,400 rows", and the button | There are rows |
| A time without a zone in `asOf` | Not said | Written as it stands, and never moved, as `formatDate` does | It names no moment |
| `asOf` | A `<time>` | Two elements, as for every value: the text of the data, and what the page writes | The text of a `<time>` without `datetime` has to be a time that a machine reads, and what the page writes is for a person |
| A unit after its heading, the sentence in a caption | `{() => column.label} <span class="a2ui-unit">`: a space between a text of the data and an element | The label and the title are elements of their own, and the space stands between two elements | Beside the marker of a text that a server wrote, Chrome leaves a space out of what it tells a screen reader. A heading would be read as one word with its unit, on a page that took a server's HTML over and not on one that drew it |
| Where a number stands in its cell | Not said | Numbers, a dash in a column of numbers, and a number in the application's own words stand at the right, also in a page from right to left, by a rule for each of the first sixteen columns: `table:has(thead th:nth-child(3)[data-kind="number"]) tbody > tr > :nth-child(3)` | A cell does not know its column, and a view computes nothing. A stylesheet can tell by the place. Past the sixteenth column a number still stands at the right, and a dash does not. Not at the end: digits run from left to right in every script, so only at the right do their last ones line up |
| `share_of("parcels")` | One argument | `share_of("parcels", "Share")`: the heading is the second. The key of the column is `parcelsShare`, and a share has one decimal | A heading is a word of the application's language. Fifteen digits of a share in the first HTML help nobody |
| What makes a `Dataset` | `from_records` | Also `from_keyed_records`, for records whose first column does not tell them apart, `first` for how many rows are placed, and `total` for a part that a query with a limit returned | Two depots of one name are two rows, and a page leaves out a row that repeats a key. An application with a million records does not load them: it asks its database for the first 200 and for the count |
| A table with nothing at its path, and one past the cap | The headings, and "No rows." across them | "No rows." only for a table that has columns. Without columns the caption stands alone | A table that has not come, or that was left out because it has more rows than a surface holds, is no table of no rows. For the second the frame says "Part of this could not be shown." |
| A share of a part | Not said | Refused: `total` and `share_of` together are an error when the total is more than the records | A share needs the whole |
| `catalogs` in the build | A package that has `./views.json` and the generated files beside it | The package is named with its scope. `views.json` has a member `document`, the file of the catalog's document beside it | `'reports'` could be a folder or a package. A list that names its document needs no convention about file names |
| The application's words | `createDataCatalog({ words })` | The same, by nothing new in `@getforma/a2ui` (section 7) | The 60 bytes that the gate has for this step are better kept |

**Known limits of the look.**

| | Today | What would mend it |
|---|---|---|
| The headings of a long table | They scroll out of sight with the page. The box scrolls sideways, so a heading that sticks would stick to the box, which is as high as the table | A box of limited height that scrolls both ways, or a table that is drawn in parts. FORMA-608 has the long table |
| A table of very many numbers on paper | It takes the width of the sheet as long as its numbers, which do not break, find room. Past that it is wider | Fewer columns, or paper on its side |

**The shape of the data carries the charts.** The two chart declarations of section 2 were written against the data as it is built, with the markup of section 5 for a view: a figure, its sentence, a place for the plot, and the table behind "Data table". The generator wrote their files, the compiler made a module for a server of each with no diagnostic, and their types check. So FORMA-606 and FORMA-607 add a plot and no field.

**What a `Dataset` holds, and whether an iterator would do.** It keeps a row for each record until it is placed: 195 bytes for a record of six short columns as measured, so about 200 MB for a million (`crates/forma-a2ui/tests/dataset_memory.rs`). The records themselves are read one at a time and never held. An iterator that keeps only what it will place would give the same table in memory for 200 rows: a sum for the share, the 200 best rows for the order, and a count. It needs the order and the cut before the first record, so it is another way to call it, `Dataset::new(columns).sorted_by(...).first(200).records(iterator)`. It is not built, because the application that has a million records has a database that does all three, and tells the table with `total`. It reopens when somebody has the records and no database.

**How many rows.** A surface holds 10,000 rows of lists, of which a column, a row and a cell are one each. `Dataset::first` refuses more, and a page that is sent more draws the table without rows and without headings, and reports `RECURSION_LIMIT_EXCEEDED`. The first HTML has a cap of its own, 2 MiB for the components of a surface ([SSR.md](SSR.md)): a row of two columns is 427 bytes there, so such a table reaches it near 4,900 rows, just before the other cap, and one of six columns does not reach it. Past it the server writes nothing of the surface, and the page draws it.

**Bytes as built, gzip.**

| Part | Estimate of section 5 | Measured |
|---|---|---|
| `@getforma/a2ui-data`, added to a page that has `@getforma/a2ui` and the Basic Catalog | 2,060 for the catalog, `Table` and `Figure` | 3,373 when it was built. The allowance is 3,500 (`ADDED_ENTRIES` in `scripts/agent-ui-size.mjs`), and [BUDGETS.md](BUDGETS.md#1-bytes) has what it is today |
| `data.css`, linked | 1,300 | 2,724 when it was built, and its line in `scripts/agent-ui-size.json` since. The rules for the three ways of a value, for where a number stands, for paper and for the shade of a box that scrolls are what the estimate did not have |
| A page that does not use the package | 60 at most, for what every catalog gains | 21: the language and the time zone for a function of `derive`. The rule on a nested list, the words and the build cost a page nothing |

**What the package had to work around.** Each is something that every application with a catalog of its own meets.

| | What | Today | What would mend it |
|---|---|---|---|
| 1 | The colours and the space of a stylesheet beside `basic.css` | `basic.css` resolves the page's properties into names of its own, `--_a2ui-fg` and the others, which are private. `data.css` resolves the same properties again in the same words, and a test holds the two together (`packages/a2ui-data/tests/catalog.test.ts`) | Resolved names that a stylesheet of another catalog may read |
| 2 | The compiled views of a package that brings a catalog | `compileViews` of `@getforma/build/catalogs` is internal. `scripts/views.mjs` runs a whole build of an application with no page, and takes the views out of its manifest | A public call that compiles the views of one catalog |
| 3 | Whether data is still on its way | A function of `derive` is given values, and cannot ask. So a table without columns says nothing of its rows, whether they have not come or were left out, and a figure shows a dash until its number comes, where a component of the Basic Catalog would wait (`RenderContext.awaited`) | `awaited`, or the instance, for such a function |
| 4 | An `inPage` value that is absent at first | A first value is a text, a number or a boolean. So `lang` is `""` in the first HTML, on elements that are empty there | A first value of nothing |
| 5 | The language of a word in a cell | `lang` stands on the elements that hold only the catalog's words. The page's part of a cell holds a number in the person's language, or "no value" in that of the words, and one value of the component cannot say which. So on a French page with the English words a screen reader reads "no value" with a French voice. An application that gives `words` in the language of its page has no such page | A derived value of the language for each cell, which every cell of every table would pay for |
| 6 | A rule over an action | `when` reads a choice or a boolean, and an action is neither. So a heading is written twice, as a button and as words, in the two branches of a `createShow` | Nothing: this is what `createShow` is for |
| 7 | Gate G5 for a catalog of another package | The rig and the comparison are tests of `@getforma/a2ui`. The package's gallery is a group there, and its own browser tests import the server of that rig by its path | A place for the rig that two packages share, when a third catalog comes |
| 8 | A row of a list that is plain markup | The compiler makes a template of such a row for the page: its markup as a string, parsed once. The string is the view's own and holds nothing of an agent, but the rule of these packages is that a page entry has no HTML in a string, and the source guard refuses the bundle. The row of a cell is written as calls of `h`, which the compiler leaves as they are. No view of the Basic Catalog has such a row | A way to say so for a file or a build, where the rule holds |

## 11. A model draws with it (FORMA-605)

[ARCHITECTURE.md](ARCHITECTURE.md), D59, has the decisions. This is what an application writes, and what the build changed.

```rust
let kit = ModelKit::new(&basic, basic::INSTRUCTIONS)?.with_catalog(&data, data::INSTRUCTIONS)?;   // once
let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());           // for each page

let table = Dataset::from_records(columns, &records)?.sorted_by("week", Order::Ascending)?;
let drawing = Drawing::new("main", vec![Message::User(question)])
    .with_dataset("parcels", "Parcels delivered in each week", &table)
    .with_figure("week", "Parcels delivered this week", &Figure::new(48210)?.previous(45310)?.period("week 49"));
let messages = kit.draw(&my_model, &mut page, &drawing, &mut attempts).await?;
```

| Built | Where |
|---|---|
| A kit of several catalogs. A model names a component and a function, and the kit writes the catalog | `crates/forma-a2ui/src/agent/catalogs.rs`, `rules-catalogs.md` |
| `Drawing::with_dataset` and `with_figure`, and the line that a model gets in place of the shape | `src/agent/placed.rs`, `draw.rs` |
| The cases of two catalogs, for the page and the server alike | `spec/agent-ui/corpus/validation/catalogs.json` |
| Ten requests with what each is owed, the answers of three models, and a reader for a `Table` and a `Figure` in the first HTML | `evals/agent-ui/requests-data.json`, `recording/data-*.jsonl`, `src/screen.rs`, `src/owed.rs` |
| A recorded answer from the first HTML to a press that sorts | `packages/a2ui/e2e/two-catalogs.spec.ts` |

**What a model is told**, in the user's role, after what it is told about the screen:

```text
The application placed these under "/app". Bind to the path of one, and never write its rows or its numbers yourself:
/app/late: Figure, "The share of parcels that came late". Unit "percent". No number of the period before
/app/parcels: Dataset, "Parcels delivered in each week". 12 rows. "Week of" (date, ascending), "Parcels" (number)
/app/week: Figure, "Parcels delivered this week". No unit. With the number of the period before, "week 49"
```

**Shapes that the build changed, or that the design left open.**

| | The design said | Built | Why |
|---|---|---|---|
| A figure | "A figure in the same way" | `Drawing::with_figure`, and a line that says the unit, whether there is a number of the period before, and for which period | A model has to know whether it may speak of a change. It is told neither number, nor the application's own text of one |
| The sentence | Always there | Left out when a screen is changed without the data placed again: the line is then what the data on the page still says | Nothing on a page says what a sentence was, and D27 keeps no record of who placed what |
| How a table is known again | Not said | By its form: a member of `/app` with exactly the members that `Dataset::placed` writes. So one that the application placed with `with_data`, or wrote by hand, is told the same way. Only a kit that has this catalog does so | A kit without a `Table` tells the shape, as before: its model has nothing to bind a table to |
| What one drawing places | Not said | All of `/app`: a drawing that places one table takes away the others, as `with_data` always did. A drawing that places nothing leaves them. So one that adds a table places the others again | One rule for all that the application places |
| A name | Not said | An identifier: a letter or `_`, then letters, digits and `_`. Anything else, and a name twice, is refused before a model is asked | The path is told as it stands, `/app/parcels`, and a name with a `/` or a line break would not stay one |
| A heading, a unit, a period | "Every text quoted" | As JSON strings, each cut to 80 characters, and at most 100 columns of a table | A line break of any kind stays inside its line, and a table that made its columns out of data does not fill the prompt. The sentence is told whole: the application wrote it for the model |
| `weight` | Not foreseen | Both components take it, as the Basic Catalog's do (FORMA-620). At first the kit told a model that they take none | Two of three models wrote it for a figure in a row of the Basic Catalog. ARCHITECTURE.md, D59, has the numbers |

**What a model did with it.** Ten requests, five of them held back, 100 runs of three models with the text that ships ([`evals/agent-ui`](../../../evals/agent-ui/README.md)). All 100 first answers were valid. 92 screens had everything that their request was owed, or 89 by a stricter reading of one request, and each request was served by at least six of its ten runs. In all 112 answers that were recorded, 91 tables and 108 figures were drawn, and none was written in place: each is bound to what the application placed. So the vocabulary needs no "a path and nothing else" (section 3).

| What went wrong | How often | |
|---|---|---|
| The smallest model drew the placed figure and table where the person asked for one sentence | 4 of its 4 runs of that request. The other two models wrote the sentence in all 6 | The data that is placed pulls a small model towards it. Not tried: one more sentence, that what is placed is there to be used only if the request is about it |
| A figure was named with the application's sentence, and the list wanted the word of the request | 4 runs, of the smallest model | The list's own narrowness: the screens are right. A list is not changed after the first answer |

**Not built.** The line for a chart: FORMA-606 adds it with its component. A table of the whole when a model asks for more than 200 rows: the model is told how many there are, and `more` asks the application.

## Sources

The standard is cited by line from the vendored files under `spec/vendor/a2ui/upstream/`. The rest was read on 2026-12-25.

| For | Source |
|---|---|
| Sorting a table | W3C, ARIA Authoring Practices Guide, "Sortable Table Example", w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/ |
| The text of a chart; roles for its marks | W3C WAI, Images Tutorial, "Complex Images", w3.org/WAI/tutorials/images/complex/; WAI-ARIA Graphics Module 1.0, Recommendation of 2 October 2018 |
| Contrast of lines and slices; a table at 320 pixels | W3C, Understanding WCAG 2.2: 1.4.11 Non-text Contrast, and 1.4.10 Reflow, which excepts data tables, though "individual cells would still need to meet Reflow" |
| `scripting`, `::details-content`, `style-src-attr` | MDN Web Docs, the pages of those names |
| What a grammar says of size | Vega-Lite documentation, "Customizing Size", vega.github.io/vega-lite/docs/size.html |
| Length against angle | W. S. Cleveland and R. McGill, "Graphical Perception", Journal of the American Statistical Association 79 (387), 1984 |
