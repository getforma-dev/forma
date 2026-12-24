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

| File | What it holds |
|---|---|
| `official-client.test.mjs` | One scenario for each way a run can go. Our reader reads the bytes the official client read, and both have to end in the same state |
| `conversation.test.mjs` | The guarded route, `POST /agent`: both clients hold one conversation with a page tool and an approval, and end in the same state after every run. Then a connection lost at every point, a second tab, and the headers a client needs |
| `page-tool.test.mjs` | The page-tool round trip of `packages/ag-ui`, against this server |
| `pin.test.mjs` | The official client is pinned, and no published package has it |

## A client outside a browser

A browser says where a request comes from and adds its cookies. The official client in Node does neither, so the guarded
route refuses it until it is given these headers:

```js
new HttpAgent({ url: `${origin}/agent`, headers: { Origin: origin, Cookie: 'session=demo-ada' } });
```

`Origin` is the server's own, and the cookie is what the example's sign-in reads. The client sends `Content-Type:
application/json` by itself; one written by hand has to. A server whose callers sign in with a token can let the
origin be left out: `RunEndpoint::allow_requests_without_origin`.

`difference.test.mjs` is the browser's half of a property of [`forma-a2ui`](../../crates/forma-a2ui/tests/diff.rs): what its
differ sends takes a page from one surface to the next. The example `differences` writes 6,000 pairs from a seed, and the
engine of `@getforma/a2ui` applies them.

## The pin

`@ag-ui/client` is a development tool, installed here and nowhere else. It is 1.0.5, the newest release that is
not later than the commit we vendor (2026-12-17). A later release may already follow a later text of the
standard. The pin moves with the vendored commit, after the weekly report of `scripts/agent-ui-sync.mjs`, which
reads it from `scripts/agent-ui-packages.json`.
