# Reports. What the reports page can draw.

Its "catalogId" is "https://example.com/catalogs/reports/v1/catalog.json". The types, components are written as TypeScript-like signatures. `?` marks an optional setting and `=` its default. You write JSON.

## Types
type DataBinding = {
  "@path": string  // A JSON Pointer path to a value in the data model.
}
type DynamicValue = string | number | boolean | any[] | object | DataBinding | FunctionCall  // A value that can be a literal, a path, or a function call returning any type.
type DynamicString = string | DataBinding | FunctionCall  // Represents a string
type DynamicNumber = number | DataBinding | FunctionCall  // Represents a value that can be either a literal number, a path to a number in the data model, or a function call returning a number.
type DynamicStringList = string[] | DataBinding | FunctionCall  // Represents a value that can be either a literal array of strings, a path to a string array in the data model, or a function call returning a string array.
type CheckRule = {
  condition: DataBinding | FunctionCall  // Path or function call evaluating to a structured validation result object or a boolean.
  message?: string  // Optional error message. Overrides the default message returned by a condition function call; used as a fallback when a @path-bound ValidationResult omits message.
}  // A single validation check rule applied to an input component. The condition function or path evaluates to a structured validation result object or a boolean (which is coerced to a validation result object).
type Action = {
  event: {
    name: string  // The name of the action to be dispatched to the agent.
    userMessage?: DynamicString  // An optional human-readable message describing the action performed by the user, resolved by the renderer and included in the outbound action message.
    context?: {[name: string]: DynamicValue}  // A JSON object containing the key-value pairs for the action context. Values can be literals or paths. Use literal values unless the value must be dynamically bound to the data model. Do NOT use paths for static IDs.
  }  // The event to dispatch to the agent.
} | {functionCall: FunctionCall}  // Defines an interaction handler that can either trigger an agent-side event or execute a local renderer-side function.
type FunctionCall = {"@call": name; args: {…}}  // Calls a function by name. {"@call": "@index", args?: {offset?: number}} gives the item's position (from 0) inside a list template
type Tone = "good" | "bad" | "plain"  // What a figure means for the reader. It chooses a colour.

## Components
Written as {"id": ComponentId, "component": "<name>", …settings}.

// A table of figures, one row for each thing compared. A person can select one row. Sits only in: Surface, Column, Card.
SummaryTable {
  title: DynamicString  // The heading above the table.
  rows: {
    id: string  // A short, stable name for the row. No two rows share it.
    label: string  // What the row is about.
    total: number  // The figure.
    tone?: "good" | "bad" | "plain" = "plain"  // What the figure means for the reader.
    change?: {
      percent: number  // The change since the period before, in percent.
      direction: "up" | "down" | "flat"  // Which way the figure went.
    }  // Leave it out when the period before is not known.
  }[] | DataBinding | FunctionCall  // The rows, in the order to show them.
  asOf?: string | DataBinding | FunctionCall  // When the figures were read. A fixed value is written as date-time "2026-01-31T09:30:00Z".
  selected?: DynamicString  // The id of the selected row. Bind it: pressing a row writes it.
  select?: Action  // Raised when a person presses a row, after `selected` is written.
}
// Write "select" as {"event": {"name": "select_row", "context": {"row": {"@path": <the path "selected" is bound to>}}}}.

// Lets a person choose one or more periods to compare.
PeriodPicker {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  label?: DynamicString  // The question above the periods.
  mode?: "one" | "several" = "one"  // Whether a person can choose more than one.
  periods: {
    name: string  // A short, stable name for the period. No two rows share it.
    from: string  // Its first day. A fixed value is written as date "2026-01-31".
    to?: string  // Its last day. Leave it out for a period that has not ended. A fixed value is written as date "2026-01-31".
  }[]  // The periods to choose from.
  chosen: DynamicStringList  // The names of the chosen periods. Bind it: choosing writes it.
  most?: number /* whole */ = 3  // How many periods can be chosen at most.
  searchable?: boolean = true  // Shows a field that finds a period by its name.
  tone: Tone
  apply: Action  // Raised by the button under the periods.
}
// Write "apply" as {"event": {"name": "compare", "context": {"periods": {"@path": <the path "chosen" is bound to>}, "mode": <the value of "mode">, "reason": <string: Why these periods, in a few words.>}}}.

// A line over time, drawn on a canvas. Sits only in: Card.
Trend {
  points: DynamicValue  // The points, as the charting library takes them.
  tone: Tone
}

This catalog has no functions.

## Instructions of this catalog
Put at most one SummaryTable on a screen.
