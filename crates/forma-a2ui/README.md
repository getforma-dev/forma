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
| What it does not see | Rules that need the state of the surface: missing and duplicate ids, cycles, and who may sit in whom |
