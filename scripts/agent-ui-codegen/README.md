# Agent UI code generator

Writes the types and the checks for the agent UI standards from the schemas vendored under `spec/vendor/`.
A new upstream schema is then a regeneration, not a rewrite.

```bash
node scripts/agent-ui-codegen/index.mjs            # write the generated files
node scripts/agent-ui-codegen/index.mjs --check    # exit 1 if any would change
node scripts/agent-ui-codegen/basic.mjs            # write the Basic Catalog's parts. --check works here too
node scripts/agent-ui-codegen/a2ui-corpus.mjs      # write the A2UI test corpus. --check works here too
node --test scripts/agent-ui-codegen*.test.mjs
```

The generator is plain Node with no dependency. The files it writes are committed.
Each starts with a header that names this command and the pinned upstream commit, except the two of `basic.mjs` that are JSON and a text for a model. `basic-server.json` and `basic-instructions.md` come from `catalogs/basic/v1/catalog.json` in `spec/vendor/a2ui/upstream/` (Apache-2.0), at the commit in `spec/vendor/a2ui/PROVENANCE.json`.

Its reader, its tables and its TypeScript writer stand in `packages/a2ui/src/build/`, because an application's build runs them too: `writeCatalog` of `@getforma/a2ui/build`. This folder has what only this repository needs: the list of schemas, the AG-UI side and Rust.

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
| `crates/forma-ag-ui/src/generated/pattern.rs` | A matcher for each string pattern, copied from `pattern-ag-ui.rs` beside this file |
| `crates/forma-ag-ui/src/generated/mod.rs` | The module list |
| `crates/forma-ag-ui/tests/generated/typed.rs` | A test helper: read a definition by name through its type and write it back |

From the A2UI 1.0 schemas and the Basic Catalog under `spec/vendor/a2ui/upstream/` (`a2ui.mjs` lists them):

| File | Holds |
|---|---|
| `packages/a2ui/src/generated/types.ts` | Types for the messages in both directions, the common types, the capabilities, the catalog document and the 14 error codes |
| `packages/a2ui/src/generated/basic-types.ts` | Types for the Basic Catalog's 18 components and 14 functions, as aliases and not interfaces, so that each can stand where a message asks for an open `Component` |
| `packages/a2ui/src/generated/schema.ts` | The check table for messages to the renderer, and for the common types any catalog is made of. `A2UI_SCHEMA_ID` names its rows, so a catalog that was generated over others is refused |
| `packages/a2ui/src/generated/renderer-to-agent-schema.ts` | The rows for messages to the agent |
| `packages/a2ui/src/generated/capabilities-schema.ts` | The rows for the capabilities and the catalog document |
| `packages/a2ui/src/generated/basic-schema.ts` | The rows for the Basic Catalog, as `A2UI_BASIC_MEMBERS`, and `BASIC_FUNCTIONS`: the place of each function's call, what it returns, and whether it needs a user's gesture. `A2UI_BASIC_SCHEMA` is the same table with two more rows, `BasicComponent` and `BasicFunctionCall`, which choose among the others. A page checks a component by the row of its type, so it names the first table and does not carry those two. Only `@getforma/a2ui/basic` may import it |
| `crates/forma-a2ui/src/generated/`, `tests/generated/` | As for AG-UI. No Basic Catalog: a component is open data (see [The Rust types](#the-rust-types)) |
| `packages/a2ui/src/generated/basic-props.ts`, `basic-page.ts`, `basic-server.json`, `basic-instructions.md` | Written by `basic.mjs` from `packages/a2ui/src/basic/catalog.ts`: what the components' views draw with, the parts of the page, the notes for the server, and the text for a model |
| `spec/derived/a2ui-corpus.json` | Written by `a2ui-corpus.mjs`, for the Rust tests: the valid messages of the conformance suites, and one broken value for each rule of the raw schemas |

Three files are written by hand and read the tables:
`packages/shared/check.ts` (bundled into each npm package that uses it), and `check.rs` with a `pattern-*.rs` here (copied into each crate, because a published crate cannot reach outside its own folder).

## How it works

| Step | File | What it does |
|---|---|---|
| Read | `model.ts` | Turns the schema into a small model: objects with their bases, unions, enumerations, arrays, leaf types |
| Table | `checks.ts` | Flattens the model into one table of check nodes for a list of root definitions |
| TypeScript | `typescript.ts` | Writes the types and the table in its short form |
| Rust | `rust.mjs` | Writes the serde types and the table as a `static` |
| Sources | `index.mjs`, `a2ui.mjs`; `standard.ts` | List the schemas, the roots and the output folders; what any A2UI catalog is read with |

The files that end in `.ts` are in `packages/a2ui/src/build/`. DEFINITION.md in `docs/design/agent-ui/` has the rest of that folder.

### Nothing is ignored without a decision

`model.ts` reads a fixed list of keywords and knows a fixed list of annotations.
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

### What only the A2UI schemas use

A2UI composes its schemas in more ways. They are read only for a source that says it is `composed`. For any other they still stop the run.

| Read | How |
|---|---|
| Several documents | A reference is matched by file name. The root of a document is a definition with a name from `a2ui.mjs` |
| `additionalProperties: false`, or a schema | The object is closed, or every other property has that type |
| `allOf` with inline parts, or with a union | What satisfies every part. A union member that cannot is dropped: a call from the agent must name a catalog, so `@index` is not one |
| `oneOf` of objects told apart by which property is there | A union by key: `@path` or `@call`, `event` or `functionCall`, the six message kinds |
| `oneOf` that only requires one name of several | The same object once with each name, as a union by key |
| `minProperties` with `maxProperties` | Only when they equal the names each branch requires. Then the object is closed |
| `anyOf` of single required names | At least one of them |
| `propertyNames`, `patternProperties` | A pattern for the names of an object that describes none |
| `not` on a string or a name | The pattern of everything else |

`standard.ts` holds three lists for every catalog, and `a2ui.mjs` adds to them and holds a fourth. A pointer in one of them that no longer leads anywhere stops the run.
So does an `unread` constraint that no longer says what it said when it was left out.

| List | What for |
|---|---|
| `names` | Inline schemas that become a definition, so both languages have a name for them |
| `annotations` | Keywords that only describe. `format` is one, as in JSON Schema 2020-12 itself |
| `formats` | The exception: a `format` that becomes a pattern. `uri` is the only one, because an upstream case refuses an `openUrl` whose address is no URI |
| `unread` | Constraints left out on purpose, each with what it said and the reason. Six belong to a catalog loader. Two say a `DateTimeInput` bound is a date or a time, which the component reads |

A catalog leaves its component schemas open, because the message envelope adds `id` and the `@` properties and closes the result.
The generator does what the envelope does: each component and function is written with the envelope's properties and closed, so a setting the catalog does not describe is an `unknown` issue.

## The check table

A table is a list of nodes. A node names another by its position. The checker walks a value against a node and returns issues: a JSON Pointer, a kind and what was expected. It never decides what an issue means.
The reader of an AG-UI stream removes what is `unknown` and fails on the rest. An A2UI engine can warn on some kinds and refuse on others. Both use the same checker.

| Property of the design | How |
|---|---|
| Each shape is stored once | Equal nodes are merged, and the nodes used most get the smallest numbers |
| A union names the member's own field | The constant property (an event's `type`) chooses the member first, then the value is checked as that member |
| Safe on a hostile value | Own properties only, no prototype key is followed, reading stops 64 levels deep |
| The answer is bounded | At most 10,000 issues (or as many as the caller asks for) and 1,000,000 characters of text. Past either, one last issue of the kind `limit` ends the list. A caller that passes over `unknown` so never takes a cut list for a whole one. A path is never shortened, because a caller removes what is unknown by its path |
| A fault in a table is not a pass | A place with no node throws a `RangeError` in the browser and is a `NoNode` issue in Rust |
| A page loads what it uses | One table per list of roots. A page that reads events does not load the capabilities table. A table nobody uses is dropped from a shared chunk too |

The node format is documented in `packages/shared/check.ts`. A page can build nodes at run time in the same format.
A table can start with the rows of another: `[...A2UI_SCHEMA, ...]`. The A2UI tables do, so `CHILD` is the same place in all of them, and a page that declares a catalog of its own adds its rows the same way.
Beside each table is the place of every definition in it, as a constant: `EVENT`, `RUN_AGENT_INPUT`. So a check is `check(AG_UI_SCHEMA, EVENT, value)`.
A place carries the name of its table in its type, so `check(A2UI_SCHEMA, BASIC_COMPONENT, value)` does not compile. A plain number does, for a table a page builds.

### What a component's table says about a setting

An engine walks a component's settings without knowing the component. The checker skips these marks. A reader stops at the first one it meets on the way down.

| Mark on the node | The setting |
|---|---|
| `r: 'value'` | May be bound: a literal, `{"@path"}` or `{"@call"}`. Every union with a data binding in it has this mark |
| `r: 'child'` | The id of one component |
| `r: 'children'` | A list of ids, or a template `{componentId, path}` |
| `r: 'action'` | An event for the agent, or a function call |
| `r: 'checks'` | The list of check rules |
| `w: 'media'` | On a text, or beside `r: 'value'`: the text is a URL in this context, from the standard's `x-a2ui-url-context` |

A setting with no mark is plain data. Marks can sit deeper: the `child` of a tab is under `tabs`, then `i`, then `p`.
An address can also sit below `r: 'value'`, in the fields of rows that are bound. So whoever hands values to a view reads the literal member of that union to its end.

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

Four later changes to the table, each measured the same way:

| Change | Gzip bytes | Kept |
|---|---|---|
| Required names as a count of the first properties, not a second list of names | 188 fewer | Yes |
| A property that must equal one string holds the string, not a node | 139 fewer | Yes |
| Bases looked up at run time instead of folded into each event | 31 fewer in the table, before the interpreter code it would need | No |
| The rows that only choose among the components and the calls of the Basic Catalog in a second table, which a page does not name (`apart`) | 194 fewer, with the checker and both A2UI tables in one bundle | Yes |

What a page loads now:

| Module | Minified bytes | Gzip bytes |
|---|---|---|
| The checker, `packages/shared/check.ts` | 1,869 | 943 |
| `schema.ts`: events and run input | 7,069 | 1,727 |
| `capabilities-schema.ts` | 1,129 | 589 |
| Checker with events and run input, one bundle | 8,929 | 2,647 |
| Checker with all three, one bundle | 10,049 | 3,064 |
| A2UI `schema.ts` | 2,235 | 816 |
| A2UI `renderer-to-agent-schema.ts`, its own rows | 989 | 492 |
| A2UI `capabilities-schema.ts`, its own rows | 1,114 | 614 |
| A2UI `basic-schema.ts`, the rows of `A2UI_BASIC_MEMBERS` and `BASIC_FUNCTIONS` | 5,692 | 1,795 |
| Checker with A2UI `schema.ts`, one bundle | 4,095 | 1,711 |
| Checker with A2UI `schema.ts` and `A2UI_BASIC_MEMBERS`, one bundle, `BASIC_FUNCTIONS` not used | 9,268 | 3,101 |

The checker is in each of the two packages, so a page with both carries it twice.

In the Basic Catalog's rows, the function calls take about 360 gzip bytes, the 59 icon names about 300, and the other lists of allowed values about 250.

Splitting the capabilities into their own table costs 47 gzip bytes for a page that loads both and saves about 400 for a page that only reads events.

## The TypeScript types

`FunctionCall` is not narrowed by its `@call`. The name of a catalog's function is "a string that does not start with `@`", which TypeScript cannot say, so the type of that member includes `@index`. Test for `@index` and assert the type in one guard function.

## The Rust types

| Rule | How it is written |
|---|---|
| A tolerant reader | An unknown property is ignored. An unknown union member is kept in `Unknown(BTreeMap<String, Value>)`. An unknown enumeration value is kept in `Unknown(String)` |
| An object is read from an object | An array is refused. What serde derives would fill the fields from one by position |
| An enumeration is read from a string | An object is refused. What serde derives would take `{"assistant": null}` for `"assistant"` |
| A wrong value in a known property is an error | A union reads its constant property first, then reads the value as that member, so the error is the member's own |
| Absent is absent | An absent optional is left out when written. Null is never written for one, and null is refused when read |
| Stable output | An open object is a `BTreeMap` |
| The constant that chooses a union member | The member struct's serde tag, so a struct writes its own `type` or `role`. Reading one on its own asks for the same constant |
| Any other constant | An enumeration of one value. Another value is an error |
| A whole number | `u64` when the minimum is 0 or more, else `i64`. `1.0` is read as 1, as JSON Schema reads it |
| An open object with described properties (a JSON Patch operation) | A struct with a flattened map, `additional`, for the other members. A described name in the map is not written, so no name is written twice |
| A name given twice | A struct read from text refuses it. Behind a union, and for a name that is not described, the last one counts, as in `JSON.parse` |

A serde type cannot carry a closed object, a range, a pattern or a shortest list, and these types are tolerant on purpose.
So the crate has the same check table as the browser, and `check.rs` reads it.
The A2UI table has no marks, and a number is a `serde_json::Number`, so `1` is written as `1`.
A type that contains itself is boxed where the circle closes.
Of the 84 invalid schema fixtures, the table refuses all 84 for the reason upstream records. The types alone refuse 58, among them every wrong type, every missing property and every null. The other 26 are unknown properties, unknown members and values, numbers out of range, pointers that do not match and an empty list.

The Rust table is compiled in: its rows are `static`, and a pattern is one of a fixed list. A catalog document read at run time cannot be made into such rows, and one from a client is hostile input.
So a component or a call is checked against its catalog by code of its own, which uses this table for the envelope and for the common types, by place: `schema::DYNAMIC_STRING`, `schema::CHILD_LIST`. The marks are not in the Rust table, so a reference to a child is found from the `$ref`s of the catalog document.

There is no regular expression engine. Each pattern in a schema needs a matcher written for it in the source's `pattern-*.rs`, and a pattern without one stops the run.

## Adding a schema or a keyword

1. Add an entry to `SOURCES` in `index.mjs`.
2. Run the generator. It stops at the first keyword or shape it does not read, with a pointer.
3. For each: add it to `model.ts`, to the table in `checks.ts`, to both checkers and to the emitters. Or list it as an annotation if it constrains nothing.
4. Add fixtures that fail without the change.
