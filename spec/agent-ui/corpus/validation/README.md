# Which A2UI messages are taken, and which are refused

One corpus for two validators: the `Validator` of `forma-a2ui` on a server, and the engine of `@getforma/a2ui` in the browser. The first is held to it now. The second comes with FORMA-554, when the engine checks catalogs and trees. Then both give the same verdicts, so a surface that our server sends is one that the page takes ([`ARCHITECTURE.md`](../../../../docs/design/agent-ui/ARCHITECTURE.md), D20).

| File | What it is | Who writes it |
|---|---|---|
| `cases.json` | Messages of every kind and the verdict on each, for three settings | People |
| `data.json` | The same for writes to the data | People |
| `tree.json` | The same for the tree of components: children, cycles, rows and depth | People |
| `reports.json` | The same for messages with several things wrong: which one is told | People |

FORMA-554 adds `upstream-verdicts.json`: what upstream's own validator says about many small messages.

## The cases

The four files have one form.

`catalogs` holds the catalogs of every case: a catalog document, or the path of one from the root of the repository.
Each case starts with no surface and all of these catalogs. Its `messages` come one at a time.

| Key | Meaning |
|---|---|
| `forma`, `permissive`, `strict` | One verdict for each message, with that preset. `null` is taken. Otherwise it is the error that the message is refused with |
| `code` | The standard's error code |
| `path` | The place, from the body of the message's operation. When several things are wrong with a component, it is the place that holds them all. Absent when the place is open |
| `complete` | With Forma's settings, after the last message: the components that the end of the run reports, each with `INTEGRITY_ERROR` |

A message that is refused changes nothing, so the next one meets the surface of before.
A message taken with a warning counts as taken.

A validator that gives a list of problems for a message agrees when it refuses the same messages, and when reducing its list as `path` says gives this code and this place.

## Tests

| Side | Test |
|---|---|
| Rust | `crates/forma-a2ui/tests/corpus.rs` (FORMA-555) |
| Browser | To come with FORMA-554: `packages/a2ui/tests/validation/corpus.test.ts` and `differential.test.ts` |
