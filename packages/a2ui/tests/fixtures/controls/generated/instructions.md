# Controls. A form, and what it shows.

Its "catalogId" is "https://example.com/catalogs/controls/v1/catalog.json". The types and components are written as TypeScript-like signatures. `?` marks an optional setting and `=` its default. You write JSON.

## Types
type ComponentId = string  // A letter or _, then letters, digits and _
type Child = ComponentId  // The id of one other component
type ChildList = ComponentId[] | {
  componentId: ComponentId
  path: string  // The path to the list of component property objects in the data model.
}
type DataBinding = {
  "@path": string  // A JSON Pointer path to a value in the data model.
}
type DynamicString = string | DataBinding | FunctionCall  // Represents a string
type DynamicNumber = number | DataBinding | FunctionCall  // Represents a value that can be either a literal number, a path to a number in the data model, or a function call returning a number.
type DynamicBoolean = boolean | DataBinding | FunctionCall  // A boolean value that can be a literal, a path, or a function call returning a boolean or a validation result object (coerced to its 'valid' boolean).
type DynamicStringList = string[] | DataBinding | FunctionCall  // Represents a value that can be either a literal array of strings, a path to a string array in the data model, or a function call returning a string array.
type CheckRule = {
  condition: DataBinding | FunctionCall  // Path or function call evaluating to a structured validation result object or a boolean.
  message?: string  // Optional error message. Overrides the default message returned by a condition function call; used as a fallback when a @path-bound ValidationResult omits message.
}  // A single validation check rule applied to an input component. The condition function or path evaluates to a structured validation result object or a boolean (which is coerced to a validation result object).
type FunctionCall = {"@call": name; args: {…}}  // Calls a function by name. {"@call": "@index", args?: {offset?: number}} gives the item's position (from 0) inside a list template

## Components
Written as {"id": ComponentId, "component": "<name>", …settings}.

// A line of text that a person can change.
Entry {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  label: DynamicString  // What to enter.
  value: DynamicString  // What was entered. Bind it: typing writes it.
  secret?: boolean  // Hides what is typed.
}

// A question with one line for its answer.
Question {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  question: DynamicString  // What is asked.
  answer?: DynamicString  // What was answered. Bind it: typing writes it.
}

// A number that a person can change.
Amount {
  label: DynamicString  // What to enter.
  value: DynamicNumber  // What was entered. Bind it: typing writes it.
}

// A number that a person picks on a scale.
Level {
  label: DynamicString  // What to pick.
  value: DynamicNumber  // What was picked. Bind it: moving the slider writes it.
  min?: number = 0  // Where the scale starts.
  max?: number = 100  // Where it ends.
  steps?: number /* whole */  // How many steps it has. Without it, any number can be picked.
}

// Where something was read. What is typed is put in order before it is written.
Reference {
  name: DynamicString  // What was read. Bind it: typing writes it, without the blanks around it.
  link?: DynamicString  // Where it is. Bind it: typing writes it.
  named?: DynamicBoolean  // Whether there is a name. Bind it: typing writes it.
  copy?: DynamicString  // The name once more. Bind it: typing writes it.
}

// A film and a sound.
Player {
  film: DynamicString  // Where the film is.
  still?: DynamicString  // A picture to show before it starts.
  sound: DynamicString  // Where the sound is.
  skipped?: boolean  // Whether the Tab key passes them by.
}

// Parts of a form, one shown at a time.
Sections {
  sections: {
    title: DynamicString  // What the part is called.
    child: Child  // What is in it.
  }[]  // The parts, in order.
}

// Parts of a form, one below the other.
Panels {
  panels: {
    id: string  // A short, stable name for the part. No two rows share it.
    title: DynamicString  // What the part is called.
    body: Child  // What is in it.
    notes?: ChildList  // What stands under it.
  }[]  // The parts, in order.
  footer?: Child[]  // What stands under all of them.
}

// A part of a form that opens over the others.
Popup {
  title: DynamicString  // What the button that opens it says.
  content: Child  // What is in it.
}

// A picture, and smaller ones to choose from.
Photo {
  source: DynamicString  // Where the picture is.
  words?: DynamicString  // What it shows.
  others?: {
    id: string  // A name. No two rows share it.
    source: string  // Where the picture is.
  }[] | DataBinding | FunctionCall  // The smaller ones.
}

// Everything about one order.
Sheet {
  title: DynamicString  // What was ordered.
  kind?: "order"  // What it is.
  unit?: "kg" = "kg"  // What it is weighed in.
  count?: number /* whole */ | DataBinding | FunctionCall  // How many.
  price?: DynamicNumber  // What it costs.
  size?: "small" | "large" | DataBinding | FunctionCall  // How big it is.
  tone?: "good" | "bad" | "plain" = "plain"  // How to colour it.
  paid?: DynamicBoolean  // Whether it is paid.
  open?: boolean = true  // Whether the lines are shown.
  tags?: DynamicStringList  // Words to find it by.
  buyer?: {
    name: string  // Who.
    age?: number /* whole */  // How old.
  } | DataBinding | FunctionCall  // Who bought it.
  lines?: {
    id: string  // A name. No two rows share it.
    text?: string  // What it is.
    amount: number  // How many.
    tone?: "good" | "bad" | "plain" = "plain"  // How to colour it.
    sent?: boolean  // Whether it is on its way.
    by?: {
      name: string  // Who.
      tone?: "good" | "bad" = "good"  // How to colour it.
    }  // Who packed it.
    seal?: "sealed"  // Whether it is still closed.
    marks?: number[]  // What was measured.
    steps?: {
      text: string  // What was done.
    }[]  // What was done.
  }[] | DataBinding | FunctionCall  // What is in it.
}

This catalog has no functions.
