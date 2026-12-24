# @getforma/ag-ui

Reads the event stream an agent sends to a page, by the AG-UI 1.0 standard. The
base entry has no dependencies.

**Experimental and unpublished.** This package is being built in the open on its
own 0.x line. It is not part of the coordinated Forma release.

| Entry | What it is |
|---|---|
| `@getforma/ag-ui` | The stream reader, its checks and the run store |
| `@getforma/ag-ui/forma` | The run store as Forma signals. Needs `@getforma/core` |
| `@getforma/ag-ui/testing` | Helpers for an application's tests |

## Read a run

```ts
import { activities, createAgUiClient, selectMessages, text } from '@getforma/ag-ui';

const client = createAgUiClient({ url: '/agent', families: [text(), activities()] });
client.store.subscribe(() => draw(selectMessages(client.store)));

const { status, failure } = await client.run({
  threadId, runId: crypto.randomUUID(),
  messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content: question }],
});
```

A page names the event families it reads, and a bundler leaves the others out. An event that no
family reads still reaches `onEvent`, checked.

| `status` | What happened |
|---|---|
| `finished` | The agent said so, in the last run of the response. `store.outcome()` tells a cancelled or interrupted run from a complete one |
| `failed` | The agent reported an error |
| `rejected` | The request failed, or the stream broke the standard or passed a cap. `failure.kind` says which |
| `truncated` | The stream was cut or went silent. What came before the cut is still there |
| `aborted` | `stop()`, `dispose()`, or the page went away |

## The families

| Family | Read it with | What it does |
|---|---|---|
| `text()` | `selectMessages` | Messages, put together from their pieces |
| `steps()` | `selectSteps` | The phases of a run |
| `activities()` | `selectActivities` | Activities and the changes to them |
| `state()` | `selectState` | The state shared with the agent: whole copies, and changes as JSON Patch. It goes back with the next request |
| `snapshots()` | `store.conversation()` | The conversation as the agent restates it, which is how a thread comes back after a reload |
| `metadata()` | `message.metadata` | Gathers the metadata of each event onto the message or tool call it builds. Name it last |
| `usage()` | `selectUsage` | The tokens the last run used, for each provider and model and in total. An absent count is unknown, not zero |

What a selector gives is for reading only. An object that did not change is the same object as
before. A state or activity snapshot, or the `state` of a request, is compared as a whole: one that differs replaces every object in it.

## Draw it with Forma

`mirror` makes a tracked getter from any selector. What reads it runs again only when the selected value changed.

```ts
import { createComputed, createList, h } from '@getforma/core';
import { selectMessages, selectUsage } from '@getforma/ag-ui';
import { mirror } from '@getforma/ag-ui/forma';

const messages = mirror(client.store, selectMessages);
const ids = mirror(client.store, store => selectMessages(store).map(({ id }) => id));
const tokens = mirror(client.store, store => selectUsage(store)?.total.totalTokens);

createList(ids, id => id, id => {
  const own = createComputed(() => messages().find(message => message.id === id));
  return h('li', null, () => String(own()?.content));
});
```

A mirror ends with the root, effect or component it is made in.

## Rules

One client serves one thread, because its store holds that thread's messages and state. For another
conversation, make another client.

`run()` rejects only when a run is already open. The endpoint must be on the page's own origin, and
every try needs a new `runId`. `limits` changes a cap and cannot remove one.

## Tools the page runs

The agent may call a tool that lives in the page. The run then finishes with the call unanswered, the
page runs the tool, and the next request carries the result.

```ts
import { createToolRegistry, selectPendingToolCalls, tools } from '@getforma/ag-ui';

const registry = createToolRegistry();   // one for each client
registry.register({
  name: 'show_on_map', description: 'Shows a place on the map.',
  parameters: { type: 'object', properties: { place: { type: 'string' } }, required: ['place'] },
}, args => map.show(args), 'read-only');

const client = createAgUiClient({ url: '/agent', families: [text(), tools(registry)] });
// After a run has finished:
const pending = selectPendingToolCalls(client.store);
if (pending.length > 0) {
  await Promise.all(pending.map(registry.run));
  await client.run({ threadId, runId: crypto.randomUUID(), messages: client.store.conversation() });
}
```

- Never give one registry to two clients, also not one after the other. An answer that comes after the first client
  was disposed would go out with the next request of the second, on another thread.
- Only a registered tool runs, at most once for a call, with arguments that fit its `parameters`.
- `parameters` may use `type`, `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`,
  `minimum`, `maximum` and `pattern`. `register` throws for a keyword it could not check,
  and for an `enum` of objects or lists.
- A call that cannot run is answered with the reason. When a tool throws, the page hears the error through
  `reportError`, and the agent hears only that the tool failed. To tell the agent more, return it.
- There is no time limit. If the next request goes out first, the call is answered as unfinished and a later result is dropped.
- Say what each tool does: `'read-only'` or `'side-effects'`. Anything else counts as side effects.

### Ask before a tool with side effects

Such a tool runs only once the person allowed that call, in a control of your own. The package draws nothing.

```ts
const registry = createToolRegistry({
  // Your dialog, outside anything the agent draws. It closes when `signal` aborts.
  consent: async ({ tool, args, signal }) => {
    const choice = await confirmDialog({ title: tool.description, details: args, signal });
    if (choice === 'always') registry.grant(tool.name, 'until this page closes');
    return choice === 'once' || choice === 'always';
  },
});
registry.register(deleteProject, args => api.deleteProject(args), 'side-effects');
```

- Return `true` only for a press of the person's. Any other value is a no.
- Show `args`: they are frozen, and they are exactly what the tool gets. What the agent wrote in them, in
  `call.metadata` or in its state is its own claim, never a consent.
- One question is open at a time, in the order of the calls. `askTogether: true` asks about all at once.
- `grant(name, scope)` lets one tool run without asking until `withdraw(name)`. A yes is never remembered by itself.
- A call that changed before its tool started is asked about again. So is one whose scope was withdrawn before then.
- To refuse everything that waits, call `registry.closeConsent()`, for example from a "No to all" button.

| What happens | The tool | The agent hears | `answer` in the record |
|---|---|---|---|
| The person says no | Does not run | "the person did not allow it" | `refused` |
| `consent` throws or rejects | Does not run. The page hears it through `reportError` | The same | `failed` |
| Nobody answers | The call waits, without a time limit. When the next request is built, or the same response starts another run, the question closes for good | The same | `unanswered` |
| The page leaves the conversation | Does not run. Call `registry.closeConsent()` where you call `dispose()` | The same, if this page sends another request | `unanswered` |
| The page is closed or reloaded | Does not run | Nothing from this page. The server still has the call without an answer | None: the record was in the page |

`selectToolRecords(store)` gives the last 200 calls that the page was asked to run, as plain data: `name`, `args`, `effect`,
`askedAt`, `answer`, `scope`, `decidedAt` and `ran`. Only the registry writes them. So draw "allowed by you" from
a record, never from what the agent says.

`selectToolCalls(store)` gives every call, the agent's own included, with `open`, `args` or `problem`, and `result`.

## Answer what the agent asks

An agent that needs an approval ends its run with interrupts. With `interrupts()` among the families, the
store holds them, and nothing but an answer to all of them is sent.

```ts
import { resume, selectInterrupts } from '@getforma/ag-ui';

const entries = selectInterrupts(client.store).map(({ id, expired }) => (!expired && approved.has(id)
  ? { interruptId: id, status: 'resolved' as const, payload: { approved: true } }
  : { interruptId: id, status: 'cancelled' as const }));
await client.run({ threadId, runId: crypto.randomUUID(), ...resume(client.store, entries) });
```

- A request that leaves one out, answers one twice, names another or resolves an expired one settles
  `rejected`. `failure.message` names the interrupt, and all of them still wait.
- `expired` goes by the page's clock when it is read. No event says when, so set a timer for `expiresAt`
  if you draw it. An expired interrupt can only be cancelled.
- If the connection is lost before the next run starts, the interrupts still wait here. Send the answers
  again with a new `runId`: the server counts an answer once and goes on.
- Without `interrupts()` the client does not hold the next request back, and the server has to.

The Rust side is [`forma-ag-ui`](../../crates/forma-ag-ui/README.md).

## Use it before the first release

It is not on npm yet. Pack it from a commit you name, and commit the archive to your
application:

```sh
git clone https://github.com/getforma-dev/forma.git && cd forma
git checkout <commit>
npm ci --ignore-scripts
npm run build
mkdir -p <application>/vendor
npm pack --pack-destination <application>/vendor -w packages/ag-ui
cd <application>
npm install ./vendor/getforma-ag-ui-0.1.0.tgz
```

The base entry needs nothing else. `@getforma/ag-ui/forma` also needs
`@getforma/core` 3.2 or later.
npm cannot install one folder of a git repository, so a git address does not work here.
