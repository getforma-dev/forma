# A page without `conversation`

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

`conversation` of `@getforma/a2ui/conversation` makes a client, an engine and a bridge, and sends every request
itself. This page is the reference for those parts, for a page that needs only some of them or wants one in its own
hands: a chat in words alone, a state that the page keeps and sends, A2UI that travels another way. Each part stands
with code that a test runs. For a page that an agent draws into, start with [A conversation](conversation.md): it
holds what is easy to get wrong here, and `talk.client`, `talk.processor`, `talk.bridge` and `talk.surfaces` are the
parts of this page.

| Part | Of | What it does |
|---|---|---|
| [The client and its store](#the-client-and-its-store) | `@getforma/ag-ui` | Sends a request, reads the stream of events, and holds the thread |
| [The processor](#the-processor-and-rendersurfaces) | `@getforma/a2ui` | Takes the messages of A2UI, and draws their surfaces |
| [The bridge](#the-bridge-and-its-requests) | `@getforma/a2ui/ag-ui` | Joins the two: a run draws, and a request says what the page shows |
| [The takeover](#a-surface-that-a-server-drew) | `@getforma/a2ui/adopt` | Makes what a server drew into the first HTML live |
| [The forms](#questions-as-forms-renderinterrupts) | `@getforma/a2ui/approvals` | Draws what an agent stops to ask |
| [The registry](#tools-of-the-page) | `@getforma/ag-ui` | Runs the tools of the page, and asks the person first |

## The client and its store

```ts
// words.ts
import { createAgUiClient, selectMessages, text } from '@getforma/ag-ui';

export const client = createAgUiClient({ url: '/agent', families: [text()] });
const threadId = crypto.randomUUID();

const said = document.querySelector('#said')!;
client.store.subscribe(() => {
  said.textContent = selectMessages(client.store).map(({ content }) => String(content)).join('\n');
});

export const ask = (question: string) => client.run({
  threadId,
  runId: crypto.randomUUID(),
  messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content: question }],
});
```

`run` gives a `RunResult` when the run is over, and rejects only when a run is already open on this client.

| `status` | What happened |
|---|---|
| `finished` | The agent said so, in the last run of the response. `store.outcome()` tells a cancelled or interrupted run from a complete one |
| `failed` | The agent reported an error. `failure` has the `message`, the `code` and the `metadata` of its `RUN_ERROR` |
| `rejected` | The request failed, or the stream broke the standard or passed a cap. `failure.kind` says which |
| `truncated` | The stream was cut or went silent. What came before the cut is still there |
| `aborted` | `stop()`, `dispose()`, or the page went away |

After an HTTP error `failure` has its `status`, the `message` and `code` of its body, and `retryAfter`: the seconds
of the server's `Retry-After`. It is absent when the server sent none, one that cannot be read, or one of more than
23 days. [Troubleshooting](troubleshooting.md) has every kind and every code.

- **The endpoint is on the page's own origin.** `limits` of the options changes a cap and cannot remove one.
- **After a lost connection, send the same request again**, with a new `runId`. That holds for a question, for tool
  results and for answers: a server with `forma-ag-ui` counts each of them once.
- **A request has a limit too.** With that server it is 2 MiB, and past it every request fails with
  `BODY_TOO_LARGE`. The server has the history, so a page with a long conversation may send only its latest
  messages: what the person said last and all that follows it. Go by bytes, and not by the number of messages.
- **One client serves one thread**, because its store holds that thread's messages and state. A page with many
  single runs, each on a thread of its own, makes a client for each:

```ts
// summary.ts
import { createAgUiClient, selectMessages, text } from '@getforma/ag-ui';

/** One run on a thread of its own, with a client of its own. */
export async function summarize(report: string): Promise<string> {
  const client = createAgUiClient({ url: '/agent', families: [text()] });
  const { status, failure } = await client.run({
    threadId: crypto.randomUUID(),
    runId: crypto.randomUUID(),
    messages: [{ id: crypto.randomUUID(), role: 'user', content: report }],
  });
  const answer = selectMessages(client.store).filter(({ role }) => role === 'assistant');
  client.dispose();
  if (status !== 'finished') throw new Error(failure?.message ?? status);
  return answer.map(({ content }) => String(content)).join('\n');
}
```

## The families of events

A page names the event families that it reads, and a bundler leaves the others out. An event that no family reads
still reaches `onEvent` of a run, checked.

| Family | Read it with | What it does |
|---|---|---|
| `text()` | `selectMessages` | Messages, put together from their pieces |
| `steps()` | `selectSteps` | The phases of a run. One is `open` until it has finished. When the run failed first it is `unfinished` |
| `activities()` | `selectActivities` | Activities and the changes to them. A surface travels as one |
| `tools(registry)` | `selectToolCalls`, `selectPendingToolCalls` | Tool calls, and [the tools that the page runs](#tools-of-the-page) |
| `interrupts()` | `selectInterrupts`, `selectAnswerable` | What the agent asks before it goes on. Without it the client does not hold the next request back, and the server asks again each time |
| `state()` | `selectState` | The state shared with the agent: whole copies, and changes as JSON Patch. It goes back with the next request, so the server has to allow it |
| `snapshots()` | `store.conversation()` | The conversation as the agent restates it, which is how a thread comes back after a reload |
| `metadata()` | `message.metadata` | Gathers the metadata of each event onto the message or tool call that it builds. Name it last |
| `usage()` | `selectUsage` | The tokens that the last run used, for each provider and model and in total. An absent count is unknown, and not zero |

What a selector gives is for reading only. An object that did not change is the same object as before. A snapshot
of a state or an activity, or the `state` of a request, is compared as a whole: one that differs replaces every
object in it.

## A store that is drawn with Forma

`mirror` of `@getforma/ag-ui/forma` makes a tracked getter from any selector. What reads it runs again only when the
selected value changed, and a mirror ends with the root, effect or component that it is made in.

```ts
// said.ts
import { createComputed, createList, h } from '@getforma/core';
import { selectMessages, selectUsage } from '@getforma/ag-ui';
import { mirror } from '@getforma/ag-ui/forma';
import { client } from './words.js';

const messages = mirror(client.store, selectMessages);
const ids = mirror(client.store, store => selectMessages(store).map(({ id }) => id));
export const tokens = mirror(client.store, store => selectUsage(store)?.total.totalTokens);

export const list = createList(ids, id => id, id => {
  const own = createComputed(() => messages().find(message => message.id === id));
  return h('li', null, () => String(own()?.content));
});
```

## The processor, and `renderSurfaces`

The engine takes messages of A2UI, however they travel, and `renderSurfaces` draws each surface into an element, in
a frame with your label that no message can change or cover.

```ts
// surface.ts
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const processor = new MessageProcessor({ catalogs: [basicCatalog] });
export const views = renderSurfaces(processor, document.querySelector('main')!, { label: 'Reports assistant' });
processor.onAction(action => { /* send it to the agent */ });
processor.onReport(report => { /* what went wrong, for you and for the agent */ });

// One message that draws something. Give the processor each list of messages as it arrives.
const orders = { id: 'root', component: 'Text', text: '4 orders' };
processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 'orders', catalogId: basicCatalog.id, components: [orders] } }]);
// The agent is done. After a run that broke off it is processor.settle().
processor.complete();
```

| | |
|---|---|
| The end of a run | [The bridge](#the-bridge-and-its-requests) knows it. Without the bridge call `processor.complete()`, or `processor.settle()` when the run broke off, or nobody can say that a part is missing |
| What is missing | A component that has not arrived takes no space, and appears in its place without touching what is there. What is still missing when the run ends, or cannot be drawn at all, is said in one sentence below the surface. Why goes to `onReport` |
| `fallbacks` | An option of `renderSurfaces`: `pending` for what may still come, `error` for the rest, as in `{ error: ({ componentId }) => note(componentId) }`. Each makes a new element or gives null, which shows nothing. One that throws, or gives an element a second time, is reported, and the page stands |
| `messages`, `label`, `labelOf`, `mediaOrigins` | As [`conversation`](conversation.md) takes them. Give the same `messages` to `renderSurfaces`, `renderStatuses` and `renderInterrupts`. `onOpenUrl`, `locale` and `timeZone` are options of the `MessageProcessor` |
| What a component throws | In a binding after its first run it reaches only `onError` of `@getforma/core`, and a production build prints nothing about it. Register that handler |
| Rows that keep their place | Rows of a list are matched by their place, as the standard has it, unless the list says which member is the key of a row: `"@metadata": { "extensions": { "dev_getforma_key": { "version": 1, "path": "id" } } }`. The builders of `forma-a2ui` write it |
| A control without a name | In a build for development `onReport` gets a warning for it |
| `views.dispose()` | Takes every surface off the page, with its timers. `processor.dispose()` deletes the surfaces and drops every listener |
| The engine alone | `@getforma/a2ui/engine` is the `MessageProcessor` without what draws, so it needs no DOM |

## The bridge, and its requests

`createSurfaceBridge` joins the engine to a client. It draws the surfaces that a run brings, and it writes what the
next request says for A2UI. The server's half is the feature `agui` of `forma-a2ui`, and any agent behind upstream's
A2UI middleware works too. This is a whole page:

```ts
// page.ts
import { activities, createAgUiClient, interrupts, selectInterrupts, snapshots, state, text, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const threadId = crypto.randomUUID();
export const options = { label: 'Reports assistant' };
export const processor = new MessageProcessor({ catalogs: [basicCatalog] });
export const views = renderSurfaces(processor, document.querySelector('main')!, options);
export const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state(), interrupts()] });
export const bridge = createSurfaceBridge(processor);

let isBusy = false;
export async function run(asks: BridgeRequest = {}, more: Partial<RunRequest> = {}) {
  if (isBusy) return; // a press during a run is not sent, so show that the page is busy
  isBusy = true;
  try {
    const request = { threadId, runId: crypto.randomUUID(), messages: client.store.conversation(), ...await bridge.input(asks), ...more };
    const result = await client.run(request, bridge.hooks(client.store));
    bridge.settled(result);
    return result;
  } finally {
    isBusy = false;
  }
}

// While the agent waits for an answer, the client sends nothing but the answer. So show the question.
processor.onAction(action => {
  if (selectInterrupts(client.store).length > 0) document.querySelector('.a2ui-questions')?.scrollIntoView();
  else void run({ action });
});
await run(); // the first paint
```

| What `run` is given | The request |
|---|---|
| Nothing | A run of the agent, with what the page shows. The first one paints |
| `{ action }` | What a person pressed, from `processor.onAction` |
| `{ paint: true }` | The surface of the state as it is, and no run of the agent |
| `{ replay: true }` | The thread as the server has it, and no run of the agent: for [a page that was loaded again](#what-the-page-remembers) |
| `{ paint: true, shows: now }`, with `{ state: earlier }` as the second argument | Undo: draw the state that I send, the page shows this other one |

| | |
|---|---|
| Changes only | While `bridge.trusted()`, the request says so, and a Forma server sends what changed. After a run that failed, was cut or was stopped the next one is a full paint, and so it is now and then after many changes. A surface of more than 50,000 JSON values is painted in full every time. A full paint costs what a person had typed, unless the surface returns its data |
| `settled` | Call it with the result of every run, before the next `input()`. Without it the bridge trusts nothing |
| A press that waits | Nothing waits but reports of what went wrong. They go out with the next request and start none |
| What a person types meanwhile | What they typed after their last press on the surface is theirs. It is in the data when they leave the field, and goes with the next press, whatever the agent sent meanwhile. What went with the last press has been sent, so there the agent's value counts: an agent empties a field that way. Once they have left the field, its words are data like any other, and the answer to an earlier press may still take them. To keep those too, enter them again after `settled`, as [the served page](../../e2e/agent-ui/served-page/src/assistant.ts) does |
| An old page | `failure.code` is `A2UI_CATALOG_MISMATCH` when the server has none of the page's catalogs, as after a release. Ask the person to load the page again |
| One client | One bridge, with its processor, serves one client. What a person typed goes back to the agent that made the surface, and to no other |
| `inlineCatalogs` | An option of the bridge, and off. Turn it on only for an agent that you know takes catalogs from a page |

`bridge.statuses()` has the activities that stand in place of a surface: `building`, `retrying` or `failed`. It is
tracked, and `renderStatuses(bridge.statuses, element, { messages })` of `@getforma/a2ui` draws one sentence for them.
It also holds what the agent gave up earlier in the conversation, and an entry that did not change is the same
object. So a page that wants one line for the last question keeps the list from before each question, and gives
`renderStatuses` a function that leaves those entries out. That also hides an activity that failed before and fails
again without `building` or a new paint in between: its entry did not change.

The status stands at the end of the element that you give it. Surfaces that come later into the same element go
before it, and the questions of the agent stand after it. If you add elements of your own to that element, give the
status one of its own, under it. An agent that knows how much will come can keep the room: the metadata extensions
of the component that names `chart` take `"dev_getforma_placeholder": { "version": 1, "lines": { "chart": 12 } }`.

## A surface that a server drew

A server can write a surface into the first HTML: its frame, the elements of its components, and beside them one
block of JSON with the messages that paint it. `hydrateWhenReady` takes those nodes over and makes none of them
again. `conversation` does this with one option, and [The first response](first-response.md) has what a person gets
from it. This is the same page with the parts, for an application that holds its state in the page and sends it with
each request. Call it once, in place of `renderSurfaces`, before the first run:

```ts
// drawn.ts
import { activities, createAgUiClient, interrupts, selectInterrupts, selectState, snapshots, state, text, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor } from '@getforma/a2ui';
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const main = document.querySelector('main')!;
const threadId = main.dataset.thread!;
const processor = new MessageProcessor({ catalogs: [basicCatalog] });
const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state(), interrupts()] });
const bridge = createSurfaceBridge(processor);

// Takes over each surface that the server drew into <main>, and draws the ones that arrive later. The server worked out
// each pattern, and the page loads what reads one. So a surface with a pattern waits for that file, and no other does.
const surfaces = await hydrateWhenReady(processor, main, { label: 'Reports assistant' });
// The bridge learns what the server painted, so the first run keeps these nodes.
for (const { paint } of surfaces.served) if (paint) bridge.served(paint);
// One thread has one state, so any of its surfaces names the state they were drawn from.
const drawnFrom = surfaces.served.find(({ shows }) => shows !== undefined)?.shows as RunRequest['state'];

let isBusy = false;
async function run(asks: BridgeRequest = {}, more: Partial<RunRequest> = {}) {
  if (isBusy) return;
  isBusy = true;
  try {
    // The store has no state before a run has started. Until then the request carries the one from the document.
    const first = selectState(client.store) === undefined && drawnFrom !== undefined && { state: drawnFrom };
    const request = { threadId, runId: crypto.randomUUID(), messages: client.store.conversation(), ...first, ...await bridge.input(asks), ...more };
    const result = await client.run(request, bridge.hooks(client.store));
    bridge.settled(result);
    return result;
  } finally {
    isBusy = false;
  }
}

// A frame that was refused and that the page could not draw itself stays as the server wrote it, and cannot be used.
const isMissing = () => surfaces.served.some(({ surfaceId, refusal }) => refusal && !surfaces.view(surfaceId));
// The server says that the thread has more than the document shows: a run is open or was cut, or a question waits.
let isBehind = main.hasAttribute('data-behind');
// While the page is behind, its state is an old one, and a press would save it over what an open run did.
processor.onAction(action => { if (!isBehind) void run({ action }); }); // say so to the person when it is not sent

// Nothing but a request brings what the document lacks. Ask for the thread as the server has it, with its state.
async function recover() {
  if (!isBehind && !isMissing()) return;
  const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];
  let result = await run({ replay: true });
  for (let wait = 200; LATER.includes(result?.failure?.code ?? ''); wait = Math.min(2 * wait, 5_000)) {
    await new Promise(resolve => setTimeout(resolve, wait));
    // No run has started, so the page still shows what the server painted.
    for (const { paint } of surfaces.served) if (paint) bridge.served(paint);
    result = await run({ replay: true });
  }
  if (result?.status !== 'finished') {
    // Without the thread there is only the old state, and a paint would send that. So the page stays as it is.
    main.before('This may not be everything, and it cannot be changed right now. Load the page again.');
    return;
  }
  // A thread that has had no run brings no surface, and one whose last run was cut may bring half of it. Then a paint
  // of the state there is does. While a question is open nothing is painted, and the answer to it brings the rest.
  if (selectInterrupts(client.store).length === 0 && (isMissing() || !bridge.trusted())) await run({ paint: true });
  isBehind = false;
}
void recover(); // not awaited: an open run may take minutes
```

`surfaces.served` has one entry for each frame, in the order of the document:

| `refusal` | What happened | On the page |
|---|---|---|
| none | Every node of the server was kept | The server's nodes, now live |
| `html` | The page would have drawn something else: another value, key or element. Core says which rule on the console. `hydrateSurfaces`, the same without the wait, gives this for a surface with a pattern | The page's own drawing, in the frame's place, in the same turn |
| `settings` | The server drew with another language, time zone or list of `mediaOrigins` than the page has | The same |
| `messages` | The engine refused the paint, as it refuses one in a stream: a catalog that the page was not built with, or a surface that events brought first | What the engine holds, in the frame's place. If it holds nothing, the frame stays and is `inert` |
| `block`, `version` | The block is missing, is no JSON, has more than 1,048,576 bytes, or is of another version | The frame stays and is `inert`: it can be read and not used |
| `repeated` | An earlier frame has the same surface id | This frame is removed |

| | |
|---|---|
| The page needs its script | An entry of its own with `ssr: false`, named after the page's in the build: `js: ['reports', 'assistant']`, with `codeSplitting: true`. A script that only the page's entry imports is not sent, and the surface is then shown and never becomes live. The build warns of a page that has a place for a surface and no script |
| An island beside the surface | Allowed. The page's own entry is then sent too, and with `codeSplitting: true` the two share one copy of `@getforma/core`. Without it each has a copy of its own, and the build stops |
| `threadId` | One of each person's own, never a constant. A page that stays open while somebody else signs in sends its state under the new cookie. The server refuses a thread that is not theirs |
| Where to call it | In the page's script, or in a `ref` or an effect of an island. Never in the body of a component, and not for an element that is an island itself |
| `host` | The element whose children the frames are, or a function that gives that element for a surface id. A frame anywhere else is not looked at |
| How many | An engine holds 32 surfaces, so a document brings no more. The engine refuses the 33rd as it would in a stream |
| A word that is being composed | A word that an input method was still composing stays as the letters it had |
| `label`, `labelOf` | Yours is written if the server had another one. The rest of the frame is taken over as it is |
| `idPrefix` | Not an option here. The ids in the HTML are written, and start with `a2ui-` and the id of the surface |
| The first run | It paints in full once, and the bridge keeps the nodes. From then on a Forma server sends changes |
| `dispose()` | Takes away every frame: taken over, drawn later, and `inert` |

## Questions as forms: `renderInterrupts`

With `conversation`, `askPerson` draws what the agent stops to ask, and [Questions](questions.md) has it. On a page
that holds its client itself, `interrupts()` is among the families, as in `page.ts` above, and these lines draw each
question as a form. The forms are then in what the page loads first:

```ts
// questions.ts
import { resume, selectAnswerable } from '@getforma/ag-ui';
import { mirror } from '@getforma/ag-ui/forma';
import { renderInterrupts } from '@getforma/a2ui/approvals';
import { basicCatalog } from '@getforma/a2ui/basic';
import { client, options, run } from './page.js';

renderInterrupts(mirror(client.store, selectAnswerable), document.querySelector('main')!, {
  catalog: basicCatalog,
  label: options.label,
  answer: entries => run({}, resume(client.store, entries)),
});
```

`selectAnswerable` is what is pending. After a run that had the answers broke off it is the same questions again,
because the same answers may go out again. While a question is open the client sends nothing but the answers, and a
request for the thread (`replay`). A press, Undo and Back come to nothing then: `run` gives the status `rejected`.
So `page.ts` shows the question in place of the press.

### What a form is made of

The forms are drawn with a catalog that has Column, Row, Text, Button, TextField, ChoicePicker and DateTimeInput,
each with what draws it. The Basic Catalog has them, and so has one of yours with parts replaced. `askPerson` takes
the first such catalog of the conversation, or the one that you name as `{ catalog }`.

| The interrupt | The form | What goes out |
|---|---|---|
| No `responseSchema` | The message, "Approve" and "Decline" | `resolved` without a payload, or `cancelled` |
| A schema in the table below | The message, an input for each property, "Send" and "Decline" | `resolved` with an object that fits the schema, or `cancelled` |
| Any other schema | The message, a sentence that more was asked for than can be shown, "Approve" and "Decline" | `resolved` **without a payload**, or `cancelled` |
| No `message`, and no `title` or `description` in a schema of the table below, or only one that repeats the name of its property, such as `Approved` for `approved` | The `reason`, a sentence that the question could not be shown, and "Decline". A `reason` such as `tool_call` tells nobody what they agree to | `cancelled` |
| Its time is over | The message, and "Continue without an answer" | `cancelled`. Nothing else may go out before it. The time does not count for an answer that a run already had |

| In the schema | Input |
|---|---|
| The whole: `type: "object"` with at most 50 `properties`. Also `required`, `title`, `description`, `$schema`, and `additionalProperties` if it is `true` or `false` | The form |
| `type: "string"`, with `minLength`, `maxLength` | A text field, with several lines if `maxLength` is over 200 or the default has lines |
| `type: "string"` with `format`: `email`, `date` or `date-time` | A text field that takes an address, a date, a date with a time. A time goes out with the zone of the computer that it was entered on |
| `type: "number"` or `"integer"`, with `minimum`, `maximum` | A number field |
| `type: "boolean"` | Yes or No, and neither until the person picks one |
| `enum` of texts, numbers, `true` and `false`, or `oneOf` with nothing but `const` and `title` in each. At most 50 | One of a list |
| `type: "array"` whose `items` are such a list, with or without `uniqueItems` | Several of a list. With nothing picked it goes out as `[]` if it is `required`, and not at all if it is not |
| `anyOf` of one of these and `{ "type": "null" }`, in either order | That input, which may be left empty. What is empty goes out as `null` if the property is `required`, and not at all if it is not |
| Each of them: `title`, `description`, `default` | The label, or else the name; a line below the input; what is there from the start. A default that does not fit is left out |

- **Everything else is outside**, a keyword that is not known too, and one thing outside makes the whole schema so.
  That holds for `pattern`, any other `anyOf`, `$ref`, an object in the object, a list of free text, a name or a
  text of more than 1,000 characters, and two names or two options that look the same. Letters of two scripts that
  look alike, such as the Latin and the Cyrillic a, are not taken for the same.
- What a person leaves empty is not in the payload. Do not put the default in its place: they may have taken it out.
- Several questions are answered together, as the standard asks. All forms together hold 10,000 inputs and options,
  and a question that finds no room is one without fields.
- After a run that failed the form stands again with what was entered. If the server does not know the question any
  more, as after a restart, the form says that the answer did not count. It then has no button, and leaves with the
  next run.
- With `askPerson` the forms are a file of their own, which the page asks for when the first question is open. While
  it is on its way for more than half a second, the place says that the assistant has a question. When it does not
  come, the place says that the question cannot be shown, with a button that loads the page again, and nothing is
  answered for the person. Its `options` are `catalog`, `label` and `messages` as for `renderSurfaces`, and
  `words: { coming, missing, reload }` for those two sentences and the button.
- With `askPerson` the place is never `:empty`: a sentence for a screen reader stands in it before it has words. For
  a box that is there only with a question write `#question:has(button)`, and do not hide the place.

A server that asks with a schema takes `resolved` without a payload for what it is: a yes to the message alone. If
that is not enough, it does not do the thing, and says so.

### A dialog of your own

A page that draws nothing of the package answers with entries of its own:

```ts
// decide.ts
import type { PendingInterrupt, ResumeEntry } from '@getforma/ag-ui';
import { approvalDialog } from './yours.js';

export async function decide(open: readonly PendingInterrupt[]): Promise<ResumeEntry[]> {
  const entries: ResumeEntry[] = [];
  for (const interrupt of open) {
    const isApproved = await approvalDialog(interrupt.message ?? interrupt.reason);
    // Read after the person answered: the time may be over by now.
    entries.push(isApproved && !interrupt.expired
      ? { interruptId: interrupt.id, status: 'resolved', payload: { approved: true } }
      : { interruptId: interrupt.id, status: 'cancelled' });
  }
  return entries;
}
```

`yours.js` stands for the dialogs and the API of your application. The server decides what a payload means: here
`approved: true` says yes, and `cancelled` says no.

- A request that leaves a question out, answers one twice, names another or resolves an expired one settles
  `rejected`. `failure.message` names the interrupt, and all of them still wait.
- `expired` goes by the page's clock when it is read. No event says when, so set a timer for `expiresAt` if you draw
  it. An expired interrupt can only be cancelled.
- If the connection is lost, the answers go out again with a new `runId`, before their run has started and after.
  The same answers count once. Other ones are refused, because the first may have been carried out already.
- If the page never heard that run start and the time is over by now, it can only cancel. So keep a way to ask the
  person again. If the server did take the first answer, it says `INTERRUPT_ANSWERED`.
- If the page never heard the question, it does not know that the thread waits. Whatever it sends next, the server
  asks again, and the run finishes with the interrupts. A second tab on the thread learns of the question in the
  same way.
- If another tab answered first, `failure.code` is `INTERRUPT_ANSWERED`. The question is then gone from
  `selectInterrupts(store)`. A message or a tool result that waited behind the question did not count yet: send the
  conversation again without the answers, as `tryAgain` below does.
- If the server does not know the question any more, the answer is left out and the run goes on. The questions are
  then in `selectAnswerable(store)` once more, with `lost: true`, until the next run. Tell the person that their
  answer did not count.

These hold for a server with `forma-ag-ui`. Another one may not know an answer that comes again.

## Tools of the page

The agent may call a tool that lives in the page. The run then finishes with the call unanswered,
`selectPendingToolCalls(store)` has the call, `registry.run` runs the tool, and the next request carries the result.
Nothing runs by itself, and `conversation` does these steps when it is given `pageTools(registry)`.

```ts
// tools.ts
import { createToolRegistry, type Tool } from '@getforma/ag-ui';
import { api, confirmDialog } from './yours.js';

const book: Tool = {
  name: 'book',
  description: 'Books seats.',
  parameters: { type: 'object', properties: { seats: { type: 'integer', minimum: 1 } }, required: ['seats'] },
};

export const registry = createToolRegistry({
  // Your dialog, outside anything that the agent draws. It closes when `signal` aborts.
  consent: async ({ tool, args, signal }) => {
    const choice = await confirmDialog({ title: tool.description, details: args, signal });
    if (choice === 'always') registry.grant(tool.name, 'until this page closes');
    return choice === 'once' || choice === 'always';
  },
});
registry.register(book, args => api.book(args), 'side-effects');
```

[Questions, and tools of the page](questions.md#a-tool-of-the-page) has what runs, what a tool may return and what
the server has to allow. The rest of the rules:

- **Never give one registry to two clients**, also not one after the other. An answer that comes after the first
  client was disposed would go out with the next request of the second, on another thread.
- `parameters` may use `type`, `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`,
  `minimum`, `maximum` and `pattern`. In a build for development `register` throws for a keyword that it could not
  check, and for an `enum` of objects or lists. A production build reads `parameters` with the first call of the
  tool: that call and every later one is then answered as failed, the page hears the keyword through `reportError`,
  and the tool never runs. A name that is taken, and a tool that has to ask where there is no `consent`, make
  `register` throw in both.
- A call that cannot run is answered with the reason. There is no time limit: if the next request goes out first,
  the call is answered as unfinished and a later result is dropped.
- Say what each tool does: `'read-only'` or `'side-effects'`. Anything else counts as side effects.
- Return `true` from `consent` only for a press of the person's. Any other value is a no. Show `args`: they are
  frozen, and they are exactly what the tool gets. What the agent wrote in them, in `call.metadata` or in its state
  is its own claim, never a consent.
- One question is open at a time, in the order of the calls. `askTogether: true` asks about all at once.
- `grant(name, scope)` lets one tool run without asking until `withdraw(name)`. A yes is never remembered by itself.
  A call that changed before its tool started is asked about again, and so is one whose scope was withdrawn.
- **What reads and runs a call is a file of its own**, which a page asks for when the first event of a tool call
  arrives. Build with code splitting, as `codeSplitting: true` of `@getforma/build` does. The stream waits for the
  file at that first call, once in a visit. When it does not come, the run settles as `rejected` after ten seconds
  at the most, the page hears why through `reportError`, and the next call asks for it again.

| What happens | The tool | The agent hears | `answer` in the record |
|---|---|---|---|
| The person says no | Does not run | "the person did not allow it" | `refused` |
| `consent` throws or rejects | Does not run. The page hears it through `reportError` | The same | `failed` |
| Nobody answers | The call waits, without a time limit. When the next request is built, or the same response starts another run, the question closes for good | The same | `unanswered` |
| The page leaves the conversation | Does not run. Call `registry.closeConsent()` where you call `dispose()`, and for a "No to all" button | The same, if this page sends another request | `unanswered` |
| The page is closed or loaded again | Does not run | Nothing from this page. The server still has the call without an answer | None: the record was in the page |

`selectToolRecords(store)` gives the last 200 calls that the page was asked to run, as plain data: `name`, `args`,
`effect`, `askedAt`, `answer`, `scope`, `decidedAt` and `ran`. Only the registry writes them, so draw "allowed by
you" from a record, and never from what the agent says. `selectToolCalls(store)` gives every call, the agent's own
included, with `open`, `args` or `problem`, and `result`.

The server hears of it too, for its own record: the request that carries the results has
`forwardedProps: {forma: {consent: {version: 1, calls: {"call-1": "allowed"}}}}`. The words are those of `answer`,
and `scope`, `readOnly` or `notRun` where nobody was asked. It is what the page says, so a server may write it down
and may not rely on it.

## A chat in words, with a tool and a question

The client, the registry and the dialog together, with no surface: the agent can book seats with a tool that the
page runs, and it asks before it deletes a report.

```ts
// chat.ts
import {
  createAgUiClient, interrupts, resume, selectInterrupts, selectPendingToolCalls, snapshots, text, tools,
  type RunRequest, type RunResult,
} from '@getforma/ag-ui';
import { decide } from './decide.js';
import { registry } from './tools.js';

const threadId = crypto.randomUUID();
const client = createAgUiClient({ url: '/agent', families: [text(), snapshots(), interrupts(), tools(registry)] });
const { store } = client;

type Request = Pick<RunRequest, 'messages' | 'resume'>;
let sent: Request | undefined;
const run = async (request: Request) => {
  sent = undefined;
  const result = await client.run({ ...request, threadId, runId: crypto.randomUUID() }, { onRequest: input => { sent = input; } });
  // The server refused the answers, and would refuse the same ones again.
  if (result.failure?.code?.startsWith('INTERRUPT_')) {
    const messages = store.conversation();
    // Another tab answered, and what waited behind the question still has no reply.
    const isWaiting = selectInterrupts(store).length === 0 && ['user', 'tool'].includes(messages.at(-1)?.role ?? '');
    sent = isWaiting ? { messages } : undefined;
  }
  return result;
};

/** Goes on until the agent needs nothing more from the page. */
async function goOn(result: RunResult): Promise<RunResult> {
  while (result.status === 'finished') {
    const open = selectInterrupts(store);
    const calls = selectPendingToolCalls(store);
    if (open.length > 0) result = await run(resume(store, await decide(open)));
    else if (calls.length > 0) {
      await Promise.all(calls.map(registry.run));
      result = await run({ messages: store.conversation() });
    } else break;
  }
  return result;
}

export const say = async (content: string) =>
  goOn(await run({ messages: [...store.conversation(), { id: crypto.randomUUID(), role: 'user', content }] }));

/** For a "Try again" button: the same request with a new run id, or else what still waits. */
export const tryAgain = async () => goOn(sent ? await run(sent) : { status: 'finished' });
```

What `say` gives back is a `RunResult`. If its `status` is not `finished`, show `failure.message` and "Try again".

## What the page remembers

A page by hand keeps two things itself: the id of its thread, and whatever it shows of it. Keep the id where a
reload finds it, such as in the address. The server has the rest, and gives it back as snapshots. So `snapshots()`,
and what you use of `state()`, `activities()` and `interrupts()`, are among the families.

| | Where it is | After a reload |
|---|---|---|
| The conversation, the state, the surfaces, open questions | On the server, with the thread | Back with a request for the thread (`replay`) |
| The id of the thread | In the page: keep it in the address, or let the server write it into the document | There again, if you kept it |
| What a person typed and did not send | In the page | Gone, unless a server drew the page and the takeover entered it again |
| The records of the tools, and what was granted | In the page | Gone. A call that the closed page left open is in the conversation without a result, and is not run again: the first page may have done so |

A page of words alone asks for its thread with one request, and no agent runs for it: `client.run` with the
`threadId`, a new `runId`, `messages: []` and `forwardedProps: { forma: { replay: { version: 1 } } }`. A page with a
bridge asks with `run({ replay: true })`. In place of the first paint of `page.ts`, its last line is
then `await openThread(run, bridge);`:

```ts
// reload.ts
import type { RunResult } from '@getforma/ag-ui';
import type { BridgeRequest, SurfaceBridge } from '@getforma/a2ui/ag-ui';

// Another tab may have a run open, and a request that is refused for it counts as one of the 60 a minute.
const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];

/** The thread as the server has it, for a page that was loaded again. */
export async function openThread(run: (asks: BridgeRequest) => Promise<RunResult | undefined>, bridge: SurfaceBridge) {
  let result = await run({ replay: true });
  for (let wait = 200; LATER.includes(result?.failure?.code ?? ''); wait = Math.min(2 * wait, 5_000)) {
    await new Promise(resolve => setTimeout(resolve, wait));
    result = await run({ replay: true });
  }
  // A new thread, or its last run was cut. Without an answer the page has no state, and a paint would be of an empty one.
  if (result?.status === 'finished' && !bridge.trusted()) await run({ paint: true });
}
```

- `failure.code` is `THREAD_BUSY` while a run is open: for a moment when the page was loaded again during one, and
  as long as the agent takes when another tab has it. A run of another tab can take a minute with a slow model, so
  show that the page waits. When it ends with another failure, say so, and offer to load the page again.
- `store.outcome()?.type` is `cancelled` if the last run was cut. The person may want to ask again.
- After a lost connection, do this before you let the person repeat something that changes data. The run may have
  been finished, and only its answer got lost.
- A page that has part of a conversation gets the rest without asking, at the head of its next run. Without
  `snapshots()` it cannot take that in, and every later answer brings it again.
- A page that opened an empty thread and waited has nothing that shows what another tab said since. If two tabs may
  open one new thread, ask once more before its first words.
- This needs a server with `forma-ag-ui`. Another one ignores the member, and may answer the last message again.

The browser's history is your part: one entry for each state that the page showed. To draw the surface of an entry
is the server's, as for Undo. The conversation stays as it is, and a reload after Back shows the surface that the
person went back to:

```ts
// history.ts
import { selectState } from '@getforma/ag-ui';
import { client, run } from './page.js';

history.replaceState(selectState(client.store), '');
export async function say(content: string) {
  await run({}, { messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content }] });
  history.pushState(selectState(client.store), '');
}
addEventListener('popstate', ({ state }) => {
  if (state) void run({ paint: true, shows: selectState(client.store) }, { state });
});
```

## Test a page by hand

[Testing](testing.md) has the two kits: `scriptAgent` of `@getforma/ag-ui/testing`, an agent that a test writes
down, and `drawSurface` and `paint` of `@getforma/a2ui/testing`. A page by hand is tested as the page there: the
test gives it the agent in place of `fetch`, imports the script of the page, and does what a person does. So export
what a test has to take away, as `page.ts` exports its `views`.

| | |
|---|---|
| A question | The start and the end of a run are added to a list of steps. End the list with a `RUN_FINISHED` of your own for a question, or with a `RUN_ERROR`. A list that begins with `RUN_STARTED` goes out as it stands, so you can leave the end out |
| In place of a list | `async function* (request) { ... }` sends each step when it is ready, and `() => { throw new TypeError('offline'); }` is no connection. `agent.answer(...)` adds answers later, and `agent.open` says how many connections the page still reads |
| A pattern, a date | Such a page draws as a real one does, and nothing in it waits for a file. If a surface has a rule or a value with a pattern, load what reads one before the page: `await basicCatalog.functions.regex?.load?.()`. For a date it is `formatDate` in the same way |
| Every surface goes | A surface has timers, and in Node they outlive the document of the test file. `screen.dispose()` takes away what `drawSurface`, `openScreen` or `drawRecording` drew, and `dispose()` of what `renderSurfaces` returned the rest |
| What the page reports | An error fails the test. One that comes after a press is thrown by the next call of the screen, or by `dispose()`. `screen.reports()` gives everything that was reported, and then none of it is thrown: end a test with `expect(screen.reports()).toEqual([])` to be sure that there was no warning either |
| `openScreen(catalogs, options)` | A page without a surface, for messages that you `send` yourself. `options` are those of `MessageProcessor` and `renderSurfaces`, such as `locale`, `now` and `mediaOrigins`, and `host`, the element to draw in. `screen.tree()` gives every component with what became of it |
| A production build | Names neither entry: each has nothing for a page, and the build of a page that imports one says so |
| In a browser | `drawSurface` runs there too: bundle a script that puts it on `globalThis`, and call it from `page.evaluate` of Playwright |

The scripted agent answers for Playwright too. `route.fulfill` takes a whole answer and no stream, so the page gets
it at once. Keep `pause`, `cut` and `hang` for tests in Node:

```ts
// answer-with.ts
import type { Page } from '@playwright/test';
import type { ScriptedAgent } from '@getforma/ag-ui/testing';

export const answerWith = (page: Page, agent: ScriptedAgent) => page.route('**/agent', async route => {
  const answer = await agent.fetch('/agent', { body: route.request().postData() });
  await route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.text() });
});
```

## See what travelled

[The inspector](testing.md#the-inspector) is `inspect(talk)` on a page with `conversation`. A page that holds the
parts names them. Leave `client` out if you carry A2UI another way, and give as `options` what the page gave
`renderSurfaces`, so that a replay looks the same:

```ts
// panel.ts
import { inspect } from '@getforma/a2ui/inspector';
import { client, options, processor, views } from './page.js';

export const takeAway = inspect({ processor, views, client, options });
```

| | |
|---|---|
| Only in a build for development | The entry has two files, and your bundler picks one by the condition `development`. Watch mode of the Forma build asks for it, and Vite and webpack do in their development modes. Any other build gets a function that does nothing, and the Forma build says so when a page names it. With esbuild alone, set `conditions: ['development', 'module']`. A test in Node that uses `replay` needs `node --conditions=development`. `drawRecording` does not |
| It only reads | It keeps the last 10,000 events and 10,000 messages, as text, also while the panel is closed. To see them it puts a function of its own before `client.run`, three methods of the processor and the `set` of each data model, and `takeAway()` takes them back |
| *Export to a file* | Puts a stand-in of the same length in the place of everything that a person typed or the agent said: texts, data and its names, ids, paths, arguments of tools, state, metadata and what was thrown. The names of the standards and of your catalogs stay, and so do yes and no, times between events, numbers of one digit, and in a path the index of an item in a list. Any other number in a path is a name, such as a customer's, and gets a stand-in |
| *Leave everything in* | Exports it as it was. Do not commit such a file. Read any file before you hand it on: that a text was written twice can be seen in it |
| `replay` | `replay(readRecording(text), element, { catalogs })` gives a player for a recording, step by step, forwards and back: `await player.go(player.length)`, or any step before it. What a screen reader is told of new content follows a timer, in a replay as on the page |
| What a recording has | The messages, what a person changed in the data, and when each run ended. Not what only the page knew, such as which tab was open or where the focus was. An event that broke the standard is not in it, so such a run ends with a cut |

## A catalog without the Forma build

[Components of your own](components.md) declares a catalog, and the Forma build writes its five files. Without that
build, a script of Node does the same whenever the declaration changes: `writeCatalog(declared, folder)` of
`@getforma/a2ui/build`, with the default export of `catalog.ts` and the folder that it stands in. `forma catalog
build` of `@getforma/cli` calls the same.

A component can also be written against the layer below a view, as an `impl` of `createCatalog` or of
`createBasicCatalog`, which is how `plainText` is made. Two members of its `context` are for such a one:

| | |
|---|---|
| `context.verbatim` | True in the forms for an agent's questions. A text that your component shows in another way than it was written, as Markdown for example, has to stand as it is there, because a person agrees to what they read. A view shows its text as it is already |
| `context.adopting()` | True while the page takes over what a server drew. Describe what the server wrote then: the view, with what the notes of the component's declaration say of it. Otherwise the page refuses the server's HTML each time, and draws its own |

## Where to go from here

- [Troubleshooting](troubleshooting.md) has every code that a run, a refusal and a report can carry.
- [The profile](../design/agent-ui/PROFILE.md) lists what the packages do with each part of the two standards.
- [The index](README.md#the-guides) lists the guides.
