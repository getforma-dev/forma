# Agent UI code generator

Writes the types and the checks for the agent UI standards from the schemas vendored under `spec/vendor/`.
A new upstream schema is then a regeneration, not a rewrite.

```bash
node scripts/agent-ui-codegen/index.mjs            # write the generated files
node scripts/agent-ui-codegen/index.mjs --check    # exit 1 if any would change
node --test scripts/agent-ui-codegen.test.mjs      # the generator's own tests
```

The generator is plain Node with no dependency. The files it writes are committed.
Each starts with a header that names this command and the pinned upstream commit.

## What it writes

From `spec/vendor/ag-ui/upstream/spec/1.0/schema.json` (AG-UI 1.0, 98 definitions):

| File | Holds |
|---|---|
| `packages/ag-ui/src/generated/types.ts` | A TypeScript type for every definition. An object the schema leaves open says so, unless it is only a base |
| `packages/ag-ui/src/generated/schema.ts` | The check table for `Event` and `RunAgentInput` |
| `packages/ag-ui/src/generated/capabilities-schema.ts` | The check table for `AgentCapabilities` |
| `crates/forma-ag-ui/src/generated/types.rs` | serde types for what `Event`, `RunAgentInput` and `AgentCapabilities` reach |
| `crates/forma-ag-ui/src/generated/schema.rs` | The same check table for Rust, as one table |
| `crates/forma-ag-ui/src/generated/check.rs` | The Rust checker, copied from `check.rs` beside this file |
| `crates/forma-ag-ui/src/generated/mod.rs` | The module list |
| `crates/forma-ag-ui/tests/generated/typed.rs` | A test helper: read a definition by name through its type and write it back |

Two files are written by hand and read the tables:
`packages/shared/check.ts` (bundled into each npm package that uses it) and `check.rs` here (copied into each crate, because a published crate cannot reach outside its own folder).

## How it works

| Step | File | What it does |
|---|---|---|
| Read | `model.mjs` | Turns the schema into a small model: objects with their bases, unions, enumerations, arrays, leaf types |
| Table | `checks.mjs` | Flattens the model into one table of check nodes for a list of root definitions |
| TypeScript | `typescript.mjs` | Writes the types and the table in its short form |
| Rust | `rust.mjs` | Writes the serde types and the table as a `static` |
| Sources | `index.mjs` | Lists the schemas, the roots and the output folders |

### Nothing is ignored without a decision

`model.mjs` reads a fixed list of keywords and knows a fixed list of annotations.
Any other keyword stops the run with the JSON Pointer to it, for example:

```text
#/$defs/TextMessageStartEvent/properties/messageId/format: unknown keyword "format"
```

A known keyword used in a way the generator does not read stops the run the same way.
So does a `oneOf` that a value cannot decide. Every `oneOf` must be told apart by one required property with a different constant in each member, or by JSON type.

| Read | How |
|---|---|
| `type`, `const`, `enum`, `minimum`, `maximum`, `pattern`, `items`, `minItems` | As JSON Schema defines them |
| `properties`, `required` | As JSON Schema defines them |
| `allOf` | Only references to open object definitions. Their properties are folded into the object |
| `unevaluatedProperties: false` | The object is closed: a property it does not describe is unknown |
| `additionalProperties: true` | The object is open, as it is without the keyword |
| `oneOf` | A union chosen by a constant property, or by JSON type |
| `not: {"type": "null"}` | Any value but null |
| `$ref` | `#/$defs/<name>` |
| `$schema`, `$id`, `$anchor`, `title`, `description`, `default`, `contentEncoding` | Annotations. `description` becomes a one-line doc comment |

## The check table

A table is a list of nodes. A node names another by its position. The checker walks a value against a node and returns issues: a JSON Pointer, a kind and what was expected. It never decides what an issue means.
The reader of an AG-UI stream removes what is `unknown` and fails on the rest. An A2UI engine can warn on some kinds and refuse on others. Both use the same checker.

| Property of the design | How |
|---|---|
| Each shape is stored once | Equal nodes are merged, and the nodes used most get the smallest numbers |
| A union names the member's own field | The constant property (an event's `type`) chooses the member first, then the value is checked as that member |
| Safe on a hostile value | Own properties only, no prototype key is followed, reading stops 64 levels deep |
| A page loads what it uses | One table per list of roots. A page that reads events does not load the capabilities table |

The node format is documented in `packages/shared/check.ts`. A page can build nodes at run time in the same format.
Beside each table is the place of every definition in it, as a constant: `EVENT`, `RUN_AGENT_INPUT`. So a check is `check(AG_UI_SCHEMA, EVENT, value)`.

### Why tables and not generated functions

Both designs were built for the whole AG-UI schema and both passed all 219 schema fixtures.
The numbers are one bundle of the checks for `Event`, `RunAgentInput` and `AgentCapabilities`, minified by esbuild 0.28 for ES2022, then gzip level 9.

| Design | Minified bytes | Gzip bytes |
|---|---|---|
| Tables read by one interpreter | 10,076 | 3,020 |
| Generated functions, one per node, a `switch` per object | 47,886 | 4,952 |
| Generated functions, objects through one shared helper | 22,763 | 4,120 |

Tables are smaller by gzip and by a larger margin before it, which is what the browser parses.
They also have a use the functions lack: a page can check a catalog it defines at run time with the same interpreter.

Three later changes to the table, each measured the same way:

| Change | Gzip bytes | Kept |
|---|---|---|
| Required names as a count of the first properties, not a second list of names | 188 fewer | Yes |
| A property that must equal one string holds the string, not a node | 139 fewer | Yes |
| Bases looked up at run time instead of folded into each event | 31 fewer in the table, before the interpreter code it would need | No |

What a page loads now:

| Module | Minified bytes | Gzip bytes |
|---|---|---|
| The checker, `packages/shared/check.ts` | 1,516 | 768 |
| `schema.ts`: events and run input | 7,069 | 1,727 |
| `capabilities-schema.ts` | 1,129 | 588 |
| Checker with events and run input, one bundle | 8,576 | 2,470 |
| Checker with all three, one bundle | 9,696 | 2,884 |

Splitting the capabilities into their own table costs 47 gzip bytes for a page that loads both and saves about 400 for a page that only reads events.

## The Rust types

| Rule | How it is written |
|---|---|
| A tolerant reader | An unknown property is ignored. An unknown union member is kept in `Unknown(BTreeMap<String, Value>)`. An unknown enumeration value is kept in `Unknown(String)` |
| A wrong value in a known property is an error | A union reads its constant property first, then reads the value as that member, so the error is the member's own |
| Absent is absent | An absent optional is left out when written. Null is never written for one, and null is refused when read |
| Stable output | An open object is a `BTreeMap` |
| The constant that chooses a union member | The member struct's serde tag, so a struct writes its own `type` or `role` |
| Any other constant | An enumeration of one value. Another value is an error |
| A whole number | `u64` when the minimum is 0 or more, else `i64`. `1.0` is read as 1, as JSON Schema reads it |
| An open object with described properties (a JSON Patch operation) | A struct with a flattened map for the other members |

A serde type cannot carry a closed object, a range, a pattern or a shortest list, and these types are tolerant on purpose.
So the crate has the same check table as the browser, and `check.rs` reads it.
Of the 84 invalid schema fixtures, the table refuses all 84 for the reason upstream records. The types alone refuse 58, among them every wrong type, every missing property and every null. The other 26 are unknown properties, unknown members and values, numbers out of range, pointers that do not match and an empty list.

`check.rs` has no regular expression engine. Each pattern in a schema needs a matcher written for it there, and a pattern without one stops the run.

## Adding a schema or a keyword

1. Add an entry to `SOURCES` in `index.mjs`.
2. Run the generator. It stops at the first keyword or shape it does not read, with a pointer.
3. For each: add it to `model.mjs`, to the table in `checks.mjs`, to both checkers and to the emitters. Or list it as an annotation if it constrains nothing.
4. Add fixtures that fail without the change.
