# A page that arrives drawn

A shopping list whose first response already shows the agent's surface. A person sees the list before any script has
run, and can read it with scripts turned off. When the script has run, the same nodes are live.

```bash
npm ci --ignore-scripts
npm run build                                  # the packages, with @getforma/build and @getforma/a2ui
node e2e/agent-ui/served-page/build.mjs        # the page, into out/dist
cargo run --manifest-path e2e/agent-ui/served-page/server/Cargo.toml
```

The server prints the address it listens on. Open `/list`.

| File | What it shows |
|---|---|
| [`build.mjs`](build.mjs) | The build: `ssr: true`, and `catalogs: ['@getforma/a2ui/basic']`, which brings the compiled views of the Basic Catalog into the manifest. An application with a catalog of its own names its `catalog.ts` there |
| [`src/list.tsx`](src/list.tsx) | The page. One line is for the surface: `<div data-forma-place="list"></div>`, an empty element outside every island |
| [`src/assistant.ts`](src/assistant.ts) | The script of the page, in four steps: take over what the server drew, tell the bridge what the page shows, send the served state with each request until a run has started, and ask for a surface that is not live |
| [`server/src/main.rs`](server/src/main.rs) | The server, with three marks: the views are loaded before it listens, what the surface offers is saved with the thread before the response leaves, and the surface goes into its place |

## What to know before you copy it

| | |
|---|---|
| The response | It is the page's own, with `Cache-Control: no-store`. The HTML holds one person's list, in the markup and once more in the block beside it |
| Where the page is | The server names its public origin and the address of the page (`Page`). It takes them from its own configuration and never from a request. Without the address the picture, which has a relative address, is left out of the HTML, and the page draws the surface again in place of taking it over |
| The same settings on both sides | The label of the frame, the language, the time zone and where media may come from. The script gives `hydrateSurfaces` the label, and the others are the page's defaults: the language of the document, which the server sets, no time zone, and the page's own origin |
| A script needs an island | A page of a build with `ssr` gets a script only if it has an island. This one has the form for what a person says. Core is then 30,248 bytes gzip on the route, over the 28,420 of a page, so `build.mjs` allows it for this route |
| Whose list it is | Each visitor has a thread id of their own, random and kept with the visitor, and the agent refuses any other. A page stays open when somebody else signs in on the same browser. With one id for everybody its next press would save the list of the first person as the list of the second |
| A stored list that cannot be read | It is not an empty one. After a rollback, or a release that changes the state, the page is sent without the surface and the agent refuses, so no press saves over the real list. Bring old states up to date in your own code before you read them |
| The form | Its button is sent disabled, and works when its island does. Until then a browser would send the form by itself, and what a person typed would be in the address, the history and the log of the server. The words stay in the field until the agent has them |
| The state | It is the page's here: the document brings it beside the surface, and the page sends it back. Two tabs each add to the list that they show, and the last press is what the thread has. A list that tabs share is kept by the server, which then gives `serve` no state |
| A surface that is not live | The script asks for the thread first, and for a paint if that brought no surface. Where no agent answers, it offers to load the page again and never does so by itself. Nothing waits for it: the islands of the page start meanwhile |
| Native navigation | A page that is reached without a full load gets its place empty, and draws the surface from a request. The one script of the group then bundles all that `assistant.ts` imports |

[`../served.test.mjs`](../served.test.mjs) holds all of it in Chromium, under the policy that `forma-server` sends:
scripts off, scripts on, a reload, Back and Forward, a second tab, each way a page refuses what the server wrote, a late
script, an agent that does not answer, and a second person on the same browser. It runs the tests of the server too.
`node e2e/agent-ui/served-page/measure.mjs` measures what the served list buys, for
[SSR.md](../../../docs/design/agent-ui/SSR.md) section 8.
