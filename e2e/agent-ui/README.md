# The agent UI lane

Upstream has no conformance suite for an AG-UI producer. So this lane starts the example servers of
[`forma-ag-ui`](../../crates/forma-ag-ui/examples/run_server.rs) and
[`forma-a2ui`](../../crates/forma-a2ui/examples/surface_server.rs), and holds what they send to three judges:
the official JSON Schema, the official client, and our own reader, `@getforma/ag-ui`.

```bash
npm ci --ignore-scripts
npm run build
(cd e2e/agent-ui && npm ci --ignore-scripts)
node --test e2e/agent-ui/*.test.mjs
```

The root install comes first: it has the schema validator and the build tools. The example servers need Cargo.

| File | What it holds |
|---|---|
| `official-client.test.mjs` | One scenario for each way a run can go. Our reader reads the bytes the official client read, and both have to end in the same state |
| `conversation.test.mjs` | The guarded route, `POST /agent`: both clients hold one conversation with a page tool and an approval, and end in the same state after every run. Then a connection lost at every point, a second tab, and the headers a client needs |
| `surfaces.test.mjs` | A page and the server hold one list, through the bridge of `@getforma/a2ui` and the feature `agui` of `forma-a2ui`: after every run the page shows what a fresh page would. Then an older and a newer page, a connection lost at every point, a press the server did not offer, a server that was started again, also as another release, and data that would keep a request from the server |
| `replay.test.mjs` | A page that is loaded again, through the same bridge and server: in the middle of a conversation, at every event of a run, with a forged history, as one of two tabs that take turns, as one that missed a run of the other and then lost its own response at every event, and after the conversation was deleted. The official client asks for the conversation in the same way, and holds the same |
| `approval.test.mjs` | The form for a question of the agent in Chromium, on the page `approval.page.mjs`: a person answers and the run goes on, an approval that nobody gave, two pages on one thread, and a response that was lost. It needs a browser as the next one does |
| `browser.test.mjs` | Back, Forward and Reload in Chromium, on the page `history.page.mjs`. It needs the browser of `npx playwright install chromium`, or an installed Chrome |
| `engine.mjs` | No test: it starts the browser of the next one and of the starter, the guides and the examples. That is Chromium, or the engine that `FORMA_BROWSER` names (`firefox`, `webkit`). `FORMA_BROWSER=webkit node --test --test-concurrency=1 e2e/agent-ui/{served,examples,starter,guides}.test.mjs` runs the four, after `npx playwright install webkit` |
| `served.test.mjs` | A page whose first response already shows the list: the application in [`served-page/`](served-page), built by its own build and served by its own `forma-server`, under that server's policy. Scripts off, scripts on with every served node kept, a reload, Back and Forward, a second tab, each way a page refuses what the server wrote, a page whose script is late or whose agent does not answer, one that opens without a network, what is read out around a reload in the middle of an answer, and a second person on the same browser. Every page of it is heard for what the policy refuses and for each Trusted Types policy that is made, and the last test holds both lists (AS-9). It builds `@getforma/compiler` and `@getforma/build` first |
| `streaming.test.mjs` | A screen that is on the page while the model still writes it, in Chromium on the page `streaming.page.mjs`. The model of the example server is a recorded answer that writes one piece each time the test says so. The test lists what stands on the page after each piece, stops a run in the middle, and holds what the server kept to what the page shows |
| `starter.test.mjs` | The starter `agent-surface` of `create-app`, which is not offered yet, taken as a person takes it: into an empty folder outside of the repository, from the packed archives of this tree's packages and crates (`starter.mjs`). It installs, builds and serves there, and a browser uses it with scripts and without, by its rules and with a model. It also makes the edits that the starter's README names, and holds every excerpt of that README to a file of the starter |
| `guides.test.mjs` | The guides in [`docs/agent-ui`](../../docs/agent-ui/README.md), done as a newcomer does them. For the quickstart: its commands in an empty folder outside of the repository, then its five changes in their order, each as the diff that the guide shows, with what the guide says that one sees after each, and a model in place of the rules. A block of a guide is run as it stands there. For the guide on components: its component built up change by change, each step a catalog that the build takes, and the view compiled for a server. Then the same in the application of the quickstart, with what a person sees, and the test of the guide on testing beside it. For the guide on the look: its stylesheet in the browser, over that of the package, and what is said when a value changes. [`scripts/agent-ui-guides.mjs`](../../scripts/agent-ui-guides.mjs) says which test holds which kind of block |
| `guides/` | No test of this lane: the examples of three guides, as an application has their files. A catalog with its view and what the build wrote, a stylesheet, and tests that Vitest runs from `scripts/agent-ui-guides.test.mjs`. `write.mjs` writes the generated files of a catalog again |
| `take-starter.mjs` | No test: the command of the quickstart that takes the starter out of a clone, until `create-app` offers it with the first release. It is `takeStarter` of `starter.mjs` with a folder that a person names |
| `examples.test.mjs` | The two applications of [`examples/agent-ui`](../../examples/README.md) in a browser. The assistant: a question that is open, a second screen that is being written, and an agent that takes long, each after a reload, after Back and in a second tab. The board: figures and a table from the application's store, sorted and continued by a press, and with a model an answer that is drawn with both catalogs |
| `outside.test.mjs` | A small application in a folder outside of the repository, with the packed crate `forma-a2ui` and the packed packages: a model's recorded answer with a table of Forma Data becomes the first HTML |
| `model-server.mjs` | No test: a stand-in for the Anthropic Messages API on this machine, which answers a request as the documentation of the API says a stream with a tool call does. The two files above use it. Nothing in this lane calls a real model |
| [`interop/`](interop/README.md) | No check runs it: our screens in the renderers of others, and the streams of others in ours. `npm run interop:agent-ui` |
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

`fuzz.test.mjs` asks the page and the server about the same changed inputs: which messages are taken and what the surfaces
hold then, which patterns run, and what a patch makes of a state. The example `verdicts` is the server's side.
[`fuzz/agent-ui/`](../../fuzz/agent-ui/README.md) has the rest.

## The pin

`@ag-ui/client` is a development tool, installed here and nowhere else. It is 1.0.7 (2026-12-22). A release may follow
a later text of the standard than the one we vendor, so the pin moves only to a release from before a commit at which
the weekly report of `scripts/agent-ui-sync.mjs` finds no change in AG-UI. The report reads the pin from
`scripts/agent-ui-packages.json`. [`UPSTREAM.md`](../../docs/design/agent-ui/UPSTREAM.md) has the steps.
