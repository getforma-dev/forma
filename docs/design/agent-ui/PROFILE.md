# The Forma profile of A2UI 1.0 and AG-UI 1.0

A2UI describes a screen that an agent composed. AG-UI is the event stream it travels on.
This profile lists what Forma does with each part of the two standards, so that "we follow the standard, except where it does not suit us" stays true, small and checkable.

[`profile.json`](profile.json) is the source. The feature tables and the additions table below are generated from it.
[`CONFORMANCE.md`](CONFORMANCE.md) covers the other half: every upstream test suite, who runs it, and how many cases must pass.

## Status

| Status | Meaning |
|---|---|
| **Adopt** | Implemented as the standard says, and tested by upstream's own cases. |
| **Adapt** | Implemented, with a Forma rule on top. The rule is never looser than the specification. |
| **Later** | No Forma use needs it yet. On the wire it is tolerated, not refused. It has a ticket and an event that reopens it. |
| **Decline** | Not implemented. The entry gives the reason and the event that would reopen it. |
| **Forma addition** | Ours. It travels in an extension point and has a version. |

Four rules hold the profile together.

1. **On the wire we are standard.** Anything we send is valid A2UI 1.0 or AG-UI 1.0.
2. **No use, no build.** Each feature we implement names the use that needs it: the reference dashboard ("the dashboard" below), approvals and page tools, progress reports from a platform, a card that a platform shows for an app, or conformance for upstream's list of renderers. A remote agent becomes a use when one is named.
3. **Our additions live in the standards' extension points**, under names that start with `forma` or `dev_getforma_`. A standard peer ignores them and still works.
4. **A skipped conformance case needs a profile entry.** A test fails otherwise.

## A2UI 1.0

<!-- generated: a2ui -->
| Feature | Status | Forma use | Rule, or reason and what reopens it | Ticket |
|---|---|---|---|---|
| Surfaces: create, update components, update data, delete | **Adopt** | The dashboard |  | FORMA-476, FORMA-486 |
| The flat component list, ids, child lists and templates | **Adopt** | The dashboard | Children are matched by position, as the standard defines | FORMA-476, FORMA-490 |
| The data model and bindings by JSON Pointer | **Adopt** | The dashboard |  | FORMA-476 |
| Inputs that write back to the data model | **Adopt** | Approvals |  | FORMA-491, FORMA-492 |
| Actions and error reports to the agent | **Adopt** | The dashboard | Our own server accepts only an action it issued for that surface. The browser engine does not restrict action names. | FORMA-476, FORMA-483 |
| Functions and expressions (the 15 standard functions) | **Adapt** | Approvals, the dashboard | Formatters use the page's locale. An evaluation budget applies. `openUrl` runs inside a user gesture and takes a complete http or https address, an e-mail or a phone number: see "Addresses". `regex` applies the safety check of A2UI `c2e13e5a`, with the work budget of upstream's own package. Syntax that the text allows and that package refuses, such as `[^]` and `\ud83d\ude00`, is matched. | FORMA-478, FORMA-556, FORMA-573 |
| Checks on inputs and their results | **Adopt** | Approvals |  | FORMA-478, FORMA-492 |
| Message validation | **Adapt** | Everything we draw or send | Set rule by rule: see "Validation, rule by rule" | FORMA-477, FORMA-554, FORMA-482, FORMA-555 |
| The capabilities report, the returned data model and catalog agreement | **Adopt** | A platform card | A catalog's id is an address that carries its version. A published catalog never changes: any other content, a better sentence included, gets a new id. A page lists the ids it was built with, preferred first. The server draws with the first one it also has, and keeps serving an older id for a window its application states. If it has none, the run fails with `CATALOG_NOT_FOUND`. | FORMA-479, FORMA-503 |
| The page describes its catalogs to the agent in band | **Adopt** | A platform card, the dashboard with a model | Only the catalogs the page was built with | FORMA-479 |
| A server accepts a catalog that a foreign renderer describes | **Decline** |  | Our server builds only from catalogs it was compiled with, so it never reads a catalog document from a request. Reopens: A named integration whose components our server cannot know in advance. |  |
| Custom catalogs as JSON Schema | **Adopt** | The dashboard, a platform card | Declared once, generated | FORMA-482, FORMA-488 |
| The Basic Catalog, 18 components | **Adopt** | Approvals, a platform card; all 18 for the upstream listing |  | FORMA-489, FORMA-490, FORMA-491, FORMA-492 |
| Accessibility settings | **Adopt** | Everything we draw | Target: WCAG 2.2 level AA | FORMA-495 |
| Styling through `--a2ui-*` properties and the host classes | **Adapt** | Everything we draw | Defaults come from Forma's tokens. No theme is read from a message. | FORMA-496 |
| Rich text in Text | **Adapt** | Everything we draw | The small part of Markdown that a model writes in a Text is drawn, as DOM nodes and in the first HTML of a server. The Basic Catalog of 1.0 has no setting for a heading, and in the recordings of gate G6 the two larger models wrote such signs in 51 of 75 answers for it. A page that wants a text as it is written names `plainText`. Never an HTML string. | FORMA-489, FORMA-622 |
| Media and image addresses | **Adapt** | Everything we draw | http, https, or a relative path on the same host, under the page's policy: see "Addresses" | FORMA-489 |
| An update to a field the person is editing | **Adapt** | Approvals | Applied when they leave the field, unless they typed after their last action on the surface: then their words are written again. Typing is never overwritten | FORMA-492 |
| Metadata and extensions | **Adopt** | Every Forma addition | Forma's keys start with `dev_getforma_`. Unknown keys are kept and ignored. | FORMA-480 |
| The batch wrapper, the older catalog key and catalog version checks | **Adopt** | The upstream listing | Small, and the 1.0 suites require them of every renderer | FORMA-480, FORMA-498 |
| Components that arrive late, are unknown or form a cycle | **Adopt** | The dashboard with a model |  | FORMA-497 |
| The AG-UI binding | **Adopt** | All of them | Written as our own contract | FORMA-461, FORMA-484 |
| Direct JSON from a model | **Adopt** | The dashboard with a model | Asked for as a typed tool call, then validated and repaired on the server | FORMA-514, FORMA-516 |
| Direct JSON as tagged text in a reply | **Later** |  | The suites parse a model's prose: tags around JSON, and repair of text that is almost JSON. Our model kit asks for a typed tool call, whose arguments arrive as JSON. Reopens: FORMA-514 chooses text replies for a provider without tool calls, or FORMA-516 streams from text. | FORMA-514 |
| The compact Express format | **Later** |  | Decided with our own numbers in `evals/agent-ui`: not built. On our screens it would save about 49 % of the output tokens against the answers as models write them now, and 39 % against the same JSON without a blank, by an estimate from 30 answers, 28 of them of the smallest model. The input is saved already, because our instructions are signatures. It is a second language to compile, to stream and to repair, and how reliably a model writes it is not measured. Reopens: An application waits on output: its screens take more than about 3,000 output tokens at the median with its data placed. Or a model that an application must use gives fewer than 95 % valid first answers in JSON. | FORMA-515 |
| The address policy upstream is still drafting | **Later** |  | It is an upstream proposal with its own policy object, host lists and rewriting. No upstream core harness runs the suite yet. Ours is fixed: see "Addresses". Reopens: Upstream adopts the proposal (#4045). | FORMA-478 |
| Function calls between renderer and agent | **Later** |  | No Forma use needs them. A call to a function the page does not have is reported as an error. Reopens: A named use. | FORMA-523 |
| The MCP binding | **Later** |  | No host is named. Reopens: A named host and a named use. | FORMA-524 |
| Protocol versions before 1.0 | **Decline** |  | Forma speaks 1.x only. A second dialect would touch every rule of the engine. Reopens: A named integration needs 0.9.1. |  |
| Upstream's catalog objects: adding one at run time, serializing, deriving, flattening | **Decline** |  | They are methods of upstream's SDK. Our catalogs are fixed when an app is built, and the published document is the source, so there is nothing to write back. Reopens: An app needs a catalog that is not known when it is built. |  |
| A list of supported catalogs on one surface | **Decline** |  | No 1.0 message carries such a list. A catalog built for another version is refused when a component or a call names it, and other cases test that. Reopens: A message gains the list. |  |
| The other catalogs upstream publishes (Foundation, MCP, VegaChart, Minimal) | **Decline** |  | We vendor and support the Basic Catalog only. Reopens: A Forma app needs one of them. |  |
| Schemas generated from an SDK's own models | **Decline** |  | Ours go the other way: types and validators are generated from the published schemas, so there is no second schema to compare. Reopens: We ever write a type by hand that the schemas define. |  |
| Upstream's tree of node objects | **Decline** |  | The cases count callbacks on node objects. Forma resolves inside the renderer, on signals, and has no such objects. 26 of the 34 cases also run on a 0.9.1 catalog. The coercion rules only this suite states have our own 1.0 tests: see CONFORMANCE.md. Reopens: A second renderer needs a tree it can draw from. |  |
| Lit's universal custom elements | **Decline** |  | They exist to share components between Lit, React and Angular. Forma draws with its own renderer. Reopens: A Forma page has to host a component that exists only as an upstream element. |  |
| What a page does, asked of our server | **Decline** |  | The Rust crate checks what we send. It has no reports to make, no settings per call and no batch wrapper to read. It always refuses an unknown component or function, and accepts a component an earlier message left behind, because the protocol has no message that deletes one. Reopens: The gateway (FORMA-521) needs one of them to read a remote agent. |  |
| A surface that one agent creates and another updates | **Decline** |  | Our server updates only the surfaces it created, so it always knows their catalog and their tree. Reopens: Two agents share one surface behind the gateway (FORMA-521). |  |
| Upstream's agent SDK: providers, pruning, prompts, skills, builders, macros, request facade | **Decline** |  | The suites test the SDK's own classes and prompt text, not what travels on the wire. Our model kit (FORMA-514) has its own tests. Reopens: We publish an agent SDK that claims to match it. |  |
| The A2A binding | **Decline** |  | Forma has no A2A surface. Reopens: A named need. |  |
| The bridge to Google's Agent Development Kit | **Decline** |  | It is glue for one Python framework. Reopens: Never expected: an ADK agent reaches Forma through AG-UI. |  |
<!-- end: a2ui -->

### Validation, rule by rule

Upstream's engine has a strict mode, a permissive default and settings per rule. Ours has the same settings, so every conformance case runs with the rules it was written for. [`CONFORMANCE.md`](CONFORMANCE.md#rules-for-a-case-with-no-mark) says which those are.

What Forma chooses is the default a Forma app gets.

| What arrives | Forma's default: the browser engine, and a gateway reading a remote agent | With upstream's permissive settings | Our own server, before sending |
|---|---|---|---|
| A message that breaks the protocol's schema | Refused | As upstream | Never sent |
| A component type that is not in the surface's catalogs | The message is refused | The unknown-component fallback is drawn, with a diagnostic | Never sent |
| A setting that the catalog does not give a component it knows | The message is refused | Refused | Never sent |
| A call to a function that its catalog does not declare | The message is refused. A call inside a `${...}` template is checked when it runs: the binding is null and `EXPRESSION_ERROR` is reported | Accepted, and reported as an error when it runs | Never sent |
| A cycle among components | The message is refused whole | The cyclic fallback is drawn, with a diagnostic | Never sent |
| Duplicate ids in one message | Refused | As upstream | Never sent |
| A child that has not arrived, or a component not yet reachable from the root | Accepted while the run is open. Reported if still unresolved when the run ends | Accepted | Allowed during a run. An error if unresolved at its end |
| A component that a later message left behind, unreachable | Accepted | Accepted | Allowed. The protocol has no message that deletes one component |
| Depth or size beyond the caps | Refused, with any settings | Refused | Never sent |
| An unknown message kind, or an unknown property on a known message | Ignored with a warning, so a newer 1.x peer still works as long as its messages say `1.0` | As upstream | Not applicable |

The unit is one message: it is applied whole or not at all. A refused message does not undo the others of its batch.

The last row is a setting of its own. With upstream's strict rules an unknown property is refused, and the strict cases test that. A key beside `extensions` in a message's `metadata` is refused with any settings, as upstream's case `test_v10_create_surface_metadata_only_holds_extensions` asks: `extensions` is the place for what a peer does not know.

A comparison with upstream's own validator, used as a development tool, runs over 27,000 messages, whole and with one thing changed (FORMA-554, [the corpus](../../../spec/agent-ui/corpus/validation/README.md)). With our strict settings we refuse everything that its strict mode refuses. With our default and with the permissive settings we refuse everything that its permissive mode refuses, with one exception: the last row. Upstream refuses an unknown property there and drops only the older `theme`; we ignore every one, with a warning.

We refuse more than upstream's validator does. These are all the reasons:

| What only we refuse | Why |
|---|---|
| What the published schemas refuse and upstream's validator takes, such as a binding with a second property | The first row: the schemas are the standard |
| A static `@index` call in a component that is reached outside a list template | `a2ui_protocol.md`, "`@index` scope restriction", asks for it |
| A `@path` or a `@call` where the catalog asks for an object of settings and has no binding, such as a whole `context` of an event | An open object lets the key through as one more name. Then the settings that were checked would give way to data that was not |
| A prototype key in a path, in the data or as an id | AS-18 |

### Addresses

The [Basic Catalog guide](../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/basic_catalog_implementation_guide.md) says which addresses `openUrl` and the media components may use. It calls its rules a target while upstream's own address policy is a draft (#4045). We apply them now, and accept less.

| Address | `openUrl` | Media and images |
|---|---|---|
| `http://host` or `https://host` | Accepted | Accepted, under the page's policy |
| A relative path on the same host | Refused | Accepted, under the page's policy |
| `//host`, `https:host`, or an address with a user name | Refused | Refused |
| Whitespace, a control, format or other invisible character, or a backslash anywhere but in the fields of an e-mail | Refused, never trimmed | Refused, never trimmed |
| A complete address that a browser cannot read, such as `https://host:99999/` | Refused | Refused |
| `mailto:` with plain recipients or none, and with a `subject` and a `body` or without | Accepted, and its fields are written anew: see below | Refused |
| `tel:` with digits, and with nothing else but a plus before them and `(`, `)`, `.` and `-` | Accepted | Refused |
| Any other `mailto:` or `tel:` | Refused. The guide accepts them | Refused |
| `data:` | Refused | Refused. The guide accepts most image, audio and video types |
| Any other scheme | Refused | Refused |

An address is used as it is written or not at all. **An e-mail is the one exception.** Only the browser reads a web address, and a phone number holds nothing but digits and what separates them. A `mailto:` address goes on to a mail program, and on its way it may pass a script, a shell and a list with separators of its own. Each of them has read a quote, a comma or a control character as the start of another field, such as a file to add ([CVE-2022-4055](https://nvd.nist.gov/vuln/detail/CVE-2022-4055) is about this kind of fault). To refuse those characters one by one would miss the next one, and would refuse `?subject=Hello, Priya` too. So the page reads the fields and writes them itself:

| Part | Rule |
|---|---|
| Recipients | None, or some with a comma between them. Each is letters and digits of any script, `.`, `_`, `+` and `-`, then `@`, then a host of letters, digits, `.` and `-`. Anything else refuses the address, a percent sign, a quote and a blank too. They are opened as they are written |
| Fields | `subject` and `body`, each once at the most, in capitals or not. Any other refuses the address: `attach`, and `to`, `cc` and `bcc` too |
| The text of a field | It is decoded. Raw or encoded, any character may stand in it but a control character and half of a surrogate pair. A line break may stand in `body`. A `+` is a plus sign. A text that cannot be decoded refuses the address, so a percent sign is written `%25`, and an `&` is written `%26` |
| What is opened | The fields in their order, their names in small letters. In a text only letters, digits, `*`, `-`, `.` and `_` stand as they are. All else is percent-encoded UTF-8. An empty field between two `&` is left out |

`onOpenUrl` gets the address that will be opened. [`addresses.json`](../../../evals/agent-ui/addresses.json) has crafted and common addresses, each with what is opened.

A phone number is refused with `*`, `#`, `;`, a percent sign, a letter or a space. A phone network may take `*` and `#` as a command, for example to forward every call. The others can hide one, or say what to dial after the call is answered. A person cannot see that on the button.

## AG-UI 1.0

<!-- generated: ag-ui -->
| Feature | Status | Forma use | Rule, or reason and what reopens it | Ticket |
|---|---|---|---|---|
| The run lifecycle and steps | **Adopt** | The dashboard, platform progress | The Rust builder cannot emit an illegal order | FORMA-466, FORMA-469 |
| Every event and message shape | **Adopt** | All of them | Generated from the official schema. What is unknown is stripped with a warning; what is known and malformed is fatal. | FORMA-465 |
| Text messages and chunks | **Adopt** | The dashboard with a model |  | FORMA-469, FORMA-470 |
| Tool calls, chunks and results | **Adopt** | Page tools, approvals |  | FORMA-470 |
| Tools the page runs | **Adapt** | Approvals | A registry the page controls. Side effects need consent. The server accepts a result only for a call it issued. | FORMA-467, FORMA-470, FORMA-518 |
| State snapshots and changes | **Adopt** | The dashboard | A complete JSON Patch that refuses prototype keys | FORMA-473 |
| Message snapshots | **Adopt** | Threads that survive a reload |  | FORMA-471 |
| Activity snapshots and changes | **Adopt** | All of them | They carry A2UI | FORMA-469, FORMA-484 |
| Metadata and token usage | **Adopt** | Cost tracking |  | FORMA-471 |
| Interrupts and resume | **Adapt** | Approvals, platform progress | The approval state is held by the server | FORMA-472, FORMA-517 |
| Version declaration | **Adopt** | All of them | A newer minor is survived with a warning | FORMA-471, FORMA-474 |
| HTTP with SSE | **Adopt** | All of them | Same origin only | FORMA-466, FORMA-469 |
| What a run request may carry | **Adapt** | All of them | History comes from the server's store. State, tools, context and forwarded properties are untrusted. | FORMA-467 |
| Reader limits | **Adapt** | All of them | Caps on line, event and buffer sizes and on events per response | FORMA-469 |
| Raw and custom events | **Adopt** | All of them | Passed through | FORMA-469 |
| Reasoning, including the encrypted value | **Later** |  | Only a remote agent sends it, and none is named. Checked against the schema, then passed through unreduced. Reopens: The gateway (FORMA-521) or a named agent. | FORMA-522 |
| Subagents | **Later** |  | Only a remote agent sends them, and none is named. Checked against the schema, then passed through unreduced. Reopens: The gateway (FORMA-521) or a named agent. | FORMA-522 |
| Declared capabilities | **Later** |  | Our page is built with our server, so it knows what the server can do. Reopens: The gateway (FORMA-521) or a named agent. | FORMA-522 |
| The protobuf binding | **Decline** |  | It is optional upstream, and SSE is always required. Reopens: A measured need. |  |
| A WebSocket transport | **Decline** |  | Upstream does not specify one. Reopens: Upstream specifies one. |  |
| Shims for peers older than 1.0 | **Decline** |  | Forma speaks 1.x only. The specification allows a client to translate for an older peer (MAY), and recommends translating a retired shape until its translation expires (SHOULD). We depart from that recommendation: a retired event is dropped with a warning, like any unknown one. Reopens: A named peer older than 1.0. |  |
| An unknown message role ends the run | **Decline** |  | The corpus says this stream pins a gap of the reference client: the specification wants the unknown value stripped. We follow the specification. Reopens: Upstream changes the rule or the stream. |  |
<!-- end: ag-ui -->

Authentication is outside both standards and stays the application's.

## Forma's additions

Each one sits in an extension point and carries a version.

<!-- generated: additions -->
| Addition | Where it travels | Version field | A standard peer | Upstream discussion | Ticket |
|---|---|---|---|---|---|
| Updates that send only what changed | The request's `forwardedProps.forma.surface`, naming the surface and what the page already shows | `forwardedProps.forma.surface.version` | Ignores it and sends full paints | JSON Patch for updates (#1316) | FORMA-484 |
| A run that does not finish makes the next request a full paint | Nothing on the wire: the page leaves `forwardedProps.forma.surface` out | Not needed | Is not affected |  | FORMA-484 |
| Draw the state I sent: Undo | The request's `forwardedProps.forma.paint` | `forwardedProps.forma.paint.version` | Ignores it, and may answer the last message again |  | FORMA-484 |
| A2UI's reports, capabilities and data model on the way to the agent | The request's `forwardedProps.forma.a2ui`, under A2UI's own names. The same name is reserved for a custom event to the page | `forwardedProps.forma.a2ui.version` | Ignores it. It still reads the preferred catalog from the context entry upstream's middleware uses |  | FORMA-479, FORMA-484 |
| Replay after a reload | The request's `forwardedProps.forma.replay` asks for it. The answer is snapshots, from the server's store. A page whose messages show that it missed something gets them without asking, at the head of its next run | `forwardedProps.forma.replay.version`, and `metadata.forma.version` on the snapshot of a conversation that is not whole | A client reads ordinary snapshots. An agent ignores the ask, and may answer the last message again | Reconnect and replay (#4620) | FORMA-520 |
| Step details for the inspector | `metadata.forma` on step events | `metadata.forma.version` | Ignores it |  | FORMA-525 |
| What the trust policy dropped | A custom event named `forma.input.dropped` | `value.version` | Passes it through or ignores it |  | FORMA-467 |
| A run that only asked an open question again | `metadata.forma.askedAgain` on the `RUN_FINISHED` with the interrupts | `metadata.forma.askedAgain.version` | Ignores it, and may send the words again with the answers, which the server takes |  | FORMA-597 |
| The placeholder hint | Component metadata: `@metadata.extensions.dev_getforma_placeholder`, whose `lines` says how high each child will be, by its id | `version` inside the entry | Keeps it and ignores it | Missing components while streaming (#2013) | FORMA-497 |
| The key hint for list children | Component metadata: `@metadata.extensions.dev_getforma_key`, whose `path` names the field of a row | `version` inside the entry | Ignores it and matches by position | Unkeyed children (#1745) | FORMA-490 |
| The actions a component can raise | The catalog document: `metadata.extensions.dev_getforma_actions` on a component | `version` inside the entry | Ignores it |  | FORMA-488 |
| The server-rendering handshake | A JSON block in the frame of a surface that the server drew, with the paint beside the HTML ([SSR.md](SSR.md) 4.1) | `v` in the block | Is not involved: it draws from the stream as usual |  | FORMA-507, FORMA-511 |
| Catalog ids | Addresses under `https://getforma.dev/a2ui/catalogs/` | The version is part of the address | Treats them as any custom catalog |  | FORMA-503 |
| The catalog Forma Data: a table and a figure | A catalog of its own, `https://getforma.dev/a2ui/catalogs/data/v1/catalog.json`, which a surface names in `catalogId` or a component in `@catalogId` ([DATA-CATALOG.md](DATA-CATALOG.md)) | `v1` in the id | Is not sent it when it lists its catalogs, because this one is not among them. One that lists none is sent it, and answers `CATALOG_NOT_FOUND`, as the official renderers do |  | FORMA-506, FORMA-604 |
<!-- end: additions -->

## Upstream policy

1. **Pinned and untouched.** Specifications, conformance suites and the bridge's sources are [vendored](../../../spec/vendor/README.md) at a named commit with checksums. Vendored files are never edited.
2. **Owned.** Every upstream suite has an owner ticket or a status in this profile.
3. **Generated.** Types and validators come from the official schemas.
4. **Reported weekly.** A scheduled job compares upstream with our pins and keeps one issue up to date. For a newer commit it also regenerates, runs both gates against the fetched files, and says what changes for us. It lists the state of the upstream discussions that touch our additions.
5. **An edit inside a version** is treated like a new minor: a report and a decision before the pin moves. A2UI's 1.0 schemas are still being edited.
6. **Minor versions** are absorbed by regeneration and new test cases. **A major version** means a profile review and a decision record before any work.
7. **Proved once before stable.** One real update has been absorbed end to end. [UPSTREAM.md](UPSTREAM.md) is the runbook.
8. **No SDK in what we ship.** Upstream packages are development tools only: pinned exactly, installed on demand with install scripts off, and absent from every published dependency graph.
9. **Proposed upstream.** Each addition is tied to the discussion upstream already has. Formal proposals follow the first release (FORMA-539), and a maintainer approves each text before it is posted.

## Changing the profile

A change to any entry needs three things:

1. a decision record;
2. the entry in `profile.json`, then `node scripts/agent-ui-profile.mjs --write`;
3. the change in conformance results, which the pull request shows as a change of [`conformance.json`](conformance.json).

Moving a feature from Later to Adopt also needs the Forma use that now requires it.
