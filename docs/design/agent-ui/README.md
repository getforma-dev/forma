# Agent UI: A2UI 1.0 and AG-UI 1.0 as a native part of the Forma Stack

This is the design record for five optional packages: `@getforma/ag-ui`, `@getforma/a2ui`, `@getforma/a2ui-data`, `forma-ag-ui` and `forma-a2ui`. The plan had four, and Forma Data came later (D54 in [ARCHITECTURE.md](ARCHITECTURE.md)): the decisions below say "four" where they were taken before that.
They are experimental and unpublished, on their own 0.x line ([repository layout](../../REPOSITORY-LAYOUT.md)). The coordinated release set is unchanged. In published code this work changes six packages. `@getforma/build`: the size allowance, the options `isolated` on an entry and `catalogs`, scripts for a page without an island (FORMA-617), the entry `@getforma/build/catalogs`, new codes, where the early warnings of a route with agent UI code begin (FORMA-527, FORMA-626), and no `Budget exceeded` while it watches. `@getforma/compiler`: the texts of BUILD-611, BUILD-819 and BUILD-827, and whether a page has a place. `@getforma/cli`: the command `forma catalog`, the tool `catalog_diff`, which its MCP server lists for every application, and `forma check`, which reads `isolated` and `catalogs`. `@getforma/create-app`: the crate name in the manifests of its templates, which Cargo now takes before a scaffold replaces it (FORMA-612). `forma-ir`: a walk of components that are arranged at request time, readers of a module's markup, two escapers (FORMA-509), and the pieces of a text that its caller has read, `Component::written` (FORMA-622). `forma-server`: a place in a page, the language of the document and the error `RENDER-106` (FORMA-512), its direction (FORMA-596), and `PolicyExtensions::media_src` (FORMA-489). A build and a page that use none of them are what they were before.

AG-UI is the event stream between an agent and a page, over HTTP and server-sent events. A2UI is the description of a screen that travels on it.
With both, a Forma app can show a screen that an agent composed from the app's own components, and any agent or client that speaks the standards can connect to it.

| Document | Holds |
|---|---|
| This file | The charter, the five deliverables, one request step by step, the three trust boundaries, and the decisions AU-1 to AU-17 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | The building contract: modules, exports, dependency directions, the byte plan |
| [DEFINITION.md](DEFINITION.md) | How a component and a catalog are declared once, three ways compared, and everything that is generated from the declaration (FORMA-487) |
| [PROFILE.md](PROFILE.md), [`profile.json`](profile.json) | What Forma does with each feature of the two standards, as a document and as data (FORMA-457) |
| [CONFORMANCE.md](CONFORMANCE.md), [`conformance.json`](conformance.json) | Every upstream test suite, who runs it, and the answer for each case (FORMA-455) |
| [BRIDGE.md](BRIDGE.md) | How every A2UI message travels inside AG-UI, in both directions (FORMA-461) |
| [SECURITY.md](SECURITY.md) | The threat model, the requirements AS-n and every cap, each tied to a test (FORMA-460) |
| [BUDGETS.md](BUDGETS.md) | What a page may cost: bytes, writes, memory and logs, each with its number today, where it is held, and what to do when a change is over it (FORMA-533) |
| [A11Y-CHECK.md](A11Y-CHECK.md) | What a person listens for with a screen reader, step by step, in twenty minutes (FORMA-495) |
| [SSR.md](SSR.md) | What the first HTML of a surface holds, how the page takes it over, and what FORMA-508 to FORMA-513 build (FORMA-507) |
| [GATEWAY.md](GATEWAY.md) | How a remote agent joins an application through its own server: one run step by step, who holds the thread, what the agent may ask for and learn, and the tickets that would build it (FORMA-521) |
| [DATA-CATALOG.md](DATA-CATALOG.md) | Forma Data, a second catalog of Forma's own in `@getforma/a2ui-data`: figures, tables and two charts, the one shape of data they bind to, and what the first HTML holds of them. `Table` and `Figure` are built (FORMA-604), and section 10 says what the build changed. A model with two catalogs is built too (FORMA-605). The charts are next (FORMA-606, FORMA-607) |
| [UPSTREAM.md](UPSTREAM.md) | The runbook for an upstream update: the weekly report, the commands, what needs a person (FORMA-538) |
| [acceptance-matrix.md](acceptance-matrix.md) | Each rule of the standards we adopt, traced to a test and a ticket (FORMA-456) |

Sources. The two standards are vendored, pinned by commit and checksummed, under `spec/vendor/a2ui/` and `spec/vendor/ag-ui/` (FORMA-454); a claim about a standard cites a file there.
A claim about the proof comes from its write-up on the reference dashboard. That write-up is not public yet (FORMA-452), so a reader cannot check those numbers today. The proof is a subset: section 2 says what it did not show.

## 1. Charter

**Standards at the edges, Forma in the middle.**

1. **We implement the wire formats ourselves.** Both specifications are at 1.0. We ship no vendor SDK (AU-1).
2. **We mould by profile, not by fork.** Every difference from upstream is one row in a document and one entry in a data file, and each feature we build names the Forma use that needs it (AU-3).
3. **We follow upstream by machine.** Pinned specifications, generated types, upstream's own test suites, and a scheduled report of what changed (AU-7).
4. **The server is the trust anchor.** Model output is data. What a browser sends back is untrusted. A page draws only from the catalogs it was built with (AU-5, AU-11).
5. **A surface is drawn on the server first.** The same catalog components render as HTML and are adopted in the browser (AU-12).

| Always | Never |
|---|---|
| Valid A2UI 1.0 and AG-UI 1.0 on the wire | A vendor SDK in a published dependency graph |
| Strings from an agent written as text nodes | An HTML sink, a new Trusted Types policy name, or a looser Content Security Policy |
| Validation on both sides | Trust in a history, state or tool list the browser sent |
| A named test for each security requirement | A component that is not in the page's own catalogs |
| A profile entry, with a Forma use or a reason, for every feature and every skipped conformance case | An edit to a vendored file |

In scope: the five deliverables, the profile, conformance against upstream's suites, catalogs declared once, server rendering, a kit for models, approvals and page tools, an inspector, a testing kit and documentation.
Out of scope: protocol versions before 1.0, components outside a page's own catalogs, the A2A and protobuf bindings, a WebSocket transport, and features with no Forma use yet, which wait as Later in the profile.

## 2. What the proof showed, and what it did not

The proof ran the reference dashboard end to end on both standards with Forma's own code (FORMA-452).

| Shown | Not shown |
|---|---|
| The dashboard's eight views as an A2UI catalog, drawn by a renderer on `@getforma/core` | The other 12 of the 18 standard components |
| Its stream as AG-UI 1.0 events from Axum, accepted by the official client | Message validation, functions, approvals, tool calls, chunks |
| A change to one panel sent and applied without redrawing the others | Size and speed at equal features |
| No change to the Content Security Policy or to Trusted Types | Server rendering of a surface |
| 125 of 205 A2UI conformance cases and 36 of 68 AG-UI streams pass. The rest are skipped, and none fails | A model in the loop: the proof used rules only |

So the proof is a starting shape, not a result. Gate G3 measures again, like for like (AU-13, AU-17).

## 3. The five deliverables

| Deliverable | What it is | Entries or features | Depends on |
|---|---|---|---|
| `@getforma/ag-ui` | The stream reader for the browser: pipeline, run store, event families | `.`, `./forma`, `./testing` | Nothing. Only `./forma` needs `@getforma/core` |
| `@getforma/a2ui` | The engine and the renderer, with all 18 components of the Basic Catalog | `.`, `./engine`, `./basic`, `./basic.css`, `./ag-ui`, `./approvals`, `./adopt`, `./conversation`, `./views.json`, `./define`, `./build`, `./inspector`, `./testing` | `@getforma/core` as a peer. `./conversation` needs `@getforma/ag-ui` |
| `@getforma/a2ui-data` | Forma Data, a second catalog: `Table` and `Figure`, for data that the application placed | `.`, `./data.css`, `./views.json`, `./catalog.json` | `@getforma/a2ui` and `@getforma/core` as peers |
| `forma-ag-ui` | The Rust producer, the request handling and the thread store | `axum`, `testing` | serde |
| `forma-a2ui` | Rust types, the catalog, validation before sending, the builder and differ, the bridge to `forma-ag-ui`, the model kit and server rendering | `agui`, `agent`, `build`, `conversation`, `eval`, `ssr`, `server`, `testing` | serde; `forma-ir` behind `ssr`; `forma-server` behind `server` and `conversation` |

The Rust side is not a second engine. It validates and builds what our own server sends, and renders it as HTML for the first response. It does not process incoming surfaces.

```
  rules or a model ──┐
                     │   forma-ag-ui (Rust)           forma-a2ui (Rust)
  a remote agent ───▶│   run builder and guard   ◀──  catalog, validator,
  (later, through    │   request trust policy         builder and differ,
   a gateway)        │   thread store                 server rendering, model kit
                     └───────────────┬───────────────────────────────────
                                     │  AG-UI 1.0 over HTTP and SSE, same origin,
                                     │  carrying A2UI 1.0 messages
                     ┌───────────────▼───────────────────────────────────
  the browser        │   @getforma/ag-ui              @getforma/a2ui
                     │   reader and pipeline    ──▶   engine, validation, functions,
                     │   state, tools, resume         renderer, 18 components, adoption
                     └───────────────────────────────────────────────────
```

## 4. One request, step by step

| # | What happens | Done by |
|---|---|---|
| 1 | The page sends a run request. It names the catalogs the page was built with, and what the page already shows if that can be trusted | `createAgUiClient().run`, with the bridge's `input()` |
| 2 | The server reads the request tolerantly, rebuilds the conversation from its own store, and applies the trust policy to everything else in the request | `parse_input`, `ThreadStore`, `TrustPolicy` |
| 3 | Rules or a model produce a surface. The server validates it against the catalog and the surface's current state | `Surface`, `Validator::check` |
| 4 | The server streams run events. The surface travels in an activity event: a full paint, or only what changed | `Run`, `diff`, the `agui` feature |
| 5 | The reader frames, bounds and enforces the stream, checks its order, and hands the surface's messages to the engine | The pipeline of `@getforma/ag-ui`, then the bridge's `hooks` |
| 6 | The engine validates each message against a candidate, then applies it whole or refuses it | `MessageProcessor.processMessages` |
| 7 | The renderer updates only the nodes bound to what changed | The renderer kernel |
| 8 | A press becomes a named action and goes back with the next request. The server accepts it only if it issued that action for that surface | `RenderContext.action`, the bridge, `decode_action` |

A run that does not finish makes the next request a full paint. The page keeps one fact, whether its screen can still be trusted to be what the server last painted, and any error, cut stream or stop takes that trust away ([BRIDGE.md](BRIDGE.md) 2.7).
AG-UI has no channel from the page to the agent during a run, so everything the page says travels in the next request ([BRIDGE.md](BRIDGE.md) section 3).

## 5. Three trust boundaries

| | Boundary | What crosses | Rule at the boundary | Enforced by |
|---|---|---|---|---|
| B1 | Model or remote agent to server | Surfaces, text, tool calls | Validated against the server's own catalogs, and repaired, before anything is sent | `forma-a2ui`. Later, the gateway |
| B2 | Server to browser | AG-UI events carrying A2UI messages | Bounded, ordered, validated again, applied whole or not at all, written as text nodes | `@getforma/ag-ui`, `@getforma/a2ui`, and the browser's own policies as a second line |
| B3 | Browser to server | The run request: messages, state, tools, context, forwarded properties, actions, tool results | Nothing is believed without the server's own record. A thread id is not an authorization | `forma-ag-ui`, `forma-a2ui` |

B2 is checked even though our own server wrote the stream: the page cannot tell our server from a gateway that passes on a remote agent, and a mistake at B1 must not become script at B2.
Authentication is outside both standards and stays the application's. The requirements at each boundary, with their tests, are in [SECURITY.md](SECURITY.md).

## 6. Gates

| Gate | Passes when | Ticket |
|---|---|---|
| G1 | The reader passes every official AG-UI stream that the profile does not set aside | FORMA-474 |
| G2 | Every upstream suite that tests the engine runs, and each skipped case is named in the profile | FORMA-485 |
| G3 | A like-for-like measurement against the official renderer says continue (AU-13). **Passed on 2026-12-24**: smaller, and better on all four timings in each of six rounds ([`bench/agent-ui`](../../../bench/agent-ui/README.md)) | FORMA-499 |
| G4 | The reference dashboard's catalog is one declaration | FORMA-505 |
| G5 | The server and the browser produce the same DOM for a surface. **Passed on 2026-12-25**: no difference in the surfaces of [CONFORMANCE.md](CONFORMANCE.md#gate-g5) but what [SSR.md](SSR.md) leaves to the page | FORMA-513 |
| G6 | Surfaces generated by a model meet the evaluation bar. **Passed on 2026-12-25**: of 200 recorded runs, 197 first answers are valid, all are after the repairs, 199 show what their request is owed, and no model takes longer than before the tool was flat ([`evals/agent-ui`](../../../evals/agent-ui/README.md)) | FORMA-515, FORMA-602 |
| G7 | A reader who starts cold reaches a working surface from the documentation | FORMA-529 |
| G8 | The stable release is decided (AU-9) | FORMA-542 |

## 7. Decisions

Each decision has its reason and what it costs if it is wrong. A change to one is a new entry here, not an edit.

### AU-1. Standards at the edges, Forma in the middle

- **Decision.** We implement the wire formats ourselves and ship no vendor SDK.
- **Why.** The two specifications are versioned at 1.0 and vendored. The official packages around them are separate software with their own release pace, and the official web renderer brings a rendering library, a validation library and signals libraries of its own into the page (the dependencies of [`@a2ui/lit`](https://github.com/a2ui-project/a2ui/blob/c2e13e5a6018f0a4305a808212bcfe155e8262e0/typescript/renderers/lit/package.json) and [`@a2ui/web_core`](https://github.com/a2ui-project/a2ui/blob/c2e13e5a6018f0a4305a808212bcfe155e8262e0/typescript/core/web_core/package.json) at the pinned commit).
- **Cost if wrong.** We maintain our own implementations. The fallback is to host upstream's core behind our surface, which is the stop branch of G3 (FORMA-499).

### AU-2. Additions travel only in the standards' extension points

- **Decision.** Everything Forma adds travels in an extension point, under a name that starts with `forma` or `dev_getforma_`, with a version.
- **Why.** A standard peer must be able to ignore everything we add and still work.
- **Cost if wrong.** An addition that needs a field the standards do not offer is redesigned, or proposed upstream (AU-16).

### AU-3. A profile, as data

- **Decision.** Each upstream feature has one status: adopt, adapt, later, decline or Forma addition. Each row names the Forma use it serves. The profile is a data file, and it drives the conformance skip lists.
- **Why.** "We follow the standard, except where it does not suit us" stays true only if the exceptions are visible and checked. Nothing is built without a use.
- **Cost if wrong.** The upkeep of one file.

### AU-4. Protocol 1.x only, for both standards

- **Decision.** No A2UI before 1.0, and no shims for AG-UI peers older than 1.0.
- **Why.** A2UI has had four wire versions: upstream's own engine names 0.8, 0.9, 0.9.1 and 1.0 (`a2ui_core.blueprint.md`, `ProtocolVersion`). AG-UI 1.0 retires its older shapes and lets an implementation remove their translation once they expire (`basic/versioning.mdx`, "Retired shapes"). Until then it recommends the translation. We decline it: see the profile.
- **Cost if wrong.** A peer that speaks only an older version cannot connect. A named integration with one reopens this.

### AU-5. A page draws only from catalogs it was built with

- **Decision.** The page's catalogs are fixed at build time. It may describe them to an agent in band. Our server builds only from catalogs it was compiled with.
- **Why.** The list of components is the safety boundary (AS-2).
- **Cost if wrong.** An agent cannot bring its own components. That is the intent.

### AU-6. Validation on both sides, set rule by rule

- **Decision.** The browser validates before it applies and the server before it sends. Each rule is a setting: strict where safety needs it, tolerant of children that arrive late and of newer peers. Our own server's output is strict on every rule.
- **Why.** Models and remote agents are untrusted. But one strict switch refuses what streaming needs: upstream's own text says strict validation on every message breaks references to components that arrive in a later message (`a2ui_core.blueprint.md`, "Graph Validation Runs Before Mutation, Against a Candidate Graph").
- **Cost if wrong.** Bytes and time in the page, measured at G3.

### AU-7. Vendored specifications, generated types, a scheduled report

- **Decision.** The specifications and suites are vendored at pinned commits and never edited. Types and tables are generated from the official schemas. A scheduled job reports what changed upstream.
- **Why.** Following upstream has to be routine, not an event.
- **Cost if wrong.** The upkeep of the generator.

### AU-8. Four optional packages; core is not changed for them

- **Decision.** The work ships as four optional packages. `@getforma/core` changes only if a recorded finding requires it (FORMA-453).
- **Why.** Core's size and export list are pinned, and a site that uses neither standard must be unaffected.
- **Cost if wrong.** Some workarounds stay in the renderer until a core fix lands (FORMA-541).

### AU-9. An experimental line first

- **Decision.** The four packages release on an experimental 0.x line. The stable release is a separate decision, taken when every gate has passed (FORMA-542).
- **Why.** The standards and our profile will move in the first months.
- **Cost if wrong.** Two version lines to explain.

### AU-10. The security posture is unchanged

- **Decision.** Connections stay same-origin, the Trusted Types list stays as it is, and the packages contain no HTML sink. A remote agent is reached through a gateway on the server.
- **Why.** These policies are why agent output is safe on a Forma page ([Trusted Types](../../TRUSTED-TYPES.md), AS-9).
- **Cost if wrong.** A gateway to design and build (FORMA-521).

### AU-11. The server is the trust anchor

- **Decision.** The server keeps its own history and believes nothing in a request without its own record. A thread id is not an authorization.
- **Why.** Both standards leave input trust to the implementer, and a request that carries history, state and tools is the main route for injection (AS-4).
- **Cost if wrong.** More state on the server.

### AU-12. Server rendering is a first-class goal

- **Decision.** A surface is rendered as HTML on the server and adopted in the browser. How components are written follows the spike (FORMA-463).
- **Why.** A screen an agent composed should arrive drawn, like any other Forma page, and a fixed catalog of compiled components makes that possible without sending markup.
- **Cost if wrong.** If the spike fails, server rendering stays a design and the components use the simpler style.

### AU-13. Continue or stop at G3

- **Decision.** At G3 the renderer is measured like for like against the official Lit renderer, by a rule and a byte ceiling fixed beforehand. Work that a stop would waste depends on G3.
- **Why.** The proof compared a subset with a whole.
- **Cost if wrong.** If we stop, the stream reader, the Rust crates and the catalog toolchain remain useful. The browser engine and the renderer are what change course.

### AU-14. Declare once

- **Decision.** One declaration of a component is the source for its types, its validation table, the catalog document, the instructions for a model and the Rust builders. The definition API is chosen before any component is written (FORMA-487).
- **Why.** In the proof, three hand-written copies of the catalog needed a test to hold them together.
- **Cost if wrong.** A small API to maintain.

### AU-15. Adoption belongs to each application

- **Decision.** Applications built on Forma move to the standard path. A product that has its own typed app definition keeps it, and its owners decide where the standards sit beside it.
- **Why.** The contract of an application belongs to that application.
- **Cost if wrong.** Slower reach into such products. That is the intent.

### AU-16. Additions are proposed upstream

- **Decision.** An addition that proves useful is proposed upstream, tied to the discussion upstream already has. We never fork specification text or edit a vendored file.
- **Why.** A private dialect is how compatibility dies.
- **Cost if wrong.** Some additions wait on upstream.

### AU-17. Public numbers come only from the like-for-like measurement

- **Decision.** A number is published only from the G3 measurement, with its method. We say nothing about being first.
- **Why.** A claim that does not survive scrutiny costs more than it earns.
- **Cost if wrong.** Nothing to announce before G3.
- **Not covered.** The proof's own counts in section 2 and the byte plan in [ARCHITECTURE.md](ARCHITECTURE.md) are working figures. They compare Forma with nothing.
