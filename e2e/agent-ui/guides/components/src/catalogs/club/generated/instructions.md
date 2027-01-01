# Club. What the pages of a sports club can draw.

Its "catalogId" is "https://example.com/catalogs/club/v1/catalog.json". The types and components are written as TypeScript-like signatures. `?` marks an optional setting and `=` its default. You write JSON.

## Types
type ComponentId = string  // A letter or _, then letters, digits and _
type Child = ComponentId  // The id of one other component
type DataBinding = {
  "@path": string  // A JSON Pointer path to a value in the data model.
}
type DynamicValue = string | number | boolean | any[] | object | DataBinding | FunctionCall  // A value that can be a literal, a path, or a function call returning any type.
type DynamicString = string | DataBinding | FunctionCall  // Represents a string
type DynamicNumber = number | DataBinding | FunctionCall  // Represents a value that can be either a literal number, a path to a number in the data model, or a function call returning a number.
type Action = {
  event: {
    name: string  // The name of the action to be dispatched to the agent.
    userMessage?: DynamicString  // An optional human-readable message describing the action performed by the user, resolved by the renderer and included in the outbound action message.
    context?: {[name: string]: DynamicValue}  // A JSON object containing the key-value pairs for the action context. Values can be literals or paths. Use literal values unless the value must be dynamically bound to the data model. Do NOT use paths for static IDs.
  }  // The event to dispatch to the agent.
} | {functionCall: FunctionCall}  // Defines an interaction handler that can either trigger an agent-side event or execute a local renderer-side function.
type FunctionCall = {"@call": name; args: {…}}  // Calls a function by name. {"@call": "@index", args?: {offset?: number}} gives the item's position (from 0) inside a list template

## Components
Written as {"id": ComponentId, "component": "<name>", …settings}.

// How far a collection is: what came in, of what is needed. One for each thing that is collected for.
Goal {
  label: DynamicString  // What is collected for, such as "A new roof".
  raised: DynamicNumber  // What came in so far.
  target: number  // What is needed. More than 0.
  unit?: "euros" | "hours" = "euros"  // What is counted: money, or hours of work that members give.
  amount?: DynamicNumber  // What the person is about to give. Bind it: typing writes it.
  give?: Action  // Raised when a person presses the button.
  note?: Child  // One component under the bar, such as a Text that thanks the last giver.
  gifts?: {
    id: string  // What tells two gifts apart, such as "g17". No two rows share it.
    name: string  // Who gave it.
    amount: number  // How much it was.
  }[] | DataBinding | FunctionCall  // The last gifts, the newest first.
}
// Write "give" as {"event": {"name": "give", "context": {"amount": {"@path": <the path "amount" is bound to>}}}}.

This catalog has no functions.
