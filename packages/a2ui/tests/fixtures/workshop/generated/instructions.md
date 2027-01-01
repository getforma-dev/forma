# Workshop desk. What the desk of a bicycle workshop can draw.

Its "catalogId" is "https://example.com/catalogs/workshop/v1/catalog.json". The types and components are written as TypeScript-like signatures. `?` marks an optional setting and `=` its default. You write JSON.

## Types
type ComponentId = string  // A letter or _, then letters, digits and _
type ChildList = ComponentId[] | {
  componentId: ComponentId
  path: string  // The path to the list of component property objects in the data model.
}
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
type Tone = "plain" | "good" | "warn" | "bad"  // What it means for the reader. It chooses a colour.

## Components
Written as {"id": ComponentId, "component": "<name>", …settings}.

// The whole screen: a heading and what stands under it. It is the root. Sits only in: Surface.
Page {
  title: DynamicString  // The heading of the screen.
  children: ChildList  // What stands under the heading, from the top down.
}

// A part of the screen with a heading of its own. Sits only in: Page, Group.
Group {
  title?: DynamicString  // The heading of the part.
  children: ChildList  // What is in it.
  across?: boolean  // Puts what is in it side by side. Without it, one stands under the other.
}

// A sentence for the reader.
Note {
  text: DynamicString  // The sentence.
  tone?: Tone = "plain"
}

// One figure or word with its name, such as "Waiting" and "4".
Fact {
  label: DynamicString  // What it is.
  value: DynamicString  // The figure or the word. A number is shown as it is.
  tone?: Tone = "plain"
}

// The repair jobs, one in a row. A person can open one. Sits only in: Page, Group.
JobTable {
  jobs: {
    id: string  // The number of the job, such as "J-104". No two rows share it.
    bike: string  // Which bicycle.
    owner: string  // Whose it is.
    status: "waiting" | "in_work" | "ready" | "collected"  // How far the repair is.
    due?: string  // The day it is promised for. A fixed value is written as date "2026-01-31".
    price?: number  // What it costs, in euros.
  }[] | DataBinding | FunctionCall  // The jobs, in the order to show them.
  selected?: DynamicString  // The id of the job that is open. Bind it: pressing a row writes it.
  open?: Action  // Raised when a person presses a row, after `selected` is written.
}
// Write "open" as {"event": {"name": "open_job", "context": {"job": {"@path": <the path "selected" is bound to>}}}}.

// A line that a person types.
Field {
  label: DynamicString  // What to type.
  value: DynamicString  // What was typed. Bind it: typing writes it.
  kind?: "line" | "phone" | "email" = "line"  // What is typed there.
}

// Lets a person choose one of a few.
Choice {
  label: DynamicString  // The question.
  options: {
    value: string  // What is written when it is chosen. No two rows share it.
    label: string  // What a person reads.
  }[]  // What there is to choose from.
  chosen: DynamicString  // The value of the chosen one. Bind it: choosing writes it.
}

// Something that is on or off.
Switch {
  label: DynamicString  // What it turns on.
  on: DynamicBoolean  // Whether it is on. Bind it: pressing writes it.
}

// A button for one of the things the workshop does.
Command {
  label: DynamicString  // What the button says.
  does: "book_repair" | "mark_ready" | "call_owner" | "print_ticket" | "add_part"  // What the workshop does when it is pressed.
  look?: "main" | "plain" | "danger" = "plain"  // How much it stands out. One button on a screen is `main`.
  run: Action  // Raised when a person presses the button.
}
// Write "run" as {"event": {"name": "run", "context": {"does": <the value of "does">, "job": <string: The id of the job it is about, such as "J-104". For `book_repair` there is none yet: write "".>}}}.

This catalog has no functions.

## Instructions of this catalog
The root is one Page. Put at most one JobTable on a screen. Money is in euros.
