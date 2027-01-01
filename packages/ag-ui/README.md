# @getforma/ag-ui

Reads the event stream an agent sends to a page, by the AG-UI 1.0 standard. The
base entry has no dependencies.

**Experimental and unpublished.** This package is being built in the open on its
own 0.x line. It is not part of the coordinated Forma release. The server side for
Rust is [`forma-ag-ui`](../../crates/forma-ag-ui/README.md). The examples of the two
pages are one application.

**Start with a conversation, if the agent draws into your page.** One call holds it:
[`conversation` of `@getforma/a2ui/conversation`](../a2ui/README.md#a-conversation-in-one-call). It makes the client of
this package and sends every request itself, so that nothing goes out while a run is open or a question waits, and it
tells the person what became of each thing. This package is what it stands on: the reader of the stream, its checks and
the store. Use it by itself for a page that talks with an agent in words, as below. `talk.client` of a conversation is
the client of this file, with the same store, selectors and tools.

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

After an HTTP error `failure` has its `status`, the `message` and `code` of its body, and `retryAfter`: the seconds of the
server's `Retry-After`. It is absent when the server sent none, one that cannot be read, or one of more than 23 days.
An answer that is no run and came from another address than yours, because the request was redirected, has the
code `REDIRECTED` where its body gave none: that is the page of a sign-in that has ended, usually. Not with a status
from 429 on: that is an agent's route which has moved, and is busy or down.
After `failed` it has the `message`, the `code` and the `metadata` of the agent's `RUN_ERROR`.

## The families

| Family | Read it with | What it does |
|---|---|---|
| `text()` | `selectMessages` | Messages, put together from their pieces |
| `steps()` | `selectSteps` | The phases of a run. One is `open` until it has finished. When the run failed first it is `unfinished` |
| `activities()` | `selectActivities` | Activities and the changes to them |
| `tools(registry)` | `selectToolCalls` | Tool calls, and [the tools that the page runs](#tools-the-page-runs) |
| `interrupts()` | `selectInterrupts`, `selectAnswerable` | [What the agent asks](#answer-what-the-agent-asks) before it goes on |
| `state()` | `selectState` | The state shared with the agent: whole copies, and changes as JSON Patch. It goes back with the next request, so the server has to allow it |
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

## A chat with a page tool and an approval

This is the whole of it. The agent can book seats with a tool that the page runs, and it asks before it deletes a report.
`askThePerson` and `decide` are your own dialogs, described below.

```ts
// chat.ts
import {
  createAgUiClient, createToolRegistry, interrupts, resume, selectInterrupts, selectPendingToolCalls, snapshots, text, tools,
  type RunRequest, type RunResult,
} from '@getforma/ag-ui';

const registry = createToolRegistry({ consent: askThePerson });
registry.register({
  name: 'book', description: 'Books seats.',
  parameters: { type: 'object', properties: { seats: { type: 'integer', minimum: 1 } }, required: ['seats'] },
}, args => api.book(args), 'side-effects');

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

- **One client serves one thread**, because its store holds that thread's messages and state. For another
  conversation, make another client.
- `run()` rejects only when a run is already open. The endpoint must be on the page's own origin.
  `limits` changes a cap and cannot remove one.
- **After a lost connection, send the same request again**, with a new `runId`. That holds for a question, for tool results and
  for answers: our server counts each of them once. It may say `THREAD_BUSY` in `failure.code` for a moment, until
  the old run has ended. The [codes](../../crates/forma-ag-ui/README.md#what-counts-of-a-request) say what helps.
- **A request has a limit too.** With our server it is 2 MiB, and past it every request fails with `BODY_TOO_LARGE`, a new
  question included. The server has the history, so a page with a long conversation may send only its latest messages:
  what the person said last and all that follows it. Go by bytes, not by the number of messages, because one long answer or
  a few pictures can be enough.
- What `say` gives back is a `RunResult`. If its `status` is not `finished`, show `failure.message` and "Try again".

## When the page is loaded again

Keep the thread's id where a reload finds it, such as in the address. The server has the rest, and gives it back as
snapshots, so `snapshots()` and what you use of `state()`, `activities()` and `interrupts()` have to be among the families.

```ts
await client.run({ threadId, runId: crypto.randomUUID(), messages: [], forwardedProps: { forma: { replay: { version: 1 } } } });
```

- No agent runs for it. The store then holds the conversation, the state, and the questions that wait for an answer.
- `failure.code` is `THREAD_BUSY` while a run is open: for a moment when the page was loaded again during one, and as long
  as the agent takes when another tab has it. Ask again, and wait longer each time, up to 5 seconds. Each request counts as
  one of the 60 a minute, so go on after `TOO_MANY_REQUESTS` and `TOO_MANY_RUNS` too.
- `store.outcome()?.type` is `cancelled` if the last run was cut. The person may want to ask again.
- A call of a page tool that the closed page left open is in the conversation without a result. It is not run again, because
  the first page may have done so. Your agent hears that nobody answered.
- After a lost connection, do this before you let the person repeat something that changes data. The run may have been
  finished, and only its answer got lost.
- A page that has part of a conversation gets the rest without asking, at the head of its next run. Without `snapshots()` it
  cannot take that in, and every later answer brings it again.
- A page that opened an empty thread and waited has nothing that shows what another tab said since. If two tabs may open one
  new thread, do this once more before its first words.

This needs a server with `forma-ag-ui`. Another one ignores the member, and may answer the last message again.

## Tools the page runs

The agent may call a tool that lives in the page. The run then finishes with the call unanswered,
`selectPendingToolCalls(store)` has the call, `registry.run` runs the tool, and the next request carries the result.
Nothing runs by itself.

The server has to allow the tool by its name, and says how its result must read.

What reads a call from the stream and what runs it is a file of its own, about 3,600 bytes gzip, which a page asks for
when the first event of a tool call arrives. A page whose agent never calls a tool loads nothing of it, and has about
1,300 bytes for its tools from the start. The stream waits for the file at that first call: for the time of one
request, once in a visit. When the file does not come, because the page is older than the deployment or the network is
gone, the run settles as `rejected` after ten seconds at the most, the page hears why through `reportError`, and the
next call asks for it again. Build with code splitting, as `codeSplitting: true` of `@getforma/build` does. Without it
the file is a part of the page's script.

- Never give one registry to two clients, also not one after the other. An answer that comes after the first client
  was disposed would go out with the next request of the second, on another thread.
- Only a registered tool runs, at most once for a call, with arguments that fit its `parameters`.
- `parameters` may use `type`, `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`,
  `minimum`, `maximum` and `pattern`. In a build for development, which is what the condition `development` resolves
  to, `register` throws for a keyword it could not check, and for an `enum` of objects or lists. A production build
  reads `parameters` with the first call of the tool: that call and every later one is then answered as failed, the
  page hears the keyword through `reportError`, and the tool never runs. A name that is taken, and a tool that has to
  ask where there is no `consent`, make `register` throw in both.
- A call that cannot run is answered with the reason. When a tool throws, the page hears the error through
  `reportError`, and the agent hears only that the tool failed. To tell the agent more, return it.
- The results that wait for the next request may have 1 MiB together, as JSON. One that does not fit is answered as
  "the result is too large". For a picture or a whole page, return an address or only a part.
- There is no time limit. If the next request goes out first, the call is answered as unfinished and a later result is dropped.
- Say what each tool does: `'read-only'` or `'side-effects'`. Anything else counts as side effects.

### Ask before a tool with side effects

Such a tool runs only once the person allowed that call, in a control of your own. The package draws nothing.

```ts
import { createToolRegistry } from '@getforma/ag-ui';

const registry = createToolRegistry({
  // Your dialog, outside anything the agent draws. It closes when `signal` aborts.
  consent: async ({ tool, args, signal }) => {
    const choice = await confirmDialog({ title: tool.description, details: args, signal });
    if (choice === 'always') registry.grant(tool.name, 'until this page closes');
    return choice === 'once' || choice === 'always';
  },
});
registry.register(book, args => api.book(args), 'side-effects');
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

The server hears of it too, for its own record: the request that carries the results has
`forwardedProps: {forma: {consent: {version: 1, calls: {"call-1": "allowed"}}}}`. The words are those of `answer`, and `scope`,
`readOnly` or `notRun` where nobody was asked. A tool that still runs when the conversation goes on is among them. No name of a scope is in it. It is what the page says, so a server may write it down
and may not rely on it.

`selectToolCalls(store)` gives every call, the agent's own included, with `open`, `args` or `problem`, and `result`.

## Answer what the agent asks

A tool of the page asks in the page. When the *server* needs an approval, the agent ends its run with interrupts. With
`interrupts()` among the families, the store holds them, and nothing but an answer to all of them is sent.

```ts
import type { PendingInterrupt, ResumeEntry } from '@getforma/ag-ui';

async function decide(open: readonly PendingInterrupt[]): Promise<ResumeEntry[]> {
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

With [`@getforma/a2ui`](../a2ui/README.md#when-the-agent-asks) on the page, `renderInterrupts` draws a form for each question
and gives you the entries. It reads `selectAnswerable(store)`: what is pending, and after a run that had the answers broke
off the same questions again, because the same answers may go out again. `expired` is then `false`: the answers were in time.

The server decides what a payload means. Here `approved: true` says yes, and `cancelled` says no. To a question without a
`responseSchema` a `resolved` entry is a yes without any payload, and that is what `renderInterrupts` sends. The
[README of `forma-ag-ui`](../../crates/forma-ag-ui/README.md#ask-before-you-act) reads both.

- A request that leaves one out, answers one twice, names another or resolves an expired one settles
  `rejected`. `failure.message` names the interrupt, and all of them still wait.
- `expired` goes by the page's clock when it is read. No event says when, so set a timer for `expiresAt`
  if you draw it. An expired interrupt can only be cancelled.
- If the connection is lost, the answers go out again with a new `runId`, before their run has started and after. The same
  answers count once. Other ones are refused, because the first may have been carried out already.
- If the page never heard that run start and the time is over by now, it can only cancel. So keep a way to ask the person
  again, as `tryAgain` above does. If the server did take the first answer, it says `INTERRUPT_ANSWERED`.
- If the page never heard the question, it does not know that the thread waits. Whatever it sends next, the server asks again,
  and the run finishes with the interrupts. The message it sent is in the conversation and goes out with the answers, so
  [your agent](../../crates/forma-ag-ui/README.md#the-agent) gets both in one request. A second
  tab on the thread learns of the question in the same way.
- If another tab answered first, `failure.code` is `INTERRUPT_ANSWERED`, also when more was asked and answered since. The question is then gone from
  `selectInterrupts(store)`, and the next request goes on with the thread. A message or tool result that waited behind the
  question did not count yet. Send the conversation again without the answers, as `tryAgain` above does.
- If the server does not know the question any more, as after a restart of one that keeps threads in memory, the answer is
  left out and the run goes on. The questions are then in `selectAnswerable(store)` once more, with `lost: true`, until the next
  run. Tell the person that their answer did not count. `renderInterrupts` does.
- A request for the thread as the server has it (`replay`) may go out while a question is open.
- Without `interrupts()` the client does not hold the next request back, and the server asks again each time.

These hold for a server with `forma-ag-ui`. Another one may not know an answer that comes again.

## Test your page without an agent

`scriptAgent` is an agent that a test writes down: one answer for each request, over the real stream. This tests the chat
above, with its own client, and needs no model, no server and no browser:

```ts
// chat.test.ts
import { afterEach, expect, it, vi } from 'vitest';
import { cut, hang, message, pause, scriptAgent } from '@getforma/ag-ui/testing';
import { say, tryAgain } from './chat.js';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('sends the question again after the connection was lost', async () => {
  const agent = scriptAgent([...message('m1', 'There a'), cut], message('m2', 'There are two seats.'));
  vi.stubGlobal('fetch', agent.fetch);

  expect((await say('Are there seats?')).status).toBe('truncated');
  expect((await tryAgain()).status).toBe('finished');
  const [first, second] = agent.requests;
  expect(second?.messages).toEqual(first?.messages);
});

it('waits for an agent that thinks, and not for one that is gone', async () => {
  vi.useFakeTimers();
  const agent = scriptAgent([pause(20_000), ...message('m3', 'Two are left.')], [hang]);
  vi.stubGlobal('fetch', agent.fetch);

  const thought = say('And now?');
  await vi.advanceTimersByTimeAsync(20_100);
  expect((await thought).status).toBe('finished');

  const silence = say('Hello?');
  await vi.advanceTimersByTimeAsync(120_000);
  expect((await silence).failure?.kind).toBe('timeout');
  expect(agent.open).toBe(0);
});
```

An answer is a list of steps, a `Response`, or a function that makes one of the two of the request:

| In a list | What the page gets |
|---|---|
| An event | That event. Your editor knows the types |
| `...message(id, 'Two ', 'seats')` | A whole message, in two pieces |
| `pause(500)` | Nothing for half a second. It waits with `setTimeout`, so the clock of your test runner moves it |
| `cut` | The end of the connection, in the middle of the run |
| `hang` | Nothing any more, and a connection that stays open. `agent.open` says how many the page still reads, which is 0 after its Stop button |

The start and the end of the run are added, with the ids of the request. End the list with a `RUN_FINISHED` of your own for a
question, or with a `RUN_ERROR`. A list that begins with `RUN_STARTED` goes out as it stands, so you can leave the end out.

| In place of a list | What the page gets |
|---|---|
| `refuse(409, 'THREAD_BUSY')` | A refusal, as `forma-ag-ui` writes it |
| `request => message('m', request.runId)` | An answer to what it sent. `async function* (request) { … }` sends each step when it is ready, always between a start and an end |
| `() => { throw new TypeError('offline'); }` | No connection |

`agent.requests` has each request as the page sent it, and `agent.answer(…)` adds answers later. A request that has no answer
fails and names itself.

**A run that happened becomes a test.** Export it with the [inspector](../a2ui/README.md#see-what-the-agent-sent) of
`@getforma/a2ui`, with its stand-ins for what was said, and give the file to the agent:

```ts
// lost-answer.test.ts
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { recordedAnswers, scriptAgent } from '@getforma/ag-ui/testing';
import { say } from './chat.js';

it('an answer that broke off is no answer', async () => {
  const agent = scriptAgent(...recordedAnswers(readFileSync('tests/fixtures/lost-answer.json', 'utf8')));
  vi.stubGlobal('fetch', agent.fetch);
  expect(await say('Are there two seats?')).toEqual({ status: 'truncated' });
  vi.unstubAllGlobals();
});
```

The page gets the same events in the same order, without the time between them, and each run ends as it did: also one that was
cut, refused or stopped. An event that broke the standard is not in the file, so such a run ends with a cut.

**In a browser test** the same agent answers for Playwright. `route.fulfill` takes a whole answer and no stream, so the
page gets it at once. Keep `pause`, `cut` and `hang` for tests like the one above:

```ts
// answer-with.ts
import type { Page } from '@playwright/test';
import type { ScriptedAgent } from '@getforma/ag-ui/testing';

export const answerWith = (page: Page, agent: ScriptedAgent) => page.route('**/agent', async route => {
  const answer = await agent.fetch('/agent', { body: route.request().postData() });
  await route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.text() });
});
```

The entry has nothing for a page, and a production build of a page that names it says so.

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
