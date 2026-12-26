# Forma Data. A figure and a table for data that an application placed.

Its "catalogId" is "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json". The types and components are written as TypeScript-like signatures. `?` marks an optional setting and `=` its default. You write JSON.

## Types
type ComponentId = string  // A letter or _, then letters, digits and _
type DataBinding = {
  "@path": string  // A JSON Pointer path to a value in the data model.
}
type DynamicValue = string | number | boolean | any[] | object | DataBinding | FunctionCall  // A value that can be a literal, a path, or a function call returning any type.
type DynamicString = string | DataBinding | FunctionCall  // Represents a string
type DynamicBoolean = boolean | DataBinding | FunctionCall  // A boolean value that can be a literal, a path, or a function call returning a boolean or a validation result object (coerced to its 'valid' boolean).
type Action = {
  event: {
    name: string  // The name of the action to be dispatched to the agent.
    userMessage?: DynamicString  // An optional human-readable message describing the action performed by the user, resolved by the renderer and included in the outbound action message.
    context?: {[name: string]: DynamicValue}  // A JSON object containing the key-value pairs for the action context. Values can be literals or paths. Use literal values unless the value must be dynamically bound to the data model. Do NOT use paths for static IDs.
  }  // The event to dispatch to the agent.
} | {functionCall: FunctionCall}  // Defines an interaction handler that can either trigger an agent-side event or execute a local renderer-side function.
type FunctionCall = {"@call": name; args: {…}}  // Calls a function by name. {"@call": "@index", args?: {offset?: number}} gives the item's position (from 0) inside a list template
type Weight = number  // The relative weight of this component within a Row or Column. This is similar to the CSS 'flex-grow' property. Note: this may ONLY be set when the component is a direct descendant of a Row or Column.
type Dataset = {
  columns: {
    key: string  // A short, stable name for the column. No two rows share it.
    label: string  // Its heading, as a person reads it.
    kind?: "text" | "number" | "date" = "text"  // What its cells hold.
    unit?: string  // For numbers: a currency code such as "EUR", or "percent", where 96.2 means 96.2 %, or a short unit such as "kg".
    sorted?: "none" | "ascending" | "descending" = "none"  // How the rows stand by this column now.
  }[]  // The columns, in order. The first one names each row: a thing, a place, a day.
  rows: {
    key: string  // A short, stable name for the row. No two rows share it.
    name?: string  // What the row is, for the first column. A date is written as "2026-12-07".
    cells: {
      value?: number  // The number, in a column of numbers.
      text?: string  // What the cell shows: a text, or a date as "2026-12-07". Beside a number: how the application itself writes it, with its unit.
    }[]  // One cell for each column after the first, in their order. An empty cell is {}.
  }[]  // The rows, in the order to show them.
  total?: number /* whole */  // How many rows there are in all, when these are the first of more.
  asOf?: string  // When the data was read. A fixed value is written as date-time "2026-01-31T09:30:00Z".
  source?: string  // Where it is from, in a few words.
}  // A table that the application placed.

## Components
Written as {"id": ComponentId, "component": "<name>", …settings}.

// One number that matters, with its name and its change from the period before.
Figure {
  label: DynamicString  // What the number is, in a few words.
  figure: {
    value: number  // The number now.
    text?: string  // How the application itself writes it, with its unit.
    unit?: string  // A currency code such as "EUR", or "percent", where 96.2 means 96.2 %, or a short unit such as "kg".
    previous?: number  // The number of the period before. Left out when it is not known.
    period?: string  // The period before, in words: "week 49".
    good?: "up" | "down" | "neither" = "neither"  // Which way is good news. It chooses a colour and never a word.
    asOf?: string  // When it was read. A fixed value is written as date-time "2026-01-31T09:30:00Z".
  } | DataBinding | FunctionCall  // Bind it to a figure under /app. Never write the number yourself.
  weight?: Weight
}

// Rows and columns of data that the application placed. For exact values, and for finding one row.
Table {
  title: DynamicString  // What is shown, in a few words. Say what it is, not what it means: you have not seen the numbers.
  data: Dataset | DataBinding | FunctionCall  // Bind it to a table under /app. Never write rows or numbers yourself.
  sortBy?: DynamicString  // The key of the column to sort by. Bind it: a press on a heading writes it. The rows say themselves how they stand.
  descending?: DynamicBoolean  // Whether the largest is to come first. Bind it: the same press writes it.
  sort?: Action  // Raised after a press on a heading. Without it the headings are no buttons.
  more?: Action  // Raised by the button under the rows, which is there while `total` says that there are more.
  weight?: Weight
}
// Write "sort" as {"event": {"name": "sort_rows", "context": {"by": {"@path": <the path "sortBy" is bound to>}, "descending": {"@path": <the path "descending" is bound to>}}}}.
// Write "more" as {"event": {"name": "more_rows"}}.

This catalog has no functions.

## Instructions of this catalog
Take a Figure for one number, and a Table when exact values matter or to compare rows. Bind `data` and `figure` to what the application placed, and never write a row or a number.
