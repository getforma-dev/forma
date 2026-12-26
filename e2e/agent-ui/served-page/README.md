# A page that arrives drawn

A shopping list whose first response already shows the agent's surface. A person sees the list before any script has
run, and can read it with scripts turned off, but for the description of the picture. When the script has run, the same nodes
are live. Say `clear the list`, and the agent asks before it does.

```bash
npm ci --ignore-scripts
npm run build                                  # the packages, with @getforma/build and @getforma/a2ui
node e2e/agent-ui/served-page/build.mjs        # the page, into out/dist
cargo run --manifest-path e2e/agent-ui/served-page/server/Cargo.toml
```

The server prints the address it listens on. Open `/list`. With `STEP=1` the agent waits for a line on the standard input
before it draws, and for another one before its run ends, so you can load the page in the middle of a run.

| File | What it shows |
|---|---|
| [`build.mjs`](build.mjs) | The build: `ssr: true`, and `catalogs: ['@getforma/a2ui/basic']`, which brings the compiled views of the Basic Catalog into the manifest. An application with a catalog of its own names its `catalog.ts` there |
| [`src/list.tsx`](src/list.tsx) | The page, and nothing else: a heading, a plain form, and one line for the surface, `<div data-forma-place="list"></div>`. It has no island, so nothing of this file is sent to a browser |
| [`src/assistant.ts`](src/assistant.ts) | The script of the page, in four steps: take over what the server drew, tell the bridge what the page shows, send the served state with each request until a run has started, and ask for what the document did not bring: the rest of the thread, or a surface that is not live |
| [`server/src/main.rs`](server/src/main.rs) | The server, with three marks: the views are loaded before it listens, what the surface offers is saved with the thread before the response leaves, and the surface goes into its place |

## What to know before you copy it

| | |
|---|---|
| The crates and the packages | All from one commit, `forma-server` and `@getforma/build` too: the released ones do not have what this needs. The README of [`forma-a2ui`](../../../crates/forma-a2ui/README.md#in-a-page-of-forma-server) has the lines for Cargo, and that of [`@getforma/a2ui`](../../../packages/a2ui/README.md#use-it-before-the-first-release) those for npm |
| The response | It is the page's own, with `Cache-Control: no-store`. The HTML holds one person's list, in the markup and once more in the block beside it |
| Where the page is | The server names its public origin and the address of the page (`Page`). It takes them from its own configuration and never from a request. Without the address the picture, which has a relative address, is left out of the HTML, and the page draws the surface again in place of taking it over |
| The same settings on both sides | The label of the frame, the language, the time zone and where media may come from. The script gives `hydrateSurfaces` the label, and the others are the page's defaults: the language of the document, which the server sets, no time zone, and the page's own origin |
| A language that is written from the right | The server writes `<html lang>` and no direction. Put `dir="rtl"` on an element around the place, such as `main`, and the surface follows it |
| The picture | Its description is not in the first HTML: the server writes `alt=""`, and the page writes the description when it has taken over. With scripts off a screen reader is not told of the picture. What it says has to stand in a text too, if it matters |
| The script has an entry of its own | `build.mjs` names it for the route after the page, with `ssr: false`. A script that only `list.tsx` imports would not be sent, and the surface would be shown and never become live. |
| An island beside the surface | This page has none, and 25,900 bytes gzip of core. With one, `list.tsx` is sent too, and each of the two entries has a copy of core: about 52,400, where a page may have 28,420, and the build stops. So set `codeSplitting: true`, and they share one of about 28,600, which the application allows with `sizeBudgets: { version: 1, routes: { '/list': { forma: { error: 31_000 } } } }`. Or let `list.tsx` import `assistant.ts`, and take `assistant` out of `build.mjs`: core is then about 30,300. The README of [`@getforma/a2ui`](../../../packages/a2ui/README.md#a-page-that-arrives-drawn) says what that needs when your own code grows |
| An agent that also says something | This one only draws, so the script leaves out the family `text()`. With it the agent UI code of the route is 68,568 bytes, over the 68,500 of a page, and the application allows the route more: `sizeBudgets: { version: 1, routes: { '/list': { agentUi: { error: 76_000 } } } }`. So does one whose own code grows by more than about 300 bytes |
| A page that is loaded while a run is open | The document shows the list as it was before that run, and `data-behind` says that the thread has more. The script then asks for the thread, waits for the run, and sends nothing else until it has the answer: a press would send the old list. The server saves nothing for such a page, because the run could then not save its end |
| A question that is open | It is not in the document either, and `data-behind` says so too. The script brings it with the thread. Until it is answered nothing else goes out, and the page says why. The agent asks for a yes or a no, so the script draws two buttons itself. For other questions there is `renderInterrupts`, which takes the agent UI code of the route to about 72,500 bytes, over the 68,500 of a page: `agentUi: { error: 76_000 }` |
| What is typed while the agent answers | It is the person's. The agent answers what was asked before and empties the field with it. The renderer keeps what was typed since for as long as the person is in the field, and the script enters it again where they had left it before the answer came |
| An answer that breaks off | What the agent did may be on the page already, and is on the server. The page says to look at the list, and not that nothing happened |
| How long the list may be | 500 rows, and 200 characters each. The page sends its state, so without a bound a visitor decides how long the server draws at each load. A surface without such a bound is drawn in `tokio::task::spawn_blocking`, a few at a time |
| Who may load it | Here anybody, and each new visitor is a saved thread: some 4 KB that nothing takes away for a day. Serve a surface to a person whom your sign-in knows, or keep such threads where they expire |
| Whose list it is | Each visitor has a thread id of their own, random and kept with the visitor, and the agent refuses any other. A page stays open when somebody else signs in on the same browser. With one id for everybody its next press would save the list of the first person as the list of the second |
| A stored list that cannot be read | It is not an empty one. After a rollback, or a release that changes the state, the page is sent without the surface and the agent refuses, so no press saves over the real list. Bring old states up to date in your own code before you read them |
| The form | Its button is sent disabled, and works when the script listens. Until then a browser would send the form by itself, and what a person typed would be in the address, the history and the log of the server. The words stay in the field until the agent has them |
| The state | It is the page's here: the document brings it beside the surface, and the page sends it back. Two tabs each add to the list that they show, and the last press is what the thread has. A list that tabs share is kept by the server, which then gives `serve` no state |
| A surface that is not live | The script asks for the thread first, and for a paint if that brought no surface. Where no agent answers, it offers to load the page again and never does so by itself. Nothing waits for it |
| Native navigation | A page that is reached without a full load gets its place empty, and draws the surface from a request. The one script of the group then bundles all that `assistant.ts` imports |

[`../served.test.mjs`](../served.test.mjs) holds all of it in Chromium, under the policy that `forma-server` sends:
scripts off, scripts on, a reload, Back and Forward, a second tab, each way a page refuses what the server wrote, a late
script, an agent that does not answer, an answer that breaks off, words typed while one is under way, a page that is loaded in
the middle of a run, a question that is open, and a second person on the same browser. It runs the tests of the server too.
`node e2e/agent-ui/served-page/measure.mjs` measures what the served list buys, for
[SSR.md](../../../docs/design/agent-ui/SSR.md) section 8.
