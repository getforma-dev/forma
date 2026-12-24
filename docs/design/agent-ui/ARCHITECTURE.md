# Agent UI architecture: the contract the four packages are built from

This is the building contract for `@getforma/ag-ui`, `@getforma/a2ui`, `forma-ag-ui` and `forma-a2ui`.
The charter and the decisions AU-1 to AU-17 are in [README.md](README.md). What Forma does with each feature of the two standards is in `PROFILE.md`. How A2UI travels inside AG-UI is in [BRIDGE.md](BRIDGE.md). The threats, the requirements AS-n and every cap are in [SECURITY.md](SECURITY.md).

The working shape comes from the proof on the reference dashboard (FORMA-452). Where this document changes that shape, a decision says so. Decisions are numbered D1 to D22, each with its reason.

## 1. Rules for builders

1. **One module, one job, one owning ticket.** The owner creates the file with the exports named here. Another ticket adds to a module only where a module table says "adds", or at a seam in section 10.
2. **A new export, a renamed export or a new import between modules** is a change to this document first, in the same pull request.
3. **Names are the standards' own words**: `MessageProcessor`, `SurfaceModel`, `DataModel`, `ComponentModel`, `Catalog`, `ValidationConfig`, `RunAgentInput`, event families.
4. **Files under `generated/` are written by `scripts/agent-ui-codegen/`** (FORMA-465, FORMA-475) and never edited by hand.
5. **The signature blocks are the contract.** Bodies, private helpers and test files are the builder's.
6. **No module-global mutable state.** Everything hangs off an object the application made.

## 2. Packages and which way dependencies point

```
  @getforma/ag-ui  (base entry: imports nothing)         forma-ag-ui  (serde; Axum behind a feature)
        ▲  types only                                          ▲  optional, feature `agui`
  @getforma/a2ui/ag-ui  (the bridge)                     forma-a2ui  (serde; forma-ir behind `ssr`)
        │
        ▼
  @getforma/a2ui:   generated ◀── engine ◀── renderer ◀── basic
                                    ▲            ▲
                                  bridge      adopt, inspector, testing
```

| Rule | Held by |
|---|---|
| `@getforma/ag-ui` never imports `@getforma/a2ui`. Its base entry imports nothing. Only `@getforma/ag-ui/forma` imports `@getforma/core` | An import-graph test (FORMA-473) |
| `@getforma/a2ui/ag-ui` imports **types** from `@getforma/ag-ui` and nothing else. No other entry of `@getforma/a2ui` names `@getforma/ag-ui` | The same test, on the built files (FORMA-484) |
| In `@getforma/a2ui` an arrow in the diagram is the only allowed import direction. `engine/` never touches the DOM. `renderer/` never imports `basic/` | A lint rule per folder (FORMA-476, FORMA-486) |
| `engine/` and `renderer/` import only reactive primitives from `@getforma/core`. Only `basic/` imports what draws (`h`, compiled output) | The same lint rule |
| `forma-a2ui` may depend on `forma-ag-ui`. Never the reverse | Cargo features (sections 7 and 8) |

**D1. The bridge imports types only.** A page that reads AG-UI without A2UI, or draws A2UI from another transport, loads one package. The bridge takes the client's store and events as arguments, so nothing but their types crosses.

Entries. `@getforma/ag-ui`: `.` (the reader, the store and every event family, as named exports), `./forma` (the store as signals), `./testing`. `@getforma/a2ui`: `./engine` (`engine/` only, no DOM), `.` (`engine/`, `renderer/`, `define.ts`), `./basic` (18 components and 14 functions), `./ag-ui` (the bridge), and `./inspector` and `./testing`, which are never in a production page.

## 3. `@getforma/ag-ui`

### 3.1 One pipeline

Each event passes these stages in order. A stage that fails ends the run, and nothing later sees the event.

| # | Stage | Module | Does | A failure is |
|---|---|---|---|---|
| 1 | Transport | `transport.ts`, `stop.ts`, `timeout.ts` | `fetch` POST to the same origin. Stop, the two timeouts, and the stop when the page goes away | `http`, `network`, `timeout` |
| 2 | Framing | `sse.ts`, `limits.ts` | Bytes to `data` payloads by the event-stream rules. The byte and event caps are counted here | `limit`; a cut event settles the run `truncated` |
| 3 | Middleware | `client.ts` | The application's translators, on the parsed payload | `internal` |
| 4 | Enforcement | `enforce.ts` | Drops an unknown type, strips an unknown property, fails a malformed known value. One reader over `generated/events.ts` | `malformed` |
| 5 | Sequence check | `sequence.ts` | The run-level rules, then each family's own `check` | `protocol` |
| 6 | Reduction | `families/` | Each family that lists the type reduces it into the store | `internal` |
| 7 | Store | `store.ts` | Tells subscribers once, then calls the caller's `onEvent` | never |

Middleware runs before enforcement because the specification says so (`spec/vendor/ag-ui/upstream/docs/spec/1.0/architecture.mdx`, principle 4).

**D2. Stop, the timeouts, the limits and enforcement are separate modules and are always in the client.** They are what makes a stream from outside safe to read (AS-5, AS-19), so no page may leave them out. Enforcement covers every 1.0 event type on every page: a malformed known value must fail whether or not the page reduces that event, and one compact table is smaller than a second, unchecked path to application code.

**D3. Everything that belongs to one family of events is a module the page imports by name.** The entry is one file of named exports and the package has no side effects, so a bundler drops a family the page never names. A subpath per family would do the same with more entries to keep.

Opt-in by import: `text()`, `steps()`, `activities()`, `state()`, `tools()` with `createToolRegistry`, `interrupts()`, `snapshots()`, `metadata()`, `usage()`. Everything else in section 3.2 is always in the client. `json-patch.ts` arrives with `activities()` or `state()`. A size test bundles a page that names only `text()` and `activities()` and fails if a string from `families/tools.ts` is in it (FORMA-470).

### 3.2 Modules

All paths are under `packages/ag-ui/src/`.

| File | One job | Main exports | Owner |
|---|---|---|---|
| `generated/events.ts`, `generated/types.ts` | The event types with the enforcement table; everything else the schema defines | `AgUiEvent`, `EventType`, `RunAgentInput`, `Message`, `Tool`, `Interrupt`, `ResumeEntry`, `TokenUsage`, `RunFinishedOutcome` | FORMA-465 |
| `enforce.ts` | The one reader of the enforcement table | `enforce`, `MalformedEventError` | FORMA-465 |
| `limits.ts`, `sse.ts` | The caps and their defaults; framing | `Limits`, `LimitError`, `SseDecoder` | FORMA-469 |
| `transport.ts`, `stop.ts`, `timeout.ts` | Three files: the request and its body; one abort signal for `stop()`, `dispose()` and `pagehide`; the silence and whole-run timers | | FORMA-469 |
| `sequence.ts` | The run-level rules | `ProtocolViolation`, `SequenceRule` | FORMA-469 |
| `store.ts` | The run store, the conversation, family state | `createRunStore`, `RunStore`, `EventFamily` | FORMA-469 |
| `client.ts` | Joins the stages and settles the run | `createAgUiClient` | FORMA-469 |
| `version.ts` | Declares 1.0 on the request | | FORMA-469; FORMA-471 adds the warning for a newer minor |
| `families/text.ts` | Text messages | `text`, `selectMessages` | FORMA-469; FORMA-470 adds chunks |
| `families/steps.ts`, `families/activities.ts` | Steps; activity snapshots and deltas | `steps`, `selectSteps`, `activities`, `selectActivities` | FORMA-469 |
| `json-patch.ts` | RFC 6902, refusing prototype keys | `applyPatch`, `checkPatch` | FORMA-469 lifts it; FORMA-473 completes it |
| `families/state.ts` | State snapshots and deltas | `state`, `selectState` | FORMA-473 |
| `families/tools.ts` | Tool calls from start, arguments, chunks, end and result | `tools`, `selectToolCalls`, `selectPendingToolCalls` | FORMA-470 |
| `tools.ts` | The tools the page runs | `createToolRegistry` | FORMA-470; FORMA-518 adds consent |
| `families/interrupts.ts` | Pending interrupts and the resume entries | `interrupts`, `selectInterrupts`, `resume` | FORMA-472 |
| `families/snapshots.ts`, `families/metadata.ts`, `families/usage.ts` | Three files: message snapshots reconciled by id; metadata, last write wins; token usage per provider and model | `snapshots`, `metadata`, `usage`, `selectUsage` | FORMA-471 |
| `forma.ts`, `testing.ts` | A tracked getter over the store; fixture replay | `mirror` | FORMA-473; FORMA-469 starts `testing.ts` and FORMA-526 completes it |

### 3.3 Exports

```ts
// client.ts
export function createAgUiClient(options: ClientOptions): AgUiClient;
export interface ClientOptions {
  url: string;                              // same origin
  families: readonly EventFamily[];
  limits?: Partial<Limits>; middleware?: readonly Middleware[]; fetch?: typeof fetch; store?: RunStore;
}
export interface AgUiClient {
  readonly store: RunStore;
  run(request: RunRequest, hooks?: RunHooks): Promise<RunResult>;   // rejects only with RunActiveError
  stop(): void;                             // the run settles `aborted`
  dispose(): void;                          // stop, then drop every listener
}
export type RunRequest = Omit<RunAgentInput, 'protocolVersion'>;
export type Middleware = (payload: unknown) => unknown;             // null drops the event
export interface RunHooks { onRequest?(input: RunAgentInput): void; onEvent?(event: AgUiEvent): void; onBytes?(total: number): void }
export type RunStatus = 'idle' | 'running' | 'finished' | 'failed' | 'rejected' | 'truncated' | 'aborted';
export interface RunResult { status: Exclude<RunStatus, 'idle' | 'running'>; failure?: RunFailure; result?: unknown }
export interface RunFailure {
  kind: 'http' | 'network' | 'timeout' | 'limit' | 'malformed' | 'protocol' | 'run-error' | 'internal';
  message: string; status?: number; code?: string; rule?: SequenceRule; limit?: keyof Limits;
}

// limits.ts — one number per reader row of SECURITY.md section 6; an application may change a number, never remove a cap
export interface Limits {
  maxLineBytes: number; maxEventBytes: number; maxBufferedBytes: number; maxRunBytes: number; maxEventsPerRun: number;
  idleTimeoutMs: number; runTimeoutMs: number; maxPatchOperations: number; maxStateValues: number; maxJsonDepth: number;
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
  check?(event: AgUiEvent, state: S): void;         // throws ProtocolViolation and changes nothing
  reduce(event: AgUiEvent, draft: Draft<S>): void;
  reset?(draft: Draft<S>, at: 'request' | 'run'): void;
  input?(state: S, input: RunAgentInput): void;     // what this family adds to the next request
}
export interface Draft<S> { state: S; readonly conversation: Conversation; warn(code: string): void }

// forma.ts — the only file that imports @getforma/core
export function mirror<T>(store: RunStore, select: (store: RunStore) => T): () => T;
```

- `finished` is the only status that means the stream ended in `RUN_FINISHED`. A cut stream is `truncated`. A timeout is `truncated` with `kind: 'timeout'`. Neither carries an earlier error as its own.
- Several families may list one type. They run in the order the page gave.
- The conversation belongs to the store, because text, tools, activities and snapshots all write messages into it.
- An enforced event that no family lists is handed to `onEvent` unreduced, with one warning per type. That is how the Later families (reasoning, subagents) pass through.
- `createToolRegistry()` refuses a tool that was not registered. Its `definitions()` fill `RunAgentInput.tools`. The results of the calls it ran go back through `tools().input`.

**D4. The run store is plain data with `subscribe`. Signals are one small file on top.** The base entry stays free of any import, so it works without Forma, and `mirror(store, select)` reads any family's selector without importing the family.

## 4. `@getforma/a2ui`: the engine

### 4.1 Objects and who owns state

| Object | Owns | Written by | Read by |
|---|---|---|---|
| `MessageProcessor` | The surfaces, the catalogs, the validation settings, the report sink | The application, through `processMessages` | Everything |
| `SurfaceModel` | Its `ComponentModel` table and its `DataModel` | The processor only, through a `SurfaceControl` nothing else can get | The renderer, the bridge, the inspector |
| `ComponentModel` | One component id: its type, catalog and properties, as tracked getters | The processor | One or more instances |
| `DataModel` | A plain JSON tree with subscriptions by path | The processor, and two-way bindings | Bindings, functions, actions |
| `Catalog` | Component tables, functions, metadata. Frozen | Nobody after it is made | The processor and the renderer |

**D5. State lives in the engine and in the DOM. There is no node tree between them.** The proof drew every case it ran with one slot per component reference, and a resolved node tree would be a second copy of the surface to keep in step. Upstream's `node_resolution` suite tests that tree as an SDK interface, which the profile declines.

**D6. Catalogs are fixed when the processor is made.** There is no `addCatalog`. A page draws only from the catalogs it was built with (AU-5, AS-2), so the list is a constructor argument.

### 4.2 Modules

All paths are under `packages/a2ui/src/`.

| File | One job | Owner |
|---|---|---|
| `generated/messages.ts`, `generated/error-codes.ts` | Types and tables for both message directions and the common types; `A2uiErrorCode`, the standard's 14 codes | FORMA-475 |
| `generated/basic-tables.ts` | The Basic Catalog's component and function tables. Imported by `basic/` only | FORMA-475 |
| `engine/json.ts`, `engine/pointer.ts` | `Json`, `copyJson`, `jsonEquals`, own-key reads; JSON Pointer: `parsePointer`, `formatPointer`, `resolvePath` | FORMA-476 |
| `engine/errors.ts`, `engine/data-model.ts` | `A2uiError`, `A2uiReport`, `toWireError`; `DataModel` | FORMA-476 |
| `engine/catalog.ts` | `Catalog`, `ComponentEntry`, `FunctionEntry` | FORMA-476; FORMA-479 adds `document`; FORMA-480 adds the version check |
| `engine/surface.ts` | `SurfaceModel`, `ComponentModel`, `SurfaceControl` | FORMA-476 |
| `engine/processor.ts` | `MessageProcessor`: read, check, commit | FORMA-476; FORMA-477 adds the check phase; FORMA-480 adds the wrapper and the older key |
| `engine/validation.ts`, `engine/limits.ts` | `ValidationConfig` and the three presets; the engine's caps, as constants | FORMA-477 |
| `engine/check.ts` | The one reader of a table: properties, calls, child references | FORMA-477 |
| `engine/topology.ts` | The candidate graph: duplicates, composition, cycles, depth, references, root | FORMA-477 |
| `engine/dynamic.ts` | `resolveDynamic`: literals, `@path`, `@@` keys, `@index` | FORMA-476; FORMA-478 adds `@call` |
| `engine/expression.ts`, `engine/functions.ts` | The `${...}` template parser; `callFunction`: resolution, caller rule, user gesture, budget | FORMA-478 |
| `engine/action.ts` | `resolveAction`: an event to send | FORMA-476; FORMA-478 adds a function to run here |
| `engine/capabilities.ts`, `engine/metadata.ts` | The capabilities report and the returned data model; metadata and extensions, with the identifier rule and the `dev_getforma_` keys | FORMA-479; FORMA-480 |
| `define.ts` | `defineComponent`, `defineCatalog` | FORMA-488, in the form FORMA-487 chooses |

### 4.3 Exports

```ts
// engine/processor.ts
export interface ProcessorOptions<I = unknown> {
  catalogs: readonly Catalog<I>[];          // in order of preference
  validation?: ValidationConfig;            // default FORMA_VALIDATION
  onReport?(report: A2uiReport): void;
  onAction?(action: A2uiRendererAction): void;
  locale?: string; timeZone?: string; now?(): Date;   // default locale: the document's language
}
export interface ExecutionContext { validationConfig?: Partial<ValidationConfig> }   // one call only; a rule left out is strict
export class MessageProcessor<I = unknown> {
  constructor(options: ProcessorOptions<I>);
  processMessages(messages: unknown, context?: ExecutionContext): void;   // never throws
  complete(surfaceId?: string): void;       // a completeness boundary: the end of a run
  surface(id: string): SurfaceModel<I> | undefined;   surfaceIds(): string[];
  onSurfaceCreated(listener: (surface: SurfaceModel<I>) => void): () => void;
  onSurfaceDeleted(listener: (surfaceId: string) => void): () => void;
  getRendererCapabilities(options?: { includeInlineCatalogs?: boolean }): Promise<RendererCapabilities>;
  getRendererDataModel(): RendererDataModel | undefined;   activeSubscriptions(): number;
  dispose(): void;                          // afterwards processMessages reports and applies nothing
}

// engine/surface.ts — made only by the processor
export class SurfaceModel<I = unknown> {
  readonly id: string;                      readonly rootId: string;          // "root"
  readonly catalogId: string | undefined;   readonly sendDataModel: boolean;  // catalogId is the surface default
  readonly dataModel: DataModel;            // get, set, subscribe, activeSubscriptions: as in the proof
  component(id: string): ComponentModel<I>; // the same object for the same id, before and after it arrives
  resolveCatalog(catalogId?: string): Catalog<I> | undefined;
  metadata(): A2uiMetadata | undefined;     // tracked
  dispatch(action: A2uiRendererAction): void;
  report(report: Omit<A2uiReport, 'surfaceId'>): void;
  onDisposed(listener: () => void): () => void;
}
export interface ComponentModel<I = unknown> {
  readonly id: string;
  type(): string | undefined;               // tracked; undefined until the component arrives
  catalog(): Catalog<I> | undefined;        // tracked
  property(name: string): unknown;          has(name: string): boolean;       // tracked per property
  definition(): ComponentDefinition | undefined;   // tracked on the whole; for the inspector and tests
}
```

`property(name)` changes only when the JSON of that one property changes. An update that sends a component again with one new property wakes the readers of that property alone.

### 4.4 A message is applied whole or not at all

**D7. The unit is the message. Each one is checked against a candidate, then committed.**

1. **Read.** One message, a list, or a `{messages: [...]}` wrapper becomes a list. Each message is checked against `generated/messages.ts`.
2. **Candidate.** For the surface the message names, the processor builds what the surface would become: the incoming components laid over the stored ones, and for `createSurface` the inline data. Nothing the page can see is written.
3. **Check.** `check.ts` checks each incoming component and each nested call against its own catalog. `topology.ts` checks the candidate graph. The caps are counted here. A problem ends the message.
4. **Commit.** Only now is state written. A commit cannot fail on what the message holds.

| Case | What happens |
|---|---|
| `updateComponents` with one bad component | No component of that message is stored. The surface keeps its last valid graph |
| `createSurface` with inline data and components, one of them bad | No surface is made. A later message for that id reports `INTEGRITY_ERROR` |
| `createSurface` that passes | The data is written first, one write per top-level key, then the components. Then `onSurfaceCreated` runs |
| `updateDataModel` | One `DataModel.set`, which checks the whole path before it writes |
| A list or a wrapper of several messages | Each is its own transaction, in order. A refused message is reported, and the next is checked against the state that exists. The whole call is one reactive batch, so the page never draws a state between two messages |
| A listener of the application throws during a commit | The commit stands. The throw is reported with `origin: 'host'` |

The unit is the message because the standard validates one message against one candidate graph (`a2ui_core.blueprint.md`, "Graph Validation Runs Before Mutation, Against a Candidate Graph"), and it requires the data before the components and one write per top-level key ("`createSurface` operation ordering"). A call is not one transaction: undoing data writes and deletions across messages would be a second mechanism, and after any refused message the bridge already asks for a full paint (`BRIDGE.md` 2.7).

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
| A component type, setting or function not in the surface's catalogs | `allowUnknownElements` | false: the message is refused | true: the fallback is drawn | false |
| A cycle among components | `allowCycles` | false: refused whole | true: the fallback is drawn | false |
| A child that has not arrived | `allowDanglingReferences` | true | true | false |
| A component not yet reachable from the root | `allowOrphanComponents` | true | true | false |
| No root yet | `allowMissingRoot` | true | true | false |
| Still unresolved at `complete()` | `requireComplete` | true: reported | false | true |
| An unknown message kind | `allowUnknownMessages` | true: ignored, with a warning | false | false |
| An unknown property on a known message | `allowUnknownProperties` | true: ignored, with a warning | true: dropped | false |
| A message that breaks the protocol's schema; duplicate ids in one message; a parent or child the catalog does not allow | fixed | refused | refused | refused |
| Depth or size beyond a cap | `maxDepth`, `engine/limits.ts` | refused | refused | refused |

- The rules in the row marked fixed have no field: no preset and no upstream case turns them off.
- The table follows `PROFILE.md`, "Validation, rule by rule". If the two differ, the profile wins and this table is corrected.
- A conformance case picks its settings so: `strictMode: true` runs `STRICT_VALIDATION`. No mark, or `strictMode: false`, runs `PERMISSIVE_VALIDATION`. A step's own `validationConfig` is laid over `STRICT_VALIDATION` for that call only, through `ExecutionContext`.
- The engine's caps are constants, not options (`SECURITY.md` section 6): components and expanded nodes in a surface, list index, live surfaces, expression nesting, text and parts, the `regex` bounds. Each is checked on the candidate, before memory grows.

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
}                                            // Catalog and ComponentEntry each also have `readonly metadata?: A2uiMetadata`

// engine/check.ts — the only module that looks inside a table
export function checkComponent(table: ComponentTable, component: ComponentDefinition, problems: Problem[]): void;
export function checkCall(entry: FunctionEntry, args: unknown, problems: Problem[]): void;
export function references(table: ComponentTable, component: ComponentDefinition): Reference[];
export function nestedCalls(table: ComponentTable, component: ComponentDefinition): FunctionCall[];
export interface Problem { code: A2uiErrorCode; message: string; path: string; componentId?: string }
export type Reference = { property: string; componentId: string; template?: { path: string } };
```

**D9. One small checker reads compact tables. No validator is generated per component.** A custom catalog needs the same checks at run time as the Basic Catalog, and a table per component costs far fewer bytes than a function per component.

What every module may rely on about a table, and nothing more:

- It is plain frozen JSON data, with no function in it. Names are looked up as own keys only.
- For each property it gives one kind from the standard's common types (a dynamic string, number, boolean or value, a component id, a child list, an action, checks, an enumeration, a literal object or list) and whether the property is required.
- For each component it gives the allowed parents and children, when the catalog names any.
- It has one encoding and three producers: the generator for the Basic Catalog (FORMA-475), `defineComponent` for a custom catalog (FORMA-488), and a loader in `./testing` for a catalog that a conformance case holds as JSON Schema.
- A page never builds a table from a message, and the loader from JSON Schema is never in a page.

The encoding belongs to the generator lane. `references` is the only source of child references, for `topology.ts` and for the renderer alike. If the generator ships the reader beside its tables, the reader keeps this path and these exports.

### 4.7 Dynamic values and functions

```ts
// engine/dynamic.ts
export interface Scope { readonly path: string; readonly index?: number }   // read it each time; never copy it out
export type Read = (path: string) => Json | undefined;                      // an absolute path
export function resolveDynamic(value: unknown, evaluation: Evaluation): unknown;   // throws A2uiError

// engine/functions.ts
export interface Evaluation {
  readonly surface: SurfaceModel; readonly scope: Scope; readonly read: Read;
  readonly isUserActivated: boolean;         // true only inside an action's handler, for a trusted event
  readonly inAction: boolean;                // only then may a function write data
  budget: { steps: number; depth: number };
}
export interface FunctionEntry {
  readonly returnType: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'any' | 'void' | 'validationResult';
  readonly args: FunctionTable;
  readonly allowedCallers?: 'rendererOnly' | 'agentOnly' | 'rendererOrAgent';   readonly requiresUserActivation?: boolean;
  readonly execute?: (args: Readonly<Record<string, unknown>>, context: FunctionContext) => unknown;
}
export interface FunctionContext {
  readonly locale: string; readonly timeZone: string | undefined; now(): Date;
  readonly data: { get(path: string): Json | undefined; set(path: string, value: Json | undefined): void };
}
export function callFunction(call: FunctionCall, evaluation: Evaluation): unknown;   // throws A2uiError
```

**D10. A call resolves in the same three steps for the standard functions and an application's own.** A name that starts with `@` is a system function and needs no catalog: `@index` is the only one. Otherwise the call runs in the catalog its `catalogId` names, else in the surface default, else it fails. There is no other fallback, so a mistake in a `catalogId` cannot reach a function of the same name elsewhere. The other 14 standard functions are entries of the Basic Catalog (`basic/functions.ts`), so a page with only its own catalog does not load the formatters.

| Rule | Checked in | A failure is |
|---|---|---|
| The catalog does not resolve | `callFunction` | `CATALOG_ERROR` |
| An `agentOnly` function is called from the page | `callFunction` | `EXPRESSION_ERROR` |
| `requiresUserActivation` while `isUserActivated` is false | `callFunction` | `EXPRESSION_ERROR` |
| A function writes data outside an action | `FunctionContext.data.set` | `EXPRESSION_ERROR` |
| The budget runs out, in steps or in depth | `callFunction`, `expression.ts` | `RECURSION_LIMIT_EXCEEDED` |
| The function has no `execute`: it runs on the agent | `callFunction` | An undefined value and one warning, until FORMA-523 |
| `openUrl` with an address that is not http or https | `basic/functions.ts` | `EXPRESSION_ERROR` |

**D11. A function returns a value, not a stream, and runs synchronously.** None of the standard functions needs more, and a plain value is what lets the server's evaluator (FORMA-508) give the same answers.

**D12. Reads stay fine-grained because every evaluation reads data through the `Read` it is given.** The renderer passes a `Read` that subscribes to each path as it is read and lets go of a path the next evaluation does not read. `FunctionContext.data.get` is that same `Read`, so a read deep inside nested calls is tracked too. A write tells the subscriptions at the written path, at its ancestors, and at each descendant whose value changed, and it visits no other subscription. So one data change runs only the bindings that read it.

### 4.8 Reports

**D13. One shape, one sink per processor, and one function that decides what the agent hears.**

```ts
// engine/errors.ts
export interface A2uiReport {
  code: A2uiErrorCode | 'UNKNOWN_COMPONENT_TYPE' | 'CYCLIC_REFERENCE';   // the standard's 14 codes and its two renderer diagnostics
  level: 'error' | 'warning';
  origin: 'message' | 'renderer' | 'host';
  message: string;              // from a fixed table: ids and paths, never a data value or a thrown text
  surfaceId: string;            // "" when it belongs to no surface
  path?: string; componentId?: string;   // path is a JSON Pointer into the message
  detail?: unknown;             // local only: the thrown value, for the inspector
}
export function toWireError(report: A2uiReport): RendererToAgentError | undefined;
```

| Report | `level`, `origin` | Sent to the agent |
|---|---|---|
| A message was refused, or an expression or action failed | error, message | Yes |
| Something is still unresolved at `complete()` | error, message | Yes |
| A fallback was drawn (`UNKNOWN_COMPONENT_TYPE`, `CYCLIC_REFERENCE`) | error, message | Yes |
| A component or a function of the page threw (`EXECUTION_ERROR`) | error, renderer | Yes, without the thrown text |
| An unknown message kind or property was ignored | warning, message | No |
| A callback of the application threw | error, host | No |

- Everything goes to `ProcessorOptions.onReport`. The renderer and the functions report through `SurfaceModel.report`, which reaches the same sink.
- `toWireError` is the one rule for what is sent: `level` is error and `origin` is not host. The bridge queues what it returns for the next request (`BRIDGE.md` 3.3).
- A surface reports one `(componentId, code)` pair once, until that component is sent again.
- A cycle refused by validation reports `RECURSION_LIMIT_EXCEEDED`, as upstream's case `test_batch_atomic_rollback_on_candidate_topology_cycle` expects. The drawn fallback reports `CYCLIC_REFERENCE`.

## 5. `@getforma/a2ui`: the renderer kernel

All paths are under `packages/a2ui/src/renderer/`.

| File | One job | Owner |
|---|---|---|
| `types.ts` | `ComponentImplementation`, `RenderContext`, `MountOptions`, `Fallbacks` | FORMA-486 |
| `kernel.ts` | Slots, the instance table, rebuild on a change of type, late children, cycle and depth guards | FORMA-486 |
| `context.ts` | The `RenderContext` of one instance: `prop`, `has`, the tracked reads of D12 | FORMA-486 |
| `children.ts` | `child` and `children`: id lists and templates | FORMA-486; FORMA-490 adds the key hint |
| `mount.ts` | `mountSurface`, `renderSurfaces` | FORMA-486 |
| `binding.ts` | `bind`: two-way binding | FORMA-491; FORMA-492 adds the editing rule and `checks` |
| `accessibility.ts`, `focus.ts` | The `@accessibility` settings, mapped in one place; focus that survives a repaint | FORMA-495 |
| `fallbacks.ts` | Pending and error fallbacks, and the table of built-in sentences | FORMA-497 |
| `adopt.ts`, `describe.ts` | `hydrateSurface`; `describeView`, exported from `./testing` only | FORMA-511; FORMA-486 |

```ts
// renderer/types.ts
export interface ComponentImplementation {
  render(context: RenderContext): Element;            // once per instance, untracked, under the instance's own owner
  adopt?(context: RenderContext, element: Element): void;   // take over server HTML instead of building (FORMA-511)
}
export interface RenderContext {
  readonly surfaceId: string; readonly componentId: string; readonly scope: Scope;
  readonly instanceId: string;                         // the component id, then _<index> for each template scope
  prop<T = unknown>(name: string): () => T | undefined;   // tracked: the resolved value
  has(name: string): () => boolean;
  bind<T = unknown>(name: string): WritableBinding<T>;   checks(): () => ValidationResult;
  child(name: string): Node;                           // a fragment that keeps one referenced component drawn
  children(name: string): Node;                        // a fragment that keeps a child list drawn
  action(name: string): (event?: Event) => void;       // call it inside the gesture's own handler
  metadata(): () => A2uiMetadata | undefined;
  domId(part?: string): string;                        // unique across the surfaces of one page
  focusTarget(element: HTMLElement): void;             // where focus returns; default: the first focusable
}
export interface WritableBinding<T> { value(): T | undefined; set(value: T): void; editing(on: boolean): void }

// renderer/mount.ts
export function mountSurface(surface: SurfaceModel<ComponentImplementation>, host: Element, options?: MountOptions): SurfaceView;
export function renderSurfaces(
  processor: MessageProcessor<ComponentImplementation>,
  host: Element | ((surfaceId: string) => Element | undefined),
  options?: MountOptions,
): { view(surfaceId: string): SurfaceView | undefined; dispose(): void };
export interface SurfaceView { instance(instanceId: string): Instance | undefined; dispose(): void }
export interface MountOptions {
  fallbacks?: Fallbacks;                            // upstream's shape: pending(info), error(info)
  messages?: Partial<Record<MessageKey, string>>;   // the built-in sentences, to replace or translate
  idPrefix?: string;                                // default: a2ui-<surfaceId>
  observe?(event: InstanceEvent): void;             // for tests and the inspector
}
```

**D14. The kernel knows a component only as `render` and `adopt`.** It never calls `h` and never imports a compiled template. A component written with `h()` is `{ render: (context) => h(...) }`. A compiled component is wrapped once by the definition API, which hands it the context's getters as props. So the choice FORMA-463 makes changes `define.ts` and `basic/`, and no line of the kernel.

| Concern | Decision |
|---|---|
| **Slot** | One per component reference. It runs again only when the component's type or resolved catalog changes: the old instance is disposed and a new one built. Every other change reaches the instance through its getters |
| **Instance table** | One per mount: `instanceId` to `{ componentId, type, element, scope }`. Focus, adoption, the inspector and `describeView` read it. Only `kernel.ts` writes it |
| **Child lists** | A list of ids is matched by position and id: a reorder moves nodes. An id listed twice is two instances |
| **Templates** | One instance per row of the bound list, matched by index, with the scope `<path>/<index>`. A list that grows or shrinks changes only at its end |
| **Key hint** | Optional: a `dev_getforma_` extension on the component (`PROFILE.md`, Forma's additions). Rows are then matched by the value at that path, and a reorder moves nodes. A moved row keeps its instance, because its `Scope` reads `path` and `index` from a signal. Without the hint, or with a duplicate key, rows are matched by index |
| **Late children** | A reference to an id that has not arrived leaves a comment marker `a2ui:pending:<id>` and no element, so it takes no space. The slot reads `SurfaceModel.component(id)`, which exists before the component does, and draws in place when it arrives. Nothing already drawn is rebuilt |
| **Fallbacks** | `pending(info)` and `error(info)`, each returning a node or nothing. The default draws nothing. A fallback never reports: the engine or the slot already has |
| **A component that throws** | Caught in the slot. The place stays empty and marked `a2ui:failed:<id>`, and `EXECUTION_ERROR` is reported |
| **Teardown** | The element leaves first, then the instance's owner, then its data subscriptions, then the observer hears `disposed`. `deleteSurface` and `SurfaceView.dispose()` end the same way, with `activeSubscriptions()` at 0 |
| **Two surfaces on one page** | Every table hangs off a `MessageProcessor` or a `SurfaceView`. DOM ids come from `domId`, built from `idPrefix` and the `instanceId` |
| **Focus** | Before a commit removes the instance that holds focus, `focus.ts` records its `instanceId` and selection. After the batch, the instance with that id gets focus on its `focusTarget`. `renderSurfaces` keeps the record across a delete and create of one surface id, which is what a full paint is |
| **A field being edited** | While `editing(true)`, an incoming value for the bound path is held. It is applied at `editing(false)` |
| **Accessibility** | After `render`, `accessibility.ts` maps `@accessibility` onto the instance's element, or onto the element the component names. A component infers its default label from visible text |
| **Actions** | The handler that `action(name)` returns resolves and dispatches synchronously. `isUserActivated` is `event.isTrusted === true`: a call with no event, or with a made-up one, is not a gesture |
| **Workarounds** | Each carries a comment naming its ticket from FORMA-453, so that FORMA-541 can find it |

**D15. `describeView` and `MountOptions.observe` are the renderer's test surface.** Upstream's adapter cases ask for the view tree, identity across updates and the count of live subscriptions, and reading them from markers the renderer already writes keeps the harness out of the kernel.

## 6. `basic/`, the bridge, the inspector and testing

All paths are under `packages/a2ui/src/`.

| File | One job | Owner |
|---|---|---|
| `basic/index.ts` | `basicCatalog`, `BASIC_CATALOG_ID`. Joins the four set files, the functions and the tables. Written once | FORMA-486 |
| `basic/display.ts`, `basic/icons.ts` | Text, Image, Icon, Divider, Video, AudioPlayer; the default icon set and the provider an application replaces | FORMA-489 |
| `basic/layout.ts` | Row, Column, List, Card, Tabs, Modal | FORMA-490 |
| `basic/choice.ts`, `basic/text-input.ts` | Button, CheckBox, ChoicePicker, Slider; TextField, DateTimeInput | FORMA-491; FORMA-492 |
| `basic/functions.ts` | The 14 standard functions of the catalog | FORMA-478 |
| `basic/basic.css` | One stylesheet: the `--a2ui-*` properties, logical properties, no inline style | FORMA-496 |
| `bridge/index.ts`, `bridge/carriage.ts` | `createSurfaceBridge`; the field names of `BRIDGE.md`, read and written in one place | FORMA-484 |
| `bridge/approval.ts` | An interrupt's response schema drawn as a form | FORMA-517 |
| `inspector/`, `testing/` | The development panel; the conformance helpers, `describeView` and the catalog loader from JSON Schema | FORMA-525; FORMA-476 and FORMA-486 start `testing/`, FORMA-526 completes it |

**D16. Four set files, one index.** Each set file exports one record of its components, for example `export const layout = { Row, Column, List, Card, Tabs, Modal }`. FORMA-486 writes the index and puts the proof's six components into their set files. After that each component ticket edits only its own set file, so the four can be built at once. A component that grows past about 150 lines moves to `basic/<set>/<Name>.ts`.

```ts
// bridge/index.ts — imports engine/, and types from @getforma/ag-ui
export function createSurfaceBridge(processor: MessageProcessor, options?: BridgeOptions): SurfaceBridge;
export interface SurfaceBridge {
  hooks(store: RunStore): RunHooks;      // pass to client.run: applies the messages of each surface activity as it arrives
  settled(result: RunResult): void;      // call before input(); a finished run also calls processor.complete()
  input(): Pick<RunAgentInput, 'forwardedProps' | 'context'>;   // what the next request carries for A2UI
  trusted(): boolean;                    // false: the next request asks for a full paint
  dispose(): void;
}
```

**D17. The bridge has no DOM.** Mounting moved from the proof's bridge to `renderSurfaces`, so the bridge works with the engine alone and a test of the carriage needs no browser. The bridge holds the one fact the next request depends on: whether the screen can still be trusted to be what the server last painted (`BRIDGE.md` 2.7).

## 7. `forma-ag-ui`

| File | One job | Owner |
|---|---|---|
| `src/generated.rs` | Every event, `RunAgentInput`, messages, tools, interrupts, outcomes, usage | FORMA-465 |
| `src/run.rs`, `src/sequence.rs` | `Run`, `Sink`, `RunError`; `Sequencer`, `SequenceError` | FORMA-466 |
| `src/sse.rs`, `src/channel.rs` | `frame`, `KEEP_ALIVE`, `RESPONSE_HEADERS` (AS-23); `ChannelSink`, a bounded channel that is a `Sink`, behind the `axum` feature | FORMA-466 |
| `src/input.rs`, `src/limits.rs` | `parse_input`, `Rejection`; body size, message count, rate, open runs | FORMA-467 |
| `src/trust.rs`, `src/store.rs` | `TrustPolicy`, `DefaultTrustPolicy`, `TrustedInput`, `Dropped`; `ThreadStore`, `MemoryThreadStore` | FORMA-467; FORMA-520 adds replay, bounds and retention to the store |
| `src/interrupt.rs`, `src/audit.rs` | The interrupt outcome and the check of a resuming request; `AuditSink` and the default that writes log lines | FORMA-472, and FORMA-517 adds the approval state; FORMA-519 |
| `src/axum.rs`, `examples/run_server.rs` | The extractor, the SSE response, the refusal of cross-site requests; the server the verification lane starts | FORMA-467; FORMA-468 |

```rust
pub trait Sink { type Error; fn send(&mut self, event: Event) -> Result<(), Self::Error>; }

/// An open run. Made only by `start`. Ended only by `finish` or `fail`, which consume it.
pub struct Run<S: Sink> { /* private */ }
impl<S: Sink> Run<S> {
    pub fn start(sink: S, ids: RunIds, page_tools: &[String]) -> Result<Self, RunError<S::Error>>;
    pub fn emit(&mut self, event: Event) -> Result<(), RunError<S::Error>>;
    pub fn finish(self, outcome: RunFinishedOutcome) -> Result<S, RunError<S::Error>>;
    pub fn fail(self, message: &str, code: Option<&str>) -> Result<S, RunError<S::Error>>;
}
impl Sequencer { pub fn check(&mut self, event: &Event) -> Result<(), SequenceError>; }

pub fn parse_input(body: &[u8], limits: &Limits) -> Result<RunAgentInput, Rejection>;
pub trait TrustPolicy { fn admit(&self, input: RunAgentInput, thread: &Thread) -> Admitted; }
pub struct Admitted { pub input: TrustedInput, pub dropped: Vec<Dropped> }
```

**D18. The types carry the life of a run. A guard carries the rest.** `start` is the only way to write `RUN_STARTED`, and `finish` and `fail` take the run by value, so nothing can follow them. `emit` refuses the three run events and passes every other event through the `Sequencer`: what opens must close, nothing is open at the finish, and a tool the page runs gets no result. Those rules cannot be types, because the standard lets several messages and tool calls be open at once. A refused event is an `Err`, never a panic. Typed helpers such as `text_start` only build an event and call `emit`.

**D19. `TrustedInput` is a different type from `RunAgentInput`.** Code that plans a run can only be handed what the policy admitted, with its history from the `ThreadStore` (AS-4). What the policy dropped becomes one `forma.input.dropped` custom event.

| Feature | Adds | Default |
|---|---|---|
| none | The types, `Run`, `Sequencer`, `sse::frame`, `parse_input`, the traits, `MemoryThreadStore`. Only serde and serde_json | on |
| `axum` | `src/channel.rs` and `src/axum.rs`: a bounded channel between the run and the response, so a page that stops reading slows the producer | off |

## 8. `forma-a2ui`

The crate is not a second engine. It checks and builds what our own server sends, and later writes it as HTML. It has no processor for incoming surfaces.

| File | One job | Owner |
|---|---|---|
| `src/generated/` | Both message directions, the common types, the catalog definition, `ErrorCode`, the Basic Catalog's settings | FORMA-475 |
| `src/pointer.rs`, `src/catalog.rs` | JSON Pointer, refusing prototype keys; `Catalog::from_json`, which never fetches a reference | FORMA-482 |
| `src/check.rs`, `src/validate.rs` | One component or one call against one catalog, with the verdicts of `engine/check.ts`; `Validator`, `ValidationConfig`, `Problem` | FORMA-482 |
| `src/surface.rs`, `src/diff.rs`, `src/action.rs` | `Surface`: components, data and actions; `diff`; `IssuedActions`, `decode_action` | FORMA-483 |
| `src/agui.rs` | The carriage of `BRIDGE.md`, and the full-paint rule | FORMA-484 |
| `src/eval/`, `src/ssr.rs` | Bindings and the standard functions, with the browser's answers; a checked surface as HTML | FORMA-508; FORMA-510 |
| `src/agent/` | The tool definition, the instructions, the repair loop, `Provider` | FORMA-514; FORMA-516 adds `agent/stream.rs` |
| `src/build.rs` | A catalog document to Rust builders | FORMA-502 |

```rust
pub struct Validator { /* one SurfaceState per surface */ }
impl Validator {
    pub fn new(catalogs: Vec<Arc<Catalog>>, config: ValidationConfig) -> Self;
    /// Checks a message against the surface it joins. On `Ok` the message is recorded. On `Err` nothing changed.
    pub fn check(&mut self, message: &AgentToRendererMessage) -> Result<(), Vec<Problem>>;
    /// The end of a run: everything referenced must have arrived.
    pub fn complete(&mut self, surface_id: &str) -> Result<(), Vec<Problem>>;
}
pub struct Problem { pub code: ErrorCode, pub surface_id: String, pub path: String, pub message: String }
pub fn diff(old: &Surface, new: &Surface) -> Vec<AgentToRendererMessage>;
pub fn decode_action(action: &serde_json::Value, issued: &IssuedActions) -> Result<DecodedAction, ActionError>;
```

**D20. `ValidationConfig` has the same fields in Rust, in snake case, and one more preset.** `ValidationConfig::outgoing()` is strict on every rule, allows a child that has not arrived while a run is open, and makes `complete` an error. It is the third column of the profile's rule table. The two validators are held to one verdict by a shared corpus in `spec/agent-ui/corpus/validation/` (FORMA-482), and the two evaluators by `spec/agent-ui/corpus/expressions/` (FORMA-508).

**D21. The differ answers with a full paint whenever it is not sure.** A property test holds it: applying the difference to the old surface gives the new one.

| Feature | Adds | Depends on | Default |
|---|---|---|---|
| none | `generated`, `pointer`, `catalog`, `check`, `validate`, `surface`, `diff`, `action` | serde, serde_json | on |
| `agui` | `src/agui.rs` | `forma-ag-ui` | off |
| `eval` | `src/eval/` | | off |
| `ssr` | `src/ssr.rs`, and turns on `eval` | `forma-ir` | off |
| `agent` | `src/agent/`. No network client | | off |
| `build` | `src/build.rs`, for a build script and the CLI | | off |

**D22. A type is generated if a vendored schema defines it. Whatever holds state or makes a decision is written by hand.** Generated in TypeScript and in Rust: from the AG-UI `schema.json`, every event, `RunAgentInput`, messages and content parts, tools, context, interrupts, resume entries, outcomes, token usage, the JSON Patch types and the reader's enforcement table; from the A2UI 1.0 schemas, the messages in both directions, the common types, the catalog definition, the capabilities, the returned data model and the 14 error codes; from the Basic Catalog document, its tables and settings types. Rust types omit an absent optional and never write `null`. Regenerating is a no-op, and a test holds that.

## 9. Byte plan

The ceiling is 48,000 bytes of JavaScript, gzip, for a page that loads both packages with all 18 components: every event family, `@getforma/ag-ui/forma`, `@getforma/a2ui`, `./basic` and `./ag-ui`. `@getforma/core` is not counted. The inspector, the testing entries, the stylesheet and `adopt.ts` are not in that page.

The starting point is the proof's code, bundled and minified with `@getforma/core` external. A bold row gives a group's minified and gzip bytes in the proof. The other rows give minified bytes per module.

| Group | In the proof | Allowance, gzip |
|---|---|---|
| **`@getforma/ag-ui`** | **17,552 and 6,393**, with 14 event types enforced | **11,500** |
| Transport, stop, timeouts, framing, limits, client | 4,695 | 2,400 |
| Enforcement and its table, for every event type | 4,222 | 2,300 |
| Sequence check, store, version, `text()`, `steps()`, `activities()` | 4,686 | 2,700 |
| `json-patch.ts` | 3,635 | 1,500 |
| `state()`, `snapshots()`, `metadata()`, `usage()`, `interrupts()`, `./forma` | new | 1,500 |
| `tools()` and the registry | new | 1,100 |
| **`@getforma/a2ui`, engine** | **13,240 and 4,602** | **14,500** |
| JSON, pointer, data model | 4,081 | 1,600 |
| Surface, component model, processor | 6,702 | 3,000 |
| `check.ts`, `topology.ts`, `validation.ts`, `limits.ts`, the message tables | new | 3,600 |
| Dynamic values, expressions, `functions.ts`, actions | 1,988 | 3,400 |
| Reports, capabilities, metadata, `define.ts` | 304 | 2,900 |
| **`@getforma/a2ui`, renderer** | **5,946**; engine and renderer together are 7,032 gzip | **6,500** |
| Kernel, context, child lists, mount | 5,946 | 4,000 |
| Binding, checks, the editing rule, accessibility, focus, fallbacks | new | 2,500 |
| **`@getforma/a2ui/basic`** | **1,084 and 604**, for 6 components | **13,000** |
| Tables for 18 components and 14 functions | new | 2,200 |
| Display set, with the default icons | 1 of its 6 is in the proof | 2,300 |
| Layout set | 4 of its 6 | 3,200 |
| Choice inputs | 1 of its 4 | 2,300 |
| Text inputs | new | 1,800 |
| The 14 functions | new | 1,200 |
| **`@getforma/a2ui/ag-ui`** | not measured alone | **1,000** |
| **Reserve** | | **1,500** |
| **Total** | **38,506 and 13,309** | **48,000** |

- A page that names only `text()`, `steps()` and `activities()` has its own line: 9,000 bytes gzip for `@getforma/ag-ui`. The proof's consumer, which does that much with 14 event types, is 6,393.
- The gate is the one ceiling, plus a ratchet per entry that only moves down (FORMA-459). The lines above are for planning: a module may pass its line while its group holds.
- A group takes from the reserve only with a note in the pull request that does it.
- Each component ticket reports its bytes per component (FORMA-489 to FORMA-492). FORMA-493 measures the whole page as soon as all 18 exist.
- `adopt.ts` gets its allowance from FORMA-507. The final ceiling is set at FORMA-499.
- Sentences for a developer go in development-only code. The production message of a report is a short template.

## 10. Seams for tickets that own no module above

A ticket named as owner, or after "adds", in a module table plugs in there. The rest plug in here.

| Ticket | Plugs in at | Without touching |
|---|---|---|
| FORMA-468, FORMA-474, FORMA-481, FORMA-485, FORMA-493, FORMA-498, FORMA-499, FORMA-515 | Harnesses and lanes. They read `profile.json`, pass `ExecutionContext.validationConfig`, read the renderer through `describeView` and `MountOptions.observe`, regenerate `generated/`, and build the page of section 9 as one bundle | Hand-written package sources |
| FORMA-487, FORMA-488 | `define.ts` makes a `Catalog<ComponentImplementation>`: a table and an `impl` per component, and a `document` | The kernel, `check.ts` |
| FORMA-494 | `packages/a2ui/gallery/`, outside the packed files | `src/` |
| FORMA-500, FORMA-503, FORMA-504, FORMA-505 | Each `Catalog` has an `id` that carries its version and a `document`. The build and the CLI write and compare them. The order of `ProcessorOptions.catalogs` is the preference, and no match is `CATALOG_NOT_FOUND`. One `defineCatalog` call gives the document and, through `src/build.rs`, the Rust builders | The engine's rules |
| FORMA-501, FORMA-512 | The build keeps a surface's entry out of the shared chunks. A `forma-server` helper sits over the `ssr` feature | The packages, the crates' default features |
| FORMA-506, FORMA-507 | Design notes beside this file. A new catalog is a new `Catalog`, in its own package | `basic/` |
| FORMA-508 to FORMA-510 | `src/eval/` and `src/ssr.rs`, with the `instanceId` and marker rules of section 5. FORMA-509 is in `forma-ir` | `validate.rs` |
| FORMA-511 | `adopt.ts` and `ComponentImplementation.adopt`. A component without `adopt`, or one that does not match, is rebuilt alone | The slots of `kernel.ts` |
| FORMA-514, FORMA-516 | `src/agent/`, which calls `Validator::check` for each message and `complete` at the end | `validate.rs` |
| FORMA-517 | `bridge/approval.ts`, over `selectInterrupts` and the Basic Catalog. The approval state stays in `src/interrupt.rs` | `families/interrupts.ts` |
| FORMA-518 | Consent in `tools.ts`: each tool declares its effect, and one with side effects asks before it runs (AS-7) | `families/tools.ts` |
| FORMA-519, FORMA-520 | `src/audit.rs`, called from `run.rs` and `trust.rs` at named points, with no message text in the default record. `ThreadStore` gains replay: snapshots at the head of a response, which the page reads as ordinary snapshots | Event contents, the reader |
| FORMA-523, FORMA-525 | `callFunction` when `execute` is absent. The inspector reads `onReport`, `observe` and the bridge | The engine |
