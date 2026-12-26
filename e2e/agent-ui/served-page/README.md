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
| [`src/list.tsx`](src/list.tsx) | The page. One line is for the surface: `<div data-forma-place="list"></div>`, an empty element outside every island |
| [`src/assistant.ts`](src/assistant.ts) | The script of the page: one call, [`conversation`](../../../packages/a2ui/README.md#a-conversation-in-one-call), with where the surfaces stand and where the person is told |
| [`server/src/main.rs`](server/src/main.rs) | The application: its state, [one trait](../../../crates/forma-a2ui/README.md#a-conversation-in-one-trait), the handler of its page with one call for the surfaces, and what is made before the server listens |
| [`server/src/agent.rs`](server/src/agent.rs) | The surface, and what the scripted agent does |
| [`server/src/visitor.rs`](server/src/visitor.rs) | A stand-in for your sign-in |

The page script is 17 lines of code beside its marks for tests, and the conversation in `main.rs` is 60. Before the
conversation was one call and one trait they were 136 and about 280.

## What to know before you copy it

What is not here is held by the two halves of the conversation, and
[their README](../../../crates/forma-a2ui/README.md#a-conversation-in-one-trait) says how: a second tab, a reload in the
middle of an answer, a question that waits, a person who signs in where somebody else left a page open, words typed
while the agent answers, a stored list of another release. These are yours to decide:

| | |
|---|---|
| The crates and the packages | All from one commit, `forma-server` and `@getforma/build` too: the released ones do not have what this needs. The README of [`forma-a2ui`](../../../crates/forma-a2ui/README.md#a-conversation-in-one-trait) has the lines for Cargo, and that of [`@getforma/a2ui`](../../../packages/a2ui/README.md#use-it-before-the-first-release) those for npm |
| Who may load it | Here anybody, and each new visitor is a saved thread: some 4 KB that nothing takes away for a day. Serve a surface to a person whom your sign-in knows, or keep such threads where they expire. The sign-in is yours: the conversation asks it who somebody is, and makes the thread of that |
| Where the page is | `Setup` takes your public origin and the path of the page, from your own configuration and never from a request. A picture with a relative address is held to them |
| What a thread remembers | Here the list, which is one person's. A list that others see too is in your database: the state is `()` then, and `screen` reads the database |
| How much the agent stores | 500 rows of 200 characters, which is this agent's own rule. No page sends the list, so no visitor decides its size, and a list that is larger than a page reads is refused when it is shown |
| A script needs an island, and the bytes of the route | A page of a build with `ssr` gets a script only if it has an island. This one has the form for what a person says, whose button is sent disabled and works when its island does. Core is then about 31,000 bytes gzip on the route, over the 28,420 of a page, so `build.mjs` allows it for this route. The agent UI code is about 59,600 of 68,500, because `build.mjs` has `codeSplitting: true`: what few pages need is a file of its own, which the page asks for when it needs it |
| The picture, and a language that is written from the right | The description of a picture is not in the first HTML: the page writes it when it has taken over, so what it says has to stand in a text too, if it matters. The server writes `<html lang>` and no direction: put `dir="rtl"` on an element around the place |

[`../served.test.mjs`](../served.test.mjs) holds all of it in Chromium, under the policy that `forma-server` sends:
scripts off, scripts on, a reload, Back and Forward, a second tab that is older than the list, each way a page refuses
what the server wrote, a late script, an agent that does not answer, an answer that breaks off, words typed while one is
under way, a page that is loaded in the middle of a run, a page whose thread does not come, a question that is open, an approval
that comes a second time, and a second person on the same browser. It runs the tests of the server too.
`node e2e/agent-ui/served-page/measure.mjs` measures what the served list buys, for
[SSR.md](../../../docs/design/agent-ui/SSR.md) section 8.
