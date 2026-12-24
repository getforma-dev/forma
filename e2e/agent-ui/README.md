# The agent UI lane

Upstream has no conformance suite for an AG-UI producer. So this lane starts the example server of
[`forma-ag-ui`](../../crates/forma-ag-ui/examples/run_server.rs) and holds what it sends to three judges:
the official JSON Schema, the official client, and our own reader, `@getforma/ag-ui`.

```bash
npm ci --ignore-scripts
npm run build -w packages/ag-ui -w packages/a2ui
(cd e2e/agent-ui && npm ci --ignore-scripts)
node --test e2e/agent-ui/*.test.mjs
```

The root install comes first: it has the schema validator and the build tools. The example server needs Cargo.

Our reader reads the bytes the official client read, and both have to end in the same state.

`difference.test.mjs` is the browser's half of a property of [`forma-a2ui`](../../crates/forma-a2ui/tests/diff.rs): what its
differ sends takes a page from one surface to the next. The example `differences` writes 6,000 pairs from a seed, and the
engine of `@getforma/a2ui` applies them.

## The pin

`@ag-ui/client` is a development tool, installed here and nowhere else. It is 1.0.5, the newest release that is
not later than the commit we vendor (2026-12-17). A later release may already follow a later text of the
standard. The pin moves with the vendored commit, after the weekly report of `scripts/agent-ui-sync.mjs`, which
reads it from `scripts/agent-ui-packages.json`.
