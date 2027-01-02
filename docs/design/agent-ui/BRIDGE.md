# The bridge: how A2UI 1.0 travels inside AG-UI 1.0

This is the contract for `@getforma/a2ui/ag-ui` in the browser and the `agui` feature of `forma-a2ui` on the server, in both directions.

A2UI names AG-UI as a standard transport but writes no binding for it (`a2ui/docs/a2ui_protocol.md:106`).
What exists is a convention: the behaviour of CopilotKit's A2UI middleware, version 0.0.16. Where it is silent, this document decides.
The client that draws upstream's activities is not vendored. What it does is known here only from the middleware's comments.

Rules carry their origin: **S**, one of the two standards says so. **U**, upstream's convention: the middleware does it, no standard requires it. **F**, Forma's own decision.

Citations are `path:line` in the vendored sources, with these short roots:

| Root | Path |
|---|---|
| `mw/` | `spec/vendor/ag-ui/upstream/middlewares/a2ui-middleware/` |
| `agui/` | `spec/vendor/ag-ui/upstream/` |
| `a2ui/` | `spec/vendor/a2ui/upstream/specification/v1_0/` |

## 1. The contract in short

1. A surface travels in an AG-UI **activity**. Its type is `a2ui-surface`, and its content holds a list of A2UI messages under `a2ui_operations`.
2. `ACTIVITY_SNAPSHOT` is a full paint. `ACTIVITY_DELTA` appends the messages that changed something. A delta goes only to a page that asked for changes, or after a snapshot or a delta of the same activity in the same run.
3. AG-UI has no channel from the page to the agent during a run (`agui/docs/spec/1.0/events/tool-calls.mdx:158-160`). Everything the page says travels in the next request.
4. The user's action goes where upstream puts it: `forwardedProps.a2uiAction.userAction`. Everything else goes under `forwardedProps.forma`.
5. A run that does not finish makes the next request a full paint.

## 2. To the page

### 2.1 The carrier

| Part | Value | Origin |
|---|---|---|
| Events | `ACTIVITY_SNAPSHOT`, `ACTIVITY_DELTA` | S |
| `activityType` | `a2ui-surface` | U, `mw/src/index.ts:117` |
| Content key | `a2ui_operations`, an array of A2UI messages | U, `mw/src/schema.ts:827` |
| Each entry | One agent-to-renderer message, `{"version": "1.0", <one kind>}` | S for the message, U for the place (`mw/src/index.ts:257-259`) |
| Left behind | `forma.leftBehind`, `true` beside the list, on some full paints of our server (2.3) | F |
| Version label | `1.0`, never `v1.0` | S, `a2ui/json/agent_to_renderer.json:20`; U, `mw/src/protocol.ts:16` |
| Other content keys | Producer's notes, such as `inferenceFormat`. The page ignores them | U, `mw/src/activity-snapshots.ts:18` |

The activity stays out of the conversation: a page never sends activity messages back (`agui/docs/spec/1.0/basic/run-input.mdx:54-56`, S).

### 2.2 Wrapped and bare forms

| Form | Where it appears | Our reader |
|---|---|---|
| `{"a2ui_operations": [...]}` as an object | Activity content | Read |
| The same object as JSON text, encoded once or twice | A tool result (`mw/src/schema.ts:846-890`) | Not read by the page. The middleware turns it into an activity, and leaves the tool result in the stream |
| A bare array `[...]` | Nowhere. Upstream refuses it (`mw/__tests__/a2ui-middleware.test.ts:2248`) | Refused |
| A2UI's own list wrapper `{"messages": [...]}` | Other transports (`a2ui/json/agent_to_renderer_list_wrapper.json:8`) | Not part of the bridge. The engine accepts it elsewhere (FORMA-480) |

So the page has one place to look (F). Reading tool results too would draw surfaces twice behind the middleware. In a list, upstream drops entries that are not objects without a word (`mw/src/activity-snapshots.ts:27`). Ours hands them to the engine, which reports them (F).

### 2.3 Snapshot: a full paint

- A snapshot replaces the activity's content, unless `replace` is `false` and the activity exists. Then nothing changes (S, `agui/docs/spec/1.0/events/activity.mdx:33-38`).
- Upstream always sends `replace: true` (`mw/src/index.ts:1630`). So do we.
- **The content must draw the surface on its own, in a fresh renderer** (U, `mw/src/activity-snapshots.ts:6-7`). A producer never sends a snapshot that holds only a change.
- While a model is still writing, upstream sends one growing snapshot after another. Each repeats the creation and the components and holds more data (`mw/src/index.ts:586-588`).
- Our server sends one `createSurface` with `components` and `dataModel` inside. A2UI 1.0 allows this (`a2ui/json/agent_to_renderer.json:24`). Upstream sends two or three messages (`mw/src/index.ts:716-730`). Both forms are read.
- **A full paint says when an update left a component behind in its surface** (F, FORMA-603). No message can delete one, so a surface that was made of messages may have a component that its root does not reach. In one `createSurface` that looks like a mistake of the agent, and a page reports it. The report puts the surface in doubt, so the next run would paint in full, and the page would report it again. So our server puts `"forma.leftBehind": true` beside the list when it paints such a surface, and the page does not report what the root does not reach in that paint. A child that did not come is still reported, and so is what later messages bring. A paint that creates a surface with new content never has the mark. A surface can also go out in full in place of a change, in the run that made it too (2.4). Its paint has the mark as soon as the root does not reach a component, and nobody can tell there which message that was of: one that an update took off, or one that a later message of the same run brought and nothing names. So such a paint reports neither. Where that matters, ask `Validator::complete` on the server, which finds both. A page that does not know it reports the component, as before.

A2UI forbids creating a surface that is already live (S, `a2ui/json/agent_to_renderer.json:24`). A replacing snapshot does exactly that, so the bridge handles it (F):

- **Keep** the live surface when all of these hold: nothing is in doubt (2.7); the new content is right, message for message; `createSurface` is the same apart from `components` and `dataModel`; and the new content names every component id the live surface has. Focus and typing position survive.
- **Rebuild** otherwise: delete the surface, then apply the content from the start.

**A full paint can say that it only restates (F).** A server that keeps the state of a thread sends every surface to a page that does not have the thread's last run (4.6). One that the agent did not touch in this run, such as a plan that a model wrote earlier, has `metadata: {"forma": {"restated": {"version": 1}}}`. If the page has drawn these very messages for this activity, it keeps each surface that is still the activity's, also when that is in doubt, and leaves out the data: what a person typed there is still theirs, and no agent has seen it. A surface that another activity drew since is taken back with the data of this paint, and nothing of the other activity's stays in it (2.5, FORMA-678). Every component is written again, so the paint settles the doubt. If the content is another one, or the mark is missing, the two rules above hold. A client that does not know the mark paints in full.

**A full paint can arrive in the document (F).** A page that was drawn on the server holds, beside the HTML, the content of the snapshot that would have drawn it ([SSR.md](SSR.md) section 4). When the page has taken it over, it hands that content to the bridge. The bridge records it as a full paint in a run that finished: the surface is sure, and its activity has the `messageId` that the server named. The page's store has no such activity yet, and a request cannot bring one (S: an activity is never sent). So the first request names no surface, the first run paints in full, and the keep rule above leaves the surface as it is (D45 in [ARCHITECTURE.md](ARCHITECTURE.md)). The state it was drawn from goes to the page's requests and not to the bridge (4.1). The server records the same when it writes the HTML.

Both paths must end in the state a fresh renderer would reach. So the bridge first applies the content to an empty engine with the same catalogs. To keep the surface it then writes what that one holds: all of the data, and every component in one message. The messages of the content themselves would not do, because each would be judged against what the old surface still has. That one message cannot show which component a message of the content left behind. So the bridge asks the empty engine: if it finds nothing open at the end, nothing in the kept surface is reported either. Upstream's comment says its own client skips the repeated creation (`mw/src/index.ts:1074`). A2UI's MCP binding has a similar rule (`a2ui/extensions/mcp/docs/a2ui_extension_specification.md:438`).

### 2.4 Delta: only what changed

- The patch is RFC 6902 against the activity's content (S, `agui/docs/spec/1.0/events/activity.mdx:54-57`).
- Upstream never sends a delta for a surface. **The use of deltas here is ours** (F). It is valid AG-UI, so a standard client applies it and holds the right content.
- Our server sends one entry per new message: `{"op": "add", "path": "/a2ui_operations/-", "value": <message>}`.
- A patch made only of such entries is applied by handing the new messages to the engine. Any other patch that applies is legal too: the bridge treats the patched content as a new snapshot.
- The first event of an activity in a run is a delta only for a page that named the surface in `forwardedProps.forma.surface` of this request (4.1). Every other client gets a full snapshot on every run. After either, more deltas may follow in the same run: whoever reads it has the content they add to.
- A delta for an unknown activity, or a patch that does not apply, is skipped with a warning (S, `agui/docs/spec/1.0/events/activity.mdx:62-64` and `agui/docs/spec/1.0/basic/patterns/snapshots.mdx:60-68`) and puts the surface in doubt (F).
- The content is a log and grows with each delta. Once it holds more than 200 messages or 50,000 JSON values, the page does not name its surfaces, and the full paint that follows starts a new log (F).
- A server does not wait for that, also within one run. In place of the next change it sends a full paint in three cases (F):
  - The surface has had 256 messages with changes since its last full paint. So what a thread keeps of a surface has a bound.
  - The changes would hold more than 50,000 values. A page refuses a delta after which the content holds more than 100,000, and the run ends there. It asks for changes with at most 50,000, so the other 50,000 are for the changes of one run. Of a paint, what is over 50,000 counts too, because the page may get changes after it in the same run. A surface with more values than that is therefore painted in full in each run.
  - The log with the changes would be longer than 1,047,552 bytes as one event. A page that is loaded again gets it as one, so a thread does not keep a longer one, and that page would be without the surface. The page that is open can go on with it, so a surface that is written while its run is open is painted in full for this once, at its end.
- **Both sides count alike** (F): each object, list, text, number, yes or no and `null` is one value, and a text is one more for every 16 characters (UTF-16 code units). A server that finds the activity in its thread at the start of a run counts from what is there.
- The messages of one event are applied in order, and no state between two of them is ever drawn (F). If one is refused, the others stand and the surface is in doubt (2.7).
- **A surface that is written while its run is open** (F), such as one that a model draws ([ARCHITECTURE.md](ARCHITECTURE.md) D47), travels by these same rules. Its first event in a run is a full paint of what there is of it, unless the page asked for the changes of that surface. Each time more of it is written, the new messages follow as one change. Messages that create the surface go out as a full paint, because a change cannot create a surface that a page may still have (2.3). A surface that the writer takes back is removed as every surface is (section 5).

### 2.5 Message ids and surfaces

| Case | `messageId` | Origin |
|---|---|---|
| One surface from a tool call | `a2ui-surface-<toolCallId>` | U, `mw/src/index.ts:1617` |
| Several surfaces from one tool call | `a2ui-surface-<surfaceId>-<toolCallId>` | U, `mw/src/index.ts:1618` |
| No tool call | `a2ui-surface-<surfaceId>` | U, `mw/src/index.ts:1619` |

Our server uses the third form, with one activity per surface (F). A page treats the id as opaque and never takes it apart (F).

**A surface survives a later run** in one of two ways:

- *Same id.* Activities stay on the page between runs (messages accumulate, `agui/docs/spec/1.0/events/state.mdx:56-60`). A later run sends a delta or a snapshot for the same `messageId`. Our server works this way.
- *New id, same `surfaceId`.* Agents that draw through tool calls get a new call id each run, so the update arrives as a second activity that creates the same surface. The captured fixture `adk-express-1.0-live.json` does this. Upstream draws each activity on its own (`mw/src/activity-snapshots.ts:6`), so both would stay visible.

We have one engine per bridge, and A2UI wants a `surfaceId` to be unique among live surfaces. So **the activity that arrives last owns the surface** (F). The keep-or-rebuild rule of 2.3 applies. The older activity stays in the store and draws nothing. A message in it for that surface is not applied, and the agent gets an `INTEGRITY_ERROR` for it. The same holds for any activity and a surface that it did not create.
A delta that creates a surface of another activity takes it over. The page then needs all of it, so the bridge treats the patched content as a new snapshot.

Activities can also arrive or disappear through `MESSAGES_SNAPSHOT`. If it carries any activity message, the activities it does not carry are dropped (S, `agui/docs/spec/1.0/events/state.mdx:46-49`). The bridge follows the store: a dropped activity takes its surface with it, and then a new one is drawn (F). In this order there is room for as many new surfaces as were dropped. An activity that is restated with the same content keeps what a person typed.
When a restatement changes or drops an activity, **each surface it made, or makes now, goes to the last activity in the conversation that creates it** (F), as on a page that is loaded with that conversation. So an agent that goes back in its history brings the earlier picture back, and a change of an older activity does not cover a newer one. An event about one activity brings no other activity's picture back: when it stops drawing a surface, the surface is gone.

### 2.6 Status states

Before a surface is painted, and when one fails, the middleware sends a snapshot whose content has a `status` instead of operations. It uses the same `messageId` as the later paint, so each state replaces the last (U, `mw/src/index.ts:251-255`).

| `status` | Other keys | Sent when | What our page shows (F) |
|---|---|---|---|
| `building` | `progressTokens`, optional | A render call starts (`mw/src/index.ts:869`), then about every 20 tokens (`mw/src/index.ts:612`) | A placeholder marked busy for assistive technology |
| `retrying` | `attempt`, `maxAttempts`, `errors` | The components were refused, or use another protocol version's bindings (`mw/src/index.ts:1033-1036`) | The same placeholder |
| `failed` | `error`; and `errors`, or `attempts` with `maxAttempts` | Attempts ran out (`mw/src/index.ts:1197-1202`), the arguments were unusable (`mw/src/index.ts:805`), or an earlier render was never answered (`mw/src/index.ts:392-394`) | A short message in the page's own words, and no surface |

- `debugExposure` (`hidden`, `collapsed` or `verbose`) may be added to any of them (`mw/src/index.ts:274`). We ignore it: `error`, `errors` and `attempts` are written for developers and appear only in the inspector (F).
- Any state replaces a painted surface. `failed` can arrive after a valid paint and wins (`mw/src/index.ts:1188`).
- Content with neither operations nor a known status draws nothing and gives a development warning (F).
- If the run ends while an activity still says `building` or `retrying`, the page treats it as `failed` (F). A cut stream never delivers the final state.
- The same goes for an activity when the engine refused a surface that it was to leave on the page, and the run ends without that surface (F). There is no frame then in which anybody could say that it is missing. One missing surface is enough, also beside others that are there.
- That mark is about the surface and not about the message. It goes as soon as the surface exists, whichever activity makes it, and also when its own activity deletes it or is painted anew. A surface that was there and that a later message deleted was never lost (F).
- `failed` that the agent sent, or that stands for a `building` without an end, names no surface. It stays until its own activity sends something else, so an application that shows one line for the last question leaves out what it had before that question ([ARCHITECTURE.md](ARCHITECTURE.md) D32) (F).
- An activity that fails again in a later run, with no `building`, `retrying` or full paint in between, keeps its entry, the same object (F).
- A surface that is there with a part missing has no status. However the run ended, its own frame says so ([ARCHITECTURE.md](ARCHITECTURE.md) D32) (F).
- No state says that all is well (F).
- Our own server does not send these states: it validates before it sends (F).

Three more objects have a `status` but sit in tool results: `rendered` (`mw/src/index.ts:1379`), `failed` with code `a2ui_render_failed` (`mw/src/index.ts:1382`) and `cancelled` with code `a2ui_unanswered_call` (`mw/src/index.ts:1515`). They are for the model. The page does not read them.

### 2.7 When a run fails

Everything a failed run delivered stays delivered (S, `agui/docs/spec/1.0/events/lifecycle.mdx:241-243`). Messages are applied as they arrive and are not rolled back.

Upstream adds one thing: before it passes on `RUN_ERROR`, it replaces an unfinished paint with `failed` (`mw/src/index.ts:817-819`). A complete, valid paint stays.

**The full-paint rule (F).** The page keeps one flag, *trusted*. It starts false. A surface is *in doubt* when a "No" row below has happened since its last full paint. With several surfaces, a "No" row puts all of them in doubt, and a full paint settles the one it paints. One thing puts a single surface in doubt: an error of the engine that says which surface it is about (FORMA-647). What the page could not apply of that one says nothing of the others, so they are still named in the request (4.1). *Trusted* is false all the same, until something is painted in full, or until no surface is in doubt or missing any more: the one in doubt was taken away, or the error was about a surface that the page does not have. Else the flag would stay false for good where every request names all surfaces, because then nothing is painted in full.

| What happened | Trusted afterwards |
|---|---|
| `RUN_FINISHED`, with success, an interrupt or no outcome, in a run that delivered a full paint without error | Yes |
| The same, in a run that delivered no full paint | As before |
| `RUN_FINISHED` with the outcome `cancelled` | No. The producer may have stopped between the state and the paint |
| `RUN_ERROR`, also one that comes after `RUN_FINISHED` | No |
| A cut stream, a timeout, Stop, or a stream the reader refuses | No |
| A `replay` or a `paint` that the server refused with a status from 400 to 499 | As before. Nobody asked the agent for anything, no run took place, and the server and the page are as they were. So nothing is reported either, as it is at the end of a run |
| Any other HTTP error before the stream opens, or no connection | No |
| The engine reports an error, or a patch of the activity does not apply | No, until a later full paint in a run that finishes. Where the error says which surface it is about, also until that one is gone. As before, when the page has no such surface and was not to have it from a creation that it refused |
| A patch of the state does not apply | No, until a full paint in a later run. The page has another state than the one the surface was drawn from |
| Nobody told the bridge how the last run ended | No |
| The page took over a surface that came in the document, with its paint ([SSR.md](SSR.md) 4.2) | Yes: the surface is sure. It is named from the second request on, when the store has its activity (2.3) |
| The answer to a replay (4.5): the surfaces in it are full paints | As for any run. It ends as cancelled when the thread's last run stopped before its end, because the surface may not fit the state then |

A full paint is of a surface that the server still has. **A removal that was lost needs a repetition of its own (F).** The server remembers the last 32 surfaces it took away, which is as many as a page holds, and saves them with the thread. A request with `forma.surface` comes only from a page whose last run finished, so it ends the wait, if that run is also the thread's last one (4.1). With any other request the server sends those removals again, before anything else. They leave nothing on any page (section 5).
A removal makes its surface before it deletes it, and a page that already has 32 other surfaces refuses that. It then reports each such removal once, as an `INTEGRITY_ERROR` that also goes to the agent, and its surfaces are in doubt until the full paints that follow in the same run. It still ends that run with the right surfaces.

| What happened to the run that removed a surface | What the page gets next |
|---|---|
| It finished, and the page names another surface | Nothing. The server forgets the removal |
| It was cut, or the page names no surface for any other reason | The removal again, and full paints of the surfaces that are there |

**This is kept for a thread, which may be open in a second tab (F).** That tab does not read the runs of the first one. So a surface that such a run took away stays on it until its own next run, which brings it the thread ([ARCHITECTURE.md](ARCHITECTURE.md) D31). What is pressed on that surface is refused. Where the run said no words, and another page said since that it has everything, the list of removals is empty. So a request without a surface that counts gets the removal again of each surface whose activity in the thread ends with one, the last 32 (FORMA-647). Where the state is the page's, an equal state is taken for having everything, so there a surface can stay longer, and a run that takes one away should also say something.

A surface that is in doubt is not named, and the server paints it in full. When none is left to name, the request carries no `forma.surface`. That rule asks nothing about the reason.
AG-UI recommends the same to a producer that cannot be sure of the page's copy (S, `agui/docs/spec/1.0/basic/patterns/snapshots.mdx:26-29`).
Its cost is one full redraw after an interrupted run, with text typed into the surface lost.

A producer that ends a run with an interrupt must first send every change that belongs to the state it sent (F).

## 3. To the agent, on the next request

### 3.1 What waits and what is lost

| What | Where in the request | Starts a run? | While a run is active | Lost when |
|---|---|---|---|---|
| User's action | `forwardedProps.a2uiAction.userAction` (U) | Yes, at once | Ignored. The page shows that it is busy | Pressed during a run, or the request fails. The person presses again |
| Error report | `forwardedProps.forma.a2ui.messages` (F) | No | Waits for the next request | The page reloads, more than 32 are waiting (the first 32 are kept), or it is longer than 4,096 characters: it would grow every request until one gets through |
| Function call to the agent | same (F) | Yes, when idle | Waits. The binding stays pending | The page reloads. On a timeout the binding becomes `null` (S, `a2ui/docs/a2ui_protocol.md:1637-1639`) |
| Function response | same (F) | Yes, when the run ends, because the agent is waiting | Waits | The page reloads |
| Capabilities and catalogs | `forwardedProps.forma.a2ui.a2uiRendererCapabilities` (F) and a `context` entry (U) | No, sent with every request | Not applicable | Never. Built fresh each time |
| Returned data model | `forwardedProps.forma.a2ui.a2uiRendererDataModel` (F) | No, sent with every request | Edits stay on the page | Never sent if no request follows, or while it is over 1,048,576 bytes or 50,000 JSON values, together with the action that goes with it: the server would not take it, and a request that is too large never gets through. The values are counted as `forma-ag-ui` counts them, which refuses a request with more than 100,000 |

A waiting error or function message is removed when `RUN_STARTED` of the run that carried it arrives (F). If the request fails before that, it is sent again. So a server may see a function message twice and must recognise its `functionCallId`.

Errors never start a run (F). If they did, an agent that repeats its mistake would loop.

### 3.2 The user's action

`userAction` is the **bare** body of A2UI's `action`, without `version` and without the `action` key (U, `mw/src/types.ts:148-152`). There is one action per request.

- Required by A2UI: `name`, `surfaceId`, `sourceComponentId`, `timestamp`, `context` (S, `a2ui/json/renderer_to_agent.json:58`). Upstream's type marks all of them optional (`mw/src/types.ts:128-143`). We always send all five.
- A2UI 1.0 also has `userMessage`, `catalogId` and `metadata`. Upstream's type does not list them, but the middleware passes on the whole object (`mw/src/index.ts:480`). We send them when present.
- Our server wraps the value as `{"version": "1.0", "action": <userAction>}` and validates it against `renderer_to_agent.json`. It then accepts only an action it issued for that surface (`decode_action`, FORMA-483; [ARCHITECTURE.md](ARCHITECTURE.md) section 8).
- A surface that is still being written offers nothing, and neither does one whose run was dropped before it was written to its end (F): the label of a button may be the new one while its action is still the old one. A press on it is refused like any that was not issued.
- Upstream turns the action into a user message for the model and hides that message from the page (`mw/src/index.ts:472-483`). Its id comes from `runId`, so a retry must reuse the `runId` and a new press must not (`mw/src/index.ts:455-456`).

### 3.3 Everything else

Upstream has no place for an error, a function message or a data model. A2UI gives the metadata objects their names, `a2uiRendererCapabilities` (`a2ui/docs/a2ui_protocol.md:1661`) and `a2uiRendererDataModel` (`a2ui/docs/a2ui_protocol.md:1673`), and leaves their place to the transport.
AG-UI's request has no metadata field and strips members it does not know (`agui/spec/1.0/schema.json:1604`, `agui/docs/spec/1.0/basic/run-input.mdx:141-145`). Its open field is `forwardedProps` (`agui/docs/spec/1.0/basic/run-input.mdx:122`). So we put all of them there, in one object, under A2UI's own names (4.3).

**Capabilities** count for the request that carries them (F; A2UI asks each binding to say, `a2ui/docs/a2ui_protocol.md:1663`).

- `supportedCatalogIds` lists the page's catalogs, preferred first. The server draws with the first one it has. If it has none, or cannot read the capabilities, it refuses the request before the stream opens, with HTTP 422 and the code `A2UI_CATALOG_MISMATCH`.
- A request with neither capabilities nor a context entry is served with the server's default catalog, which is the first one that the server was given, and with no other. What needs another one is then refused as for any page that lacks it. `ServedCatalogs::agree` by itself gives all of them for such a request, as upstream's suite asks of an agent's SDK (`test_absent_capabilities_activate_every_catalog`), so `PageRequest::read` takes the first. A standard client that knows no A2UI ignores the activity (S, `agui/docs/spec/1.0/events/activity.mdx:29-30`).
- `inlineCatalogs` may be sent only to an agent that declared `acceptsInlineCatalogs` (S, `a2ui/json/renderer_capabilities.json:19`). AG-UI 1.0 carries no such declaration on the wire (`agui/docs/spec/1.0/basic/capabilities.mdx:113-118`). The page's author sets it as an option, off by default (F).
- Our server declares `"acceptsInlineCatalogs": false`. If inline catalogs arrive anyway, it ignores them.

**The context entry** is the only description of a catalog that upstream's middleware reads, so the page sends it too (U):

- `description` is this exact text: `A2UI Component Schema — available components for generating UI surfaces. Use these component names and properties when creating A2UI operations.` (`mw/src/index.ts:125`)
- `value` is JSON text: `{"catalogId", "protocolVersion", "components"}`.
- `protocolVersion` must be `"1.0"`. Without it the middleware writes A2UI 0.9 (`mw/src/protocol.ts:49-58`), which our engine refuses.
- It names one catalog, the page's preferred one, because the middleware reads only the first entry (`mw/src/index.ts:145-147`).
- `components` maps each component name to its schema. With `inlineCatalogs` off, each schema is `{}` (F). That still lets the middleware check names, and it keeps the model's prompt small.
- Our server does not read the entry when capabilities are present. Without them it takes the entry's `catalogId` as the only supported catalog (F).

**The returned data model** holds the live surfaces created with `sendDataModel: true`, and no others (S, `a2ui/docs/a2ui_protocol.md:1103`). A surface with no data is sent as `{}`. It goes with every request, also a plain question. It goes only to the agent that made the surface (S, `a2ui/docs/a2ui_protocol.md:1105`), so one bridge serves one agent address. The server treats it as untrusted input, with a size limit (SECURITY.md). Data it does not take is dropped with a warning and does not fail the request. It judges each surface by itself: after a cut run the page may still have a surface that is gone on the server, and the data of the others counts all the same.

**Until a run has brought a surface, the data that a page returns of it is that of its document** (F), and what a person entered since. A document has its fields as the screen writes them with nothing entered (D86), so an empty one there says nothing of what was typed before the page was loaded. The page then says so beside the data, with the ids of these surfaces: `fromDocument: ["beside"]`. It says it for each surface, because a run can be cut when it has brought one and not the next, and in the one that came an empty field is the person's word. `Conversations` draws the screen with nothing entered and compares it with what came back of these surfaces. Where a member is the same in both, and the thread notes that somebody had entered something there (4.1), it takes what the thread has of it. In such a member it goes through objects to any depth, and keeps each field that somebody changed since the document. The note is for the whole member: of an object in which one field was entered, the thread's value goes before the document's in the other fields too. In any other member the document has what the application shows now, which can be newer than what the thread has. So a press on a page whose thread did not come, or has not yet, empties nothing in the thread. The press itself is judged and told by what the page sent. What is no list, and an id that the page returned no data of, say nothing. A server that does not know the member takes an empty field as what the person left there, as before.

The server reads a request in this order (F): capabilities, data model, `messages`, then the action. The action is judged against the data the person saw.

## 4. Forma's additions

All of them sit under `forwardedProps.forma`. Each member has its own integer `version`. The reference dashboard's earlier forms, `surface` without a version and `paintOnly: true`, are not read.

```ts
interface FormaProps {
  /** "I still show this surface, drawn from this state. Send me only what changed." */
  surface?: {
    version: 1; surfaceId: string; shows?: JsonValue;
    /** "These others I have as the thread has them." */
    others?: string[];
  };
  /** "Draw the state I sent. The last user message is not a new request." */
  paint?: { version: 1 };
  /** "Give me the thread as you have it. This is not a run of the agent." */
  replay?: { version: 1 };
  /** "I have all of this thread up to the run with this id." For a server that keeps the state of the thread (4.6). */
  follows?: { version: 1; runId: string };
  /** "Why each tool of mine ran, or did not, whose call this request answers", also one that still runs and is answered as unfinished. By the id of the call. For the server's record only. */
  consent?: { version: 1; calls: Record<string, 'allowed' | 'scope' | 'readOnly' | 'refused' | 'unanswered' | 'failed' | 'notRun'> };
  /** A2UI's messages and metadata from page to agent. */
  a2ui?: {
    version: 1;
    messages?: RendererToAgentMessage[]; // renderer_to_agent.json, without `action`
    a2uiRendererCapabilities?: object;   // renderer_capabilities.json
    a2uiRendererDataModel?: object;      // renderer_data_model.json
    fromDocument?: string[];             // the surfaces whose data is that of the document, and what a person entered since
  };
}
```

A standard peer passes `forwardedProps` on untouched and gives it no meaning (S, `agui/docs/spec/1.0/basic/run-input.mdx:122-125`; the middleware keeps other keys, `mw/src/index.ts:506-509`).

| Addition | What a standard agent does | What is lost with one |
|---|---|---|
| `forma.surface` | Ignores it, paints in full | Bytes, nothing else |
| `forma.paint` | Ignores it, may answer the last message again | Undo needs a Forma server |
| `forma.replay` | Ignores it, and may answer the last message again | A page that is loaded again starts empty |
| `forma.follows` | Ignores it | Nothing: it is for a server that keeps the state of a thread, which sends such a page changes |
| `forma.consent` | Ignores it | The server's record does not say why a tool of the page ran |
| `forma.a2ui` | Ignores it | Error reports, function messages, the data model, all catalogs but the preferred one |

### 4.1 `surface`

- Sent only for a surface that is not in doubt (2.7). Of several surfaces `surfaceId` names the one the person used, else the one painted last.
- `others` names the rest of those that are not in doubt, each once, the last that was painted first (FORMA-647). There are at most 16, and their names have at most 1,024 bytes of UTF-8 together. The page counts each name as 64 bytes at least, and stops where the next one does not fit. It is left out when there is none.
- `shows` is the run `state` the live surface was drawn from, in the same shape as the request's `state`. It is left out when it equals `state`, which is the usual case, so the state is not sent twice.
- The server rebuilds the old surface from `shows` and the new one from its result, and sends the difference. It may always send a full paint instead. A surface that is not named gets a full paint.
- A page that was drawn on the server has a surface before its store has a state. It sends the state that came with the surface as `state`, with each request until one has started a run ([SSR.md](SSR.md) 4.4). `shows` cannot stand in for it: the new surface is built from `state`. Such a page names no surface before a run has brought the activity into its store (2.3).
- `shows` is a claim by the page. The server validates it like `state` and uses it only to compute the difference. A false claim can only spoil that page's own picture.
- **The claim has to be the state that the thread's last run left.** Else another tab had a run since, or the page missed one, and its surface is not the one that the server has. It is then painted in full, and the thread, the page and the server's copy are one again. A server that does not know the thread takes the claim as it is.
- **A name in `others` says less: that the page has the surface as the thread has it, and not from which state it was drawn.** The next table says why. So the server builds the old surface from its own record of what the runs of the thread sent (`PageSurfaces::shown`), and never from `shows`. It counts the names only where the state is the server's (4.6), or the thread has had no run yet and so has no surface that a name could be about, and only of a page that names the thread's last run. Of any other page they are not read, and its other surfaces are painted in full as before.
- `others` is checked as `surfaceId` is. A list that is none, or is longer than the bounds, is passed over and named in `ignored`, and `surfaceId` counts all the same. A name of a surface that the thread does not have does nothing. The surface of a refused press is painted in full, also when it is named. A false or a stale name can only spoil that page's own picture: what it changes is which events go to this page, and the thread has the same surface after a change as after a full paint.
- On the page `shows` shares the room of the press and the returned data, and comes last (3.1). When there is none left for it, the page leaves out `surface`, and is painted in full.

**Is each surface that is not in doubt what the thread has of it?** The page has all events of the last run of the thread, in order, and each of its surfaces had a full paint with nothing in doubt since. A surface is drawn by the log of its activity alone. So the question is only whether the log of the page is the log of the thread, in each case:

| Case | The log of the page, and that of the thread | Was every surface drawn from the state of the run's end? |
|---|---|---|
| A tool draws in the middle of a run, and the state changes after that | The same: a thread keeps of an activity what its runs sent, and the page got each event | No. The surface is of the state in the middle. This is why a name says nothing of a state |
| A surface that a run did not touch, because its agent does not draw it, or because nothing changed in it | The same: no event, so neither changed | Only if the agent drew it. An agent written by hand may save a state and leave a surface as it was |
| The screen shows what no state holds, such as a row of a database | The same | The state says nothing of it |
| A run that was cut, was stopped or failed, also after it drew one of two surfaces | May differ. The page has everything in doubt, and names none. It names no last run either | |
| The page could not apply something of one surface | Differs for that one, which is in doubt and not named. The same for the others | |
| Two tabs | May differ in the one that missed a run. It names an older run, so its names do not count, and its own next run paints all of them in full | |
| A tab that missed a run, and whose own next run comes to its end and shows nothing, because a surface was too large and the agent went on | Differs, and the page names that run, which is the last one. The thread keeps that the page was brought nothing (`forma.conversation.behind`), so its next request is painted in full | |
| A page that was loaded again | It has the log of the thread from the replay. It names no run before one of its own has ended, so that one paints in full | |
| A surface that was removed, and is made again under its name, in one run or in two | The same. A creation is always a full paint (2.4) | |
| The data of a surface that returns none, and that a person changed | The same log. What the person changed is on the page alone. A change that does not touch it leaves it there | |

What goes out for a surface that the screen has, in a run of a conversation:

| The page | The surface | What is sent | The log of the page and of the thread |
|---|---|---|---|
| Names it | Did not change, and nobody typed into it since | Nothing | Stays as it is, in both |
| Names it first, as the one that the person used | Did not change, and a person typed into it | Nothing | The page's stays as it is. The thread's gets the messages that write what the page returned |
| Names it | Changed, or a person typed into it and it is not the one that they used | A delta with the messages of the difference (2.4) | Gets the same messages at its end, in both |
| Names it | Changed, and a change does not do or has no room (2.4) | A snapshot | Begins anew, in both |
| Does not name it, or lacks the last run | Any | A snapshot, also where nothing changed | Begins anew, in both |

**What a person typed beside the surface that they used goes back to the page once** (F, FORMA-647). The page has it, and the screen was made with it, but the log of the thread does not have it. A page that gets the surface from there would show what stood in the field before. So the change of a surface of `others` is one that makes the new surface of both, of what the page has and of the log. Where they differ and no such change is found, a snapshot goes out.

**What a person typed into the surface that they used goes into the thread, and to nobody** (F, FORMA-689). It is the surface that `surfaceId` names, in a request with a press or with words. The thread's log gets the messages that turn its surface into the one that the page returned. What the screen changes comes after that, in both logs, so a field that the screen writes has what the screen wrote. The page is sent nothing for it: it has it, and a message would take back what the person enters while the agent answers.

- **What is noted is what the page returned, and not only what was typed**: nobody can tell the two apart, and a page can send anything, also for a member that the application placed. So it gets into the log with the first `show` of the run and never alone: in front of the event that takes the page to the screen, together with it. Then the screen has the last word on every member that it places. A run that ends before it shows anything, or whose page has gone before that event, leaves the log as it was.
- From then on the two logs are not the same, and both draw the same surface. So a page that is sent its thread again finds another log, and takes the data of the thread (2.3). Each surface of the screen is then painted with what this page returned.
- That is only so for a surface that the screen makes, so nothing is noted of any other, such as one that a model wrote. What was typed there is on the page alone, as before.
- A surface that does not return its data has nothing to note.
- **Beside the log the thread has the names of the members in which something was entered** (D92): those that stand in the request otherwise than in the log, and otherwise than in the document where the surface is still that one's, and those that the agent set. They are noted when the log has the screen that answers, of each surface of the screen that has the member, whatever it shows there. They count to the end of the run, also for a surface that the run takes away and makes again. A name goes when the agent forgets what was entered, when a request does not return the member, or when the screen has it no more. A name is that of a member of the data itself, as `who` is for `/who/name`: what is entered in one field of an object counts for all of it. So the server tells a field that a person filled in from one that the application fills in from a row, which may have changed since.
- The messages count as changes of the surface (2.4). Where there is no room for them, no such change is found, or the run has written on the surface before its first `show`, the surface is painted in full.

### 4.2 `paint`

The server decides what a request asks for in this order: an action, then `paint`, then a last message from the user, then a paint of the current state.
The state is the one in the request. A request without one asks for the surface of an empty state, unless the server keeps the state itself.
Undo is done on the page: it sends the earlier state as `state`, the current one as `shows`, and `paint`. The answer is the difference.

### 4.3 `a2ui`

`messages` is A2UI's own list format (`a2ui/json/renderer_to_agent_list.json:7`). An `action` in it is ignored with a warning, because actions have their place (3.2). An invalid message is dropped with a warning and does not fail the request. The server reads the first 32.

### 4.4 To the page

- A `CUSTOM` event named `forma.a2ui`, with the value `{"version": 1, "messages": [...]}`, is reserved for `callRendererFunction` and `agentFunctionResponse` (section 5). A client that does not know the name ignores the event (S, `agui/docs/spec/1.0/events/passthrough.mdx:54-57`).
- Step details use `metadata.forma`, and input the server dropped is named in a `CUSTOM` event `forma.input.dropped`. Neither carries A2UI.
- A `CUSTOM` event named `forma.conversation.refused`, with the value `{"version": 1, "code": "..."}`, says that something was not done in a run that came to its end all the same ([ARCHITECTURE.md](ARCHITECTURE.md) D55): `PRESS_REFUSED` for a press that the thread does not offer (3.2), `TOO_LARGE` for a state or a surface that is larger than a page reads, or a code of the application's own agent. The page tells the person, and keeps what they typed. A client that does not know the name sees a run that finished.
- `metadata: {"forma": {"askedAgain": {"version": 1}}}` on a `RUN_FINISHED` with the outcome `interrupt` says that the run only asked an open question once more, for a page that did not answer it, such as a second tab. No code of the agent ran, and nothing of the request was kept. So the page leaves what a person said or pressed with them, and takes the words out of its conversation (`asked` of `conversation`). A client that does not know the mark sees a run that asked, and may send the words again with the answer, which the server takes.
- A `CUSTOM` event named `forma.conversation.not_finished`, with the value `{"version": 1, "surfaces": ["..."], "messages": ["..."]}`, says that an earlier run never came to its end. `surfaces` are those that it began to write: this run took them away, and did not write them to their end itself, as it does when the person has asked for the same again. `messages` are the ids of what it had said in words, which stands there as far as it came. Only a page that has them, or is sent them in this response, is given them, and for any other they wait with the thread. The member is left out where there is none, and `surfaces` is always there, so a page that knows only that one reads the event too. It comes once, at the end of the run: that of a page that opens, or the next one. What this run was asked for is done all the same. The page tells the person once, when what they asked for is done and no question waits any more, which may be a request or two later: after a question, a refusal or a request that was not done it is kept for the next one that is. And only when there are messages, or one of these surfaces is still not there: a run may call a tool of the page, and the one after it write the surface. It does not note what is named in the run after a request with something of the person's broke off or failed, which they know. A request for the thread or the screen that broke off silences nothing. A refusal in the same run goes first, but for a press on such a surface, which is not told as a refusal: it has gone, so nobody can press there once more.

### 4.5 `replay`

A page that was just opened knows its thread's id and nothing else. It asks for the thread with this member and no messages, and it gets the state, the conversation, the surfaces and the open questions, as snapshots ([ARCHITECTURE.md](ARCHITECTURE.md) D31). No code of the application runs.

1. `bridge.input({ replay: true })`. The surfaces come as activities inside `MESSAGES_SNAPSHOT`, each at its place in the conversation, or as an `ACTIVITY_SNAPSHOT` when there is no room there. Each is a full paint: its log from the last one on.
2. When the run has finished, the page is trusted, and the next request asks for changes only. The server has the same: `PageSurfaces::of` makes its copy of the page from the activities that it sent.
3. If `trusted()` is false, the thread is new or its last run was cut. The page then asks with `paint`, and gets the surface of the state it now has. One case looks whole and is not: a run was cut between the state and the surface, and the run after it only asked a question. The replay ends with that question, `trusted()` is true, and the surface may be older than the state. The next run paints in full, because the server does not count the page's surface as current then.

While another run is open the answer is `THREAD_BUSY`. The page asks again and waits longer each time, up to 5 seconds, because each request counts against the limit of its owner ([SECURITY.md](SECURITY.md) section 6). The `paint` after it can meet the run of another tab just as well, and is asked again in the same way. `THREAD_CHANGED` says that somebody wrote between the two: the page then begins again with the replay ([ARCHITECTURE.md](ARCHITECTURE.md) D76). A server that refuses either of them with a status from 400 to 499 has changed nothing, so the surfaces are as sure as before, and a surface that an earlier run left half is not reported again (2.7).

**Back and Forward in the browser are two halves.** The page's own: one history entry for each state it showed, with `history.pushState(state, '')`, and what to do on `popstate`. Ours: `paint` with the state of the entry, and `shows` with the present one. The answer is the difference. The thread then has the surface that the person went back to, so a reload shows it too. The conversation does not go back: what was said was said.

### 4.6 A thread whose state is the server's

A server may keep the state of a thread to itself (`RunEndpoint::state_from_thread`, and every `Conversation` of `forma-a2ui`: [ARCHITECTURE.md](ARCHITECTURE.md) D55). Then:

| | |
|---|---|
| `state` in a request | Not read: not checked, not compared, not kept. The run starts from the state of the thread. A page of `conversation` sends none |
| Whether the page has what the thread sent last | It says so with `forma.follows`: the id of the last run of this thread that it has all of. The standard's `parentRunId` is not used for it: that names the run that spawned this one. The claim of 4.1 holds when that is the thread's last run, and the page has all that was said. A page that names an older run, or none, is painted in full. A replay is no run of the thread, so a page still names the run that it had before one |
| `forma.surface.shows` | Not needed, and not read against a state of the page |
| `forma.surface.others` | Read here. Elsewhere only on a thread that has had no run yet, where there is nothing to read them for (4.1) |
| The old surface, for the difference | Not built from a state: it is what the runs of the thread sent of it, with the data that the page returned in place of what was sent (`PageSurfaces::shown`). So what a person typed since is in it, and the difference is right where the screen shows data that the thread does not hold |
| `STATE_SNAPSHOT`, `STATE_DELTA` | Never sent, not in a run and not with a replay: a run that sends one is refused. The run saves the state before it sends what shows it (`Run::save_state`). What a page has to know comes as a surface, or in an event of the application's own |
| `forma.paint` | The screen of the state that the thread has. Undo is the application's own action, on its own data |

A standard client reads all of it: it sends its state, which is not read and stays as empty as it was, names no run, and is painted in full each time. It has to be given the id of its thread, which the server makes.

## 5. Every A2UI message and its carriage

| Message | Direction | Carriage | Status |
|---|---|---|---|
| `createSurface` | To the page | `a2ui_operations`, in a snapshot | Built in FORMA-484 |
| `updateComponents` | To the page | `a2ui_operations`, in a snapshot or a delta | FORMA-484 |
| `updateDataModel` | To the page | same | FORMA-484 |
| `deleteSurface` | To the page | same. In a snapshot it follows the creation it deletes (`mw/src/activity-snapshots.ts:79-81`). Our server takes a surface away with such a snapshot, which leaves the right surfaces on every page, whatever it has. One that is full also reports it (2.7) | FORMA-484 |
| `callRendererFunction` | To the page | `CUSTOM` `forma.a2ui` | Reserved, FORMA-523 |
| `agentFunctionResponse` | To the page | `CUSTOM` `forma.a2ui`, in the run whose request carried the call | Reserved, FORMA-523 |
| `action` | To the agent | `forwardedProps.a2uiAction.userAction`, bare | FORMA-484 |
| `error` | To the agent | `forma.a2ui.messages` | FORMA-484 |
| `callAgentFunction` | To the agent | `forma.a2ui.messages` | Reserved, FORMA-523 |
| `rendererFunctionResponse` | To the agent | `forma.a2ui.messages` | Reserved, FORMA-523 |

No kind travels in the opposite direction: A2UI defines each for one side only. Three objects are not messages:

| Object | Carriage |
|---|---|
| Renderer capabilities | `forma.a2ui.a2uiRendererCapabilities` and the context entry (3.3) |
| Renderer data model | `forma.a2ui.a2uiRendererDataModel` |
| Agent capabilities | Not carried: AG-UI 1.0 has no exchange for them. The server offers the object, and an application may publish it under `custom` in AG-UI's capabilities (`agui/spec/1.0/schema.json:1963`) |

**Why function calls do not travel in `a2ui_operations`.** An activity is a log that is replayed on a snapshot, a reload or a rebuild. Replaying a call would run the function again. Upstream does not consider the case: it finds no surface id on such a message and files it under a surface named `default` (`mw/src/index.ts:1594`).
Until FORMA-523, our bridge skips a function message in either place with a development warning, and queues no answer.

## 6. Version skew

AG-UI versions, A2UI versions, catalogs and Forma's additions change independently.

| Case | What happens |
|---|---|
| Older page, newer server | The page sends version 1 of an addition. A server keeps reading the previous version of each. If it no longer can, it ignores that member and paints in full |
| Newer page, older server | The server does not know the member or its version and ignores it. For `surface` that means a full paint. A page must accept a snapshot at any time, also after it asked for changes. Full paints and actions need nothing from `forma` |
| A page from before `others` (FORMA-647), and a server that reads it | The page names one surface. That one is sent what changed, and every other one is painted in full with each run, as before. Nothing is refused, and nothing is missing |
| A page that sends `others`, and a server from before it | The server passes over the member that it does not know, reads `surfaceId` and `shows`, and paints every other surface in full, as before. The page takes a full paint at any time |
| The page's catalogs are unknown to the server | HTTP 422 `A2UI_CATALOG_MISMATCH` before the stream. The page asks the person to reload. A server that keeps the previous catalog during a rollout avoids this |
| The page has one of the server's catalogs in another version, and in none that the server draws with, beside a catalog that both have | A conversation (`Conversations` of `forma-a2ui`) refuses it in the same way, before `reply` is called and before anything of the thread changes, and its log says which version the page has, if that is short, and which id the server has (FORMA-651). The name of a catalog is its id without the last part that reads `v1` or `v1_0`. A page that names no version of that catalog is taken: it may have been built without it. A handler that reads `PageRequest` by hand draws with the catalogs in common, as before |
| Same catalog, other layout: a page that an earlier release drew, and a release that calls the action of a button by another name | The page sends its state, and the new server finds no difference between two surfaces of its own. The press is refused. If the thread knows the surface, `shown` is empty for it and the page gets a full paint. If not, as when the threads did not outlive the release, the first press only makes the surface known, so that a plain restart does not cost what a person typed. The second press then brings the full paint |
| Same catalog, other layout, and every action has the name it had | The page keeps what the earlier release drew. The server compares two surfaces of its own, so it sends the changes of the data and never the new layout. Nothing is refused, and nobody hears of it. A page that is loaded again has the new one. To bring it to open pages, put a number into the state that you raise when the layout changes, and build no old surface from a state with another number: the page then gets a full paint |
| A message labelled `v0.9`, or any version but `1.0` | The engine refuses it and reports an error. The surface is not trusted. The usual cause is a missing `protocolVersion` in the context entry |
| A newer AG-UI minor version | The run is served, with a warning (S, `agui/docs/spec/1.0/basic/versioning.mdx:93-99`) |
| An unknown run outcome | The reader strips it and the run counts as a success (S, `agui/docs/spec/1.0/events/lifecycle.mdx:63-67`) |

A new optional member does not raise a `version`. A changed meaning does. An unknown `version` is never an error: the reader drops that one member, warns in development, and goes on.

## 7. Worked examples

Examples 5, 6 and 8 leave out the context entry, and 6 and 8 the capabilities, to stay short. A real request has both.

**Example 1. Full paint.** `ActivitySnapshotEvent`

```json
{"type": "ACTIVITY_SNAPSHOT", "messageId": "a2ui-surface-orders", "activityType": "a2ui-surface", "replace": true,
 "content": {"a2ui_operations": [{"version": "1.0", "createSurface": {
   "surfaceId": "orders", "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", "sendDataModel": true,
   "components": [
     {"id": "root", "component": "Column", "children": ["total", "note", "send"]},
     {"id": "total", "component": "Text", "text": {"@path": "/total"}},
     {"id": "note", "component": "TextField", "label": "Note", "value": {"@path": "/note"}},
     {"id": "send", "component": "Button", "child": "send_label", "action": {"event": {"name": "send_order", "context": {"note": {"@path": "/note"}}}}},
     {"id": "send_label", "component": "Text", "text": "Send"}],
   "dataModel": {"total": "3 orders", "note": ""}}}]}}
```

**Example 2. Only what changed.** `ActivityDeltaEvent`

```json
{"type": "ACTIVITY_DELTA", "messageId": "a2ui-surface-orders", "activityType": "a2ui-surface",
 "patch": [{"op": "add", "path": "/a2ui_operations/-", "value": {"version": "1.0", "updateDataModel": {"surfaceId": "orders", "path": "/total", "value": "4 orders"}}}]}
```

**Example 3. A status state from the middleware.** `ActivitySnapshotEvent`

```json
{"type": "ACTIVITY_SNAPSHOT", "messageId": "a2ui-surface-call_7", "activityType": "a2ui-surface", "replace": true,
 "content": {"status": "retrying", "attempt": 2, "maxAttempts": 3, "errors": [{"code": "protocol_mismatch", "path": "components", "message": "Components use A2UI v0.9 bindings"}]}}
```

**Example 4. An action from a trusted page.** `RunAgentInput`

```json
{"threadId": "t1", "runId": "r2", "protocolVersion": "1.0", "messages": [], "state": {"range": "today"},
 "context": [{"description": "A2UI Component Schema — available components for generating UI surfaces. Use these component names and properties when creating A2UI operations.",
              "value": "{\"catalogId\":\"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json\",\"protocolVersion\":\"1.0\",\"components\":{\"Text\":{},\"Column\":{},\"TextField\":{},\"Button\":{}}}"}],
 "forwardedProps": {
   "a2uiAction": {"userAction": {"name": "send_order", "surfaceId": "orders", "sourceComponentId": "send", "timestamp": "2026-12-23T10:00:00Z", "context": {"note": "Leave at the desk"}}},
   "forma": {"surface": {"version": 1, "surfaceId": "orders"},
             "a2ui": {"version": 1,
                      "a2uiRendererCapabilities": {"1.0": {"supportedCatalogIds": ["https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"]}},
                      "a2uiRendererDataModel": {"version": "1.0", "surfaces": {"orders": {"total": "4 orders", "note": "Leave at the desk"}}}}}}}
```

**Example 5. After an engine error: a report, and no claim about the surface.** `RunAgentInput`

```json
{"threadId": "t1", "runId": "r3", "protocolVersion": "1.0", "messages": [{"id": "m1", "role": "user", "content": "Show this week"}], "state": {"range": "today"},
 "forwardedProps": {"forma": {"a2ui": {"version": 1,
   "messages": [{"version": "1.0", "error": {"code": "INTEGRITY_ERROR", "surfaceId": "orders", "message": "Surface not found for message: orders."}}],
   "a2uiRendererCapabilities": {"1.0": {"supportedCatalogIds": ["https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"]}}}}}}
```

**Example 6. Undo.** `RunAgentInput`

```json
{"threadId": "t1", "runId": "r5", "protocolVersion": "1.0", "messages": [], "state": {"range": "today"},
 "forwardedProps": {"forma": {"paint": {"version": 1}, "surface": {"version": 1, "surfaceId": "orders", "shows": {"range": "week"}}}}}
```

**Example 7. A function call to the page (reserved).** `CustomEvent`

```json
{"type": "CUSTOM", "name": "forma.a2ui", "value": {"version": 1, "messages": [{"version": "1.0", "callRendererFunction": {
  "functionCallId": "f1", "callFunction": {"@call": "email", "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", "args": {"value": "a@example.com"}}}}]}}
```

**Example 8. Its answer, on the next request (reserved).** `RunAgentInput`

```json
{"threadId": "t1", "runId": "r6", "protocolVersion": "1.0", "messages": [],
 "forwardedProps": {"forma": {"a2ui": {"version": 1, "messages": [{"version": "1.0", "rendererFunctionResponse": {"functionCallId": "f1", "value": true}}]}}}}
```

FORMA-484 runs these eight as its first tests, on both sides of the bridge.

## 8. Where each name comes from

Each name is followed by its line in the file.

| Origin | File | Names |
|---|---|---|
| U | `mw/src/index.ts` | `a2ui-surface` 117, `status` 252, `debugExposure` 274, `progressTokens` 912, `attempt` 1034, `maxAttempts` 1035, `errors` 1036, `error` 1198, `attempts` 1199 |
| U | `mw/src/schema.ts` | `a2ui_operations` 827 |
| U | `mw/src/types.ts` | `a2uiAction` 149, `userAction` 150 |
| U | `mw/src/activity-snapshots.ts` | `inferenceFormat` 18 |
| S | `agui/spec/1.0/schema.json` | `messageId` 443, `activityType` 447, `content` 451, `replace` 456, `patch` 483, `context` 1588, `forwardedProps` 1593, `custom` 1963 |
| S | `a2ui/json/agent_to_renderer.json` | `version` 19, `createSurface` 22, `surfaceId` 26, `catalogId` 30, `sendDataModel` 34, `components` 38, `dataModel` 41, `updateComponents` 98, `updateDataModel` 123, `deleteSurface` 152, `callRendererFunction` 174, `agentFunctionResponse` 210 |
| S | `a2ui/json/renderer_to_agent.json` | `action` 13, `name` 17, `userMessage` 21, `sourceComponentId` 29, `timestamp` 37, `context` 42, `callAgentFunction` 61, `functionCallId` 69, `rendererFunctionResponse` 96, `error` 99 |
| S | `a2ui/json/renderer_to_agent_list_wrapper.json` | `messages` 8 |
| S | `a2ui/json/renderer_capabilities.json` | `supportedCatalogIds` 12, `inlineCatalogs` 17 |
| S | `a2ui/json/agent_capabilities.json` | `acceptsInlineCatalogs` 17 |
| S | `a2ui/json/renderer_data_model.json` | `surfaces` 11 |
| S | `a2ui/json/catalog_definition.json` | `protocolVersion` 10 |
| S | `a2ui/docs/a2ui_protocol.md` | `a2uiRendererCapabilities` 1655, `a2uiRendererDataModel` 1667 |
| F | This document, 2.3 | `forma.leftBehind` |
| F | This document, section 4 | `forma`, `surface`, `shows`, `paint`, `a2ui` |

## 9. What this means for the two build tickets

**FORMA-479, the capabilities report.** Size: S to M. It builds values. It does not place them.

- Browser: `a2uiRendererCapabilities` from the registered catalogs, with `inlineCatalogs` behind the author's option; `a2uiRendererDataModel` from live surfaces with `sendDataModel`; the context entry, with empty or full schemas.
- Server: read the capabilities; offer the agent capabilities object with `acceptsInlineCatalogs: false`. FORMA-503 adds the choice of a catalog, or the refusal (3.3).
- *Not possible:* "offered when the agent accepts them" cannot be learned from the wire in AG-UI 1.0. It is an option set by the author.
- *Unnecessary:* the server needs no code to refuse inline catalogs. It never reads them.
- There are two carriers, not one: A2UI's object for our server, and the context entry for upstream's middleware.

**FORMA-484, the bridge.** Size: M, at the upper end. Most of the risk is in the first two browser parts.

- Browser: activity content to engine (snapshot, appended delta, any other patch, dropped activity); surface ownership across activities with keep-or-rebuild; status states, closed when a run ends; the trusted flag and the two limits on the log (2.4); the queue for `error` messages and the request builder. The application starts the runs ([ARCHITECTURE.md](ARCHITECTURE.md) section 6).
- The run of a delta is not the run that made its activity, so the guard of `forma-ag-ui` has to be told that the page has it: `Run::continue_activity`.
- Server: full-paint and delta events from the builder and differ of FORMA-483; reading `a2uiAction` and `forma` by version, and choosing the kind of request. A surface whose full paint is larger than one event may be is refused, and nothing is recorded. A change for which the page has no room (2.4) is sent as a full paint. A server that keeps a `Validator` for the thread's page applies the messages of a difference to it before it sends them, and paints in full if one is refused: the differ does not know what earlier surfaces left on the page ([ARCHITECTURE.md](ARCHITECTURE.md), D21).
- *Unnecessary:* reading A2UI out of tool results, reading double-encoded text, sending status states, and taking message ids apart.
- *Left to FORMA-523:* both function pairs. The place is fixed here and the queue is shared.
- Of the two fixtures the ticket names, only `adk-express-1.0-live.json` is a stream. `a2ui-1.0-basic-catalog.json` is the catalog that goes in the context entry. The other captured streams are A2UI 0.9 or carry no A2UI, and are out of scope.
- The second run of that stream creates a live surface again under a new message id. A bridge without the ownership rule of 2.5 fails there, so the replay test covers it.
- FORMA-484 needs the reader work of FORMA-471 for dropping activities on `MESSAGES_SNAPSHOT`, and the values of FORMA-479 for the request builder.
