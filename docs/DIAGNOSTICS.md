# Diagnostics

The current [server-renderable subset and build diagnostic catalogue](../packages/compiler/docs/subset.md) live with the compiler. Native handler and browser runtime diagnostics remain below.

The text for Rust codes (BIND, LOAD, MANIFEST, RENDER, HEAD and FRAME) lives in [diagnostics-rust.json](diagnostics-rust.json). Its `codes` array must match the identifiers emitted by `crates/*/src`. Update the row in the same commit as the code. When removing a diagnostic, move its full row from `codes` to `retired` and keep its identifier reserved.

`node scripts/diagnostics-json.mjs [--ref <tag>] [--check]` combines the Rust explanations with the compiler's BUILD catalogue and the `FORMA_E_*` codes below. Each ref includes only the Rust identifiers its source emits. Earlier releases use the archived explanation and keep the same anchor. Like active rows, archived rows take their text from the working tree. Keep the remedy accurate for each release that emitted the code. If a remedy changed, label the instructions by version in the row.

Every `FORMA_E_*` code that a file under `packages/*/src` names (tests excluded) has one entry below: a `### FORMA_E_X Title` section with its why, its fix and an `#### Example`, or a row of the island adoption table with an example line under it. `packages/compiler/tests/conformance-coverage.test.ts` and `packages/cli/tests/runtime-codes.test.ts` fail until a new code has its entry, and while an entry names a code no source does.

The [pre-FORMA-101 build catalogue](archive/FORMA-101-strict-subset/docs/DIAGNOSTICS.md) preserves the superseded warning-only and placeholder behavior.

## Declared handler diagnostics (FORMA-102)

These codes are returned as structured Rust errors/warnings. Bind errors identify route/property and TypeScript/Rust source positions when available; checked-value errors include the array index in the property path. No listener should open until binds succeed, and a failed render returns no HTML.

| Code | Meaning |
|---|---|
| BIND-101 | A declared TypeScript field is absent from Rust, including an optional field. |
| BIND-102 | Rust and TypeScript field kinds differ. |
| BIND-103 | Optional Rust data cannot satisfy a required TypeScript field. |
| BIND-104 | String enum literal sets differ. |
| BIND-105 | Rust metadata is malformed, recursive or outside the closed schema. |
| BIND-106 | Declared SERVER roots are missing, duplicated, undeclared, defaulted or mistyped. |
| BIND-107 | Unknown page/route or logical manifest alias. |
| BIND-108 | A browser-only or removed route has no SSR contract. |
| BIND-109 | Logical page alias matches more than one route. |
| BIND-201 | Extra Rust field: warning; omitted from encoded data. |
| RENDER-401 | Integer outside JavaScript's exact safe range. |
| RENDER-402 | Non-finite floating point value. |
| RENDER-403 | Date outside JavaScript's supported epoch-millisecond range. |
| RENDER-404 | Value projection does not match the bound closed schema. |
| RENDER-405 | A changed development module cannot bind to the existing handler; includes BIND causes. |

See [declared props](DECLARED-PROPS.md) for optional-field precedence, safe dates and reload behavior.

### Rust refusals as JSON (FORMA-384)

With the `json` cargo feature (off by default) on `forma-ir` or `forma-server`, the Rust refusal types implement `serde::Serialize` and gain `to_json(&self) -> String`, which returns one line of JSON. Tools read these fields instead of parsing the `Display` text; the text itself is the same with the feature on or off.

| Type | Crate | Codes |
|---|---|---|
| `PropsError` | `forma-ir` (`json`) | BIND-1xx, RENDER-401..404 |
| `IrError` | `forma-ir` (`json`) | LOAD-102..108 (the refusal `IrModule::parse` returns); `route`, `prop_path`, `ts` and `rust` are always `null` |
| `RenderError` | `forma-server` (`json`, which turns on forma-ir's) | RENDER-* |
| `IrLoadError` | `forma-server` | LOAD-101..109 |
| `HeadLinkError` | `forma-server` | HEAD-101..104 |
| `FrameError` | `forma-server` | FRAME-* |

Every object has these keys; a value the error does not have is `null`, so a reader never tests whether a key exists:

| Field | Value |
|---|---|
| `code` | The stable code, such as `BIND-102`. `null` only for an `IrLoadError` built by hand without a `LOAD-` code. |
| `family` | The code before its first `-`: `BIND`, `RENDER`, `LOAD`, `HEAD`, `FRAME`. |
| `message` | The `Display` text, exactly. |
| `route` | The route pattern, or `null` (no route yet, or a refusal without one). |
| `prop_path` | The declared property path, with array indices at render; `""` is the props root. `null` when the error is not about a property. |
| `ts` | The TypeScript declaration, `{"file", "line", "col"}` (one-based, column in UTF-16 units), or `null`. |
| `rust` | The Rust declaration, `{"file", "line", "col"}` (one-based), or `null`. A BIND error carries both `ts` and `rust` when both sides declare the field. |

Some types add their own structured fields, always present on that type:

| Type | Extra fields |
|---|---|
| `RenderError` | `component_path` (island names, outermost first; `[]` outside an island), `errors` (the nested `PropsError` objects of a RENDER-405, `[]` otherwise) |
| `IrLoadError` | `ir_file` (the `.ir` file the manifest named) |
| `HeadLinkError` | `rel`, `href` (the refused link) |

Example (a BIND-102, wrapped here for reading; `to_json` emits one line):

```json
{"code":"BIND-102","family":"BIND","message":"BIND-102 route /typed props value: ...; TypeScript pages/typed.tsx:11:5; Rust src/pages.rs:20:9",
 "route":"/typed","prop_path":"value","ts":{"file":"pages/typed.tsx","line":11,"col":5},"rust":{"file":"src/pages.rs","line":20,"col":9}}
```

Field names are stable: a field is added, never renamed or removed, within a major version.

`to_json` output is JSON-escaped (quotes, backslashes and control characters) but not HTML-escaped. Values such as `message`, `href` and panic text can carry untrusted input, so a consumer that puts the line into HTML or a `<script>` element must escape `<`, `>` and `/`, and U+2028 and U+2029, itself first.

### Startup completion and explicit browser rendering

| Code | Boundary | Meaning |
| --- | --- | --- |
| BIND-110 | finalize | Declared SSR route has no verified handler; startup remains open for repair. |
| BIND-111 | bind | Registry is finalized; bind before finalization or create a fresh registry. |
| BIND-112 | startup/reload | Route names/modes changed; restart and bind the new topology. |
| RENDER-103 | browser shell | Route is absent or is not explicitly Browser. |
| RENDER-104 | document assets | Manifest or referenced resource integrity is invalid; no unchecked tag is emitted. |
| RENDER-105 | static SSR | Declared islands, executable request configuration or effective module preloads require a JavaScript entry; no response is produced. |
| RENDER-106 | filled place | The handler filled a place (`RenderCtx::with_place`) that the page does not have exactly once as an empty `<div data-forma-place="NAME"></div>` outside every island; no response is produced. |
| LOAD-109 | startup/reload | A parsed island module is paired with an empty SSR JavaScript list. Startup refuses; debug reload retains the prior valid module/manifest pair. |
| RENDER-406 | typed render | Registry has not successfully finalized; no response is produced. |

### Native island request state

| Code | Boundary | Meaning |
| --- | --- | --- |
| RENDER-501 | island snapshot | Declared ordered input mapping or projected value is invalid; includes route, component and field path. No partial page is returned. |
| RENDER-502 | island snapshot | Complete escaped UTF-8 state envelope exceeds 1,048,576 bytes, including envelope/commas/escapes. Exactly the limit is accepted. |
| RENDER-503 | keyed list row | FORMA-181 (DR-8): a `LIST` named by FMIR section `0x0006` writes each row's canonical key (`docs/parity-rules.md`, "Keyed rows") as the row root's `data-forma-key`. The render is refused, naming the LIST's bytecode offset, the zero-based row and the key path, when the row's value at the path is missing, declared twice, behind a non-object, or not a string or a safe integer; when two rows of one list execution share a canonical key (both row ordinals are named; the key itself never is, as it is row data, and each execution of a LIST, including an inner LIST under each outer row, is its own scope); when the row renders anything at its own level but exactly one root element, optionally wholly enclosed by one registered child's `<!--f:iN-->` envelope (text, a conditional or list range, a second element, an envelope beside the root); when the row closes an element it did not open or leaves one open; or when that root carries an authored `data-forma-key`, static or dynamic. A key longer than what is left of the output budget is refused before it is built, as `RENDER-301`'s output limit. The whole page is refused: no partial HTML or state envelope reaches a client that could not adopt it. The walker's `IrError::InvalidListKey` carries the same fields (`ListKeyViolation`, `ListKeyReason`). |

State is captured before an island body runs, so later list-row changes cannot alter an earlier occurrence. Only declared fields are disclosed; absent/null optional object fields are omitted and optional array positions remain null. Final response size includes the state script and all document metadata; exceeding the inherited/request output limit returns the existing `RENDER-301`. Body-only work counts remain available on that error.

### FORMA_E_MOUNT_SSR Whole-page SSR mount is retired

The DOM `mount()` target carries `data-forma-ssr`. The call throws before
component/root/effect/listener creation and does not change the target or its
contents, including an empty server-marked root. Use declared
`activateIslands({ Counter })` for SSR interaction. Browser routes and explicit
`browserOnly` islands remain supported. Public direct `hydrateIsland()` remains
a separate caller-owned API; it does not regain compiled registration authority.
This boundary is implemented in 3.0; see the [island guide](../packages/core/docs/ISLANDS.md) and [template rendering modes](../packages/create-app/docs/RENDERING-PHASES.md).

#### Example

**Input.** `mount()` is called on the root the server rendered.

```ts
mount(() => h(App), '#app'); // <div id="app" data-forma-ssr>…</div>
```

**Message.**

```text
FORMA_E_MOUNT_SSR: mount cannot render a server-marked root; use declared activateIslands
```

## Island adoption diagnostics (FORMA-104)

The 3.0 activation path uses these diagnostics for checked adoption and its
preparation/lifecycle failures. Private helpers are implementation details, not
additional callable public APIs. Ordinary CSR error handling is separate.

| Code | Boundary | Meaning and corrective action |
| --- | --- | --- |
| `FORMA_E_HYDRATE_NODE` | node matching; retained code | The expected node kind, tag or namespace does not match the served node. Keep the server and client component structure consistent; adoption does not replace the node. |
| `FORMA_E_HYDRATE_LIST_COUNT` | list matching; retained code | Server and client row counts of an unkeyed list differ. Supply the same initial rows; adoption does not trim or append rows to repair the mismatch. |
| `FORMA_E_HYDRATE_KEY` | keyed list matching (FORMA-181) | A served keyed row and the client's items do not pair by canonical key: a key on one side only, a served key twice, a served row without `data-forma-key` beside keyed rows, two client keys with the same canonical text (1 and `"1"`), or a client key outside the domain (not a string or a safe integer, or a string with an unpaired surrogate). Refused before any row runs, writing nothing. Give the client the server's rows (in any order) with their own keys. |
| `FORMA_E_HYDRATE_MARKER` | marker validation | A required marker is missing, malformed, duplicated, out of range or incorrectly nested. Preserve the compiler/native marker grammar and paired output. |
| `FORMA_E_HYDRATE_STRUCTURE` | structural validation | A claimed node/range, topology or ownership relationship is invalid or changed during preparation, or the private walker cannot validate the context. Do not move or replace the prepared structure before commit. The [private raw noscript limitation](../packages/core/docs/ADOPTION-PREPARATION.md) also uses this code. |
| `FORMA_E_HYDRATE_VALUE` | initial value/default validation | Initial text, attributes, branch/list values or normalized control defaults disagree with the served content/state, or a prepared observation was invalidated. Fix the initial server/client disagreement; do not rely on an early user edit to hide it. |
| `FORMA_E_HYDRATE_INPUT_TARGET` | early edit transfer | An edited control has no authenticated component-local reversible binding, or its edited value cannot be converted by that binding's explicit codec. Use an eligible local binding; an untouched read-only binding is allowed. Static initialization preserves edits without seeding. |
| `FORMA_E_HYDRATE_INPUT_CONFLICT` | early edit transfer | Multiple edited controls propose incompatible values for the same actual local signal. Resolve the conflicting edits before retrying; traversal order cannot choose a winner. |
| `FORMA_E_HYDRATE_EFFECT` | live callback failure | An owned effect, live binding or event callback fails after commit. Correct the throwing application callback; its adopted owner is disposed, while unrelated owners remain live. |
| `FORMA_E_HYDRATE_REF` | deferred ref failure | A deferred ref callback fails after commit. Correct the ref; its adopted owner is disposed. |
| `FORMA_E_HYDRATE_COMPONENT` | component construction | Component construction throws before commit. Correct the component; prepared subscriptions/listeners are disposed and served content is retained. |

The planned production and development notification is one bubbling
`forma:error` event from the failed island host per owner, with frozen detail:

```ts
{ island: componentName, occurrence, binding: number | null, code, path? }
```

`binding` is a deterministic island-local adoption traversal index, not an FMIR
slot, signal ordinal or identity input. It is `null` before a binding can be
identified. `path`, when available, describes structural location such as a
branch or list-row occurrence. The detail contains no props, request-state
payload, input values or thrown error object. Existing `onError`/console
reporting can be secondary; it does not replace this planned event.

For a framework mismatch or component failure before commit, the planned
failure path preserves the original nodes/content and performs only the
required `data-forma-status="error"` write, once. It does not repair, mount a
fallback, attach partial listeners or seed controls. The earlier FORMA-103
state/schema/identity preflight remains a distinct zero-write refusal. After
commit, a callback failure disposes its owner and reports once, retaining the
DOM as last written; application writes that occurred before the throw are not
claimed to be rolled back. Successful adoption records active ownership
internally and does not require a success-status or SSR-marker cleanup write.

#### Examples

Each line names what triggers the code and what is reported. `forma:error` is
the event the failed island host dispatches; its `binding` is `null` before a
binding can be identified.

- `FORMA_E_HYDRATE_NODE`: the server renders `<p>{count}</p>` where the client component renders `<span>{count}</span>`. Logged: `[forma] FORMA_E_HYDRATE_NODE (island "Counter", id=0)`.
- `FORMA_E_HYDRATE_LIST_COUNT`: the server rendered two rows of an unkeyed list and the client has three items. Logged: `[forma] FORMA_E_HYDRATE_LIST_COUNT: client has 3 items, server range exhausted after 2 prepared items (island "Todos", id=0)`.
- `FORMA_E_HYDRATE_KEY`: the served rows carry `data-forma-key="a"` and `"b"`, and the client's items are keyed `a` and `c`. Logged: `[forma] FORMA_E_HYDRATE_KEY (island "Todos", id=0)`.
- `FORMA_E_HYDRATE_MARKER`: an HTML minifier between the server and the browser strips comments, so the `<!--f:t0-->` text markers are gone. Logged: `[forma] FORMA_E_HYDRATE_MARKER (island "Counter", id=0)`.
- `FORMA_E_HYDRATE_STRUCTURE`: a page script moves a node out of the island between preparation and commit. Logged: `[forma] FORMA_E_HYDRATE_STRUCTURE (island "Counter", id=0)`.
- `FORMA_E_HYDRATE_VALUE`: the server renders `Count: 0` and the client signal starts at `1`. Logged: `[forma] FORMA_E_HYDRATE_VALUE (island "Counter", id=0)`.
- `FORMA_E_HYDRATE_INPUT_TARGET`: the user types into `<input value={label()}>`, a read-only binding, before the island activates. Logged: `[forma] FORMA_E_HYDRATE_INPUT_TARGET (island "Form", id=0)`.
- `FORMA_E_HYDRATE_INPUT_CONFLICT`: two inputs bound to the same `name` signal are both edited, to different values, before the island activates. Logged: `[forma] FORMA_E_HYDRATE_INPUT_CONFLICT (island "Form", id=0)`.
- `FORMA_E_HYDRATE_EFFECT`: an `effect()` in the island throws after commit. Dispatched: `forma:error` with detail `{ island: "Counter", occurrence: 0, binding: 1, code: "FORMA_E_HYDRATE_EFFECT" }`; the thrown error is logged as it is.
- `FORMA_E_HYDRATE_REF`: a `ref` callback throws after commit. Dispatched: `forma:error` with detail `{ island: "Counter", occurrence: 0, binding: 2, code: "FORMA_E_HYDRATE_REF" }`.
- `FORMA_E_HYDRATE_COMPONENT`: the component function throws while it is constructed, before commit. Dispatched: `forma:error` with detail `{ island: "Counter", occurrence: 0, binding: null, code: "FORMA_E_HYDRATE_COMPONENT" }`; the served content stays.

## Expression diagnostics

The runtime (`@getforma/core/runtime`) evaluates the expressions in `data-*`
attributes and `data-on:` handlers with an allowlist grammar, never `eval`. A
refused expression writes nothing. It is logged as
`[FormaJS] expression not evaluated` (or `handler not evaluated`) with the code
and the column, recorded once in `getDiagnostics()` and dispatched as
`formajs:diagnostic` on `window`; the element gets `data-forma-expr-error` (or
`data-forma-handler-error`). The rest of the mount keeps running.

### FORMA_E_SYNTAX An expression does not parse

The text of an expression or handler is not valid in the expression grammar: an unterminated string, template or block, a malformed number, an unexpected character or token, a missing `;` between handler statements, or nothing at all. The binding is refused before it runs. Fix the text at the column the message names.

#### Example

**Input.** An expression stops after an operator.

```html
<p data-text="{count +}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 8: count +
  FORMA_E_SYNTAX: unexpected end of expression
```

### FORMA_E_UNSUPPORTED An expression uses a form the grammar does not offer

The expression parses as JavaScript but uses a form this grammar leaves out: an arrow function with a block body, destructured, default or rest parameters, an arrow anywhere but the first argument of an array method, a handler statement that is not an assignment, update, `if` or call, an assignment to something that is not a name or a property path, or a directive with no name such as `data-bind:`. It is refused when the binding is compiled. Rewrite it with the forms the grammar offers, or move the logic into a computed value in your state.

#### Example

**Input.** A `map` callback with a block body.

```html
<p data-text="{items.map(x => { return x })}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 16: items.map(x => { return x })
  FORMA_E_UNSUPPORTED: an arrow function body must be a single expression — block bodies are not supported
```

### FORMA_E_LIMIT An expression is larger than the grammar allows

A parse-time limit was exceeded: the expression's length, node count or nesting depth, the number of arguments to a call, the parameters or nesting of arrow functions, or the elements of an array literal or keys of an object literal. The limits keep every expression cheap to parse and walk. Split the expression, or compute the value in your state and bind the result.

#### Example

**Input.** A call with more arguments than a call may take.

```html
<p data-text="{Math.max(a, b, c, d, e)}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 9: Math.max(a, b, c, d, e)
  FORMA_E_LIMIT: a call takes at most 4 arguments
```

### FORMA_E_UNRESOLVED A name is not declared in the scope

An identifier names nothing in the element's scope: not a state key, a computed, a list item or a built-in the grammar offers. Expressions cannot reach globals such as `window` or `document`, and an unknown name is refused, never read as `undefined`. Declare the name in `data-forma-state` (or the list or computed that should supply it), or correct its spelling.

#### Example

**Input.** An expression reads a browser global.

```html
<p data-text="{window.location}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 1: window.location
  FORMA_E_UNRESOLVED: "window" is not declared in this scope — expressions cannot reach globals
```

### FORMA_E_KEY_DENIED A property name is never accessible

The property key is one the grammar never reads or writes, whatever the value: `__proto__`, `constructor`, `prototype` and the other deny-listed names, a symbol, or a name longer than the key limit. These keys lead to prototypes and functions, so they are refused before the value is looked at. Rename the field in your state if it uses one of these names.

#### Example

**Input.** An expression reads `__proto__`.

```html
<p data-text="{user.__proto__}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 6: user.__proto__
  FORMA_E_KEY_DENIED: property "__proto__" is never accessible
```

### FORMA_E_PROPERTY_DENIED A property read is refused for this value

The property is not readable on this kind of value: a string property other than `length` or an index, a method read without calling it, an element, event, `classList` or `style` property that is not on its allowlist, or an element, event or other host value used as text or concatenated. A refused read is reported, never answered with `undefined`. Read a property the allowlist offers, or call the method if it is one.

#### Example

**Input.** An expression reads `innerHTML` from the element.

```html
<p data-text="{$el.innerHTML}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 4: $el.innerHTML
  FORMA_E_PROPERTY_DENIED: $el.innerHTML is not on the element allowlist
```

### FORMA_E_METHOD_DENIED No allowlisted method of that name

The method is not on the allowlist for the value it is called on: strings, numbers, arrays, objects, elements, events, `classList` and `style` each offer a fixed set, and a method outside it cannot be called. Use a method the allowlist offers for that value, or compute the result in your state.

#### Example

**Input.** A string method that is not offered.

```html
<p data-text="{name.big()}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 9: name.big()
  FORMA_E_METHOD_DENIED: no method "big" is offered for a string value
```

### FORMA_E_CALL_DENIED The call target is not callable

The expression calls something the grammar does not offer as a callable: a value held in state (functions in state are never invoked), an element or other host value passed as an argument, or an argument that should be an arrow function or allowlisted built-in and is not. Call an allowlisted method or built-in, and pass plain values as arguments.

#### Example

**Input.** A state value is called as a function.

```html
<p data-text="{count()}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 6: count()
  FORMA_E_CALL_DENIED: "count" is not a callable this grammar offers — a value held in state is never invocable
```

### FORMA_E_CALL_FAILED An allowlisted call or DOM write threw

The call was allowed and the native it runs threw on its arguments (`JSON.parse('{')`, `(1).toFixed(500)`, a selector the DOM cannot parse); a DOM write the browser refused, the runtime's own or a handler's; a DOM method's promise rejected; or a value whose `toString` is not a function was about to be converted. The message names the call and the error. Check the arguments the message names, and guard the call in the expression or validate the value in your state.

#### Example

**Input.** `JSON.parse` of a string that is not JSON.

```html
<div data-forma-state='{"raw": "{"}'><p data-text="{JSON.parse(raw)}"></p></div>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 11: JSON.parse(raw)
  FORMA_E_CALL_FAILED: JSON.parse() threw SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)
```

### FORMA_E_ASSIGN_DENIED The assignment target is not writable

A handler assigns to something it cannot write: a name that is not a writable state key in the scope, an array's `length`, an accessor property, a property of `null` or of a value that is not an object, or an element, `style` or other host property that is not writable. Assign to a state key declared in the scope, or to a property the allowlist lets a handler write.

#### Example

**Input.** A handler truncates an array through its length.

```html
<button data-on:click="{items.length = 0}">Clear</button>
```

**Message.**

```text
[FormaJS] handler not evaluated at column 6: items.length = 0
  FORMA_E_ASSIGN_DENIED: array length is not writable
```

### FORMA_E_BUDGET An evaluation exceeded its budget

An evaluation ran past an evaluation-time limit: its step budget, its allocation budget (a string or array too large, `repeat()` or `flat()` past their caps, an index that would grow an array too far), a `data-list` whose rows times their weight passes the cap, a value nested more than 100 deep, or more than 32 evaluations nested inside one another. An evaluation that may fit in a later task is retried there before it is reported. Reduce the work: page or filter large lists, and compute large values in your state, not in the expression.

#### Example

**Input.** A `repeat()` that would allocate too much.

```html
<p data-text="{'ab'.repeat(100000000)}"></p>
```

**Message.**

```text
[FormaJS] expression not evaluated at column 12: 'ab'.repeat(100000000)
  FORMA_E_BUDGET: string.repeat would exceed the 250000-unit allocation budget
```

## Tiered mount diagnostics

`mountMarkup(root, trustedHtml(markup), { tier, grants })` from
`@getforma/core/runtime` mounts generated or third-party markup with only the
grants it names (`fetch`, `dom`, `navigate`). Argument errors throw a
`TypeError` whose message starts `[forma] <code>:` and whose `code` property
is the code. A denied grant or refused markup is reported whatever the
diagnostics setting says: logged once, recorded in `getDiagnostics()` and
dispatched as `formajs:diagnostic` with its `code` and the mount's name and
tier. The rest of the mount keeps running.

### FORMA_E_MOUNT_ARGS The mount call's arguments are invalid

`mountMarkup()` or a handle's `update()` was given an argument it does not accept: a root that is not an element, markup that is not a `trustedHtml()` value, a tier other than `compiled`, `reviewed` or `unreviewed`, grants on an unreviewed mount, grants that are not an object, a `fetch` grant without paths or with an unknown method, path or timeout, or an invalid `config.exprBudget`. Nothing is mounted. Pass the arguments the message names in the shape `mountMarkup()` documents.

#### Example

**Input.** The markup is a plain string.

```ts
mountMarkup(root, '<p>Hello</p>', { tier: 'reviewed' });
```

**Message.**

```text
[forma] FORMA_E_MOUNT_ARGS: the markup must be trustedHtml()
```

### FORMA_E_MOUNT_ORIGIN An unreviewed mount outside an opaque-origin frame

An unreviewed mount renders only where the page's origin is opaque (`origin` is `"null"`), such as a sandboxed iframe without `allow-same-origin`, so its markup cannot reach the application's storage or cookies. Nothing is mounted. Mount unreviewed markup inside a sandboxed frame, or review the markup and mount it as `reviewed`.

#### Example

**Input.** An unreviewed mount in the application's own document.

```ts
mountMarkup(root, trustedHtml(generated), { tier: 'unreviewed' });
```

**Message.**

```text
[forma] FORMA_E_MOUNT_ORIGIN: an unreviewed mount renders only in an opaque-origin frame
```

### FORMA_E_MOUNT_TWICE The root is already mounted

`mountMarkup()` was called on a root that already holds a live mount. A root has one mount at a time, so the second call is refused and the first keeps running. Call `update()` on the handle the first call returned, or `unmount()` it before mounting again.

#### Example

**Input.** The same root is mounted twice.

```ts
mountMarkup(root, trustedHtml(a), { tier: 'reviewed' });
mountMarkup(root, trustedHtml(b), { tier: 'reviewed' });
```

**Message.**

```text
[forma] FORMA_E_MOUNT_TWICE: this root is already mounted; update() its handle
```

### FORMA_E_MOUNT_GONE The mount was unmounted

`update()` was called on a handle after its `unmount()`. The mount's scopes and listeners are gone, so there is nothing to update. Mount again with `mountMarkup()`, and drop the old handle when you unmount it.

#### Example

**Input.** An update after unmount.

```ts
const handle = mountMarkup(root, trustedHtml(a), { tier: 'reviewed' });
handle.unmount();
handle.update(trustedHtml(b));
```

**Message.**

```text
[forma] FORMA_E_MOUNT_GONE: mount-1 was unmounted
```

### FORMA_E_GRANT_DOM The mount grants no dom

Under a tiered mount without the `dom` grant, an expression reached an element outside the mount root (through a property, a method's result, an event or `$refs`), or passed a selector that reads past the element (a combinator, `:scope`, `:has()` and the like) to `matches()`, `closest()`, `querySelector()` or `querySelectorAll()`. Grant `dom` to the mount if it should read the page, or keep the expression on the mount's own elements with a local selector.

#### Example

**Input.** A selector with a descendant combinator, without `dom`.

```html
<p data-on:click="{$el.matches('main p')}"></p>
```

**Message.**

```text
[FormaJS] handler not evaluated at column 12: $el.matches('main p')
  FORMA_E_GRANT_DOM: $el.matches() reads past the element (no dom grant)
```

### FORMA_E_GRANT_NAVIGATE The mount grants no navigate

Under a tiered mount without the `navigate` grant, a handler called `$el.click()`, which can follow a link or submit a form, or `$dispatch()` with an activation event such as `click` or `submit`. The call is never made. Grant `navigate` to the mount if it should navigate, or handle the action without a click.

#### Example

**Input.** `$el.click()` in a mount without `navigate`.

```html
<a href="/next" data-on:click="{$el.click()}">Next</a>
```

**Message.**

```text
[FormaJS] handler not evaluated at column 10: $el.click()
  FORMA_E_GRANT_NAVIGATE: $el.click() (no navigate grant)
```

### FORMA_E_GRANT_FETCH The fetch grant does not cover the request

Under a tiered mount, a `data-fetch` asks for a request its `fetch` grant does not cover: the mount grants no fetch, the method is not in `fetch.methods`, or the URL's path is not under `fetch.paths` (including a path that hides a separator in an escape). The request is never sent, polled or registered for `$refetch`, and its `error:` target receives `data-fetch denied: <reason>`. Grant the path and method in the mount's `fetch` grant, or fetch a path it already covers.

#### Example

**Input.** A `data-fetch` in a mount with no `fetch` grant.

```html
<div data-fetch="GET /api/user → user |error:failed"></div>
```

**Message.**

```text
[FormaJS] the mount grants no fetch: GET /api/user → user |error:failed
formajs:diagnostic { kind: "grant-denied", code: "FORMA_E_GRANT_FETCH", grant: "fetch", mount: "mount-1", tier: "reviewed", … }
```

### FORMA_E_UNREVIEWED_LINK Unreviewed markup carries a link element

An unreviewed mount renders no `<link>`: it can load styles or resources from anywhere. The element is removed and reported, and the rest of the markup renders. If one reaches the document after the strip, the mount throws this code and clears the root. Remove the `<link>` from the generated markup, or review the markup and mount it as `reviewed`.

#### Example

**Input.** Generated markup with a stylesheet link.

```html
<link rel="stylesheet" href="https://example.com/x.css"><p>Hi</p>
```

**Message.**

```text
[FormaJS] unreviewed markup renders no <link>: removed: <link rel="stylesheet" href="https://example.com/x.css">
formajs:diagnostic { kind: "markup-refused", code: "FORMA_E_UNREVIEWED_LINK", tier: "unreviewed", … }
```

### FORMA_E_UNREVIEWED_SRCDOC Unreviewed markup carries a srcdoc

An unreviewed mount renders no `srcdoc`: an `<iframe srcdoc>` parses a child document the mount cannot inspect. The attribute is removed, a binding that would write one is refused, and each is reported. If one reaches the document after the strip, the mount throws this code and clears the root. Remove `srcdoc` from the generated markup.

#### Example

**Input.** Generated markup with an inline frame document.

```html
<iframe srcdoc="<p>child</p>"></iframe>
```

**Message.**

```text
[FormaJS] unreviewed markup renders no srcdoc: removed: <iframe srcdoc="<p>child</p>"></iframe>
formajs:diagnostic { kind: "markup-refused", code: "FORMA_E_UNREVIEWED_SRCDOC", tier: "unreviewed", … }
```

### FORMA_E_UNREVIEWED_HANDLER Unreviewed markup carries an event handler attribute

An unreviewed mount renders no inline event handler attribute such as `onclick`: it would run script outside the expression grammar. The attribute is removed and reported. If one reaches the document after the strip, the mount throws this code and clears the root. Use a `data-on:` handler, which the grammar checks, instead.

#### Example

**Input.** Generated markup with an `onclick`.

```html
<button onclick="go()">Go</button>
```

**Message.**

```text
[FormaJS] unreviewed markup renders no handler attribute onclick: removed: <button onclick="go()">Go</button>
formajs:diagnostic { kind: "markup-refused", code: "FORMA_E_UNREVIEWED_HANDLER", tier: "unreviewed", … }
```

### FORMA_E_UNREVIEWED_URL Unreviewed markup carries a script URL

An unreviewed mount renders no URL attribute whose value has a script scheme (such as `javascript:`), judged against its element's tag. The attribute is removed and reported. If one reaches the document after the strip, the mount throws this code and clears the root. Use an `http:` or `https:` URL, or a `data-on:` handler for the action.

#### Example

**Input.** Generated markup with a `javascript:` link.

```html
<a href="javascript:go()">Go</a>
```

**Message.**

```text
[FormaJS] unreviewed markup renders no script URL in href: removed: <a href="javascript:go()">Go</a>
formajs:diagnostic { kind: "markup-refused", code: "FORMA_E_UNREVIEWED_URL", tier: "unreviewed", … }
```

## Markup diagnostics

Raw markup reaches the DOM only as a `trustedHtml()` value, and `h()` never
creates a script. These refusals throw a `TypeError` before any DOM write, in
development and production builds alike.

### FORMA_E_RAW_INNER_HTML Raw markup for innerHTML is not trustedHtml

`dangerouslySetInnerHTML` (in `h()`, JSX or island adoption) was given a value that is not `{ __html: trustedHtml(...) }`, such as a plain string. Nothing is written. Wrap markup you have checked in `trustedHtml()`: `dangerouslySetInnerHTML={{ __html: trustedHtml(html) }}`.

#### Example

**Input.** A plain string as `__html`.

```tsx
<div dangerouslySetInnerHTML={{ __html: '<b>hi</b>' }} />
```

**Message.**

```text
FORMA_E_RAW_INNER_HTML: dangerouslySetInnerHTML requires trustedHtml(), got string
```

### FORMA_E_RAW_SET_HTML Raw markup for setHTMLUnsafe is not trustedHtml

`setHTMLUnsafe(el, html)` from `@getforma/core` was given markup that is not a `trustedHtml()` value. Nothing is written. Pass `trustedHtml(html)` for markup you have checked.

#### Example

**Input.** A plain string.

```ts
setHTMLUnsafe(el, '<b>hi</b>');
```

**Message.**

```text
[forma] FORMA_E_RAW_SET_HTML: setHTMLUnsafe requires trustedHtml()
```

### FORMA_E_RAW_TEMPLATE Raw markup for a template is not trustedHtml

`template()` or `templateMany()` from `@getforma/core` was given markup that is not a `trustedHtml()` value. The same code guards the compiler's cached templates. Nothing is parsed. Pass `trustedHtml(html)` for markup you have checked.

#### Example

**Input.** A plain string.

```ts
template('<li>row</li>');
```

**Message.**

```text
[forma] FORMA_E_RAW_TEMPLATE: template requires trustedHtml()
```

### FORMA_E_RAW_RECONCILE Raw markup for the reconciler is not trustedHtml

The runtime's markup reconciler, which `mountMarkup()` and a handle's `update()` use, was handed markup that is not a `trustedHtml()` value. The public calls refuse plain strings first with `FORMA_E_MOUNT_ARGS`, so this code is a second line of defence behind them. Pass `trustedHtml(markup)` to `mountMarkup()` and `update()`.

#### Example

**Input.** The runtime's internal reconciler (from `createReconciler()`) is handed a plain string.

```ts
reconcile(root, '<p>Hello</p>'); // internal; mountMarkup() refuses this first
```

**Message.**

```text
[forma] FORMA_E_RAW_RECONCILE: reconcile requires trustedHtml()
```

### FORMA_E_RAW_SRCDOC A srcdoc value is not trustedHtml

An `<iframe srcdoc>` was set through `h()`, JSX, `setAttr()` or island adoption with a value that is not a `trustedHtml()` value. `srcdoc` is a whole HTML document, so it follows the raw markup rule. Nothing is written. Pass `trustedHtml(doc)` for a document you have checked.

#### Example

**Input.** A plain string as `srcdoc`.

```tsx
<iframe srcdoc="<p>child</p>" />
```

**Message.**

```text
[forma] FORMA_E_RAW_SRCDOC: srcdoc requires trustedHtml()
```

### FORMA_E_RUNTIME_SRCDOC A runtime binding would write srcdoc

A `data-bind:srcdoc` binding, or a `srcdoc` attribute in a `data-list` row template, would write an iframe document from an expression. An expression's value is never trusted markup, so the binding is refused and reported and the attribute removed. Use `h()` with a `trustedHtml()` value for the frame's document.

#### Example

**Input.** A `srcdoc` bound from state.

```html
<iframe data-bind:srcdoc="{doc}"></iframe>
```

**Message.**

```text
[FormaJS] FORMA_E_RUNTIME_SRCDOC: srcdoc is refused; use h() with trustedHtml(): data-bind:srcdoc="{doc}"
```

### FORMA_E_SCRIPT_ELEMENT h() is asked for a script element

`h('script')` (or `<script>` in JSX) is refused: components never create scripts, so markup they build cannot carry code. Load code through the page's bundle, as an import of the module that needs it.

#### Example

**Input.** A component renders a script.

```tsx
<script>{'track()'}</script>
```

**Message.**

```text
[forma] FORMA_E_SCRIPT_ELEMENT: h('script') is refused; load code through the page's bundle
```

### FORMA_E_COMPILED_BINDING Compiled template code binds outside its initializer

Code the compiler emits for a cached template registered a binding after its initializer returned, or at a slot the template does not have. This happens only when compiled output was edited by hand or runs against a different `@getforma/core` than the one it was compiled for. Rebuild the application with the compiler that matches the installed `@getforma/core`, and do not edit its output.

#### Example

**Input.** A compiled template's initializer writes slot 3 of a template with two bindings.

```ts
__createCompiledTemplate(markup, (bind) => { bind(3, value); });
```

**Message.**

```text
FORMA_E_COMPILED_BINDING: binding outside its initializer or invalid slot
```

## Island state diagnostics

Before an island activates, its server state block and document claim
(`data-forma-island`, `data-forma-component`, `data-forma-h`) are
checked against the compiled registration. A refusal is logged as
`[forma] <code>: <detail>`, nothing in the island is adopted, and other
islands still activate.

### FORMA_E_ISLAND_STATE The island state block is missing or invalid

The page's island state could not be read: the first head state block is missing, larger than one MiB, not JSON or not a v1 envelope, an island's entry is invalid or unavailable, or a navigation owner exceeds 10,000 elements or 200 islands. The page and the server that rendered it disagree, or something altered the head. Serve the page exactly as the server rendered it, with its state block in the head and under one MiB.

#### Example

**Input.** A proxy rewrites the head and drops the state block.

```html
<head><!-- state block removed --></head>
```

**Message.**

```text
[forma] FORMA_E_ISLAND_STATE: missing first head state block
```

### FORMA_E_ISLAND_SCHEMA The island state does not match its props schema

An island's state entry does not match the props schema its compiled registration declares: a required field is missing or holds a value of another type (undeclared fields are ignored). The server and the client bundle were built from different versions of the island. Deploy the server and the client bundle from the same build.

#### Example

**Input.** The server sends `count` as a string to an island compiled for a number.

```json
{"count": "3"}
```

**Message.**

```text
[forma] FORMA_E_ISLAND_SCHEMA: state does not match the declared props schema
```

### FORMA_E_ISLAND_IDENTITY The island does not match its document claim

An island's root, state and compiled digests differ, its state occurrence is out of range, it moved outside the document it was validated in or changed before activation, or a navigation owner or outlet is not the one that was prepared. The page, its state and the bundle do not belong together, or a script changed the island before it activated. Serve the page, its state and its bundle from one build, and do not move or rewrite island roots before activation.

#### Example

**Input.** The page was rendered by a newer build than the bundle that activates it.

```html
<div data-forma-island="…" data-forma-component="Counter" data-forma-h="a1b2c3d4e5f60718">…</div>
```

**Message.**

```text
[forma] FORMA_E_ISLAND_IDENTITY: root, state and compiled digests differ
```

### FORMA_E_ISLAND_REGISTRATION The island has no compiled registration

The component the page names in `data-forma-component` is not an own key of the registry passed to `activateIslands()`, or the registered component carries no compiled registration (it was not compiled as an island), or the compiled metadata or props schema is invalid. Pass every island component the page names to `activateIslands({ ... })`, imported from the compiled build.

#### Example

**Input.** The page names `Counter` and the registry does not include it.

```ts
activateIslands({ Clock });
```

**Message.**

```text
[forma] FORMA_E_ISLAND_REGISTRATION: missing own compiled registration
```

## Catalog diagnostics

An A2UI catalog is declared in `catalog.ts`, and its files are written beside it: see [DEFINITION.md](design/agent-ui/DEFINITION.md). `forma catalog check` changes nothing and finds what is wrong with an application's catalogs. `forma catalog build` writes the files, and refuses with the first two codes. Each finding is an error, and the command exits 2.

### FORMA_E_CATALOG_DECLARATION The declaration of a catalog is refused

catalog.ts cannot be bundled or run, or declares something that no page, server or model could use. No file was written. The message says what is wrong, at the line of the call that is. Correct the declaration at that place, then run forma catalog build.

#### Example

**Input.** A rule names a setting that is not there.

```ts
// src/catalogs/reports/catalog.ts
derive: { 'rows.current': keyIn('selectd') },
```

**Message.**

```text
admin/src/catalogs/reports/catalog.ts:25:29 FORMA_E_CATALOG_DECLARATION The declaration of a catalog is refused
  message: "SummaryTable: derive[\"rows.current\"] names \"selectd\", which is not a setting. There is title, rows, asOf, selected, select"
```

### FORMA_E_CATALOG_PUBLISHED A published catalog changed without a new id

published/ beside catalog.ts holds a document that was released under this id or this version, and the declaration now says something else. Pages in use were built with the released one and are cached, so under the same id they would refuse, or misread, what a newer server sends. A better sentence is a change too. No file was written. Give the changed catalog the id that the message names, and keep the file in published/. Or take the change back.

#### Example

**Input.** The catalog was released as v1, and a sentence was improved.

```ts
// src/catalogs/notes/catalog.ts, still with the id https://example.com/catalogs/notes/v1/catalog.json
props: { text: [bound(string), 'The text of the note.'] },
```

**Message.**

```text
admin/src/catalogs/notes/catalog.ts:11:16 FORMA_E_CATALOG_PUBLISHED A published catalog changed without a new id
  message: "\"https://example.com/catalogs/notes/v1/catalog.json\" is published, and a published catalog never changes: pages in use were built with it. Since published/v1.json, Note.text.description was \"The words of the note.\" and is \"The text of the note.\". Give the changed catalog the id \"https://example.com/catalogs/notes/v2/catalog.json\" and keep published/v1.json, or take the change back"
```

### FORMA_E_CATALOG_OUTDATED The generated files of a catalog are out of date

The files in generated/ are not what catalog.ts and the installed @getforma/a2ui give now, so the page, the server and the model may each work from another catalog. The declaration or a view was edited, or the package was updated, and the files were not written again. Run forma catalog build, look at the difference, and commit the files.

#### Example

**Input.** A setting was added to `catalog.ts`, and nothing was run after it.

```sh
forma catalog check
```

**Message.**

```text
admin/src/catalogs/notes/catalog.ts FORMA_E_CATALOG_OUTDATED The generated files of a catalog are out of date
  message: "generated/catalog.json, generated/types.ts, generated/page.ts, generated/instructions.md are out of date"
```

### FORMA_E_CATALOG_RELEASE_EDITED A released catalog document was edited

A file in published/ does not say what it said in the commit it was compared with. Pages in use still have the released document, and nothing else can tell that this copy of it changed. How the file is laid out does not count. Check out the file from that commit again, and release the change as a new version.

#### Example

**Input.** The released document was changed together with the declaration, so the two agree.

```sh
git diff --stat   # published/v1.json | 2 +-
forma catalog check
```

**Message.**

```text
admin/src/catalogs/notes/published/v1.json FORMA_E_CATALOG_RELEASE_EDITED A released catalog document was edited
  message: "published/v1.json does not hold what it held in commit 3f2a1c9b04de"
```

### FORMA_E_CATALOG_RELEASE_GONE A released catalog document is gone

A file in published/ that the compared commit has is no longer there. The server stops serving that version, its address stops leading to a document, and nothing stops another catalog from taking the id. Check out the file from that commit again while a page may still name the version. When its time is over, commit the deletion: the next check compares with that commit.

#### Example

**Input.** The folder was tidied up.

```sh
git rm src/catalogs/notes/published/v1.json
forma catalog check
```

**Message.**

```text
admin/src/catalogs/notes/published/v1.json FORMA_E_CATALOG_RELEASE_GONE A released catalog document is gone
  message: "published/v1.json was there in commit 3f2a1c9b04de"
```

## Network diagnostics

### FORMA_E_FETCH_REQUEST A data-fetch failed before a response

A `data-fetch` request rejected before any response: the network failed, the browser blocked it (CORS, a mixed-content or CSP rule), or a server redirected a request that a mount's `fetch` grant covers, since redirects are not followed there. The browser does not say which, so the message does not either. The text goes to the directive's `error:` target, and its `loading:` target turns false. Check the request in the browser's network panel, and serve the data at the URL the grant names, without a redirect.

#### Example

**Input.** The server is unreachable.

```html
<div data-fetch="GET /api/items → items |error:failed"></div>
```

**Message.**

```text
FORMA_E_FETCH_REQUEST: data-fetch failed before a response; redirects are not followed
```

### FORMA_E_SW_INTEGRITY A protected asset failed the service worker's check

The service worker that `@getforma/build` generates checks every immutable script, stylesheet and WebAssembly file it serves against the hash recorded at build time. A response whose bytes differ is refused, so the page's request for that asset fails. The file was changed after the build (by a CDN, proxy or minifier), or files from two builds were deployed together. Serve the build output byte for byte, and deploy all of its files together.

#### Example

**Input.** A CDN re-minifies `assets/app.3f2a1c.js` after deploy.

```text
GET /assets/app.3f2a1c.js
```

**Message.**

```text
TypeError: FORMA_E_SW_INTEGRITY: protected asset verification failed
```
