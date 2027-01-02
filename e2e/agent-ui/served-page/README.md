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
before it draws, and for another one before its run ends, so you can load the page in the middle of a run. With
`CHANGES=1` each line makes the next save find a thread that somebody else has changed. With `BESIDE=1` the screen has a
second surface beside the list.

| File | What it shows |
|---|---|
| [`build.mjs`](build.mjs) | The build: `ssr: true`, and `catalogs: ['@getforma/a2ui/basic']`, which brings the compiled views of the Basic Catalog into the manifest. An application with a catalog of its own names its `catalog.ts` there |
| [`src/list.tsx`](src/list.tsx) | The page, and nothing else: a heading, a plain form, and one line for the surface, `<div data-forma-place="list"></div>`. It has no island, so nothing of this file is sent to a browser |
| [`src/assistant.ts`](src/assistant.ts) | The script of the page: one call, [`conversation`](../../../docs/agent-ui/conversation.md#on-the-page), with where the surfaces stand and where the person is told, and one for the form of what a person says |
| [`server/src/main.rs`](server/src/main.rs) | The application: its state, [one trait](../../../docs/agent-ui/conversation.md#on-the-server), the handler of its page with one call for the surfaces, and what is made before the server listens |
| [`server/src/agent.rs`](server/src/agent.rs) | The surface, and what the scripted agent does |
| [`examples/agent-ui/visitor.rs`](../../../examples/agent-ui/visitor.rs) | A stand-in for your sign-in, which the examples share |
| [`server/src/restless.rs`](server/src/restless.rs) | For the tests alone: a store in which somebody else writes meanwhile |

The page script is 17 lines of code beside its form and its marks for tests, and the conversation in `main.rs` is 60. Before the
conversation was one call and one trait they were 136 and about 280.

## What to know before you copy it

What is not here is held by the two halves of the conversation, and
[the guide](../../../docs/agent-ui/conversation.md#when-the-conversation-is-disturbed) says how: a second tab, a reload in the
middle of an answer, a question that waits, a person who signs in where somebody else left a page open, words typed
while the agent answers, a stored list of another release. These are yours to decide:

| | |
|---|---|
| The crates and the packages | All from one commit, `forma-server` and `@getforma/build` too: the released ones do not have what this needs. The README of [`forma-a2ui`](../../../crates/forma-a2ui/README.md#before-the-first-release) has the line for Cargo, and that of [`@getforma/a2ui`](../../../packages/a2ui/README.md#before-the-first-release) those for npm |
| Who may load it | Here anybody, and each new visitor is a saved thread: some 4 KB that nothing takes away for a day. Serve a surface to a person whom your sign-in knows, or keep such threads where they expire. The sign-in is yours: the conversation asks it who somebody is, and makes the thread of that |
| Where the page is | `Setup` takes your public origin and the path of the page, from your own configuration and never from a request. A picture with a relative address is held to them |
| What a thread remembers | Here the list, which is one person's. A list that others see too is in your database: the state is `()` then, and `screen` reads the database |
| How much the agent stores | 500 rows of 200 characters, which is this agent's own rule. No page sends the list, so no visitor decides its size, and a list that is larger than a page reads is refused when it is shown |
| The script has an entry of its own, and the bytes of the route | `build.mjs` names it for the route after the page, with `ssr: false`. A script that only `list.tsx` imports would not be sent, and the surface would be shown and never become live. [BUDGETS.md](../../../docs/design/agent-ui/BUDGETS.md#2-a-route-of-an-application) has what the route weighs today, and what it may weigh. It stays under that because `build.mjs` has `codeSplitting: true`: what few pages need is a file of its own, which the page asks for when it needs it. Of `@getforma/core` a page with an agent may have more than it uses here, so an island beside the surface has room |
| The picture, and a language that is written from the right | The description of a picture is not in the first HTML: the page writes it when it has taken over, so what it says has to stand in a text too, if it matters. The server writes `<html lang>` and no direction: put `dir="rtl"` on an element around the place |

[`../served.test.mjs`](../served.test.mjs) holds all of it in three engines, under the policy that `forma-server` sends:
scripts off, scripts on, a reload, Back and Forward, a second tab that is older than the list, each way a page refuses
what the server wrote, a late script, an agent that does not answer, an answer that breaks off, words typed while one is
under way, a page that is loaded in the middle of a run, a page whose thread does not come, a question that is open, an approval
that comes a second time, and a second person on the same browser. It runs the tests of the server too.
`node e2e/agent-ui/served-page/measure.mjs` measures what the served list buys, for
[SSR.md](../../../docs/design/agent-ui/SSR.md) section 8.
