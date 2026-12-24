# @getforma/a2ui

For a page that draws a screen an agent composed, by the A2UI 1.0 standard, only from
the component catalogs it was built with. Today it draws six of the standard's components, in a simple form.

**Experimental and unpublished.** This package is being built in the open on its
own 0.x line. It is not part of the coordinated Forma release.

| Entry | What it is | Today |
|---|---|---|
| `@getforma/a2ui` | The engine and the renderer | Works |
| `@getforma/a2ui/engine` | The engine alone, without a DOM | Works |
| `@getforma/a2ui/basic` | The standard's 18 basic components | Text, Row, Column, List, Card and Button in a simple form, and the 14 functions |
| `@getforma/a2ui/ag-ui` | A2UI carried by an AG-UI run | Works |
| `@getforma/a2ui/define` | The words a catalog of your own components is declared in. For a build, in Node | Works |
| `@getforma/a2ui/build` | `writeCatalog`: the document, types, page, server notes and model instructions of a declared catalog. For a build, in Node | Works |
| `@getforma/a2ui/inspector` | A development panel. Not for production pages | Empty |
| `@getforma/a2ui/testing` | Helpers for an application's tests | Works |

```ts
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const processor = new MessageProcessor({ catalogs: [basicCatalog] });
renderSurfaces(processor, document.querySelector('main')!, { label: 'Reports assistant' });
processor.onAction(action => { /* send it to the agent */ });
processor.onReport(report => { /* what went wrong, for you and for the agent */ });
processor.processMessages(messages);   // as they arrive
```

Each surface stands in a frame with your label, which no message can change or cover.
What a component throws in a binding after its first run reaches only `onError` of
`@getforma/core`, and a production build prints nothing about it. Register that handler.

## Components of your own

Declare them in a `catalog.ts`, write a view for each, and let `writeCatalog` write the rest. The page then imports
`catalog` from `generated/page` and passes it to `MessageProcessor`, beside `basicCatalog` or in place of it.
[How a component and a catalog are declared](../../docs/design/agent-ui/DEFINITION.md) has two examples in full.

Pictures, sound and films load from the page's own origin only. To allow another one, name every origin you want,
your own too, and allow it in the page's policy as well:

```ts
renderSurfaces(processor, main, { mediaOrigins: [location.origin, 'https://media.example/shop/'] });
```

A page from `forma-server` allows pictures of its own origin, and no sound or film: a route names their sources with
`PolicyExtensions::media_src`.

## Parts of the Basic Catalog in your own way

Text is plain unless you name `richText`, which draws headings, lists, emphasis and code. Icons come from a default set
unless you give a path for a name, on a grid of 24 by 24. Your function also gets the paths that an agent sends:

```ts
import { createBasicCatalog, richText, type IconDerive } from '@getforma/a2ui/basic';

const paths: Record<string, string> = { home: 'M4 11l8-7 8 7v9H4z' };
const path: IconDerive['path'] = ({ name = '', svgPath }) => svgPath ?? paths[name] ?? '';   // '' is drawn from the default set
const catalog = createBasicCatalog({ components: { Text: { impl: richText }, Icon: { later: { path } } } });
```

## While a surface arrives

A component that has not arrived takes no space, and appears in its place without touching what is there. What is still
missing when the run ends, or cannot be drawn at all, is said in one sentence below the surface. Why goes to `onReport`.

```ts
import { createSignal } from '@getforma/core';
import { renderStatuses, renderSurfaces } from '@getforma/a2ui';

renderSurfaces(processor, main, {
  fallbacks: { error: ({ componentId }) => myNote(componentId) },   // in its place, instead of the sentence. Null shows nothing
  messages: { lang: 'de', close: 'Schließen', incomplete: 'Ein Teil fehlt.', icons: { shoppingCart: 'Warenkorb' } },
});
// One sentence while surfaces are being made, or when one failed. What failed before the last question is left out.
const [earlier, setEarlier] = createSignal(bridge.statuses());
renderStatuses(() => bridge.statuses().filter(status => !earlier().includes(status)), main);
// And before each question, in `run` below: setEarlier(bridge.statuses());
```

| | |
|---|---|
| The end of a run | The bridge knows it. Without the bridge call `processor.complete()`, or `processor.settle()` when the run broke off, or nobody can say that something is missing |
| `fallbacks` | `pending` for what may still come, `error` for the rest. Each makes a new element or gives null. One that throws, or gives an element a second time, is reported, and the page stands |
| `messages` | Every word that the package says by itself. Those you leave out stay English and are marked so. `lang` is only needed when yours are not in the language of the page |
| Room for what will come | An agent that knows can keep it: `"dev_getforma_placeholder": { "version": 1, "lines": { "chart": 12 } }` in the metadata extensions of the component that names `chart`. The box is empty and has the class `a2ui-placeholder` |
| One line for the last question | `statuses()` also holds what the agent gave up earlier in the conversation. An entry that did not change is the same object, so the filter above finds it. It also hides an activity that failed before and fails again without `building` or a new paint in between: its entry did not change. Without the filter the sentence stays beside what is right now |
| A film or a sound | Says that it is not available when the run is over without an address, or at once when the page refuses the address |

## For a person who does not see the page

Each component has a name, a role and its errors for a screen reader, and works with the keyboard alone. When an agent
paints the surface again, a person stays in the field that they were in. New content is announced once it is quiet:
"Reports assistant: new content", with your label.

- An agent can give any component a label, a description, a live region or `hidden` with `@accessibility`.
- In a component of your own, put `data-control` on the element that a person uses, if it is not the component's own element. The label goes there. Name the element with a `<label>`.
- In development `onReport` gets a warning for a control that has no name.
- Give two surfaces that stand beside each other different labels. The label is how a person tells one region from the other.

[The check with a screen reader](../../docs/design/agent-ui/A11Y-CHECK.md) takes a person twenty minutes.

## Carry it on AG-UI

`createSurfaceBridge` joins the engine to a client of [`@getforma/ag-ui`](../ag-ui/README.md). It draws the surfaces that a
run brings, and it writes what the next request says for A2UI. The server's half is the feature `agui` of
[`forma-a2ui`](../../crates/forma-a2ui/README.md), and any agent behind upstream's A2UI middleware works too.

```ts
import { activities, createAgUiClient, snapshots, state, text, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const threadId = crypto.randomUUID();
const processor = new MessageProcessor({ catalogs: [basicCatalog] });
renderSurfaces(processor, document.querySelector('main')!, { label: 'Reports assistant' });
const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()] });
const bridge = createSurfaceBridge(processor);

let isBusy = false;
async function run(asks: BridgeRequest = {}, more: Partial<RunRequest> = {}) {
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

processor.onAction(action => void run({ action }));
await run(); // the first paint
```

| | |
|---|---|
| Changes only | While `trusted()`, the request says so, and a Forma server sends what changed. After a run that failed, was cut or was stopped the next one is a full paint, and so it is now and then after many changes. A surface of more than 50,000 JSON values is painted in full every time. A full paint costs what a person had typed, unless the surface returns its data |
| `settled` | Call it with the result of every run, before the next `input()`. Without it the bridge trusts nothing |
| Undo | `run({ paint: true, shows: now }, { state: earlier })`: draw the state I send, the page shows this other one |
| A press that waits | Nothing waits but reports of what went wrong. They go out with the next request and start none |
| An old page | `failure.code` is `A2UI_CATALOG_MISMATCH` when the server has none of the page's catalogs, as after a release. Ask the person to load the page again |
| `statuses()` | The activities that have a status in place of a surface: `building`, `retrying` or `failed`. Tracked. `renderStatuses` shows them, or you do |
| One client | One bridge, with its processor, serves one client. What a person typed goes back to the agent that made the surface, and to no other |
| `inlineCatalogs` | Off. Turn it on only for an agent that you know takes catalogs from a page |

## When the page is loaded again, and Back and Forward

The server has the thread with its surfaces. Keep the thread's id in the address, and put these lines in place of the first
paint above:

```ts
// Another tab may have a run open, and a request that is refused for it counts as one of the 60 a minute.
const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];
let result = await run({ replay: true });
for (let wait = 200; LATER.includes(result?.failure?.code ?? ''); wait = Math.min(2 * wait, 5_000)) {
  await new Promise(resolve => setTimeout(resolve, wait));
  result = await run({ replay: true });
}
if (!bridge.trusted()) await run({ paint: true }); // a new thread, or its last run was cut
```

A run of another tab can take a minute with a slow model. Show that the page waits for it.

The browser's history is your part: one entry for each state that the page showed. To draw the surface of an entry is the
server's, as for Undo:

```ts
history.replaceState(selectState(client.store), '');
async function say(content: string) {
  await run({}, { messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content }] });
  history.pushState(selectState(client.store), '');
}
addEventListener('popstate', ({ state }) => {
  if (state) void run({ paint: true, shows: selectState(client.store) }, { state });
});
```

The conversation stays as it is. A reload after Back shows the surface that the person went back to.

## Versions of a catalog

Pages are cached, so a catalog never changes once it is released. Its id carries its version, as in
`https://example.com/catalogs/reports/v1/catalog.json`.

1. When you release a catalog, copy `generated/catalog.json` to `published/v1.json` beside `catalog.ts`, and commit it.
2. From then on `writeCatalog` refuses any other content under that id, a changed sentence included, and says what changed.
3. For a change, give the catalog the id with `v2`. A page lists the ids it was built with, and the server picks one it also has. Another name or host is a change too.
4. Keep `published/v1.json` for as long as your server accepts pages built with it.

The Rust side is [`forma-a2ui`](../../crates/forma-a2ui/README.md).

## Use it before the first release

It is not on npm yet. Pack it from a commit you name, and commit the archives to your
application:

```sh
git clone https://github.com/getforma-dev/forma.git && cd forma
git checkout <commit>
npm ci --ignore-scripts
npm run build
mkdir -p <application>/vendor
npm pack --pack-destination <application>/vendor -w packages/ag-ui -w packages/a2ui
cd <application>
npm install @getforma/core ./vendor/getforma-ag-ui-0.1.0.tgz ./vendor/getforma-a2ui-0.1.0.tgz
```

`@getforma/core` 3.2 or later is a peer. Only `@getforma/a2ui/ag-ui` needs
`@getforma/ag-ui`; leave that archive out if you carry A2UI another way.
npm cannot install one folder of a git repository, so a git address does not work here.
