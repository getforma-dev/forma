# @getforma/ag-ui

Reads the stream of events that an agent sends to a page, by the AG-UI 1.0 standard: a client that sends one request
and reads its answer, the checks of that stream, and a store that holds the conversation. The base entry has no
dependencies.

It draws nothing, and it is not an agent. What draws an agent's screen is
[`@getforma/a2ui`](../a2ui/README.md), and the server's side for Rust is
[`forma-ag-ui`](../../crates/forma-ag-ui/README.md).

**Experimental, and not published yet.** The package is built in the open on its own 0.x line, and is not part of the
coordinated Forma release. A name may still change.

**If the agent draws into your page, start with `conversation` of `@getforma/a2ui`.** It makes the client of this
package and sends every request itself, and `talk.client` is that client, with the same store, selectors and tools.
Use this package by itself for a page that talks with an agent in words.

## The smallest that works

Install `@getforma/ag-ui`, and give the client the route of your agent, on the page's own origin:

```ts
import { createAgUiClient, selectMessages, text } from '@getforma/ag-ui';

const client = createAgUiClient({ url: '/agent', families: [text()] });
client.store.subscribe(() => draw(selectMessages(client.store)));

const { status, failure } = await client.run({
  threadId, runId: crypto.randomUUID(),
  messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content: question }],
});
```

`draw` is yours, and so are `threadId` and `question`. It is called with the messages of both sides while the answer
arrives, piece by piece. `status` is `finished` when the agent said so. After `failed` and `rejected`, `failure` says
why. `truncated` is a stream that was cut, and `aborted` one that you stopped: these may have no `failure`.

## What it exports

| Entry | What it is | Where it is explained |
|---|---|---|
| `@getforma/ag-ui` | The client, its checks and the store: everything below but the last two rows | |
| `@getforma/ag-ui/forma` | `mirror`: a selector of the store as a tracked getter of Forma. Needs `@getforma/core` 3.2 or later | [A store that is drawn with Forma](../../docs/agent-ui/by-hand-page.md#a-store-that-is-drawn-with-forma) |
| `@getforma/ag-ui/testing` | `scriptAgent`, an agent that a test writes down, with `message`, `pause`, `cut`, `hang`, `refuse` and `recordedAnswers`. Not for a page | [Testing](../../docs/agent-ui/testing.md#the-page-against-an-agent-that-the-test-writes-down) |

| Of the base entry | What it is | Where it is explained |
|---|---|---|
| `createAgUiClient`, with `run`, `stop`, `dispose` and `limits` | One client serves one thread. `run` gives the status of the run and its `failure`, and rejects only while a run is open | [The client and its store](../../docs/agent-ui/by-hand-page.md#the-client-and-its-store) |
| `text`, `steps`, `activities`, `tools`, `interrupts`, `state`, `snapshots`, `metadata`, `usage` | The families of events. A page names the ones that it reads, and a bundler leaves the others out | [The families of events](../../docs/agent-ui/by-hand-page.md#the-families-of-events) |
| `selectMessages`, `selectSteps`, `selectActivities`, `selectState`, `selectUsage` | What the store holds, for reading. An object that did not change is the same object | [The families of events](../../docs/agent-ui/by-hand-page.md#the-families-of-events) |
| `createToolRegistry`, `selectToolCalls`, `selectPendingToolCalls`, `selectToolRecords` | Tools that the page runs for the agent, with the consent of the person and a record of each call | [A tool of the page](../../docs/agent-ui/questions.md#a-tool-of-the-page), [every rule](../../docs/agent-ui/by-hand-page.md#tools-of-the-page) |
| `resume`, `selectInterrupts`, `selectAnswerable` | What the agent stopped to ask, and the request that answers it | [A dialog of your own](../../docs/agent-ui/by-hand-page.md#a-dialog-of-your-own) |
| `createRunStore` | An empty store, as a client makes one: for a test of what draws a store | |
| `AG_UI_PROTOCOL_VERSION`, and the types | The version that it speaks, and a type for each event, message and part of a request of the standard | |

[A chat in words, with a tool and a question](../../docs/agent-ui/by-hand-page.md#a-chat-in-words-with-a-tool-and-a-question)
is a whole page with this package alone, and [Troubleshooting](../../docs/agent-ui/troubleshooting.md) has every code
and every kind of failure.

## Before the first release

It is not on npm yet. Until it is, the packages are built and packed from a clone of the repository:
[the quickstart has the lines](../../docs/agent-ui/quickstart.md#before-the-first-release), also for an application of
your own.

## License, and the rest

MIT. Report a vulnerability privately, as [SECURITY.md](../../SECURITY.md) says.

- [The guides](../../docs/agent-ui/README.md), from what agent UI is to testing it without a model.
- [Which other software it works with](../../docs/agent-ui/compatibility.md): other renderers, and agents of others.
- [The profile](../../docs/design/agent-ui/PROFILE.md): what the package does with each part of the standard, and what
  it leaves out.
