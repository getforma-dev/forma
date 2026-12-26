// The catalog "Forma Data": what an agent may write, and how a page and a server draw it. `npm run catalog` writes
// `generated/` from this file. docs/design/agent-ui/DATA-CATALOG.md is the design.
import { action, boolean, bound, choice, dateTime, defineCatalog, defineComponent, inPage, integer, named, number, object, optional, rows, string } from '@getforma/a2ui/define';

// One table of data, as the application placed it. Every component that shows rows binds to it, and none takes it in parts.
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
  asOf: [optional(dateTime), 'When the data was read.'],
  source: [optional(string), 'Where it is from, in a few words.'],
}), 'A table that the application placed.');

// In the words of the Basic Catalog, so that a model which reads both is told it once.
const Weight = named('Weight', number, "The relative weight of this component within a Row or Column. This is similar to the CSS 'flex-grow' property. Note: this may ONLY be set when the component is a direct descendant of a Row or Column.");

// What a page writes in the person's language, and so only when it runs: a number or a date, and the page's own words.
const later = inPage('');

const Figure = defineComponent({
  description: 'One number that matters, with its name and its change from the period before.',
  props: {
    label: [bound(string), 'What the number is, in a few words.'],
    figure: [bound(object({
      value: [number, 'The number now.'],
      text: [optional(string), 'How the application itself writes it, with its unit.'],
      unit: [optional(string), 'A currency code such as "EUR", or "percent", where 96.2 means 96.2 %, or a short unit such as "kg".'],
      previous: [optional(number), 'The number of the period before. Left out when it is not known.'],
      period: [optional(string), 'The period before, in words: "week 49".'],
      good: [optional(choice('up', 'down', 'neither'), 'neither'), 'Which way is good news. It chooses a colour and never a word.'],
      asOf: [optional(dateTime), 'When it was read.'],
    })), 'Bind it to a figure under /app. Never write the number yourself.'],
    weight: optional(Weight),
  },
  // The number, its change in words (with an amount below 0 as a part of its own) and the direction of those, whether its unit has several words, which way it went, what that means, when it was read, and the language of the page's own words.
  derive: { said: later, change: later, below: later, rest: later, dir: later, unit: later, direction: inPage('none'), tone: inPage('plain'), read: later, lang: later },
});

const Table = defineComponent({
  description: 'Rows and columns of data that the application placed. For exact values, and for finding one row.',
  props: {
    title: [bound(string), 'What is shown, in a few words. Say what it is, not what it means: you have not seen the numbers.'],
    data: [bound(Dataset), 'Bind it to a table under /app. Never write rows or numbers yourself.'],
    sortBy: [optional(bound(string)), 'The key of the column to sort by. Bind it: a press on a heading writes it. The rows say themselves how they stand.'],
    descending: [optional(bound(boolean)), 'Whether the largest is to come first. Bind it: the same press writes it.'],
    sort: [optional(action('sort_rows', { by: 'sortBy', descending: 'descending' })), 'Raised after a press on a heading. Without it the headings are no buttons.'],
    more: [optional(action('more_rows')), 'Raised by the button under the rows, which is there while `total` says that there are more.'],
    weight: optional(Weight),
  },
  derive: {
    // A date, a number with its unit, or "no value".
    'data.rows.said': later, 'data.rows.cells.said': later,
    // How many decimals the numbers of each column have. No view shows it: the cells are written by it.
    places: later,
    // "200 of 12,400 rows" or "No rows.", the words on the button for more, whether there is nothing more, and what a heading does.
    count: later, offer: later, whole: inPage(true), hint: later, read: later, lang: later,
  },
});

export default defineCatalog({
  catalogId: 'https://getforma.dev/a2ui/catalogs/data/v1/catalog.json',
  title: 'Forma Data',
  description: 'A figure and a table for data that an application placed.',
  instructions: 'Take a Figure for one number, and a Table when exact values matter or to compare rows. Bind `data` and `figure` to what the application placed, and never write a row or a number.',
  components: { Figure, Table },
});
