# Fuzzing the agent UI crates and packages

Everything these parsers read is written by a model, a remote agent or a browser. A target takes one input, says
whether it was taken, and fails when a property does not hold. That nothing panics is only the first of them.

## The Rust targets

| Target | Input | What has to hold |
|---|---|---|
| `request` | The bytes of a request | What `parse_input` takes, it takes again when it is written from its type. A refusal is one of the fixed ones. Depth, messages and ids are under their caps |
| `patch` | `{ state, patch }` | The guard of a run makes of it what a plain reading of RFC 6902 makes, in one event as in one event for each operation. A patch that is refused changes nothing |
| `thread` | A list of requests, each with what the agent sends in its run | Every response is a stream that the reader of the tests takes, or a refusal that reached no agent and changed nothing. The thread that is kept has no message twice and no result without its call, stays under its caps, and comes back from JSON as it was. Its state, its texts, the arguments of its calls and the contents of its activities are those that the page has. While nothing was left out to make room, no message with a text, no call and no activity is missing either. The result of a call is not looked for in the run that sent it. A page that asks for the conversation gets the same, and changes nothing |
| `pointer` | A data path | The path is the same when it is written again, and what is written there stands there |
| `pattern` | A pattern of `regex` | One answer from the check, from a surface, and for the same pattern in a group |
| `catalog` | A catalog document | It is taken again after a round trip, and no name in it is a prototype key or has a space or a sign, or it is refused at a place that is in the document |
| `messages` | `{ catalogs?, messages }`, where the id of the Basic Catalog stands for it | A message is taken whole or changes nothing, stays under its caps, a refusal names a place, and what the strict settings take the others take. What was taken is taken again when it is written from its type, and does the same |
| `page` | `{ messages, asked, action, data, capabilities }` | An action is one that its component offers, with every entry as the server wrote it, and no binding where the page chose the value. Data comes back only of the surfaces in `asked`. All else is refused. A press counts once, and none counts on a surface that is gone |
| `differ` | `{ old, new }`: two surfaces | `diff(old, new)` applied to `old` is `new`, in no more bytes than a paint. A surface does not differ from itself |

What a target holds an input to is with the tests of its crate:
[`forma-a2ui`](../../crates/forma-a2ui/tests/support/fuzz.rs) and
[`forma-ag-ui`](../../crates/forma-ag-ui/tests/support/fuzz.rs). `tests/fuzz.rs` of each crate runs them for two
seconds each on the stable compiler, so every pull request does.

An input has at most 64 KiB, so some caps are out of reach here: 10,000 components, 1 MiB of returned data, and the
4 MiB of a thread. `the_33rd_surface_and_the_10_001st_component_are_refused` and the other tests of the two crates hold
those. Every other cap that a target asserts is crossed by a seed or by a small change to one.

The inputs start from the conformance fixtures, the examples of the Basic Catalog and the shared cases
([`src/seeds.rs`](src/seeds.rs)), and none is committed twice. JSON is changed as a tree
([`src/mutate.rs`](src/mutate.rs)), because a change at random bytes almost never leaves JSON.

```sh
FUZZ_SECONDS=60 cargo test -p forma-a2ui --all-features --test fuzz   # no nightly, no cargo-fuzz
cd fuzz                                                               # its rust-toolchain.toml counts here
cargo run --locked --manifest-path agent-ui/Cargo.toml --example seed
CARGO_NET_OFFLINE=true cargo fuzz run --fuzz-dir agent-ui messages --sanitizer address -- -max_total_time=600 -timeout=10 -rss_limit_mb=2048 -max_len=65536
```

The parent folder's [README](../README.md) says how cargo-fuzz is installed. This crate stands apart from the one there,
with a lockfile of its own, because a release rehearsal builds that one from packed crates and these two are not
packed yet. When a dependency of `forma-a2ui` or `forma-ag-ui` changes, run `cargo metadata --manifest-path
fuzz/agent-ui/Cargo.toml` and commit the lockfile. `scripts/agent-ui-fuzz.test.mjs` says so when it was forgotten.

## The page

JavaScript has no such tool here, so these are property tests from a seed ([`packages/shared/fuzz.ts`](../../packages/shared/fuzz.ts)),
one second each in `npm test`:

| Test | What has to hold |
|---|---|
| `packages/ag-ui/tests/fuzz/framing.test.ts` | The same events, wherever the bytes are cut, and those of a plain reading of the standard |
| `packages/ag-ui/tests/fuzz/events.test.ts` | Every run ends, no defect of the page is behind it, and what the application sees is what the schema describes |
| `packages/ag-ui/tests/fuzz/patch.test.ts` | A patch is applied whole or not at all, one operation at a time gives the same, no path goes through a prototype key, and what was given is not changed. It compares the package only with itself. `e2e/agent-ui/fuzz.test.mjs` compares it with a second reading of RFC 6902 |
| `packages/a2ui/tests/fuzz/template.test.ts` | The parts of a template are the same when they are written again |
| `packages/a2ui/tests/fuzz/data.test.ts` | A write stands where it was made, and exactly those are told who see a change |
| `packages/a2ui/tests/fuzz/messages.test.ts` | As `messages` above, and one list of messages does what they do one by one |
| `packages/a2ui/tests/fuzz/pattern.test.ts` | The answer of the browser, on short values |

`e2e/agent-ui/fuzz.test.mjs` asks both sides about the same inputs: which messages are taken and what the surfaces hold
then, which patterns run, and what a patch makes of a state. The server is stricter in two points, on purpose, and
they are named there.

`FUZZ_SECONDS` is the time of each test, and `FUZZ_SEED` gives another run. Without it every run is the same.

## A finding

The message of a failed test has the seed of the run and the input, made small as long as it fails at the same place. The
tests of the page also say what the input was at first. For libFuzzer, `cargo fuzz tmin` makes it small. Write a test with
it beside the code that is wrong, named for what has to hold, and fix the code. A difference between the two sides is
a finding about one of them: the sentence of the standard decides which, and the case goes to
[`spec/agent-ui/corpus/validation/`](../../spec/agent-ui/corpus/validation/README.md), which both read.

## Every night

The workflow `fmir-fuzz.yml` runs each Rust target for ten minutes under AddressSanitizer and keeps what it learned for the
next night. One more job runs the tests of the page and of both sides for two minutes each, with the number of
the run as the seed.
