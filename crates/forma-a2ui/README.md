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

## Build a surface, and send only what changed

```rust
use forma_a2ui::{diff, Difference, Surface};
use serde_json::json;

let mut surface = Surface::new("orders", &catalogs)?;      // the page's catalogs, the surface's own first
surface
    .component("root", "Column", json!({ "children": ["total", "send"] }))?
    .component("total", "Text", json!({ "text": { "@path": "/total" } }))?
    .component("send", "Button", json!({
        "child": "label",
        "action": { "event": { "name": "send_order", "context": { "order": 7, "note": { "@path": "/note" } } } }
    }))?
    .component("label", "Text", json!({ "text": "Send" }))?
    .data("/total", json!("3 orders"))?;
let message = surface.paint()?;                            // one createSurface

match diff(&shown, &surface)? {                            // the page has `shown`
    Difference::Changes(messages) => { /* apply to the surface that is there */ }
    Difference::FullPaint(message) => { /* replaces it */ }
}
```

| | |
|---|---|
| A mistake | Found at the line that makes it. `paint` reports what only the whole can show, such as a child that never came |
| Data | Written where it changed. A member of an object that did not change is not sent again, also in the rows of a list, because a person may have typed into it. It is when a list gets longer or shorter, or when the choice is a full paint, which sends all of the data. Give every path that an input is bound to a first value, such as `""`: the differ cannot know what was typed at a path that the data does not name, and may delete it |
| A row more | With rows as components, the list of ids and the new row. With rows in the data, one write at the end of a list, and in the middle the rows after it too |
| A full paint | When the changes would be more bytes, more than 200 messages, or refused by the page that shows the old surface |

## Take what a person did

```rust
use forma_a2ui::{decode_action, IssuedActions};

issued.issue(&surface);                                    // kept with the thread, after each surface that is sent

let action = decode_action(&user_action, &issued, &catalogs)?;
if action.name == "send_order" {
    issued.take_once(&action)?;                            // where a retry must not run it twice
    let order: Order = serde_json::from_value(Value::Object(action.context))?;
}
```

`IssuedActions` is plain data. Only what a surface of this thread offers now is taken, with the context it was offered
with. What the server wrote out comes back as the server wrote it. **What it bound is user input**, and whether this
person may do it is for the application to decide. `read_data_model` reads the data a page returns, for surfaces built with
`send_data_model` and no others.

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
