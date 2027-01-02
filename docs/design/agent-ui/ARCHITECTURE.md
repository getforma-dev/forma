# Agent UI architecture: the contract the four packages are built from

This is the building contract for `@getforma/ag-ui`, `@getforma/a2ui`, `forma-ag-ui` and `forma-a2ui`.
The charter and the decisions AU-1 to AU-17 are in [README.md](README.md). What Forma does with each feature of the two standards is in [PROFILE.md](PROFILE.md). How A2UI travels inside AG-UI is in [BRIDGE.md](BRIDGE.md). How a component and a catalog are declared, and what is generated from that, is in [DEFINITION.md](DEFINITION.md). The threats, the requirements AS-n and every cap are in [SECURITY.md](SECURITY.md).

The working shape comes from the proof on the reference dashboard (FORMA-452). Where this document changes that shape, a decision says so. Decisions are numbered D1 to D93, each with its reason. D74 and D75 were kept free for work that needed none. D37 is the benchmark, and stands in the [README](README.md) as AU-13.

## 1. Rules for builders

1. **One module, one job, one owning ticket.** The owner creates the file with the exports named here. Another ticket adds to a module only where a module table says "adds", or at a seam in section 10.
2. **A new export, a renamed export or a new import between modules** is a change to this document first, in the same pull request.
3. **Names are the standards' own words**: `MessageProcessor`, `SurfaceModel`, `DataModel`, `ComponentModel`, `Catalog`, `ValidationConfig`, `RunAgentInput`, event families.
4. **Files under `generated/` are written by `scripts/agent-ui-codegen/`** (FORMA-465, FORMA-475, FORMA-488) and never edited by hand. In an application, by `writeCatalog` (D23).
5. **The signature blocks are the contract.** Bodies, private helpers and test files are the builder's.
6. **No module-global mutable state.** Everything hangs off an object the application made. Three cells are the page's, each for a file that it loads later and each written once: what `basic/functions.ts` has of what reads a pattern and of what writes a date (D57, D60), and what `families/tools.ts` of `@getforma/ag-ui` has of what reads and runs a tool call (D66).

## 2. Packages and which way dependencies point

```
  @getforma/ag-ui  (base entry: imports nothing)         forma-ag-ui  (serde; Axum behind a feature)
        ▲  types only                                          ▲  optional, feature `agui`
  @getforma/a2ui/ag-ui  (the bridge)                     forma-a2ui  (serde; forma-ir behind `ssr`)
        │
        ▼
  @getforma/a2ui:   generated ◀── engine ◀── renderer ◀── basic
                                    ▲            ▲
                                  bridge      adopt, inspector, testing, approvals
                                    ▲            ▲
                                    └ conversation ┘ ──▶ @getforma/ag-ui, at run time: the one entry that loads it (D55)

  define ◀── build        in Node only: they write files that a page then imports

  @getforma/a2ui-data  ──▶  @getforma/a2ui (`.` and `./define`), @getforma/core      a catalog, as an application's own (D54)
```

| Rule | Held by |
|---|---|
| `@getforma/ag-ui` never imports `@getforma/a2ui`. Its base entry imports nothing. Only `@getforma/ag-ui/forma` imports `@getforma/core` | An import-graph test (FORMA-459; FORMA-473 extends it to `./forma`) |
| `@getforma/a2ui/ag-ui` and `./approvals` import **types** from `@getforma/ag-ui` and nothing else. `./conversation` is the one entry that imports `@getforma/ag-ui` at run time, in the three files of `conversation/` alone. No other entry names `@getforma/ag-ui`, and nothing in the package imports `./conversation` or a file of `conversation/` (D55) | The same test, on the source and on the built files (FORMA-484, FORMA-600) |
| The two files of `approvals/` import types, and each other, and nothing else that runs. What they use of core, the engine and the renderer is one list, `renderer/forms-kit.ts`, which `./approvals` and `askPerson` hand to them. `conversation/person.ts` reaches `approvals/forms.ts` by an `import()` alone (FORMA-632, section 9.4) | `packages/a2ui/tests/conversation/size.test.ts` |
| In `@getforma/a2ui` an arrow in the diagram is the only allowed import direction. `engine/` never touches the DOM. `renderer/` never imports `basic/` | A test per folder: `packages/a2ui/tests/engine/boundaries.test.ts` (FORMA-476), which also compiles `engine/` without the DOM's types; `packages/a2ui/tests/renderer/boundaries.test.ts` (FORMA-486) |
| `inspector/` imports `engine/`, `renderer/`, and of `@getforma/core` only `untrack`. No other folder imports it | `packages/a2ui/tests/inspector/production.test.ts` (FORMA-525) |
| `engine/` imports only signals and their owners from `@getforma/core`, and `renderer/` also `createList`. Only `basic/` imports what makes an element (`h`, compiled output) | The same tests |
| `forma-a2ui` may depend on `forma-ag-ui`. Never the reverse | Cargo features (sections 7 and 8) |
| `@getforma/a2ui-data` imports `@getforma/a2ui`, `@getforma/a2ui/define` and `@getforma/core`, and no file of another package. Neither of the other two packages imports it | `packages/a2ui-data/tests/catalog.test.ts` > "the package imports what an application can import, and nothing else" (FORMA-604) |

`define.ts` imports nothing. `build/` imports `define.ts` and holds the generator: the reader of a schema, the check table and the TypeScript writer. `scripts/agent-ui-codegen/` imports those three from it, so there is one generator. The vendored schemas it reads are bundled into the entry, so an application's build needs neither them nor the script. No page entry imports either of the two, and a test on the built files holds that (FORMA-488).

`packages/shared/` is private source that both packages bundle, so it adds no dependency. It holds `json.ts`, with `wellFormed` (JSON text without half a character, which many servers refuse), and `check.ts`: `check(schema, at, value)` compares a JSON value with a table and returns a list of issues. It reports and never decides (FORMA-465). Whoever needs more than the issues passes `look`, which is shown each value with its node: the engine finds the children of a component that way. `fuzz.ts` beside them is for tests, and no package bundles it (D44).

**D1. The bridge imports types only.** A page that reads AG-UI without A2UI, or draws A2UI from another transport, loads one package. The bridge takes the client's store and events as arguments, so nothing but their types crosses.

Entries. `@getforma/ag-ui`: `.` (the reader, the store and every event family, as named exports; under the condition `development` it is `development.ts`, which has what runs a tool from the start: D66), `./forma` (the store as signals), `./testing`. `@getforma/a2ui`: `./engine` (`engine/` only, no DOM), `.` (`engine/`, `renderer/`), `./basic` (18 components and 14 functions), `./basic.css` (their stylesheet, which a page links and no script imports), `./views.json` (their compiled views, which a build copies for a server and no page loads, D42), `./ag-ui` (the bridge), `./approvals` (the forms for what an agent asks, for a page that has such an agent), `./adopt` (`hydrateWhenReady` and `hydrateSurfaces`, for a page that arrives drawn: [SSR.md](SSR.md)), `./conversation` (`conversation`, which holds a page's conversation with an agent, with `tellPerson`, `askPerson`, `askYesOrNo` and `pageTools`: D55), and four that are never in a production page: `./define` (the vocabulary a catalog is declared in), `./build` (the generator, for Node), `./inspector` (the panel, D43) and `./testing`.

**D54. Forma Data is a fifth package, built as an application builds a catalog (FORMA-604, decided on 2026-12-25).** The approved plan named four packages. `@getforma/a2ui-data` is the fifth: private and on the 0.x line like the others, with `@getforma/a2ui` and `@getforma/core` as its peers. Its entries are `.` (`dataCatalog`, `createDataCatalog`), `./data.css`, `./views.json` and `./catalog.json`. [DATA-CATALOG.md](DATA-CATALOG.md) is its design, and section 10 there says what is built.

- **It uses only what an application can import.** Its catalog is declared with `./define`, its files are generated by the build's own call, its views are compiled by a build with `ssr`, and its page calls `createCatalog`. So whatever it lacked, every application lacked. Three things were added for every catalog: a rule on a list inside an object or a row ([DEFINITION.md](DEFINITION.md) section 8), the page's language and time zone for a function of `derive` (`PageLocale`), and the name of a package in the build's `catalogs` (D42). What it still works around is a list in DATA-CATALOG.md, section 10.
- **A page that does not use it pays 21 bytes gzip**, for `PageLocale`. The allowance was 60. The application's words cost nothing there: a catalog makes its functions of `derive` from them and lays them over the generated parts.
- **It is no part of the page of the ceiling.** It has an allowance of its own, 3,500 bytes gzip added to a page that draws surfaces (section 9).
- **`forma-a2ui` has the server's half**, `dataset`, without a feature and without a dependency: a table and a figure made from records. It names no component: it writes the data that the catalog declares.
- Cost if wrong: a package that nobody imports, a module of the crate that nobody calls, and one catalog id that stays served.


## 3. `@getforma/ag-ui`

### 3.1 One pipeline

Each event passes these stages in order. A stage that fails ends the run, and nothing later sees the event.

| # | Stage | Module | Does | A failure is |
|---|---|---|---|---|
| 1 | Transport | `transport.ts`, `stop.ts`, `timeout.ts` | `fetch` POST to the same origin. Stop, the two timeouts, and the stop when the page goes away | `http`, `network`, `timeout` |
| 2 | Framing | `sse.ts`, `limits.ts` | Bytes to `data` payloads by the event-stream rules. The byte and event caps are counted here | `limit`; a cut event settles the run `truncated` |
| 3 | Middleware | `client.ts` | The application's translators, on the parsed payload | `internal` |
| 4 | Enforcement | `enforce.ts` | Fails a payload nested too deep, drops an unknown type, strips an unknown property, fails a malformed known value | `limit` for the depth, else `malformed` |
| 5 | Chunk expansion | `chunks.ts` | Turns each text and tool-call chunk into the start, content and end events it stands for | `protocol` |
| 6 | Sequence check | `sequence.ts` | The run-level rules, then each family's own `check` | `protocol` |
| 7 | Reduction | `families/` | Each family that lists the type reduces it into the store | `internal` |
| 8 | Store | `store.ts` | Tells subscribers once, then calls the caller's `onEvent` | never |

Middleware runs before enforcement because the specification says so (`spec/vendor/ag-ui/upstream/docs/spec/1.0/architecture.mdx`, principle 4). Expansion sits between enforcement and the sequence check for the same reason (`basic/processing.mdx`, "Where middleware sits"). It sees every event, not only chunks, because state, step, custom and run-level events close an open chunk stream (`basic/patterns/streaming.mdx`, "Closing a chunk stream").

**D2. Stop, the timeouts, the limits, enforcement and chunk expansion are separate modules and are always in the client.** They are what makes a stream from outside safe to read (AS-5, AS-19), so no page may leave them out. A page that names only `text()` still gets its tool-call chunks expanded and checked. Enforcement covers every 1.0 event type on every page: a malformed known value must fail whether or not the page reduces that event, and one compact table is smaller than a second, unchecked path to application code.

**D3. Everything that belongs to one family of events is a module the page imports by name.** The entry is one file of named exports and the package has no side effects, so a bundler drops a family the page never names. A subpath per family would do the same with more entries to keep.

Opt-in by import: `text()`, `steps()`, `activities()`, `state()`, `tools()` with `createToolRegistry`, `interrupts()`, `snapshots()`, `metadata()`, `usage()`. Everything else in section 3.2 is always in the client. `json-patch.ts` arrives with `activities()` or `state()`. A size test bundles a page that names only `text()` and `activities()` and fails if a string of the tools is in what it loads (FORMA-470). A page that names `tools()` has the family, the selectors and what its registry knows from the start, and loads what reads and runs a call with the first call of a stream (D66).

### 3.2 Modules

All paths are under `packages/ag-ui/src/`.

| File | One job | Main exports | Owner |
|---|---|---|---|
| `index.ts`, `forma.ts`, `testing.ts` | The three entries | Named exports only. Each ticket adds its own export lines, kept sorted | FORMA-459 made them |
| `generated/types.ts` | A type for every definition of the schema | `Event`, `EventType`, `RunAgentInput`, `Message`, `Tool`, `Interrupt`, `ResumeEntry`, `TokenUsage`, `RunFinishedOutcome` | FORMA-465 |
| `generated/schema.ts`, `generated/capabilities-schema.ts` | The check tables: events and the run request; an agent's capabilities | `AG_UI_SCHEMA` with the places `EVENT` and `RUN_AGENT_INPUT`; `AG_UI_CAPABILITIES_SCHEMA` | FORMA-465 |
| `enforce.ts` | Measures the depth of the whole payload against `maxJsonDepth`, because `check` does not look inside an open value such as a state snapshot. Then runs `check(AG_UI_SCHEMA, EVENT, payload)` and decides: strip, drop or fail | `enforce`, `MalformedEventError` | FORMA-469 |
| `chunks.ts` | Chunk expansion, with one open chunk stream per lane (the main run, and each subagent) | `createChunkExpander` | FORMA-470. FORMA-522 adds reasoning chunks, which pass unexpanded until then |
| `limits.ts`, `sse.ts` | The caps and their defaults; framing, on bytes | `Limits`, `LimitError`, `resolveLimits`, `keepWithin`; `createSseDecoder` | FORMA-469 |
| `failure.ts` | The error that carries a run's failure. A malformed value, a broken rule and a passed cap each extend it, so the client reports what it catches as it is, and anything else as `internal` | `ReaderError`, `messageOf` | FORMA-470 |
| `json.ts` | What several modules ask of a JSON value: its depth, whether it is an object or a list, the keys of a pointer, an object without its undefined members, and its text as every parser reads it | `nestsDeeper`, `isContainer`, `keysOf`, `present`, `toJson` | FORMA-470 |
| `messages.ts` | A list of messages: find a call and its answer, change a call, place what a request brings. The store, `tools()` and `metadata()` use it | `callIn`, `holderOf`, `isAnswerTo`, `withCall`, `placeMissing` | FORMA-470 |
| `transport.ts`, `stop.ts`, `timeout.ts` | Three files: the request and its body; one abort signal for `stop()`, `dispose()` and `pagehide`; the silence and whole-run timers | | FORMA-469 |
| `sequence.ts` | The run-level rules, and the check that every family of open items shares | `ProtocolViolation`, `SequenceRule`, `checkItems` | FORMA-469 |
| `store.ts` | The run store, the conversation, family state | `createRunStore`, `RunStore`, `EventFamily`, `Draft`, `Conversation` | FORMA-469 |
| `client.ts` | Joins the stages and settles the run | `createAgUiClient`, `RunActiveError` | FORMA-469 |
| `version.ts` | Declares 1.0 on the request, and says what to warn about the version a producer declares | `AG_UI_PROTOCOL_VERSION`, `versionWarning` | FORMA-469; FORMA-471 adds the warning for a newer minor |
| `families/text.ts` | Text messages | `text`, `selectMessages` | FORMA-469 |
| `families/steps.ts`, `families/activities.ts` | Steps; activity snapshots and deltas | `steps`, `selectSteps`, `activities`, `selectActivities` | FORMA-469 |
| `json-patch.ts` | RFC 6902, refusing prototype keys, with the three caps on a patch. Enforcement has checked the shape of the operations. It copies only the containers on the way to a change. `state()` and `activities()` each keep the sizes of their documents for it | `applyPatch`, `DocumentSizes`; `equal` and `adopt`, which keep what says the same the same object, here and in `snapshots()` and `metadata()` | FORMA-469 lifts it; FORMA-473 completes it |
| `families/state.ts` | State snapshots and deltas | `state`, `selectState` | FORMA-469 lifts it; FORMA-473 completes it |
| `families/tools.ts` | Tool calls, as a page has them from the start: the family that a client is given, the view of each call, the two answers of a call, and what the page has of the file that comes later, with what asks for it | `tools`, `selectToolCalls`, `selectPendingToolCalls`, `ToolCallView`; `selectToolRecords`; for the package, `later`, `take`, `load`, `resultOf`, `failedResult` | FORMA-470; FORMA-518 adds the records; FORMA-637 leaves here what a page needs before its first call (D66) |
| `tools.ts` | The tools the page runs, as a page has them from the start: what it offers, the scopes, the answers that wait, and the calls that are answered | `createToolRegistry`, `ToolRegistry`, `ToolRegistryOptions`, `ToolEffect`, `ConsentRequest`, `ToolRecord`; for `development.ts`, `openRegistry` | FORMA-470; FORMA-518 adds consent; FORMA-637 |
| `tool-calls.ts`, `tool-events.ts` | The file that comes with the first call: what reads the calls of a stream into the conversation and says which wait for the page; what checks a call, asks the person, runs the tool, answers and keeps the record. It imports nothing that runs but `parameters.ts`, and is handed what it uses of the page as a list | `open`, `Kit`, `Later`, `Calls`, `Known`, `Offered`; `readCalls` | FORMA-637, from the two files above |
| `parameters.ts` | A tool's `parameters` as a table for `check`. It comes with `tool-calls.ts`, and imports nothing that runs | `readParameters` | FORMA-470 |
| `development.ts` | The entry of a build for development: the package, with a `createToolRegistry` that has the file from the start, so that `register` says at once what is wrong with `parameters` | Every name of `index.ts` | FORMA-637 |
| `families/interrupts.ts` | Pending interrupts and the resume entries; lets go of a question that another page answered; what a form shows | `interrupts`, `selectInterrupts`, `selectAnswerable`, `resume`, `PendingInterrupt` | FORMA-472, FORMA-474, FORMA-517 |
| `families/snapshots.ts`, `families/metadata.ts`, `families/usage.ts` | Three files: message snapshots reconciled by id; metadata, last write wins; token usage per provider and model | `snapshots`, `metadata`, `usage`, `selectUsage`, `RunUsage`, `TokenCounts` | FORMA-471 |
| `forma.ts` | A tracked getter over the store | `mirror` | FORMA-473 |
| `testing.ts`, `testing/agent.ts`, `testing/recorded.ts` | An agent that a test writes down, over the real framing; the runs of a recording as its answers (D48) | `scriptAgent`, `message`, `pause`, `cut`, `hang`, `refuse`, `ScriptStep`, `Script`, `Answer`, `ScriptedAgent`; `recordedAnswers` | FORMA-526 |

The schema calls the union of events `Event`, which is also the DOM's name. So the modules import it as `AgUiEvent`: `import type { Event as AgUiEvent } from './generated/types.js'`.

### 3.3 Exports

```ts
// client.ts
export function createAgUiClient(options: ClientOptions): AgUiClient;
export interface ClientOptions {
  url: string;                              // same origin
  families: readonly EventFamily[];
  limits?: Partial<Limits>; middleware?: readonly Middleware[]; fetch?: typeof fetch; store?: RunStore;
}
export interface AgUiClient {               // one client, with its store, serves one thread
  readonly store: RunStore;
  run(request: RunRequest, hooks?: RunHooks): Promise<RunResult>;   // rejects only with RunActiveError
  stop(): void;                             // the run settles `aborted`, unless it had ended
  dispose(): void;                          // stop, then drop every listener
}
export class RunActiveError extends Error {}                         // run() was called while a run is open
export type RunRequest = Omit<RunAgentInput, 'protocolVersion'>;
export type Middleware = (payload: unknown) => unknown;             // null drops the event; an absent member is left out, not undefined
export interface RunHooks { onRequest?(input: RunAgentInput): void; onEvent?(event: AgUiEvent): void; onBytes?(total: number): void }
export type RunStatus = 'idle' | 'running' | 'finished' | 'failed' | 'rejected' | 'truncated' | 'aborted';
export interface RunResult { status: Exclude<RunStatus, 'idle' | 'running'>; failure?: RunFailure; result?: unknown }
export interface RunFailure {
  kind: 'http' | 'network' | 'timeout' | 'limit' | 'malformed' | 'protocol' | 'run-error' | 'internal';
  message: string; status?: number; code?: string; rule?: SequenceRule; limit?: keyof Limits;   // code: the server's, or `REDIRECTED` for a request that was sent on and got no run there: an answer with a status below 404 (FORMA-645), or none that the page may read (D88)
  retryAfter?: number;                      // whole seconds, of an HTTP error, up to 23 days
  metadata?: Metadata;                      // of the RUN_ERROR that ended the run
}

// limits.ts — one number per reader row of SECURITY.md section 6; an application may change a number, never remove a cap
export interface Limits {                   // the response caps count across every run in one response
  maxLineBytes: number; maxEventBytes: number; maxBufferedBytes: number; maxResponseBytes: number; maxResponseEvents: number;
  idleTimeoutMs: number; responseTimeoutMs: number; maxPatchOperations: number; maxPatchedValues: number; maxJsonDepth: number;
  maxMetadataKeys: number; maxDiagnostics: number;
}

// store.ts
export interface RunStore {
  status(): RunStatus; outcome(): RunFinishedOutcome | undefined; failure(): RunFailure | undefined; warnings(): string[];
  conversation(): Message[];                // every role, in arrival order
  state<S>(family: EventFamily<S>): S;      // read it through the family's own selector, such as selectMessages(store)
  subscribe(listener: () => void): () => void;
}
export interface EventFamily<S = unknown> {
  readonly name: string;
  readonly types: readonly EventType[] | 'all';
  init(): S;
  load?(event: AgUiEvent): Promise<unknown> | undefined;   // what it has to fetch before it can read this event: the stream waits, and a rejection rejects the run (D66)
  check?(event: AgUiEvent, state: S): void;         // throws ProtocolViolation and changes nothing
  reduce(event: AgUiEvent, draft: Draft<S>): void;
  reset?(draft: Draft<S>, at: 'request' | 'run', notify: () => void): void;   // keep `notify` to tell subscribers of a change that no event brought
  start?(input: RunAgentInput, draft: Draft<S>): void;   // the request as sent, at the first RUN_STARTED of its response, after reset
  input?(state: S): Partial<RunAgentInput>;         // what this family offers for the next request
  checkRequest?(input: RunAgentInput, state: S): void;   // throws if the whole request may not be sent; changes nothing
  failed?(failure: RunFailure, draft: Draft<S>): void;   // the request failed; comes before the subscribers hear of it
}
export interface Draft<S> { state: S; readonly conversation: Conversation; readonly limits: Readonly<Limits>; warn(code: string): void }
export interface Conversation {
  get(id: string): Message | undefined;
  all(): readonly Message[];                // in arrival order
  put(message: Message): void;              // in place of the message with that id, else at the end
  replace(messages: readonly Message[]): void;
}

// sequence.ts — a family's `check` throws one; the message names the item
export class ProtocolViolation extends Error { constructor(rule: SequenceRule, message: string) }
export type SequenceRule = 'first-event' | 'event-after-close' | 'nested-run'
  | 'already-open' | 'not-open' | 'open-at-finish'          // a message, a tool call or a step
  | 'incomplete-chunk' | 'conflicting-chunk';               // thrown by chunks.ts

// families/state.ts, families/tools.ts, tools.ts
export function state(): EventFamily;                         // offers the run state as `state`
export function tools(registry?: ToolRegistry): EventFamily;  // offers definitions() as `tools` and results() as `messages`; the first event of a call brings the file that reads it (D66)
export interface ToolCallView extends ToolCall {             // what the two selectors give
  readonly open: boolean;                   // its arguments are still arriving
  readonly args?: unknown;                  // read once, when they are complete
  readonly problem?: string;                // or why they cannot be used
  readonly result?: ToolMessage;
}
export function selectToolRecords(store: RunStore): readonly ToolRecord[];
export function createToolRegistry(options?: ToolRegistryOptions): ToolRegistry;   // one for each client: its waiting answers go out with the next request of whoever has it
export interface ToolRegistryOptions {
  consent?: (request: ConsentRequest) => boolean | Promise<boolean>;   // only `true` is a yes, for this call alone
  askTogether?: boolean;                    // default false: one question at a time
}
export type ToolEffect = 'read-only' | 'side-effects';       // at run time anything but 'read-only' has side effects
export interface ConsentRequest {
  readonly tool: Tool; readonly args: unknown; readonly call: ToolCallView;   // args: frozen, and what the tool gets
  readonly signal: AbortSignal;             // aborts when an answer no longer counts
}
export interface ToolRecord {               // plain data that only the registry writes
  readonly callId: string; readonly name: string; readonly args: unknown;
  readonly effect?: ToolEffect;             // absent: the page has no such tool
  readonly ran: boolean;                    // its tool was started
  readonly askedAt?: number; readonly answer?: 'allowed' | 'refused' | 'failed' | 'unanswered';
  readonly scope?: string; readonly decidedAt?: number;
}
export interface ToolRegistry {
  register(tool: Tool, run: (args: unknown) => unknown, effect: ToolEffect): void;   // throws if it has to ask and there is no `consent`; for `parameters` that cannot be checked it throws where the file is there, which is at once in a development build
  definitions(): Tool[];
  run(call: ToolCallView): Promise<void>;   // at most once for a call; settles when the call has its answer, a refusal included, and one that says that the file did not come
  results(): ToolMessage[];                 // each one waits until the run that carried it has started
  sent(messages: readonly Message[]): void; // called by tools(): the calls these messages answer are done with
  grant(name: string, scope: string): void; // this tool runs without asking, until withdraw(name)
  withdraw(name: string): void;
  closeConsent(): void;                     // turns down what still waits for the person; called by tools() when a request is built and when a run starts
  records(): readonly ToolRecord[];         // the last 200
  connect(notify: () => void): void;        // called by tools()
}

// families/snapshots.ts, families/metadata.ts, families/usage.ts
export function snapshots(): EventFamily;
export function metadata(): EventFamily;                      // named after the families that make the items
export function usage(): EventFamily;
export function selectUsage(store: RunStore): RunUsage | undefined;   // of the last run
export type TokenCounts = Omit<TokenUsage, 'provider' | 'model'>;
export interface RunUsage { readonly entries: readonly TokenUsage[]; readonly total: TokenCounts }

// families/interrupts.ts
export function interrupts(): EventFamily;                    // refuses a request that does not answer what is pending
export function selectInterrupts(store: RunStore): readonly PendingInterrupt[];
export function selectAnswerable(store: RunStore): readonly PendingInterrupt[];   // those, and after a run that had the answers broke off the same ones again
export interface PendingInterrupt extends Interrupt { readonly expired: boolean }   // by the page's clock, when it is read
export function resume(store: RunStore, entries: readonly ResumeEntry[]): Pick<RunRequest, 'messages' | 'resume'>;   // the app adds the ids

// forma.ts — the only file that imports @getforma/core
export function mirror<T>(store: RunStore, select: (store: RunStore) => T): () => T;
```

- **How a run settles.** A response may replay earlier runs before the one that was asked for, which comes last (`events/lifecycle.mdx`). So the last run decides. An error of an earlier one reaches the application through `onEvent`, and a cut stream or a timeout never carries it as its own.

| Status | Means | `failure.kind` |
|---|---|---|
| `finished` | The last run ended in `RUN_FINISHED` | none |
| `failed` | The last run ended in `RUN_ERROR`, also one after `RUN_FINISHED` | `run-error` |
| `rejected` | The request or the reader refused it | `http`, `network`, `limit`, `malformed`, `protocol`, `internal` |
| `truncated` | The stream was cut, or a timeout ended it, before the last run ended | none, or `timeout` |
| `aborted` | `stop()`, `dispose()`, or the page went away, before the last run ended | none |

- **What ends the request late changes nothing.** Once the last event is there and nothing after it is unread, a timeout or `stop()` leaves the run as it ended. If it was a replayed run that ended, by its `runId`, the request has no answer yet, and the run settles `truncated` or `aborted`. A timeout while the body of an HTTP error is still coming settles as that error.
- **The page keeps its turns.** Queued chunks arrive without a turn of the event loop, so no press, timer or paint would run between them. So after an event or a chunk the reader waits for one, if more than 50 ms have passed since the stream opened or since the last turn it waited for. That is what lets `stop()` and the timeouts work on a flood, and the time the page spent does not count as silence. The time spent waiting for a chunk counts too, because a subscriber's microtasks run in it. The turn is a message on a channel of its own, which is closed right after it (D56). Whether a turn is due is asked before anything is awaited. So not even a microtask runs between two events of one chunk until then, and what the renderer counts until its next microtask ([SECURITY.md](SECURITY.md) section 6) is counted for the chunk and not for each event.
- **The head of a response ends the silence too.** A server may take almost all of `idleTimeoutMs` to answer, and as long again for its first event. One that sends its head and then nothing is ended as before.
- **A step that the run left open says so.** `RUN_ERROR` ends what was still open "along with the run" (`events/lifecycle.mdx`), so a step gets `open: false`, and `unfinished: true` because no `STEP_FINISHED` came. It is not called failed: several steps may be open, and the standard does not say which one is to blame. In a stream that was cut nothing ended, so there a step stays `open`.
- **When to ask again** is `retryAfter` of an HTTP failure, and nothing else of the headers is read. It is a number of seconds, or a date in GMT less the page's clock, and one that is over is 0. More than 23 days is absent, because a timer that is set for longer than 24 goes at once, and so is what cannot be read, two values too.
- **One client serves one thread.** The state and the conversation in its store belong to a thread, and both go out with the next request. So the first request that is sent settles the thread, and one for another thread is refused as `malformed` (`request/threadId`). A page that opens another conversation makes another client, with a store of its own.
- **The first request sets the baseline.** `start` gives each family the request when its first run starts. `state()` takes the request's `state` from it, because the agent computes its changes against that value (`basic/run-input.mdx`, "`state`").
- `run()` begins one microtask after the call. So when a subscriber that hears the end starts the next run, the other subscribers hear of the end first.
- **One place builds the request body: `transport.ts`.** It takes the caller's `RunRequest`, adds `protocolVersion`, enforces it, then merges what each family's `input()` offers. A member the caller set wins, so a family fills only what is absent. `messages` adds up, and so do the members of `forwardedProps.forma`. A family's messages are added unless that id is already there, or for a tool result an answer to the same call. A tool result goes directly after the message that holds its call and any results already there. Any other message goes at the end. Activity messages are left out, because the standard forbids sending them (`basic/run-input.mdx`, "`messages`"). Then the whole is enforced. So an application may pass `store.conversation()` as it is, with the person's new message after it.
- **What the page sent joins the conversation when the run starts.** No event is sure to carry the person's message or a page tool's result. So at the first `RUN_STARTED` of a response, `client.ts` puts each message of the request that the store's conversation does not hold into it, in request order, with a tool result placed as above. Only then does `results()` drop what it offered. So `conversation()` is the whole history, which the standard requires of `messages` (`basic/run-input.mdx`). A request that fails before that changes nothing, and the application sends the message again. FORMA-469 builds this. FORMA-470 proves it with tools: `packages/ag-ui/tests/tools/history.test.ts` > "the third request still carries the first user message and the page tool's result".
- Several families may list one type. They run in the order the page gave.
- **Which lane a chunk is in.** Its `subagentRunId` says, else whoever opened the item it names, else whoever has the message that a call names as its parent. The first event that names an item opens it, and a later tag does not hand it to someone else. A chunk with neither goes on with the agent's own open item of its kind, else with the only one that is open. More than one is refused as `incomplete-chunk`. Any other event closes the chunk stream of its own lane by the same rule. A repeat of `role`, `name`, `toolCallName` or `parentMessageId` must equal what the opener said, and saying what the opener left out is a conflict too (`role` left out is `assistant`).
- **A tool call is on the assistant message that `parentMessageId` names.** Without one, or if that message is somebody else's, the call gets an assistant message whose id is the call's. A call that is opened again keeps its name and its message, and a start that says otherwise gives the warning `reopened-otherwise`.
- **A call has one answer.** The first one stands, the page's or the agent's, and only a result with the same `messageId` may replace it. A second one is left out with the warning `already-answered`. A result whose id belongs to another message is left out too, and then the call still has no answer. A result for a call that no message holds is kept, with the warning `result-without-a-call`, because a page may not have the whole history.
- **Which calls are pending.** Those of the last run that have no result, once the run has finished. The reader always works this out from the stream, because the standard makes `pendingToolCallIds` the same list and lets it be absent. A call that an interrupt names in `toolCallId` is not pending: the resume entry answers it. Calls stay pending until the next run starts, so a request that fails loses none, also when the server refuses it with a `RUN_ERROR` before any run.
- **The page runs its tools itself, after the run.** `await client.run(...)`, then `await Promise.all(selectPendingToolCalls(store).map(registry.run))`, then `client.run(...)` again. Nothing runs by itself.
- **Every pending call of a page tool is answered in the next request.** These are answers with `error` set: a tool that is not registered, arguments that are not JSON or do not fit `parameters`, a tool that threw, and a call whose tool has not returned when the next request goes out. For a tool that threw, the page gets the error through `reportError` and the agent only "the tool failed". There is no time limit, because a tool may wait for a person. A result that comes after its call was answered is dropped.
- **A tool with side effects asks first (AS-7).** The one place that calls a tool waits for `consent` to give `true` for that call, or for a scope that the application gave with `grant`. The scope is read at the moment the tool starts, so a withdrawn one does not count and the person is asked instead. Nothing that comes from the stream reaches that decision. The callback is shown it, in `args` and `call`.
- **What the person saw is what runs.** `run` freezes the arguments where they are, so the callback, the record, the selectors and the tool hold one object that nobody can change. A call whose name or arguments differ when the page runs it again is another question: the first is closed and its answer no longer counts. Once the tool has started the call is used up.
- **Without a yes the agent hears one sentence**, "the person did not allow it", whether the person said no, the callback threw, or nobody answered. The record tells these apart. A question has no time limit. `tools()` closes the open ones, and those that wait their turn, when it offers for a request, because from there the agent may have read the refusal: a yes after that must not run the tool, also if the request fails. It closes them when a run starts too, because another run of the same response may answer those calls or change them. A page that leaves without another request calls `closeConsent()`. A page that is closed answers nothing: the tool did not run, and the server still has the call without an answer.
- **The records are the registry's, read through the store.** No event brings them, so `tools(registry)` puts the registry's list in its family state and keeps the `notify` that `reset` gets. They outlive a run. A store that goes on with another registry shows that one's.
- **What `parameters` may say.** `type` (one or several), `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`, `minimum`, `maximum` and `pattern`: what the table of `check.ts` can hold. `register` throws for any other keyword that restricts, so no schema is half checked. It also throws for what the table cannot hold in these: an `enum` of objects or lists, a property named by a number, and a required property that `additionalProperties: false` forbids. A required property that is not described is held to `additionalProperties`. A schema with properties and no `type` asks for an object, which is stricter than the standard. `format` and descriptions are notes.
- The conversation belongs to the store, because the client, text, tools, activities and snapshots all write messages into it.
- An enforced event that no family lists is handed to `onEvent` unreduced, with one warning per type. That is how the Later families (reasoning, subagents) pass through. A family whose `types` is `'all'` looks at every event and does not count as listing one. The run events, `RAW` and `CUSTOM` belong to no family and never warn.
- `metadata()` is such a family: it adds the metadata of an event to the message or tool call that another family has just made or changed. So the page names it after them, and an item that is not there gives the warning `metadata-not-placed`.
- **What did not change is the same object.** A patch replaces the objects and lists on the way to its change and shares the rest. A message snapshot keeps each message that says the same. An activity, and an item that takes metadata, stays the same object when the event changes nothing in it; an activity snapshot that differs replaces the whole content. A state snapshot, and the state a request carries, keep the whole state when they say the same, and replace all of it when they do not. So a page, and `mirror`, compare by identity, and nobody may change what a selector gives. An activity that a message snapshot dropped is absent from `selectActivities(store)`, and one it kept is the same object: that is all the bridge needs to know.
- **Usage is that of one run**, the standard's own boundary. `RUN_ERROR` after `RUN_FINISHED` replaces it when it carries usage. A count that one entry leaves out is absent in the total, because absent means unknown. A total for a thread is the application's sum over its runs.
- A family lists `RUN_FINISHED` to check that nothing of its own is open, and `RUN_ERROR` to close what is. `reset` clears it at the next request or run.
- **While an interrupt is pending, only its answer goes out.** `interrupts()` holds what the last run asked, until the next run starts. `checkRequest` refuses a request without one entry for each, with an entry for another, with two for one, or that resolves an expired one. The run then settles `rejected` with the kind `malformed`, and nothing is sent. The check is on the request, not in `resume()`, so an ordinary message cannot go past an open question either. A store that has read no run cannot know what is open, so there the server judges. The same holds after the server refused an answer with `INTERRUPT_ANSWERED` or `INTERRUPT_NOT_PENDING`: another page was faster, so the question goes from the store, and the next request finds out what is open now. Two interrupts with one id refuse the stream, because one answer would count for both.
- **To try again is to send the same request with a new run id**, for a question, for tool results and for answers alike. `RunHooks.onRequest` gives the request as it was sent. So `interrupts()` lets the same answers out again until a run with them has finished, also once their run has started and after the time of one is over: the server has them already.
- A warning is a code and a place, for example `stripped:TEXT_MESSAGE_CONTENT/futureProp`, `dropped-event:FUTURE_EVENT`, `newer-version:1.1` or `patch-not-applied:STATE_DELTA: /a does not resolve`. In a request the place begins with `request`.
- The request is enforced like an event before it is sent. A run id that this client already sent is refused as `malformed`, because the standard allows each one once (`basic/index.mdx`, "Identifiers"). So a second try needs a new `runId`.

**D56. A turn of the page is a message and not a timer (FORMA-611).** Browsers hold back the timers of a tab that nobody sees. Measured in Chrome 159, on a stream of one event each 100 ms:

| In a hidden tab | With `setTimeout` | With a message |
|---|---|---|
| The page keeps up with the stream | 2 to 13 ms late at the end | 2 ms |
| Each event keeps the page busy for 110 ms, 30 events | 144 seconds late at the end | 0.3 seconds, which is the page's own backlog |
| The same, 12 events, after five minutes in the background | cut by the limit of the whole response, six minutes late | not measured, and no timer is in it |

- Chrome holds back a timer with a delay, and one without a delay that five timers in a row have led to: to one a second, and after five minutes in the background to one a minute. It also counts the time that such timers work, and lets them work for one hundredth of the time that passes. A timer without a delay that follows an event of the network goes at once. So only a page with a backlog was late, and then by minutes.
- Firefox and Safari hold timers back too, by rules of their own. That was not measured: the builds of them that tests run in show every tab. `packages/ag-ui/tests/reader/stop.test.ts` has the mechanism, with a `setTimeout` that never takes less than a second.
- A message is a task like any other: presses, timers and paints run before the next one. The channel is made for one turn and closed after it, because an open port would keep a Node process alive.
- A tab that the browser froze, or a computer that sleeps, runs nothing at all. Nothing here changes that.

The other timers of the two packages stay timers, because each of them waits for time to pass:

| Timer | In a hidden tab |
|---|---|
| `timeout.ts`: silence, and the whole response | A server that is gone is noticed up to a second later. Nothing is ended too early |
| `renderer/announce.ts`: what a screen reader is told, after 150 ms, 1 s or 5 s | Said later. No reader reads a tab that is not in front |
| `renderer/accessibility.ts`: the warning of a control without a name, after 1 s | Reported later |
| `renderer/mount.ts`: a press is over, one task after it | Nobody presses there |
| `basic/choice-values.ts`: how many options a filter leaves, after 0.7 s or 5 s | Said later |
| `approvals/forms.ts`: 500 ms before a form takes a press, 200 ms before "sent", and the time of a question | A press waits up to a second longer, for a person who is not there. A question is marked as over later. The answer is judged by the clock when it is given, and by the server |
| `inspector/`: drawing the panel after 200 ms, counting what a call drew | Drawn and counted later, so what was drawn meanwhile may be counted for that call |
| `testing/agent.ts`: `pause()` | Tests only |

**D4. The run store is plain data with `subscribe`. Signals are one small file on top.** The base entry stays free of any import, so it works without Forma, and `mirror(store, select)` reads any family's selector without importing the family. What reads the getter runs again only when the selected value changed, and a list of the same items is no change. The subscription ends with the root, effect or component the mirror was made in.

## 4. `@getforma/a2ui`: the engine

### 4.1 Objects and who owns state

| Object | Owns | Written by | Read by |
|---|---|---|---|
| `MessageProcessor` | The surfaces, the catalogs, the validation settings, the report sink | The application, through `processMessages` | Everything |
| `SurfaceModel` | Its `ComponentModel` table and its `DataModel` | The processor only, through a `SurfaceControl` nothing else can get | The renderer, the bridge, the inspector |
| `ComponentModel` | One component id: its type, catalog and properties, as tracked getters | The processor | One or more instances |
| `DataModel` | A plain JSON tree with subscriptions by path | The processor, and two-way bindings | Bindings, functions, actions |
| `Catalog` | Component tables, functions, metadata. Frozen | Nobody after it is made | The processor and the renderer |

**D5. State lives in the engine and in the DOM. There is no tree of resolved nodes between them.** It would be a second copy of the surface to keep in step. The renderer keeps only which component stands where (section 5, "Instance tree"), and no value of it. Upstream's `node_resolution` suite tests that tree as an SDK interface, which the profile declines.

**D6. Catalogs are fixed when the processor is made.** There is no `addCatalog`. A page draws only from the catalogs it was built with (AU-5, AS-2), so the list is a constructor argument.

### 4.2 Modules

All paths are under `packages/a2ui/src/`.

| File | One job | Owner |
|---|---|---|
| `generated/types.ts` | A type for every definition: both message directions, the common types, the capabilities, the catalog document; `ErrorCode`, the standard's 14 codes | FORMA-475 |
| `generated/schema.ts` | `A2UI_SCHEMA`, the check table for messages to the renderer and for the common types, with a place for each definition, such as `AGENT_TO_RENDERER_MESSAGE` | FORMA-475; FORMA-488 adds `A2UI_SCHEMA_ID`, a short hash of the rows, which a generated catalog names |
| `generated/renderer-to-agent-schema.ts`, `generated/capabilities-schema.ts` | `A2UI_RENDERER_TO_AGENT_SCHEMA`; `A2UI_CAPABILITIES_SCHEMA`. Each starts with the rows of `A2UI_SCHEMA` | FORMA-475 |
| `index.ts`, `engine.ts`, `basic.ts`, `ag-ui.ts`, `inspector.ts`, `inspector-production.ts`, `testing.ts` | The entries: named exports only. `inspector-production.ts` is `./inspector` where nobody asks for the condition `development`. Each ticket adds its own export lines, kept sorted | FORMA-459 made them |
| `generated/basic-types.ts`, `generated/basic-schema.ts` | The Basic Catalog's component and function types; `A2UI_BASIC_MEMBERS`, their check table, each component and each call by a row of its own; and `A2UI_BASIC_SCHEMA`, the same with the two rows that choose among them, which no page names (D87). Imported by `basic/` only | FORMA-475; FORMA-687 parts the two tables |
| `engine/json.ts`, `engine/pointer.ts` | `Json`, `copyJson`, `jsonEquals`, own-key reads; JSON Pointer: `parsePointer`, `formatPointer`, `resolvePath`, and `dataPath` for a path that is read once and used in many scopes | FORMA-476; FORMA-565 adds `isLong` and `readable`, the length that a path or an id may have where a surface is drawn, and `isDeep`, for a path that leads nowhere |
| `engine/errors.ts`, `engine/data-model.ts` | `A2uiError`, `A2uiReport`, `reportOf`, `describeIssue`, `toWireError`; `DataModel` | FORMA-476 |
| `engine/judged.ts` | `JUDGED`: the name of the one method of the processor that only `./adopt` and the bridge call: this surface was judged elsewhere, so what an update left behind in it is no mistake of the agent's ([SSR.md](SSR.md) 4.2, [BRIDGE.md](BRIDGE.md) 2.3). `HELD`, and `Held` for its type: the switch that only `conversation` turns (D93). The environment of the surfaces has it under that name, and `Environment` does not list it, so an application is never asked for it. No entry exports either | FORMA-603; FORMA-682 adds `HELD` |
| `engine/listeners.ts` | `Listeners`: the listeners of one event, where one that throws stops no other | FORMA-476 |
| `engine/catalog.ts` | `Catalog`, `ComponentEntry`, `ComponentTable`, `FunctionEntry`, `FunctionTable`, `FunctionContext` | FORMA-476; FORMA-488 adds `extendSchema`, the rows of a generated catalog after those of `A2UI_SCHEMA`; FORMA-479 adds `document` |
| `engine/surface.ts` | `SurfaceModel`, `ComponentModel`, `SurfaceControl`, `Environment` | FORMA-476; FORMA-554 lets nothing be stored that the tree refuses |
| `engine/processor.ts` | `MessageProcessor`: read, check, commit | FORMA-476; FORMA-554 adds the check phase, the settings per rule and `complete()`; FORMA-480 adds the wrapper and the protocol version of a catalog; FORMA-563 the budget of a call |
| `engine/limits.ts` | Every engine cap of [SECURITY.md](SECURITY.md) section 6, as constants; `Work`, the count of what one processor's calls cost | FORMA-476; FORMA-563 adds `Work`; FORMA-565 adds the four caps on what a row of a template multiplies |
| `engine/validation.ts` | `ValidationConfig`, the three presets, `settingsOf` | FORMA-477 |
| `engine/check.ts` | The one reader of a table: `checkMessage` for messages and properties, `checkCall` for a call in a message and for one that runs, `refusalOf`, `references`, `describes`, `isBinding`. `dynamic.ts` and `functions.ts` import it | FORMA-477; FORMA-478 shares `checkCall`. FORMA-616 adds `loadCalled`, which asks for the file of each function that a message calls (`FunctionEntry.load`, D57), for the processor and for `adopt/surfaces.ts` |
| `engine/topology.ts` | `ComponentTree`: composition, cycles, depth, drawn nodes, references, root | FORMA-554 |
| `engine/dynamic.ts` | `Evaluation`, and `resolveDynamic`: literals, `@path`, `@@` keys, `@index`. `LATE`, the mark of a function that has no value yet, because it waits for the page or for a file of its own (D57), which no entry exports | FORMA-476; FORMA-478 adds `@call`; FORMA-511 adds `Evaluation.computed` |
| `engine/expression.ts` | `parseTemplate`: the `${...}` template parser and its limits. Imported by `basic/functions.ts` only | FORMA-556 |
| `engine/functions.ts` | `callFunction`: resolution, caller rule, user gesture, budget; `evaluateChecks`: the check rules of a component | FORMA-478 |
| `engine/coerce.ts` | `coerce`: a resolved value in the type its table asks for, for a component's property and for an argument | FORMA-478 |
| `engine/address.ts` | The one address rule of AS-6: `addressToOpen` for `openUrl`, which writes the fields of an e-mail anew, and `isMediaAddress` | FORMA-478 |
| `engine/action.ts` | `resolveAction`: an event to send | FORMA-476; FORMA-478 adds a function to run here |
| `engine/capabilities.ts` | The capabilities report and the returned data model | FORMA-479 |
| `engine/metadata.ts` | `metadataFor`: what a page attaches to an action. `formaExtension`: one of Forma's `dev_getforma_` extensions, by its version. FORMA-490 and FORMA-497 read their hints with it | FORMA-480 |
| `engine/older-keys.ts` | `readOlderKeys`: `catalogId`, `metadata`, `accessibility` and `checks` on a component, as early drafts of 1.0 wrote them, become the keys with `@`. The one place that knows them | FORMA-480 |
| `define.ts` | The entry `./define`: the vocabulary, `defineComponent`, `defineCatalog`, `fromDocument`, `keyIn`, `when`, `inPage`, `DeclaredCatalog` | FORMA-488 |
| `build/index.ts` | The entry `./build`: `writeCatalog`, `emitCatalog` (the same files as text), `CatalogError` | FORMA-488 |
| `build/published.ts` | Compares a document with the released one of its id in `published/`, and refuses any difference | FORMA-503 |
| `build/read.ts`, `build/derive.ts` | The document and its drawing notes to one model, with every refusal of [DEFINITION.md](DEFINITION.md) section 10; a rule to its type and its expression | FORMA-488 |
| `build/emit.ts`, `build/instructions.ts` | The files of one catalog; the text for a model | FORMA-488 |
| `build/model.ts`, `build/checks.ts`, `build/typescript.ts`, `build/standard.ts` | A JSON Schema as a model; the model as a check table; both as TypeScript; the standard's documents that every catalog is read with. `scripts/agent-ui-codegen/` uses them too | FORMA-465, FORMA-475; FORMA-488 moved them here |
| `generated/basic-props.ts`, `generated/basic-page.ts`, `generated/basic-server.json`, `generated/basic-instructions.md` | For the Basic Catalog, written by `scripts/agent-ui-codegen/basic.mjs`: the types its views draw with; its `parts`; its keys and rules for the server; its text for a model | FORMA-488 |

### 4.3 Exports

```ts
// engine/processor.ts
export interface ProcessorOptions<I = unknown> {
  catalogs: readonly Catalog<I>[];          // in order of preference; of two with one id the first counts, and one for another protocol version is left out
  validation?: ValidationConfig;            // default FORMA_VALIDATION
  locale?: string; timeZone?: string; now?(): Date;   // default locale: the document's language
  onOpenUrl?(url: string): boolean;         // asked before `openUrl` opens an address, with what it will open; only true opens it, so a promise refuses
}
export interface ExecutionContext { validationConfig?: Partial<ValidationConfig> }   // one call only; a rule left out is strict
export class MessageProcessor<I = unknown> {
  constructor(options: ProcessorOptions<I>);
  processMessages(messages: unknown, context?: ExecutionContext): void;   // never throws. One call has a budget of work (4.4)
  complete(surfaceId?: string): void;       // a completeness boundary: the end of a run. Reports what is missing, and settles
  settle(surfaceId?: string): void;         // the end of a run that broke off: the page says what is missing, and the agent is told nothing (FORMA-497)
  readonly catalogs: readonly Catalog<I>[]; // preferred first
  fresh(): MessageProcessor<I>;             // empty, with the same catalogs and settings: what messages come to can be tried there
  report(report: A2uiReport): void;         // for whatever carries the messages; a surface has its own
  surface(id: string): SurfaceModel<I> | undefined;   surfaceIds(): string[];
  onSurfaceCreated(listener: (surface: SurfaceModel<I>) => void): () => void;
  onSurfaceDeleted(listener: (surfaceId: string) => void): () => void;
  onReport(listener: (report: A2uiReport) => void): () => void;
  onAction(listener: (action: UserAction) => void): () => void;
  getRendererCapabilities(options?: { includeInlineCatalogs?: boolean }): Promise<RendererCapabilities>;
  getRendererDataModel(): RendererDataModel | undefined;   activeSubscriptions(): number;
  dispose(): void;                          // afterwards processMessages reports and applies nothing
}

// engine/surface.ts — made only by the processor
export class SurfaceModel<I = unknown> {
  readonly id: string;                      readonly rootId: string;          // "root"
  readonly catalogId: string | undefined;   readonly sendDataModel: boolean;  // catalogId is the surface default
  readonly environment: Environment;        // from ProcessorOptions, the same object for every surface
  readonly dataModel: DataModel;            // get, set, subscribe, activeSubscriptions: as in the proof. version: another number after each write that changed something (FORMA-565)
  component(id: string): ComponentModel<I>; // the same object for the same id, before and after it arrives, up to the cap on ids
  componentIds(): string[];                 // the components that have arrived; not tracked
  isUnresolved(id: string): boolean;        // tracked: the last run ended without this component, and it has not come since (FORMA-497)
  isSettled(id: string): boolean;           // tracked: a run has ended since this component was last sent, so a value it lacks is missing and not late (FORMA-497)
  resolveCatalog(catalogId?: string): Catalog<I> | undefined;
  metadata(): Metadata | undefined;     // tracked
  dispatch(action: UserAction): void;
  report(report: Omit<A2uiReport, 'surfaceId'>): void;
  onDisposed(listener: () => void): () => void;
}
export interface Environment {
  readonly locale: string; timeZone: string | undefined; now(): Date; onOpenUrl?(url: string): boolean;   // timeZone: written once by `./adopt`, for a page that names none and takes the server's (D67)
}
export interface ComponentModel<I = unknown> {
  readonly id: string;
  type(): string | undefined;               // tracked; undefined until the component arrives
  catalog(): Catalog<I> | undefined;        // tracked
  property(name: string): unknown;          has(name: string): boolean;       // tracked per property
  definition(): Component | undefined;   // tracked on the whole; for the inspector and tests
}
```

`property(name)` changes only when the JSON of that one property changes. An update that sends a component again with one new property wakes the readers of that property alone.

### 4.4 A message is applied whole or not at all

**D7. The unit is the message. Each one is checked against a candidate, then committed.**

1. **Read.** One message, a list, or a `{messages: [...]}` wrapper becomes a list. The wrapper holds nothing else, as its schema says; an object with more in it is read as a message. Each message is copied, `readOlderKeys` renames the older keys in the copy, and the copy is checked against `A2UI_SCHEMA`, at `AGENT_TO_RENDERER_MESSAGE`.
2. **Check.** `checkMessage` finds everything that is wrong with the message, its components and its calls, each against its own catalog. `refusalOf` says what the settings make of that: nothing, or the one error the message is refused with.
3. **Tree.** The surface's `ComponentTree` lays the incoming components over the ones it knows and judges the result. It holds ids, types and references, never a component, and nothing the page can read. If a rule is broken it takes them out again. The caps are counted here.
4. **Commit.** Only now is state written. A commit cannot fail on what the message holds.

| Case | What happens |
|---|---|
| `updateComponents` with one bad component | No component of that message is stored. The surface keeps its last valid graph |
| `createSurface` with inline data and components, one of them bad | No surface is made. A later message for that id reports `INTEGRITY_ERROR` |
| `createSurface` that passes | The data is the surface's first state. Then the components are written, and then `onSurfaceCreated` runs |
| `updateDataModel` | The tree counts the rows it would bring. Then one `DataModel.set`, which checks the whole path before it writes |
| A list or a wrapper of several messages | Each is its own transaction, in order. A refused message is reported, and the next is checked against the state that exists. The whole call is one reactive batch, so the page never draws a state between two messages |
| A listener of the application throws during a commit | The commit stands. The throw is reported with `origin: 'host'` |

**What a message costs.** The tree keeps, for each component, a bound on the levels below it and the nodes it draws, counted apart by how many lists they are repeated over. A message changes those of the components it brings and of the ones above them. So one update that is accepted costs the same on a surface of 10,000 components as on one of 100, with any preset. All of it is measured again only when the bound on the depth is passed, or while the surface holds a cycle. The nodes are counted one by one only when the longest list in the data, taken for every list, would pass the cap.

That count has a cost for data too. The tree knows the length of the longest list there ever was, and not which list is whose. So once that length, taken for every template, passes the cap, each write that brings a list counts the drawn nodes again, also when no template reads that list. Rows without a list of their own are counted in one step, whatever their number. Others are read one by one, each from its row and not from the root of the data. A write that brings no list costs nothing here.

**A refusal costs little when what is wrong can be seen from what is known.** A bound on the depth remembers the child it comes from. When a message passes the cap, the engine follows those children: if the levels are there, it refuses at once, and only a bound that is out of date makes it measure all again.

**One call has a budget of work.** A small message can still make the engine look at a whole surface, and nothing is kept from a message that is refused, so the next one like it costs the same again. So what is looked at is counted, over all messages of one `processMessages` call: 15,000,000 (`MAX_WORK`).

| Counts | As |
|---|---|
| A row, a part of a path, or a component that is visited while the drawn nodes or the reach of the root are found | 1 |
| A subscriber that a write to the data reaches, or a place below the written one that somebody watches | 1 |
| A parent that is asked whether it takes a child, a reference that is looked through for children that did not come, a component that is listed because all are measured again or looked at for a way from the root | 1 |
| A level of nested templates, each time that the counts of a child are added to those of a parent | 1. A component has one count for each level, so up to about 50 |
| A parent on the way up, a component or a reference that is measured again although the message did not bring it, and each reference that a component has fewer or more than before | 6 (`TREE_WORK`), because it takes about six times as long |
| A component that changed and is laid over the tree or taken out again, and each child that it names newly or names no more. A child that stays counts nothing | 12, because who names whom is kept twice |
| An entry of a table that is copied, see below | 1 |
| What the message itself brings, apart from the children that change | Nothing. The size of an event bounds it, at 0.2 to 0.5 s for each MB. The smaller the messages are, the more it is |

- It is a count and never a time, so the same call ends at the same message on every machine.
- It is looked at between two messages. So a message is whole or refused, as always, and the last one may go over by what one message can cost.
- Past it the rest of the call is refused with one `RECURSION_LIMIT_EXCEEDED`, which names the surface of the first message that was not applied. The others may have been for other surfaces. What was applied stays, and the next call starts with a full budget.
- What a listener of the application sends in between has a budget of its own, and counts in the call that woke it too.
- The number was chosen by measuring. A full budget is 0.2 to 1.4 s of processor time on Node 24 and an Apple M-series that is busy with other work, for every kind of message that we found. What the messages bring comes on top of that.
- A JavaScript Map finds a key more slowly each time that it was taken out before, until the Map is copied. With children that 8,300 components name, 1 MB of small messages took up to 10 s that way, most of it unseen by the budget. So a child that stays keeps its place, and the tree copies a table once a key may have been taken out of it 512 times (`MAX_GAPS`).
- 200 honest messages fit, which is what one activity may hold. The dearest that we found each add a row to nested lists that nearly fill the surface. A drawn node then counts at most 2, and 1 for each part of its list's path. So 200 writes over 10,000 nodes stay below 14,000,000 when the paths have up to five parts, however deep the lists nest.

| 200 writes that each add a row to a nearly full surface | Three parts | Five parts |
|---|---|---|
| Two lists deep | 5,900,000 | 7,800,000 |
| Three | 7,800,000 | 10,300,000 |
| Four | 8,600,000 | 11,500,000 |
| Five | 9,100,000 | 12,200,000 |
| Eight | 9,600,000 | 12,900,000 |

- Longer paths can pass the limit: five lists deep by paths of seven parts take 15,200,000. What is over is then refused, with the report.
- Upstream's largest scaling case, 4,002 messages in one call, takes 254,000.

| One event of about 1 MB | Messages | Before | Now |
|---|---|---|---|
| Updates that nest one level too deep, on 9,500 components | 7,500 | 70 s | 0.6 s. Each is refused by itself, and the budget is not used up |
| Refused updates of a parent with 9,000 children | 8,500 | 58 s | 0.3 to 0.6 s, and 47 messages were looked at |
| Refused updates that drop 40 children, each named by 8,300 others | 8,900 | 10 s | 1.3 to 1.9 s, and 7,100 messages were looked at |
| Writes that bring a row, under nested lists of 4,900 rows | 11,000 | 13 s | 0.7 s, and 1,021 messages were applied |

**Checking a message never costs one size times another.** Names and paths are the sender's, and may be as long as a message. So the path of a problem is put together only for a problem that is kept, and the problems of one rule hold at most 1,000,000 characters together, and at most 100 problems. The path of a template is read once, when its component is accepted, and never again for a row. One of more than 50 segments leads to no data, so it has no rows. A segment of 16 characters or more is no list index, and that is known without reading it. JavaScript compares two texts letter by letter, unless both are the one copy it keeps of an object's key. So a name that is looked up for every row is made that copy once, where it is read: the segments of a template's path and of a written path, and the ids of components and of the children they name (`asKey` in `engine/json.ts`). `references` and `dataPath` give such names to the renderer too. The way to a child is kept as its parts, because a name in it may be long and stand over thousands of children.

The unit is the message because the standard validates one message against one candidate graph (`a2ui_core.blueprint.md`, "Graph Validation Runs Before Mutation, Against a Candidate Graph"), and it requires the data before the components ("`createSurface` operation ordering"). It also asks for one write per top-level key, so that no subscriber hears of a replaced root. Here nobody can subscribe before the data is in place, so there is nobody to tell and the data is laid down at once. A call is not one transaction: undoing data writes and deletions across messages would be a second mechanism, and after any refused message the bridge already asks for a full paint ([BRIDGE.md](BRIDGE.md) 2.7).

### 4.5 Validation settings

**D8. Each rule that differs between two presets is one field. The fields upstream has keep upstream's names and meanings.** So a conformance case runs with exactly the settings it names, and a Forma app gets the profile's default.

```ts
// engine/validation.ts
export interface ValidationConfig {
  readonly allowUnknownElements: boolean;     readonly allowDanglingReferences: boolean;   // upstream's four
  readonly allowOrphanComponents: boolean;    readonly allowMissingRoot: boolean;
  readonly allowCycles: boolean;              readonly requireComplete: boolean;           // Forma's four
  readonly allowUnknownMessages: boolean;     readonly allowUnknownProperties: boolean;
  readonly maxDepth: number;                  // upstream's; a value above 50 is read as 50
}
export const FORMA_VALIDATION: ValidationConfig;       // the default of a Forma app
export const PERMISSIVE_VALIDATION: ValidationConfig;  // upstream's processor when it is given no validation config
export const STRICT_VALIDATION: ValidationConfig;      // upstream's STRICT_VALIDATION
```

| What arrives | Field | `FORMA_` | `PERMISSIVE_` | `STRICT_` |
|---|---|---|---|---|
| A component type or a function not in the surface's catalogs | `allowUnknownElements` | false: the message is refused | true: the fallback is drawn, or the call fails when it runs | false |
| A setting that the catalog does not give a component it knows | fixed | refused | refused | refused |
| A cycle among components | `allowCycles` | false: refused whole | true: the fallback is drawn | false |
| A child that has not arrived | `allowDanglingReferences` | true | true | false |
| A component not yet reachable from the root | `allowOrphanComponents`. As upstream has it, `allowMissingRoot` lets it through too | true | true | false |
| No root yet | `allowMissingRoot` | true | true | false |
| Still unresolved at `complete()` | `requireComplete` | true: reported | false | true |
| An unknown message kind | `allowUnknownMessages` | true: ignored, with a warning | false | false |
| An unknown property on a known message, but not in its `metadata` | `allowUnknownProperties` | true: ignored, with a warning | true: ignored, with a warning | false |
| A message that breaks the protocol's schema; duplicate ids in one message; a parent or child the catalog does not allow | fixed | refused | refused | refused |
| Depth or size beyond a cap | `maxDepth`, `engine/limits.ts` | refused | refused | refused |

- A message that carries a function call (`callRendererFunction`, `agentFunctionResponse`) is ignored with a warning until FORMA-523.
- The rules in the rows marked fixed have no field: no preset and no upstream case turns them off. A catalog that the page does not have is one of them, and so is a static `@index` outside a list template.
- The root, missing children and unreachable components are judged for the whole surface as the message leaves it, whichever message brought them. A setting of one call holds for that call.
- `complete()` reports with `INTEGRITY_ERROR` and names a component: the root when it is missing, each component that names a child that did not arrive, and each component sent since the last call that the root does not reach. A component that a later message left behind is not reported, also when both came in one run. A missing root and a missing child are reported at the end of every run until they come. At most 100 reports for a surface and a run.
- The table follows [PROFILE.md](PROFILE.md), "Validation, rule by rule". If the two differ, the profile wins and this table is corrected.
- A conformance case takes its rules from [`conformance.json`](conformance.json) ([CONFORMANCE.md](CONFORMANCE.md), "Rules for a case with no mark"): its `strictMode`, else its suite's column. An unmarked `validate` case is strict. `strict` runs `STRICT_VALIDATION`, `permissive` runs `PERMISSIVE_VALIDATION`, and `streaming` runs `STRICT_VALIDATION` with a missing child, an unreachable component and a missing root allowed. A `validationConfig` on a case or a step is laid over `STRICT_VALIDATION`, through `ExecutionContext`.
- The cap on components counts ids: those that were sent, those that a component names and those that a reader asked for, because a child that never arrives is held too. `SurfaceModel.component` gives an object past the cap that is not kept, with one warning, and a message that brings an id past it is refused.
- The engine's caps are constants, not options ([SECURITY.md](SECURITY.md) section 6): components, expanded nodes and drawn text in a surface, list index, live surfaces, expression nesting, text and parts, the `regex` bounds. Each is checked before memory grows. Drawn text is counted by the renderer, as it draws it. The drawn nodes count each row of each list, so a message that writes data can pass that cap too. A child that has not arrived counts as one node each time it is named, and a list without rows counts as one, because the renderer keeps a place for each. Apart from that count, no component may pass the cap when every list has one row, whatever the data holds. So a surface can be refused although its lists are empty now: three empty lists, each over a component that names 4,000 children, are too many. This bound is checked before any data is read, and it keeps the counts small. A row that the page itself adds is counted at the next message, and by the renderer when it draws.
- **Known limit: depth counts the components that the root does not reach.** A chain that a later message left behind still has its depth. A message that puts more below it, and so passes the cap, is refused even if what the root reaches is shallow. That takes a chain of nearly 50 levels that was left behind. Counting from the root alone would let a chain of any length wait for its root, and refuse the message that brings it. Both validators count this way.

### 4.6 The catalog object and the one checker

```ts
// engine/catalog.ts
export interface Catalog<I = unknown> {
  readonly id: string;                       // an address that carries its version (FORMA-503)
  readonly protocolVersion: '1.0';
  readonly components: Readonly<Record<string, ComponentEntry<I>>>;
  readonly functions: Readonly<Record<string, FunctionEntry>>;
  readonly document?: () => Promise<unknown>;   // the catalog as JSON Schema, loaded only when it is sent in band
}
export interface ComponentEntry<I = unknown> {
  readonly table: ComponentTable;
  readonly impl?: I;                         // what the renderer draws with; absent in a catalog that only checks
  readonly browserOnly?: boolean;            // no view for a server: `createCatalog` says so of a part with `impl` and no `draw`. The server leaves an empty box, and so does the page until it has taken over (FORMA-511)
}                                            // Catalog and ComponentEntry each also have `readonly metadata?: Metadata`
export interface ComponentTable {
  readonly schema: Schema; readonly at: number;   // a table of packages/shared/check.ts, and the component's place in it
  readonly allowedParents?: readonly string[]; readonly allowedChildren?: readonly string[];
}
export interface FunctionTable { readonly schema: Schema; readonly at: number }   // the place of the whole call, such as REQUIRED_CALL

// engine/check.ts — the only module of the engine that looks inside a table. renderer/compiled.ts reads the types of the properties
export function checkMessage(message: unknown, scope: CheckScope): Problem[];             // everything wrong with it, whatever the settings
export function refusalOf(problems: readonly Problem[], config: ValidationConfig): A2uiError | undefined;
export function references(table: ComponentTable, component: Component): Reference[];    // in order, each place once
export function describes(table: ComponentTable, name: string): boolean;                 // whether the component has a setting of this name
export function checkCall(call: { '@call'?: unknown; args?: unknown; catalogId?: unknown }, path: string, judge: Judge): { catalog: Catalog; entry: FunctionEntry } | undefined;
export interface Judge {                     // a message collects what is said; a call that runs throws at the first
  readonly surfaceId: string; catalog(id: string | undefined): Catalog | undefined;    // without an id, the default
  say(path: string, message: string, code?: ReportCode, rule?: Problem['rule']): void;
  run(schema: Schema, at: number, value: unknown, path: string, look?: Look): void;    // says what `check` finds
}
export function isBinding(value: Record<string, unknown>): boolean;                      // it has a `@path` or a `@call`
export function indexCallIn(value: unknown): string | undefined;                         // the path of a call of `@index`
export interface CheckScope { catalog(id: string): Catalog | undefined; surface(id: string): { catalogId: string | undefined } | undefined }
export interface Problem {
  code: ReportCode; message: string; path?: string; componentId?: string;
  rule?: 'allowUnknownElements' | 'allowUnknownMessages' | 'allowUnknownProperties';    // the setting that lets it through, if there is one
}
export interface Reference { way: (string | number)[]; componentId: string; template?: string }   // way: from the component, such as ['tabs', 0, 'child']
```

**D9. One small checker reads compact tables. No validator is generated per component.** A custom catalog needs the same checks at run time as the Basic Catalog, and a table per component costs far fewer bytes than a function per component.

What every module may rely on about a table, and nothing more:

- It is plain read-only data, with no function in it. A pattern is a `RegExp`; the rest is JSON. Names are looked up as own keys only.
- For each property it gives the shape of the value and whether the property is required. A mark, `r`, says what the engine does with it: `value` (may be bound), `child`, `children`, `action` or `checks`. A property with no mark is plain data.
- For each component it gives the allowed parents and children, when the catalog names any.
- It has one encoding, and it is always made from a catalog document: by the generator in this repository for the Basic Catalog (FORMA-475), by the same generator in an application's build (`writeCatalog`, FORMA-488), and by a loader in `./testing` for a document that a conformance case holds (FORMA-476).
- A page never builds a table from a message, and the loader from JSON Schema is never in a page.
- The keys of lists, defaults and derived values are not in the table. They stand beside it in `ComponentParts` ([DEFINITION.md](DEFINITION.md) section 5), and only the adapter of D23 reads them.

`ComponentTable` and `FunctionTable` are declared in `engine/catalog.ts`. Each is a `Schema` of `packages/shared/check.ts` and a place in it. A component's also has what a `Schema` cannot say: the allowed parents and children. `checkMessage` runs the shared `check` and turns its issues into `Problem`s. It takes a message that nests no deeper than the cap: the processor looks at that first, before it copies one. `references` is the only source of child references for `topology.ts`. The renderer needs none: a component places the children it has.

**What is checked before the commit.** Every call written as `{"@call": ...}` is. A call inside a `${...}` template is not: it is checked when it runs, and a failure costs that one binding. The standard draws the same line between static and dynamic references (`a2ui_protocol.md`, on `agentOnly` functions). A catalog that does not resolve is `CATALOG_NOT_FOUND` before the commit and `CATALOG_ERROR` when a call runs. So `check.ts` never needs `expression.ts`, and FORMA-477 can be built beside FORMA-556 and FORMA-478.

**Metadata is kept and never read.** What an extension adds stands under `metadata.extensions` of a surface and `@metadata.extensions` of a component. Its keys are Unicode identifiers, and `extensions` is the only key of metadata, with any settings. What a key holds is nobody's to judge: a `@path` in it is data, and so is a name such as `__proto__`. `SurfaceModel.metadata()` and `property('@metadata')` give it as it was sent. An update of a component replaces it whole. An action carries only the metadata that the page attaches (`resolveAction`): a component's own is not sent back, because the agent wrote it.

**The older keys are read once, before the check.** Early drafts of 1.0 wrote the envelope of a component without `@`, and the standard asks a renderer to read both while agents change over (`a2ui_core.blueprint.md`, "Component Envelope Keys"). The surface's default catalog reads `catalogId`, and the catalog of the component reads the other three. A name that the component has a setting of is that setting. A component with both forms is refused, as one with a setting that its catalog does not have. So there is one exception: a type that the catalog does not have, where `allowUnknownElements` lets it in. Nothing says which settings such a component has, so both keys are stored, and only the one with `@` is read. `forma-a2ui` never sends an older key, so `Validator` does not read one. `read_older_keys` is there for a server that passes on what another agent wrote, and gives the same result.

**One judge for a call.** `checkCall` says what is wrong with a call as it is written: its shape, its catalog, whether the page may call it, and its arguments. `checkMessage` and `callFunction` both ask it, so the arguments of a call that a message brought never fail when it runs. Two things are asked only when a call runs: whether a person's gesture is there, and whether the function has an implementation. One answer differs on purpose. A name that the table does not have refuses a message, as an unknown setting does. When a call runs it is passed over, because there it could only cost the binding (`packages/a2ui/tests/validation/calls.test.ts`).

**A binding stands only where the table has one.** An open object of settings lets `@path` or `@call` through as one more name, and then data that nobody checked would take the place of settings that were. So a binding there is refused with `INVALID_RESERVED_KEY`, in a component and in the arguments of a call alike. It may stand where the table says nothing, `{}`.

Two upstream `validate` cases expect the step itself to refuse a bad template: `test_expression_parser_syntax_error_unclosed_brace` and `test_expression_parser_max_depth_exceeded_error`. For these two the harness resolves every bound property after the step, and the first error report is the step's error: `EXPRESSION_ERROR` and `RECURSION_LIMIT_EXCEEDED` count as `ValidationError`. In every other case that expects an error, the error must come from `processMessages`.

**D23. The document is the centre of a catalog. An application writes it in TypeScript, and one generator writes the rest from it.** [DEFINITION.md](DEFINITION.md) has the comparison, the API and every output.

| Step | Where | Runs |
|---|---|---|
| `defineCatalog` in an application's `catalog.ts`, or `fromDocument` with a document someone else wrote, gives a `DeclaredCatalog`: the document, and the drawing notes (list keys, state, derived values) | `define.ts` | Node |
| `writeCatalog` writes `generated/` beside it: the document, the types, `page.ts`, `server.json`, the instructions | `build/` | Node: the Forma build, the CLI, or a script |
| `page.ts` calls `createCatalog`, which makes a `Catalog<ComponentImplementation>`: a table and an adapter per component, and `document` as a lazy import | `renderer/compiled.ts` | The page |
| `forma-a2ui` reads the document and `server.json`. Neither holds code | `src/catalog.rs`, `src/ssr.rs` | The server |
| With `ssr`, the build compiles each view to a module of its own (D42) | `packages/build/src/views.ts` | Node: the Forma build, and the build of `@getforma/a2ui` for the Basic Catalog |

**D42. The manifest names what a server draws a catalog with, and nothing else does (FORMA-570).** Its member `catalogs` has an entry for each catalog, under the catalog's id:

```json
"catalogs": {
  "https://example.com/catalogs/reports/v1/catalog.json": {
    "views": { "SummaryTable": "SummaryTable.aa0aef99.ir" },
    "server": { "SummaryTable": { "keys": { "rows": "id" } }, "Trend": { "browserOnly": true } }
  }
}
```

- **`views` names files, and `assets` has the digest of each**, as for the module of a page. The files stand beside the pages' modules, and `forma-server` serves no `.ir` file.
- **`server` is `server.json` itself.** A file of its own would be one that a server can forget to embed, that needs a digest, and that `forma-server` would serve to anyone who asks. Cost if wrong: a manifest that is a few kilobytes longer, which only the server reads.
- **The Basic Catalog is there too, whenever an application has a catalog**, because a surface may hold components of both. Its modules are copied out of `@getforma/a2ui` and not compiled again. An application that declares the Basic Catalog itself has its own views under that id. An application with no catalog of its own names the standard one in the build's `catalogs`, by the words that its page imports: `'@getforma/a2ui/basic'` (D49). A module that a later minor release of the compiler wrote is refused at start by an older `forma-ir` (`LOAD-108`), as any module is.
- **Only with `ssr`.** A place for a surface is in a page that the server draws, so a build without one has no use for the modules, and needs no compiler. Cost if wrong: one condition in the build.
- **No server refuses the new member.** The manifest stays schema 2. Every `forma-server` since 3.0 ignores a member that it does not know, and takes a file in `assets` that no route names.
- **In watch mode, a refused view holds back its own catalog and no other.** That catalog keeps its last good modules and notes, and the message says so. One that never had any is not in the manifest, and the message says that too.
- **A change in one view changes one module.** A change in `catalog.ts` can change more: a module holds the line of `types.ts` where each setting is declared, for the messages of the server, and those lines move.

### 4.7 Dynamic values and functions

```ts
// engine/dynamic.ts
export interface Scope { readonly path: string; readonly index?: number }   // read it each time; never copy it out
export type Read = (path: string) => Json | undefined;                      // an absolute path
export function resolveDynamic(value: unknown, evaluation: Evaluation): unknown;   // throws A2uiError
export interface Evaluation {
  readonly surface: SurfaceModel; readonly scope: Scope; readonly read: Read;      // locale and clock: surface.environment
  readonly templateCatalogId?: string;       // set only while a `${...}` template is resolved (D10)
  readonly isUserActivated: boolean;         // true only inside an action's handler, for a trusted event
  readonly inAction: boolean;                // only then may a function write data
  readonly budget: Budget;                   // each binding that is drawn, and each check rule, gets a new one, but for `input` and `values`
  readonly failed?: ((error: unknown) => void) | undefined;   // takes the failure of one binding; without it a failure is thrown
  readonly computed?: ReadonlySet<string> | undefined;        // only while a page takes over a server's drawing: the functions that the server worked out, each as `<catalog id> <name>`. Any other is late: its binding is null, its check rule is passed over, and `failed` gets the package's own mark and no error (SSR.md section 3)
}
export interface Budget { steps: number; depth: number; text: number; output: number; input: number; values: number }
export function newBudget(input?: number, values?: number): Budget;         // full, from engine/limits.ts, or with this much `input` and this many `values`

// engine/action.ts — undefined when the action ran here and nothing leaves the page
export function resolveAction(action: unknown, componentId: string, evaluation: Evaluation, metadata?: Metadata): UserAction | undefined;   // throws A2uiError

// engine/catalog.ts
export interface FunctionEntry {
  readonly returnType: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'any' | 'void' | 'validationResult';
  readonly table: FunctionTable;
  readonly allowedCallers?: 'rendererOnly' | 'agentOnly' | 'rendererOrAgent';   readonly requiresUserActivation?: boolean;
  readonly execute?: (args: Readonly<Record<string, unknown>>, context: FunctionContext) => unknown;   // one that still waits for a file of its own throws LATE, after reading something tracked
  readonly load?: () => Promise<unknown> | undefined;   // only where the code is a file of its own (D57): asks for it, once in a page. The promise never rejects. Nothing once the file is there or is given up
}
export interface FunctionContext extends Environment {
  readonly data: { get(path: string): Json | undefined; set(path: string, value: Json | undefined): void };
  resolve(part: unknown): unknown;           // a part of a template, or a list of them: a literal, `@path` or `@call`, in this call's scope and catalog
  spend(what: 'steps' | 'text' | 'output' | 'input', amount: number): void;   // from the budget of the whole evaluation; throws when it is used up
  once<T>(key: string, make: () => T): T;    // something slow to make, such as an Intl formatter, kept with the surface for this function
}

// engine/functions.ts
export function callFunction(call: FunctionCall, evaluation: Evaluation): unknown;   // throws A2uiError
export function evaluateChecks(rules: unknown, evaluation: Evaluation): CheckResults;   // the value of `@checks`; never throws
export interface CheckResults {              // upstream's names
  readonly isValid: boolean;                 // false when a rule failed as an error, or is not known yet: it disables what depends on it. A warning does not
  readonly validationErrors: readonly string[];              // the sentence of each error
  readonly validationResults: readonly ValidationResult[];   // every rule that did not pass, each with its severity. One without a severity is not known yet: its function waits for its file (D57)
}

// engine/coerce.ts — `value` may hold some of the members: coerce(table, { text }).text
export function coerce(table: FunctionTable, value: Readonly<Record<string, unknown>>, read?: (characters: number) => void): Record<string, unknown>;   // `read` hears the length of each text

// engine/address.ts
export function addressToOpen(address: unknown): string | undefined;
export function isMediaAddress(address: unknown): address is string;
```

**D10. A call resolves in the same three steps for the standard functions and an application's own.** A name that starts with `@` is a system function and needs no catalog: `@index` is the only one. Otherwise the call runs in the catalog its `catalogId` names, else in the surface default, else it fails. There is no other fallback, so a mistake in a `catalogId` cannot reach a function of the same name elsewhere.

The standard makes one exception, because a `${...}` template has no way to name a catalog. A call inside it, at any depth, runs in the catalog that the enclosing `formatString` resolved to, even when the surface default is another one (`a2ui_protocol.md`, "Mixable catalogs and component resolution logic"). `formatString` parses the template and hands its parts to `context.resolve`, which sets `templateCatalogId`. A call written as `{"@call": ...}` in an argument is resolved before the function runs, so it inherits nothing.
The other 14 standard functions are entries of the Basic Catalog (`basic/functions.ts`), so a page with only its own catalog does not load the formatters.

| Rule | Checked in | A failure is |
|---|---|---|
| The catalog does not resolve | `callFunction` | `CATALOG_ERROR` |
| An `agentOnly` function is called from the page | `callFunction` | `EXPRESSION_ERROR` |
| `requiresUserActivation` while `isUserActivated` is false | `callFunction` | `EXPRESSION_ERROR` |
| A function writes data outside an action | `FunctionContext.data.set` | `EXPRESSION_ERROR` |
| The budget runs out, in steps or in depth | `callFunction`, `expression.ts` | `RECURSION_LIMIT_EXCEEDED` |
| The catalog resolves but does not declare the function, or the function has no `execute` | `callFunction` | `EXPRESSION_ERROR`, until FORMA-523 sends such a call to the agent |
| `openUrl` with an address that AS-6 refuses, or that `onOpenUrl` refuses | `basic/functions.ts` | `EXPRESSION_ERROR` |
| An argument that the function's table does not allow, as it is written. Also a `@path` or a `@call` where the table asks for an object and has no binding, open objects and `args` itself included: what was checked would give way to what was not. It may stand where the table says nothing, `{}`. Any other name the table does not have is passed over, if it is an identifier | `checkCall`, asked by `callFunction` | `EXPRESSION_ERROR` |
| A pattern outside the standard's dialect, or that its safety check refuses | `basic/regex.ts` | `EXPRESSION_ERROR`, with upstream's word for the reason |

**The budget covers one evaluation, from the outside in.** It is 1,000 calls inside the outermost one, 100 levels of them, 10,000 characters of template text, 100,000 characters written by templates, and 10,000,000 characters in the texts that functions are given or make from an object. The last one is there because a call costs what its argument is long: 1,000 calls of `length` on one large text would hold the page for seconds. `callFunction` counts the texts among the arguments, so an application's function is covered too. A template that comes out of the data counts like one in the message, so a template that reads itself ends. The work of `regex` is taken from the calls. So is an `openUrl`, which costs more than half of them: one press opens one window and asks `onOpenUrl` once. A binding that is drawn has a budget of its own, so a list of 1,500 labels does not use up one, and so has each rule of `@checks`. Only the 10,000,000 characters are shared (`withOwnBudget`): by the bindings of one `resolveDynamic`, by the rules of one `evaluateChecks`, and by all that one drawing of a surface resolves before the page has its next turn (`View.budget`). A template draws one binding in thousands of rows, and each of them may read the same large text. What such a list may make in all is up to `Evaluation.made`, which hears the length of each text that a call has made and may end the whole value. The renderer counts it against what the surface may draw.

**An evaluation also looks at 1,000,000 values and no more** (`Budget.values`, FORMA-565). The two caps on characters let through a list of 40,000 numbers in every row of a template, or a thousand check rules: nothing in them is text. So `resolveDynamic` takes one for each entry of a list and each member of an object before it reads them, and one for each binding and each call. `evaluateChecks` takes one for each rule before it judges any, a step of work on a pattern is ten, a thing that `FunctionContext.once` makes is fifty, and each member of a check result that the standard does not name is one. It is shared exactly as the 10,000,000 characters are: by the bindings of one value, by the rules of one component, and by all that one drawing of a surface resolves and brings to a type before the page has its next turn. [SSR.md](SSR.md) section 3 holds the same number on the server. A getter that computes again in the same turn first gives back what it took (`tracked.ts`): the sum over the surface is what has a bound, and many small writes to one table cost what their messages may. One write of the data is one batch, so a getter computes once for it. A path of more than 1,024 characters is not read (`readable` in `pointer.ts`): the binding fails with `DATA_ERROR` before its path is taken apart, because each row of a template would write the whole path anew.

**Who gives a value its type.** A literal is checked when it arrives. What a binding or a call gives is not, so whoever hands it on converts it with `engine/coerce.ts`: `callFunction` calls `coerce` with the table for the arguments, and `renderer/compiled.ts` uses its `toText` and `toBoolean`. The renderer needs more than `coerce` gives: a cell of a bound list was never checked, so it is converted even where the catalog says plain text, and what does not fit is absent. The texts it hands on count against the 10,000,000 characters that one surface may draw. That is for the surface as a whole, because each row of a list or of a template may make a text of one and the same large object, and each row of a template reads it by itself. Text and booleans are converted as the standard says. A number is not: the standard functions read a decimal text as a number themselves.

**`regex` does not match with the browser's `RegExp`.** `basic/regex.ts` parses the dialect, applies the standard's safety check, and works out the match for all starting places at once, in time that grows with the pattern and the value. It asks `RegExp` only whether one character is in a class. The check is that of A2UI `c2e13e5a` (D39). A page loads the file with its first pattern (D57, section 9.3).

**D39. The safety check of `regex` is upstream's, and our matcher stays.** The text gives most numbers of the check and leaves the work budget to each implementation. Ours is that of upstream's `@a2ui/web_core`: 4 × 4,096² steps, by the same estimate. So an agent gets one answer from both. If we count otherwise, some patterns are refused here and drawn there.

- **Page and server.** `basic/regex.ts` and `forma-a2ui`'s `check_pattern` (`src/regex.rs`) give the same answers. `packages/a2ui/tests/fixtures/regex.json` has the patterns of the text, and pairs just inside and just outside each rule. 25,000 generated patterns are compared with what `@a2ui/web_core` 0.19.1 said (`scripts/a2ui-upstream-verdicts.mjs`). One difference is known: V8 takes a count over 2,147,483,647 as that number, so only the page takes `a{2147483648,2147483647}`.
- **Where the server asks.** `Surface::component` and `Surface::add` do, because whoever writes a surface in Rust can mend the pattern: it is refused before anything is sent. The model kit does, for each pattern that a model writes into a `regex` call of a component. It sends a refused one back with `EXPRESSION_ERROR`. `Validator` and `check_message` let it pass, because a page takes such a message, and then only the rule with the call fails. A pattern inside a `${...}` template, or one that is bound, is checked only on the page.
- **Where the text decides otherwise than upstream's package**, we follow the text. The package refuses all of these with `UNSUPPORTED_SYNTAX`:

| Pattern | The words of the text that allow it |
|---|---|
| `[]`, `[^]`, `[a&&b]`, `[+--]`, `[(?<[]` | "a portable subset of ECMAScript `Pattern` syntax, evaluated in Unicode mode (`u`)"; "character classes with ranges and negation". None is in the list of what is not allowed |
| `\ud83d\ude00`, `\ud83d` | "`\uHHHH`" |
| `\u{d83d}` | "`\u{H...}`" |
| `a{65536}` | "the quantifiers `* + ? {n} {n,} {n,m}`", without a largest count |

- One word differs, and no verdict: where a choice is repeated zero times inside a repeat that is refused, the package says `OVERLAPPING_ALTERNATION` and we say `NESTED_QUANTIFIER`. Rule 3 multiplies the branches "across enclosing repeat bounds", and that bound is 0.
- **Our matcher reads the value once.** It takes one character at a time, for all starting places at once, and never goes back. Its time grows with the pattern and the value. The dearest pattern that we found takes it less than a millisecond, against 4,096 characters.
- The check costs the page 1,266 bytes gzip more than the older one.

**`formatDate` shows a date as it is written**, in the zone it is written in, as the standard's cases ask, and never in the browser's zone. When the application sets `timeZone`, a date that names a moment is shown in that zone. A date without a zone never moves.

**A failure never says what a person typed.** Its message names paths and functions, and those are the agent's words, except in a template or a path that a function made from the data. So once a call has taken anything from the data, `context.resolve`, `context.data.get` and `context.data.set` replace a failure with the same code and a fixed sentence. `formatString` resolves its parts in one call, so a mistake the agent made in any of them is still named. What an application's function throws itself as an `A2uiError` is sent as it stands. The original is the report's `detail`, which stays on the page.

A failure is always a report at level error. The binding that asked becomes `null` and the other bindings keep resolving. A failed action stops (`a2ui_protocol.md`, "Failure Propagation & Recovery Rules").

A property may hold many bindings, such as the labels of `ChoicePicker.options`, and `resolveDynamic` walks them all. So the evaluation says what a failure does:

| `Evaluation.failed` | Who | A binding that fails |
|---|---|---|
| Given | A property that is drawn. The renderer passes `error => surface.report(reportOf(error, componentId))` | Is handed to `failed` and stands for `null`. Every other binding of the property resolves |
| Absent | An action, and everything inside a call | Throws |

A call and its arguments are one binding: `resolveDynamic` takes `failed` away before it looks inside one, so `callFunction` always gets an evaluation that throws.

A read gives the data model's own value, never a copy. `Json` is deeply readonly, so the compiler refuses most changes to it. It cannot refuse them after `Array.isArray`, which types the value as `any[]`: sort a copy.

**D11. A function returns a value, not a stream, and runs synchronously.** None of the standard functions needs more, and a plain value is what lets the server's evaluator (FORMA-508) give the same answers.

**D12. Reads stay fine-grained because every evaluation reads data through the `Read` it is given.** The renderer passes a `Read` that subscribes to each path as it is read and lets go of a path the next evaluation does not read. `FunctionContext.data.get` is that same `Read`, so a read deep inside nested calls is tracked too. A write tells the subscriptions at the written path, at its ancestors, and at each descendant whose value changed, and it visits no other subscription. So one data change runs only the bindings that read it.

### 4.8 Reports

**D13. One shape, one place to listen per processor, and one function that decides what the agent hears.**

```ts
// engine/errors.ts
export interface A2uiReport {
  code: ErrorCode | 'UNKNOWN_COMPONENT_TYPE' | 'CYCLIC_REFERENCE';   // the standard's 14 codes and its two renderer diagnostics
  level: 'error' | 'warning';
  origin: 'message' | 'renderer' | 'host';
  message: string;              // from a fixed table: ids and paths, never a data value or a thrown text
  surfaceId: string;            // "" when it belongs to no surface
  path?: string; componentId?: string;   // path: a JSON Pointer into the body of the operation, such as /components/0/text; for DATA_ERROR the data path
  detail?: unknown;             // local only: the thrown value, for the inspector
}
export function toWireError(report: A2uiReport): RendererError | undefined;
// for whoever catches: surface.report(reportOf(error, componentId)). An error that names a component keeps its own
export function reportOf(error: unknown, componentId?: string): Omit<A2uiReport, 'surfaceId'>;
```

| Report | `level`, `origin` | Sent to the agent |
|---|---|---|
| A message was refused, or an expression or action failed | error, message | Yes |
| Something is still unresolved at `complete()` | error, message | Yes |
| A fallback was drawn (`UNKNOWN_COMPONENT_TYPE`, `CYCLIC_REFERENCE`) | error, message | Yes |
| A component or a function of the page threw (`EXECUTION_ERROR`) | error, renderer | Yes, without the thrown text |
| An unknown message kind or property was ignored | warning, message | No |
| A function in the `derive` of a view threw | warning, message | No |
| A callback of the application threw | error, host | No |

- Everything goes to the listeners of `MessageProcessor.onReport`. The renderer and the functions report through `SurfaceModel.report`, which reaches the same sink.
- `toWireError` is the one rule for what is sent: `level` is error and `origin` is not host. The bridge queues what it returns for the next request ([BRIDGE.md](BRIDGE.md) 3.3).
- A surface reports one `(componentId, code)` pair once, until that component is sent again. Errors from a value or from the data name no component, so whoever catches one passes the id to `reportOf`. `complete()` is the exception: it goes past this rule, because a component that is missing is never sent again, and each run must hear of it. A processor gives one warning once, and at most 100 in all.
- A refused message gives one report, whatever is wrong with it. When a component has several problems, the path is the place that holds them all, and the sentence is that of the first.
- A cycle refused by validation reports `RECURSION_LIMIT_EXCEEDED`, as upstream's case `test_batch_atomic_rollback_on_candidate_topology_cycle` expects. The drawn fallback reports `CYCLIC_REFERENCE`.

## 5. `@getforma/a2ui`: the renderer kernel

All paths are under `packages/a2ui/src/renderer/`.

| File | One job | Owner |
|---|---|---|
| `types.ts` | `ComponentImplementation`, `RenderContext`, `MountOptions`, `Fallbacks` | FORMA-486; each member named below with another ticket comes with it |
| `kernel.ts` | One tree of keyed lists: a list for each child position, an instance for each component in it, rebuild on a change of type, late children, components that throw, the guards against cycles, depth and size | FORMA-486 |
| `context.ts` | The `RenderContext` of one instance: what it reads, `bind` and `checks` | FORMA-486; FORMA-488 adds `bind`, `checks`, `media`, `adopting`, `report` and a child in a list, for the component tickets to build side by side. FORMA-490 adds `openDialog` |
| `media.ts` | The rule for an address of a picture, a sound or a film: `isMediaAddress` and the page's `mediaOrigins` | FORMA-488 |
| `tracked.ts` | `tracked`: the reads of D12. The one way an instance reads its component and the data | FORMA-486 |
| `bounds.ts` | `Room`: what the surfaces that are drawn together hold, the work that they may still do in this turn, and what waits. `Bounds`: the part of one view in it, of each thing that a row of a template multiplies, the most it may hold, and what was left out and waits for room, or to be reported. `isShort` says whether anything is left out now, for the sentence of D32. `FullError`, which ends a setting as a whole (D36) | FORMA-565 |
| `children.ts` | Which components stand in a child position: the one a property names, a list of ids, a template | FORMA-486; FORMA-490 adds the key hint |
| `element.ts` | `dress`: adds attributes to the element a component returned, and hands the element out once it is there. `keepControls`: a slider stays on its value when its range changes, and checkboxes and radio buttons stay as chosen when one kind becomes the other. `keepPressable`: what stands for a button is one for the keyboard too. `nameLater`, `namesLater` and `takeRadiosOut`: radio buttons have no name while something around them is outside the document (D64) | FORMA-486; FORMA-488; FORMA-490; FORMA-491; FORMA-630 |
| `dialog.ts` | `openDialog`: a dialog inside the content box of the frame, with everything that the browser does for `showModal()`, which would cover the label (AS-12) | FORMA-490 |
| `mount.ts` | `mountSurface`, `renderSurfaces`, and the labelled frame around each surface (AS-12). `drawSurfaces` is `renderSurfaces` with what stands in the place of each surface at the start: `adopt/surfaces.ts` gives it the frames of a server, and how each is taken over | FORMA-486; FORMA-511 |
| `parts.ts` | `CatalogParts`, `ComponentParts`, `ComponentPlace`, `Handlers`, `Gesture`, `Has`: what a generated page is made of, as types; and `componentParts`, which has no code of its own | FORMA-488 |
| `compiled.ts` | `createCatalog`, and the adapter between a compiled view and a `RenderContext`: props by name, state, the values that are worked out, checks | FORMA-486 started it; FORMA-488 |
| `values.ts` | Each declared type of [DEFINITION.md](DEFINITION.md) section 7: how a value is brought to it, and the row, the object and the list that a view keeps | FORMA-488 |
| `gestures.ts` | The handlers of a view: whose event it is, `key`, `set`, `raise`, and the editing rule | FORMA-488 |
| `double-click.ts` | Which click is the second one of a double click on the same action, and which actions it may not run twice | FORMA-491 |
| `accessibility.ts` | The `@accessibility` settings: `attributesOf`, one table for every component, and `keepAccessible`, which keeps it on the page | FORMA-495 |
| `focus.ts` | `keepFocus`: the focus, the cursor and how far a box is scrolled, after a component was built again or the surface was painted again. `rest`: the focus on something that takes none by itself | FORMA-495 |
| `announce.ts` | What a person hears of an agent that goes on working: `createVoice`, the one line in which the page speaks; `hasNew`; `calm`, for all that is live in a surface | FORMA-495 |
| `fallbacks.ts` | What stands in for a component that is not drawn: the application's `pending` and `error`, or the room that the agent asked for (D32) | FORMA-497 |
| `status.ts` | What a person is told of a whole surface: `renderStatuses`, the placeholder and the failure sentence of [BRIDGE.md](BRIDGE.md) 2.6; and the sentence below a surface of which a part is missing | FORMA-497 |
| `messages.ts` | The table of what the package itself says to a person, in English, and the application's words in place of it. The sentences of the forms for an agent's questions are in `approvals/response-schema.ts`, and their names are here | FORMA-497; FORMA-687 puts the sentences of the forms with the forms |
| `describe.ts` | `describeView`, exported from `./testing` only. It also reads a tree that took a server's nodes over, which knows no comment to start from | FORMA-486; FORMA-511 |

```ts
// renderer/types.ts
export interface ComponentImplementation {
  render(context: RenderContext): unknown;             // what h() returns for its one element. Once per instance, untracked, under the instance's own owner
}
export interface RenderContext {
  readonly surfaceId: string; readonly componentId: string; readonly scope: Scope;
  prop<T = unknown>(name: string, as?: (value: unknown, count: Count) => T, rows?: boolean): () => T | undefined;   // tracked: the resolved value, in the type `as` makes of it. An `as` that makes text gives its length to `count`, and one that reads a list its length and the rows it will draw. With `rows`, a list that the agent wrote out is counted by its length first, and one that finds no room is not resolved (D64). Called once for each property, and the getter is kept: never in a function that runs again
  has(name: string): () => boolean;
  awaited(name: string): () => boolean;                // tracked: no value, and it may still come, because no run has ended since the component was last sent (FORMA-497)
  bind<T = unknown>(name: string, as?, rows?: boolean): WritableBinding<T>;   // the getter of `prop`, with a way to write
  checks(): () => readonly ValidationResult[];         // every failed result, in rule order. Without an answer: one error
  child(name: string, now?: () => unknown): Node;      // keeps one referenced component drawn. A setting, or a place in a list: tabs/0/child. `now`: what the row holds, for rows that move
  children(name: string, now?: () => unknown): Node;   // keeps a child list drawn
  rows<T>(source: () => T): () => T;                   // the same rows, or what they are made from, for a `createList` of the component's own (D14, Owners)
  action(name: string): (event?: Event, how?: 'once') => void;   // call it inside the gesture's own handler. `once`: a double click is one press
  metadata(): () => Metadata | undefined;              // (FORMA-480)
  readonly messages: Messages | undefined;             // the application's words, as given in MountOptions
  openDialog(dialog: HTMLDialogElement | null, pressed?: Element): void;  // over the rest of the surface, under the label. Never showModal(). In the handler of the person's gesture (FORMA-490). `pressed`: its target, where the person is again afterwards
  media(address: unknown): string | undefined;         // the address if AS-6 and `mediaOrigins` allow it
  text(value: unknown): string;                        // the text of any value. That of an object in the data is made once for all that show it, until the data changes (FORMA-565)
  domId(part?: string): string;                        // unique on the page: `idPrefix`, then the way from the root, or a number where that has more than 1,024 characters
  adopting(): boolean;                                 // tracked: true until the server's HTML is taken over. Always false without ./adopt (FORMA-511)
  readonly phrasing: boolean | undefined;              // true where HTML takes no block: in a component whose declaration says `phrasing`, such as a Button, however deep (D60)
  readonly verbatim: boolean | undefined;              // true in the forms for an agent's questions: a text stands as it was written (D38)
  readonly page: PageLocale;                           // `locale` and `timeZone` of the processor, as the standard's functions write. A function of `derive` gets it (FORMA-604)
  report(report: Pick<A2uiReport, 'code' | 'level' | 'message' | 'path' | 'detail'>): void;   // the rest is filled in
}
export type Count = (characters: number, values?: number, rows?: number) => void;   // what a value costs that will be drawn. Throws when the surface is full, or the drawing has looked at all it may
export interface WritableBinding<T> {
  value(): T | undefined;                              // tracked
  set(value: T): boolean;                              // writes the bound path. False without one, for a path that refuses, and once the component has left
  editing(on: boolean, text?: string): boolean;        // true: `value` stays as it is now, whatever arrives. Again after a `set`: as it is then, unless that reads other than `text`. false: it follows the data, and what was typed since the last action is written there again. Without `text` it says whether something was written that `value` had not shown, so that the field has to be written
}

// renderer/mount.ts
export function mountSurface(surface: SurfaceModel<ComponentImplementation>, host: Element, options?: MountOptions): SurfaceView;
export function renderSurfaces(
  processor: MessageProcessor<ComponentImplementation>,
  host: Element | ((surfaceId: string) => Element | undefined),
  options?: MountOptions,
): { view(surfaceId: string): SurfaceView | undefined; dispose(): void };
export interface SurfaceView { readonly element: HTMLElement; readonly instances: () => readonly Instance[]; dispose(): void }   // the frame; the tree, from the root, to read only
export interface MountOptions {
  label?: string;                                   // the application's name for the frame; no message can change it (AS-12). Default: messages.label, which is Assistant
  mediaOrigins?: readonly string[];                 // origins, each with an optional path, which counts as in the page's policy; default: the page's own. A list replaces it (AS-11)
  fallbacks?: Fallbacks;                            // upstream's shape: pending(info), error(info), each an element or nothing
  messages?: Messages;                              // the built-in words, to replace or translate, all or some
  idPrefix?: string;                                // default: a2ui-<surfaceId>
}

// renderer/fallbacks.ts
export interface Fallbacks {
  pending?(info: PendingInfo): Element | null | undefined;
  error?(info: ErrorInfo): Element | null | undefined;
}
export interface PendingInfo { componentId: string; parentComponentType?: string; lines?: number }   // lines: the agent's hint
export interface ErrorInfo { componentId: string; parentComponentType?: string; error: { type: 'unknown-type' | 'cyclic' | 'too-deep' | 'failed' | 'unresolved-reference'; componentType?: string } }

// renderer/messages.ts
export type MessageKey = 'label' | 'building' | 'failed' | 'incomplete' | 'video' | 'audio' | 'close' | 'dialog' | 'email' | 'unchecked';   // and those of the forms (D38)
export interface Messages extends Partial<Record<MessageKey, string>> { lang?: string; icons?: Record<string, string> }   // lang: of these words, if it is not the page's

// renderer/status.ts — takes the bridge's statuses as a plain getter, so it imports nothing from the bridge
export function renderStatuses(
  statuses: () => readonly { messageId: string; status: 'building' | 'retrying' | 'failed' }[],
  host: Element,
  options?: { messages?: Messages },
): () => void;                                      // returns its own disposer
```

**D14. The kernel knows a component only as `render`, and builds one tree of keyed lists.** Every place where a component may stand is a `createList` with a row for each component there. The key of a row says what is drawn in it. So a component that arrives, leaves, moves or changes its type is a row that does, and core touches that row alone.

The tree is made only of what core can describe while it takes over a server's HTML: elements, keyed lists, and functions that give a text or an attribute's value. So the tree that is mounted is also the one that FORMA-511 adopts, whole, and a component needs no second way to draw. The kernel never calls `h` and never imports a compiled template. A component written with `h()` is `{ render: (context) => h(...) }`. A compiled view is wrapped once by `compiled.ts`, which hands it the context's getters as props and hears events on the instance's own element. So how components are declared and written changes `define.ts`, `build/`, `compiled.ts` with the two files beside it, and `basic/`, and no line of the kernel.

| Concern | Decision |
|---|---|
| **Key** | `<type>:<id>`, and in a template also `:<path>/<index>`. A type from another catalog than the surface's default is `<type>@<catalog id>`. A row that the key hint tells apart has its key in the place of its index, after a `=` and written as `encodeURIComponent` writes it, with `~` as `%7E`: `Card:row:/orders/=42`. A list inside a row that moves goes on from that name: `Text:tag:/orders/=42/tags/0`. The second reference to one id in one list ends in `#1`. A server writes the key as `data-forma-key` |
| **Instance** | One per component reference, and in a template one per row. It is built again only when its key changes. Every other change reaches it through its getters. When its type changes, its bindings may run once more before it leaves, so a getter reads the component only while the component still has the instance's type and catalog |
| **Instance tree** | Each instance knows the instances in its child positions, drawn or not, and `SurfaceView.instances` gives the first. `describeView`, focus and the inspector read it. Only `kernel.ts` writes it: the published `Instance` is read-only, and the kernel's own record, `Held`, stays inside `renderer/` |
| **Instance mark** | The kernel writes `data-a2ui-id`, the component id, on each instance's element, and the server writes the same. An adapter uses it to tell its own markup from a nested component's |
| **Values** | A component gets every value in its declared type, whatever the agent bound it to. In a list of objects each field of a row is a getter of its own, because core draws a row once for a key |
| **Children in rows** | A child, or a child list, in a row of a list setting has a position named after the row: `tabs/0/child`, and with a key `panels/summary/body`. So a row that moves takes its component along. When the row leaves, so does the position. `references` in `check.ts` finds these children too, so the rules of the tree hold for them |
| **Child lists** | A list of ids is matched by id: a reorder moves nodes. An id listed twice is two instances |
| **Templates** | One instance per row of the bound list, matched by index, with the scope `<path>/<index>`. A list that grows or shrinks changes only at its end. A null row keeps its place. A template that points at another list makes other rows |
| **Key hint** | Optional, on the component that holds the template: `"@metadata": { "extensions": { "dev_getforma_key": { "version": 1, "path": "id" } } }` ([PROFILE.md](PROFILE.md), Forma's additions). `path` starts at the row, and `.` is the row itself. Rows are then matched by the text or number there, and a reorder moves nodes and makes none. A moved row keeps its instance, because its `Scope` reads `path` and `index` from a signal, and so does every list inside it. A row that has left keeps the place it had, and holds on to nothing. A row whose key is missing, longer than 200 characters or the key of another row too is matched by index, and the others are not touched by it. The hint only saves work, so a path that cannot be read, or has more than 1,024 characters, counts as no hint and is no error |
| **An open dialog** | Is moved out of its component to the end of the content box, and leaves a comment where it was. The component still owns it: it ends with the instance, and with the part of the view that drew it. `describeView` finds what is in it by the instance tree |
| **What is not drawn** | A component that has not arrived, is of an unknown type, is inside itself for the same data, or is too deep has an instance and no row, so nothing stands on the page for it. It appears in place when it can, and nothing already drawn is rebuilt. A person reads one sentence about it below the surface (D32) |
| **Fallbacks** | `pending(info)` and `error(info)`, each returning one element or nothing. An instance with one gets a row, and lives and counts like the component that it stands for. The default draws nothing. A fallback never reports: the engine or the kernel already has. It returns a new element each time. One that throws, or returns something else or an element that it gave before or that stands on the page, is reported with `origin: 'host'`, stands for nothing, and leaves it to the sentence below the surface to tell the person |
| **A component that throws** | In its body or in the first run of a binding: caught, and core disposes what was made. A comment `a2ui:failed:<id>` is its row, and `EXECUTION_ERROR` is reported. When the agent sends the component again it is drawn anew. In a later run of a binding: core tells the page's `onError`, and only that binding stops. No framework hook reaches the kernel then |
| **Reports** | What goes wrong while drawing is reported in a microtask, when the drawing is done. Whoever listens may send a message at once, and core does not tell a list that is being drawn of a change |
| **Order of writes** | A view has one queue, `View.commit`. An effect of the renderer never writes a list's signal itself: it adds the write, and the first one runs them all, one after the other. In core a write inside an effect runs the waiting effects inside that effect, so thousands of positions that each wrote for themselves would overflow the stack |
| **Owners** | A view belongs to the root or effect it was mounted in, and one that `renderSurfaces` makes to nobody else. What is made for an instance belongs to the instance, in a root that no other effect owns: core would give it to the effect that its list happened to run in, and take it down when that effect runs again (FORMA-336). The position ends its instances when they leave and when it ends itself. A `createList` of a component's own reads its rows through `rows` |
| **The cap on drawn components** | An instance counts from the moment it has a place, whether it is drawn, waits for its component or failed. It stops counting when it is about to leave, before its replacement is made. So a surface that never holds more than the cap is drawn whole. A position asks for no more references than could have a place, and of the rows of a list it leaves the first ones out: core makes its rows from the end. So a list that the page's own code or a person's typing made long costs no more than one that a message brought. There is one count: what stands in for an instance counts with it, once, and nothing is held beside the 10,000 that have a place. An instance that is stale leaves before its replacement is made: one that failed and was sent again, and one that the end of a run made an `unresolved-reference`, or the next run made awaited once more |
| **What does not fit** | D36. A view counts its components, the characters of its text, the rows of the lists in its settings and its data subscriptions (`bounds.ts`). What would pass a cap is left out whole: a component with everything below it, or one setting of a component. It is tried again when something else has left the surface, and reported once for its component when the drawing is done and it is still left out. For as long as something is left out a person is told below the surface (D32). A try is one write in `View.commit`, so each list is drawn once for all its rows |
| **The text of an object** | Made once for all that show the same object of the data, and again when `DataModel.version` has changed: data is written in place (`View.text`, `RenderContext.text`). A template of 9,998 rows that each showed one object of five million characters made that text 9,998 times |
| **A position that closes** | In a `createShow`, before its component leaves. It ends its instances and lets go of the list it followed. A getter that ends alone (`Tracked.release`) gives back its text, its rows and its subscriptions, and what waits for room is tried |
| **Teardown** | The frame leaves first, in one piece. Then every instance ends and lets go of its data. `deleteSurface`, `SurfaceView.dispose()` and the end of the owner do the same, with `activeSubscriptions()` at 0 |
| **Two surfaces on one page** | Everything hangs off a `MessageProcessor` or a `SurfaceView`. DOM ids come from `domId`. A page that draws one surface twice gives each its own `idPrefix` |
| **A full paint** | `deleteSurface` and `createSurface` with one id in one call. `renderSurfaces` leaves a comment where the old frame stood until the turn is over, and puts the new one there |
| **Focus** | A field that keeps its instance keeps focus, selection and text, also when its row moves. The view looks after that in one place, `View.commit`, so it holds for a component's own lists too. Everything else is `focus.ts`, which watches the content box and needs nothing from the kernel but whose an element is (`View.owners`). See D33 |
| **A field being edited** | While `editing(true)`, this setting of this component keeps its value for the view. The data has the new one at once, and so has every other reader of the path. The view gets it at `editing(false)`, unless the person typed since their last action on the surface. Then their words are written again, there or before the next action is sent (`Typing` in `context.ts`). What was written and reads other than the field, such as `1` for `1.`, waits until then too. The field alone is then written in any case, and `value` never passes through a value that nobody wrote. `gestures.ts` does both ([DEFINITION.md](DEFINITION.md) section 7) |
| **Accessibility** | After `render`, `accessibility.ts` puts `@accessibility` on the instance's element: `live` and `hidden`. `label` and `description` go on the element that the view marks with `data-control`, or else on the same one. A component takes its default name from the text that is seen: a label, a legend, the words on a button. See D33 |
| **Actions** | The handler that `action(name)` returns resolves and dispatches synchronously. `isUserActivated` is `event.isTrusted === true`: a call with no event, or with a made-up one, is not a gesture. With `'once'` the second click of a double click runs nothing when the first one ran the same action, unless that is a function that needs no gesture ([DEFINITION.md](DEFINITION.md) section 9) |
| **Workarounds** | Each carries a comment naming its ticket from FORMA-453, so that FORMA-541 can find it |

**D32. While a surface arrives nothing speaks but the room that is kept, and what stays missing is said once, below the surface.** Upstream asks that a component that cannot be drawn takes no space, and a person must still learn that something is missing. Both hold when the sentence stands in the application's part of the frame, under the box that components are drawn in. One sentence stands for all that is missing: ten holes are no more news than one, and why is in the reports.

| Moment | What is on the page |
|---|---|
| A child has not arrived, and the run is open | Nothing, and no space. If the component that names it has the placeholder hint, an empty box as high as the hint says. If the application has `pending`, what that returns |
| The run is over: `complete()`, or `settle()` for one that broke off | The boxes and what `pending` gave are gone. The state is `unresolved-reference`, which goes to `error`. It stays so until the component arrives, also during the next run, so nothing flickers |
| A Video or an AudioPlayer has no address yet | Nothing is said until a run has ended since the component was last sent, also when it was sent again as it was: a full paint of a surface that is on the page empties its data and fills it again. Then its own sentence: "This video is not available." It stands until the address is there or the agent sends another component. An address that the page refuses is said at once: it will not get better |
| Something cannot be drawn, and the application has no `error` | "Part of this could not be shown.", or "This could not be shown." when the root is what is missing. Once for a surface, in a `role="status"`. It goes when nothing is missing any more. The same sentence stands while something is left out because the surface holds as much as it may, or because one drawing had done all its work (D36). No fallback is asked for that: nothing is wrong with the component |
| The same, with `error` | What that returns, in place. The sentence is then the application's business, also when it returns null |
| Another surface is being made, or failed | `renderStatuses`: one sentence and one box for all that are being made; after that one sentence if any failed. In one element the surfaces come first, then the status, then the questions of the agent, in whichever order the application asks for them (`endOf` in `status.ts`): what comes later is put in its place, and the status is never moved, because a screen reader may read a live region again, or lose it, when it moves. Failures of an earlier run stay in `statuses()` as long as their activity does, and a page that shows one line for the last question leaves out the entries that were there before it: an entry that did not change is the same object. That is also so for an activity that fails again with nothing in between, so such a page does not show the second failure. A surface that was refused and is there now has no entry ([BRIDGE.md](BRIDGE.md) 2.6) |

- **The placeholder hint** is on the component that names the children, because a component that has not arrived cannot say anything: `"@metadata": { "extensions": { "dev_getforma_placeholder": { "version": 1, "lines": { "chart": 12, "note": 2 } } } }`. `lines` gives for a child's id how many lines of text it will be about as high as, at most 40. A child in a template has the room once for each row. What is no positive number keeps no room, and is no error. The hint counts when the child is first met, so it comes with the component that first names the child. One that is sent later keeps no room for a child that is already awaited.
- **Measured:** 30 texts that come in a mixed order push what is already there by 346 lines together, by 136 with a hint that is wrong for half of them, and by 0 with a right one. In the order of the page nothing is pushed with or without.
- **No status says that all is well.** Nobody here can know it: a component may be drawn and wrong.
- **Nothing moves.** No part has an animation. A stylesheet that adds one puts it behind `prefers-reduced-motion`. The classes for it are `a2ui-placeholder` (in a surface and in a status), `a2ui-status` with `a2ui-status-text`, and `a2ui-surface-notice`. The one style set in code is the height of the box.
- **Every word that the package says is in `messages.ts`, and those of the forms for an agent's questions are in `approvals/response-schema.ts`**, so that they come to a page with its first question (section 9.21). A test finds the next word that is in neither. An application replaces all or some. A name in braces, as in `{left} of {all}`, is where a value goes, so another language can put it in another order. A sentence that is still English is marked `lang="en"`, and the application's with `messages.lang` if it gives one. The sentence of the function `email`, and what stands at a field whose rule could not be worked out, are in the table too and have no mark: they stand where the agent's own sentences do. A date outside its limits is told in the browser's words, which are in the person's language already.
- **A server draws none of this** ([SSR.md](SSR.md) section 2), so no fallback is asked for while the page takes over its HTML.

Cost if wrong: a person is told below the surface and not at the hole. An application that wants it there has `error`.

**D15. `describeView` is the renderer's test surface.** Upstream's adapter cases ask for the view tree, identity across updates and the count of live subscriptions. It reads the instance tree and holds it against the elements on the page, and it throws when the two differ. So a test cannot pass on what the kernel only believes.

**D33. What a person hears, and where they are, is the renderer's business and not each component's.** An agent composes a screen that nobody has looked at, so each rule here holds for every arrangement, and for the components of an application too.

| `@accessibility` | On the page |
|---|---|
| `label` | `aria-label` on the control, over everything that the view names it with. An element that can have no name, such as a `div` or a `span`, becomes a `group`, and a picture an `img`. What stands in a group is still read |
| `description` | `aria-description` on the control. A browser that finds `aria-describedby` does not look at it, so that one goes, and the error or the advice of the field is read after the description |
| `live` | `aria-live` on the component's element |
| `hidden` | `aria-hidden` and `inert` on the component's element |

`packages/a2ui/tests/fixtures/accessibility.json` has a row for each case, and rows for what an agent may send: an empty text, a number, the name of the frame. The page is tested against it, and so is a server ([SSR.md](SSR.md) section 2).

| What an agent cannot do with it | How |
|---|---|
| Hide a control that can still be used | What is hidden is `inert`: nobody can use it, not only those who are not told of it. An open dialog closes when its Modal is hidden, or something around that, because it does not stand in it on the page |
| Give a button a name that hides what it does | The standard says that a label MUST win over the words on a control: "Submit" with the label "Send Form" is "Send Form". So it wins. Where the words are not in the label, they are read right after it, as the start of the description: "Cancel, button, Delete everything". One letter or a sign, such as the "X" on a button that closes, is no word. A number is one. Whole words are compared, one after the other: "No" is not in "I know". That looks at 200 characters of each ([SECURITY.md](SECURITY.md) section 6). Longer words on a control are read after the label in any case, unless the two are the same text. The agent's own description does not count as saying them, because it can turn them around: "Save, button, Delete. Nothing to delete". It is the name of the button that counts, also when the label is on a text in it, and of every button around that text: the outer one of two is the first that the Tab key reaches. A text that the agent hid in a button is still seen, so it counts as well. All this is looked at again when a name in the button comes late, as the description of a picture does after a takeover. A button without a label and a description, and with no settings on anything in it, is left as its view made it |
| Take the name of the frame | A label that says the same as the application's label of the frame, whatever its case, its width and its signs, is no label. A dialog that is named by the words that open it is called "Dialog" then. And nothing in a surface is a region |
| Shout | All that is live in a surface is held back together: the regions of the agent, and the lines for the errors of the fields, whose sentences are the agent's too. The first change is heard, then what changed by the time it is quiet. That is about two announcements in five seconds, if the agent waits a second between its changes, and one in 30 seconds while it never does. One announcement has 1,000 characters at the most, and a region in another one is not said twice. The browser reads the first change by itself only if it brings no more text than that into one region. Otherwise all are silent at once and the page says it. Names of pictures and of controls in a region are not counted. An agent that moves the focus of a person, or takes it away, does not make its change theirs. All these numbers are for one surface: an agent with many can be heard once from each of them |

| Focus | Decision |
|---|---|
| The same component comes again | It has the type and the id of the one that left, and is in the same row of the data, by its key if there is a key hint. The person is then in the same control of it, with the cursor and the selection. This holds for a change of its place, of what is around it, of its variant, and for a full paint by `renderSurfaces` |
| It comes later | For five seconds the page waits for it, so a paint may arrive in parts. Not when the person has gone on |
| It does not come | The focus rests on the nearest component around it that is still there, or on the frame, which says its label. Never on another control, which would take the next key that the person presses. That includes a control in the application's fallback for another component. The Tab key goes on from there |
| It becomes hidden | The same. A person in a dialog that closes for this is at the frame |
| Something else has the focus | It keeps it, wherever that is on the page. A surface that is deleted for good takes nobody anywhere |
| An open dialog | Gives the focus back itself when it closes. After a full paint it is closed, and the focus rests on its Modal |
| Tabs after a full paint | A full paint loses which tab was open, so the first one is. The person is still on the tab that they were on, and opens it with the Enter key |
| Scrolling | A box or a text that a person scrolled is scrolled as far again, after a full paint and when its own row moves |

| What is announced | How often |
|---|---|
| A component is there that was not there before: "Assistant: new content" | When nothing new came for a second, and not again for five. Once for all surfaces of one `renderSurfaces` call. Not for what a person opens themselves, not for new text in what is there, not for what comes into a live region that tells of it, and not for the surfaces that a page starts with. A live region tells of no picture, no button without words and no field that only `@accessibility` names, if it comes alone, and of nothing behind an open dialog, so those are announced like anything else |
| A region that the agent calls live, and the error of a field that changes by itself | The browser reads the first change, or the page says it when it is more than one region or a long text. All of them are silent 0.15 seconds later, or as soon as something else changes, until nothing changed for a second. The page then says what came into them: each component that is new and each text that changed, in the order of the page, by the words that it has then, and never what stood there before. So in a long conversation a person hears the new messages, and nothing of a row that only moved. Of a text that begins as before for more than 100 characters it says the rest, with the whole of a word that it had stopped in. This holds for rich text too, which changes in place as it grows. A template list that drops or adds rows at the front needs the key hint for this: without it every text moves on by one row, so all of them have changed. A first change that something else followed within the 0.15 seconds is said again with it, because a reader may not have come to it |
| The error of a field that a person uses | At once, whatever else is held back, and before it: when they leave the field with a key, a mouse or a finger, also for something outside the surface, or change what they picked. A reader that moves the focus without any of these is told as of a change by the agent ([DEFINITION.md](DEFINITION.md) section 9) |
| How many options a filter leaves | 0.7 seconds after the last key. When the agent changes the options, not again for five seconds |

- **Why the page speaks for a live region.** `aria-busy` is meant for this. But some readers never say what changed while it was there, and others hide the region meanwhile. A text that comes into a line which is there already is heard by all of them.
- **A control without a name is a warning in development**, one second after it was drawn: a ChoicePicker, a Slider or a DateTimeInput without `label`, a Video without `@accessibility`, a Button without words.
- **Cost if wrong:** the attributes are one table and the three files hang on two lines of the kernel. Whether each reader does what Chrome tells it is what [A11Y-CHECK.md](A11Y-CHECK.md) is for.

**D36. What a row of a template multiplies is counted for the surface, and what does not fit is left out whole (FORMA-565).** A template draws one component for each row of a list, so whatever one row may ask for has a bound on the sum, or a message of a few hundred bytes asks for gigabytes. [SECURITY.md](SECURITY.md) section 6 has the list, each with its dearest message. These choices are in it.

- **Each surface has its own numbers, and all of one `renderSurfaces` have three times as much together** (`Room`, `MAX_TOGETHER`). One message may bring 32 of them, so with a number for each alone it could ask for 32 times that number. One number for all would cut a table because an earlier answer was large. Work is counted in the same way. And a surface is drawn at the end of the call of `processMessages` that made it, and not at all if it is gone by then: one message may make a surface and delete it again a hundred times, which holds nothing in the end. Whoever reads the page after the call finds it drawn. Two do not: a listener of `onSurfaceCreated`, which runs during the call, and an application that makes the call in a `batch` of its own, before that ends.
- **A bound counts things or work, never time.** So every machine leaves the same things out. What is held is counted for the view and given back when its holder leaves. Work is counted for one drawing, which is one turn of the page. What computes again in it counts once, with what it took last.
- **The unit is a setting, or a component with all below it.** A list is drawn with all its rows or none, and a setting whose bindings run into a limit is absent, never resolved in part: `Evaluation.failed` hands a `FullError`, and any failure after the drawing has used up its work, on to end the whole value. A component is left out whole when it has no place.
- **What was left out for room is tried again when something else leaves.** What came back may close a part of its component. Then something leaves during the try, and what still waits is tried once more. What a drawing left out for its work is not tried again by itself: the same work one turn later would be the work of a longer drawing. It comes back when its component or the data it had read changes, or with the other things that wait. A report waits for that try, so what was drawn too early in one drawing is not reported. The report puts the surface in doubt, so the next request asks for a full paint ([BRIDGE.md](BRIDGE.md) 2.7).
- **The limit on paths and ids is where a surface is drawn, not where a message is checked.** `forma-a2ui` refuses a message whose path or id has more than 1,024 bytes. The engine takes one as long as a message: it reads a name once, and its tests hold that a message costs its size (`packages/a2ui/tests/validation/caps.test.ts`). What repeats a path for every row is drawing. So a binding or a template with a longer path reads nothing, a component with a longer id is not drawn, and both are reported. The page counts characters of a JavaScript string, which are never more than the bytes, so whatever the server lets through is drawn.
- **What would multiply is made short where nobody reads it.** A DOM id tells instances apart and says nothing, so a way from the root of more than 1,024 characters is a number of the view. To count the ways as text left fields out for their names, and every component that writes a second id would have had to count it too. A server cannot know the number, so it does not serve such a surface ([SSR.md](SSR.md) section 3).
- **There is one count of components.** A component counts from the moment it has a place, whether it is drawn, has not arrived, is unknown or stands inside itself, and what stands in for it counts with it. It gives the place back before what comes instead is made. A second count, of 20,000 that were held beside the 10,000 that were drawn, solved the same fault and is gone: with it a list that was cut stayed cut when there was room again.
- **A person is told, and nothing else changes for them.** "Part of this could not be shown." stands below the surface while a component or a setting is left out, for room or for the work of a drawing, and goes when it is there (D32). The kernel knows it from what waits in `Bounds`. A setting that is left out is read by the kernel from then on, because the part of the component that shows it may be closed, and nobody else would find out that it fits.
- **What reads the page again reads a part of it.** Some rules look at what is drawn and not at a setting: what a button says for a screen reader, which control a name belongs to, what a live region will say. Each is asked again by everything around it, so each reads a bounded part: the first 1,000 nodes and characters of a button with the names in it, the first 200 characters of a name and of the words that it should say, a component's own markup, the nodes that are still on the page.

## 6. `basic/`, the bridge, the inspector and testing

All paths are under `packages/a2ui/src/`.

| File | One job | Owner |
|---|---|---|
| `adopt/surfaces.ts` | `hydrateSurfaces`, the entry `./adopt`, and `hydrateWhenReady`, which first waits for the files of the functions that the frames call (FORMA-616) ([SSR.md](SSR.md) 4.2). It reads the block, compares the settings, takes out what a person entered and enters it again, and hands the tree of `drawRoot` to core's `hydrateIsland` inside the frame that `renderer/mount.ts` wires. It holds no code that adopts or draws. It is no file of `renderer/`, which imports no way to draw an element or to take one over | FORMA-511 |
| `adopt/why.ts` | What a developer is told when a page did not keep what a server drew: the sentences for each refusal, with the settings that differ and what core found. `surfaces.ts` names it only in a build for development (D67) | FORMA-639 |
| `basic/index.ts` | `basicCatalog`, `BASIC_CATALOG_ID`, and `createBasicCatalog`, which lays an application's replacements over the generated `parts` ([DEFINITION.md](DEFINITION.md) section 9). `createCatalog` over those, the functions, and `root`, which applies `weight` | FORMA-486; FORMA-488 |
| `basic/catalog.ts` | `fromDocument` with upstream's document: the entries of [DEFINITION.md](DEFINITION.md) section 9. Runs in Node only | FORMA-488 |
| `basic/{Text,Image,Icon,Divider,Video,AudioPlayer}.tsx` | The display set | FORMA-488 writes Text; FORMA-489 |
| `basic/media-values.ts`, `basic/icon-values.ts`, `basic/icons.ts` | Whether a picture, a film or a sound is there; where the drawing of an icon comes from, and when it says its name; the default icon set, loaded with the first icon | FORMA-489 |
| `basic/words.ts` | How a view of the package gets its words from the table of `renderer/messages.ts` | FORMA-497 |
| `basic/rich-text.ts`, `basic/markdown.ts` | The Text of `basicCatalog`, which builds DOM nodes from what an agent wrote and takes over those of a server; a part of Markdown, read into a tree | FORMA-489. FORMA-622 makes it the default, in the page and on a server, and `basic/index.ts` exports `plainText` for a page that wants the text as written (D60) |
| `basic/{Row,Column,List,Card,Tabs,Modal}.tsx` | The layout set | FORMA-488 writes the first four; FORMA-490 |
| `basic/{Button,CheckBox,ChoicePicker,Slider}.tsx`, `basic/slider-values.ts`; `basic/{TextField,DateTimeInput}.tsx` | The choice set, and the numbers of a slider; the text set | FORMA-488 writes Button; FORMA-491; FORMA-492 |
| `basic/typed-values.ts`, `basic/notes.ts`, `basic/text-values.ts`, `basic/date-time-values.ts` | When a check is held against the person in one of the five fields (D84), and its sentences under each; the decimal comma, and a secret that stays out of the markup; ISO 8601 and what a native control holds, both ways, and the browser's sentence for a date outside its limits | FORMA-492 |
| `basic/functions.ts` | The 14 standard functions of the catalog, as one record, `functions` | FORMA-478. FORMA-616 adds the cell for what reads a pattern, and `load` of `regex`, which asks for it (D57). FORMA-622 adds the same for what writes a date, and `load` of `formatDate` (D60) |
| `basic/regex.ts`, `basic/date.ts` | The patterns of `regex`: dialect, safety check, match; the patterns of `formatDate` | FORMA-478. FORMA-616 makes `regex.ts` a file that a page loads with its first pattern: it imports nothing, and `basic/functions.ts` hands it the engine's error and caps (D57). FORMA-622 does the same with `date.ts`, for the first date (D60) |
| `basic/basic.css` | The one stylesheet of the Basic Catalog, published as `@getforma/a2ui/basic.css`: one cascade layer, the `--a2ui-*` properties read by name, logical properties, no rule outside of what the package draws (D34) | FORMA-496 |
| `bridge/index.ts` | `createSurfaceBridge`: follows the store, knows whose a surface is and whether it can be trusted, and keeps what waits for the next request | FORMA-484 |
| `bridge/repaint.ts`, `bridge/carriage.ts` | What takes a live surface to the state of a new full paint; the field names of [BRIDGE.md](BRIDGE.md), read and written in one place | FORMA-484 |
| `approvals/forms.ts` | What the last run asked, as forms, and the answers on their way to the client: `drawInterrupts`, which is `renderInterrupts` with the list of `renderer/forms-kit.ts` before its arguments, and `openForms`, the same for `askPerson` with the catalog found | FORMA-517. FORMA-632 hands it the list, so that a page can load it with the first question |
| `renderer/forms-kit.ts` | `KIT`: what the forms use of core, the engine and the renderer, as one list in a fixed order. Only a page that names `renderInterrupts` or `askPerson` carries it | FORMA-632 |
| `conversation/index.ts` | `conversation`, the entry `./conversation` (D55): the engine, the client and the bridge of one page, what a server drew, and the one door that every request goes through. `Outcome`. It sends no state, and names the last run that it has | FORMA-600. FORMA-624 adds the mark on the place while a request is on its way |
| `conversation/person.ts`, `conversation/tools.ts` | `tellPerson`, `askPerson` and `askYesOrNo`: a sentence for each outcome and each code of the two crates, every question as a form that comes with the first one, and a question with two buttons; `pageTools`, a tool registry as a conversation takes it. `showTalk`, for what was said, that the agent works and the field to talk. Each is paid by a page that names it | FORMA-600. FORMA-657 adds `showTalk`. FORMA-632 adds `askPerson`, and one place for what both ways of asking do with the view and the focus |
| `approvals/response-schema.ts` | Which response schemas become a form, its fields, and whether an entry fits: `schemaReader`, which takes the list and gives `formOf` | FORMA-517, FORMA-632 |
| `inspector/inspect.ts`, `inspector/watch.ts` | `inspect`, which joins the parts; what listens to the client, the engine and the data of each surface, and lets everything through as it came | FORMA-525 |
| `inspector/log.ts`, `inspector/meter.ts` | What is kept, as text and under caps; what a call built anew, changed in place and left alone, from the DOM alone | FORMA-525 |
| `inspector/recording.ts`, `inspector/engine.ts`, `inspector/replay.ts` | A recording and how it is read back; what changes a surface as plain data, and an engine that does it again; `replay`, which draws it | FORMA-525 |
| `inspector/scrub.ts`, `inspector/words.ts` | The stand-ins of an exported file; the words of the standards that stay in it | FORMA-525 |
| `inspector/panel.ts`, `inspector/desk.ts`, `inspector/{runs,events,messages,surfaces,problems,replay}-tab.ts`, `inspector/frame.ts` | The panel, what its tabs share, each tab, and the page of its own in which a replay stands | FORMA-525 |
| `inspector/parts.ts`, `inspector/style.ts`, `inspector/surfaces.ts`, `inspector/explain.ts` | The list that draws only the rows in sight, and a value as a tree; the look; what a surface shows and reads; what each code means | FORMA-525 |
| `testing/catalog.ts` | The catalog loader from JSON Schema, `catalogFromDocument`. `describeView` is in `renderer/describe.ts` | FORMA-476, FORMA-486 |
| `testing/screen.ts`, `testing/recorded.ts`, `testing/paint.ts` | `openScreen` and `drawSurface`, the surfaces of a test on a page, whose errors fail it; `drawRecording`, the same from a file of the inspector; `paint`, the event that carries a surface (D48). They import `engine/`, `renderer/`, and of `bridge/` the one function in `carriage.ts` that writes the event | FORMA-526. FORMA-616: `send`, `drawSurface` and `drawRecording` wait for what a function loads later (D57) |
| `testing/place.ts` | `servedPlace`: the place of a page as `Conversations::serve` writes it, with the thread, the label and whether the thread has more than the document shows, for a test that opens a whole page. It draws no surface: a server draws with compiled views, and the page of such a test asks for its screen | FORMA-653 |

**D16. One view per file, four tickets by set.** Each component is `basic/<Name>.tsx`: a compiled view, with its handlers and `inPage` functions. FORMA-486 wrote six of them, with only the settings that its cases need, and the other twelve were `pending` for the generator until FORMA-489 to FORMA-492 wrote them. Each of those tickets added its own files and touched nothing else, so the four were built at once. [DEFINITION.md](DEFINITION.md) section 9 says how. FORMA-478 creates `basic/functions.ts`, and `basic/index.ts` joins its `functions`. Code that a view's handlers share goes beside it, in `basic/<name>-values.ts`: a name that differs from the view's only in case is refused, because macOS takes one for the other.

**D34. The stylesheet reads the page and sets nothing on it.** `basic.css` is one cascade layer, `a2ui`, so a rule of the application that is in no layer wins whatever its selector, without `!important`. A page with layers of its own names this one after its reset and before its own components, `@layer reset, a2ui, app;`, because a reset in a later layer, or in none, takes away the edges of the fields and of the frame. Every rule starts at `:where(.a2ui-surface)` or, for what `renderStatuses` and `renderInterrupts` put beside surfaces, at `:where(.a2ui-status)` and `:where(.a2ui-questions)`. So nothing outside of what the package draws is matched, and a selector weighs as little as its own classes.

| Question | Answer | Reason |
|---|---|---|
| Where does a value come from | The `--a2ui-*` property of the standard's web renderers, by name. Then, for the five colours, `--bg`, `--fg`, `--muted`, `--accent` and `--border` of a Forma page. Then a value of the sheet's own | A page themed for another renderer of the standard looks right. A Forma page looks right with no setting at all |
| Where is it set | Nowhere a page can see. The sheet declares only names that begin with `--_a2ui-`, on the surface, the status and the questions, of which the last two stand in no surface, each as a `var()` of the page's name with its fallback | A default written on `.a2ui-surface` under a public name would win over the same name on `:root`, where a page sets it |
| Light or dark | `.a2ui-dark` and `.a2ui-light`, on the surface or on anything around it, fix the scheme. Of two, one inside the other, the nearer one wins. Under a class the five names of a Forma page are not read, because a page writes them for its own scheme, in a media query that no class changes. Without a class a surface has the `color-scheme` of the page, so it follows the person where the page does | Upstream's sheet sets `color-scheme: light dark` on `:root`. A sheet that touches nothing outside a surface cannot, and a dark surface on a page that is only light would be wrong. A Forma page declares `light dark` in its template |
| Background and text | A pair, from one source: the page's two properties, or `Canvas` and `CanvasText` | The label must never be see-through, and a text colour is only readable on the background it was chosen for. The label is in the full text colour: many pages mean a pale background by `--muted` |
| Words on the primary colour | White on a dark one and black on a light one, by a relative colour. A page can say otherwise with `--a2ui-color-on-primary` | A Forma page gives `--accent` and nothing to write on it, and its dark accent is a light green |
| Space, type, lines | One scale of space from `--a2ui-grid-base`, one of type from `--a2ui-font-scale`, one radius, one line width, one focus ring in the colour of the text | One look for eighteen components. Font, size and line height are the page's |
| Too wide | In a Row nothing is narrower than its longest word, however deep it stands: a box around one thing is a flex column, which asks for that width, and a grid whose child may shrink does not. A Row with a weight puts its last children on the next line when they do not all fit side by side. There a child with a weight counts with its longest word, a text without one with `8rem` or its length if that is less, what has no words (a picture, a player, a slider, tabs, a field) with at least `8rem` however deep it stands, and any other child with its full width, each text in it on one line. A Row without a weight, or of only words, icons and dividers, scrolls in itself. Text in a Column wraps, and breaks a word that is longer than the line | A person can read every state at 280 pixels, and no price or button beside a weight is out of sight. Words and icons in a Row are a line of a table, whose columns stay in place. A browser breaks a line by the size a child starts from, which for a text is its whole length. In a Row that wraps, a text without a weight therefore starts from `8rem` and grows before the weights do, or it would leave its icon on a wide page too |
| In front of what | A surface is a stacking context (`isolation: isolate`) | The label is in front of the surface's own content and never of the page's header or menu |
| States | Each has a sign that is no colour: a broken edge for a button that does nothing, a mark and a second line for a failed rule, a tick in a chosen chip, a line under the open tab | WCAG 2.2 AA, and a forced palette |
| What is not there | One vocabulary. Room that is kept (`a2ui-placeholder`) is the fill of a picture that is loading, with no edge, and pulses only without `prefers-reduced-motion: reduce`. A sentence about something missing has the circle with a line through it: under a player, in the frame below a line under what the agent drew (`a2ui-surface-notice`), or right under the label where the root never came, and in the status when a surface failed, which then has the broken edge too. While a surface is being made the status is the frame that will be there, its sentence where the label will be | A person learns one sign. An empty box with an edge would be a card with nothing in it. The sentence under a surface is the application's, so it stands on the application's side of a line, as the label does |
| What says nothing | An element that is on the page before it has words, for a screen reader, takes no room: the sentence under a surface, the number that a filter leaves (`a2ui-count`), the status. The silent status is out of the flow as well, so a gap of the place it stands in does not count it. The number stands under the options, so nothing above it moves | Nothing moves when words come, but what is below them. `display: none` would take the element from a screen reader before it speaks |
| What an agent asks | One sentence of the page above a frame for each question. Without either it takes no room, as the status. The words of the agent in it are cut off a little outside of their own line: a letter with a hundred marks would cross out what the page says of the question | It is the page that asks for an answer, and it must be readable whatever the agent wrote |
| Two frames in one element | Stand apart by a space, whether a surface, the status or the questions. A page whose element has a `gap` can take that away | Edge on edge they look like one that is broken |
| What moves | The background of a button, a tab and a chip fades in under the pointer, and nothing has a transition at rest | Where an element could move, a browser works out its look twice at each update around it. That was a third of what the sheet costs in an update: 0.1 of 0.3 ms in the trace of the benchmark |
| Hidden by the agent | A button, a field or a choice in a component with `@accessibility.hidden` has the grey of a button that does nothing, and its broken edge where it has an edge. A text or a picture in it looks as always. What is behind an open dialog is `inert` without `aria-hidden` and keeps its look. So does what a component of the application takes out of use with both attributes: the rule asks for the element of a component, which has `data-a2ui-id` | It is drawn and nobody can use it (D33), so it must not look as if one could. An agent hides a text because it is said twice, not because it is off |

Of upstream's names, seven are not read: `--a2ui-color-primary-light`, `-primary-dark`, `-secondary-light` and `-secondary-dark`, because a hover colour is mixed from the colour itself and the text colour, which is right in both schemes; `--a2ui-border`, because the width and the colour are read; and `--a2ui-spacing-xl` and `--a2ui-font-size-xs`, because nothing is drawn that far apart or that small. The sheet adds three of its own, with upstream's way of naming: `--a2ui-color-muted`, `--a2ui-color-error` and `--a2ui-color-focus`. `--a2ui-top` is in [DEFINITION.md](DEFINITION.md) section 9.

The published file is the source without its comments (`tsup.config.ts`), and its size is a ratchet in `scripts/agent-ui-size.json`. It has no `url()` and no `@import`, so it loads under `style-src 'self'` and can be joined to an application's own stylesheet. In a forced palette the room that is kept is not drawn, as a picture that is loading is not: the room is still there.

**D35. Pictures are compared where they were made, and geometry everywhere.** A font, a browser's own controls and the smoothing of an edge differ between machines, so a picture from one fails on another for no fault. `packages/a2ui/e2e/gallery.spec.ts` and `style.spec.ts` run on every machine and measure what no font changes: that each state is drawn, where the children of a Row and a Column stand, that nothing leaves its frame at 280 pixels, at twice the text size and from right to left, and the contrast of every text, icon and edge as the browser paints it. `npm run test:pixels -w packages/a2ui` compares 85 pictures, light, dark and right-to-left, with those in `packages/a2ui/e2e/pixels/<platform>/`. Today there are pictures for installed Chrome on macOS. On a platform without pictures that run fails and says so. It is not part of `test:browser`. `--update-snapshots` renews them, after a person has looked at what changed.

```ts
// bridge/index.ts — imports engine/, and types from @getforma/ag-ui
export function createSurfaceBridge(processor: MessageProcessor, options?: BridgeOptions): SurfaceBridge;
export interface BridgeOptions { inlineCatalogs?: boolean }   // send the page's catalog documents too; default false (BRIDGE.md 3.3)
export interface SurfaceBridge {
  hooks(store: RunStore): Pick<RunHooks, 'onRequest' | 'onEvent'>;   // pass to client.run, for each run: applies the messages of each surface activity as it arrives
  settled(result: RunResult): void;      // call before input(), however the run ended; it calls processor.complete() after a finished run, settle() after any other, and nothing after a replay or a paint that was refused with a 4xx (BRIDGE.md 2.7)
  input(request?: BridgeRequest): Promise<Pick<RunAgentInput, 'forwardedProps' | 'context'>>;   // what the next request carries for A2UI
  statuses(): readonly SurfaceStatus[];  // tracked: the activities that hold a status instead of a surface
  trusted(): boolean;                    // false: the next request asks for a full paint of what is in doubt; and while a run is open
  served(paint: { messageId: string; messages: readonly unknown[] }): void;   // a full paint that came in the document (FORMA-511; SSR.md 4.2): the surface is the activity's and sure, so the full paint of the first run keeps it (D45). The state it was drawn from goes to client.run (SSR.md 4.4)
  dispose(): void;
}
export interface BridgeRequest {
  action?: UserAction;           // from MessageProcessor.onAction
  paint?: boolean;                       // draw the state I send (BRIDGE.md 4.2)
  replay?: boolean;                      // the thread as the server has it, and no run of the agent (BRIDGE.md 4.5)
  shows?: unknown;                       // the state the surface was drawn from, only when the request's `state` is another one
}
export interface SurfaceStatus { messageId: string; status: 'building' | 'retrying' | 'failed' }
```

**D45. A surface that came in the document is sure, and is named by no request before the store has its activity (FORMA-511).** `SurfaceBridge.served(paint)` records two things: the surface belongs to the activity that the server named, and it had a full paint with nothing in doubt since. It does not make the next request say `forma.surface`.

| Question | Answer |
|---|---|
| Why not name it at once? | A page that names a surface gets a change to its activity as the first event ([BRIDGE.md](BRIDGE.md) 2.4), and a change is applied to the activity in the page's store. A page that arrived drawn has an empty store. The standard forbids sending an activity, so a request cannot put it there, and only an event can. The store skips the change with `not-an-activity`, and the bridge follows the store |
| What the first run brings | A full paint. The surface is sure, so the bridge keeps it under the keep rule ([BRIDGE.md](BRIDGE.md) 2.3): the nodes, the focus and what a person typed stay, and what changed is written. From the second request on the page names the surface, and a Forma server sends changes |
| What it costs | The bytes of one full paint in the first run, where a change would have done |
| A server that sends a change all the same | Nothing is applied. The surface stays, in doubt, and the next request asks for a full paint |
| The other way | `@getforma/ag-ui` lets a page put an activity that came in the document into its store. Then `served` can hold the content too, and the first run gets a change. It is a new member of a published package, and no ticket has it |

`hydrateSurfaces` learns of a refusal by core without being told: an effect that it makes inside the tree starts only when core has taken the nodes, and ends when core lets go of them. So it also knows which tree failed later, and mounts that surface alone again ([SSR.md](SSR.md) 4.3). Core's own way to tell its caller is FORMA-571.

**D17. The bridge has no DOM.** Mounting moved from the proof's bridge to `renderSurfaces`, so the bridge works with the engine alone and a test of the carriage needs no browser. A status has a message id and no surface id, so `statuses()` lists activities, and `renderStatuses` draws them. The bridge holds the one fact the next request depends on: whether the screen can still be trusted to be what the server last painted ([BRIDGE.md](BRIDGE.md) 2.7). It subscribes to `MessageProcessor.onReport`: a report that `toWireError` would send ends the trust and joins the queue.

```ts
// The entry ./approvals, over approvals/forms.ts — imports engine/ and renderer/, and types from @getforma/ag-ui
export function renderInterrupts(questions: () => readonly PendingInterrupt[], host: Element, options: InterruptOptions): () => void;   // gives its own disposer
export interface InterruptOptions {
  catalog: Catalog<ComponentImplementation>;                              // the Basic Catalog. ./ag-ui does not import ./basic
  answer(entries: ResumeEntry[]): Promise<RunResult | undefined>;         // client.run with resume(client.store, entries); undefined: no run was started
  label?: string;                                                         // as in MountOptions, for the frame of each question
  messages?: Messages;
}
```

**D38. The form for a question is a surface that the package writes, and a plain yes has no payload.**

| Question | Decision |
|---|---|
| Why an entry of its own | The bridge works with the engine alone, and a form is drawn. Most pages have no agent that stops to ask, and a page that does not name `./approvals` carries neither the forms nor their words |
| Why a getter, and not the client | `./approvals` loads nothing of `@getforma/ag-ui` (D1), so it cannot name `selectInterrupts` or `resume` itself. `renderStatuses` takes a getter for the same reason, and `mirror(client.store, selectAnswerable)` is one. The application starts the run in `answer`, as every other run |
| Whose words | `message`, else `reason`, then `title` and `description` of the schema and its properties are the agent's, and are texts in the surface. The buttons, the names of the frames, and each sentence about time, sending and errors are the package's: `QUESTIONS` in `approvals/response-schema.ts`, under the names that `messages.ts` lists. The processor is the form's own, so no message of a run reaches it, and its DOM ids cannot be those of a surface of the agent |
| How the words are drawn | As they were written, and never read as Markdown: `RenderContext.verbatim`, which `mountSurface` hands down for these forms alone. A sign may be a part of a path or of a sum, and a link has an address, so whoever agrees has to see all of it. What is judged to show something is then also what is seen |
| What can be agreed to | Words that were written for a person: a `message`, or a `title` or `description` in a schema that becomes a form. `reason` is an open string for programs, such as `tool_call`, and the name of a property is a code too. So is a title or description that only repeats that name, as `Approved` for `approved`: some generators of schemas write one by themselves. With nothing else the form shows the `reason`, says that the question could not be shown, and can only be declined. So can one whose words show nothing: spaces, controls, and what Unicode says a font may ignore. Whether the words say enough is the agent's business |
| What a plain yes sends | `status: "resolved"` and no `payload`. The standard has the status say whether the interrupt was answered, and the payload carry the answer that was asked for, and it lets the payload be absent. So this says that the person agreed to the message, and does not claim to be what the schema describes. The form says that more was asked for than it shows. `{}`, `true` or a guess at `approved` would claim more than the person saw |
| What a no sends | `status: "cancelled"`. The standard has no other word for it, and what it means for the work is the server's business |
| One thing outside makes the schema outside | A form that leaves a property out would send an answer that looks whole. A person who is asked for less than the server thinks has not agreed to what it thinks |
| A yes or no is two options, and not a box | A box that nobody touched looks like a no that somebody gave |
| What may be left empty | It is absent in the payload, not `""`, `[]` or `null`. A property that is `required` and may be null, by an `anyOf` of one type and null, goes out as `null`: nothing else would fit. Many generators write an optional property so. A list that is `required` goes out as `[]` when nothing is picked. A single choice that may be left out has the option "No answer", because no radio button can be let go again |
| Several questions | One frame for each, "question 1 of 3", so none hides another. A single one has no number: its frame has the name of the agent and nothing behind it. An answer waits until all have one, and can be changed until then. Past 32, which is as many surfaces as an engine holds, there is one form that declines all of them: nobody agrees to what they cannot see |
| What a press says of an entry | Each field with something wrong is marked, also one that nobody touched, and the person is taken to the first. The form tells each text field with a `change` event that its value counts, as a browser does |
| A question that changed | The form is made anew, and nothing that was entered or pressed counts for it |
| A press that was meant for something else | No form takes a press for half a second after one of them came or changed, also after an answer was kept or taken back and when a time ended. Approve stands where Change stood, and a form that gets shorter moves the one below, so the second click of a double click would answer. The buttons do not look different for that half second: in several forms they would all go grey at each press, and a reader would hear that they do nothing. They do while an answer is on its way |
| The time is over | By the page's clock at `expiresAt`, and again at each press. Not while an answer is on its way, and never once a run had it: `expired` of `selectAnswerable` is then false, because the answer was in time and the same one may go out again. If no run began, the clock counts. The fields go, and one button sends the cancellation, without which nothing else can go out. No run starts by itself. If only the server's clock says so, the sentence above the form does, and the person can decline |
| The run fails | The form stands again with what was entered. If the server had the answer, the same one again is a retry, and another one is refused with `INTERRUPT_ANSWERED`. The form then goes and says that the question was answered |
| The server left the answer out | It does not know the question any more. The form stands with what was asked, says that the answer did not count, and has no button, until the next run. It says the same when the run then fails or its connection is lost, because no answer can go out again. "Your answer was sent" is said 0.2 seconds after a run began, and not at all then |
| The run that took the answer has ended | "Your answer was sent." goes: it stands while the agent works, and then the page shows what came of it. If the run asks again, the sentence is that of the next question, and if it failed, that the answer can be sent again. Nothing is read out by its going: the sentence is emptied and keeps its place, its role and a focus that is on it. A run that ends within 0.2 seconds never says it (FORMA-652) |
| Something else while a question is open | The client sends nothing but answers and a replay. So a press on a surface, Undo and Back wait, and the application says so. Nothing went out, so the bridge trusts the page as before |

The guide `docs/agent-ui/questions.md` reads a yes without its fields as a yes to the message alone, and `docs/agent-ui/by-hand-page.md` says the same where it lists what goes out. Cost if wrong: a server that reads only the payload takes a plain yes for a no, which is the safe side. It learns the difference from `status`. The subset grows by one entry in the tables of `response-schema.ts`, with a row in the test.

```ts
// inspector.ts, the entry ./inspector under the condition `development` — imports engine/ and renderer/
export function inspect(page: InspectOptions): () => void;      // mounts the panel, and gives what takes it away. `inspect(talk)` takes what `conversation` gives
export interface InspectOptions {
  processor: MessageProcessor<ComponentImplementation>;
  views?: { view(surfaceId: string): SurfaceView | undefined };           // what renderSurfaces gave. Without it nothing on the page is counted
  surfaces?: { view(surfaceId: string): SurfaceView | undefined };        // the same of a conversation, read each time: while a page that arrives drawn is taken over there are none yet
  client?: InspectedClient;                                               // an AgUiClient, by its shape. Without it there are messages and no events
  options?: SurfacesOptions;                                              // what the page gave renderSurfaces, for the replay
}
export function readRecording(text: string): Recording;                   // throws a TypeError that says what is wrong
export function replay(recording: Recording, host: Element, options: ReplayOptions): Replay;   // ReplayOptions: SurfacesOptions with the page's `catalogs`
export interface Replay { length: number; position: number; go(position: number): Promise<void>; drawn: Drawn | undefined; view(surfaceId: string): SurfaceView | undefined; dispose(): void }
```

**D43. The inspector listens from outside, keeps text, and is another file in production.**

| Question | Decision |
|---|---|
| How it hears of an event and a message | It puts a function of its own before `run` of this client, before `processMessages`, `complete` and `settle` of this processor, and before `set` of each data model. The page then needs one call and no change where it starts a run. A hook in the engine and the client would be bytes in every page. Each function lets everything through: the page gets its own promise, its own errors and its own `this` |
| Which message of a call was refused | The engine reads a list one message after the other, and asks for its length before each. The list it is given says when it does. So a report belongs to the message that is being read. What comes while the page draws refuses none. It is shown under the message that sent its component just before, else under the last one for its surface |
| What a message did to the page | It is read from the DOM: an element with `data-a2ui-id` that was not there is built anew, and one is changed in place when something of its own changed, or what its field holds. What a server drew was there before, so the paint that takes it over builds nothing. To read the renderer during a call would make it compute earlier than without the inspector. The messages of one call are drawn at once, so the count is the call's. The replay takes them one by one and counts each |
| What it keeps | The last 10,000 events, 10,000 messages and other steps, 200 runs and 1,000 reports, and of events and steps 32 million characters each. All of it is text that was made when it was seen, so no surface and no run is held, and what was thrown is kept as its message. Steps that are let go of are folded into the messages that make the state they led to, so a replay of the rest begins right |
| What a recording has | The messages, what a person changed in the data, and the end of each run. A message that was refused is in it with its mark and is not applied again, so the settings of the page's processor need not be known. Not what only the page knew: an open tab, the focus, whether a person had left a field |
| How a replay gives the same DOM | It draws call by call from the start, because what a field says of its value depends on what it held when it was first drawn. A step back is therefore the way there once more. The clock, the language and the time zone are the recording's |
| Where a replay stands | In an empty frame of the page's own origin, which a policy without `frame-src` lets in. It has the rules of the page's stylesheets as objects, because an inline style would be refused |
| What stays in an exported file | A list of what may stay, and not of what must go: the words of the two standards at their places, the names and listed values of the page's catalogs, codes, yes and no, times, numbers of one digit, and the indexes of lists. A number of more digits in a path is an index only if the recording has a list of that name with so many items, and no object of that name. Any other is the name of a member. The lists of a message, such as `components` and the options of a choice, are counted apart from those of the data: a binding leads into the data only, the path of a change says where it leads, and the path of an error may lead to either, so there both have to agree. One text has one stand-in everywhere, so ids, bindings and choices still fit. `rawEvent`, metadata of others and what a server said of a failure are stand-ins too |
| Production | The entry has a file for the condition `development`, and one for everything else that does nothing. Whoever asks for no condition gets the second. A panel that is missing in development is noticed, and one that is there in production is not. The Forma build says so for a page that names it |

Cost if wrong: a page that freezes its client or its processor cannot be inspected. An application whose own code puts a function before the same methods keeps it, because each inspector takes back only its own. A hook is then one subscription in `processMessages` and one in `run`, and nothing of the panel changes.

```ts
// testing.ts, the entry ./testing of @getforma/a2ui, beside describeView and catalogFromDocument
export function drawSurface(catalogs, surface: Omit<CreateSurface, 'surfaceId' | 'catalogId'>, options?: ScreenOptions): Promise<TestScreen>;
export function openScreen(catalogs, options?: ScreenOptions): TestScreen;                     // no surface yet. `catalogs`: one, or a list with the preferred one first
export function drawRecording(text: string, catalogs, options?): Promise<TestScreen>;          // throws a TypeError for any other file
export function paint(messages: readonly AgentToRendererMessage[], messageId?: string);    // an ACTIVITY_SNAPSHOT
export interface TestScreen {
  processor: MessageProcessor<ComponentImplementation>; host: HTMLElement;
  send(...messages: AgentToRendererMessage[]): Promise<void>; write(path: string, value: unknown, surfaceId?: string): Promise<void>;
  element(id: string, which?: { surfaceId?: string; index?: number }): HTMLElement; data(path?: string, surfaceId?: string): unknown; tree(surfaceId?: string): ViewNode;
  actions(): UserAction[]; reports(): A2uiReport[]; dispose(): void;
}
// testing.ts, the entry ./testing of @getforma/ag-ui
export function scriptAgent(...answers: Answer[]): ScriptedAgent;                          // { fetch, requests, open, answer(...more) }
export type Answer = Script | Response | ((request: RunAgentInput) => Script | Response | Promise<Script | Response>);   // Script: Iterable or AsyncIterable of ScriptStep
export function recordedAnswers(text: string): Answer[];
```

**D48. A test speaks the protocol, on one clock, and an error that nobody asked about fails it.** The kits are for whoever builds an application with an agent and wants to know, without a model, that their components, their page and their endpoint work (FORMA-526).

| Question | Decision |
|---|---|
| Where the scripted agent stands | In place of `fetch`, with the real framing. So the client, the bridge and the page's own code all run, and any other AG-UI client can be tested with it |
| What it adds | The start and the end of a run, with the ids of the request. A list that begins with `RUN_STARTED` goes out as it stands, so a stream with a mistake in it can be written too |
| Whose clock | The test runner's. A pause is a `setTimeout`, as the reader's own timeouts are. A clock of the kit would move the agent and not the page, and a test of a timeout would then say something that no page does |
| When a screen is asked | After a turn: what goes wrong while a component draws is reported a moment later. So `drawSurface`, `send` and `write` are awaited, and each throws what was reported by then. What comes later, after a press, is thrown by the next call or by `dispose`. `reports()` is the way to expect an error |
| Which errors a screen hears | What the page reports, and what reaches `onError` of `@getforma/core`: a component that throws in an effect or in a later run of a binding is told to nobody else. `reports()` has it as `EXECUTION_ERROR`, without a surface and a component, which core does not know. A warning throws nothing |
| When a page is taken down | By the test, with `dispose()` of the screen or of what `renderSurfaces` returned. The timers of a surface outlive the document of a test file in Node, and the kit cannot know of a page that somebody mounted without it. The examples of the README are tests of this package, and one that leaves a surface behind fails |
| What a recording is on the page | Two things. `recordedAnswers` gives the run to the whole page, and `drawRecording` draws where the surfaces ended, with what a person typed. Neither imports `inspector/`, which only its own entry may name, so each reads the file with a table of the members it needs, through `packages/shared/recording.ts` |
| What the server's page is | `TestPage` of `forma-ag-ui` with the messages, the state and the ids that `@getforma/ag-ui` would send, and `SurfacePage` of `forma-a2ui` with the page's half of the bridge. Both put a page together with the crates' own `Thread` and `Validator`. `Sequencer` holds each answer to the rules without being asked, and the stream is framed as `SseDecoder` frames it. One that has not ended after `responseTimeoutMs` of the client fails the test, where it would hang. A press says what `resolveAction` says, which one file of presses, `packages/a2ui/tests/fixtures/presses.json`, holds on both sides. `write` changes the data and looks for no field: which path a component writes is in its view, and the server has none. |
| What a recording is on the server | `TestPage::replay` sends its requests again. The ids that a server gives out are matched by their order, and each run has to end in the same way. The words are not compared: another model, or a file with stand-ins, says others |
| What reaches a page | Nothing. No page entry imports a testing module, a test on the bundle of all page entries holds that, and the Forma build says so for a page that names one |

Cost if wrong: `Sequencer` also guards `Run`, so a mistake in it would let both sides pass. The crate's own tests therefore keep a second reader that is written from the text of the standard, and `e2e/agent-ui` holds the servers to the official client. A test that wants the time between recorded events has to write its pauses itself.

**The application starts runs, not the bridge.** It subscribes to `onAction`, ignores a press while a run is open, and calls `client.run` with what `bridge.input({ action })` returns. `input` is a promise because the capabilities may load a catalog document.

## 7. `forma-ag-ui`

| File | One job | Owner |
|---|---|---|
| `src/generated/` | The same types and check table as in the browser, with the checker: every event, `RunAgentInput`, messages, tools, interrupts, outcomes, usage | FORMA-465 |
| `src/run.rs`, `src/sequence.rs` | `Run`, `RunIds`, `Sink`, `RunError`, `RUN_ABANDONED`, `MetaValue`; `Sequencer`, `SequenceError` | FORMA-466. FORMA-522 adds the order of reasoning and subagents to `sequence.rs`, which refuses both until then |
| `src/patch.rs` | JSON Patch over the state and the activities the guard tracks, private. `count_values`: how many JSON values a page counts in one, as `countValues` in `packages/shared/json.ts` does | FORMA-466 |
| `src/sse.rs`, `src/channel.rs` | `frame`, `KEEP_ALIVE`, `RESPONSE_HEADERS` (AS-23); `RunStream`, the SSE response of a run; `ChannelSink`, a bounded channel that is a `Sink`; `Canceller`; `ChannelError`. The channel is behind the `axum` feature | FORMA-466 |
| `src/input.rs`, `src/limits.rs` | `parse_input`, `Rejection`; `Limits`: body size and time, messages read, rate, open runs; `RunBudget`, asked when a run is about to be opened (AS-14) | FORMA-467. FORMA-664 moves the asking from the reading of a request to `RunRequest::respond` (D80) |
| `src/trust.rs`, `src/store.rs` | `TrustPolicy`, `DefaultTrustPolicy`, `Admitted`, `TrustedInput`, `Dropped`, `reads_as`, `result_reads_as`; `Thread`, `Entry`, `Origin`, `ThreadStore`, `Stored`, `StoreError`, `MemoryThreadStore` | FORMA-467; FORMA-520 adds the state, the activities and what a run keeps to `Thread`. FORMA-600 adds the typed state (`state_as`, `Unreadable`), `Thread::last_run`, and `NoThreadStore`, which keeps nothing (D55) |
| `src/replay.rs` | A thread as snapshots, and the request that asks for them. Private, behind the `axum` feature | FORMA-520 |
| `src/record.rs` | `ThreadSink`, the sink of a run on a stored thread: what goes to the page also goes into the thread. Behind the `axum` feature | FORMA-467. FORMA-600 adds `Run::save_state`, for a state that is the server's: a save in the middle of a run (D55) |
| `src/testing/` | `TestPage`, `Refused`: a page for the tests of a handler, and a recorded run sent again (D48). Behind the `testing` feature, which turns on `axum` | FORMA-526. FORMA-600 adds `naming_runs`, for a page that names the last run it has |
| `src/interrupt.rs` | The interrupt outcome and the check of a resuming request, which a `Thread` keeps and asks | FORMA-472, and FORMA-474 joins it to the thread, FORMA-517 adds the approval state |
| `src/audit.rs` | What is on record afterwards (D52): `Audit`, `AuditSink`, `JsonLines`, `AuditRecord` with its `AuditEvent`, `recorded_id`; `ToolUse`, which `TrustedInput::tool` gives; `PersonAction` | FORMA-519 |
| `src/axum.rs` | `RunRequest`, the extractor; `RunEndpoint`, what a route needs; `Owner`; the refusal of cross-site requests | FORMA-467. FORMA-600 adds `RunEndpoint::state_from_thread`, `store` and `with_store`, `RunRequest::read` and `owning`, and `ThreadRequest` (D55). FORMA-664 adds `without_budget` (D80) |
| `examples/run_server.rs`, `examples/run_server/agent.rs` | The server the verification lane starts, with one route for each way a run can go; the guarded `POST /agent`, with two page tools and an approval | FORMA-466. FORMA-468 adds the scenarios it needs; FORMA-467 and FORMA-474 |

```rust
pub trait Sink {
    type Error;
    /// Resolves when the sink has taken the event. A full channel makes it wait.
    /// An event is not taken if this fails or is dropped. The run offers it again.
    fn send(&mut self, event: &Event) -> impl Future<Output = Result<(), Self::Error>> + Send;
    /// The last events of a run that was dropped. It cannot wait.
    fn end(&mut self, last: Vec<Event>);
    /// For `Run::keep`. Only a sink with a thread keeps anything.
    fn keep(&mut self, name: &str, value: Value) {}
    /// The run was stopped on purpose, so a drop ends it as cancelled.
    fn is_cancelled(&self) -> bool { false }
}

/// An open run. Made only by `start`. Ended by the methods that consume it, or by its drop.
pub struct Run<S: Sink> { /* private */ }
impl<S: Sink> Run<S> {
    pub async fn start(sink: S, ids: RunIds, page_tools: &[String], state: Option<Value>) -> Result<Self, RunError<S::Error>>;
    pub async fn emit(&mut self, event: Event) -> Result<(), RunError<S::Error>>;
    pub async fn complete(self) -> Result<S, RunError<S::Error>>;
    pub async fn interrupt(self, interrupts: Vec<Interrupt>) -> Result<(S, PendingInterrupts), RunError<S::Error>>;
    pub async fn cancel(self) -> Result<S, RunError<S::Error>>;
    pub async fn finish(self, outcome: RunFinishedOutcome) -> Result<S, RunError<S::Error>>;
    pub async fn fail(self, message: &'static str, code: &'static str) -> Result<S, RunError<S::Error>>;
    pub async fn fail_with(self, message: &'static str, code: &'static str, metadata: impl IntoIterator<Item = (&'static str, MetaValue)>) -> Result<S, RunError<S::Error>>;
    pub async fn step_start_with(&mut self, name: impl Into<String>, metadata: impl IntoIterator<Item = (&'static str, MetaValue)>) -> Result<(), RunError<S::Error>>;   // and step_finish_with
    pub fn continue_activity(&mut self, message_id: impl AsRef<str>, content: BTreeMap<String, Value>);   // the page has it from an earlier run
    pub fn set_usage(&mut self, usage: Vec<TokenUsage>) -> Result<(), SequenceError>;
    pub fn set_result(&mut self, result: Value);
    pub fn keep(&mut self, name: &str, value: Value);                       // with the thread; never sent to the page; `null` forgets it; a name holds 400,000 values and 4 MiB (D81)
}
pub struct MetaValue(/* private */);                                         // From<u64>, From<bool>, From<&'static str>, and nothing that text of an error fits
impl Sequencer {
    pub fn new(page_tools: &[String], state: Option<Value>) -> Result<Self, SequenceError>;
    pub fn check(&mut self, event: &Event) -> Result<(), SequenceError>;
    pub fn continue_activity(&mut self, message_id: &str, content: BTreeMap<String, Value>);
}
pub fn frame(event: &Event) -> Result<Vec<u8>, serde_json::Error>;
pub fn count_values(value: &Value) -> usize;                                 // as the page counts: a text is one more for every 16 characters

/// What a thread waits on. Plain data with serde, one for each thread. Empty is the default.
pub struct PendingInterrupts(/* private */);
impl PendingInterrupts {
    pub fn interrupts(&self) -> &[Interrupt];
    pub fn answer(&mut self, resume: &[ResumeEntry], now: SystemTime) -> Result<Resumed, ResumeError>;
}
pub struct Resumed { pub answers: Vec<Answer>, pub ignored: Vec<String> }   // `ignored`: ids that came while nothing was pending
pub struct Answer { pub interrupt: Interrupt, pub entry: ResumeEntry }   // the interrupt as the server kept it
pub enum ResumeError { Uncovered { id }, NotPending { id }, Repeated { id }, Expired { id }, Status { id }, Answered { id } }   // and `code()`, which is that of the `Rejection` it becomes
pub fn rfc3339(time: SystemTime) -> String;                              // for `expiresAt`

// Behind the `axum` feature.
impl RunStream {
    pub fn spawn<W, F>(work: W) -> Self
    where W: FnOnce(ChannelSink) -> F + Send + 'static, F: Future<Output = ()> + Send + 'static;
    pub fn canceller(&self) -> Canceller;
}
impl IntoResponse for RunStream {}
impl Canceller { pub fn cancel(&self); pub fn is_cancelled(&self) -> bool; }

pub fn parse_input(body: &[u8], limits: &Limits) -> Result<RunAgentInput, Rejection>;
pub enum Rejection { /* one for each check, */ ByApplication { status: u16, code: &'static str, message: &'static str } }   // the last for a handler's own
impl Thread {                                                            // besides its messages, runs and waiting calls
    pub fn interrupts(&self) -> &[Interrupt];                           // what its last run stopped to ask
    pub fn state(&self) -> Option<&Value>;                              // as its last run left it
    pub fn activities(&self) -> impl Iterator<Item = &ActivityMessage>; // what its runs left on the page, such as surfaces
    pub fn kept(&self, name: &str) -> Option<&Value>;
    pub fn keep(&mut self, name: &str, value: Value);                   // as `Run::keep`, for a handler that has the thread and no run (D49)
    pub fn is_cut(&self) -> bool;                                       // a run is open, or the last one was cut: the page has to ask for the rest, and that handler saves nothing (D49)
}
impl TrustedInput {                                                      // besides the messages, the state and the rest
    pub fn answers(&self) -> &[Answer];                                  // each one once
    pub fn repeated_answers(&self) -> &[Answer];                         // an earlier request brought these too
    pub fn answered_history(&self) -> Vec<Cow<'_, Message>>;             // for a model: a call without a result has one that says `NO_RESULT`
    pub fn activities(&self) -> &[ActivityMessage];
    pub fn kept(&self, name: &str) -> Option<&Value>;                    // from `Run::keep` of an earlier run
    pub fn unfinished(&self) -> &[String];                               // what the agent said in runs that never ended, by the ids of the messages, until one ends (D93)
    pub fn page_has(&self, message_id: &str) -> bool;                    // its request named the message, or the response begins with it (D93)
    pub fn page_shows(&self, shown: &Value) -> bool;                     // the page has this server's last run, and drew from its state
    pub fn tool(&self, name: &'static str) -> ToolUse<'_>;               // `.call(id).under(&answer).run(work).await`: does the work, with a record of it
    pub fn record_action(&self, action: PersonAction<'_>);               // `PageRequest::read` of `forma-a2ui` calls it
}
/// What is on record. Given to the endpoint once: `RunEndpoint::audit`.
impl Audit {
    pub fn new(sink: impl AuditSink + 'static) -> Self;                  // starts the sink's thread
    pub fn names(self, names: &[&'static str]) -> Self;                  // names that may stand in a record
    pub fn keep(self, content: Kept) -> Self;                            // this content too, and not only its size
    pub fn lost(&self) -> u64;
    pub fn flush(&self, wait: Duration) -> bool;                         // blocks; for the end of the server
}
pub trait AuditSink: Send { fn record(&mut self, record: &AuditRecord) -> io::Result<()>; }   // may block
pub fn recorded_id(id: &str) -> Cow<'_, str>;                            // an id as a record has it
pub trait TrustPolicy: Send + Sync {
    fn admit(&self, input: RunAgentInput, thread: &Thread) -> Result<Admitted, Rejection>;
}
pub struct Admitted {
    pub messages: Vec<Message>, pub page_tools: Vec<Tool>, pub state: Value,
    pub context: Vec<Context>, pub forwarded_props: Map<String, Value>, pub dropped: Vec<Dropped>,
}
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;
pub trait RunBudget: Send + Sync {
    fn allow<'a>(&'a self, owner: &'a str, thread_id: &'a str) -> BoxFuture<'a, bool>;
}
pub trait ThreadStore: Send + Sync { // each returns a `BoxFuture<Result<…, StoreError>>`
    fn load(&self, owner: &str, thread_id: &str) -> Option<Stored>;
    fn save(&self, owner: &str, thread_id: &str, over: Option<u64>, thread: &Thread) -> u64;
    fn delete(&self, owner: &str, thread_id: &str);
    fn delete_owner(&self, owner: &str);
}

// Behind the `axum` feature.
pub trait Owner { fn owner_key(&self) -> String; }
impl<S, O: Owner + FromRequestParts<S>> FromRequest<S> for RunRequest<O> where RunEndpoint: FromRef<S> {}
impl<O> RunRequest<O> {
    pub fn input(&self) -> &TrustedInput;
    pub async fn respond<W, F>(self, work: W) -> Result<RunStream, Rejection>
    where W: FnOnce(TrustedInput, Run<ThreadSink>) -> F + Send + 'static, F: Future<Output = ()> + Send + 'static;
}
```

**D18. The types carry the life of a run. A guard carries the rest.** `start` is the only way to write `RUN_STARTED`, and the endings take the run by value, so nothing can follow them. `emit` refuses the three run events and passes every other event through the `Sequencer`: what opens must close, nothing is open at the finish, and a tool the page runs gets no result. Those rules cannot be types, because the standard lets several messages and tool calls be open at once. A refused event is an `Err`, never a panic, and the run goes on without it. Typed helpers such as `text_start` only build an event and call `emit`.

- `complete` and `cancel` close what is open, so the easy path cannot forget it. `complete` also lists the calls the page has to answer. `finish` takes any outcome and refuses it while something is open.
- `start` asks for the page's tools and the admitted state, because a guard that does not know them cannot refuse a result for a page tool or a change without a baseline. The guard applies every patch to its own copy, and refuses one that does not apply.
- **An activity outlives its run on the page, and the guard knows one run.** So it refuses a change of an activity that this run did not send, until `continue_activity` says that the page has it. Only the application can know that. The bridge of `forma-a2ui` says it when the page asked for changes ([BRIDGE.md](BRIDGE.md) 4.1).
- **A dropped run still ends its stream**: as cancelled, with everything closed, if the sink says the run was stopped, and with `RUN_ERROR` and the code `RUN_ABANDONED` if not. A drop cannot wait, so the last events go to `Sink::end`, past the full channel. That makes `?`, a panic and a dropped future safe. A finish that still waits for room when the stop comes is sent as cancelled: the page never had the other one.
- **A write that is dropped halfway keeps its event.** The guard has accepted it, so the run holds it and sends it before the next one. The caller does not offer it again. The run holds one event: while it waits, an event whose own write is dropped too was never judged, and is not taken.
- **A run ends before a page gives it up (FORMA-598).** It counts the bytes and the events that it takes, and refuses the one that would go past the page's numbers less some room for the end ([SECURITY.md](SECURITY.md) section 6) with `SequenceError::RunTooLarge`. However it ends then, the page hears `RUN_TOO_LARGE`, because a success would hide that something is missing. Nothing follows the refusal but activities, for a surface that has to go back.
- `set_usage` refuses usage the schema does not describe, so usage can never stop the last event of a run.
- The guard is stricter than the standard where a stream could be read in two ways. The list is in the documentation of `Sequencer`. Reasoning and the subagent lifecycle are refused until FORMA-522.

Writing is `async`, because a page that stops reading has to slow the producer, and a synchronous `send` on a full channel can only fail or block a thread. `ChannelSink` waits for room, and after 30 seconds it cancels the run ([SECURITY.md](SECURITY.md) section 6). `RunStream::spawn` gives the work its own task, because a response body that nobody reads is not polled and could not see the time pass. It drops the work when the page goes away, when it stalls and when a `Canceller` says so, also while the work waits for something else. All three stop an open run only. The response closes when the work lets go of the sink, which the endings give back because a response may carry several runs, and what the work does after the end, such as saving the thread, goes on without the page and has no time limit here. It sends the keep-alive comment. `Vec<Event>` is the sink for tests: its future is always ready, so the default features need no async runtime. `fail` takes a code and a sentence, both `'static`, so the text of a source error does not compile (AS-8).

**A run that asks hands back what its thread now waits on.** `interrupt` closes what is open, ends the run and returns `PendingInterrupts`. Behind `RunRequest` the thread has them already: `ThreadSink` saves them with the end of the run, before the page sees it. A server without the endpoint keeps the value itself, before it lets go of the sink.

- Every request of a thread goes through `answer`, also one without a `resume` list. It takes the whole list or refuses it with the reason, and a refusal changes nothing. Taking it empties the value, so a second answer finds nothing pending and approves nothing. The extractor does it after the policy and before the budget is asked, so a refusal costs nothing. The lease keeps a second request of the same process out, and the revision one of another server.
- **A page that missed the response to its answer is not locked out.** It still holds the questions, and both our client and the official one send nothing without an answer to them. The official one also holds them when the resuming run fails. So the thread remembers the answers it took last. The same ones again are a retry: a run starts, `answers()` is empty and `repeated_answers()` has them, because only the application knows how far the first run came. Another answer to one of them is refused with `INTERRUPT_ANSWERED`: the first one may have been carried out. The metadata of an entry is no part of the answer.
- **A page that missed the question itself is asked again.** It cannot answer what it does not know, and a second tab is in the same place. Such a request names none of the open interrupts, and nothing the thread did not ask before. Its run ends at once with the same interrupts, which the standard allows. The application's code does not run, the budget is not asked, and nothing of the request is kept but the run id: the page holds its messages and sends them again with the answers. The end of the run says that it only asked again (`metadata.forma.askedAgain`), and `conversation` then leaves the words with the person, as in a tab that knew of the question. Its id is the thread's last one only for a page that followed the run before it: any other page may lack what that run brought. So a handler settles the answers and then acts on the message too: no later request asks it again. `question()` can also still be the message that led to the interrupts, so a handler that asks a model tells it what is settled.
- **An answer to an older question is refused** with `INTERRUPT_ANSWERED` when nothing is pending. A second tab may still show it, and must not believe that its answer counted: a person could approve what another tab declined. While another question is open the page gets that one instead. This is our exception to the rule that a run goes on without an entry it does not recognise. It has a price for a page with the official client: that one holds a question until a run finishes, and sends nothing without an answer to it. So once the question is an older one, each answer is refused, a decline too. On this code such a page has to make its client anew, or empty the client's `pendingInterrupts`. Ours lets go of the question by itself.
- **An entry that this thread never asked for** is dropped and named in `forma.input.dropped`, as the standard asks for an entry the producer does not know. It is never an approval (AS-7). That is how a page hears that the server lost the thread, as after a restart of one that keeps threads in memory: `interrupts()` then has the question as `lost`, and the form says that the answer did not count and has no button.
- **The first save of a run says that it was cut**, and the save at its end says how it ended. So a run whose process died is never taken for a finished one, whoever reads the store. A run that only asks the open questions again is none of the agent's and changes nothing.
- While something is pending, an entry for an interrupt this thread never raised refuses the whole request, and so does one beside an answer to an open question. The standard would let the run go on without it. We do not, because the person answered another question than the one that is open.
- A resume entry names an interrupt by its id alone, and the standard makes ids unique within one run only. So a thread remembers the last 1,000 ids, and `ThreadSink` refuses a run that uses one again: an old answer would fit the new question.
- The guard refuses two interrupts with one id, and an `expiresAt` that is not RFC 3339, which the page and the server could read differently.

**D19. `TrustedInput` is a different type from `RunAgentInput`.** Code that plans a run can only be handed what the policy admitted, with its history from the `ThreadStore` (AS-4). What the policy dropped becomes one `forma.input.dropped` custom event.

- **The policy chooses, the thread insists.** A policy says what is taken. `Thread::begin` then holds four rules under every policy: a run id is new, a message id is new, an id is short, and a tool result answers a call that waits. `TrustedInput` has no public constructor.
- **A standard page sends its whole history each time.** A message whose id the thread holds is therefore skipped without a word, and the server's copy counts. Any other message is dropped and named, but for two kinds: results of page tools, and the person's message at the end, with the new ones of theirs right in front of it. Those were in a request that was refused, and the page still shows them.
- **A tool result that is not wanted** is dropped and named in front of a question. At the end of a request nothing else asks for a run, so it refuses the request. The same holds for a wanted one that fails its schema or has an id that is taken: at the end it refuses the request, because a page that thinks it has answered would wait for ever, and in front of a question it is dropped and named, and the call waits on. The page sends its whole history each time, so a refusal there would close the conversation.
- **A message sent again is a retry.** The same question or the same result at the end of a request starts one more run, as after a run that failed. `question()` gives the question again. `results()` does not list the result again, so nothing is done twice for one answer. One that has changed since is refused. A page that repeats the server's copy word for word has not changed it, also when a snapshot of the server's did. An old result that fails its schema does not stop a retry.
- **An unanswered call keeps waiting**, also after the next question, until the page answers it or it leaves the kept history. A later run cannot answer it either, before the page does or after: `ThreadSink` refuses that result (P-28). The result of the page goes right behind its call, where models want it. `TrustedInput::unanswered_calls` names the open ones; the crate never makes up an answer.
- **A state that is not accepted refuses the request.** To drop it would leave the page and the server with two baselines for the same changes.
- **The model gets the application's description of a page tool**, not the one in the request.
- **What the page wrote is marked** `Origin::Page` in the history: the role does not say it, because a tool message comes from the server or from the page.
- **A handler gets answers only as the thread judged them**, each with the interrupt as the server kept it. A policy does not see the `resume` list.

**D24. A run on a thread is a lease and a revision.** One process allows one open run for each owner and thread. `ThreadStore::save` compares the revision and writes in one step, so servers that share a store cannot overwrite each other either: the later one is refused, and its page is told with `THREAD_NOT_SAVED`. The same rule keeps a run from bringing back a thread that was deleted under it. The thread is saved twice in a run: with the person's message before it starts, and with the answer **before the page sees the end**, because a page that ran a tool sends its result at once. A save that has begun has a task of its own, so an ending that is dropped halfway neither stops it nor leaves its result unknown. A stopped run is saved as far as it came, and a run that cannot be saved ends with `THREAD_NOT_SAVED`, however it would have ended. The store saves a `Thread` whole, so it holds no rule but the comparison.

**D31. A page gets its thread back as snapshots, when it asks or when it shows that it missed something.** AG-UI has no resumption, and asks a producer that restates history to do it with snapshots (`events/lifecycle.mdx`, "Several runs on one stream"). So a page needs no new reader, and the official client reads a replay too.

| A page | Says | Gets |
|---|---|---|
| That was just opened | `forwardedProps.forma.replay`, and nothing else | The thread, in a run that calls no application code, asks no budget and saves nothing |
| That lost a response, or is a second tab | Its messages, among which one is missing or cut short that was said after the oldest one it names | The thread at the head of its next run |
| That sends none of the thread's messages | Nothing about what it holds | Its run alone. It may leave its history out on purpose |

- **Why a request of its own.** The first request of a page would otherwise have to start the agent, and opening a page would cost a model call. A request without messages cannot stand for it: that is also a press on a surface, or a first paint.
- **Why the head of a run too.** What a lost response said belongs before the next answer, and a page does not know what it missed. A page without tools keeps no calls, so only texts count there.
- **Why all of its messages count, and not only what follows its own last words.** A page can miss a run of another tab, speak, and lose that response too. Its own words then stand behind what it missed. The cost: a page that leaves out something in the middle, or reads no `MESSAGES_SNAPSHOT`, is told the thread again in each run. A page may leave out what is oldest. What no snapshot could bring, because it does not fit, is not missed either.
- **What comes, in this order**: `STATE_SNAPSHOT`, `MESSAGES_SNAPSHOT` with the activities at their places, and each activity that did not fit in with the messages. The state is first because the messages say whether a page is behind: one that lost the connection between the two would otherwise pass as up to date with its old state, and overwrite the thread's.
- **Two snapshots of the messages, when the order needs it.** A snapshot moves nothing that the page holds, and puts what is new at the end. So if the page has a message that stands behind one it missed, a first snapshot holds only what comes before that message, and the second one all.
- **The conversation is one event**, because each such snapshot is the whole of it, so it cannot come in parts. What does not fit into 1 MiB is left out from the oldest turn on, and `metadata.forma` says `{"version": 1, "leftOut": n}`, with what the thread itself let go. If the message that the request brought does not fit, no messages are sent: they would take it off the page.
- **What only the page has stays there.** While a question is open the server takes no message. Such words are repeated at the end of the snapshot, or the page would lose them and never send them again. They have to be the last on the page, because only what a person says at the end of a request counts. So if the page missed something, they are off it between the two snapshots, and a connection that is lost just there takes them with it.
- **The run of a page that is behind starts from the thread's state**, not from the older one in its request. Two tabs that take turns hold one list then, once both have something of the conversation. The price: what the page changed in its state by itself, and an Undo, do not count in that one request.
- **A change of the state after a run's last words is not noticed as missed**, and neither is one in a run that says nothing. A page that has all the messages counts as up to date, so its older state replaces the thread's. The server cannot tell that from a page that changed its state itself. So a run changes the state first and speaks after it.
- **Two tabs that both opened an empty thread do not.** The first words of the second one name no message of the thread, so nothing says that it is behind. Its empty state replaces the thread's: A says Milk, B says Tea, and the list is Tea, while the conversation still says that Milk is on it. B does not see what A said until it asks. The server cannot tell such a page from one that leaves its history out on purpose. A page can: if it opened an empty thread, it asks with `replay` once more before its first words.
- **The answer ends as the thread's last run did**: with its open interrupts, as `cancelled` if that run stopped before its end, else as a success. A cancelled run is what makes the bridge ask for a full paint, and that is right here: the run may have stopped between the state and the surface. **One case is not told.** If the run after the cut one only asks a question, the replay ends with that interrupt, because the page could not answer it otherwise. The bridge then trusts a surface that may be older than the state. The server knows it and paints in full in the next run, so only the picture until then is old.
- **A response counts as an open run of its owner until its last event is handed to the connection**: a replay, a run that only asks the open questions again, and every other run (D85). Each can hold megabytes that wait for a slow page. The thread is not closed for that time. The cost: a connection that died with a large response in it holds one of the four places until the server's TCP gives it up.
- **What a page refuses is not kept.** A state over 100,000 values, counted as the page does, is refused in the run that sends it, so the developer hears of it. One that came with a request is not kept. When the state, or an activity over 1 MiB, was left out for its size, the thread counts as cut, and the page asks for a full paint. An activity that only had no room beside the others goes in silence, as old messages do.
- A replay is refused with `THREAD_BUSY` while a run is open, as every request is. A page that is loaded again during a run gets what that run left, a moment later. A thread that is not there, or is somebody else's, gives an empty conversation and is not made by asking.
- **Trimming goes by turns**: from what a person said to what was said before they spoke again. No answer stays without its question, and no result without its call. If the last turn alone is over a bound, its question stays and the oldest of what followed goes. Only the history of a run that is open can begin with an answer whose question went.
- **A tool call that nobody answered** waits on, because a slow page may still bring its result, and `answered_history` tells the model that there is none. No later page runs it: the first may have done so. **An approval that nobody gave** is asked again by each page, until it is answered or cancelled. Once its time is over it can only be cancelled.
- **What belongs to a conversation is kept in its thread.** `Run::keep` puts the application's own beside the messages. So deletion and expiry have one place, and a run that is still open cannot bring a part of it back.

**D52. The record of a run is written beside it, says what the server knows, and holds sizes in place of words (FORMA-519).** `RunEndpoint::audit` takes an `Audit`, once. Without one nothing is built, and nothing else changes.

| Question | Decision |
|---|---|
| Who writes | The endpoint, the sink of the run and `TrustedInput::tool` put a record into a queue, with a number and the time. One thread of the sink's own takes them out, one after the other. So a sink is a plain function that may block, needs no runtime, and can neither hold up nor end a run |
| When | After what a record says has happened: an answer once the request that brought it is saved, a question and an end once the thread is. The save of a request and its records are one task, so a connection that breaks does not part them: the answer is on record, and the run ends as stopped by the page. `approval.used` is the exception, and goes in before the work begins. In the queue is not yet on the disk: to wait for that would let a slow log hold up a run. An act that may not happen without its record writes one in its own transaction |
| What is lost | What comes when 8 MiB wait, and what the sink does not take. The numbers go on, so there is a gap, the next record says how many are missing, and `lost()` counts them. The crate tries nothing twice, because only the sink knows whether a second try is safe |
| What an answer was | The crate sees an answer and does not know what the application makes of it. It names what it can tell from the entry, and `unjudged` for the rest. A cancellation after `expiresAt` is `expired` and no refusal: nothing else can be sent then. The thread remembers that it was late, so a retry says the same. That something was done under an answer only the application can say: `input.tool("issue_refund").under(answer).run(work)` |
| What a tool call was | A result in the stream does not prove that a tool ran: a call that a person declined gets one too, for the model. So without `input.tool` it is `answered`, and never `ran`. A call without a result is in `open` of the end of its run, and gets its record when it is settled |
| The page's tools | The page alone knows of the consent. It says so with the results, in `forwardedProps.forma.consent` ([BRIDGE.md](BRIDGE.md) section 4). The record marks it as the page's word, and nothing else reads it |
| Names | One that the application's own code vouches for: fixed text, a tool that the policy allows, or one on the list of `names`. A model can put a sentence into the name of a tool, so of any other the record has the size |
| Ids | They have to join the record to the thread, and pages and models choose some of them. One that looks like an id is recorded as it is. In place of any other there is a mark of it, always the same |
| A server that died | Leaves a run without `run.ended`. The next server writes no end in its name: it does not know one. Its log has another id |
| No record | A replay, and a run that only asks the open questions again: no code of the application's runs. A request that is refused, but for an answer in it that did not count, which leaves one record whatever number of answers it had. When the store fails, hangs or panics, each answer and each result of a page tool has a record with the code `STORE_FAILED`: the store may have it all the same, and the retry then passes for a repeated one |

The cost if it is wrong: an application that does not use `input.tool` has the yes on record and not what followed from it. `docs/agent-ui/by-hand-server.md` says so where it shows the record.

| Feature | Adds | Default |
|---|---|---|
| none | The types, `Run`, `Sequencer`, `sse::frame`, `parse_input`, the traits, `MemoryThreadStore`. Only serde and serde_json | on |
| `axum` | `src/channel.rs` and `src/axum.rs`: a bounded channel between the run and the response, so a page that stops reading slows the producer | off |

## 8. `forma-a2ui`

The crate is not a second engine. It checks and builds what our own server sends, and writes it as HTML for the first response. It has no processor for incoming surfaces.

| File | One job | Owner |
|---|---|---|
| `src/generated/` | Both message directions, the common types, the catalog definition, `ErrorCode`, and the check table with its checker. Not the Basic Catalog: a component is open data, checked against a catalog document | FORMA-475 |
| `src/pointer.rs`, `src/catalog.rs` | JSON Pointer, refusing prototype keys; `Catalog::from_json`, which never fetches a reference | FORMA-482 |
| `src/evaluator/` | The part of JSON Schema that catalogs use: compiled once at load, then run without backtracking. Private to the crate (D25) | FORMA-482; FORMA-483 adds where a component holds its actions |
| `src/check.rs` | One message, one component or one call against its catalog, with the verdicts of `engine/check.ts`; `Problem`, `refusal_of`; the older bare keys | FORMA-482; FORMA-555 adds `refusal_of` |
| `src/capabilities.rs` | `ServedCatalogs`: the catalogs a page and the server have in common (FORMA-503). FORMA-479 adds the rest of what a page declares and the agent's own declaration, with `acceptsInlineCatalogs: false` | FORMA-503, FORMA-479 |
| `src/validate.rs` | `Validator`, which holds each surface's state; `ValidationConfig` | FORMA-555 |
| `src/regex.rs` | `check_pattern`: the dialect and the safety check of `regex`, as `basic/regex.ts` has them (D39) | FORMA-573; FORMA-508 keeps what a part matches, for `src/eval/pattern.rs` |
| `src/topology.rs`, `src/data_model.rs` | The tree and the data of one surface, with the verdicts of `engine/topology.ts` and `engine/data-model.ts`. Private to the crate | FORMA-555 |
| `src/surface.rs`, `src/diff.rs` | `Surface`: components with their actions, and data; `diff`, `Difference` (D21) | FORMA-483 |
| `src/action.rs`, `src/returned_data.rs` | `read_message`; `IssuedActions`, `decode_action`, `DecodedAction`, `ActionError` (AS-10); `read_data_model` (AS-15) | FORMA-483. FORMA-646 adds `DecodedAction::text`, and to what a thread keeps of each offer one letter for each entry of its context, and of each surface where the application's own components wrote (D73) |
| `src/agui.rs` | The carriage of [BRIDGE.md](BRIDGE.md): `PageRequest`, what a request says about the page's surfaces; `PageSurfaces` and `SurfaceUpdate`, what takes the page to the next one | FORMA-484; FORMA-516 adds `page`, `add`, `written` and `unwritten`, for a surface that is written while its run is open |
| `src/conversation.rs` | A conversation that the server holds (D55): the trait `Conversation`, `Conversations` with `serve`, `agent` and `run`, `Turn`, `Setup`, `ThreadId`, `Entered`, `Screen`, `Failed`, `Failure`. Behind the feature `conversation`, which turns on `server` and `agui` | FORMA-600. It adds `PageSurfaces::shown` to `src/agui.rs`. FORMA-644 adds `StartError::Origin`. FORMA-646 adds `Turn::call`, `result`, `asked` and `draw`, `Conversation::attempted`, `Failed::Model`, and the three private files `src/conversation/press.rs` (the rule of a press, at the moment of the press), `src/conversation/reads.rs` (what an entry reads, decided when its action is offered: D73) and `src/conversation/draw.rs`, all only with the feature `agent` |
| `src/testing.rs` | `SurfacePage`: a `TestPage` that holds surfaces, types and presses (D48). `open` does what a page does when it opens, `reload` names the catalogs as a page does, and `refused` is the code of what the last run refused | FORMA-526; FORMA-653 adds the last three |
| `src/eval/`, `src/ssr/`, `src/server.rs` | Bindings and the functions that need no language data, with the browser's answers; a checked surface as HTML, with the paint beside it; the helper for a `forma-server` page. Their exports are in [SSR.md](SSR.md) section 10 | FORMA-508; FORMA-510; FORMA-512 |
| `src/agent/` | The model kit. `rules.md` is the text that holds for every catalog; `tool.rs` the flat tool in its two forms, and their schema; `model.rs` `Provider` and the messages; `draw.rs` `ModelKit`, `Drawing` and the loop; `answer.rs` reads the arguments of a call and writes the messages of the standard from them (D58); `repair.rs` the report to the model; `shape.rs` data without its values; `catalogs.rs` several catalogs in one kit, with `rules-catalogs.md`, the sentences that only such a kit adds; `placed.rs` the line about a table and a figure that the application placed (D59); `usage.rs` tokens; `recorded.rs` a provider for tests. For a screen that arrives while the model writes (D47): `stream.rs` `StreamingProvider`, `Piece` and the loop of `ModelKit::stream`; `reader.rs` what is complete in a text that is still arriving; `settle.rs` what takes a page from the surface it shows to another one; `rules-streaming.md` the two sentences that only a streaming kit adds | FORMA-514; FORMA-516 adds the four of D47; FORMA-602 makes the tool flat (D58); FORMA-605 adds `catalogs.rs` and `placed.rs` (D59) |
| `src/build.rs`, `src/build/` | A catalog document to Rust builders: `shape.rs` reads the schemas, `names.rs` makes the names and comments, `build.rs` writes the file | FORMA-502 |
| `src/typed.rs` | What generated builders are made of, and what a caller hands to them: `path`, `Event`, `Check`, `Accessibility` | FORMA-502. FORMA-646 adds `Children::key`, the key hint of a template's rows |
| `src/basic.rs`, `src/basic/` | Behind the feature `basic` (D61): the standard's Basic Catalog for a server that draws with it. `CATALOG`, its document as JSON; `INSTRUCTIONS`, what a model is told of it; and a builder for each of its 18 components and 14 functions, with `CATALOG_ID`. `src/basic/catalog.json` and `instructions.md` are copies, because a published crate cannot reach outside its folder, and `tests/basic.rs` holds them to the vendored document and the generated text | FORMA-527 |
| `src/data.rs`, `src/data/` | Behind the feature `data` (D61): the catalog Forma Data in the same way, with the builders `Table` and `Figure`. Its document and its text for a model are copies of what `packages/a2ui-data` generates, and `tests/data.rs` holds them to it | FORMA-635 |

```rust
impl Catalog {
    pub fn from_json(document: &serde_json::Value) -> Result<Catalog, CatalogError>;   // CatalogError { path, message }
    pub fn id(&self) -> &str;
    pub fn metadata(&self) -> Option<&Metadata>;
    pub fn components(&self) -> &BTreeMap<String, ComponentEntry>;   // allowed_parents, allowed_children, metadata
    pub fn functions(&self) -> &BTreeMap<String, FunctionEntry>;     // return_type, allowed_callers, requires_user_activation
    pub fn check_component(&self, component: &Value) -> Vec<Problem>;   // by itself: a call into another catalog is not judged
}
/// The catalogs of a surface, and the `catalogId` it was created with.
pub struct Scope<'a> { /* private */ }
impl<'a> Scope<'a> { pub fn new(catalogs: &'a [Arc<Catalog>], default: Option<&'a str>) -> Self; }
/// Stateless: every reason the message may not be sent. `createSurface` brings its own default catalog.
pub fn check_message(message: &Value, scope: &Scope<'_>) -> Vec<Problem>;
pub fn check_component(component: &Value, scope: &Scope<'_>) -> Vec<Problem>;
pub fn check_call(call: &Value, scope: &Scope<'_>) -> Vec<Problem>;
pub fn references(component: &Value, scope: &Scope<'_>) -> Vec<Reference>;   // Reference { path, component_id, template }
pub fn nested_calls(component: &Value) -> Vec<(String, &Value)>;             // with the JSON Pointer to each
pub fn read_older_keys(message: &mut Value, scope: &Scope<'_>);              // bare `catalogId`, `metadata`, ... to their `@` keys

/// The catalogs the server draws with, and older versions, each until a moment that the application states.
pub struct ServedCatalogs { /* private */ }
impl ServedCatalogs {
    pub fn new(current: Vec<Arc<Catalog>>) -> Self;                             // preferred first
    pub fn older(self, catalog: Arc<Catalog>, until: SystemTime) -> Self;       // only for a page that names it
    /// What both have, in the page's order: create a surface with the first. `None`, for a page that states nothing, gives the current ones.
    pub fn agree(&self, capabilities: Option<&Value>, now: SystemTime) -> Result<Vec<Arc<Catalog>>, CapabilitiesError>;
    pub fn agent_capabilities(&self, now: SystemTime) -> AgentCapabilities;     // `"acceptsInlineCatalogs": false`
}
/// The `a2uiRendererCapabilities` in the metadata of a transport, as strict as upstream's reader. Never an inline catalog.
pub fn read_renderer_capabilities(metadata: &Value) -> Result<Option<RendererCapabilities>, CapabilitiesError>;
pub struct CapabilitiesError { pub code: ErrorCode, pub path: String, pub message: String }   // CATALOG_NOT_FOUND when nothing is in common

/// The one report a page would send for a message with these problems.
pub fn refusal_of(problems: &[Problem]) -> Option<Problem>;

pub struct Validator { /* one SurfaceState per surface */ }                  // Clone: a point to come back to
impl Validator {
    pub fn new(catalogs: Vec<Arc<Catalog>>, config: ValidationConfig) -> Self;
    /// Checks a message, as it goes on the wire, against the surface it joins. On `Ok` it is recorded. On `Err` nothing changed.
    pub fn check(&mut self, message: &Value) -> Result<(), Vec<Problem>>;
    /// The end of a run: everything referenced must have arrived.
    pub fn complete(&mut self, surface_id: &str) -> Result<(), Vec<Problem>>;
    pub fn surface(&self, id: &str) -> Option<&SurfaceState>;                 // catalog_id, sends_data_model, component, component_ids, data
    pub fn surface_ids(&self) -> impl Iterator<Item = &str>;
}
pub struct Problem { pub code: ErrorCode, pub surface_id: String, pub component_id: Option<String>, pub path: String, pub message: String }

/// One whole surface, checked step by step while it is built. `catalogs` are the page's, the surface's own first.
impl Surface {
    pub fn new(id: &str, catalogs: &[Arc<Catalog>]) -> Result<Self, Vec<Problem>>;
    pub fn component(&mut self, id: &str, component: &str, settings: Value) -> Result<&mut Self, Vec<Problem>>;
    pub fn add<C: typed::Component>(&mut self, id: &str, component: C) -> Result<&mut Self, Vec<Problem>>;   // a generated builder; ends in `component`
    pub fn data(&mut self, path: &str, value: Value) -> Result<&mut Self, Vec<Problem>>;   // as `updateDataModel` writes
    pub fn send_data_model(&mut self) -> &mut Self;
    pub fn paint(&self) -> Result<AgentToRendererMessage, Vec<Problem>>;                    // one `createSurface`, strict
}
/// `FullPaint` is a `createSurface`: the page has to drop the old surface first.
pub enum Difference { Changes(Vec<AgentToRendererMessage>), FullPaint(Box<AgentToRendererMessage>) }
pub fn diff(old: &Surface, new: &Surface) -> Result<Difference, Vec<Problem>>;              // `Err`: `new` cannot be painted

/// What a thread's surfaces offer. Plain data with serde, one for each thread. Empty is the default.
pub struct IssuedActions(/* private */);
impl IssuedActions {
    pub fn issue(&mut self, surface: &Surface);                                             // with every surface that is sent
    pub fn issue_state(&mut self, surface_id: &str, state: &SurfaceState, send_data_model: bool);   // one that a `Validator` holds, such as a model's
    pub fn withdraw(&mut self, surface_id: &str);
    pub fn take_once(&mut self, action: &DecodedAction) -> Result<(), ActionError>;         // for an action that must not run twice
}
/// `action` is the bare body, as `forwardedProps.a2uiAction.userAction` holds it.
pub fn decode_action(action: &Value, issued: &IssuedActions, catalogs: &[Arc<Catalog>]) -> Result<DecodedAction, ActionError>;
pub struct DecodedAction { pub name: String, pub surface_id: String, pub component_id: String, pub timestamp: String,
                           pub user_message: Option<String>, pub context: Map<String, Value> }
pub enum ActionError { Malformed(Vec<Problem>), NotIssued, Context { entry: String }, CatalogNotFound { id: String }, Repeated }
pub fn read_message(message: &Value) -> Result<RendererToAgentMessage, Vec<Problem>>;       // any message of a page
pub fn read_data_model(returned: &Value, issued: &IssuedActions) -> Result<RendererDataModel, Vec<Problem>>;
```

In `forma_a2ui::typed`, for a caller of generated builders:

```rust
pub fn path(pointer: impl Into<String>) -> Path;                                            // `{"@path": ...}`
impl Path { pub fn each(self, component_id: impl Into<String>) -> Children; }               // a list template
pub fn index(first: impl Into<Dynamic<Number>>) -> Call;                                    // `@index`
pub struct Dynamic<T>;   // a value of the kind `T`, a `Path` or a call. `T`: String, bool, Number, Integer, Json, List<T>, or a generated type
impl Event { pub fn new(name) -> Self; pub fn context(self, entry: &str, value: impl Into<Dynamic<Json>>) -> Self; pub fn user_message(self, message) -> Self; }
impl Check { pub fn new(condition) -> Self; pub fn message(self, message: impl Into<String>) -> Self; }
impl Accessibility { pub fn new() -> Self; /* label, description, live, hidden */ }
pub trait Component { const CATALOG_ID: &'static str; const NAME: &'static str; }           // a builder with every required setting
pub trait Function {}                                                                       // the same for a call
```

With the feature `build`, in `forma_a2ui::build`:

```rust
pub fn builders(document: &Value) -> Result<String, CatalogError>;                          // the text of one Rust file
pub fn write_builders(document: impl AsRef<Path>, to: impl AsRef<Path>) -> io::Result<()>;  // for a build script
```

With the feature `agui`, in `forma_a2ui::agui`:

```rust
pub fn allow_surfaces(policy: DefaultTrustPolicy) -> DefaultTrustPolicy;                     // the keys and the context entry of BRIDGE.md
pub struct PageRequest { pub catalogs: Vec<Arc<Catalog>>, pub asks: Asks, pub data: Option<RendererDataModel>,
                         pub errors: Vec<RendererError>, pub ignored: Vec<String> }
pub enum Asks { Action(DecodedAction), Refused(ActionError), Question, Paint }               // in the order of BRIDGE.md 4.2
impl PageRequest {
    pub fn read(input: &TrustedInput, served: &ServedCatalogs, surfaces: &PageSurfaces, now: SystemTime) -> Result<Self, CapabilitiesError>;
    pub fn shown(&self, surface_id: &str) -> Option<&Value>;                                // the state the page's copy was drawn from
}
impl From<CapabilitiesError> for Rejection {}                                               // 422 `A2UI_CATALOG_MISMATCH`
/// What a server keeps with each thread. Plain data with serde. Empty is the default.
impl PageSurfaces {
    pub fn of(input: &TrustedInput) -> Self;                                                // what the thread keeps, and the surfaces its page was shown
    pub fn keep<S: Sink>(&self, run: &mut Run<S>);                                          // with the thread, before the update is sent
    pub fn show(&mut self, old: Option<&Surface>, new: &Surface) -> Result<SurfaceUpdate, Vec<Problem>>;
    pub fn remove(&mut self, surface_id: &str) -> SurfaceUpdate;
    pub fn issued(&mut self) -> &mut IssuedActions;
}
impl PageSurfaces {                                                                         // for a page handler, which has the thread and no run (D49)
    pub fn of_thread(thread: &Thread) -> Self;                                              // what the thread keeps. Not the page as it was painted: a document that is loaded is a new page
    pub fn keep_in(&self, thread: &mut Thread);                                             // save the thread before the response leaves
}
impl PageSurfaces {                                                                         // a surface that is written while its run is open (D47)
    pub fn page(&mut self, catalogs: &[Arc<Catalog>]) -> Validator;                         // a copy of the page as the runs of the thread left it, to draw on. A surface that `serve` wrote is not on it
    pub fn add(&mut self, request: &PageRequest, page: &Validator, surface_id: &str, messages: &[Value]) -> Result<SurfaceUpdate, Vec<Problem>>;
    pub fn written(&mut self, page: &Validator, surface_id: &str) -> Result<SurfaceUpdate, Vec<Problem>>;   // the drawing is over: the surface offers something again. Gives what the page still lacks
    pub fn unwritten(&self) -> Vec<String>;                                                 // the surfaces whose drawing was dropped
}
impl SurfaceUpdate {
    pub fn event(&self) -> Option<&Event>;                                                  // `None`: the page shows it already
    pub async fn send<S: Sink>(self, run: &mut Run<S>) -> Result<(), RunError<S::Error>>;
}
```

**To decide what goes out and to send it are two steps.** `show` records what the new surface offers, and only `send` needs the run. The application keeps its `PageSurfaces` in between. If the connection is lost while the update is sent, the page still shows the old surface, and a press that the new one does not offer is refused there. Had it been recorded after the event, the same button would have worked twice.

`PageSurfaces` in memory also holds the page in a `Validator`, and how many JSON values and bytes each activity may still gather ([BRIDGE.md](BRIDGE.md) 2.4). As JSON it holds only what the surfaces offer, and the number of messages since each full paint. `of` makes the page again from the activities of the thread, and counts the values in them. So after a replay the server knows what the page was given, and a change that such a page refuses does not go out. A server that keeps the JSON somewhere else sends changes it cannot check, until its next full paint, and counts from the 50,000 values that a page has at most when it asks for changes.

**What a surface's activity gathers after a paint has three bounds: 256 messages, the 50,000 values that a page has room for, and the bytes that a thread keeps of one activity, 1,047,552 with its paint.** `show` then paints in full, which starts the activity anew. That bounds what a thread keeps of a surface, what a replay sends of it, and what every client holds. A surface whose full paint does not fit into one event is refused before anything is recorded.

With the feature `agent`, in `forma_a2ui::agent`:

```rust
pub trait Provider {                                                        // the application's
    type Error;
    fn answer(&self, request: &ModelRequest<'_>) -> impl Future<Output = Result<Reply, Self::Error>> + Send;
    fn takes(&self, part_type: &str) -> bool;                               // parts of a tool result; only "text" by default
}
pub struct ModelRequest<'a> { pub system: &'a str, pub tool: &'a ToolDefinition, pub messages: &'a [Message] }   // `tool`: the form that applies
pub enum Message { User(String), Assistant(String), ToolCall { id, name, arguments }, ToolResult { call_id, content: Content } }   // no system message
pub struct Reply { pub calls: Vec<ToolCall>, pub cut_off: bool, pub usage: Usage }    // ToolCall { name, arguments }, both text
pub struct ToolDefinition { pub name: &'static str, pub description: &'static str, pub parameters: Value }

impl ModelKit {
    pub fn new(document: &Value, instructions: &'static str) -> Result<Self, CatalogError>;
    pub fn with(self, words: &'static str) -> Self;                         // the application's own system text
    pub fn with_catalog(self, document: &Value, instructions: &'static str) -> Result<Self, CatalogError>;   // a further catalog for the same screen (D59)
    pub fn catalog(&self) -> &Arc<Catalog>;                                 // the surface's
    pub fn catalogs(&self) -> &[Arc<Catalog>];                              // all of them, for the page's Validator
    pub fn tools(&self) -> &[ToolDefinition; 2];                            // for a surface that is not there yet, and for one that is up (D58)
    pub fn whole_schema(self) -> Self;                                      // every setting of every component in the schema
    pub async fn draw<P: Provider>(&self, provider: &P, page: &mut Validator, drawing: &Drawing, attempts: &mut Vec<Attempt>)
        -> Result<Vec<Value>, DrawError<P::Error>>;                         // the messages to send
}
impl Drawing {
    pub fn new(surface_id: impl Into<String>, conversation: Vec<Message>) -> Self;
    pub fn with_data(self, data: Value) -> Self;                            // under /app, sent with each drawing; the model gets its shape
    pub fn with_dataset(self, name: impl Into<String>, sentence: impl Into<String>, dataset: &Dataset) -> Self;   // at /app/<name>; the model gets one line (D59)
    pub fn with_figure(self, name: impl Into<String>, sentence: impl Into<String>, figure: &Figure) -> Self;
    pub fn with_send_data_model(self) -> Self;
}
pub struct Attempt { pub usage: Usage, pub outcome: Outcome, pub place: Option<String>, pub without_data: Vec<String> }   // Valid, Unreadable, Refused(codes), NoAnswer, Unfinished. `place` is `Button.action`: words of the catalogs alone. `without_data` is what the screen still shows and this drawing took away: `Table.data "/app/parcels"`
pub enum DrawError<E> { Application(Vec<Problem>), Provider(E), Refused(Vec<Problem>), Unfinished }   // Debug: the kind and the codes
pub const MAX_REPAIRS: usize = 2;

pub trait StreamingProvider: Provider {                                     // the application's, for a model that streams (D47)
    type Parts: ReplyParts<Error = Self::Error> + Send;                     // to drop it ends the request
    fn stream(&self, request: &ModelRequest<'_>) -> impl Future<Output = Result<Self::Parts, Self::Error>> + Send;
}
pub trait ReplyParts { type Error; fn next(&mut self) -> impl Future<Output = Result<Piece, Self::Error>> + Send; }
pub enum Piece { Call { name: String }, Arguments(Vec<u8>), Usage(Usage), End { cut_off: bool, usage: Usage } }
impl ModelKit {
    pub fn streaming(self) -> Self;                                         // the model is told the order that shows something early
    pub fn stream<'a, P: StreamingProvider>(&'a self, provider: &'a P, page: &'a mut Validator, drawing: &'a Drawing, attempts: &'a mut Vec<Attempt>) -> Stream<'a, P>;
}
impl<P: StreamingProvider> Stream<'_, P> {
    pub async fn next(&mut self) -> Result<Option<Vec<Value>>, DrawError<P::Error>>;   // the next messages; `None` when the screen is whole
    pub fn page(&self) -> &Validator;                                       // what the page was sent so far
}
impl Recorded { pub fn in_pieces_of(self, bytes: usize) -> Self; }          // also a `StreamingProvider`, whose parts are `RecordedParts`
pub struct Asked { pub system: String, pub tool: ToolDefinition, pub messages: Vec<Message> }   // one request that a `Recorded` model was sent
```

**D26. A model's answer stands or falls as a whole.** The kit writes the messages of the standard from an answer (D58), checks every one of them on a copy of the page's `Validator` and then closes the run. One wrong message undoes those before it, and the model writes the whole answer again. The other rule, to keep the good ones, would show a person half a screen for the time of a call, and the model would have to know what was kept. It costs the output tokens of the good messages once more. An answer that is sent while it arrives cannot be undone this way: D47 says what happens then.

**D47. A screen that arrives in parts is a preview, and the whole answer stays the judge (FORMA-516).** A model takes seconds, and writes all components of a screen in one call. `ModelKit::stream` puts the first component on the page long before the last is written.

- **What the standard allows.** The components and the data of a `createSurface` are optional, `updateComponents` adds to a surface that is there, and a page draws from the root on while the rest arrives (`a2ui_protocol.md`, "`createSurface`", "`updateComponents`" and the adjacency list model). So one `createSurface` with everything inside, and one without that is followed by `updateComponents` and `updateDataModel`, give the same surface. The kit sends the second form: the surface with the first part that is complete, then each component and each member of its data. On a surface that is up it is each component and each change to the data. They differ in one point. A whole answer applies its data before its components, and parts come in the order the model writes. So a streaming kit tells its model to write the data first, in two sentences that no other kit has (`rules-streaming.md`).
- **Upstream's SDK goes less far.** It holds a `createSurface` back until its object closes, and gives out each later message as it closes (`conformance/agent/direct_json/response_streaming.yaml`, `test_stream_create_surface_inline_components_in_small_chunks_v10`). With that rule a screen that is one message shows nothing until its end.
- **Nothing half goes out.** `reader.rs` looks at each byte once, follows two levels, the arguments and the components or the data in them, and gives out a value only when its last byte is there, wherever a piece ends. What became complete in one piece of the answer is one message, and each message passes the checks of `draw` on the page's `Validator` before it is given. That `Validator` takes a message only when all of those checks pass, also the two that it does not make itself: a binding to data that the application does not have, and a pattern that a page refuses. So it never holds what was not sent. The reader judges nothing, and gives up on anything unusual: a member beside the components and the data, the data in the form of the other case, an id twice, a member without a name. Then the rest of the answer waits for its end.
- **The whole answer is judged when it is over, by the code of D26.** So a verdict never depends on how the answer was cut, and the reader has no need to be right about text that is wrong. The page is then taken to the judged screen, if it does not show it already. It costs one more reading and one more check of each answer, both linear in its length.

| The whole answer | What the page gets | Why |
|---|---|---|
| Valid | Nothing more, or the difference if the parts did not add up to it | The parts were the screen |
| Refused, and a repair is valid | It keeps what it shows while the model writes again. Then the difference to the repaired screen | To take the part away and bring most of it back a few seconds later would move everything twice. A repair is not sent in parts: it is judged as a whole (D26), and a second half screen over the first helps nobody |
| Refused, repairs included, or the provider failed | The messages that take it back to where it was. A new surface is deleted. Then the error | A person must not be left with half a screen that looks finished. And the next drawing starts from a screen that was judged, not from a part |
| The drawing was dropped: the person left, or the run was stopped | Nothing: nothing can be sent | The request to the model ends at once. The `Validator` holds exactly what was given, and `attempts` has the open call as `Unfinished`. The next request paints in full, as after every run that did not finish ([BRIDGE.md](BRIDGE.md) 2.7) |
| The run may send no more ([SECURITY.md](SECURITY.md) section 6) | `Turn` takes it back to where it was: the surface in full as it was before, with what it offered, or its removal. Then `RUN_ERROR` with `RUN_TOO_LARGE` | As for a failed provider. The parts that were refused never arrived, so the difference to them is no way back. It also holds for a surface whose rest is refused in `written`, and for an agent that does not pass the refusal on: the run knows that it is full. An application that writes `PageSurfaces` itself can still send a removal, or leaves the surface among the `unwritten` ones, as a stopped run does |
| Only a call of `next` was dropped, as a race against a timer does | At the next call the messages that take it back to where it was. Then the error `Unfinished` | `None` means that the screen is whole, so it must never follow a wait that was dropped. The kit does not go on with the answer: a provider may have lost a piece in the dropped call, and a repair would be asked and paid for again each time |

- **The difference keeps the surface when it can.** It sends the components that differ, and the data whole if it differs, applies that to a copy of the page, and uses it only when the copy then holds the judged surface. So it keeps the surface exactly when the judged screen has every component that is shown. Else it deletes the surface and creates it again in one go, with `sendDataModel` if the judged surface, or the one before the drawing, was created with it (the `Validator` keeps that), as the bridge does with a full paint that leaves a component out ([BRIDGE.md](BRIDGE.md) 2.3): no message can take a component away, and one that was left behind with a child that never came would be reported at the end of every later run.
- **Nothing on a surface can be used while it is drawn, nor after a drawing that was dropped.** The label of a button may be the new one while its action is still the old one. `PageSurfaces::add` takes back what the surface offered, `written` records it again, and a thread keeps which surfaces never got there (`unwritten`). A surface that did not fit into one event does not get there either, and the next `add` paints it in full.
- **What one answer makes a run send stays in proportion to it.** A page takes no change of a surface that fills its activity, which is one of about 100,000 JSON values, so each message would be a full paint: 2,000 labels on 120,000 values were 482 MB. `add` holds the messages of such a surface. It goes out in full after 256 of them, after 512 more, and so on, or as soon as as many values came as it had, and `written` gives the rest. One that does not fit into an event is tried again after 1, 2, 4 messages and so on, because to try costs as much as to send. A `show` that fits starts all of this anew.
- **What is read has the bound of a whole answer**: 1,048,576 bytes, counted while it arrives, and the request is let go of there. A piece that brings nothing counts as one byte, so an answer of such pieces has an end too. Depth below the two levels is a number. Measured in a debug build on an Apple M-series: an answer without an end is let go of after 0.04 s when it is text, and after 1.7 s when it is 23,000 components, of which the 10,000 that a page takes went out one by one.
- **Held by**: every byte of five answers as a cut, 3,403 in all, and random pieces of each of the 144 recorded answers, right and wrong, give the page what `draw` gives it; one byte at a time too.

**D58. A model writes the components and the data of a surface, and the kit writes the messages around them (FORMA-602).** Before, a model wrote `{"messages": [{"version": "1.0", "createSurface": {"surfaceId", "catalogId", ...}}]}`. Every answer that the evaluation of FORMA-515 refused was JSON that broke at its end, and most broke where those messages close. The kit knows all that stands in them.

| Question | Decision |
|---|---|
| What a model writes | For a surface that is not there yet `{"components": [...], "dataModel": {...}}`. For one that is up `{"components": [...], "updateDataModel": [{"path", "value"}]}`, each part optional and one of them there. An entry has both its members: the standard reads one without a path as a change of all the data, and a model that forgot the path did not ask for that. The names are the standard's own for what stays: `dataModel` is what a `createSurface` calls it, and `updateDataModel` what changes it |
| Which of the two a request offers | The kit knows whether the surface is up, so `ModelRequest::tool` is the form that applies. The form of the other case is refused with a sentence that names the right one |
| What the kit writes | The messages of the standard: the version, the surface, the catalog and the order. One `createSurface` for a new surface. For a change, each `updateDataModel` in the order written and then one `updateComponents`: the data before the components, as a `createSurface` applies them, so no component is drawn before the data it is bound to |
| What a model can no longer say | Another surface, or another catalog: there is no place for either. Every member beside the components and the data is refused by its name, so `sendDataModel` still is (AS-15) |
| An answer in the form of before | `{"messages": [...]}`, or one whole message, is refused with what to write. The sentence is a `Problem`, so it is in `DrawError::Refused`, where the author of a test with a recorded reply finds it. A catalog's own instructions may show whole messages in their examples, as upstream's Basic Catalog does, and the rules say what to take from them |
| How many calls | One. Two calls were two lists of messages before. Now they would be two halves of a screen, and which of them counts would be a guess |
| Where a repair points | Into the arguments: `/components/3/text`, `/updateDataModel/1/path`. A change that the data refuses is reported at the `path` of its entry, because the place in the data is none in the answer. An argument that a provider hands on as text, because it could not read it, is broken JSON like any other: the model is told the place and is not shown the text again |
| The schema of the tool | It names the components, and leaves their settings to the instructions, which say the same. `ModelKit::whole_schema` writes every setting out, for a provider that holds its model to a schema |
| Formatting | A model is asked to write over several lines only a setting that holds objects inside objects, such as an action with its context. The rule that asked for the whole answer as a formatter writes it is gone, and so is the one on where `@checks` stands |

Measured in [`evals/agent-ui`](../../../evals/agent-ui/README.md), on the six requests that broke most, with the smallest model, ten runs of a request for each text, side by side.

| What a model is told | First answer valid | After the repairs | Seconds until a valid screen, mean |
|---|---|---|---|
| The kit as it was | 49 of 60 | 60 | 10.7 |
| The flat tool with the standard's names, no rule on formatting | 42 of 60 | 58 | 12.2 |
| The same with one name for the data, `data` | 50 of 60 | 59 | 10.4 |
| The first without the rule on where `@checks` stands | 45 of 60 | 58 | 10.8 |
| On the four requests with deep settings: the kit as it was | 40 of 40 | 40 | 12.0 |
| The flat tool with the rule for deep settings, without the one on `@checks`: what ships | 39 of 40 | 40 | 12.0 |

- **Answers that are no JSON are of two kinds, and the flat tool takes one away.** The first kind ends behind the last component, and the brackets of the messages around it are missing: 11 of 20 first answers to the two short requests with the kit as it was, and none of 60 with the flat tool. The second kind has one closing bracket too many behind a setting that is nested four or five deep: `{"@path": "/settings/volume"}}}}}}` where five are open. The flat tool does nothing about it. Without a rule on formatting, 3 of 30 first answers to the request with such an action were valid.
- **No answer that is written over several lines broke**, so the rule on formatting stays where the brackets are deep, and only there. The rule of before asked for the whole answer that way. The two larger models did so in every answer, a quarter longer for nothing, and the smallest only for long screens, so its short ones still broke in the first way.
- **The names do not decide it.** 42, 50 and 45 valid first answers of 60 do not differ by more than chance (Fisher's exact test, p = 0.13 for the two that are furthest apart). With two names the kit can say which of them a screen takes.
- **The short schema is as valid**: 103 valid first answers of 105 with either, on the same requests with three models, and all valid after the repairs. It is about 260 tokens where the whole one is about 5,900, of the 15,500 that a model was sent.
- **A provider reads each argument by itself.** A model writes `components` and `dataModel` as two texts, and the provider of the evaluation reads each as JSON. One that is no JSON comes back as far as it could be read with stray characters behind it, the `,,0}` of FORMA-515, or whole as a string. That is why the tool has few arguments and the kit reports a string that is broken JSON as such.
- **Each component as an argument of its own was not taken.** `{"root": {...}, "title": {...}}` leaves no list to close. That provider hands an argument that the schema does not name on as a string, and the bracket too many was there in one of the first three answers all the same.
- **An answer is not mended**, as before (D53): one closing bracket less would make most answers of the second kind readable, and would also draw an answer that lost its end.

The cost if it is wrong: an application that held a model's answer as messages, in a test or in a log, has to write it anew, and `ModelKit::tool` is `tools`. A model that copies a whole message from an example of its catalog pays one repair.

**D59. A kit takes several catalogs, a model names none of them, and a table is told in one line (FORMA-605).** `ModelKit::new` took one document, so a model behind our server drew a `Table` of Forma Data only as a whole surface, with no heading and nothing beside it ([DATA-CATALOG.md](DATA-CATALOG.md), section 7). The same held for the catalog of every application beside the Basic Catalog.

| Question | Decision |
|---|---|
| How a kit gets a second catalog | `ModelKit::with_catalog(document, instructions)`, one call for each. The first catalog stays the surface's. The others stand in the order of their ids, so the order of the calls, and of `with`, `streaming` and `whole_schema`, changes nothing that a model is told |
| What a model is told | The first catalog's instructions as they are, then a heading and three lines that say that one screen may mix them, then the instructions of each further catalog. A kit of one catalog tells what it told before, to the byte: the recording of gate G6 holds that |
| Who writes the catalog | The kit. It writes `@catalogId` beside each component that is not of the surface's catalog, and `catalogId` beside each call of a function that only a further catalog has, from the name. A model that writes `@catalogId` is refused, also when it names a catalog of the kit: a model names no catalog, as it names no surface (D58) |
| Whose function a call is | The page's rule, and no other: a call without a `catalogId` is one of the surface's catalog, wherever it stands, also inside a component of another catalog (`engine/check.ts`, `check.rs`). So a function of the surface's catalog may be called in a `Table`, and the kit names the catalog of every other one |
| What is refused when the kit is made | The same catalog twice, a component's name that two catalogs have, and a function's name that two catalogs describe differently. The error names both catalogs and the name. Two functions of one name that are described alike, with every definition that the description refers to, are one function to a model |
| What a screen that is up is told as | As a model writes one: without the catalogs that the kit wrote, without the surface's own where the application named it, and without `@metadata`. A model is asked to write a component that it changes whole, would write them again, and would be refused. A kit of one catalog does the same |
| Which types are written out | A type of a further catalog is left out when the last one of its name above says the same, with every type that it names. A model is told to look for "the type of that name above", and finds the nearest |
| What every component of the first catalog takes | Is named, when a component of a further catalog lacks it: `Unlike the components of the first catalog above, Chip takes no \`weight\`.` The kit reads it from the two documents. Below is why. Of the Basic Catalog and Forma Data nothing is said, since a `Figure` and a `Table` take a `weight` too (FORMA-620) |
| The schema of the tool | The components of all catalogs by name. `whole_schema` writes each with its settings. A type of a further catalog that says something else than the type of that name before it gets a name of its own there, `Tone-2`, and so does every type that refers to it |
| Where a repair reads what a setting takes | In the instructions of the component's catalog. No two have a component of one name |
| A page without one of the catalogs | Is a mistake of the application: `DrawError::Application` with the id that is missing, before a model is asked. `kit.catalogs()` is what the page's `Validator` is made with |
| How a table reaches the page | `Drawing::with_dataset(name, sentence, &dataset)`, and `with_figure` for one number. They go to `/app/<name>`, beside what `with_data` places. What one drawing places is all that stands under `/app` afterwards, so a drawing that adds a table places the others again. The documentation says so. A component that is left without its data is named to the developer, in `Attempt::without_data` and its log line (FORMA-621), also when it reads the data in a text of `formatString`, as `${/app/total}`, and nothing is refused: the omission is the application's, and a model that is refused for it cannot bring the data back. A name that is no identifier, a name twice, and a table beside data that is no object are refused before a model is asked |
| What a model is told of a table | One line in place of its shape: `/app/parcels: Dataset, "Parcels delivered in each week". 12 rows. "Week of" (date, ascending), "Parcels" (number)`. Every text of the application is a JSON string, in which the line and paragraph separators, the control characters and the marks that turn the direction of a text are escaped too. A table that is cut says `200 of 12,400 rows`. A figure says its unit, whether it has the number of the period before, and for which period. No cell, no number, no name of a row and no text of a number is told, at first, in a repair or later ([SECURITY.md](SECURITY.md), AS-29) |
| A change without the data placed again | The data stays on the page, and the model is told the same line without its sentence. A table is known again by its form: a member of `/app` with exactly the members that `Dataset::placed` writes, or `Figure::placed`. Nothing on a page says who placed it, and D27 keeps it so |
| A table that somebody else wrote | Is told the same way, whoever wrote it and with which call: its form says what it is. Only a kit that has the catalog Forma Data does so (`dataset::CATALOG_ID`). Any other kit tells the shape, as before there was a table: its model has no component to bind one to, and would lose the names it binds to today. What is known only by its form has the limits of a shape: `/app` has at most 100 members, the name is an identifier, and such lines have 16,384 bytes together. Everything past that is told by its shape, which quotes the names or leaves them out |

- **The kit and the page agree on every case.** [`catalogs.json`](../../../spec/agent-ui/corpus/validation/catalogs.json) of the shared corpus has 22 messages of two catalogs: a component of one in the other, the root, a row of a list, who may sit in whom, a rule, a name for a screen reader, and a call of each catalog's function inside a component of each. The page and the `Validator` give each the same verdict, as for every file of that corpus. 19 of them have the answer of a model beside them: the kit writes exactly that message from it, 13 times, or refuses the answer with the code that the page gives the message, 6 times.
- **What the search found.** Every component of the Basic Catalog takes `weight`, its share of a row. Two of the three models wrote it for a `Figure` in a row as well: 3 of 20 first answers on the open requests were refused for it. A general sentence, "a component takes only the settings written under its own name", made it no better: 5 of 14, all of one model. With the setting and the components named, none of 12, and none of the 100 runs that followed. So the kit works out which settings every component of the surface's catalog takes and a component of a further catalog does not, and says so in one sentence for each.
- **What it costs a model to read.** 1,563 tokens more than the Basic Catalog alone, for the same request and the same model: 11,343 where it was 9,780. The text of Forma Data is 5,521 bytes as generated. A type that an earlier catalog's text has in the same words is not written a second time, which takes 1,570 bytes away: the standard's own types were more than a quarter of it. The generated files stay as they are, and so does every byte of the first catalog's text.
- **Measured** in [`evals/agent-ui`](../../../evals/agent-ui/README.md), on ten new requests with what each is owed, five of them held back: 100 runs of three models with the text that ships. All 100 first answers are valid, and 92 show everything that their request is owed. The bar is that of D53 without its rule about seconds, and it is met. Three of the 92 answer "how many?" only with the line under a cut table. If a sentence is wanted there, the share is 89, under the bar of 90.
- **`weight` for a figure and a table (FORMA-620).** Both take it as the Basic Catalog's components do, in the same words, so a model is told the type once. The page sets it as `flex-grow` on the component's element (`a2ui-data/index.ts`), and the server writes it for these two catalogs (`ssr/draw.rs`). The sentence above is gone for this pair with nothing in the kit changed. A table asks for no width of its own, because its first column takes a share of it. In a row it says how much it starts from (`contain-intrinsic-inline-size`), takes what is left, and goes to the next line where that is not there. Before, a table in a row without a weight had no width at all. In a column it takes the whole width, whatever the `align` of the column, and so does a card, a list or a row that holds one: a column that does not stretch its children would give it only what it starts from. In a list that goes sideways it is as wide as that list lets anything be.
- **The recording for it.** All 112 recorded answers are valid as they are, and meet the bar. No model was asked with the new text: in round 1 of the search, before there was the sentence, 17 of 20 first answers were valid, and the three others were refused for a `weight` on a `Figure`, which is right now. The change is written down in `recording/data-told.json`.

The cost if it is wrong: `Start` and the two loops take a kit where they took a catalog, and nothing of that shows outside. An application whose data under `/app` has the exact form of a placed table, and that draws with Forma Data, has its headings told where their shape was told. Headings were told for a placed table already, and DATA-CATALOG.md section 3 says so.

**D62. Every browser test runs in three engines, and a package never asks which browser it is in (FORMA-534, FORMA-618).** Everything had run in Chromium only. The first run in Firefox and WebKit found eight faults that a person had, four in each, and none of them in the takeover that FORMA-618 was filed for: that one was a document of a test without its charset.

| Question | Decision |
|---|---|
| What runs where | All of it in all three with one command, `npm run test:engines`. A pull request runs all in Chromium, and in Firefox and WebKit the files of what can differ between engines, the tests of `@getforma/a2ui-data`, the served example behind `forma-server` and six tests of the two examples: the job `agent-ui-engines`. [CONFORMANCE.md](CONFORMANCE.md), "Three engines", has the table, and `scripts/agent-ui-engines.test.mjs` holds it to the job |
| On which system | macOS. WebKit there is the engine of Safari, and its Linux build is another port, with other fields, keys and players. The tests were written and measured on macOS |
| A repair | By what the standards say or by what all three do, and never by the name of a browser: a field has the focus when the focus is within it, the page hears of a focus on its way down, a sentence runs the way of its language, an arrow key by itself moves a slider without steps by a hundredth, and every other key stays the browser's |
| What a browser does by itself | Is written down as a difference and is not worked around: how a date is typed, which control a press gives the focus, where a text area stands when its selection is set again, how a broken picture is drawn |
| An iPhone | No test runs there. Its date wheel, its keyboard on the screen and a finger are five steps for a person, in [A11Y-CHECK.md](A11Y-CHECK.md) |
| A test that needs Chrome's own protocol | Ends where it asks, in the other two, and counts as skipped: what a screen reader is told, an input method, a forced collection, a slower processor. The comparison of server and browser goes on without the reader's part |

- **Not taken.** A copy of each test for each engine: the same test is the claim, and where a browser has its own way the test says so in the line that differs. Linux for the two engines, which is cheaper: nobody has a Safari there. The comparison of server and browser on every pull request in the two engines: it takes as long as all the rest, and its Chromium run and the takeover's tests hold what a change can break.
- **Cost if wrong.** A fault that only the Linux builds have is found by nobody. A file that is not in the list of the job can break in Firefox or WebKit unseen until somebody runs all of it: the list is in one place, and a wrong guess there costs one line.

**D64. A radio button gets its name when its drawing is done and leaves the page before what is around it, and a list in a setting that finds no room is not resolved (FORMA-630).** The largest list that the bounds allow, 9,996 rows beside 10,000 options of a ChoicePicker, took 44 to 48 seconds to draw in WebKit, 1 in Chromium and 3 in Firefox. It was written down as the work of each row on its setting. Measured, that work was 0.4 seconds in every engine. The rest was WebKit's own: for a radio button with a `name` that is in no document it looks at every node around it, each time the button or something that holds it is put into something else, and a drawing is built from the leaves up. [CONFORMANCE.md](CONFORMANCE.md), "A radio button with a name, outside the document", has the plain page that shows it and the times. D62 leaves a browser its own ways and writes them down. This is none that a person chooses or gets used to: an agent could hold a tab for most of a minute inside every limit.

| Question | Decision |
|---|---|
| The name of a radio button | `nameLater` takes it away and gives it back in a microtask: when the drawing is done, as a report is made then. By then the drawing is in the document. The same in every engine (D62) |
| In the Basic Catalog | The view of the ChoicePicker gives the name as before, and `nameLater` is the `ref` of the button: no button has a name while anything is built |
| In every other component | The kernel calls it for each radio button with a name when the component has given its element, whether it is compiled or written by hand, with handlers or without. A view of an own catalog is written as before, and what is around its component is built without names |
| On the way off the page | `takeRadiosOut` takes the buttons out one by one before what holds them leaves: in the frame when a view ends, in the kernel for each instance that leaves. Not only their names: after WebKit's own message about a field, a button that gives up its name costs far more than one that leaves. The one that has the focus leaves with what holds it: Chromium sends `focusout` while it is being removed, and a listener that takes its row away then would stop the rest of the teardown |
| What only moves | Loses its names on the way and has them again when the drawing is done: the rows that stay, where their order is another one, and a dialog that goes back to its place. A list whose order stays is not touched |
| A button that a server drew | Is in the document and is not touched, so the takeover writes nothing more |
| A list of rows in a setting, written out by the agent | Its length says how many rows it will be. Where they find no room, the setting is refused before anything is made of it, with the report that it would get afterwards, by the same `count`: `RenderContext.prop` and `bind` take `rows` for that, and a compiled view says it by itself. Before, some 250 rows of a drawing resolved their thousand options first, and what came after them in that drawing had no work left |
| What it costs | 242 bytes gzip of the page with everything, for the names, the way off the page and the list. No limit moved |

- **Measured in WebKit:** the list above 1.5 seconds, and one choice of 10,000 options 0.3 where it took 12.3. The same list with a component of an own catalog 2.0 where it took 69.8. Chromium and Firefox are no slower.
- **Not taken.** The renderer alone, without the `ref` in the ChoicePicker: a view puts its own list together before the renderer sees it, so one choice of 10,000 options still took 3.8 seconds. The frame into the document before its content: the levels below it are built outside all the same, and it saved nothing that could be measured. A lower limit, or a limit on time: a bound counts things ([SECURITY.md](SECURITY.md) section 6).
- **Not repaired: a second cost of WebKit's own.** Once a WebKit has shown its own message about a field, a group of thousands of radio buttons is slow in every later page, however the buttons come into the group: 3,000 take half a minute in a plain page ([CONFORMANCE.md](CONFORMANCE.md), "A group of radio buttons after WebKit's own message"). The form for a question shows that message for half a date. A way around it would be a choice of many options that is no group of radio buttons for the browser, or fewer options: neither is decided here (FORMA-638). A list whose order changes takes twice as long then as it did, because each button leaves its group and joins it once more: 4.9 seconds and not 3.1 for a choice of 1,500 options. `bounds.spec.ts` has a browser of its own, so that a whole run in WebKit does not depend on which tests came before.
- **The way off the page in WebKit:** a surface with 10,000 radio buttons that is deleted 0.2 seconds where it took 14, three of them in one turn 0.9 where it took 45. Small choices were enough for it, and a message of 20 KB. The times are in CONFORMANCE.md.
- **Cost if wrong.** Until the microtask a radio button has an empty `name`: a script of the application that reads the fields of a surface in the turn in which they were drawn finds no group. A page that draws into something that it has not put into the document yet gets the names there, and WebKit looks once when it is put in. One component of an own catalog with 10,000 named radio buttons takes 4.2 seconds to build in WebKit, where it took 23.8.

**D27. The application's data has one place, `/app`, and the model gets its shape.** In the study of FORMA-464, retyped data made most of the answers that were no JSON, and answers that only bound to it were all valid and 37% shorter. There the model also read the values. Here it does not. One fixed name needs no record of who wrote what, also when a surface is changed later.

**D53. What a model draws is measured on recorded answers, against what each request is owed (FORMA-515, gate G6).** A replay of recorded answers shows a change in our checks. It does not show whether a screen is what was asked for, nor what a change of the instructions does. [`evals/agent-ui`](../../../evals/agent-ui/README.md) has forty requests, the answers of three models, and the bar.

| Question | Decision |
|---|---|
| What is a good answer | One that is valid, and whose screen has everything on a list that was written for its request before any answer: the words and figures, the controls with their names, what a press sends, and what must be gone. There are four checks, and each is tested in a form that holds and in forms that do not |
| Where the list is held to | To the HTML that `ssr::render` writes, with the compiled views. So a valid answer that shows nothing fails, as four panels of nothing did in the study. Tabs, dialogs and the rows of a list are laid open first. A value that only a browser formats is read as a page in English writes it, and a table of such texts holds both. The message of a rule is read only if a person can make the rule fail. A press counts if it sends an event or opens an address. One table of addresses holds the reader and the page to the same answer |
| What is recorded | Every answer of every call, as the provider gave it, through `ModelKit::draw` and `ModelKit::stream` with the kit's own text, tool and repairs. The recorder is an example of the crate, so every check of the crate compiles it. It lives in `evals/agent-ui/src` beside its data |
| What CI does | Plays the recording through the kit with `Recorded`, in seconds, and holds the result to the bar. Every answer also goes through `stream` in random pieces and has to end in the same surface |
| When a recording is stale | When anything that the models of the recording were told has changed. One name stands for the first calls: the system text, the tool, a request, what the kit says about a surface. A second one stands for what the kit says in the recorded repairs. The test compares both. A change of wording is accepted with one line and its reason in `recording/told.json` |
| What is held back | Ten requests that are written, with what each is owed, before a change is measured. No answer to them exists until the text is final, and they are recorded once. Then they are open, and a later change needs new ones: FORMA-602 wrote `n11` to `n15` and `w11` to `w15` |
| The bar | 95 % of the first answers valid, 98 % after the repairs, 90 % with everything owed, over at least 200 runs. Nothing that was refused reaches a page, and no request goes unserved in all its runs. Since FORMA-602: for each model, the mean time until a valid screen, repairs included, is not longer than before a change by more than a tenth. So a change that helps the grade and not the person is seen |
| What a comparison of seconds needs | The two sides run side by side, each in a process of its own, with the same requests, models, ways of asking and number of calls at once. Then a run and its counterpart meet the same minutes, and `began` in each line of a recording shows whether they did. The recording of FORMA-602 did that for a third of its pairs only, the held-back requests, so its test holds those to the bar by themselves too. Of the side that is a kit of before, the verdicts and the seconds are kept, and its answers are not: no kit of today reads them |

Three rounds on the open requests changed the kit in FORMA-515. Each change was measured on the same requests. FORMA-602 measured again, and took the two rules of the second point away (D58).

- **A model is told where its JSON broke, and is not shown the broken answer.** Told only the column, with its answer in front of it, the smallest model wrote the same text again, break included: none of 15 such repairs came back valid, and 3 of 9 did without the answer. `answer.rs` now says what stands at the place and which brackets are open there. `quote` leaves an answer out that is no JSON.
- **The rules say where `@checks` goes, and ask for JSON as a formatter writes it.** Every answer that was ever refused, 18 first answers in 490 runs, ends in the same stray characters where its last brackets belong, and 17 of them are of the smallest model. On the three requests that broke most, the formatting rule took that from 10 of 18 to 1 of 18. It costs: the answers of a round were 27 % longer and 36 % slower at the median, and the two larger models gain nothing by it. Over all twenty requests the first answers of the three rounds do not differ by more than chance.
- **An answer that is no JSON is not mended.** Closing the open brackets would make most of these answers readable. It would also draw an answer that lost its end, and D26 and the rule for an answer that was cut off say that half an answer is never drawn.
- **Express is not built.** On our own screens it would save about 49 % of the output tokens against the answers as models write them now, and 39 % against the same JSON without a blank, by an estimate. The input is saved already, it is a second language to keep right, and how reliably a model writes it is not measured. [PROFILE.md](PROFILE.md) says when to look again.

**Gate G6 was passed on 2026-12-25, with the kit of FORMA-602, which is the one that ships.** The kit of FORMA-515 had met the first five rules of the bar on the same day. The sixth, about the time until a valid screen, came with FORMA-602. At first a page refused a `mailto:` address, and the seven answers to the request for an email button all open one. No model had been told. The page takes such an address now (FORMA-601), so no request goes unserved.

| The final round of FORMA-602, 200 runs of forty requests | |
|---|---|
| The first answer is valid | 197 (98.5 %) |
| Valid after the repairs | 200 |
| Everything owed is there | 199 |
| A first answer that is no JSON | None. The three that were refused broke a rule of the catalog or of the tree, and one repair set each right |
| Seconds until a valid screen, mean, before and now, for the same 30 requests | 8.1 and 7.6 for the smallest model, 6.9 and 5.6 for the middle one, 9.9 and 7.4 for the largest |
| The same for the ten of them that both kits recorded side by side | 7.1 and 6.9, 5.6 and 4.8, 8.6 and 6.8. No gain is shown for the smallest model |

The cost if the rule for deep settings is wrong is a few line breaks in an answer that has such settings. Without any rule on formatting, the smallest model broke 27 of 30 first answers to the request with a deep action.

**D28. System text is `&'static str`.** So what a person typed cannot get into it by mistake (AS-22): the compiler refuses. An application that reads its prompt from a file at start keeps it in a `static`.

**D20. `ValidationConfig` has the names of the browser's in Rust, in snake case, and one more preset.** `ValidationConfig::outgoing()` is strict on every rule, and allows a tree that is not complete while a run is open. `complete` then judges it. It is the third column of the profile's rule table. `forma()` and `strict()` are the browser's. Four of the browser's fields have no use on a server and are left out: `allowUnknownElements` and `allowCycles` let through what only a page can draw a fallback for, `requireComplete` is the choice to call `complete`, and `maxDepth` is the cap. So `PERMISSIVE_VALIDATION` has no counterpart. The two validators are held to one verdict by a shared corpus in `spec/agent-ui/corpus/validation/` (FORMA-555), apart from the formats named below, and the two evaluators by `spec/agent-ui/corpus/expressions/` (FORMA-508).

`Problem.path` is a JSON Pointer from the body of the message, as upstream's error cases write it: `/components/0/text`, `/path`, `/surfaceId`. A missing `version` is `/version`. A `DATA_ERROR` of `Validator` has the path in the data, as in section 4.8, and the path is empty when no place in the message is wrong. `forma_a2ui::table` is the generated checker, `forma_a2ui::schema` its table.

What `Validator` gives for a refused message:

- Every problem of the message, its components and its calls, up to 100. If there are none, the first problem of the tree or the data. The browser reports one error for a message, and `refusal_of` makes that one of a list.
- **When a component has several problems, the report names the place that holds them all**, with the code and the sentence of the first. A problem of another component does not count. Both sides follow this rule. Which one is first follows the order of the keys, and a Rust server does not keep that order.
- So the two reports may differ although the verdict is the same:

  | Message | What may differ |
  |---|---|
  | A component whose problems have different codes, that names several missing children, or that fits no member of a union in its catalog | The code or the place |
  | Several problems outside the components, such as two wrong properties of a `createSurface` | Which one is reported |
  | A fault of the tree with more than one culprit: who may sit in whom, a cycle, `@index` outside a template, the depth, the number of nodes | The component that is named, and with it the place. This crate goes through the parents by sorted id, the browser in the order they arrived |
  | A `createSurface` with a fault in its data and another one | This crate reports the `DATA_ERROR`. The browser reports the fault of the component, or that the surface already exists |

- **The verdict differs in two points, on purpose.** An id or a path of more than 1,024 bytes is refused here, and a page takes it as long as it is not drawn ([SECURITY.md](SECURITY.md), section 6). And a server is stricter with `format`. It holds `uri` to the characters of RFC 3986, and it holds `date`, `time` and `date-time`. A page takes any address with a scheme and no white space, and reads the other three as notes. So a server refuses an `openUrl` with `https://é.example/a`, `https://a/%zz` or `https://a/{x}`, and a page takes it. What a server sends is still what a page takes. One rule for `uri` on both sides is still to be settled (FORMA-482).
- A `@path` or a `@call` where a catalog asks for an object of settings is refused here too, with the browser's code and place (4.6). The evaluator knows of each schema, with all it refers to and combines, whether it says nothing of an object, asks for settings or has a place for a binding.
- `Validator` reads one message. What a page gets around it is for the application: `read_older_keys` for a message that another agent wrote with the older names, and each message of a `{"messages": [...]}` wrapper by itself. It has no budget for a call (4.4): the 200 messages that a server may send for one surface stay under the page's.
- The two are also compared on generated messages: 27,469 from the published examples and schemas, and 30,000 short conversations with hidden bindings, metadata, the older names and wrappers in them, with two presets. Of 559,526 verdicts all agree but those on `format`, and so do the components that are stored. That run is made by hand when the rules change; the corpus holds what it found. `e2e/agent-ui/fuzz.test.mjs` asks both sides about changed messages in every run of the lane, and for longer every night (D44).
- A message costs what it changes and what is above that in the tree. On an Apple M-series, release build, one text costs 2.3 µs and one place in the tree 4.2 µs, on 100 components and on 9,901 alike. Two kinds of message cost more, and the caps bound both: taking a branch out costs the size of the branch, and on a surface whose longest list could pass the node cap, each change of the tree and each write that brings a row is counted node by node, up to 10,000.
- A surface holds its components as they were sent, and its data. A list holds only the items that were written, because one short message may write index 10,000 at each of many levels. The caps are the page's, counted as it counts them: 10,000 components, 10,000 drawn nodes, 32 surfaces.

**D21. The differ answers with a full paint whenever it is not sure.** A property test holds it: applying the difference to the old surface gives the new one, in this crate and in the browser's engine.

- It applies its messages to the old surface with `Validator` before it gives them back, and compares the result with the new one. It answers with a full paint when they do not give it, when they are more bytes than the paint, when they are more than the 200 messages a page keeps ([BRIDGE.md](BRIDGE.md) 2.4), and when the id, the default catalog or `sendDataModel` differs.
- **A member of an object that did not change is not sent again** while its neighbours can be written one by one, also in the rows of a list. A person may have typed into it, and the server does not know. So `{"sum": 1, "total": 1, "note": ""}` with two new numbers is two messages, although one would be shorter. An object that gets a `null` or changes under an empty name is written whole, because `updateDataModel` cannot say either. Only members that the server's data names are safe: what was typed at a path without a value is deleted when the object around it is written whole. So a server gives every path that an input is bound to a first value, such as `""`.
- **An object is written whole before the surface is painted.** A full paint sends all of the data, so it overwrites what was typed anywhere. When the writes that keep every such member are more than 200 messages, or more bytes than the paint, the differ plans again and writes a place whole where that is shorter or where it would take too many messages. It starts with the deepest objects and goes one level up only while the writes still do not fit, so an object that did not change at all is sent again only when nothing less will do. Only when a plan with the root written whole fails too is the answer a full paint.
- A list that keeps its length is written item by item when a member in it did not change, and otherwise item by item or whole, whichever is shorter. For a list that got longer only the length counts: its rows may have moved, so what was typed belongs to no place. A list that got shorter is written whole. The standard has no way to insert or remove an item, so one row in the middle writes the rows after it too. Rows that are components, named in `children`, do not have that cost.
- **A component that is gone stays on the page.** No message can delete one. The differ knows those of the old surface and judges by them. Those of earlier surfaces it does not know: should one ever make a page refuse a message, the page reports it, and its next request gets a full paint (BRIDGE.md 2.7). It takes a catalog with `allowedChildren` or the like, and an id that comes back as another component. A server that keeps a `Validator` for the thread's page applies the messages to it first, and paints in full if one is refused.
- Measured on the captured change of one panel in the reference dashboard: the full paint is 28,573 bytes of A2UI, the proof's hand-written differ sent 2,499, and `diff` sends 570.

**What `decode_action` holds an action to.** The component offers an action of that name on that surface now, as the catalog types it: data that only looks like an action offers nothing. The context has the entries of the offer and no others.

- What the server wrote out has to come back as it was, and the application gets the server's own value. A page may leave out an entry whose binding led nowhere.
- What the server bound or had computed is user input. It is held to what the component's catalog declares in `dev_getforma_actions` ([DEFINITION.md](DEFINITION.md), section 8), under whatever name the server gave the event. A value that holds a binding or a call is refused, so that it cannot become one when the application writes it into the next surface.
- `take_once` tells presses apart by surface, component, name and `timestamp`. A second press is another press. To offer a button for one press, send the surface without it and `issue` that.

| Feature | Adds | Depends on | Default |
|---|---|---|---|
| none | `generated`, `pointer`, `catalog`, `evaluator`, `check`, `validate`, `topology`, `data`, `surface`, `typed`, `diff`, `action`, `capabilities`, `regex` | serde, serde_json, unicode-ident, regex-lite | on |
| `agui` | `src/agui.rs` | `forma-ag-ui` | off |
| `eval` | `src/eval/` | `ryu-js`, the crate that `forma-ir` writes numbers with | off |
| `ssr` | `src/ssr/`, and turns on `eval` | `forma-ir`, without its default features | off |
| `server` | `src/server.rs`, and turns on `ssr` | `forma-server` | off |
| `agent` | `src/agent/`, and turns on `eval`, which reads the paths in a text of `formatString`. No network client, no async runtime, no name of a provider | | off |
| `build` | `src/build.rs`, for a build script and the CLI | | off |
| `testing` | `src/testing.rs`, and turns on `agui` and `eval` | `forma-ag-ui` with its `testing` | off |

**D41. The walker draws an arrangement itself, and asks its caller only what stands where (FORMA-509).** A surface is made of components that are compiled and loaded before the server listens, as a page is. Which of them stand where is decided for each request. `forma_ir::walk_children` walks one after another into one output and under one budget. So the HTML of a surface is written by the code that writes a page: its escaping, its value rules, its markers and its keyed rows. The exports are in [SSR.md](SSR.md) section 10.

| Concern | Decision |
|---|---|
| A child position | A slot that the caller names (`Component::child_slots`). Where the module writes it as text, the walker opens a keyed list and calls the caller, who walks components into it. Nothing is put into finished HTML and looked for again, so no text of a request can stand for a child. What the slot holds is handed to the caller and never written as text. An attribute that the module binds to the same slot still gets the value |
| Which slot it is | `text_slots` reads a module before the server listens: each place that writes a slot as text, the names its value comes from (`tabs`, `child`), and the elements around it. The compiler does not change: a child position stays a string setting that a view places as text |
| A position in a row of a component's own list | One slot for all rows. The walker gives the caller what the slot holds in that row, so the caller writes into the row's field whatever tells its rows apart |
| A component | One keyed row. It must render exactly one balanced element, which gets `data-forma-key` from the walker and then the caller's attributes, through the walker's attribute writer. The guard is that of a row of a keyed `LIST`. A second component with one key in one position is refused, as core would refuse it, and so is a `data-forma-key` among what the caller adds |
| An attribute beside the root | `Component::marked`: attributes for the first element of the component's own markup with a mark, for the control that `@accessibility` speaks of ([SSR.md](SSR.md) section 2). The design named the root only |
| A text that the caller read into elements (FORMA-622, D60) | `Component::written`: for a slot, a flat list of `MarkupPiece`s, each an element that opens, a text, or the end of the last element. Where the module writes the slot as text, the walker writes those and no marker. It takes only the elements that Markdown makes (`MarkupPiece::ELEMENTS`), closes what it opened, refuses a list that does not close and a place where the parser reads text, sends each attribute through its attribute writer, escapes each text, and counts each as a node. So there is still no raw entry: a caller chooses among names that the walker holds |
| Limits | For the whole arrangement, never for one component: bytes, nodes, child positions, and rows, where a component in a position is a row. It nests as deep as a page may, 64 levels, and a conditional or a list around a position is a level. Past any of them the walk ends with an error and returns no HTML. A failure that the caller drops still ends the walk, and so does a panic inside a component that the caller catches itself |
| A page | Unchanged. The walk is compiled once for a page and once for a placed component, so a page runs the code it ran before, and a build that never calls `walk_children` holds no other |
| Islands | One state envelope for all components, numbered in the order of the walk. A failure names the open islands across components |

- **Measured, on the benchmark's dashboard of 1,000 rows, before against after, eight runs each in turn on a busy machine, each run 80 samples of 60 renders:** the fastest sample of a run was 1.210 to 1.237 ms before and 1.188 to 1.301 ms after, and the middle of the eight was 1.230 ms and 1.220 ms. A first version that passed the caller's part as a value through the opcode loop was slower in each of five such pairs, by 2% to 12%, which is why the walk is compiled twice. An optimized program that never calls `walk_children` holds one copy of the walk and nothing of an arrangement, as its symbols show. HTML bytes and allocations are the same: 326,384 and 11,040.
- **Stack.** The smallest stack of a thread that holds the deepest arrangement, 63 components one inside the other around the 64th, is 129 KiB in an optimized build and 1,201 KiB in an unoptimized one. For the deepest page, 64 conditionals one inside the other, it is 33 KiB and 993 KiB. A test holds the deepest arrangement to 256 KiB and 1,536 KiB, which leaves the caller a quarter of the 2 MiB of a spawned thread in an unoptimized build. What the caller's own function takes between two components comes on top, 63 times at most.
- **Not taken.** A token in the HTML that is replaced afterwards, because a text equal to it would become a child. A value of its own kind for a child position, because `SlotValue` is a public enum that cannot grow in a minor version. A change to the compiler, because a string setting placed as text says enough.
- **Cost if wrong.** Everything is added to `forma-ir`, and `Component`, `ChildPosition`, `TextSlot` and `ArrangementLimits` can grow without a break. If the caller's part has the wrong shape, it changes before the crate's next minor version is published, and no page is touched.

**D46. A server writes what it is sure that a page would write, and leaves the rest to the page (FORMA-510).** `src/ssr/` draws the tree that `renderer/kernel.ts` has at the moment a page takes over. Where it cannot know what the page would do, it writes less or refuses the surface, and never more: a page takes HTML over or draws the surface itself, but it does not take away what a server should not have written.

| File | One job |
|---|---|
| `ssr/mod.rs` | `render`, the frame, the block, the caps on size, `Page`, `SurfaceHtml`, `RenderError` |
| `ssr/views.rs` | `Views::new`: each compiled view against the document of its catalog and the notes for the server |
| `ssr/settings.rs` | The types of a component's settings, read from the document as `build/read.ts` reads them |
| `ssr/draw.rs` | Which component stands where: keys, rows of a template, values, DOM ids |
| `ssr/text.rs`, with `src/markdown.rs` | What stands in the place of a text that is read as Markdown: one text, or the elements for the walker (D60). The reader is the page's, line for line, and is compiled without a feature, so that a test asks it without the walker |
| `ssr/accessibility.rs`, `ssr/address.rs` | The table of D33; which address of media may stand in HTML |
| `ssr/box.ir` | The empty hidden `div` of a component without a view, compiled from `tests/fixtures/box/box.tsx` |

| Concern | Decision | Cost if wrong |
|---|---|---|
| The types of the settings | Read from the catalog document at startup. A shape that no view can draw (any value, several shapes, a list of lists) is refused there, as the generator refuses it | A catalog that the generator takes and this reader does not stops the server at its start, with the name of the setting |
| What holds the reader to the generator | The values that each module declares (its props schema, which the compiler wrote from the generated types) are the settings of the document, the states and the derived values of the notes, `domId`, and `invalid`, `error` and `hint` for a component with check rules, each of the same type. So a view that was built from another document, or other notes, stops the start. That is what "bound before the server listens" is for a view, which has no Rust type | A check that is too strict refuses a view that would have drawn |
| What a view says on an element | `forma_ir::elements` reads it at startup: the name of the root and of the element with `data-control`, and the attributes that the view writes or binds there. A view that marks elements of several kinds is refused: only one is there at a time, and a server names it before it knows which | One function more in a published crate. It reads, and changes nothing that was there |
| An attribute that the view has already | Not added: one that stands in the view comes first, where a browser keeps it, and one that the view binds is compared by the page (measured: `alt` on a picture refused the surface). The page writes it when it has taken over | A name or a role that comes a moment later |
| A label that may be the frame's | Compared exactly where both are ASCII. Any other label is left to the page, which compares by NFKC. That needs the tables of Unicode, which are one more dependency and are not taken here | A label in another script is not in the first HTML. The page writes it when it takes over |
| Media | Only an address that every browser reads as it is written, held to the list by origin and path. A relative address continues `Page::address`, and is left out without it. No URL parser is taken in for it | An address that a browser reads otherwise is left out, and the page writes it when it has taken over (D50) |
| What a page would leave out | The server refuses the whole surface where the page leaves out a part and reports it: a budget that is spent, more than 100,000 places read, a DOM id past 1,024 characters. The places are counted for each read, where the page counts once for a setting | A surface between the two counts is drawn by the page only |
| Depth | 12 levels of components. A level takes 58 KiB of stack in an unoptimized build where the view has a list and a conditional around its child, as Tabs has. Twelve take 700 KiB, and a test draws them on a thread of 1 MiB, the main thread of a program on Windows. With the dearest check in the innermost one it is 1.4 MiB, and a test draws that on 2 MiB, the stack of a worker of tokio. The reader of patterns keeps its open groups in a list for this: on the stack, 127 of them took 1.3 MiB alone. The gallery's deepest surface has 9 | A deeper surface is not served. The number is one constant |
| A child in a row of a list | The row's field holds the way to it (`tabs/0/child`), which the walker hands back, and the id is what the setting holds there after it is resolved, as on the page. A component that stands inside itself for the same data is not drawn, as on the page | |
| `weight` | Only for a component of the Basic Catalog and of Forma Data, whose pages draw it | An application that declares a catalog itself has no such style in its page |
| A surface that a model wrote | `Surface::from_messages` checks each message as a page does before it reads it. It refuses `sendDataModel`, which only the application's code may set (AS-15), and `metadata`, which a `Surface` cannot keep | An application that keeps a finished `createSurface` with the flag, as `ModelKit` completes one, takes the flag out and calls `send_data_model` |
| A component without a view | An embedded module of 151 bytes, so that the walker writes the box too. `Views::new` reads it once | |

- **Not taken.** A URL parser and Unicode normalization as dependencies: each would make more surfaces adoptable and neither changes what is safe. A second HTML writer for the box and the frame's attributes: the walker and its two escapers write all of it.
- **Measured against the page** (before FORMA-513, whose gate has the counts of today in [CONFORMANCE.md](CONFORMANCE.md#gate-g5), in Chrome): of the gallery's 154 entries the server writes 151, and the three others are surfaces that are still arriving. The page takes all 151 over with no node made, moved or lost but those that only a page has. 132 have the tree that the page itself describes while it takes over, attribute for attribute, and the other 19 differ by what an agent says with `@accessibility`, which the page's own maker of served HTML leaves to the server.

**D50. The first HTML has no address that browsers read in two ways, and nothing in the place of an empty text. `./adopt` prepares both before core compares (FORMA-513).** Both kept a person from the screen that a page draws by itself, and the gate found both.

| | Before | Now |
|---|---|---|
| An address of media such as `/shop/../a.png` | A server leaves it out (D46). A browser knows where it leads, so the page described the picture with it, and core refused the whole surface for that one attribute | `./adopt` holds each address that the page allows to the same form until the page has taken over. Then it is written: one attribute for each |
| An empty text | The walker writes U+200B there, because core takes over a text node alone. That character has the height of a line, and an element with it is not `:empty`. So a button and a field were as high as if they had an error to show, and stayed so after the takeover. Of 479 surfaces 274 did not look as a page draws them | `ssr/` asks the walker for nothing there (`Component::holds_empty_texts` of `forma-ir`), so the surface looks right before any script runs, and with scripts off. `./adopt` puts an empty text node into each such place, and that node says U+200B to core until core writes to it |

- **One rule for addresses in two languages.** `isPlain` in `adopt/surfaces.ts` is `read` and `continued` of `ssr/address.rs` without the list of origins, which the page has already asked. The host is compared with what the browser makes of it, so the page needs no rule for hosts that are numbers. The random surfaces of `packages/a2ui/e2e/server-parity.spec.ts` hold the two together.
- **A page of `forma-server` keeps every byte.** Only a caller that arranges components can ask for the empty place, and core does not change. It would be better there: FORMA-571 is the ticket for what core could do itself.
- **Not taken.** To refuse a surface with such an address on the server: one address of an agent would take the first screen from a person, where now one picture comes later. To resolve the dots on the server: that is a second reader of addresses in front of AS-11, and letters outside ASCII would still be left out. To clear U+200B when the page has taken over: core refuses a text that somebody else wrote to, and everything would move at that moment.
- **Cost if wrong.** An address that only one of the two calls plain costs the takeover of its surface, as before, and nothing is loaded that the page's list does not allow: the page asks its list first. The text node overrides its own `data` until the first write. If a later core reads it another way, core refuses, the page draws the surface itself, and the gate says so.

**D44. A fuzz target is a property, and it lives with the tests of its crate (FORMA-532).** `tests/support/fuzz.rs` of each crate holds an input to it. libFuzzer calls that through `fuzz/agent-ui/`, and `tests/fuzz.rs` for a moment in each run of the tests, so a pull request needs neither a nightly compiler nor cargo-fuzz.

- The crates have no feature and no module for it: the public API reaches every parser. `test` of JSON Patch asks what a guarded state is.
- An input is changed as a tree of JSON. The seeds are read from the fixtures, and none is committed twice.
- `fuzz/agent-ui/` is a crate of its own beside `fuzz/`. A release rehearsal builds `fuzz/` from packed crates, and these two are not packed yet.
- What the page and the server both promise is asked of both, by `e2e/agent-ui/fuzz.test.mjs`. A path of JSON Patch through a prototype key is refused by the guard of a run as by the page (AS-18), and an argument of a call may be named `__proto__` on both sides, because the standard's rule for names allows it.
- A page keeps a number exactly, so a server has to as well: `serde_json` reads with `float_roundtrip` in both crates. Without it one sum in twelve, such as 1.4000000000000001, became its neighbour, and a press that carried it back was refused.

**D49. A served surface stands in a place of the page, and what the page and the server need of each other for it is said in one application (FORMA-512).** `src/server.rs` has two functions, behind the feature `server`: `views` before the server listens, and `with_surface` in a page handler. `forma-server` gains `RenderCtx::with_place`, `with_lang` and `lang`, and one error. `e2e/agent-ui/served-page` is the application: its build, its page, the script that takes the surface over, and its server with a scripted agent.

| Concern | Decision | Cost if wrong |
|---|---|---|
| Where a surface goes | Into a place: the one element that the page's author wrote as `<div data-forma-place="NAME"></div>`. It is looked for in the walker's markup of each response, as the outlet of native navigation is: once, a `div`, with that attribute alone, empty, and outside every island. Anything else is `RENDER-106`, which names the place, and no page leaves with a surface left out. The reader relies on one fact of the walker: it escapes every `<` of a text and of a value | A second reader of markup in `forma-server`, of 130 lines. It reads and never writes |
| A new error | `RenderError::Place`, `RENDER-106`. The crate's rule is that a new cause gets a new code | One more variant of an enum that is `non_exhaustive` |
| Native navigation | An owner is rendered once and goes out in two forms. The answer to a navigation may hold no script, no style attribute and no media, which the server's inspector and the page's reader both hold. So a place is held to the rule when the owner is rendered, filled when the owner goes out in a full document, and empty in the answer to a navigation, where the page draws the surface from a request. No navigation loads a script, so the group's one script bundles what draws | A handler that answers a navigation draws a surface that is not sent. It can see that it does, and leave it |
| The language | `with_surface` sets `<html lang>` to the language the surface was drawn with, because the page that takes it over compares the two. Another language than the page already has is an error of the handler, `OtherLanguage`, and not a page that refuses its surface at every load. In a navigation group the full document takes the one language that its owners name, whichever owner names it, and two different ones are refused (`RENDER-601`). The answer to a navigation carries none | The pages of a group have one language. A page in another one is reached with a full load |
| The manifest | `views` takes the text of `manifest.json`, and reads `catalogs` from it itself. `AssetManifest` is a public struct that an application may build by hand, so a member more would break that code, and a test now holds the members it has. One argument also cannot name a struct and a text of two builds | The manifest is read a second time at startup, for each catalog |
| Who holds the digests | `views`: a file that is missing or is not the one that was built stops the start, with the name of its component. Its two tests are in `crates/forma-a2ui/tests/server.rs`. `forma-server` cannot call it, also not from a test: no coordinated crate may depend on one of the experimental line, and `scripts/agent-ui-inventory.test.mjs` counts development dependencies too | |
| Digest and base64 | `ring` and `base64`, behind `server` only: the crates and versions with which `forma-server` holds a file to its digest. `forma-server` has no public function for it, and gains none | Two optional dependencies, both in the lock already |
| An application with no catalog of its own | `catalogs: ['@getforma/a2ui/basic']` in the build's configuration: the words that its page imports. It brings the modules and the notes of the Basic Catalog from the `@getforma/a2ui` that is installed where the build runs, writes no file and serves no document. Beside a `catalog.ts` it changes nothing, an empty list stays what it was, and without `ssr` the build says that it does nothing there. `runCatalogs` passes over it | A name in a list of paths. `forma check` and `forma catalog` of today's CLI read it as a path and say that it is no file: FORMA-528 or the CLI's own ticket |
| What a page handler keeps | It has the thread and no run. `PageSurfaces::of_thread` reads what the thread kept, `serve` records what the new surface offers, `keep_in` puts it back, and the handler saves the thread over the revision it read, before the response leaves. `Thread::keep` of `forma-ag-ui` became public for it. A page that is loaded again offers what it did, so the thread is the same and nothing is saved, also when runs have sent changes: `serve` leaves the count of them alone. **Nothing is saved while a run is open** (`Thread::is_cut`): a save changes the revision, and the run could then not save its end. A page that would offer something new at that moment is sent without its surface, and asks for it | A person who loads a page in that moment waits for the run |
| What the thread has beyond the served surface | A run that is open, one that was cut, and a question that waits for an answer. None of it is in the document. The handler says so on the page (an attribute of its own, or `data-more` in the place where `Conversations::serve` writes it: D55), and the script asks for the thread once after the takeover, with the wait for `THREAD_BUSY`. Until it has the answer nothing else is sent, because the served state is an old one. A page that is not behind makes no request | A page that does not say it: the next press sends the old state over what the open run saved, and a question is not seen |
| What a model draws on | `PageSurfaces::page` has what the runs sent, and a served document is no run. So a handler that lets a model change a served surface sends it first, in that run: `show(None, ..)`, keep, send, then `page`. To put the served surface into the thread's activity would need a save for each page load | In the other order the person sees the surface of the last run come back. A test shows it |
| A script for the page | The page names its script and needs no island (FORMA-617). The script is an entry with `ssr: false` that stands after the page's own in `routes[route].js`. The page's entry has no browser output, as before, and the route's class is `page-script`, with the ceilings of a page with islands. The example's route holds 24,355 bytes gzip of `@getforma/core`, 63,058 of agent UI code of 68,500, and 89,426 of JavaScript of 139,641. Its build has `codeSplitting`, which the READMEs ask for: in one file the agent UI code would be about 72,000, and the build stops (`BUILD-819`). With the forms of `@getforma/a2ui/approvals` such a route has about 67,500. An island beside the surface is allowed. The page's entry is then sent beside the script, and the two share one copy of core, about 28,600. For such pages a route with agent UI code may have 31,000 of core, where another page has 28,420 (FORMA-599) | A page with a place and no script would show a surface that never becomes live. The build warns of it when it has the views of a catalog, and the compiler says whether the page has a place |
| A surface that is not live | The script asks for its thread first (`replay`), and for a paint only if that brought no surface. A paint is of the state in the request, and a page that could not read the block, or was served nothing, has none: tried, a paint alone drew an empty list where the thread had two rows. Where no agent answers, the person is offered to load the page again | One request more in a rare case |
| Two tabs | The state is the page's in the example, so each tab adds to the list that it shows, and the last press is what the thread has. A list that tabs share is kept by the server, which then gives `serve` no state | |
| Whose page it is | The example gives each visitor a thread id of their own, random and kept with the visitor, and its agent refuses any other (403). A page stays open when somebody else signs in on the same browser, and sends the list of the one before under the new cookie. The store keeps the threads of two people apart by their owner, and cannot see this: the owner is the new one | A page that was left open can only be loaded again |
| A state that cannot be read | It is not an empty list. The page is sent without a surface, and the agent refuses every request for that thread, so nothing is saved over what another release wrote. A request without a state goes on from the one that the thread has | The list cannot be used until a release that reads it runs again |
| While the agent does not answer | What asks for a missing surface is not awaited, so nothing else of the page waits for it. The form's button is sent disabled and works when the script listens: before that, Enter would send the form as a page load, with the words in the address. Words that did not get through stay in the field, and the page says so | |
| Where the application is | In the workspace of the e2e lanes, as every application here that embeds a build: its folder of output does not exist on a clean clone. `e2e/agent-ui/served.test.mjs` builds it with this tree's `@getforma/build` and runs it in Chromium | The guide (FORMA-530) quotes a folder under `e2e/` |

- **Not taken.** A member `catalogs` in `AssetManifest`. A development dependency of `forma-server` on `forma-a2ui`. A function in `forma-server` that fills a place with anything but `RawHtml`: `with_surface` vouches for a `SurfaceHtml` in one line, and only `ssr` makes one.
- **Measured** on the example ([SSR.md](SSR.md) section 8): no load was refused, the list is painted about four times sooner on the slow profile, and the page is ready for a press somewhat sooner (35 to 105 ms) than without server drawing, because that page asks the agent first.

**D22. A type is generated if a vendored schema defines it. Whatever holds state or makes a decision is written by hand.** Generated in TypeScript and in Rust: from the AG-UI `schema.json`, every event, `RunAgentInput`, messages and content parts, tools, context, interrupts, resume entries, outcomes, token usage, the JSON Patch types and the reader's enforcement table; from the A2UI 1.0 schemas, the messages in both directions, the common types, the catalog definition, the capabilities, the returned data model and the 14 error codes; from the Basic Catalog document, its table and settings types, in TypeScript only, and what D23 lists for any catalog. Rust types omit an absent optional and never write `null`. Regenerating is a no-op, and a test holds that.

**D30. A builder carries its missing settings in its type.** `TextField::new().label("To buy")` is a `TextField<Set, missing::Value>`, and only a `TextField` with nothing missing is a `Component`. So a required setting that was forgotten is found by the compiler, which names it.

- **Settings are given by name, never by position.** `TextField::new(label, value)` would be shorter. But both are text: when a catalog renames one, or lists its required settings in another order, such a call would still compile and draw the two in each other's place.
- **A type says which names, kinds and bindings fit. `Surface::component` says the rest**, as for a surface written by hand, so there is one check.
- **A value stays a value.** A name in a JSON value that starts with an `@` is written with two, so data from elsewhere cannot become a binding. Write a binding with `path`.
- **An event that is declared in `dev_getforma_actions` has a type of its own.** Its name is fixed. An entry that carries a setting gets what the setting was given, or its default. Nothing is written when there is neither. An entry the agent fills is required.
- **Names follow the Rust types of page props** (`pagePropsRust` in `@getforma/compiler`): words split the same way, a nested type has the name of its parent and its field, a keyword is raw, and a clash stops the run. Unlike there, a name need not be ASCII, because a catalog's need not.
- **A type is whole or it is any JSON.** An object gets the members of its `allOf`, of a `$ref`, and of what stands beside that. If a `oneOf`, an `anyOf` or an `if` adds members to those it always has, or to those of another such choice, no builder can say which belong together, so the setting takes any JSON and `Surface::component` checks it. A function keeps its builder, which then also takes an argument by its name.
- **A catalog's sentences become comments as plain text.** Unescaped, `cargo test` would compile and run a code block that a catalog brought along.
- The generated file uses no `unsafe` and no crate but this one. The version of the generator is that of the crate, because a build script takes both from one `Cargo.lock`.

**D40. The server works out what the page works out, at the same cost, and borrows what it reads.** `src/eval/` is a second implementation of `engine/dynamic.ts`, `engine/functions.ts`, the nine computed functions of `basic/functions.ts` and `renderer/values.ts`.

| File | One job |
|---|---|
| `eval/mod.rs` | `Evaluation`, `resolve_dynamic`, paths and `@index` |
| `eval/functions.rs`, `eval/checks.rs` | Who may call and with what, and the nine functions; `evaluate_checks` |
| `eval/template.rs`, `eval/pattern.rs` | The parts of a `${...}` template; the match of `regex` |
| `eval/value.rs` | `Resolved`, and the text, the truth and the number of a value as JavaScript has them |
| `eval/view.rs` | `fit`: a value in its declared type. `derive`: keys, states, `keyIn`, `when` and the first value of `inPage`. One that is `missing` is worked out with the checks, in `ssr/draw.rs` (D89) |
| `eval/budget.rs` | What one drawing and one binding may spend |

- **What holds the two together** is `spec/agent-ui/corpus/expressions/`: cases written by hand, 21,000 random expressions, 25,000 patterns each against a value, and random props of a view. The page's answers are recorded, and what each expression cost is part of its answer. So the caps end the same expression on both sides.
- **A resolved value borrows.** A binding costs one value whatever stands at its path. If the server copied that, 9,999 rows that each read one large list would copy it 9,999 times. The page hands a reference on, and so does `Resolved`.
- **Late is said before anything else about a call but that its catalog has the function.** The page then needs no more than the name and the catalog to say the same (FORMA-511), and neither side has to check the arguments of a function that the server does not know. Cost if wrong: one more order to agree on, held by the corpus.
- **Only the Basic Catalog's functions run**, told by the id of the catalog. An application's own `required` is its own code.
- **A number is written by `ryu-js`**, as in `forma-ir`. Rust's own shortest form is another one for a tie, such as -270129723325078.625. A length is in units of UTF-16, and white space is JavaScript's.
- **Half of a surrogate pair cannot come up.** `serde_json` refuses one in a text, so no data on a server holds it, and nothing that is computed cuts a text in two.
- **A regex engine from elsewhere was no choice**: it could match the same, but not spend the same.

**D25. The catalog loader has an evaluator of its own.** A catalog document is JSON Schema, so the Rust side needs one. It knows the keywords below and refuses a document with any other keyword or format, so no rule of a catalog is passed over. A `$ref` to a common type runs the generated table, so those types give the browser's issues.

| Measured on 2026-12-23 | Own evaluator | `jsonschema` 0.67 | `boon` 0.6.1 |
|---|---|---|---|
| Crates added to serde_json's 11 | 1 (`regex-lite`, which has no dependency) | 61 | 57 |
| Rust version | 1.85 | 1.85 | Not stated. Last release January 2025 |
| Licenses in `deny.toml` | Yes | No: `foldhash` is Zlib | Yes |
| Patterns | Linear time | `fancy-regex`, which backtracks, unless another engine is chosen | `regex`, linear time |
| Keyword it does not know | Refused at load | Ignored, as JSON Schema asks | Ignored, as JSON Schema asks |

- The catalogs of the validator's cases use 18 keywords that constrain a value: `type`, `const`, `enum`, `properties`, `required`, `additionalProperties`, `unevaluatedProperties`, `items`, `minItems`, `minimum`, `pattern`, `format`, `$ref`, `allOf`, `anyOf`, `oneOf`, `if` and `then`. Other vendored catalogs use `not`. The evaluator also has their plain partners: `else`, `maximum`, both exclusive bounds, `maxItems`, `minLength` and `maxLength`.
- Four formats are held: `uri`, `date`, `time` and `date-time`. A time may leave out its seconds and offset, as ISO 8601 allows and a date field writes it.
- A pattern is read as `RegExp` reads it with the `u` flag. The engine's own syntax, such as `(?i)`, `\A` or `[[:alpha:]]`, does not load, because a page could not run it. Look-around, a back-reference, `\p{...}`, `\0` and `\cA` do not load either, because the engine lacks them. What loads means the same as in ECMA-262, except that `\s` and `\S` know only ASCII whitespace.
- The Basic Catalog compiles to 228 schemas in 0.4 ms. A small message is checked in 12 µs, and 1.6 MB of components in 48 ms (release build, Apple M-series).

### 8.1 A conversation: one trait on the server, one call on the page

**D55. A conversation is one trait on the server and one function on the page, and the state of a thread is the server's (FORMA-600).** The one complete application, the page that arrives drawn, had 178 lines of page script and 621 of server, and a table of twenty things to know before one copied it. Hardly any of it was about its list. Four reviews found faults in exactly that code.

Two sketches were built on the same application and judged by two readers each: one who built a second application with each, and one who tried to break them. "One thing" owned the conversation on both sides. "Small parts" gave five parts that fit. Both judges ranked them alike: one owner on the server, because every step that could be left out there was a compile error or seen at the next press, and the smaller parts on the page, because each refusal was a value. Neither could be merged: in both an older tab saved its list over a newer one, a page left open saved one person's list for the next, and a list that the agent stored past its own bound was dead for good. All three had one cause, which neither sketch touched.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **The state is the server's, and goes to no page.** It is loaded from the thread, `reply` changes it, and `Turn::show` saves it. `RunEndpoint::state_from_thread` drops the `state` of a request before any policy sees it, sends none with a replay, and refuses a `STATE_SNAPSHOT` or a `STATE_DELTA` of a run (`ThreadSinkError::WhoseState`). A page has the surfaces, the words, and what the application sends in an event of its own | In both sketches the page held the state and sent it with each press. From that came the older tab, the next person, the bound for what a page may send, the state in the document, and the dead list. Now a press in an older tab acts on the list as it is, and there is no bound to forget. And nobody expects that every visitor can read what "the thread remembers" in the network panel: notes, scores, prices | A bound and a version for the page's state. That mends each fault and keeps the cause. A `STATE_SNAPSHOT` that no page reads, with a warning in the documentation (the first build) |
| **A page says with `forwardedProps.forma.follows` that it has the thread's last run.** `TrustedInput::page_shows` is true only then | Without the state, something else has to say whether a change can be sent or all of it has to be. One id does, beside Forma's other additions ([BRIDGE.md](BRIDGE.md) 4.6). It holds for an application without a state too. A client that names no run is sent everything | To compare the state that the page holds, as before: it is the page's word again, and an application with `()` has none. The standard's `parentRunId`: it names the run that spawned this one, and a gateway will use it for that (D51) |
| **A change is made from the thread's own record**, with the data that the page returned in place of what was sent: `PageSurfaces::shown` | Both sketches drew the old screen again from a state. For an application whose rows are in a database that is the new screen, so no change went out. The record is what was sent, wherever the data is | To paint in full for an application without a state: right, and it sends every row at every press |
| **On the server one trait, `Conversation`, with five members and no default**: `Owner`, `State`, `screen`, `reply`, `failed` | What only the application knows. Leaving one out does not compile. The policy, the order of state, keep and send, and the end of the run are not the application's to write, so they cannot be forgotten in silence | Parts that return what the next one takes (the other sketch): two omissions of one line each compiled and failed without a word |
| **`Turn::show` is the one way from the state to the page**: it reads back what it is about to save, makes every update, saves the thread, and then sends. The save is a write to the store in the middle of the run (`Run::save_state`), under the lock of the thread, and none when the store has all of it. What is too large (`TOO_LARGE`) or does not read back (`STATE_NOT_KEPT`) is refused there, with the thread and the page as they were and `turn.state` put back. When the store fails, nothing is sent and the run takes nothing more | A person never sees what is not kept, also when the process ends while a model still works. A thread never holds what cannot be shown or read, so a conversation is never dead: a number that became `NaN` is JSON `null`, and with it saved every later request failed. `None` is a state like every other. The log hears each once and the person is told | A bound that the application writes (`allows`): both judges stored a state past it, in both sketches. To save with the end of the run alone (the first build): the page showed for as long as the model worked what no store had |
| **The library ends the run when `reply` returns**, with the questions of `turn.ask` or as a success. A state that was changed and not shown ends it with `STATE_NOT_SHOWN`. A reply that changed none and never called `show` is followed by the screen, because it may have written the table that the screen reads. A request for the screen alone is answered with `screen`, and `reply` is not called | Nobody can forget to end a run, and a model is not asked what it thinks of a page load | `turn.complete()` (the first sketch): leaving it out compiled, and the person read "try again" after an answer that had worked |
| **What was not done in a run that ended in order is one custom event**, `forma.conversation.refused` with a code: a press that the thread does not offer, what is too large, and `turn.refuse` of the application | `RUN_ERROR` says that the run failed, and marks the thread as cut. The page keeps what the person typed for each of them | An HTTP error before the run (`refuse` of the first sketch): one more member, and no way for an agent that decides late |
| **Whose thread is not asked of the application.** The page's handler names a thread, the id is that name and a digest over owner and name, and the agent's route works the digest out again: `THREAD_NOT_YOURS`. **A thread is made when the server names it**, in `serve` or `open`, and no request makes one | A person may have many threads, the ids are the same after a restart, and nothing is kept for them. `ThreadId::kept("constant")` of the first sketch compiled, and saved one person's list for another. A person who knows their own key can work out the id of any name: so a request for a thread that is not there is refused like one of somebody else, and a thread that was deleted does not come back | A map of ids that the application keeps: twelve lines that both judges copied, lost at a restart. A secret in the digest: one more thing to configure and to keep through a restart |
| **The page's handler stays the application's**, with one call, `Conversations::serve`. The page is rendered once before the server listens, with every place filled | Its props come from its own database and its own sign-in. A wrong name of a place was a 500 at each load in both sketches | `type Page` and a synchronous `page()` in the trait (the first sketch) |
| **The place says when the thread has more than the document**: a run that is open or was cut, a question, words, a surface that the screen does not make, or one that could not be put into the document. The page then asks, and after the thread for the screen as it is | A surface that a model wrote and the words were gone after a reload in both sketches. What the thread has of a surface is its last run's, and a database may have moved on | To serve every surface of the thread: a model's surface has no state to draw it from |
| **On the page one function, `conversation(options)`**, an entry of its own. `url`, `catalogs`, `place` and `tell` are required. `say`, `send` and `answer` give an `Outcome` with a `kind`, and `tell` gets each | One door, with busy and asked checked in it, and no way round it but the client itself. A page cannot leave out where the person is told. `kind` and not `became`: the word a reader guesses | `true` or `false` and sentences as the interface (the first sketch) |
| **`tellPerson`, `askPerson`, `askYesOrNo` and `pageTools` are functions of their own, and the takeover is an option that the page names** (`hydrate: hydrateWhenReady`) | A page that says everything itself, has no tools, or is not drawn by a server does not carry them. A drawn place without the option is told to the person and reported to the developer | One size (the first sketch): 4,169 bytes for a page without server drawing |
| **`askPerson(talk, element)` draws every kind of question, and loads the forms with the first one** (FORMA-632). `askYesOrNo` stays for an agent that asks one thing at a time and takes a yes or a no: it is there at once and needs no file. Both take the same two arguments, and one rule in `conversation/person.ts` says what a question does with the view and the focus | An agent asks now and then, and the forms are 5,000 bytes that most visits never use (section 9.4). The guides name one way, and a page that outgrows a yes changes one word | `renderInterrupts` with an `import()` of the application's own: eight lines that each page would write, with the wait, the file that does not come and the focus left out |
| **While a request of the page is on its way, its place says so: the attribute `data-forma-working`** (FORMA-624), from a press, a sentence or an answer until the agent is done with it, with the rounds of the page's tools, also when it failed or the page let go of everything. Not while the page opens or waits for a run of another page: `waiting` says that in words. The stylesheet of the Basic Catalog draws it: a line of two pixels along the top of each frame in the place, which comes after half a second, moves nothing, covers no word, takes no press, holds still for a person who asked for less motion, and is a border, which a forced palette paints. A screen reader hears nothing new | On a slow line a person pressed again, and read that the assistant is still answering. A fast answer shows nothing, so the sign is no flicker. A press is confirmed to a listener by what comes back, and an application that wants a sentence has the store | `aria-busy`: a screen reader may leave out what is under it. An element of the package in the place: the place is the application's. A look on the place itself: every rule of the sheet starts at what the package draws, and a ring around the place looks like the focus. A sentence of the package for each press: it would be read out at every press, over what comes back |
| **Nothing throws while the page's script loads, and what a person typed is never lost** | A page without its place or its thread tells the person and reports to the developer, and its islands start. A field keeps its words through a refused press, a failed request and an answer that emptied it meanwhile. Without a network `tellPerson` says so. While the browser says that it has none, neither it nor `askPerson` offers a button to load the page, whatever the sentence, because that would give the browser's error page and lose what was typed (FORMA-624). Nor does `tellPerson` with the sentence of `failed` when no server answered, which gives no status: that server may be down (FORMA-656). `cut` and the sentence after a tool of the page keep it then, because there the page is what the person has to look at. They go by `navigator.onLine` for that sentence and that button alone, because a browser can say that it has a network when it has none | To throw, with words that say what to write: the islands of the page did not start |
| **Whoever is signed out reads that, whatever way the application signs people in** (FORMA-645): after every answer with the status 401, with or without a code, and after one that was redirected and is no run, which the reader marks with the code `REDIRECTED`. Not with a status from 404 on: an agent's route that has moved, and is not there, takes no POST, or is busy or down, signs nobody out. A sentence of the application's own for a code goes first | The sentence came with `NO_OWNER` alone, which only a sign-in gives that lets a request through without an owner. Nearly every sign-in answers 401 itself or sends the browser to its page, and the person read "That cannot be done from this page right now." | To follow no redirect (`redirect: 'manual'`), which would mark a redirect to another origin too: a route that has moved would stop working. Since D88 the client asks so after a request that got no answer |
| **`./conversation` imports `@getforma/ag-ui` at run time, and nothing else in the package may.** Nothing imports the entry | One owner on the page needs the client. D1 holds for every other entry, so a page that draws A2UI from another transport still loads one package | A third package for it |
| **The parts stay public as they are**, and the layer between is in `forma-ag-ui`: `RunRequest::owning`, `ThreadRequest` with the typed state, `NoThreadStore` | An application that outgrows the trait keeps the compile errors. A job with one run and no thread, such as an import, has the checks of a request and the same refusals, and fails before its first event with an HTTP error | To hide the store and the bridge behind the trait |

```ts
// @getforma/a2ui/conversation
function conversation(options: ConversationOptions): Conversation;
interface ConversationOptions {
  url: string; catalogs: readonly Catalog[]; place: Element | null; tell(outcome: Outcome): void;   // required
  hydrate?: typeof hydrateWhenReady; placeOf?(surfaceId: string): Element | undefined; onOpenUrl?(url: string): boolean;
  mediaOrigins?: readonly string[]; timeZone?: string;   // the same two as `Setup` of the server that drew the page
  threadId?: string; label?: string; labelOf?(surfaceId: string): string | undefined; tools?: PageTools; fetch?: typeof fetch;
}
interface Conversation {
  readonly threadId: string;
  say(words: string): Promise<Outcome>;
  send(asks?: BridgeRequest, more?: Partial<RunRequest>): Promise<Outcome>;
  answer(entries: readonly ResumeEntry[]): Promise<Outcome>;
  readonly opened: Promise<Outcome>;
  readonly client: AgUiClient; readonly processor: MessageProcessor; readonly bridge: SurfaceBridge; readonly surfaces;
  dispose(): void;
}
interface Outcome { kind: 'done' | 'sent' | 'busy' | 'asked' | 'refused' | 'cut' | 'failed' | 'waiting' | 'behind' | 'missing'; code?: string; status?: number; result?: RunResult }
function tellPerson(element: Element, words?: Partial<PersonWords>): (outcome: Outcome) => void;
function showTalk(talk: Pick<Conversation, 'client' | 'messages' | 'opened' | 'say'>, parts: TalkParts, words?: Partial<TalkWords>): () => void;
interface TalkParts { said?: Element | null; working?: Element | null; form?: HTMLFormElement | null }   // TalkWords: working
function askPerson(talk: Pick<Conversation, 'client' | 'answer' | 'processor'>, element: Element, options?: AskOptions): () => void;
interface AskOptions { catalog?: Catalog; label?: string; messages?: Messages; words?: Partial<AskWords> }   // AskWords: coming, missing, reload
function askYesOrNo(talk: Pick<Conversation, 'client' | 'answer'>, element: Element, words?: Partial<YesOrNoWords>): () => void;
function pageTools(registry: ToolRegistry): PageTools;
```

```rust
// forma_a2ui::conversation, feature `conversation`
pub trait Conversation: Send + Sync + Sized + 'static {
    type Owner: Owner + Send + Sync + 'static;
    type State: Serialize + DeserializeOwned + Default + Send + Sync + 'static;
    fn screen(&self, showing: &Showing<'_, Self>) -> impl Future<Output = Result<Screen, Failed>> + Send;
    fn reply(&self, turn: &mut Turn<'_, Self>) -> impl Future<Output = Result<(), Failed>> + Send;
    fn failed(&self, failure: &Failure<'_>);
    fn attempted(&self, attempt: &agent::Attempt) {}   // feature `agent`: each request of `Turn::draw` to a model, also of a run that was dropped
}
#[non_exhaustive]
pub struct Showing<'a, C: Conversation> { pub owner: &'a C::Owner, pub thread: &'a str, pub state: &'a C::State, pub entered: &'a Entered, pub catalogs: &'a [Arc<Catalog>] }
impl<C: Conversation> Conversations<C> {
    pub fn new(app: C, setup: Setup<'_>) -> Result<Self, StartError>;          // before the server listens
    pub async fn serve(&self, owner: &C::Owner, thread: &str, ctx: RenderCtx) -> RenderCtx;   // in the page's handler
    pub async fn open(&self, owner: &C::Owner, thread: &str) -> ThreadId;      // names a thread for a page that no handler draws
    pub fn agent<S>(&self) -> MethodRouter<S>;                                  // the agent's route
    pub async fn run(&self, request: RunRequest<C::Owner>) -> Result<RunStream, Rejection>;
    pub fn endpoint(&self) -> &RunEndpoint;   pub fn app(&self) -> &C;   pub fn catalogs(&self) -> &[Arc<Catalog>];
}
pub struct Setup<'a> { pub catalogs, pub manifest, pub file, pub page, pub places, pub origin, pub path, pub label, pub locale, pub endpoint, pub options }
pub struct Options<'a> { pub media_origins, pub time_zone, pub label_of, pub plain, pub messages, pub policy }   // Default. The page has to say the same as the first five
impl<C: Conversation> Turn<'_, C> {   // pub: owner, state, entered, input, page, run, surfaces
    pub fn thread(&self) -> &str;   pub fn said(&self) -> Option<&str>;   pub fn pressed(&self, name: &str) -> Option<DecodedAction>;   pub fn refused(&self) -> Option<&ActionError>;
    pub async fn show(&mut self) -> Result<(), Failed>;   pub async fn say(&mut self, words: impl Into<String>) -> Result<(), Failed>;
    pub fn ask(&mut self, questions: impl IntoIterator<Item = Interrupt>);   pub fn refuse(&mut self, code: &'static str);
    pub async fn remove(&mut self, surface_id: &str) -> Result<(), Failed>;
    pub fn shown(&mut self) -> Validator;   pub async fn write(..) -> Result<(), Failed>;   pub async fn written(..) -> Result<(), Failed>;
    pub async fn call(&mut self, tool: &str, arguments: &Value) -> Result<bool, Failed>;   pub fn result(&self, tool: &str) -> Option<&ToolMessage>;
    pub fn asked(&self) -> Vec<agent::Message>;                                                                        // feature `agent`
    pub async fn draw<P: StreamingProvider>(&mut self, kit: &ModelKit, model: &P, drawing: &Drawing) -> Result<(), Failed>;   // feature `agent`
}
impl DecodedAction { pub fn text(&self, entry: &str) -> &str }   impl typed::Children { pub fn key(self, member: impl Into<String>) -> Self }   impl agent::Drawing { pub fn surface_id(&self) -> &str }
// Failed::Model(String), From<DatasetError> for Failed, StartError::Origin(String)
impl ThreadId { pub fn of(owner: &impl Owner, name: &str) -> Self;   pub fn is_of(owner: &impl Owner, id: &str) -> bool;   pub fn as_str(&self) -> &str }
pub const REFUSED: &str = "forma.conversation.refused";   pub const NOT_FINISHED: &str = "forma.conversation.not_finished";

// forma-ag-ui
impl RunEndpoint { pub fn state_from_thread(self) -> Self;   pub fn store(&self) -> Arc<dyn ThreadStore>;   pub fn with_store(self, store: impl ThreadStore + 'static) -> Self }
impl Run<ThreadSink> { pub async fn save_state(&mut self, state: Value) -> Result<(), RunError<ThreadSinkError>> }   // where the state is the server's: saves it now, and sends nothing
impl<O> RunRequest<O> { pub async fn read<S>(endpoint: RunEndpoint, request: Request, state: &S) -> Result<Self, Response>;   pub fn owning(self, owns: impl FnOnce(&O, &str) -> bool) -> Result<ThreadRequest<O>, Rejection> }
impl<O> ThreadRequest<O> { pub fn owner(&self) -> &O;   pub fn input(&self) -> &TrustedInput;   pub fn is_new(&self) -> bool;   pub fn state<S>(&self) -> Result<S, Rejection>;   pub async fn respond(..);   pub async fn respond_as(..) }
impl Thread { pub fn state_as<S>(&self) -> Result<S, Unreadable>;   pub fn last_run(&self) -> Option<&str> }
pub struct NoThreadStore;   pub struct Unreadable;   // Rejection::ThreadNotYours (403), Rejection::StateUnreadable (500)
```

The example, measured as the sketches were: the page script went from 136 lines of code to 22, of which 5 are marks for tests, and what the server writes beside the surface, the agent and the start of a `forma-server` application from about 280 to 60. Its table of things to know went from twenty rows to seven.

What was the application's own script is now the package's, so a route that bundles `./conversation` has more agent UI code than one with the parts by hand: about 72,000 bytes in one file, where a page may have 68,500. The ceiling stays as it is. With `codeSplitting` in its build, which the READMEs ask for, the route has 63,069, because what few pages need is a file of its own (section 9.3). What is left open: each load of a page by a new visitor makes a thread, as before: an application that lets anybody in keeps its threads where they expire.

**What a whole reading of the branch added.** `askYesOrNo` has the two guards of the forms (D38): no press for half a second after a question came, and only a no when its time is over. The question and each sentence are scrolled into view, and the question is read out, because both may stand below a long surface. The focus goes to the question from a button of a surface, from the question before it and from nowhere, because the button that was pressed goes with its question and a person with a keyboard would start again at the top of the page. It stays in a field: a person may be typing. When the agent is done and asks nothing more, the focus goes back to where the person was, if it is still with the question. Not before that, because the next question may come in the same run. Where that place is gone, the focus stays with the element of the question, which is on the page: the Tab key then goes on from there. The page's `catalogs` may be in any order: a run draws with the server's, as `serve` does. Media from other origins and the time zone are options of both halves, with the same defaults, because a page refuses what was drawn with other ones. `screen` gets one value, `Showing`, which can grow, and with it the name of the thread, which `Turn::thread` gives to `reply`: an application with a conversation for each list reads its database by it. The thread keeps the name, because the id has only a digest of one that is not plain.

`show` also takes off the page what does not belong there any more: a surface that the screen made the last time and does not make now, one that an earlier run began to write and never ended, and one that was pressed and that the thread has no record of. A run that takes away half a surface of an earlier one says so in an event of its own, `forma.conversation.not_finished`: what the person asked for now was done, so it is no refusal. It says so at its end, and only of a surface that it did not write anew: who asks for the same again after a break, and gets it, has nothing more to ask for. The same event names what the earlier run had said in words (D93). The page gives `done` with the code `NOT_FINISHED`, and the person is told. A page that missed a run is sent, after the screen, every other surface of the thread, such as one that a model wrote. Each is marked as restated ([BRIDGE.md](BRIDGE.md) 2.3), so a page that has it keeps what was typed there. The server does not put the data that the page returned into it: that page may have an older copy, and its rows would be written over the new ones. It is the page that knows whether it has the same. The thread keeps the ids of the screen's surfaces, those that `serve` wrote into a document beside those that a run sent: otherwise a form that a page arrived with stayed there, live, beside the receipt.

**A store that fails is said to `failed` once, where it fails.** `Conversations` puts a store around the one of the application (`RunEndpoint::with_store`), so it is the same for a page that is loaded, a run that begins, `show` in its middle, its end, and a run whose page has gone. A run takes nothing after a save that failed, so there is no second line for it.

**The origin is named once (FORMA-644).** `Setup::origin` is where media may come from and, with `path`, the address of the page. `Conversations::new` also gives it to the endpoint, as `RunEndpoint::allow_origin` would, and lets nothing else in by it: behind a proxy that changes `Host`, a browser without `Sec-Fetch-Site` is known by its `Origin` alone, and an application had to name its origin a second time. The value is held to the text that a browser writes as `location.origin`: `http` or `https`, the host in lower case, a port where it is not the scheme's own, no path and no slash at the end. The page compares that text with its own (`mediaOrigins`), and with another spelling it draws every surface anew, which nobody sees. Anything else is `StartError::Origin` before the server listens. Its words name the value, and what to write in its place where the value is only written differently.

**What every reply wrote by hand is the turn's (FORMA-646).** The writers of the guides named the same lines in every agent, none of which said anything about the application. Each is one call now, and the parts below them stay public as they are.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **`Turn::draw(&kit, &model, &drawing)` has a model draw**: the application's own screen first if this turn has not shown it, `ModelKit::stream`, `write` for each part, and `written` at the end, whichever end it is. An error of the model or of its provider is `Failed::Model`, with the provider's words for the log and none for the page, so a reply can go on by its rules. What the application placed wrongly is `Failed::Surface` | Thirty-five lines that were the same in the starter, both examples and the guide, with three quiet mistakes among them. The kit still knows no conversation, and the conversation no provider: `draw` is the one function that names both | A `Provider` without `StreamingProvider`: a provider that gives its answer whole is one piece, and a second path would be a second loop to keep right |
| **`Conversation::attempted` hears each request to a model**, when the drawing is over, and when it is dropped with the run: the request that was open is told as unfinished. It has a default that does nothing, and exists only with the feature `agent` | An application needed a struct whose `Drop` wrote the lines. It is the one member of the trait with a default, because an agent without a model has nothing to say there | A second trait for the log: one more thing to hand to `draw` |
| **`Turn::asked()` is what a model is asked**: the sentences of the thread, and a press as one sentence. **A model is told what the model wrote and what the person typed. Everything else that a press brings is named, and not told** (AS-29). On a surface that `write` wrote, an entry is named when it reads `/app` in any way. A `formatString` whose text is not written out counts as reading it, because the page reads what comes out as a template, and so does a function that is not of the Basic Catalog. On a page that does not have the thread's last run every binding is named too, in words that say so. What a component or a function of the application's own catalog may have written is named on both kinds of surface (D73). On a surface of the application's own screen an entry is told only when it is a text, and bound, and nothing else, to a member of the data that the screen wrote empty and never placed anything in: it wrote an empty text, or what the page returned from such a member. Where the page returns the data of the surface, the text has to be the one that stands there. A member that once held anything else, or that was not written, is the application's for good, because a page may still show the surface as it was. Of a surface that both the screen and `write` wrote nothing is told. Where a press fits two offers of one component, an entry is told only when both let it be told | A context that is bound to a record handed the model a cell that it was never to see, and the sentence was twenty lines that every application copied. The screen's half asks for more than it seems: a server does not know which component is a field, but it knows what it wrote, and a text where it wrote none was typed. What a person picks comes back as a list of the application's own words | To tell the whole context, with a warning. To tell nothing of a screen's press: the question that a person types there is what the model is asked |
| **What an entry reads is decided when the action is offered, and the rest when the request is taken, from the offer as the thread kept it (D73).** An offer holds one letter for each entry of its context, so what was decided holds after a restart. The thread also keeps, for each surface of the screen, the members that have held something of the application's (`forma.conversation.placed`: up to 64 surfaces, and 100 names of 64 bytes for each, past which all of a surface counts as the application's), only with the feature `agent`. **The first time that `write` writes on a surface, that is saved before its first part goes out**: one more write to the store in the life of a surface. If it fails, nothing is sent | `show` may put another screen on the surface before `asked` is called. What is not known is not told: an offer of an older release names every entry | To read the surface from the thread's record when a model is asked: a served surface is not in it. To save that a model wrote with the end of the run alone, and to name everything after a run that was cut: the page keeps what it was sent when that end is lost, and the next run of another tab is not cut |
| **`Turn::call(tool, arguments)` and `Turn::result(tool)`** write and read a tool of the page. `call` gives `false` and sends nothing for a tool that the page does not offer. Each call of a run has an id of its own, `<run>/call-<n>` | A call that the page does not offer is one that nobody answers, and the check was three lines that a reply could leave out | |
| **`Turn::pressed` gives a copy**, and `DecodedAction::text(entry)` the text of an entry or an empty one. `Failed` takes a `DatasetError`. `path(..).each(..).key(member)` writes the key hint of a list into the `@metadata` of the component that holds the template, where a page reads it (section 6.3, the key hint) | A press that borrowed the turn made every reply copy each value before it changed the state. The hint is the component's and not the template's, so the builder of the component moves it there, and a template that is written into JSON by hand with the key inside is refused by the check | A method on each generated builder: the generator and every generated file would change for one setting |

- Cost if wrong: a field of the application's own screen that the screen ever filled is named and not told, also after a person changed it or the screen emptied it, so an application that wants the model to read it says so in a message of its own. And a surface that an application writes itself with `turn.write` is taken for a model's: records that it places outside `/app` there are told by a press.

## 9. Byte plan

The ceiling is 68,500 bytes of JavaScript, gzip, for a page that loads both packages with all 18 components: every event family, `@getforma/ag-ui/forma`, `@getforma/a2ui`, `./basic` and `./ag-ui`. `@getforma/core` is not counted. The inspector, the testing entries, the stylesheet, `./approvals` and `./adopt` are not in that page. The stylesheet has a ratchet of its own in `scripts/agent-ui-size.json`, measured as the file a page links. The sign that a request is on its way (FORMA-624, D55) is 329 bytes of it, and 71 gzip. What each thing is today stands in [BUDGETS.md](BUDGETS.md#1-bytes) alone, where a test compares it: this section has the ceiling, the allowances and what each decision cost.

The starting point is the proof's code, bundled and minified with `@getforma/core` external. A bold row gives a group's minified and gzip bytes in the proof. The other rows give minified bytes per module. "Built" is what the page of the gate loses without the modules of the group or the row, on 2026-12-25, with all 18 components. The rows of `./basic`, the renderer's, the reserve and the total are of 2026-12-26, after FORMA-622.

| Group | In the proof | Allowance, gzip | Built |
|---|---|---|---|
| **`@getforma/ag-ui`** | **17,552 and 6,393**, with 14 event types enforced | **12,300** | **11,920**, with every family but reasoning and subagents. It was 14,055 until what reads and runs a tool call became a file that comes with the first call (FORMA-637, section 9.7) |
| Transport, stop, timeouts, framing, limits, client | 4,695 | 2,400 | 3,103 |
| Enforcement, its table for every event type, and the checker | 4,222. The generated table with `check.ts` is 8,576, and 2,470 gzip | 2,600 | 2,691 |
| Sequence check, store, version, `text()`, `steps()`, `activities()` | 4,686 | 2,700 | 1,623 |
| `chunks.ts` | new | 600 | 640 |
| `json-patch.ts` | 3,635 | 1,500 | 827 |
| `state()`, `snapshots()`, `metadata()`, `usage()`, `interrupts()`, `./forma` | new | 1,500 | 1,594 |
| `tools()`, the registry, consent, `parameters.ts` | new | 1,000 | 1,192 in the page: `families/tools.ts` and `tools.ts`. It was 3,387. `tool-calls.ts`, `tool-events.ts` and `parameters.ts` are 7,474 bytes minified and 3,597 gzip as the file that a page loads with the first call of a tool (section 9.7) |
| **`@getforma/a2ui`, engine** | **13,240 and 4,602** | **12,800** | **16,913** |
| JSON, pointer, data model | 4,081 | 1,600 | 1,617 |
| Surface, component model, processor, catalog, the older keys | 6,702 | 3,000 | 3,391 |
| `check.ts`, `topology.ts`, `validation.ts`, `limits.ts`, the message table and the checker | new | 3,600 | 7,521: the tree of `topology.ts` 3,223, `check.ts` 2,584, the checker 753, and the table |
| Dynamic values, expressions, `functions.ts`, actions, `coerce.ts`, `address.ts` | 1,988 | 3,400 | 3,757 |
| Reports, capabilities, metadata | 304 | 1,200 | 670 |
| **`@getforma/a2ui`, renderer** | **5,946**; engine and renderer together are 7,032 gzip | **8,100** | **19,319** |
| Kernel, context, `media.ts`, child lists, mount | 5,946 | 4,000 | 9,489, with the flag that tells a Text that it stands in a Button (FORMA-622), binding and checks, which are in `context.ts`, the key hint in `children.ts` (886), the bounds (711) and the dialogs (1,209) |
| `compiled.ts`, `values.ts`, `gestures.ts`, `parts.ts` | new. 4,119 and 2,093 gzip in the prototype of D23, with its own checks, event lookup and editing rule | 1,600 | 3,312, with the language and the time zone for a function of `derive` (21, FORMA-604), the handlers and the editing rule |
| Accessibility, focus, fallbacks, statuses; and binding, checks and the editing rule | new | 2,500 | 6,378: `accessibility.ts` 2,125, `announce.ts` 1,893, `focus.ts` 1,301, and fallbacks, statuses and the words the rest |
| **`@getforma/a2ui/basic`** | **1,084 and 604**, for 6 components | **12,300** | **11,824** |
| Tables for 18 components and 14 functions, and the catalog | new. 1,861 gzip as generated | 1,900 | 3,079 |
| Display set | 1 of its 6 is in the proof | 2,200 | 3,405. Most of it is the Text that draws Markdown: `markdown.ts` 1,642 and `rich-text.ts` 592, which every page with the Basic Catalog has since FORMA-622 (section 9.4). The default icons are 1,860 more, loaded with the first icon |
| Layout set | 4 of its 6 | 3,100 | 726. What they need of the renderer is in the row of the kernel: `openDialog`, a trigger that is no button, the key hint |
| Choice inputs | 1 of its 4 | 2,200 | 1,436 |
| Text inputs | new | 1,700 | 1,731 |
| The 14 functions | new | 1,200 | 1,320, all of it `functions.ts`. What reads a pattern, `regex.ts`, was 2,676 here, and what writes a date, `date.ts`, 938. A page loads each with its first use: 2,823 and 1,289 bytes gzip as files of their own (FORMA-616 and FORMA-622, sections 9.3 and 9.4) |
| **`@getforma/a2ui/ag-ui`** | **1,999 and 1,087**, not in the total | **2,000** | **3,207**. Ownership of surfaces, also after a restated conversation, statuses, the queue, the count of returned values and the ways a run can fail are new |
| **`@getforma/a2ui/approvals`** | new. Not in the plan, and not in the total | **5,000** of its own | What it adds to a page that has everything else: the gate measures that difference. A page with `conversation` loads them with its first question (`askPerson`, section 9.4) |
| **Reserve** | | **21,000**: 500 of the first plan, and the 20,500 by which the ceiling was raised on 2026-12-24 | What is left is the ceiling less the page of today. FORMA-616 left 2,302 (section 9.3), where 2 were left before it. FORMA-622 gave back 603: it took the reader of Markdown into every page and what writes a date out of it (section 9.4). FORMA-534 took 204 for what Firefox and WebKit needed (D62): in the Basic Catalog the keys of a slider without steps and a date whose parts stay, in the renderer a field that knows that the focus is within it. The review of the sixth pull request took 134, and FORMA-598, 603 and 615 took 120. FORMA-631 took 75, for a text that stays scrolled in Firefox and a button that Safari gives no focus, and FORMA-629 gave back 11. FORMA-630 took 234 for the name of a radio button, which comes when its drawing is done, for its way off the page, and for a list that finds no room and is not resolved (D64). The groups above took the rest, each over its line, and FORMA-511 took 191 for the takeover of a server's drawing |
| **Total** | **38,506 and 13,309** | **68,500** | [BUDGETS.md](BUDGETS.md#1-bytes) has it. It was 66,485 on 2026-12-26, before FORMA-637 (section 9.7) |

- `node scripts/agent-ui-size-where.mjs` prints the "Built" column, groups and rows, and with `--modules` every module. A compressor shares what repeats, so the rows of a group do not add up to the group. A module that no row names fails `scripts/agent-ui-size-where.test.mjs`: put a new module in a row there and here.
- What a page loads later is not in its size. Six things are files of their own behind an `import()`: a catalog's document, the default icons, what reads a pattern (section 9.3), what writes a date, the forms for an agent's questions on a page with `askPerson` (both section 9.4), and what reads and runs the calls of a page's tools (section 9.7).
- The bounds of FORMA-565 cost 1,831 bytes gzip on the page of the gate, most of them in the renderer.
- The members of `RenderContext` that FORMA-488 added cost every page that draws, whether it uses them or not. With what only they reach: `checks` 305, `media` 270 with the address rule, `bind` 240.
- A page that names only `text()`, `steps()` and `activities()` has its own line: 9,900 bytes gzip for `@getforma/ag-ui`. It was 9,800, the sum of the five rows it loads, while a page put these parts together itself. Since `conversation` is the way in (D55) they are in its measure, and this line is for the few pages that go without it. The proof's consumer, which does that much with 14 event types and no chunks, is 6,393. FORMA-470's size test holds the line: `packages/ag-ui/tests/size.test.ts`.
- The gate is the one ceiling, plus a ratchet per entry: growth fails until the pull request accepts it with `--write` (FORMA-459). The lines above are for planning: a module may pass its line while its group holds.
- A group takes from the reserve only with a note in the pull request that does it.
- Gate G3 (FORMA-499) passed with this ceiling and left it as it is. A page with everything is less than a third of that of the official renderer for Lit, as the [benchmark](../../../bench/agent-ui/README.md) measures it. What comes next, such as reasoning and subagents, has what is left of the ceiling and what it can take out.
- `./approvals` may add 5,000 bytes gzip to the page that has everything else (`ADDED_ENTRIES` in `scripts/agent-ui-size.mjs`). Its measure moves by about 30 with changes elsewhere, because the two share chunks. It was 4,950 until the sentences of the forms came into the file of the forms (FORMA-687, section 9.21): that is 30 more here, and it left 6 free for a measure that moves by 30. What `./conversation` may add went down by 250 for it. It was 4,850 and 4,791 until the review of the whole branch (FORMA-656): two sentences in place of one for an answer that did not come to its end, which of them is said and for how long, and the sentence above the forms when the time of every question is over. It was 4,700 and 4,610 until FORMA-632: the forms take what they use of the page as a list of 18 things, named once where it is made and once where it is taken, and that is the 194. It buys a page with `conversation` the forms as a file that comes later and shares none with it (section 9.4).
- `@getforma/a2ui-data` may add 3,500 bytes gzip to the page that has everything else (`ADDED_ENTRIES`, D54). Its stylesheet has a ratchet of its own. What every catalog gained with it took 21 bytes of the reserve.
- `./adopt` may add 2,100 bytes gzip to the page that has everything else (`ADDED_ENTRIES`, [SSR.md](SSR.md) section 8). FORMA-639 took 32 of that: the time zone that a page takes from the server, and the one place that every refusal goes through, which a build for development says its reason from (D67). Before that it was 1,944: 1,572 as FORMA-511 built it, the two things of D50, and `hydrateWhenReady` (FORMA-616), which took 40. FORMA-534 changed nothing of it but one word, and the measure moved by 12 with the renderer around it. It moved by 39 when what writes a date left the page (FORMA-622): the two shared repeats, and a compressor counts those to whoever comes second. So it was 2,000 before, and its own code is what it was. FORMA-631 took 28 off it: what sets a selection again is shared with the renderer. A page that does not import it pays 191 bytes gzip for what makes the takeover possible, from the reserve. Each part measured alone: the late functions in the engine and in a binding 71, the kernel's second look at what a server left out 68, the frame that `mount.ts` takes in place of making one 44, the bridge's `served` 18, and the mark of a component without a view 12.
- `./conversation` may add 4,960 bytes gzip to the page that has everything else (`ADDED_ENTRIES`, D55), without `showTalk`, which has a line of its own (D78). It was 4,900 and 4,876 until a page kept in mind, after the sentence that there is no network, that it may lack something, and told after a question or a refusal what was named in that run (FORMA-673, FORMA-679, D93): 53. It was 5,150 and 5,101 until the sentences of the forms came with the forms (FORMA-687), which took 429 off. It was 5,000 and 4,935 until the review of the whole branch (FORMA-656), which took 191: the two sentences of the forms, an answer whose request failed without a refusal as `cut`, the two sentences of `tellPerson` that go when they are not true any more, the label of the conversation for a question, and `limits`. It was 4,900 and 4,877 until an outcome said that a tool of the page had been called, and `tellPerson` went by it: 42 (FORMA-656). The words of a page in another language, which go on to the surfaces and to the forms of `askPerson`, are 16 (FORMA-652, D69). The mark on the place while a request is on its way and the sentence for a person without a network are 86 of it (FORMA-624), which every page with `conversation` and `tellPerson` has. It was 3,700 and 3,494 until `askPerson` (FORMA-632, section 9.4), which is 974: the function with the wait for its file, the file that does not come and the choice of a catalog, the list that the forms are handed, the words of the forms (382, which left with FORMA-687: section 9.21), and 39 for the one rule of the view and the focus that `askYesOrNo` now shares. Another 90 are the moment that the forms' sentence stands empty, so that it is read out, and the button that waits for a network. The forms themselves are not in it. Before that it was 2,800 and 2,792 until a review of the whole branch: a question that takes no press at once and says when its time is over, sentences and a question that come into view, the focus that goes to it and back, and the three options of the engine were 600 of the rest, and how long to wait, which `tellPerson` says (FORMA-615), the other 120. On a page that has the same parts by hand `conversation` alone is 1,870, `tellPerson` 1,100, `askYesOrNo` 570, `askPerson` 1,120, and `pageTools` 1,264 on a page that calls it with one tool, since what runs a tool comes with the first call (it was 3,430: section 9.7). A page that does not import the entry pays nothing: the page of the gate is byte for byte what it was.

### 9.1 What the ceiling of 48,000 left

**On 2026-12-24 the ceiling was raised from 48,000 to 68,500 bytes**: option A of section 9.2, with room to spare. What follows was measured before, and is why.

The ceiling of 48,000 left 1,953 bytes, and 1,453 after the reserve. Three groups were built, and all three were over their lines: `@getforma/ag-ui` by 1,457, the engine by 2,496 and the bridge by 1,238. In the renderer and `basic/`, which were not finished, four rows were over: the functions by 2,278, the compiled views by 1,129, the tables by 594 and the kernel by 31. That is 9,223 together.

Two rows are over by more than their group: the tools by 2,965, and the tree with the message check by 3,651. What costs most is what the plan did not know of yet: consent and its record (AS-7), the budgets of a call and of a surface ([SECURITY.md](SECURITY.md) section 6), a `regex` that cannot be made to run without end, dates in the application's time zone, whose a surface is after a restated conversation, and a field that keeps what a person is typing.

| Still to come then | The plan's line |
|---|---|
| FORMA-489: display set, default icons | 2,200 |
| FORMA-490: layout set | 3,100 |
| FORMA-491: choice inputs | 2,200 |
| FORMA-492: text inputs | 1,700 |
| FORMA-495, FORMA-497: accessibility, focus, fallbacks, statuses. At most 800 of this line are built. FORMA-497 took 1,693: the page went from 55,250 to 56,943 | 2,500 |
| FORMA-517, FORMA-522: approvals; reasoning and subagents. FORMA-517 took 4,336: the page went from 62,774 to 67,110 | none |
| **Sum** | **11,700** |

- By the plan's lines the page ends at 56,800 to 57,750 bytes, about 9,000 to 10,000 over the ceiling. What is left after the reserve is an eighth of these lines, so no ticket can be held to a share of it. Not even the smallest of the four sets fits.
- So the ceiling or the scope had to give. Section 9.2 has the options and the choice.
- The size pass of FORMA-493 looked for 7,000 bytes in what is built, with no change in behaviour, and did not find them. What it measured:

| Idea | Measured, gzip | Result |
|---|---|---|
| Sentences only in a development build | The page holds 178 sentences and parts of one, 2,623 bytes. Read by the page's developer alone: 20, 280 bytes | Stay. D29 |
| One checker for both packages | `packages/shared/` is in the page twice: 830 for the second copy, of which `check.ts` is 796 | Stays. Neither package may depend on the other, and neither has another dependency to put it in |
| Another encoding of the generated tables | A constant that its union already chose: 118 in the event table, 97 in the calls. The members every event or component shares, as one mark: 57 and 150. All `q` and `c` marks: 147 | Stays. The names are what a table weighs, and each of these needs code in the checker for it |
| A table for capabilities and for what the page sends | 0. Neither is in the page | Nothing to take |
| Checks that repeat: `typeof`, `Array.isArray`, `Object.hasOwn`, `=== undefined` | 294, 89, 70 and 345 for every use in the page | Stay. Compressed, a use costs 1 to 4 bytes, and the call of a helper costs as much |
| Shorter names, written by our build, for the properties that only our own code reads | 71. 32 names are neither the platform's, nor on the wire, nor in the public types | Nothing to take. A build can only tell the others apart by their types |
| A simpler tree in `topology.ts` | 3,103 | Stays. Each part answers one rule. Without the sizes it keeps from message to message, a surface that comes in n messages costs n times its size, which the cost tests of FORMA-563 refuse |
| The registry of `tools()`, the bridge, the functions | 3,965, 3,238 and 3,478 | Stay. No part was found that does nothing, or does twice what another does |
| An entry of its own for what few pages use | 0 against the ceiling, which counts every page entry | A page pays only for what it names already: the size test of FORMA-470 holds that for the tools |

**D29. The sentences stay in the production build.** This section said before that the production message of a report is a short template. Measured, the page holds 178 sentences and parts of one, and most are read by somebody else than the page's developer:

| Read by | Sentences | gzip |
|---|---|---|
| The agent and the listeners of `onReport`, as `A2uiReport.message` | 122 | 1,727 |
| Whoever reads why a run failed, as `RunFailure.message` | 25 | 311 |
| The agent, as the result of a tool call | 9 | 107 |
| The person who uses the page, and one name the server looks for | 2 | 117 |
| The developer of the page, for a call that is written wrongly | 20 | 280 |

- **Reports.** 69 of upstream's 691 engine cases name the cause of a refusal only by words of its message ([CONFORMANCE.md](CONFORMANCE.md)). A production build without them would be another renderer than the one that is tested. The server gives a page's errors to the application in the page's own words (`PageRequest::errors`), and the agent corrects its next message from them. A code and a path do not say which component is missing, or what is wrong with a pattern.
- **Failures of a run.** `kind`, `status`, `code`, `rule` and `limit` say what sort of failure it was. Only the message says which event, or which member of the request, was wrong, and in production there is no other place that does.
- **Calls that are written wrongly.** They throw, in production too, and an error without words is no help in a log.
- So a development build could take 280 bytes, or about 610 with the failures of a run, and they stay. No second build is needed to take them out: a warning that only the page's developer can act on, and that changes nothing in what the page does, goes behind `process.env.NODE_ENV !== 'production'` where it is used, because a bundler replaces that and drops the rest. The renderer has two: a value of the wrong type, and a field that is not bound. A new warning of that kind goes there too.

### 9.2 The options

This is the options paper that FORMA-493 asks for when the ceiling is crossed. **Decided on 2026-12-24: option A, a higher ceiling, at 68,500 bytes.** The numbers below are of the day before the decision. Prices are gzip bytes that the page of the gate loses.

**Cuts that keep every feature.** The third and the fourth were built, measured and taken back. The others are measured by leaving the text out, so what replaces it is not counted.

| Cut | Price | What a page loses |
|---|---|---|
| 1. A report says its code and its place, without a sentence | 1,727 | The agent and the application are not told what was wrong. 69 official cases pass only on a development build |
| 2. One checker for both packages | 830 | The independence of section 2: `@getforma/a2ui` depends on `@getforma/ag-ui`, or both on a third package |
| 3. Only the renderer holds the cap on drawn nodes | 816 | A surface that is too large is cut off at 10,000 nodes instead of refused whole, and page and server no longer give one verdict. AS-3 and [SECURITY.md](SECURITY.md) section 6 change |
| 4. The browser's `RegExp` matches after the standard's safety check | 418 | Our own matcher, which reads the value once, in time that grows with the pattern and the value (AS-20, D39) |
| 5. The sentences of failed runs and of calls written wrongly, only in development | 611 | In production nobody can read which event or which argument was wrong |
| **All five, measured together** | **4,330** | The page still ends at 52,500 to 53,400 |

**All five together do not close the gap.** They are less than half of it, and each takes something that a page or its agent uses.

| Option | What it gives | What is lost |
|---|---|---|
| A. A higher ceiling | About 58,500 holds the plan's lines and the reserve | The number that was approved with the plan. A page with everything downloads about 10,000 bytes more than was planned. No feature and no rule |
| B. A narrower profile, without page tools, state with its changes, chunks and dates | 6,720, and 10,124 with the five cuts. The page then ends at 46,700 to 47,600, where the ceiling less the reserve is 47,500 | Page tools and consent; shared state; updates that send only what changed, which are JSON Patch; every server that streams in chunks; `formatDate`, and with it the whole Basic Catalog |
| C. The ceiling counts a page that draws, and the rest has a second line | Such a page, with `text()`, `steps()`, `activities()`, the bridge and `basic/`, is 40,594 today, and 44,639 with the tools. With the plan's lines the first passes 48,000 too | The one number for everything. A page that uses all of it is no longer held by the gate |
| D. Upstream's core behind our surface, or our renderer for server rendering only | Not measured here. FORMA-499 measures the official renderer like for like | The engine that these packages are, with its budgets, and the rule that they have no runtime dependency |

- **Recommendation: A**, with the number set at FORMA-499 from the measured page. B takes features that the profile adopts, and still has no room. C moves the number without making a page smaller. The cuts can be taken one by one later, each with its own decision: 2 costs a user of the page nothing.

**D51. A remote agent is one more writer of a run, and the code that reaches it is a crate of its own (FORMA-521).** [GATEWAY.md](GATEWAY.md) is the design, and nothing of it is built. Three things in it bind other tickets now.

- **The two crates of sections 7 and 8 open no connection, with any feature.** What connects to a remote agent is a third crate, `forma-agent-gateway`, which depends on both and on which nothing depends. So AS-24 stays true as it is written, and a server without a remote agent compiles no HTTP client.
- **That crate has no path of its own to the page.** It writes through `Run`, `ThreadSink` and `PageSurfaces::add`, so D18, D19, D24 and D31 hold for a remote agent as they do for a model.
- **What it reads, it reads with a reader that `forma-ag-ui` gains**: `src/read.rs`, pure, with no dependency and no feature. `RunRequest` gains `keep`, which saves a note of the server's before the run starts, so that an answer is not sent to the agent twice, and `calls_work`, which says whether the thread answers a request alone. FORMA-522 then adds the order of reasoning and subagents to `sequence.rs` for a server that passes them on, and a place in `Thread` for the encrypted value, which stops at the server.

The cost if it is wrong is a fifth name in the inventories. A feature of `forma-a2ui` would hold the same code, and would make AS-24 false for that feature.

### 9.3 What a page loads later (FORMA-616)

**D57. What reads a pattern is a file of its own, which a page loads with its first pattern. Nothing else was worth it.** The page of the gate went from 68,498 to 66,196 bytes gzip: 2,302 less. `basic/regex.ts` is 5,504 bytes minified and 2,823 gzip as a file of its own. It exists because a pattern of an agent may not hang a page (D39), and a page without a rule that has a pattern loaded it for nothing.

| Question | Decided |
|---|---|
| When is the file asked for? | When a message calls `regex`, in an `@call` or in a `${...}` template, wherever the text of the template stands, also in the data. The processor asks for it before it applies the message (`loadCalled`). It looks for the name with its bracket and parses nothing, so a message that has a template and the words `regex (` in some other text asks too, and that costs one request. A call that no message showed, such as one that a function of the application makes, asks itself. Once in a page, whatever the number of rules, surfaces and processors |
| What is a call until then? | Late: `execute` throws `LATE`, as a function does that waits for a page to take over (`Evaluation.computed`). A binding stands for `null`, nothing is reported, and whoever asked asks again when the file is there, because the call read the cell that it is put in |
| A rule with a pattern | It is in the results without a `severity` and without a sentence: not known yet. `CheckResults.isValid` is false |
| A field with such a rule | It is not marked and says nothing, whatever a person types meanwhile. When the rule is known it is held against the field as every rule is: seen while they type, read out once when they have left. Nothing is written twice |
| A Button with such a rule | It is held back from the start, with `aria-disabled`, and has no reason to give yet. `compiled.ts` does this for every component that has an action. A rule that passes frees it, and one that fails gives its sentence. So a button that the rule holds back is never free for a moment |
| A press whose action reads a pattern | Lost and not reported while the file is on its way, as a press is before a page has taken over. The button looks free meanwhile, because its action has no rule. The file was asked for when the message came, so this is the time of one request after that, and ten seconds at the most. After that a press goes out, the first one too. An agent that wants the button held back gives it a rule with the pattern |
| The file does not come: an old page after a new deployment, or no network | The browser says so, or ten seconds pass (`MATCHER_PATIENCE`). The call then fails with `EXPRESSION_ERROR`, `Function "regex" could not be loaded.`, reported once for each component as every failure is. The rule has failed to run: a person gets its own sentence, or the words for a rule that could not be checked, and the Button stays held back. A file that comes after that is still taken |
| A page that arrived drawn | The server worked the rule out ([SSR.md](SSR.md) section 3), so the page needs the file before it takes over: `hydrateWhenReady` waits for it, and section 4.2 there says what that costs |
| A test, and the engine in Node | The unit tests of this package start with the file loaded (`tests/matcher.ts`). `send`, `drawSurface` and `drawRecording` of `./testing` wait for it, so a test with these three needs no line more. A test of a whole page, with `scriptAgent` and `paint`, has no such helper around it, and first awaits `basicCatalog.functions.regex?.load?.()`, as the page for work by hand says. Whoever calls the engine alone awaits `catalog.functions.regex.load()` first |

- **The file imports nothing.** A bundler puts what a later file shares with the page into one more file that every page loads at once. With the engine's error and its two caps imported, that was a file of 27 names beside the page's own. So `basic/functions.ts` hands the error and the caps over with each pattern, and a test holds that the file stands alone.
- **One cell belongs to the page**, against rule 6 of section 1: what `basic/functions.ts` has of the file, written once. An `import()` answers a turn later also for a file that is there, and a rule cannot wait a turn at every key. The other way is a cell for each surface, which would make every new surface late for a moment.
- **What it costs a page that has no Basic Catalog.** The way is the engine's and the renderer's: `@getforma/a2ui` alone grew by 193 bytes gzip, `./engine` by 82 and `@getforma/a2ui-data` by 75. In `basic/functions.ts` it is 217.
- **`@getforma/build`.** An application that builds with `codeSplitting` has the file as a chunk of its own, which no route loads first, preloads or is charged for, with its hash in the manifest and in the service worker. The default icons and a catalog's document are the same. Without `codeSplitting` a route is one file with all three in it, they count, and a call is late for one turn only. The example of a served page builds with it: 63,058 bytes of agent UI code on its route, and 71,815 without it, where a route may have 68,500. The policy of a `forma-server` page lets the file in: its scripts carry a nonce, and `'strict-dynamic'` covers what they load.

**How late a rule is.** From the end of the call that draws a form to the moment its rule is known, with the published files from a server that sends them with gzip, under Chrome's own network throttle: `node scripts/agent-ui-late-file.mjs`. Medians of five loads, on 2026-12-25. It is the wait for one request, and 20 to 90 ms more.

| Network | The rule is known after |
|---|---|
| None, the same machine | 3 ms |
| 150 ms for each request, 1.6 Mbit/s | 170 ms |
| What Chrome's developer tools call "Slow 4G": 562.5 ms, 1.44 Mbit/s | 588 ms |
| What they call "3G": 2,000 ms, 400 kbit/s | 2,089 ms |

**The candidates.** Every module of the page of the gate over 400 bytes gzip, as measured before this ticket. A module is worth loading later when few pages use it, when a page that uses it does not pay for it by its name already, and when a person would not notice the wait. What a person waits for at a press is no candidate, and neither is what every page would ask for: that saves nothing and costs each page a request.

| Modules, with what the page loses without each | Which pages use it, and when | What a person would notice if it came later | |
|---|---|---|---|
| `basic/regex.ts` 2,676 | A page that gets a rule or a value with a pattern | A Button with such a rule is held back for one request | **Built** |
| `basic/date.ts` 907 | A page that shows a date through `formatDate` | The date is missing for one request, and moves its line when it comes. On a served page it is missing until the takeover already | **Built by FORMA-622** (D60), when the reader of Markdown came into every page |
| `renderer/dialog.ts` 1,214 | A page with a Modal, at the press that opens it. Every frame uses its box | A person waits at a press | No |
| `basic/markdown.ts` 1,594, `basic/rich-text.ts` 407 | Only a page that names `richText`. Since FORMA-622 every page with the Basic Catalog, for two screens in three that a model draws | The text stands there with its marks, or not at all, and then changes | No: a sign that stands there first is the fault that D60 ends |
| `ag-ui` `families/tools.ts` 1,404, `tools.ts` 1,335, `parameters.ts` 629 | Only a page that names `tools()`. It registers its tools before the first run | A call is an event of the stream, which is checked in order: the stream stops for it | No, when this was written. **Built by FORMA-637** (D66, section 9.7), when a page with `askPerson` and a tool did not build: the stream waits for the file at the first call, which the conversation cannot go on without anyway |
| `ag-ui` `json-patch.ts` 825, `families/interrupts.ts` 678 | Only a page that names `state()` or `interrupts()` | The same: the stream would stop at the first change of the state | No |
| `bridge/index.ts` 2,560, `bridge/carriage.ts` 588 | Only a page that names the bridge, for the first event of its first run | The first surface comes later | No |
| `basic/date-time-values.ts` 765 | A page with a DateTimeInput, when it is drawn and at each key | The field is empty for a moment, and a person can type into it | No |
| `renderer/announce.ts` 1,833 | Every page that draws. It speaks only after a second of quiet | Nothing | No: every page would ask for it |
| `renderer/accessibility.ts` 2,122, `renderer/focus.ts` 1,240 | Every page that draws, from the first surface | A screen reader hears a surface without its names. The focus is lost at the first paint | No |
| `basic/icon-values.ts` 462 | A page with an Icon. The set itself is loaded with the first icon already | An icon in a button has no name for a moment | No |
| `engine/topology.ts` 3,029, `engine/check.ts` 2,419, `engine/processor.ts` 1,635, `engine/surface.ts` 1,025, `engine/expression.ts` 1,017, `engine/data-model.ts` 1,001, `engine/functions.ts` 997, the checker 777, `generated/schema.ts` 732, `engine/action.ts` 504, `engine/address.ts` 434, `engine/dynamic.ts` 415, `engine/errors.ts` 412 | Every page, with its first message | Nothing is drawn | No |
| `renderer/kernel.ts` 2,377, `renderer/context.ts` 1,772, `renderer/compiled.ts` 1,264, `renderer/values.ts` 1,133, `renderer/mount.ts` 1,073, `renderer/children.ts` 889, `renderer/bounds.ts` 713, `renderer/tracked.ts` 656, `renderer/gestures.ts` 507, `renderer/messages.ts` 446, `renderer/element.ts` 439, `renderer/status.ts` 414 | Every page that draws, with its first surface | Nothing is drawn | No |
| `generated/basic-schema.ts` 1,919, `basic/functions.ts` 999, `generated/basic-page.ts` 808 | Every page with the Basic Catalog: its first message is checked against these tables | Nothing is drawn | No |
| `ag-ui` `generated/schema.ts` 1,533, `client.ts` 1,006, `transport.ts` 796, the checker 752, `store.ts` 646, `chunks.ts` 643, `enforce.ts` 421 | Every page with an agent, with the first event | No answer | No |

**The room.** 2,302 bytes were left under the ceiling of 68,500. FORMA-582 needs about 150. FORMA-600 brings an entry of its own, and small changes to the bridge and to the takeover. If the room is needed again, `formatDate` is 907 bytes by the same way. FORMA-622 needed it, and section 9.4 has what the room is since.

**Cost if wrong:** a form whose button is held back for the time of one request on its first load, and a second request on pages with a pattern. Taking it back is one import in `basic/functions.ts`.

### 9.4 Markdown in every Text, and a date that comes later (FORMA-622)

**D60. The Text of the Basic Catalog draws the Markdown that an agent wrote, in the page and in the first HTML of a server. What writes a date is loaded with the first date.** The Basic Catalog of 1.0 has no setting for a heading: a Text is `body` or `caption`, and a heading is written `## Your order has shipped`. Models do that. In the recordings of gate G6 the two larger models wrote such signs in 51 of 75 answers for the Basic Catalog. `basicCatalog` showed a text as it is written, and so did the server, so a person read `##` at the top of two screens in three. `richText` drew headings, for an application that knew of it, and on a served page the signs stood there first. The evaluation compares words without the signs of Markdown and did not see it.

| Question | Decided |
|---|---|
| Which text is elements? | What the reader makes of it (`basic/markdown.ts`): headings, lists, emphasis, strong, code. **A paragraph that is alone and has nothing but words is no element**: its words are one text in the Text's `span`, in the place that the view has for a text, so such a Text has the HTML that it had. What it shows is the paragraph's words, without the spaces around its lines and with `\*` as `*`. A text that is not there is no node, and an empty one is an empty text, as in the view |
| Who draws it in the page? | `basic/rich-text.ts`, an `impl` that `createBasicCatalog` lays over the generated Text unless the application gives another. `plainText` is the generated view as an `impl`, for a page that wants the signs. `richText` is no export any more: nothing is released, and nothing else needs it |
| How does a server know? | By two notes in `server.json`: `markdown` names the text settings that are read so, and `phrasing` says that the component's children stand where HTML takes no block. So the server has no word about the Basic Catalog. `phrasing` is a word of every declaration, because both sides keep it ([DEFINITION.md](DEFINITION.md) section 8). **`markdown` is not**: `scripts/agent-ui-codegen/basic.mjs` writes it for the Text of the Basic Catalog alone. The view that is generated for a page draws a text as it is written, so with the note on a component of an application each text with a sign was refused at the takeover and drawn again: a heading first, and `##` afterwards. What an application would need is a drawing for a setting of its own, and nobody has asked for one. `Views::plain("Text")` takes the first note away, for a server whose page has `plainText` |
| Who reads on the server? | `src/markdown.rs`, the page's reader line for line, in UTF-8 where the page has UTF-16: every mark is ASCII, so the places are the same. Where the page looks at the unit beside a mark, a character past U+FFFF shows it half of itself, which is neither a space nor a letter, and the server answers the same. `spec/agent-ui/corpus/markdown` holds both to one tree for 183 texts, with what each is in a block place and in a phrasing place and what it counts for, and `e2e/agent-ui/fuzz.test.mjs` asks both about texts changed at random |
| The one table of Unicode | Whether a `_` stands inside a word is asked of letters and digits. The page asked `[\p{L}\p{N}]`. It asks `[\p{Alpha}\p{N}]` now, which is `char::is_alphanumeric` of Rust's standard library: the same two properties of Unicode, so the crate brings no table (D46). The change counts a mark that belongs to a letter, such as a vowel sign, as part of the word. A character that the browser knows and the server's toolchain does not, or the other way, can make the two differ beside a `_`: the page then refuses that frame and draws the surface itself |
| How do elements get into the HTML? | The walker of `forma-ir` writes them (D41): `Component::written` gives, for the slot of the setting, a flat list of `MarkupPiece`s. The walker takes 14 element names and no other, closes what it opened, and escapes each text. There is no raw entry, and nothing of a text is a name or an attribute but the `start` of an ordered list, which is digits. `Views::new` refuses a `markdown` note at startup where a parser would move a block: in a `p`, a `table`, an `svg`, a `select`, a `textarea`, a `title`, or directly in a heading, and where it stands in a `button`, which takes no block. And where the view binds the setting to an attribute, which would get the words of a paragraph in place of the text |
| The takeover | While `adopting()` is true the Text describes to core what the server wrote: the one text in its place, or each element and each text as it stands. Core takes them or refuses the tree, as for every component. After that the Text goes on from the server's nodes: `redraw` keeps every node that is still what it was, so a text that grows keeps its heading, and a person keeps what they selected. Gate G5 has the 183 texts as a group of its own, each as it is sent, in a Button and from the data: the same HTML, taken over with no write, the same afterwards |
| Where blocks cannot stand | A heading or a list in a `button` is no valid HTML, and a screen reader says the words of a button as one name. So in a component with `phrasing`, which is Button, a Text is the words of each block on a line of their own, with their emphasis and code. The kernel hands the flag down, so it holds however deep the Text stands, and `RenderContext.phrasing` tells a component of an application. A tab and the label of a field are settings and no components, and show a text as it is written |
| Levels | `# Title` is an `h1`, also on a page that has one. A level is what the agent wrote, and no setting moves it. [DEFINITION.md](DEFINITION.md) section 9 says what an application can do |
| Bounds | Those of the page, on both sides: a text of more than 100,000 characters is not read, marks and lists nest 8 deep, and each element counts for 1,000 characters of the 10,000,000 that a surface draws. **The first element of a text counts only when an element is drawn**, so a text of words alone counts for its length, as before, and 10,000 such Texts fit a surface as they did. Past the room the page leaves the text out and a server refuses the surface |
| What a model is told | Not a byte changed, and the recordings of G6 are valid as they are. `evals/agent-ui/src/screen.rs` reads the first HTML: a heading stands there without its signs, and the number of an ordered item is counted from the list's `start`, because a browser draws it and no text holds it. No count of the gate moved |
| Upstream's cases | No case asks for a `p` around words alone. Three whole conversations name the text of a Text with its signs in the tree that they expect, `### Sign in to your account`. The page shows the heading, and the harness holds its words ([CONFORMANCE.md](CONFORMANCE.md)) |

**What writes a date leaves the first load.** Every page with the Basic Catalog has the reader now: 1,646 bytes gzip, and 572 for what draws it. So `basic/date.ts` goes the way of `basic/regex.ts` (D57), as section 9.3 named it for the day the room is needed: a file of its own that imports nothing, asked for when a message calls `formatDate`, in a call or in a template. Until it is there the call is late: the date is missing and nothing fails. On a server it always was late (`Intl`), so the first HTML does not change. `hydrateWhenReady` waits for the file, and the helpers of `./testing` do. `basic/functions.ts` has one function for both, `later`.

**The forms for an agent's questions do not belong in a first load.** The date alone did not make the room for them. The README's conversation in one call, with 6,000 characters of an application's own and the forms of `./approvals`, comes to 69,480 bytes of agent UI code, over the build's ceiling of 68,500 (`BUILD-819`). No limit was moved, and the reader of Markdown stays in the first load, because a sign that stands there first is the fault that this decision ends. An agent asks a question now and then, and most visits never see one, while the forms cost every page some 4,600 bytes. So a page loads them with its first question: `askPerson` of `./conversation` (FORMA-632, D55), one function beside `askYesOrNo`, which the README's page has in its one line. `e2e/agent-ui/served.test.mjs` builds the page of the README and the drawn page for work by hand with every kind of question: the conversation in one call with `askPerson`, and the page with the parts in hand with `renderInterrupts` in its first load, where it has the room.

| Question | Decided |
|---|---|
| When is the file asked for? | When the store first has a question that can be answered (`selectAnswerable`), also one that is open when the page is loaded. Never before, and nothing is fetched ahead: a page that is never asked makes no request for it |
| What does a person see until it is there? | Nothing for half a second, so that a file that is there shows no sentence. Then "The assistant has a question.", in an element with `role="status"` that `askPerson` keeps in the place. The place is in view and has the focus by the rule below, so the form comes where the person already is |
| The file does not come | The browser says so, or ten seconds pass. The place then says that the question cannot be shown right now, with the button that loads the page again. While the browser says that it has no network the button is left out, and it comes when the network is back, because the question can be reached in no other way. A browser may keep a failed import for good, so nothing asks a second time. Nothing is answered for the person, the question stays open on the server, and a press or a sentence still gives `asked`. The developer hears of it through `reportError`. A file that comes after the ten seconds is still used, and a question that is gone before the file came leaves nothing behind |
| Which catalog draws the forms? | The one that the page names. Else the first catalog of the conversation that has every component of a form, each with what draws it: Column, Row, Text, Button, TextField, ChoicePicker, DateTimeInput. The catalog is asked for its parts, and no id is compared, so a catalog of an application with parts replaced does. Where none has them the developer is told with the first question, and the person reads what they read when the file does not come |
| The view and the focus | One rule in `conversation/person.ts` for both functions: a question comes into view; the focus goes to the place from a button of a surface, from nowhere, and from a part of the place that is gone; it stays in a field and on everything else of the page; and when the agent is done and asks nothing more, a focus that is still in the place goes back to where the person was. Inside the place the forms decide, as they do without `askPerson`: when the form that a person was in leaves, the focus rests on the sentence above the forms, and never on a button of the next one. The rule of the place does not move it from there |
| What is read out | The sentence of the wait, and then the one of the forms, that the assistant is waiting for an answer: it has `role="status"`. A reader hears what comes into an element that is live already, and may miss what came with it. So when the file is there, the element comes first and empty, and the forms and their sentence 150 ms later. A person who is in a field hears it there, also when the file was fast. The question's own words are in the form and in no live region. `askPerson` puts no `aria-live` on the place, which would read every label of a form |
| A press too early, and a time that is over | The forms' own: none takes a press for half a second after one came or changed, and a question whose time is over can only be left without an answer (D38) |

- **The forms import nothing that the page has.** A bundler splits by files: whatever a later file shares with the page goes into one more file that every page loads at once. With the forms importing the engine and the renderer as before, every page with `./conversation` had its first load in two files, and 1,394 bytes more of agent UI code, whether it named `askPerson` or not. So the two files of `approvals/` import types and each other, and take what they use of core, the engine and the renderer as one list of 18 things, `renderer/forms-kit.ts`, from whoever calls them: `./approvals`, or `askPerson`. The list has no names, because a build does not shorten the name of a member. That costs a page with `./approvals` 194 bytes (section 9), and a test holds that the file of the forms stands alone.
- **The words of the forms stayed in the one table of words** (`renderer/messages.ts`), which the list named. So a page with `askPerson` had them in its first load: 382 bytes of the 1,120 that `askPerson` cost. FORMA-687 put them into the file of the forms (section 9.21).

| Page, gzip, built by `@getforma/build` with `codeSplitting` | Before FORMA-632 | With it |
|---|---|---|
| The script of the README's conversation in one call, which had `askYesOrNo` and has `askPerson`, with 6,000 characters of an application's own | 65,282 | 65,812 |
| The same without that text | 65,085 | 65,625 |
| That page with `askYesOrNo` in the place of `askPerson` | 65,085 | 65,124: the 39 are the rule that the two functions share |
| That page with neither | 64,582 | 64,582 |
| The page that arrives drawn, with the parts in hand | 61,267 | 61,267 |
| The same with `renderInterrupts` in its first load | about 65,900 | 66,224 |
| The forms, as the file that comes with the first question | | 10,297 bytes, 4,980 gzip |

Since then the sign that a request is on its way (FORMA-624) and what a review of `askPerson` asked for came to these pages. The first row is about 66,200 with them and with what a review of the whole branch asked for.

| Page, gzip | Before | Now |
|---|---|---|
| Both packages with all 18 components, which is the page of the ceiling | 66,198 | 65,595 |
| `@getforma/a2ui/basic` alone, with everything that it exports | 19,152 | 18,565 |
| What reads dates | 938 in the page | 1,289 as a file of its own, and 84 in the page for its cell |
| The script of the README's page that arrives drawn, built by `@getforma/build` with `codeSplitting`: agent UI code | 61,357 | 62,754 |
| The same with the forms of `./approvals` | 66,173 | 67,266 |
| The script of the README's conversation in one call | 64,307 | 65,517 |
| The same with the forms of `./approvals` | 68,018 | 69,480, and the build stops (`BUILD-819`) |
| The same with the forms behind an `import()` | not measured | 67,213 |
| What `./approvals` adds to a page that has everything else | 4,557 | 4,610 |

- The five pages that a build made are measured with 6,000 characters of an application's own text in the script. Without that text the build counts 60,795, 66,201, 63,896, 68,417 and 65,388.
- All of this is measured on the branch of FORMA-622. Joined with the review of the sixth pull request and with FORMA-534, 598, 603 and 615, and without such text, the page that arrives drawn has 61,300 bytes, 65,900 with the forms in its first load and 63,400 with them behind an `import()`. The page in one call has 65,100, 69,600 and 66,600.
- **Cost if wrong:** one import in `basic/index.ts` gives a page the text as written again, and one in `basic/functions.ts` the date in its first load. The notes are ignored by a server that is told `plain`. For the forms: a page goes back to `askYesOrNo`, or to `renderInterrupts` in its first load where it has the room, by one line. Taking the list out of `approvals/` again gives `./approvals` its 194 bytes back, and costs every page with `./conversation` the 1,394.

### 9.5 The Basic Catalog on the server (FORMA-527)

**D61. The Basic Catalog comes with the server's crate (FORMA-527).** The page has it as `@getforma/a2ui/basic`. The server needs three things of the same catalog: its document, for `Catalog::from_json` and `Setup::catalogs`; a builder for each component, so that a misspelled setting does not compile; and the text that a model is told. All three were in this repository alone: the document under `spec/vendor/`, which ships in nothing, the builders as a file of the crate's examples, and the text in the source of `@getforma/a2ui`. The examples reached them by paths into the repository, and the first application outside of it, the starter of FORMA-527, could not be written. The build already said that "the standard's document comes with the server's crate" (`packages/build/src/catalogs.ts`), and the crate did not have it.

- **The feature `basic`, off by default**, has the module `basic`: `CATALOG`, `INSTRUCTIONS`, and the builders that `forma_a2ui::build` writes from that document, which the module includes as an application includes its own. No dependency, and no code beside the builders.
- **The crate has copies of the document and of the text**, because a published crate cannot reach outside its folder. `tests/basic.rs` fails when either differs from the vendored document or from what the generator wrote, and says which file to copy.
- **The document is upstream's own text.** Rule 6 of [`spec/vendor/README.md`](../../../spec/vendor/README.md) holds for it as for the generated code: the crate ships the license and the notices with its first release (FORMA-537).
- An application with a catalog of its own is as before: its document is its own file, and its build script writes its builders.
- **Forma Data comes in the same way, with the feature `data` (FORMA-635).** An application had its document alone, in the npm package. The text for a model was in no package, so nobody outside of this repository could let a model draw a table. `src/data.rs` has `CATALOG`, `INSTRUCTIONS` and the builders, `src/data/` the copies, and `tests/data.rs` says which file to copy. It is ours, and the few descriptions that it shares with the Basic Catalog, such as that of `weight`, are upstream's words: the same rule holds. A builder writes `@catalogId` when the surface is of another catalog (`Surface::add`). The numbers stay in `dataset`, which needs no feature: `data::Figure` is the component, `dataset::Figure` what it shows.
- Cost if wrong: 63 KB of text in the crate's archive that an application with its own catalog never compiles, and one more file to copy when the pin of the standard moves.

### 9.6 What people copy (FORMA-626)

**D63. The starter and the two examples are a page and a script, and the build is silent about them (FORMA-626).** Whoever starts, copies one of the three. So they are written as the guides say, and nothing in them does by hand what a package does.

- **The page has what the server draws and sends no line of itself.** Its form is plain HTML with a button that is sent disabled, and the script, an entry with `ssr: false`, enables it. None of the three has an island, because only the agent's surface is live.
- **The early warning of the build for agent UI code begins at 99.5 % of the limit**, 68,157 of 68,500 bytes, and at the same share of a limit that an application sets. It began at nine tenths, 61,650, and then at 98 %, 67,130 (FORMA-626). The page of the guides has about 66,300 by itself, and with a question, a table and a tool of the page, each as the guides teach it, more than 67,130: the warning named nothing that its author could change. So no page that the guides teach is warned of, and `scripts/agent-ui-guide-pages.test.mjs` builds the seven of them and holds that (FORMA-654). Every other metric warns from nine tenths on, and no limit moved.
- **With a model, the board draws with both catalogs** (D59). The board itself stays the store's, and a model answers under the question, bound to figures and tables that the application placed. It is told no cell. What is pressed on the board does not reach the model. The answer to one question leaves the page when the next is asked, so it never stands under a question that it does not answer, also when the model fails.
- Cost if wrong: a route hears of its limit 343 bytes before it, and not 6,850.

**D65. The guides are in `docs/agent-ui`, and every block of code in them is held by a test (FORMA-529).** The five READMEs were right, tested, and 3,170 lines: too long for somebody who comes for the first time. The guides take what the READMEs teach, in the order in which a person needs it, and the website imports them at a commit. A guide that shows what does not work is worse than none, so nothing in one is only written.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **The guides are files of this repository**, `docs/agent-ui/*.md`, each a page that the site can import: one title, two levels below it, a language on every fence, no HTML, relative links | Here the packages are, so here a test can compile and run what a guide shows. A guide changes in the pull request that changes what it describes | To write them in the site's repository: nothing there builds the packages |
| **Who holds a block is decided by its language**, in one table, `HELD_BY` of `scripts/agent-ui-guides.mjs`. A writer adds a guide as a file, and no machinery | Four writers follow the first. A fence in a language that the table does not have fails the test, with the place to say who runs it | A list of blocks beside each guide: a second thing to keep |
| **`ts` and `tsx` are compiled against the built packages**, with the settings of the starter's own `tsconfig.json`, and resolved as an application resolves them. The first line of a block names its file, and blocks of one name are one file | A guide grows a script from its first lines to a whole one, and a reader sees where each piece goes. What a package exports is tested with it, and not its source | Aliases to the source, as the README tests of the packages have them: a wrong `exports` map would pass |
| **`rust` stands word for word in a module of `crates/forma-a2ui/tests/guides/`**, where it is compiled, and where tests run it against a built page. The module is formatted as the starter is, so a guide shows the lines that `cargo fmt` leaves in an application. What a guide leaves out of the middle of a function fails a test | A guide can show five lines of a function and a test still runs the whole. Whoever pastes the blocks in does not miss a line between two of them. This is how the README of `forma-ag-ui` was held, and how the page that took its place is (D72) | A doctest over the file: each block needs hidden lines, which the site would show. Modules generated from the blocks: each block would have to be whole items, with every `use` |
| **`bash` is run and `diff` is applied by `e2e/agent-ui/guides.test.mjs`**, in a folder outside of the repository. A change of the quickstart is a diff, and the test makes it in the one file that has its lines, which the guide has to name | What a guide shows is what is done. After each change the test finds in the page what the guide says that one sees |
| **A block that no test can run says why in its fence** (`not-run="..."`), and the test has the list, such as the clone of the repository, for which the tree under test stands in | A clone with its install and its build is minutes and a gigabyte in every run | To leave such a block unfenced, so that nothing counts it |
| **Numbers of a guide come from the test that holds them**: the bytes of the quickstart's page from its own size report, within a fortieth, and what a request to a model carries, within a tenth. The sentences that a person reads are the ones that the built `tellPerson` writes | A number without a test ages in silence | |
| **Until the first release a person takes the starter out of a clone with `e2e/agent-ui/take-starter.mjs`**, which is `takeStarter` of the starter's own test with a folder that the person names. FORMA-537 removes it | The quickstart's lines are then the ones that CI runs | Lines of shell in the guide that do the same by hand: fifteen of them, and nobody tests them |

- Cost if wrong: a guide and its module are two texts, and a change to one fails the test until the other follows. That is the price of blocks that are shorter than what compiles.

### 9.7 The tools of a page come with the first call (FORMA-637)

**D66. What reads and runs the calls of a page's tools is a file of its own, which a page loads when the first call of a stream arrives. The stream waits for it there.** A page with `conversation`, `askPerson` and one tool of its own had 69,850 bytes of agent UI code with 6,000 characters of an application's own, and the build stops at 68,500. It has 67,825 now. Most visits never see a call of a tool.

| Question | Decided |
|---|---|
| What is in the first load? | What a page needs before a call has come: the family that a client is given, with its name, its events and its first state; `selectToolCalls`, which shows the calls that a conversation holds, also those that a snapshot or an earlier visit brought; and of the registry its tools, the remembered scopes, the answers that wait and the calls that are answered. `register` says a name that is taken and a missing `consent` at once |
| What comes later? | `tool-events.ts`, which reads the start, the arguments, the end and the result of a call into the conversation and says which calls wait for the page; `tool-calls.ts`, which checks a call against `parameters`, asks the person, runs the tool, answers and keeps the record; and `parameters.ts` |
| When is the file asked for? | When the first event of a tool call arrives, whoever's tool it is: a family says so through `EventFamily.load`, and the client waits for what that gives before it reads the event. Once in a page. A call that is run by hand before that, such as one that a conversation held from an earlier visit, asks for it too |
| Why does the stream wait? | The ticket asked only for the registry, and named 4,200 bytes for it. Measured, the registry with `parameters.ts` was 1,886 of the 3,430 that a page with a tool carried. The rest read the events, and a page with a tool was still over the limit without the registry. What reads an event has to be there when the event is read, in its order. The wait is the time of one request, once in a visit, and the call that caused it cannot be run before the file is there in any case |
| What is said to the registry before the file is there? | It counts as if the file had been there. A call that was run by hand runs once. `closeConsent()` that is said while it waits, which a request that goes out says too, turns it down for good if it has to ask. `sent` answers it, and it never runs, nor is it answered a second time when the file then does not come. `grant` and `withdraw` hold. `results()` and `records()` have nothing of it yet, and `definitions()` has every tool |
| The file does not come: an old page after a new deployment, or no network | The browser says so, or ten seconds pass (`TOOLS_PATIENCE`). A run that waits settles as `rejected` with the kind `internal`, and `reportError` hears why. A conversation gives `failed`, and `tellPerson` says "The assistant could not finish. Look at the page before you try again.", with the button that loads the page again, and without a network without it: the agent got the request, and may have done it before it called the tool. So it does for every run that is `rejected` after its answer began. Only `http` and `network` as the kind of a failure say that the agent did not get it, and that is what `tellPerson` goes by. They say it of the last request alone. After a round of the page's tools that is the one which carried the results, and the agent got the person's words with the one before: it may have acted on them. So the outcome of such a request has `afterTool`, and `tellPerson` says the same sentence for it in place of every one that asks for the same again or says that nothing was done (FORMA-656): after a failure of any kind with any code, such as results that are more than a request may carry, after `busy`, with or without a time to wait, after a refusal, after `NOT_FINISHED`, and after `TOOL_ROUNDS`, which has no result at all. It names the sentences that hold whatever ran before, `cut`, `asked`, `signedOut`, `stale`, `spent` and `unreadable`, and not those that do not, so that one which is added later is safe until somebody has thought of it. A `tell` of an application's own reads the mark. The few requests that the client itself refuses to send, each a mistake of the page, read the same: to look at the page does no harm there, and to ask twice may. A call that was run by hand is answered as failed, "the page could not load what runs its tools", and `reportError` hears why. The next call asks for the file again, and a file that comes late is still taken. Nobody waits without an end: `stop()` ends a run that waits |
| `parameters` that cannot be checked | `register` throws where the file is there. That is at once in a build for development: the condition `development` resolves the package to `development.ts`, whose `createToolRegistry` has the file from the start. In a production build the first call of such a tool is answered as failed, `reportError` hears the keyword once, and the tool never runs. A flag in the source would not do: a bundler keeps a file that two sides import as a file that every page loads at once, also where one side's use is removed |
| A test | The unit tests of `@getforma/ag-ui` start with the file loaded (`tests/tool-calls.ts`). `tests/tools/late-file.test.ts` starts from modules of its own and decides when it comes |

- **The file imports nothing.** As in D57 and D60: what it uses of the page is one list of 16 things, which `take` of `families/tools.ts` hands to it, and a test holds that the file stands alone and that the page is one file beside it.
- **One cell belongs to the page**, the third (rule 6 of section 1): what `families/tools.ts` has of the file. An `import()` answers a turn later also for a file that is there, and a stream cannot wait a turn at every call.
- **`selectToolCalls` stays in the first load**, with what reads the arguments of a call: 224 bytes gzip. A conversation can hold calls that no event of this page brought, and a selector cannot wait for a file.
- **What every client pays**: about 55 bytes gzip for the wait, whether or not a family has a file. The page that names only `text()`, `steps()` and `activities()` stays under its line of 9,900, with 9,898 after FORMA-645.

| Page, gzip, built by `@getforma/build` with `codeSplitting` | Before | Now, with FORMA-645 and FORMA-639 |
|---|---|---|
| The README's conversation in one call, without a tool | 66,310 | 66,468 |
| The same with `pageTools` and one tool | 69,740, and the build stops | 67,740 |
| The same with 6,000 characters of an application's own | 69,850, and the build stops | 67,825 |
| What the tools add to that page | 3,430 | 1,272: the family about 720, `selectPendingToolCalls` 50, the registry 450, `pageTools` 50 |
| The page of the ceiling, with every family | 66,485 | 64,409 |
| The file that comes with the first call | | 7,474 bytes, 3,597 gzip |

- **Not reached:** the build warned from 67,130 bytes when this was written, and the page with a tool and 6,000 characters was 695 over that. It warns from 68,157 since FORMA-654 (D63). What the tools add was to be under 900, and is 1,272. The 372 between are `selectToolCalls` with the reader of arguments (224), the four things of `messages.ts` that the file is handed (about 90), and what the registry does for a call that is run by hand before the file is there.
- **Cost if wrong:** a stream that stops for one request at the first call of a visit, and a run that fails where a call was answered as failed before, when the file does not come. Taking it back is the import in `families/tools.ts`: with a static import of `tool-calls.ts` a page has everything from the start, and `load` gives nothing.

### 9.8 A page that draws again says why (FORMA-639)

**D67. A page that does not keep what a server drew tells the developer why, in a build for development, and takes the server's time zone where it names none.** A page refused a frame when the two sides did not say the same, drew the screen itself, and what was typed before the scripts came was lost. Nothing said so. The starter's README had an address that did exactly this, `localhost` beside `127.0.0.1`, and three reviews did not see it.

| Question | Decided |
|---|---|
| Who hears it, and where? | The developer, in one `console.warn` for each frame that was refused, which begins `[forma]` as core's do. `Served.why` has the same sentences, and the inspector shows them at the surface, whose components it counts as built anew |
| What does it say? | What happened, then what to do, and no name that only this package knows. For `settings`: each setting that differs, with both values, and where each side sets it. For `html`: what core found where it expected something else, by the code and the words of core's own error, which is heard through core's `onError` while the nodes are taken, and the two usual reasons. One sentence for each other refusal |
| A surface that was taken over, and has to be drawn again later | The same one warning, and `Served.why` without a `refusal`: a script of the page changed the HTML, or a component of the application's own failed, and core let go of the tree ([SSR.md](SSR.md) 4.3). It names the surface, which core's own error does not, and points to that error for what was found |
| How is it kept out of a production page? | `adopt/why.ts` has every word, and `adopt/surfaces.ts` names it only where `process.env.NODE_ENV` is not `production`: the flag at the site, in the shape that a bundler folds while it parses, as the three other places of this package that speak to a developer have it. A production bundle has none of the words, and `packages/a2ui/e2e/drawn-again.spec.ts` reads one. A twin of the entry under the condition `development`, as `@getforma/ag-ui` has one for D66, would cost every production page the code that hands the details over |
| The time zone | A page that names none takes the one in the block, before it compares: it is written into the environment of the processor, which every surface shares, so a surface that comes later has it too. A time zone that only the page names is no difference either. Both name one and they differ: `settings`, as before. 12 bytes gzip |
| The label | Left out, as the one of the two that costs more: 46 bytes gzip, where both were to be under 80 and the time zone is 12, and `./conversation` has 23 bytes left of its allowance. A page of `conversation` has the server's one label from the place already. What is left is a server with `Options::label_of` and a page without `labelOf`: the page still writes the one label over the server's. To keep the server's there, `conversation` has to tell the takeover which label its script named and which one the place brought |
| The list of media origins | Stays a comparison. It says where a page may load from, so each side says it |

- Cost if wrong: a warning that a developer did not ask for, in development alone. For the time zone: a page that relied on showing dates as written while its server named a zone now shows them in that zone.

### 9.9 A page of another release (FORMA-651)

**D68. A conversation refuses a page that has one of its catalogs in another version, before `reply` is called.** A tab stays open over a release. Its page named the Basic Catalog, which both sides have, and the application's own catalog in the version before. So the request was taken, `reply` ran and may have written to a database, and only its `show` found that the page could not draw the screen. The person read to try again, and the database had it twice.

| Question | Decided |
|---|---|
| Who refuses? | `Conversations::run`, after `PageRequest::read` and before anything of the thread is touched: HTTP 422 with `A2UI_CATALOG_MISMATCH`, which the page reads as "This page is out of date.". `Conversation::failed` hears the same code, with the version that the page has and the ids that the server draws with, and no other word of the page. A version of more than 16 characters is "another version": the page writes it, at any length. It holds for every way a page asks, the replay and the screen of a page that opens included |
| What is the name of a catalog? | Its id without its version: the last part of the address that reads `v1`, or `v1_0` as upstream writes it. `name_of` in `capabilities.rs` reads it, as `versionOf` in `build/published.ts` does for the build, which gives a changed catalog its next id by the same part. An id without such a part has no other version |
| Which page is refused? | One that names a catalog with the name of one that the server draws with, and no id of that name that the server has. A page that does not name the catalog at all is taken, because it may have been built without it. A server that has both versions serves each page with its own |
| What does it cost? | One pass over the list of the page for each catalog of the server. The list is as long as a request lets it be, and this runs before the run, so nothing in it is compared with the rest of it |
| Why not in `ServedCatalogs::agree`? | That is the negotiation of the standard, whose line upstream's suites draw: a page and a server with one catalog in common go on. A handler that reads `PageRequest` by hand decides itself what it draws for such a page. The conversation calls `reply` for the application, so it is the one that has to know before |

- Cost if wrong: a page that named an older version of a catalog beside the current one of another, and whose screens never used the first, is asked to load again where it worked before.

### 9.10 The language of the page (FORMA-652)

**D69. A page in another language gives its words once, as one file of JSON that the page and the server read.** `renderSurfaces`, `hydrateSurfaces` and `renderInterrupts` took `messages`, and `conversation` had no way to hand them on. So a page of `conversation` in Spanish had English sentences in its forms.

| Question | Decided |
|---|---|
| Where are the words given? | `messages` of `conversation`, which hands them to what draws the surfaces, and `Conversation.messages`, which `askPerson` draws its forms with unless it is given its own. 16 bytes gzip for `./conversation` |
| What is the list? | `packages/a2ui/messages.json`: every name of `renderer/messages.ts` with its English sentence, those of the forms from `approvals/response-schema.ts`, and under `icons` every icon of the Basic Catalog with what it says in a button without words. It is a file of the package that an application copies and translates, and no entry of the exports map: a page imports its own words, and the English ones are in the code. A test holds it to the tables and to the catalog, name for name and in their order, so a sentence that is added without its line fails. It names no language: who copies it and leaves such a line would have every word marked as English for a screen reader. The application adds `lang` where its words are not in the language of the page |
| What does the server take? | The same file, as text: `Options::messages`, and `Views::messages` below it. A server writes two of the sentences itself, `email` and `unchecked`, both by its own evaluation of a rule, and puts the application's words in their place where the page does: after the rule is judged, by the English sentence. Every other name is the page's alone, and the server does not look at it. A file that is no JSON object, or has no text under one of the two names, stops the start (`StartError::Messages`) |
| The two sides have other words | No setting of the block says so. The page finds another text than it draws in a surface that shows one of the two sentences, and draws that surface again: the refusal `html`. In a build for development its warning names the two options that have to be one file. A surface that shows neither sentence is kept, which a comparison of the two lists would not allow |
| A name that is left out | English, marked `lang="en"` as before. In a build for development `conversation` warns once, with the names. An icon without a word is one too, `icons.add`, from the names that the catalogs of the page can draw, and `icons` stands for all of them. A production page has no word of that warning |
| The words of `tellPerson`, `askPerson` and `askYesOrNo` | Stay arguments of those functions. They are the application's own sentences about its own page, `wait` is a function, and none of them reaches a server. The data catalog takes its `words` where it is made |
| Plural forms and numbers | As before: the two sentences with a number have it in braces, and the standard's `pluralize` asks `Intl.PluralRules`. Nothing was added |

- Cost if wrong: a list that is a file beside the code can fall behind it. The test that compares them is the guard, and it runs with the unit tests of the package.

### 9.11 A surface on paper, and the colours of a component of the application (FORMA-654)

**D70. On paper a surface is dark on white whatever the page is, and a surface sets seven names that a component of the application reads.** `basic.css` had no rule for print: a dark page printed dark, a list that scrolls printed what was in view, and a button printed as if one could press it. And a view of the application could not use what the surface had worked out, such as the colour of the words on the accent, because the names were private.

| Question | Decided |
|---|---|
| Which colours on paper? | A fixed palette in `@media print`, set on the private names where they are resolved: white, black, two greys and one dark red. No name of the page is read there, the `--a2ui-color-*` ones included: a colour that was chosen for a screen, and a dark scheme above all, is not chosen for paper, and a printer leaves fills out. The accent is black, so nothing rests on a fill. `data.css` does the same for its own names |
| What is whole? | A Row, a List in either direction, the row of tabs, a block of code and a long text in a field have no end that is out of sight: what stood beside the rest goes to the next line. A field whose handle a person moved has a height of its own on the element, which no rule without `!important` takes back (D34). So on paper its label is a flex box in a column and the basis of the field is its content, which counts before a height. The label of the frame is a line of it and sticks to nothing. A Card, a picture and a heading stay on one sheet where they fit. A table has its headings as a group that a browser repeats on each sheet, and no row is cut in two |
| What is not there? | What only a press makes sense of: a Button, the tabs that are not open, the field that filters a choice with the count under it, the player of a sound, whose description stays, and the button for more rows of a table. A film stays for its picture, with the controls that the browser draws into it, which the guide says under what does not work yet. What a person entered or chose is there: a field, a ticked box, a chosen option, a slider. The open tab is the heading of what stands under it |
| A link with its address | No component of the package draws a link: a Text shows one as its words, and no address is in the page (D60). So the rule, `a[href^="http"]::after`, is for a link that a view of the application draws on a surface. An address of the page itself or of a mail is not repeated |
| A dialog that is open | Prints as it stands on the screen. The renderer places it with styles of its own on the element, which a sheet without `!important` does not move (D34). The guide says so under what does not work yet |
| Which names does a surface set? | Seven, in the same block that resolves the private ones: `--a2ui-text`, `--a2ui-text-quiet`, `--a2ui-accent`, `--a2ui-on-accent`, `--a2ui-line`, `--a2ui-surface` and `--a2ui-error`. Each is one `var()` of a private name, so it holds for a light and a dark page, under `.a2ui-light` and `.a2ui-dark`, and on paper. A Card sets `--a2ui-surface` and `--a2ui-text` again for what stands in it. No rule of the sheet reads one, so nothing that a surface shows has changed, and the pictures of the gallery are what they were. They are no `--a2ui-color-*`: those are what a page gives, and these are what a surface gives back |
| `<progress>` and `<meter>` | The JSX types of `@getforma/core` have `value` and `max` for a progress, and the six attributes of a meter. Nothing else changed: the compiler takes both, a server writes the attribute, and for these two elements the attribute is the value in all three engines, since they have no state of their own beside it as a field has. A test in each engine holds that |

- Cost if wrong: an application that wants its own colours on paper writes a rule in no layer for print, as it does for the screen. A view that paints a fill with `--a2ui-accent` under words in `--a2ui-on-accent` prints white on nothing where a printer leaves fills out: such a view says `print-color-adjust: exact`.

### 9.12 A README is the page of a package (FORMA-529)

**D71. The README of a package says what it is and where to go, in under 150 lines, and everything else has one place in the guides.** The three READMEs of the packages had 1,620 lines, and were the only documentation there was. Now the guides teach, so a README answers whoever finds the package on npm: what it is and is not, the smallest thing that works, a table of what it exports with the guide for each part, and what stands before the first release.

| Question | Decided |
|---|---|
| Where did the rest go? | A sentence that a guide has went. What was true, needed and in no guide went into the guide where a person looks for it: the layers of a stylesheet beside Tailwind and every class into the guide on the look, the object that a table is placed as into the one on tables, the archives for an application of one's own into the quickstart. What is for a page without `conversation` is one page, `docs/agent-ui/by-hand-page.md`: a reference, each part with a script that a test runs |
| Is the page for work by hand a growing example? | No. Each script is a file that stands alone or imports another by its name, so the test of the guides compiles all of them together against the built packages. What the long README gave as lines to put in place of others is a file now: `reload.ts` is a function that the page calls, and the question that holds back a press is in `page.ts` from the start |
| What holds a README? | Its shape, in `scripts/agent-ui-guides.test.mjs`: the five parts in their order, a row for every entry of `exports`, every link to its file and heading, and to a section that names the thing of the row. A row that says all there is has no link. For `@getforma/a2ui` a row for every member of `ConversationOptions` and of `Conversation`, read from the source, so an option that is added fails the test until it has a row |
| The tests that ran a README | They run what they ran, where it stands now. A test whose example left the documentation went with it only where another test holds the behaviour. The test of a whole page under a scripted agent and the stage for a browser are shown by no page any more, and no other test holds them: they are files of `packages/a2ui/tests/testing/examples`, kept with `.txt` after their names so that no runner takes one for a test of its own |
| What is a code, for the page of troubleshooting? | What the sources say as one: a word in capitals that a crate says as a text, outside of a comment and of the generated names of events; `code: '...'` in the source of a package, and the `FORMA_E_` codes that the takeover explains; every entry of the five tables of the inspector; and the codes of the build that its code for catalogs says, that `forma-a2ui` names, or that another guide names. Each has one row, and no row has a code that none of these has |
| Whose words does a row have? | The inspector's, word for word, for every code that the inspector explains. A test compares them, so the page and the panel cannot come to say two things of one code |
| Where is a code of the build explained? | In the catalogue of the compiler, `packages/compiler/docs/subset.md`, and nowhere else. The README of `@getforma/build` lists the codes that its own sources name, and that list and the page of troubleshooting lead there. The catalogue speaks of a page. What the author of a view does instead is in the row of troubleshooting, which says that it counts there |
| Sorted how? | By where a person meets a code: the build, the start of the server, the takeover, a refusal, a run that ends with an error, the log, a report, a warning. One row for each code, in the first place where it is met |

- Cost if wrong: the page for work by hand is long, about 700 lines, because its scripts are whole. Were it split, the scripts that import `page.ts` would have to stand beside it.

### 9.13 The README of a crate, and an agent by hand (FORMA-529)

**D72. The README of a crate is the page of that crate, and what is built without `Conversation` is one page of reference (FORMA-529).** The READMEs of `forma-a2ui` and `forma-ag-ui` were 975 and 737 lines, and the only documentation there was. Now the guides teach (D65), and the documentation in the code has every item with its cases. A README says in a minute what the crate is, whether it is for the reader, and where to go.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **A README has five parts and fewer than 150 lines**: what the crate is and is not, the smallest program whole with what one sees of it, a table of every feature and name with the guide that has it, what to do before the first release, and the license with the security address | Whoever finds the crate on crates.io reads one screen. A test holds the length, that every feature of the manifest has its row, that the compiler finds every name of the table in the crate by its whole path, and that every example is named | A README that repeats a guide: two texts to keep true |
| **The program of a README is the first doctest of the crate's documentation**, and stands word for word in `tests/readme.rs` of the crate, which compiles it and holds what the README says that one sees: the events that the route answers with, and the two messages that the program prints | docs.rs shows the documentation of `lib.rs` first, and crates.io the README. So both begin with the same program, and it cannot stop compiling in either | `#![doc = include_str!("../README.md")]`: the links of a README are relative and lead nowhere on docs.rs, and the crate's own first page with its links to items would go |
| **The doctest is wrapped in hidden lines that ask for its feature** | `cargo test --workspace` compiles the doctests of a crate without features, and the programs need `axum` and `basic` | A doctest on a module that the feature brings: docs.rs would not show it first |
| **What a README taught is in the guide that teaches it. What is for an agent without `Conversation`, or around one, is `docs/agent-ui/by-hand-server.md`**: the endpoint and its run, what counts of a request, an approval, the record, a lost connection, the state, a job, a run without the endpoint, a surface in a run, what a page holds and which catalogs it has, a press, a model, the first HTML. Each part has the code that runs. Tables of cases that the documentation of an item has are not repeated | One place for each thing. The documentation of `Turn`, `Setup`, `Thread`, `AuditEvent`, `PageSurfaces` and the kit had the cases already, item by item | A page for each crate: a handler that draws uses both in one function |
| **That page is longer than a guide may be** | It is a reference of thirteen parts, and half of it is code that a test runs. Nobody reads it from its first line to its last | To cut a part that the READMEs had and that no item documents, such as what a second tab does to a state that the page sends |
| **What the page shows of `forma-ag-ui` alone stands in a test of that crate**, `tests/by_hand/main.rs`, formatted as the modules of the guides. `guide!` of `crates/forma-a2ui/tests/guides/main.rs` names it as a second file, and the three rules of that harness hold for both | The tests of each crate run what the page shows of it, as they did for the README. `forma-a2ui` needs no dependency for the other crate's example | To move those lines into the module of the guides: `forma-ag-ui` would not run its own examples any more |

- Cost if wrong: a reader who wants every case in one file finds them in the documentation of the items, which nothing is published of before the first release. Until then it is `cargo doc` in a clone, and the page says so.

### 9.14 What a press reads is decided when it is offered (FORMA-646)

**D73. What an entry of a press reads is decided from the whole surface when the action is offered, and a thread keeps one letter of it.** Six readers of the whole branch found that the rule of a press (`Turn::asked`, AS-29) held for the Basic Catalog alone, and that an offer kept the pointer of every list around its component, so that one answer of a model made a thread keep several hundred times its size. Both are one repair: the surface is read once where it is at hand, and the thread keeps the answer and not the reason.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **An offer keeps one letter for each entry of its context**, in the order of the names of the entries: `.` for nothing to say, `a` for an entry that reads `/app` in any way, `w` for one that reads a member of the data which a component outside of the Basic Catalog and Forma Data is bound to, `u` where nobody can say. No pointer of a list is kept and no path of another component. An offer without letters, of an older release or of a build without a conversation, tells what is written out and no binding | A thread is read and saved with every request, so what it keeps of one answer has to be of the size of the answer. 40 lists in each other's rows and 1,000 buttons were 40 MB of pointers, and are 162,996 bytes now ([SECURITY.md](SECURITY.md), section 6). And the surface is there when the action is offered, but not when it is pressed: what stands on it by then may be another screen | To bound the length of a pointer and keep it: the thread still keeps a reason that it does not need, and the next rule would add another. To keep a map from the name of an entry to its mark: the name is the model's and may be long, and is in the context already |
| **Of a list only the member of the data that holds it is looked at**: the first name of its pointer, of at most 64 bytes, and of at most 8 lists for one component. Past that a path from a row reads what nobody can say | Whether a path leads into `/app` is decided by its first name, and a component of the application writes into a member. So nothing longer is needed, and the walk over a surface keeps a few short names for each component where it kept whole pointers | To follow a pointer to its end: it says no more, and it is what grew |
| **What a component of the application's own catalog writes is the application's**, on a surface that a model wrote and on the application's own screen. An entry that reads the member where a setting of such a component is bound is named. The member is the first name of the path, so a model that binds the component to `/ui/selected` has everything under `/ui` named | A view writes with `set` into the path that the model bound a setting to: the key of the row that was pressed, or what a person typed. A catalog cannot say yet which of the two a setting is. The key of a row is a record, so in doubt it is not told. 16 of 16 recorded answers with the workshop's table bound the context of its action to the path of `selected`, as the generated instructions tell a model to | A mark on a setting in `defineComponent` that says that a person types into it: it is the next step, and changes the catalog's format. To compare whole paths: two paths that differ only in the place of a row would have to count as one, and a component that is bound to an object writes below it |
| **What such a component wrote is the application's for as long as the surface is up**, and not only while the component stands there. With the offers of a surface a thread keeps the members that one was ever bound to, and whether a function may have written anywhere. It is read each time when the surface is offered, and also before a part of an answer that is still being written takes a component from its place, also one that an earlier run left there when it never wrote the surface to its end. It goes when the surface is removed. On the application's own screen the members count as placed by the application, which outlives that too. Where nobody can say what stood on a surface, every binding is named: one of an older release, and one whose offers went with those of 64 others, on a page that has a catalog of the application's | An answer on a screen that is up changes components and sends no data that it does not change. So the key of the row that a person pressed stays in the page's data when the table gives way to a text, or is bound to another path, and the next press on a button told it. A person uses the page while an answer is written, so what a refused answer put there for a moment counts too | To look only at what stands on the surface when it is offered: it is what was found. To have the page drop what nothing is bound to any more: the data is the surface's, and a later answer may bind to it. One flag for a surface, after which all of it is in doubt: every form beside a table would be named |
| **A function is of the Basic Catalog by the catalog that its call runs in**, which the call names, or which is the surface's. In a text it is that of the `formatString` around it. A function of another catalog is not known, whatever its name | An application's catalog may have a `formatNumber` of its own, which reads what it likes. The rule went by the name alone | To trust a catalog that gives its function such a name: nobody who writes a catalog knows that the name carries a promise |
| **A call of a function that is not of the Basic Catalog, anywhere in an action of a surface, puts every binding of that surface in doubt** | A function may write into the data while an action runs (`FunctionContext.data.set`), at any path, with arguments that the model chose. So a button that copies a record into a path of the model's, and a second one that is bound to that path, handed the model the record. No function of the Basic Catalog writes | To follow what the function is given: its arguments are worked out in the page. To name only the paths that are written out in the call: a function writes where its code says |
| **An entry that is named only because the page may show an older screen is told so**: `It also brought "x" from a page that may show an older screen, so you are not told it. Ask the person to send it again.` | The words for the application's data were untrue there: it was what the person typed into the model's own form, in a tab that missed a run of another. A model that is told so can ask, and the second press is told, because the first brought the page the last run | To drop "from the application's data" from the one sentence: the model would still not know that sending again helps |
| **A surface of the screen that a thread showed without a record of what was placed has none of its fields told, for good**: a thread of a release before the record, and a record that cannot be read. A record that has to go while its surface still offers something says from then on that nothing of the surface is the person's. Those of surfaces that offer nothing go first | The record begins empty, and a member that held a record before it began would count as a field, while a page may still show the record there. A surface that offers nothing cannot be pressed | To begin every such surface afresh: it is what was found. To keep every record: a thread has as many surfaces as its screen ever made |
| **The key of a column that a person sorted by is told**, with whether the largest comes first, where the model bound the two settings of the `Table` of Forma Data outside of `/app` | It is a name that the application gave the column, as the heading is that a model is told when it draws. It is no value of a row, and a model that is to answer a sort has to know which column | To count Forma Data among the catalogs of an application: its table writes nothing else, and its rows say themselves how they stand |

The whole rule, entry by entry of what a context can hold. Each row is tried by a test, in `crates/forma-a2ui/tests/turn.rs` (T), `src/conversation/press.rs` (P) or `src/conversation/reads.rs` (R).

| An entry of the context | On a surface that a model wrote | On the application's own screen | Tried by |
|---|---|---|---|
| Written out, with no binding and no call, at any depth | Told, whatever page brings it | Named | T "a_press_tells_a_model_what_the_model_wrote_and_what_was_typed_and_names_what_reads_the_applications_data", "on_the_applications_own_screen_a_model_is_told_what_was_typed_into_a_field_that_was_always_empty_and_nothing_else" |
| A text with `${…}` outside of a call | Told as it is written: no page reads it as a template | Named | T, the same, `no_template` |
| A binding to `/app` or below, to the whole data, or from the top without a first slash into `app` | Named | Named | T, the same; R "a_path_is_in_the_applications_data_by_where_it_ends_up_and_in_doubt_it_is" |
| A binding from a row of a list that `/app` holds, or of a list in such a row | Named | Named | T, the same, `row` and `nested` |
| A binding from a row when the component stands in more than 8 lists, or in a list whose member has a name of more than 64 bytes | Named | Named | R "a_component_in_the_rows_of_more_lists_than_are_named_reads_from_a_row_what_nobody_can_say"; T "a_thread_keeps_of_an_answer_with_long_lists_and_many_buttons_what_it_kept_before_and_one_letter_for_an_entry" |
| A path that cannot be read, with a bad escape or a key of a prototype, and a path that is no text | Named | Named | R "a_path_is_in_the_applications_data_by_where_it_ends_up_and_in_doubt_it_is", "what_reads_the_applications_data_is_found_at_any_depth_and_what_cannot_be_read_counts" |
| An object or a list with one of these in it | Named as a whole | Named | T, the first, `in_a_list_in_an_object` |
| A call of a function of the Basic Catalog whose arguments read one of these, also in a call in a call and in a text | Named | Named | T, the first, `in_a_call`, `in_a_call_in_a_call`, `in_a_text`, `in_a_call_in_a_text` |
| A `formatString` whose text is only known in the page, or cannot be read here | Named | Named | T, the first, the four `a_template_…` |
| A call of a function of another catalog, also under a name that the Basic Catalog has | Named | Named | R "a_function_is_of_the_basic_catalog_by_the_catalog_that_its_call_runs_in_and_not_by_its_name"; P "a_function_of_another_catalog_in_an_action_puts_every_binding_of_the_surface_in_doubt" |
| A binding to the model's own data, or to a path that a field of the Basic Catalog writes: a text, a choice, a date. Also in a call of the Basic Catalog, in a text, in an object, and from a row of the model's own list | Told on a page that has the thread's last run. On another page named as what an older screen may have brought, and told when it is sent again | As the row after the next | T "a_form_of_a_models_own_is_told_as_a_person_filled_it_in_with_and_without_a_component_of_the_application_beside_it", "what_was_typed_into_a_models_form_on_a_page_that_missed_a_run_is_named_as_such_and_told_when_it_is_sent_again", "a_page_with_an_older_screen_of_a_model_tells_what_the_model_wrote_out_and_names_the_rest" |
| A binding into a member of the data that a component of another catalog than the Basic Catalog and Forma Data is bound to, also when a field of the Basic Catalog writes there too | Named | Named | T "a_component_of_the_applications_catalog_that_writes_the_key_of_a_row_hands_a_model_no_record", "beside_a_component_of_the_applications_catalog_a_model_is_told_what_was_typed_into_its_own_fields_and_nothing_that_the_component_may_write", "on_the_applications_own_screen_what_a_component_of_its_own_catalog_writes_is_named_and_what_a_field_of_the_basic_catalog_holds_is_told" |
| A binding, and nothing else, to a whole member of the data where the screen wrote `""` and never anything else, which brings a text, the one that the page returned from there where it returns its data | As two rows above | Told | T "on_the_applications_own_screen_a_model_is_told_what_was_typed_into_a_field_that_was_always_empty_and_nothing_else", "a_document_brings_empty_fields_and_what_is_typed_into_one_is_told", "a_button_that_the_screen_binds_anew_tells_what_stands_in_the_field_and_not_what_an_older_page_brings"; P "a_field_of_the_screen_is_a_binding_to_a_whole_member_where_the_screen_placed_nothing" |
| The same where the screen ever placed something, also after it took the surface away and made it again, where it did not write the member, or where what comes is a list, a number or a yes or no | As three rows above | Named | T "on_the_applications_own_screen_an_option_that_was_picked_is_named_and_so_is_a_field_that_it_did_not_write", "a_surface_that_the_screen_takes_away_and_makes_again_keeps_what_it_once_placed" |
| The same after the component went, was bound elsewhere, or is drawn no more, as long as the surface is up, also when it was there only while an answer was written or an earlier run left the surface half written, and after a restart | Named | Named, also after the screen took the surface away and made it again | T "what_a_component_of_the_application_wrote_is_named_after_the_model_took_the_component_away_or_bound_it_anew", "what_a_component_of_the_application_wrote_while_an_answer_was_written_is_named_when_the_repair_has_none", "what_a_component_of_the_application_wrote_on_a_surface_that_was_left_half_written_is_named_when_it_goes", "on_the_applications_own_screen_what_a_component_of_its_own_wrote_is_named_when_a_field_stands_there_later"; `src/agui.rs` "a_component_that_goes_while_the_surface_is_written_is_read_before_it_goes", "a_component_that_an_earlier_run_left_on_a_half_surface_is_read_before_it_goes", "a_half_surface_that_a_full_run_goes_back_to_is_still_a_half_one", "a_surface_is_read_so_often_while_it_is_written_and_past_that_anything_may_be_written", "what_was_written_on_a_surface_stays_known_until_the_surface_is_removed"; R "what_was_written_on_a_surface_before_marks_an_entry_and_is_kept_within_bounds" |
| Any binding on a surface of an older release, or whose offers went with those of 64 others, once a model draws on it again, where the page has a catalog of the application's | Named | As the row for a surface that the thread showed before it kept a record | T "on_a_surface_of_an_older_release_nobody_can_say_what_a_component_wrote_that_has_gone_since"; `src/agui.rs` "what_was_written_on_a_surface_stays_known_until_the_surface_is_removed" |
| Any binding on a surface where an action calls a function of another catalog, or called one since the surface is up | Named | Named | P "a_function_of_another_catalog_in_an_action_puts_every_binding_of_the_surface_in_doubt", "on_a_screen_that_once_called_a_function_of_its_own_catalog_nothing_is_the_persons_for_good"; R "a_call_that_may_write_is_found_in_an_action_at_any_depth_and_in_a_text", "a_surface_is_read_for_what_a_component_of_another_catalog_is_bound_to_and_for_a_call_in_an_action" |
| The key of a column that a person sorted a `Table` of Forma Data by, and whether the largest comes first | Told, where the settings are bound outside of `/app` | The key is told as a text in a field is, and the yes or no is named | P "the_key_of_a_column_that_a_person_sorted_by_is_told_and_no_value_of_a_row" |
| Any binding of an offer that was kept without letters | Named | Named | P "an_offer_that_was_kept_without_letters_tells_what_is_written_out_and_no_binding"; T "a_thread_that_an_older_release_stored_is_read_drawn_on_pressed_and_saved_and_tells_nothing_that_it_cannot_judge" |
| Any entry on a surface that both the screen and a model wrote, and on a surface of the screen that the thread showed before it kept a record | Named | Named | T "nothing_is_told_of_a_surface_that_both_the_screen_and_a_model_wrote", "a_thread_without_a_record_of_what_was_placed_tells_no_field_of_a_surface_that_it_showed_before", and where the document of a page is the first that this release writes "a_document_that_is_written_first_keeps_that_nobody_knows_what_an_older_release_placed"; P "a_record_of_what_was_placed_is_bounded_and_past_its_bounds_nothing_is_the_persons" |
| An entry that two offers of one component have under one name | What the stricter of the two gives | The same | P "a_press_that_fits_two_offers_is_told_only_what_both_of_them_let_be_told" |
| `userMessage`, the id of the component and the time | Never in the sentence | Never in the sentence | T "the_sentence_of_a_press_has_nothing_of_its_user_message_whatever_that_reads" |
| The name of the action and of an entry | In quotes, with what would end the line or the quotes as escapes | The same | P "a_sentence_ends_no_line_and_is_bounded_in_what_it_tells_and_in_what_it_names" |
| A rule in `@checks` of the component that was pressed, whatever it reads | Not in the sentence. That the press came says that the rule held | The same | T "a_rule_of_a_button_that_reads_a_record_says_whether_it_holds_by_the_press_and_nothing_more" |

- Cost if wrong: an application whose own catalog has its fields finds that a model is not told what a person typed into them, and says it to the model itself with a `Message::User`, as it says everything else that it wants a model to know. A model that puts a field of the Basic Catalog into the same member of the data as a component of the application's is not told that field either, also after the component went, until the surface is removed. An answer that sends more than some 300 components again one by one, on a surface where a component of the application's stands, has every binding named from then on. All of these are words that a model does not get, and none is a record that it does.
- What a model does learn of a record is one yes or no for a press. A button with a rule in `@checks` that reads `/app`, such as `regex` on a cell, can be pressed only while the rule holds, so its press says that it does. An entry that is named says that its binding stood for something, because the page leaves out one that did not. To leave out the name of such a button does not close it: where it is the only button, the press says the same. Each error that the page reports is such a yes or no too, and without a press, because whether there is one can depend on the data. A `Conversation` tells no model of it, and `PageRequest::errors` says so to a server by hand ([SECURITY.md](SECURITY.md), section 10). An application that may not tell even that answers a press of such a button by its rules, and asks no model.
- What remains the application's: a component that it writes by hand and that writes into a path which no setting is bound to, a component or a function of its own that it has put in place of one of the Basic Catalog, under that catalog's id, and a surface that its screen took away and makes again after the thread has had 64 others, whose record of what was placed is gone by then.

### 9.16 A page that opens, and the talk in one call (FORMA-661, FORMA-657)

**D76. Both requests of a page that opens wait in one loop.**

| Decided | Why | Weighed and not taken |
|---|---|---|
| The request for the thread and the one for the screen are asked again after `THREAD_BUSY`, `TOO_MANY_RUNS` and `TOO_MANY_REQUESTS`: after 200 ms, twice as long each time, at most 5 seconds, without an end while the other run is open. The time goes on growing from the first request to the second | The second met another tab's run as easily as the first, and the page gave up at once. One count for both keeps a page that has waited long from beginning to ask quickly again | A count for each of the two: another number, and more requests against the same limit |
| A longer `Retry-After` counts, up to 30 seconds | To ask before that is refused again. A person should not sit before a page for the hour that a proxy may name | |
| After `THREAD_CHANGED` the page begins again with the thread, and the fifth time it is `behind`. A wait for a run in between does not begin that count anew | What it has is older than the thread. A store that always says so would otherwise be asked for ever. None of these tries takes anything from the ledger of an application (D80) | To ask for the screen alone: the words of the other run would be right, and nothing says so by the protocol |
| A refusal of one of the two with a status from 400 to 499 changes nothing for the bridge, which sees by the request that it was one of these. No surface is in doubt, and none is reported as not whole. What was entered waits for a request of the person, and no field hears anything | Nothing was done on the server or on the page. In doubt, the next paint made the field anew in which a person was typing, and now that can be seconds later | To tell the bridge of a run that finished: the end of a run reports every component that did not come, so each try added a report for the agent. The rule for every other failed request ([BRIDGE.md](BRIDGE.md), 2.7) stays, also for a 5xx, which a proxy may give after the server has worked |
| What a person entered comes back whole, whatever its kind. A check box and a radio button are kept by `checked`, every other field by its value, in the order in which the person entered them last. Of a group of radio buttons only the last one chosen is kept. Each hears `input` and then `change`, as from a hand that has left it. A text or a date in which the person is hears `input` alone, and so does a slider that a mouse, a pen or a finger holds: the renderer marks it with `data-held` from `pointerdown` to `pointerup` or `pointercancel`, or to a key or the end of the focus where the page never hears the hand let go. None of it after a refusal with an HTTP status, which paints nothing. After every other end all of it, also where the client stopped in the middle of an answer that it could not read: what came before that is painted. A field that asks for something else by now, or cannot hold the entry, keeps what the agent gave | The form was half the person's and half the agent's: a tick and a choice did not come back, and a slider came back without its mark, so its wrong number went with the next press and nothing said so. By the order, who chose Bus, Train and Bus again has Bus. And who went from Bus to Train has nothing chosen when the answer takes Train away, and not Bus, which they took back. An application that saves at a `change` would save at every try of a page that waits, and the page would move by itself. A day in a field for times is nobody's | To set the data by the path of the field: what a component does with an entry, and when it marks it, is its own. To send no `change` to a slider that has the focus and is not held: a key has moved it by a whole step, and the mark that stood there was gone. To ask for `:active`: a finger that moves does not give it, so its slider was judged while it was held. One `batch` around all of it: once a try enters nothing and a group has one entry, nothing is read out again that stayed as it was |
| While the page opens, whatever a person asks for is `waiting` too, and the sentence of `waiting` is true of every cause: "One moment. This page is not ready yet." `busy` is for a page that has opened | "The assistant is still working." was said also where the server had too many requests and no run was open. And two sentences took turns in one place while nothing changed | A sentence for each cause: a person can do nothing else with one than with another |
| What the page tells of its own requests has their `result`. What a person asked for has none, and only that is brought into view | One sentence for both, and the page may not move by itself while it opens. Who pressed has to see what became of it | |

**D77. `behind` and `missing` keep their sentence and their button whatever code stands beside them**, but for the codes that lead somewhere else: signed out, `stale`, `spent`, `unreadable` and `tooMuch`. A code says why one request failed, and the person sits before a page that is not whole. A sentence of the application's own for a code still goes first. `missing` has the rule too: a surface that was refused and a thread that changed gave the same dead end.

**D78. `showTalk` is a function of its own, for elements of the page's own, with a line of 450 bytes beside the allowance of `./conversation`.**

| Decided | Why | Weighed and not taken |
|---|---|---|
| `said`, `working` and `form`, each may be left out, and a function that ends it, as `askPerson` has | Thirty lines that the starter, both examples and the guides had, each of which was wrong once in a review | A component that draws the markup too: the look is the page's. An element or a class of a line as an argument: the line is an `li` or a `p` by what holds it, its class is the role, and the lines of an application's own are ten lines in the guide. 450 bytes have no room for it |
| A message without a text has no line | One in which the agent only calls a tool of the page left an empty one, which a list numbers | |
| The sentence follows the state of the store, so it goes while a tool of the page runs and is said again with its results | The store is all that this function has to go by, and the place has a mark for the whole request | One sentence for the whole request: the conversation would have to tell its subscribers when that begins and ends, which every page would carry |
| The gate measures `./conversation` without it (`APART` in `scripts/agent-ui-size.mjs`), and the size test of the entry holds that a page which does not name it has nothing of it, and that one which does has under 450 bytes more | The allowance says what a page with a conversation pays. 19 bytes of it were left | To raise the allowance by 450: room that any other function could take |
| All that the store hears in one stretch is one drawing, in a microtask after it. The first drawing and the one at the end are made at once (FORMA-536) | A drawing looks at every message, so one for each event took the messages times the events: about 35 s for 15,000 and 9,900, and 3 s now. An answer that comes piece by piece makes the same changes in the page as before, and one that comes whole is one change for a screen reader and not one for each piece. 12 bytes | A drawing for each frame: a hidden tab has none, and what an answer said would not be there when `say` is done |
| It picks the messages itself, by their role, and a test holds that they are those of `selectMessages` | That function keeps what each message was and whether it is open, for a page that asks for it. This page does not, and it was 50 bytes | |
| The sentence is the name `working` of `messages.json`, in a constant by itself. It has no mark of its language, as the sentences of `tellPerson` have none | A page that does not call it does not carry the word. The element is the page's | The mark that the renderer writes: 27 bytes, over the line |

**D79. `conversation` hands its options on as they came**, to the engine, the client and the renderer. An option that one of them takes has its name there too. To name each one again was the same list three times, and bytes that the allowance does not have.

| Of | Passed on, though `ConversationOptions` does not name it |
|---|---|
| `MessageProcessor` | `locale`, `now`, `validation` |
| `createAgUiClient` | `middleware`, `store`. `families` is always the conversation's own |
| `renderSurfaces` | `fallbacks`, `idPrefix`, `verbatim` |

These work and are not promised: TypeScript refuses them where the options are written, and no guide names them. An option that two sides share has to mean the same on both. A test holds both lists, so a new option of a part is a choice, and not wired by its name alone.

- Cost if wrong: an application with another look writes its own lines, which the guide shows. For D76, a person waits up to 5 seconds longer than they had to. What is entered again is kept by its field, so it goes with a surface that is made anew: the next paint after a run that failed does that ([BRIDGE.md](BRIDGE.md), 2.7), and what a person entered while that paint was on its way is lost, as it was before. Whatever listens to `change` in the place runs again after each answer, for each field that the person used meanwhile, and once more where the answer had put another value there (D93).

### 9.17 Who pays for a request that is refused, what a run keeps, and a test page that keeps what a page keeps (FORMA-664, FORMA-666)

**D80. The ledger is asked at the one moment when a run is about to be opened.** `RunBudget::allow` was asked while a request was read, "when everything else has passed". Whoever stands on the endpoint refuses after that: a `Conversation` a thread of somebody else, a thread that no server made, a state that cannot be read, a page without a catalog in common and a page of another release. Each such request took one from the ledger and started no run, and a tab that stayed open over a release paid with every press.

| Question | Decided |
|---|---|
| Where is it asked? | In `RunRequest::respond`, which `respond_as` and the two of `ThreadRequest` end in, after every refusal and before anything is saved. The trait, the code `BUDGET_SPENT` and its status 429 are as they were |
| What takes one? | The table in the documentation of `RunBudget` has every way a request can end, and `crates/forma-ag-ui/tests/ledger.rs` holds each row with a ledger that counts. Nothing is taken by a page that is loaded, by a request that is refused before the ledger is asked and by open questions that are asked once more. A run takes one however it ends |
| A page that opens | Its request for the thread opens no run. Its request for the screen is a run that asks no model: it calls `screen`, as `serve` does for nothing, and no `reply`. So a `Conversation` opens it with `RunRequest::without_budget`. It took one for each load, five on a store that conflicts (D76), and a person with nothing left had a page that is `behind` |
| Can work be had for nothing by saying so? | What the request calls itself does not count, but what the server made of it: no new words, no press, also none that was refused, no answer, also none that came before, and no result of a tool. One with any of them is asked for, also when it asks for the screen too. The rate, the open runs and the save are as for any run, and the response counts as an open run until its last event is handed over |
| Weighed and not taken | To ask the ledger what kind of request it is, with a third argument of `allow`: every application would have to know that a page which opens is one. To send the screen with the thread, with no second request: the screen may read a database, and the answer to the request for the thread runs nothing of the application's |
| The thread cannot be saved after the yes | The request has taken one, and nothing gives it back. That is a press or a sentence, never a page that opens. A way back would be a second call into the application at the moment when its store has just failed |
| The page leaves before its run has begun | While the ledger is asked, its question is dropped, and a ledger that takes before it answers has taken one. After the yes, while the thread is saved, one is taken and the work is not called. Nothing gives it back |
| What a handler does before `respond` | It is done before the ledger is asked, also for a person who has nothing left. So what costs something belongs into the work. A `Conversation` only reads the state and the request there |
| Two requests at one moment with one run left | Both are asked. That one of them hears yes is the ledger's to hold, by taking and answering in one step |
| A ledger that does not answer | It is asked in the future of the request, and not in the task that saves: when the connection goes, the question goes with it, and the thread is free |

- Cost if wrong: an application that counted requests in `allow`, and not runs, counts fewer. One whose handler pays for something before `respond` pays for it also when the ledger then says no.

**D81. A run keeps a bounded value under one name.** `Run::keep` had no cap, so one later field of what a conversation keeps could grow a thread without end, and a thread is read and saved with every request.

| Question | Decided |
|---|---|
| How much? | 400,000 values, counted as a state counts them, and 4,194,304 bytes of JSON, nested no deeper than 64 levels: four states in values, and as many bytes as a thread keeps of messages. Each name has the cap for itself. The names are the application's own, so their number is |
| What is kept today at the most? | Under `forma.a2ui`, the offers: 208,007 bytes and 14,010 values for an answer with 1,000 buttons of two entries each in 40 lists, 5 % and 4 % of the cap, and 626,008 bytes and 42,010 values for 3,000 buttons, which is more than a third of what one answer can hold. Under `forma.conversation.placed` 433,217 bytes and 32,065 values at its own bounds of 64 surfaces with 100 names of 64 bytes, 10 % and 8 %. The sizes of the offers were measured on 2027-01-01, and a test holds that they stay under a tenth of the cap, and under a sixth with 3,000 buttons. Those of the record at its bounds are held as they stand here (M-201). The other two names are a few bytes. One offered action with two entries is 208 bytes, so a name holds some 20,000 of them |
| What happens past it? | The run ends. Its sink takes nothing more (`ThreadSinkError::KeptTooLarge`, with the name), and the page hears `RUN_ERROR` with the code `KEPT_TOO_LARGE`. A conversation says `REPLY_FAILED` to `Conversation::failed`, with the name |
| What does the thread have then? | Nothing of the run. It is as the run found it when it opened: with what the page brought and the answers that it took (D83), as a run that was cut, or as `Run::save_state` saved it last. So the next request of a page is sent the thread, and page and thread are one again |
| Why not keep the rest of the run? | What a run keeps belongs together: the offers of a surface with the surface. A thread with the one and not the other would refuse a press on what its page shows |
| `Thread::keep` | Has no cap. It is for a handler that has the thread and saves it itself |

- Cost if wrong: a thread whose offers have reached the cap ends each run that would add to them, until a surface is removed. That takes some 20,000 buttons on the surfaces of one thread.

**D82. The test page of the crate does with a thread that is said again what the page's bridge does.** `SurfacePage` emptied every surface when a `MESSAGES_SNAPSHOT` named activities. The bridge leaves a surface alone whose activity says what it said, with what a person typed into it ([BRIDGE.md](BRIDGE.md) 2.3 and 2.5). So a test of an agent with two tabs saw a field empty that a person still has.

| Question | Decided |
|---|---|
| The rule | The bridge's, from `follow`, `draw`, `paint`, `heirsIn` and `inherit` of `packages/a2ui/src/bridge/index.ts`: an activity that is gone takes its surfaces with it, one that is new or says something else is drawn from its start, and one that says the same is left alone. A full paint that only says again what its activity said is decided for each surface: one that is there and is the activity's own stays, and the others are made anew. Of two activities that make one surface the later one of the conversation has it |
| How are the two held together? | By one file of steps, `packages/a2ui/tests/fixtures/second-tab.json`: the test page in `crates/forma-a2ui/tests/testing.rs`, and the bridge with a client, the surfaces and a keyboard in `packages/a2ui/e2e/second-tab.spec.ts`, in three engines |
| A page that is loaded again | `SurfacePage::reload` is a new page and has nothing that anybody typed, as before. A page that stays open sends the request for its thread with `run` |
| What else differed, and is the bridge's now | A snapshot of the messages that carries an activity of any kind names them all. A full paint without messages, and one of another kind of activity, takes the surfaces of its activity away. A snapshot with `replace: false` changes nothing of an activity that is there. A surface belongs to the activity that drew it last, and a message of another activity for it fails the test. A change that creates a surface of another activity takes it over with a full paint |
| A page that opens | `SurfacePage::open` begins again after `THREAD_CHANGED`, and gives up the fifth time, as the page does (D76). It does not wait in between |
| The surfaces that a request names | As the bridge names them since D86: those that had a full paint and no run since that broke off, the one that the person used first, and then the last that was painted. Of one paint or one change each surface has the place of its first creation. `packages/a2ui/tests/fixtures/named-surfaces.json` holds the two to one order. Two things are left out, which cost a page only bytes: the test page names a surface also past 200 messages or 50,000 values, and nothing after a replay that the server refused |
| What still differs: an activity of another kind | The page's store keeps it, and the test page does not. So `replace: false` on its id draws a surface in the test page and nothing on a page. And one that turns into a surface keeps its place in the conversation on a page, and goes to the end in the test page, so another activity can have a surface that both make |
| Who meets that? | Only an agent written by hand. This crate gives each surface an activity of its own, and its activities are of no other kind |

- Cost if wrong: a test that relied on a field being empty after another tab's run finds what a person has there.

**D83. An answer to a question is taken when its run begins, also when that run fails before anything was shown.** A newcomer found that a run which fails before `show` saved anything has taken the answer all the same. It stays so. The server cannot know whether the application had done its deed by then, and a yes that is taken twice may order twice. So the question is closed with the request, the page sends the answer again where it did not hear of the run, and `Turn::answers` gives it again, with the question as the server kept it and so with an id that is used once on a thread. That id is what an application keeps with its deed, to look at its own record first. To take the answer only when `show` has saved would leave a question open that an order has already gone out for.

Only a page that still has the answer sends it again. A person who says yes and then closes or reloads the page before the run begins leaves a thread that has taken the answer, a deed that is not done and no open question, and nobody sends the answer again. So an agent that finds its deed undone asks anew, with a new id.

- Cost if wrong: an application that does its deed on `turn.input.answers()` alone, and fails before `show`, never does it. `Turn::answers` is what the guides teach. And one that only waits for the answer to come again never does the deed of a person who reloaded the page in that moment.

### 9.18 When a field is held against a person (FORMA-672)

**D84. The five fields of the Basic Catalog are marked by one rule: when a person was in them and left them wrong.** A ChoicePicker, a CheckBox and a Slider were marked as soon as a rule failed, so whoever opened a form read mistakes before they had done anything. And a form that the agent empties after it was sent was marked in every field that a person had used.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **The sentence stands under the field from the start as a hint. The mark and the reading out come when the person leaves the field wrong, or chooses something that fails** | A hint says what is wanted, and a mark says that somebody made a mistake | The mark from the start, because a box that nobody ticked looks like one that somebody unticked: the hint says the same and blames nobody |
| **To pass through is enough in a ChoicePicker, a CheckBox and a Slider. In a TextField and a DateTimeInput a person has typed something** | The first three are answered by leaving them as they are, and nothing else would ever say so. Who tabs over a text to read the form first has not answered, and a browser fills such a field in later | One answer for all five: either a box that was left is never marked, or a name is asked for with an alarm while the person looks around |
| **A choice is judged at once, a slider when the hand lets go and at each key** | A choice is whole. That the hand let go is the `pointerup` as well as the `change`, which WebKit does not send under a finger. A screen reader chooses without the focus, and Safari gives no focus to what the mouse presses, so to wait for the focus to go is to wait forever | To wait until the focus has left the group: another behaviour in Safari than elsewhere |
| **Another value of the agent's takes back that a person was there**, and the same value again does not. The state `stage` says with one number what the person did and which value it is about: the renderer counts the values of a field that has rules (`@value` in `renderer/compiled.ts`), and a handler writes the value and the stage in one `batch` | An empty text looks the same whoever wrote it, and the mark never comes and goes in between | A flag while a person's value is written: 46 bytes more for a second field on the same data, and a member of `WritableBinding` that everybody sees. To compare with the value that they left: one that comes, goes and comes back is the agent's |
| **A press on an option does not leave the field**, though it takes the focus away for as long as the button is down. Who is in the field gets the focus at once on the option that they press, so the field is left when they go, also if they let go beside it. A slider needs the press for itself, and there what the press takes away is not held against them. A press on the legend, or on the sentence under the field, leaves it as one outside does | Else a person who goes from the filter to an option with the mouse is told of a mistake in the middle of it | To wait for some time after the focus has gone. To forget at each press that they were there: who then went on without choosing was told nothing |
| **The server writes no mark.** `wrong`, `problem`, `advice` and `quiet` are `inPage` in all five. Since D89 it writes what the checks say of an empty field, and no other sentence under a field | One source for both sides, and a server knows nothing of the person | |

- It costs 35 bytes gzip of the page with every component. The five fields share one rule and one piece of markup for their sentences (`basic/notes.ts`), and a check that only speaks in a build for development, whether a value fits its type, is no longer made in a page.
- The forms for an agent's questions keep their own rule: nothing is wrong before the press that sends, and then each field with something wrong is marked, also one that nobody touched. A field with options holds `""` from the start, which no option is called: so it is not empty, and the mark comes with the rule that fails.
- Cost if wrong: an agent that counted on the alarm in an untouched box sees a hint there. The button with a rule still takes no press and says why. And a component in the place of a Slider, a CheckBox or a ChoicePicker that is given as `{ later }` has to have the four functions too, or nothing stands under it. Of two fields on the same data, what a person enters in one is for the other a value that came, so the other is not marked until they are in it again. A text that the application makes empty after the person wrote it, as one that trims spaces does, is its value too.

### 9.19 What the review before the release changed (FORMA-536)

**D85. What a server holds for one owner, and what a build takes from a package, have a bound that does not depend on how the request or the package calls itself.**

| Decided | Why | Weighed and not taken |
|---|---|---|
| **Every response counts as an open run until its last event is handed to the connection.** Before, only one that cost no budget did | A run that ended leaves its events in the response until the page reads them. What is held is memory, and it is the same whoever paid for it | A bound in bytes for each owner: a second count beside the one that is there. To give up a response that nobody reads for some time: a page on a bad line would lose its answer |
| **A page waits one second for its turn to be drawn, once more where another tab saved the thread in between, and one owner has one turn at a time** | Four turns that everybody shares were one queue. With 60 loads of a screen of 9,000 rows in it, a page that takes half a millisecond waited for 0.9 s in a release build | The wait alone: then the pages of everybody else leave without their surfaces for as long as one person loads. A queue for each owner: a map that has to be swept, where 64 places by a hash do |
| **A request that ends with no words of the person asks nothing** (`TrustedInput::question`). Before, it was the last sentence of the history, if nothing was said after that | A sentence is acted on once for each time that a person says it. A page that sends it again after a failed run still asks it again | To leave it, and have each agent look at `is_question_new` |
| **A build takes from a package what is the package's**, and for a style sheet files of packages in the `node_modules` of the application, installed or linked (AS-30) | What a package names in data is published, and nobody reads it. A package with a script can do more, but a build that publishes by a list must not be the easy way. A theme that imports the tokens of a workspace by their name built with 3.2, and its link is mostly the work of the application. It can also be that of an installed package, whose dependency `file:../../src` npm links. So a linked folder has to have a `package.json`, and the application is not in it | The whole `node_modules` as the bound for a catalog too: a package has no reason to publish another's files as its own. For a sheet, installed packages alone: that stopped such a theme, and the person could do nothing in their own files about it |
| **Which package a file is of is judged by its name in a `node_modules` above the sheet, before links are followed**, and under Plug'n'Play by Yarn itself. A linked folder that has the folder where the build runs in it, or that of an entry, is the application or is above it | npm, pnpm, its store for a whole computer and Yarn keep the same package in four places, and only the name is the same in all. An alias in the `imports` or `browser` field of a package is not that name, so it stops where the place of the file does not show a package: a linked one, and some installed ones. A build in a repository can run above the application | The place of the real file: in two of the four layouts nothing shows that two packages belong together. To pass over each `node_modules` that the sheet is not in: with Yarn's `nodeLinker: pnpm` a sheet is in `node_modules/.store/<id>/package/`. To take a linked folder without a `package.json`: nothing tells it from the source of the application |
| **Tailwind's own tool follows the imports of its input by itself**, and the build does not walk them | A sheet that it reads may load a script, so a bound on its imports would hold nobody | To bundle the input once more only to look at its imports |
| **The crates have no layer that checks the host name** | Which names are a server's is known to the application alone, and often its proxy does this already. The guide has the few lines | A setting beside `origin`: two places that say who the server is |

- Cost if wrong: a person with four tabs on a line so slow that all four responses are still on their way is told to wait at the fifth request. And two owners of one place draw one after the other.

### 9.20 Every surface is sent what changed (FORMA-647, FORMA-678)

**D86. A page names every surface that it has as the thread has it, and a conversation sends each of them what changed.** Before, a request named one surface. With a list of a hundred rows beside a form, a press on the form sent the whole list again, 9,937 bytes, and a press on the list sent the form, 1,793.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **The other surfaces are a list of names, `others`, beside `surfaceId`** ([BRIDGE.md](BRIDGE.md) 4.1). At most 16, with 1,024 bytes together | A few bytes of each request. A page and a server of before go on as they did, because neither reads a member that it does not know | An object for each surface with a hash of what it shows: more bytes in each request, and the run that the page names says the same |
| **A name says that the page has the surface as the thread has it, and nothing of a state** | The first thought was that every surface which is not in doubt was drawn from the state at the end of the last run. That is not so: a tool can draw in the middle of a run, and an agent can save a state and leave a surface as it was. A server that built the old surface from that state would find no difference, and the old picture would stay for good. The log of an activity is the same on both sides in all of these cases, so the difference is taken from that | A second `shows` for each surface: megabytes in a request, for what the server has already |
| **The names count only where the state is the server's**, for a page that names the thread's last run. On a thread that has had no run yet they are read anywhere, and there is no surface for them | There the page says exactly which run it has. Where the page holds the state, an equal state is the only sign, and two tabs can have an equal state and other logs. Such a page is painted as before | To read them there too, for an agent that builds the old surface by hand |
| **An error of the engine that names its surface puts only that one in doubt** | One message that the page refuses would else cost the full paint of all the others. An error that names none, a cut, a failure and a patch that does not apply still put all of them in doubt | |
| **A thread keeps that the page of its last run was brought nothing** (`forma.conversation.behind`) | A tab that missed a run presses, the screen is too large, and the agent goes on. The run comes to its end, so the page names it, and it has the surfaces of before the run that it missed. One surface was wrong then before this, and all of them would be now | To end such a run with an error: the person would be told that the assistant could not answer, and not that the list is too large |
| **What was typed into a surface beside the one that was used is sent back once** | The thread has to have the picture of the page. When every other surface went whole, it got what was typed with that. Without it a person changes a name in the form, takes a place in the list and loads the page again, and reads the old name | To write it into the log of the thread without an event: then page and thread would hold different messages. To do it for the surface that was used too: what a person ticks there while the agent answers would be taken back. D92 does that one without an event |
| **A page that lacks the last run is told of each removal that the thread still has**, the last 32 | A tab that missed a removal, in a run that said no words, kept the surface for as long as nobody spoke, once another page had said that it has everything | To tell only a page that names such a surface: an older page names one, and one in doubt none |
| **A surface belongs to the activity that painted it**, also for a paint that only says its activity again (FORMA-678) | The bridge kept what stood there, and so the data of another activity under the components of this one | |

- Cost if wrong: a page that is taken to have a surface as the thread has it, and has another, shows a wrong picture of that one until the surface is next painted in full. `crates/forma-a2ui/tests/conversation.rs` has two tabs do anything by chance, and holds the page, the thread and the state to one picture.

### 9.21 Room on the page (FORMA-687)

**D87. A page carries what its own code reads, and a table that only a test reads is a second table.** After the review before the first release the heaviest page of the guides, with a question, a table and a tool, had 68,130 bytes of agent UI code of the 68,500 that it may have, and a build warns from 68,157. The two packages were read for what is said twice, for what no message and no catalog reaches, and for what only few pages need. This is what was found, and what each is worth.

| Found | Gzip | |
|---|---|---|
| **The two rows of the Basic Catalog's table that choose among the others**: `BasicComponent` by `component`, and `BasicFunctionCall` by `@call`. A page checks a component by the row of its type and a call by the row of its function, as it does for a catalog of an application, which has no such rows. So only tests read them, and every page with the Basic Catalog carried them | 203 on the page with both packages, 209 on the heaviest page of the guides | **Built.** `A2UI_BASIC_MEMBERS` is the page's table. `A2UI_BASIC_SCHEMA` is that with the two rows after it, in the same file, and no page names it. The generator has one setting for it, `apart` |
| **The sentence for an `@index` that has no row**, which the tree of a surface and a call that runs both said, too far apart on a page for a compressor to see that it is one | 72 before compression. 4 to 28 on a page of the guides | **Built**: `NO_ROW` of `engine/errors.ts` |
| **The 27 sentences of the forms for an agent's questions.** A page with `askPerson` loads the forms with its first question, and had their sentences from the start, because the table of every word held them (section 9.4) | 431 on a page with `askPerson`, and 429 of what `./conversation` adds. `./approvals` adds 30 more | **Built**: `QUESTIONS` of `approvals/response-schema.ts`. They come in the same file as the forms, with no request more. This takes back what section 9.4 had decided, that every word stays in one table. `renderer/messages.ts` keeps the names, for the type of an application's words and for the build that says which are left in English |
| **The checker**, which each of the two packages bundles (section 2) | 748 and 732. A page with both has it twice, and so the 93 bytes of `shared/json.ts` | No: D1. One copy needs a package that both import, or `@getforma/a2ui` to import `@getforma/ag-ui` |
| **The sentence about function calls between agent and renderer**, in the processor and in the bridge | About 70 | Not now: another ticket was changing the bridge |
| **`ComponentCommon` and `Surface`**, two rows of `A2UI_SCHEMA` that no page reads | About 45 | No: `A2UI_SCHEMA_ID` names the rows, so every generated catalog would have to be generated again |
| **`renderer/dialog.ts` as a file that comes with the first Modal that is drawn** | 1,160 | No, as in section 9.3: a press within the time of one request would open nothing |
| **What no test runs.** The unit tests run every statement of the engine and of `@getforma/ag-ui` but a few that stand in for a value that cannot be missing, and two that a message can still reach: a tree that is too deep beside a cycle that the settings allow, and a call that allows less depth than the surface has | Nothing | Nothing is taken out |

- **With the three that were built** the heaviest page of the guides has 67,486 bytes, 644 fewer than before.
- **The forms did not get smaller.** The ticket asked for 60 bytes of room in what `./approvals` adds. The forms say nothing twice that a compressor does not fold already: a helper for what they repeat three times made them 5 bytes larger.
- **A compressed size moves by more than a small change saves.** Taking the 72 bytes of the sentence out made the page with both packages 15 bytes larger, what `./approvals` adds 39 smaller and what `./conversation` adds 27 smaller, and nothing in those two entries had changed. So an allowance with less room than that passes or fails by what stands beside the entry. Only a change of some hundred bytes can be read off these figures.
- **Speed.** No statement that runs was changed: the rows of a table have other places, and a sentence is a constant.
- Cost if wrong: a test or a tool that checks any component of the Basic Catalog by one row has to name `A2UI_BASIC_SCHEMA`, and a page that named it would carry the two rows again. `scripts/agent-ui-codegen-a2ui.test.mjs` > "the rows that only choose among the Basic Catalog stand apart, and a page that checks each component by its own row does not carry them" holds that the page's files do not.

### 9.22 Whoever is sent to a sign-in on another host (FORMA-676)

**D88. After the error of a network the client asks the address once more, without the request and without following, and a redirect then is the reason.** A sign-in on a host of its own answers the agent's route with a redirect to another origin. A browser refuses that with the error of a network that fails, so the person read "The assistant did not get that. Try again." (FORMA-676)

| Decided | Why | Weighed and not taken |
|---|---|---|
| **The request goes out once and follows, as before. When no answer comes, a second one asks with `redirect: 'manual'`.** After an answer of the type `opaqueredirect` the failure, of the kind `network`, has the code `REDIRECTED`. Any other answer, or none, changes nothing | The type is the one sign of a redirect that a browser gives. No run takes place twice, whatever the route does before it redirects: one that starts the run and sends the page to its stream with a 303 starts it once. Only a request that failed costs a second one, so a route that has moved is asked once | To ask with `manual` first, and after a redirect send the same request again to follow it: a route that had started the run started it twice, and a service worker or an application's `fetch` that handles redirects itself lost a run that took place |
| **The second request is a POST with the same headers, and without a body** | It has to meet the same sign-in. One that stands on the POST route alone, as an extractor of Axum does, never sees a GET, and `forma-ag-ui` refuses another `Content-Type` before it asks who it is. Without a body there is no run: a run has a thread and an id, and `forma-ag-ui` answers 400 | GET or HEAD: no run on any server, and no sign-in on many. An agent that takes an empty body for a run would do one with nothing in it. It is no agent of the standard |
| **Nothing is added to any time.** The second request has what is left of `idleTimeoutMs` and `responseTimeoutMs`, is not sent after a stop, and its answer is not read | No answer has come, so there is no sign of life | |

- **What it cannot tell**: a route of the agent that has moved on the same origin, and where nothing answers at the new address, reads as signed out too. The page does not learn where a redirect leads.
- **An application's own `fetch`, or a service worker**, that follows by itself, makes a request of its own or throws for an answer that is not `ok` works as it did, and the person then reads "The assistant did not get that. Try again." for a redirect to another origin. `fetch(event.request)` hands it on.
- **Bytes**: 61 more, found in the client: a page with `text()`, `steps()` and `activities()` has 9,898 of its 9,900.
- Cost if wrong: one more request after a network that failed, which a limit on requests counts. Taking it back is the inside of one `catch` in `transport.ts`.

### 9.23 What the checks say of an empty field, in the first HTML (FORMA-681)

**D89. The first HTML has the sentence of the first check that fails under each empty field, and the page that takes it over finds the one that it would write, but where the value is late.** The hint of D84 came with the script, so a person without scripts did not read what a field asks for, and for everybody else the line came a moment later and moved what stands under it.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **A server writes it under every field that holds nothing, whatever the check looks at**: a value that is required, a pattern, a length, or something elsewhere in the data | For an empty field nobody has to know what a person did there: the hint is right from the start. And the server works the sentence out in any case, as it does for a Button | Only the sentence of a call of `required`, or of a check that has the field's own path as its condition. Both sides then need a second question about each check, which costs bytes in the page and has to be answered alike, and the hint of an address or of a pattern would still come late |
| **A field that holds something has no sentence until the page runs.** To hold nothing is `""`, an empty list, `false` or no value, and 0 is a number | The page judges such a value as if the person had left it: it marks the field and has the sentence read out | |
| **A value that is late counts as nothing until the page has it** ([SSR.md](SSR.md) section 3): what `formatDate` gives, or a function of an application's own. The sentence of a check that fails on something else is in the first HTML then. When the value comes, the page says it as of a value: it empties that line, writes the sentence in the line of an error and marks the field | Until then the field looks empty and both sides read it as empty. The sentence is true before and after, and only its line changes | No sentence under such a field. Both sides would have to tell a late value from none, and a person without scripts would not read what is true |
| **Of two checks the first that fails is said, on both sides.** One that only the page can work out is passed over by both | The page says one sentence, and the line must not change when the page takes over | |
| **A declaration says it as the first value of a function: `inPage(missing('value'))`** | The line changes when a person enters something, so it takes a function in any case, and what was absent was only its first value. Any catalog can say it for its own fields, under any name | A third rule beside `keyIn` and `when`: it could only say what stands there before a person does anything, and would then be wrong |
| **The page works the sentence out again while it takes over**, and does not believe the HTML | Core compares each text, and refuses a surface with another one. A page that took the sentence from the HTML would have no comparison left | |
| **`missing` names no object**: the generator refuses it, and `Views::new` too | Nobody could say when an object holds nothing, and the two sides must not answer that differently | To count an object without members as nothing, on both sides: code for a field that nobody has |

- The sentence stands in the line that is no live region, so nothing is read out when the page takes over, and `aria-describedby` names it already.
- Cost if wrong: where a check that only the page can work out comes first and fails too, its sentence takes the place of the one that was there, as on a Button ([SSR.md](SSR.md) section 3). And an empty field with a pattern now needs the file that reads one before the page takes over, as such a Button does: `hydrateWhenReady` waits for it, and `hydrateSurfaces` alone draws the surface again ([SSR.md](SSR.md) section 4.2).

### 9.24 What one side takes from the other (FORMA-689, FORMA-690, FORMA-691)

**D90. Whether an answer is a yes is one function, `Answer::is_yes`, and the record goes by it.** The standard has `resolved` say that a question was answered. Our pages send it for a yes alone, and another client may send its no so, with `{"approved": false}`. Two guides and two examples acted on any `resolved`, and an application copies them.

| Question | Decided |
|---|---|
| What is a yes? | `resolved` with a payload whose `approved` is `true`, or without a payload to a question without a schema |
| And without a payload to a question with a schema? | No yes. The page could not show what was asked for, and the person agreed to the message alone. The audit log called it `unjudged` before this, and an agent by hand did not act on it |
| A question with fields, and no `approved` among them? | `false`, because the crate does not know what the fields mean. What was entered is the yes: the agent reads it, and takes `cancelled`, and an `approved` that is anything but `true`, for a no first. So `"approved": "no"` is a no to a form as it is to a yes-or-no question |
| Why no second function for the no? | Nobody needs more than the line that looks for an `approved` that is not `true`, and two functions that are not each other's opposite are easily taken for that |

- Cost if wrong: an application whose approval has a schema that the forms cannot draw never gets a yes from our page, which offers "Approve" there. It leaves the schema out, or reads the status itself.

**D91. Over AG-UI a page that names no catalog is taken to have the server's default one, and no other.** [BRIDGE.md](BRIDGE.md) 3.3 said so, and the server drew with all of its catalogs. The official renderers refused what they did not have, and the person saw nothing.

| Question | Decided |
|---|---|
| Which is the default? | The first that the server was given: `Setup::catalogs`, or `ServedCatalogs::new` |
| Why in `PageRequest::read`, and not in `ServedCatalogs::agree`? | Upstream's suite has a case for the second: without capabilities every catalog of the agent is active (`test_absent_capabilities_activate_every_catalog`). That is the negotiation of an SDK, before a transport says anything. What a request of AG-UI without a word means is for the binding to say, and this is the binding |
| What does a screen do that needs another one? | What it does on any page that lacks it: nothing of it is sent, the run fails with `REPLY_FAILED`, and the log names the catalog. `showing.catalogs` says which are there, so a screen can draw without it |

- Cost if wrong: a page by hand that has both catalogs and never said so is not sent the second one any more. Our own page names its catalogs in every request.

**D92. What a page returned of the surface that the person used is noted in the thread with the screen that answers it, and no event says so.** D86 left that out, because an event would take back what the person enters while the agent answers. So with a name typed, changed and sent, a page that was loaded again showed the name from before the change.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **What is noted is what the page returned**, every member of it (`PageSurfaces::note_returned`) | The server's picture of the page is then the page, and everything after it is as it was. Nobody can tell what was typed from what a page only says | To note the members alone that the application never placed: a field that it fills in first, such as a name from its records, would be left out |
| **It goes in with the first `show` of the run, in front of the event for that surface and together with it** (`Run::note_activity`) | It is the page's word, also on what the application placed: `"items": ["Total: 0.00"]`. Only the screen that comes after it puts that right. Noted before the agent ran, it stayed in the thread when the run failed, or when its page left before the screen went out, and a page that was sent its thread showed it under the application's label | To note it first and take it back at the end of a run that showed nothing: a run that is dropped runs no code. To note it when the state is saved: the page can still leave between that and the event |
| **Nothing else that a request brings is of this kind.** The words of the person, the results of the page's tools and the answers go into the thread before the agent runs | They stand there as what the person or the page said, and no screen has a last word on them. They have to be there when the run fails: the sentence was said, and an answer counts once (D83) | |
| **The log of the page lacks them** | No page knows of it, and none has to | To keep what was typed beside the log: whoever sends the thread to a new page would have to put the two together, in the right order |
| **Only of a surface that the screen makes** | A page that missed a run and is sent its thread keeps what was typed since where the log is the same. Where it is not, the screen is painted with what the page returned. Nobody paints a surface that a model wrote | For those too: a form of a model would come back filled in, and a second tab would lose what was typed since its last request |

**A document brings none of it, and says so.** The page is drawn with nothing entered, so a name that was typed and sent stood nowhere on a page that was loaded again, unless words had been said on the thread. Worse, its first press returned the empty field, which the next paint wrote into the thread.

| Decided | Why | Weighed and not taken |
|---|---|---|
| **`data-more` also where something that was entered stands in the thread and not in the document** ([SSR.md](SSR.md) 4.4) | The page then asks for the thread and the screen, which is the way that has all the rest. Only of a surface that returns its data: of another one the thread has nothing that was typed | To draw the document with what was typed: the first HTML would show as the application's screen what a page once sent, and what a press tells a model counts on fields that a document leaves empty (AS-29) |
| **The thread notes the names of the members in which something was entered** ([BRIDGE.md](BRIDGE.md) 4.1), and only these are looked at | A field that the screen fills in from a row of a database stands otherwise in the thread as soon as somebody changes the row. Nobody typed that. Taken for typed, the older value would go before the newer one on the page that is loaded, and the next Save would write it back | To take every difference for something typed. To compare with the screen of the last run: the server has not got that, only what it sent |
| **A name stays while the request gives the member and the screen has it**, and goes when the agent forgets it. What was entered when a run began counts to its end | What a screen makes of a field does not say that nobody entered it. It may show a name without the space at its end. A run may show the form empty, or take it away, while it works. Where the last screen has the field empty, the document has it too, and says nothing of more | To drop the name where the screen shows something else than it was given: what was typed stood on the page and in the thread, and the next press from a document emptied it for good |
| **A page that only asks for its screen has in `showing.entered` what somebody entered, and no more** | The page returns every member, also those that the screen filled in when it was drawn before. A screen that takes what was entered first would keep the older row, where the thread is asked for because of words or of another field | To leave them out of every request: an agent reads the whole form in `turn.entered` |
| **`Entered::forget`** | When an agent has saved what was typed, the row is the record of it. Nothing tells the server that it was saved, so the agent says it, and the screen fills its fields from the row again | To draw the screen a second time in each run, with nothing entered, and to take what is the same for saved: every query of a screen would run twice as long as something stands in a field |
| **A page says of each surface that it has only what its document brought** (`fromDocument`, [BRIDGE.md](BRIDGE.md) 3.3), and the server then takes an untouched field for what the document brought. What was entered there before comes from the thread | The thread may not come, and the page is not shut for that (D55): its press acts on the thread. So does the first press of a page whose thread got something from another tab since it was loaded | To hold the press back until the thread has come: a person whose page cannot get it could do nothing more. To leave out what the page returned: what they typed there since would be lost. One word for the whole page, until the first surface came: a run that was cut after that had the next request empty the fields of the others for good |

- Cost if wrong: a run that fails before it shows anything leaves what was typed with the page alone, and a person who loads that page again types it once more. What was typed and is not forgotten goes before a row that somebody changes later, on every page that is loaded after that, and a Save there writes it over the row: an agent that saves to a row calls `forget`, and the guide says so beside the form. That also holds for a screen that shows the row whatever was entered: every page has the newer row, but a press on a page that has only its document gives the agent the row that the thread has. What is entered is noted for a whole member of the data. So with the fields in one object, `/who/name` and `/who/note`, a word typed into one holds the older row in the other: a first value that comes from a row that others change needs a member of its own, `/name`. The same happens with a row that changed between the document and the first press of a thread, or that another tab was shown since: what such a page returns differs from all that the server has, and is taken for typed. Each request from a document that returns something else than the thread has makes the screen twice. And who empties a field on a page that has only its document, and that came with the field empty, finds there again what they had sent before.

### 9.25 What a person reads and hears when something did not go through (FORMA-673, FORMA-679, FORMA-682, FORMA-686)

**D93. Whatever breaks off is told once, and what has not changed is not said again.**

| Decided | Why | Weighed and not taken |
|---|---|---|
| **The thread keeps the ids of what the agent said in a run that did not end in order**, in `forma-ag-ui`, where the end of a run is known, until one does (`TrustedInput::unfinished`). A `Conversation` names them as `messages` in `forma.conversation.not_finished`, beside `surfaces`, which is there also when it is empty. So the run that a page opens with tells it, or the next answer, and the run that tells it takes the mark away with its own end | After a reload half a sentence stood there, and nobody said that the rest is missing. A page of before reads `surfaces` alone. A run that is cut before it told keeps the mark and adds its own | A name under which `forma-a2ui` keeps it: it would have to be written when each run begins, which is one save more for each page that opens. The mark in the replay itself, which saves nothing and would say it at each load |
| **A page says nothing of it after a request with something of the person's broke off or failed**, until a run ends well. The person read that, or ended the answer themselves. The two requests of a page that opens do not count: what breaks off there is the page's own, and the half sentence is still news | Once is enough. The server cannot tell a page that was closed from one whose person pressed stop: the connection ends both ways | To compare the ids with what the page shows: a page that opens has them from its first request, and would have to be told apart |
| **A run names a message only to a page that has it**, or is sent it at the head of this response (`TrustedInput::page_has`). What it withheld a `Conversation` keeps with the thread, under a name of its own, for the next page that shows it. It is kept for as long as the thread has the message: 200 messages, 4 MiB, and no longer than the thread itself | A tab that was opened before the first words of a thread is never sent what another tab said. It read that an answer was not finished with nothing on it to see, and the tab that showed the half sentence was not told any more | To send such a tab the whole talk: another question than what it is told. To withhold them in `TrustedInput::unfinished` itself: an agent by hand whose pages do not send their messages would never hear of them |
| **On a second tab it is the same sentence**, "An earlier answer was not finished. Ask again if you still need it.", right after an answer to that tab which was whole | It is told once in a thread, and who reads it there may be the only one who ever does. The half answer stands on that tab too, or the tab is not told: of words. A surface that was taken away is told to whichever page runs next, because nothing of it stands anywhere | A sentence of its own where only `messages` came with the answer to a request of the person's: a second sentence for one code, in every translation. And "The assistant did not finish its last answer", which on a second tab reads as the answer that the person just had |
| **What was named is kept until an answer came to its end and no question is open**: over a question, over a request that the agent refused, and over one that was not taken, failed or broke off | The server names it once, and its mark goes with the run that named it, also when that run ends with a question or a refusal. Those are told first, and the next request emptied what was noted, so the half sentence stood there and nobody ever read why | To say it beside the question or the refusal: two things at once, of which one can wait. To keep it over those two alone: a page that heard of it, and then that another tab is busy, would lose it again |
| Where the agent had said nothing, nothing is said | A run that only draws the screen of a page that opens breaks off at each second reload, and would be told as an answer that is missing | |
| `pressRefused` is "The page was out of date. Look at it before you go on." | Another tab may have done it, and then it cannot be done once more | |
| After `THREAD_CHANGED` the sentence is that of `failed`, with the button | No run is open, and nothing was done. It read that the assistant is still answering | |
| A page that opens and waits after `TOO_MANY_REQUESTS` says "One moment. This page is not ready yet.", as it does while a run is open. There is no sentence for that wait alone | It names no run, so it is true of every wait, and the page asks again by itself whichever it is. Whoever acts and is refused with a time reads that time | One more sentence: a person can do nothing else with it |
| **The button that loads the page again comes with the event `online`** where only the missing network held it back, if the sentence still stands. A sentence that gets no button is not written again | The page said to load it again and gave no way to. What is written anew into an element with `role="status"` is read out again | |
| **A page that did not get its thread or its screen, or has a surface of the server that is not live, keeps that in mind until an answer came to its end.** When the sentence that there is no network goes, or the one that says how long to wait, it says again what it was told, `behind` or `missing`, with the button. Every other sentence stays, and while a request is on its way nothing is said. Where the network comes back during a request that then fails, the person reads that the assistant did not get it, without the button, and what the page lacks comes only after the next of those two sentences | A press without a network wrote over that sentence, and when the network was back the line was empty and the page still lacked the talk. Only those two go by themselves, because they are not true any more. Every other one is about what the person did last, and stands until they act. The page does not scroll to it: nobody has pressed anything | To write it over whatever stands there when the network is back: who has just read that an answer was lost would look for that sentence. To keep it after a whole answer: the person has gone on, and the sentence would come back for as long as the page is open |
| **Both loops of the guide for a page by hand ask for the screen again too**, and begin anew with the thread after `THREAD_CHANGED`, the fifth time not any more. They are 35 lines together. That the last answer was cut is read in `run`, right behind the request for the thread: both ask for the screen next, and the outcome is then that one's | The gap that D76 closed for `conversation`. What had to be told to the bridge after a refusal is not needed since then | A function of the package: under 40 lines each application can own them |
| **`showTalk` makes the list a live region, `role="log"`, 150 ms after the page has opened**, whatever is said meanwhile, unless it has a role. The markup has none | A list that is live when it is filled is read out whole at each load | `aria-live="off"` until then: 40 bytes more, to remember and bring back what stood there |
| **What a person entered stands again in the same turn in which an activity or the messages drew another value there**, and not only at the end of the run. Until it does, the two sentences of a field that are read out, `problem` and `advice`, stay as they are: a switch of the processor that only `conversation` turns (`HELD` of `engine/judged.ts`), read in `renderer/compiled.ts`, one place for every component with a rule of that name. It is turned only where there is an entry to put back: every field on the page hears it | The agent's value took the mark away and the entry brought it back, so a line that stood there before and after was read out twice, a second time as news of the page. The rules are judged by the data, so a field cannot simply keep its value. A rule of another field that reads the entry is covered too | To hold the lines until the run ends: what a person puts right meanwhile would be said late. One `batch` around the drawing and the entry: whether a field still takes an entry is known only once it is drawn. To write each line in a microtask: what a person does would no longer be judged at once |
| **An answer that breaks off after `beforeunload` or `pagehide` is told when the page is shown again, or after 5 seconds**, and the surfaces wait with it | Firefox and WebKit end a request as soon as the page is asked to leave, which is before `pagehide`, by as long as the next page needs. What was written then was read out from a page that goes. A link to a file that is saved asks the page to leave as well, and it stays. That a sentence goes, such as the one that the assistant works, is not held: nobody is told of it | To listen all the time: a browser may not keep a page in its memory that has a listener for `beforeunload`, so there is one only while a request is open |
| **A field gets its `type` before its value**: in `renderer/compiled.ts` what reads a rule with the name `type` hears of each new `value` too, and stands before it in the view | A browser refuses a value that is none for the type, so a date that became a time stood empty while the data had 09:30:00. Text, number, password and long text take any value or are other elements, and a tick is brought back after a change by `keepControls` | To write the value once more after the type: the browser complains of the first one on its console. To order the two in the one view: a server cannot draw a view that holds more than a setting there |

- **Measured** by the changes of every live line in Chromium, Firefox and WebKit, before and after, on the example with the subscriptions and on a form of the five fields: after a reload the talk is not said again, in Firefox and WebKit nothing is written into the page that goes, and a form that was filled in wrong while the agent worked says nothing twice. Not yet heard with a screen reader.
- **Bytes**: the heaviest page of the guides has 262 more, 67,846. `showTalk` stays under its 450.
- **Bytes** of what a look at the finished work changed, which is the question and the refusal, the tab without the half answer, the sentence after the network and the switch that is left alone: 53 on a page with `conversation`, and the heaviest page of the guides has 67,985.
- **Not solved**: who loads the page twice, one right after the other, may miss the sentence, because the run of the first page was told and nobody read it. To keep the mark until a page that was told sends its next request, the server has to know which run told it, and a page by hand names no run. Two open tabs, each told by the other's run, would read it after every answer.
- Cost if wrong: what a page says within 150 ms after it opened is not read out. Who ended an answer themselves and then loads the page again reads that it was not finished. A second tab whose own request failed is not told of an answer that broke off on the first one, if its next answer is the one that says it. After an answer that drew other values and then failed, what had gone with the request comes back at the end of the run, and its marks are read out once more. And an application's listener for `input` or `change` hears an entry again when the agent writes over it, not only after the answer.

## 10. Seams for tickets that own no module above

A ticket named as owner, or after "adds", in a module table plugs in there. The rest plug in here.

| Ticket | Plugs in at | Without touching |
|---|---|---|
| FORMA-468, FORMA-474, FORMA-481, FORMA-485, FORMA-493, FORMA-498, FORMA-499, FORMA-553 | Harnesses and lanes. They read [`profile.json`](profile.json), pass `ExecutionContext.validationConfig`, read the renderer through `describeView`, regenerate `generated/`, and build the page of section 9 as one bundle | Hand-written package sources |
| FORMA-515 | `evals/agent-ui/` (D53). Its recorder is the example `record_surfaces` of `forma-a2ui`, which writes a `Provider` and a `StreamingProvider` as an application does. `tests/agent_evals.rs` plays the recording through `ModelKit::draw` and `stream`, and reads each screen through `ssr::render`. It changed two files of the kit: `answer.rs` describes the place where JSON broke, and `rules.md` has two more rules | The loop, the validator, `ssr/` |
| FORMA-602 | `src/agent/`: the tool is flat (D58). `answer.rs` reads the arguments of a call and writes the messages of the standard; `tool.rs` has the two forms of the tool and both schemas; `reader.rs` follows the arguments where it followed the messages; `rules.md` has the two forms and the rule for deep settings. `Asked` gains the tool that was offered. `evals/agent-ui/` gains ten requests, the time until a valid screen, the comparison with the kit of before and the one of the two schemas | The loop of `draw` and `stream`, `settle.rs`, the validator, the page |
| FORMA-487, FORMA-488 | `define.ts`, `build/` and `renderer/compiled.ts` (D23) end in a `Catalog<ComponentImplementation>`: a table and an `impl` per component, and a `document` | The kernel, `check.ts`, the compiler |
| FORMA-494 | `packages/a2ui/gallery/`, outside the packed files: `gallery.json`, the one file of data, with its shape in the README beside it; `page.ts`, which shows each entry as its messages, its surface and its data; `files.mjs`, which answers the page and its media under the policy of a `forma-server` page | `src/` |
| FORMA-500, FORMA-503, FORMA-504, FORMA-505 | Each `Catalog` has an `id` that carries its version and a `document`. The build (`packages/build/src/catalogs.ts`) and the CLI call `writeCatalog`, which writes and compares them. The order of `ProcessorOptions.catalogs` is the preference, and no match is `CATALOG_NOT_FOUND`. One `defineCatalog` call gives the document and, through `src/build.rs`, the Rust builders | The engine's rules |
| FORMA-570 | The modules of the views, in the manifest (D42). FORMA-512 reads them from the text of the manifest: `forma-server`'s `AssetManifest` gets no member for them (D49) | The format of FMIR, the routes |
| FORMA-501, FORMA-512 | The build keeps a surface's entry out of the shared chunks. The helper for a `forma-server` page is `src/server.rs` of `forma-a2ui`, behind the feature `server`: a published crate cannot depend on one that is not. `forma-server` gains a place in a page for reviewed HTML, and `lang` | The packages, the crates' default features |
| FORMA-506, FORMA-507, FORMA-521 | Design notes beside this file. A new catalog is a new `Catalog`, in its own package. A remote agent is a crate of its own (D51) | `basic/`, the four packages |
| FORMA-622 | `basic/rich-text.ts` as the Text of `basicCatalog`, `plainText` in `basic/index.ts`, the note `phrasing` of a declaration, which `emit.ts` writes into `server.json` and into the page's parts, and the note `markdown`, which `scripts/agent-ui-codegen/basic.mjs` writes for the Text alone. `RenderContext.phrasing`, from a flag that the kernel hands down. `src/markdown.rs` and `ssr/text.rs` in `forma-a2ui`, `Views::plain`, and `Component::written` with `MarkupPiece` in `forma-ir`. `basic/date.ts` becomes a file of its own, by the way of D57. `evals/agent-ui/src/screen.rs` reads the number of an ordered item (D60) | What a model is told, the recordings, the engine, `adopt/`, the bridge |
| FORMA-605 | `src/agent/` (D59): `catalogs.rs` for a kit of several catalogs and `placed.rs` for the line about a table. `draw.rs` gains `with_catalog`, `catalogs`, `with_dataset` and `with_figure`, and `Start` takes the kit. `evals/agent-ui` reads a `Table` and a `Figure` from the first HTML and has a second set of requests. `spec/agent-ui/corpus/validation/catalogs.json` is new | The engine, the renderer, `packages/a2ui-data/src`, what `Dataset` writes |
| FORMA-604 | `packages/a2ui-data/` and `src/dataset.rs` of `forma-a2ui` (D54). In `build/read.ts` and `emit.ts` the list of a rule is found by its path. `RenderContext.page` gives a function of `derive` the page's language and time zone. `packages/build/src/catalogs.ts` takes the name of a package | The engine, the renderer's kernel, `basic/`, `src/ssr/` |
| FORMA-513 | Compares the page of `src/ssr.rs` with the browser's tree while it takes over, and the page after that with one that only mounted, node by node, over the gallery's corpus. Reads the renderer through `describeView` | Hand-written package sources |
| FORMA-508 to FORMA-510 | `src/eval/` and `src/ssr/` (D46), with the key and mark of section 5. `ssr/` reads keys, state and the two rules of `server.json`, and draws `inPage` values as their first value and a late function as nothing ([SSR.md](SSR.md) sections 2 and 3). It makes one `Budget` for each drawing, which every evaluation shares, and refuses a surface that spends it. `PageSurfaces` gains `serve`. FORMA-509 is in `forma-ir` | `validate.rs` |
| FORMA-511 | `adopt/surfaces.ts`, the entry `./adopt`, which hands the tree of `drawRoot` to core's strict adoption. Core adopts a tree whole or not at all: on a mismatch the surface is mounted over the server's HTML. It adds `SurfaceBridge.served` (D45), and `Evaluation.computed` for the functions that wait until the page has taken over ([SSR.md](SSR.md) section 4). `mount.ts` takes a frame in place of making one, and the kernel makes anew, when the page has taken over, what a server left out or drew as an empty box | The lists of `kernel.ts` |
| FORMA-514, FORMA-516 | `src/agent/`, which takes a catalog's `instructions.md` as built-in text and adds the rules every catalog shares. It calls `Validator::check` for each message and `complete` at the end. FORMA-516 also adds four methods to `PageSurfaces` in `agui.rs`, and one private helper each to `surface.rs` and `action.rs` | `validate.rs` |
| FORMA-517 | `approvals/forms.ts`, over a getter of `PendingInterrupt` and a catalog that the application gives (D38). The approval state stays in `src/interrupt.rs`. Only `TrustedInput::answers()` approves, and each entry in it once | What `interrupts()` lets out |
| FORMA-518 | Consent in `tools.ts`: each tool declares its effect, and one with side effects asks before it runs (AS-7) | How `families/tools.ts` reduces an event. It only closes the open questions when a request is built or a run starts, and shows the records |
| FORMA-519 | `src/audit.rs`, called from `axum.rs`, `record.rs` and `PageRequest::read` at named points, with no message text in the default record (D52). `families/tools.ts` offers what the page knows of the consent, and `transport.ts` adds the members of `forwardedProps.forma` up | Event contents, the reader |
| FORMA-520 | `src/replay.rs` over a `Thread`: snapshots at the head of a response (D31), which the page reads as ordinary snapshots | The `ThreadStore` trait, the reader |
| FORMA-522 | New files `families/reasoning.ts` and `families/subagents.ts`, and reasoning chunks in `chunks.ts` | The other families, `sequence.ts` |
| FORMA-523 | `callFunction` when `execute` is absent | The engine |
| FORMA-525 | `src/inspector/` (D43). It reads `onReport`, `SurfaceView.instances`, `ComponentModel.definition` and the data, and puts a function before `run`, `processMessages`, `complete`, `settle` and `DataModel.set` | The engine, the renderer, the client |
| FORMA-527, FORMA-597 | The starter `packages/create-app/unreleased/agent-surface/` and the two applications of `examples/agent-ui/`, each over `Conversation` and `conversation` as they are. `src/basic.rs` of `forma-a2ui` is the one thing that they added (D61). `e2e/agent-ui/starter.test.mjs` takes the starter out of the repository from packed archives, and `examples.test.mjs` holds both examples and the moments of [SSR.md](SSR.md) 4.4. `e2e/agent-ui/model-server.mjs` stands in for a model's API | Every package and crate, apart from that module |
| FORMA-600 | `conversation/` in `@getforma/a2ui` and `src/conversation.rs` in `forma-a2ui`, over the parts as they are (D55). It adds a mode to `RunEndpoint`, a step between `RunRequest` and `respond`, a store, and one method to `PageSurfaces` | The bridge, the families, the client, `run.rs`, the model kit |
| FORMA-532 | Fuzz targets and property tests over the parsers, in `fuzz/agent-ui/`, `crates/*/tests/support/fuzz.rs` and `packages/*/tests/fuzz/` (D44) | Hand-written package sources, apart from the fix of what is found |
