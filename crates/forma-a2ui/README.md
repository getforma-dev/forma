# forma-a2ui

The server side of A2UI 1.0: it builds a screen from a component catalog, checks it
before it is sent, and sends only what changed.

**Experimental and unpublished.** The browser side is
[`@getforma/a2ui`](../../packages/a2ui/README.md).

Before the first release, depend on a commit you name:

```toml
[dependencies]
forma-a2ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>" }
```

## Agree on a catalog with a page

```rust
use forma_a2ui::ServedCatalogs;

// Version 2 is new. Pages built with version 1 are served for another month.
let served = ServedCatalogs::new(vec![v2]).older(v1, end_of_the_month);

// `capabilities` is the page's `a2uiRendererCapabilities`, or `None` when it sent none.
let catalogs = served.agree(capabilities, SystemTime::now())?;   // Err: CATALOG_NOT_FOUND
let scope = Scope::new(&catalogs, Some(catalogs[0].id()));       // the page's preferred one
```

An older version goes only to a page that names it. A catalog that a page describes itself is never read.
`catalogs` is empty only when the server has none and the page stated no preference.

## Check a message before it is sent

```rust
use std::sync::Arc;
use forma_a2ui::{check_message, Catalog, Scope};

let catalogs = [Arc::new(Catalog::from_json(&document)?)];   // once, when the server starts
let scope = Scope::new(&catalogs, Some(catalogs[0].id()));   // the surface's catalogId
for problem in check_message(&message, &scope) {
    eprintln!("{} (component {:?})", problem, problem.component_id);
}
```

| | |
|---|---|
| A catalog | The JSON Schema document of A2UI 1.0. A `$ref` leads to a leaf definition in the document or to the standard's common types. Nothing is fetched |
| Keywords | `type`, `const`, `enum`, `properties`, `required`, `additionalProperties`, `unevaluatedProperties`, `items`, `$ref`, `allOf`, `anyOf`, `oneOf`, `not`, `if`/`then`/`else`, the bounds on numbers, lengths and items, `pattern`, and the formats `uri`, `date`, `time`, `date-time`. A document with any other is refused |
| A problem | The standard's error code, a JSON Pointer such as `/components/0/text`, the component's id, and a sentence without any data value |
| What it does not see | Rules that need the state of the surface: missing and duplicate ids, cycles, and who may sit in whom. A `Validator` sees them |

## Hold the surfaces of a page

```rust
use forma_a2ui::{ValidationConfig, Validator};

let mut validator = Validator::new(catalogs, ValidationConfig::outgoing());   // one for each page
for message in &messages {
    validator.check(message)?;    // send it only after this
}
validator.complete("main")?;      // the run ends: everything that was named must be there
```

| | |
|---|---|
| A refused message | Changes nothing. The error is a list of problems, and `refusal_of` makes the one report of it that a page would send |
| While a run is open | A child, the root, or the way to a component may still be missing. `complete` reports what is |
| Left behind | A component that a later message took out of the tree is no problem: no message can delete one |
| Another agent's messages | `ValidationConfig::forma()` also lets through what a newer 1.x peer adds, as a Forma page does |
| Caps | Those of a page: 50 levels, 10,000 components and 10,000 drawn nodes in a surface, 32 surfaces |
| Cost | It follows the message, not the surface: a few microseconds for one changed component. Two kinds cost more, up to the caps: taking a branch out costs the size of the branch, and where the longest list could pass the node cap, the nodes are counted one by one |
| To undo a run | Keep a clone from before it |

## Let a model draw

With the feature `agent`. The crate has no network client and knows no provider: the application calls its own model.

```rust
use forma_a2ui::agent::{Drawing, Message, ModelKit, Provider};

// Once, when the server starts: the document, and the `instructions.md` generated with it.
let kit = ModelKit::new(&document, include_str!("../catalogs/reports/generated/instructions.md"))?
    .with("You help people read their reports.");

// For each request. `page` is the Validator that holds what this page shows.
let drawing = Drawing::new("main", vec![Message::User(question)]).with_data(report);
let mut attempts = Vec::new();
let drawn = kit.draw(&my_model, &mut page, &drawing, &mut attempts).await;
for attempt in &attempts {
    log::info!("{attempt}");                 // refused ["VALIDATION_FAILED"], 8434 tokens in, 4480 out
}
for message in drawn? { /* send it */ }
```

`my_model` implements `Provider`: it sends `request.system`, `request.tool` and `request.messages`, and gives back the tool calls as text, whether the answer was cut off, and the tokens.

| | |
|---|---|
| What the model is told | The rules that hold for every catalog, the catalog's `instructions.md`, and what the application adds in its code. All three are `&'static str`: text that arrives while the server runs does not fit into the system role |
| What is checked | The whole answer, against the surfaces of the page and as if it were already sent. The finished surface must have a root, and everything it names |
| A wrong answer | Goes back with the code, the place and what the instructions say of that setting, at most twice. JSON that cannot be read and an answer that was cut off get a short message of their own |
| Messages before the wrong one | Undone with it. An answer is drawn whole or not at all, so nothing has to be taken back from a page |
| The application's data | `with_data` puts it under `/app` in the surface's data. The model gets names, types and lengths, and no value. It can bind to it, cannot write there, and a binding to a place that is not there is refused. Names are told, up to 100 in one object, so do not use a person's data as names. The text has at most 16 KB: data that needs more, also without its names, is told as `any` |
| What a person types over it | An input may be bound under `/app`. The page then has what was typed, and `page` on the server has your value. Each `with_data` sends the data again, also when it is the same, and so takes back what was typed. Leave `with_data` out to keep it. What comes back from under `/app` is the person's: check it like any input |
| Size | Each message fits into one event, with the application's data in it. Data that does not fit alone is a `DrawError::Application`, before any call |
| Refused from a model | `sendDataModel`, `metadata`, a catalog the page does not have, another surface than the one asked for, `deleteSurface`, and calls of functions as messages. The application asks for `sendDataModel` itself, with `with_send_data_model` |
| The record | `Attempt`: tokens counted as AG-UI counts them, and codes. No `Debug` or `Display` of the kit shows what was said: `DrawError` prints its kind and the codes. The sentences and the provider's error are in the variant |

**What it does not see.** A valid screen can mislead: a wrong word, a figure the model wrote itself, or a button that says "Cancel" and raises `delete_all`. An event may have any name. So decide on the name and the context of an action when it arrives, never on what the button said, and place the figures yourself.

### The tool's schema, and strict modes

`request.tool.parameters` is a JSON Schema made from the document, with every component and setting. For the Basic Catalog it has 12 KB; the document has 28. The sentences are left out, because the instructions have them. It guides the model and is not the judge. Do not turn on a provider's strict mode for it. Such modes take a part of JSON Schema, which differs from one to the next, and these things are usually outside it:

| Rule | In the schema | Held by |
|---|---|---|
| Optional settings, objects with any names (`dataModel`, `context`, `args`) | Yes. Strict modes often want every property required and every object closed | The validator |
| `not`, `if`, `then`, `else`, and exactly one of several forms | Left out, or as "any of them". The format of a date in `DateTimeInput` is such a rule. Where one of them may describe further settings, the object is left open | The validator, with an example in the instructions |
| The arguments of a function | Only the names of the functions | The validator |
| Ids that exist and are used once, a root, no cycle, who may sit in whom | JSON Schema cannot say it | The validator |
| The surface, the data under `/app` | JSON Schema cannot say it | The kit |

`Recorded` answers from a list, so an application tests its own prompts without a key.
