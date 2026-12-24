// The page of browser.test.mjs: a shopping list with the browser's Back and Forward. The part of the application is the
// history: one entry for each state it showed. The state of an entry is all that the server needs to draw it.
import { createSurfaceBridge } from '../../packages/a2ui/dist/ag-ui.js';
import { MessageProcessor } from '../../packages/a2ui/dist/engine.js';
import { catalogFromDocument } from '../../packages/a2ui/dist/testing.js';
import { activities, createAgUiClient, selectMessages, selectState, snapshots, state, text } from '../../packages/ag-ui/dist/index.js';
import document_ from '../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json' with { type: 'json' };

const threadId = new URL(location.href).searchParams.get('thread');
const processor = new MessageProcessor({ catalogs: [catalogFromDocument(document_)] });
const bridge = createSurfaceBridge(processor);
const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()] });
const { store } = client;

async function send(asks, more) {
  const request = { threadId, runId: crypto.randomUUID(), messages: store.conversation(), ...await bridge.input(asks), ...more };
  const result = await client.run(request, bridge.hooks(store));
  bridge.settled(result);
  draw();
  return result;
}
// One after the other: a person can press Back twice before the first answer is there.
let last = Promise.resolve();
const run = (asks = {}, more = {}) => (last = last.then(() => send(asks, typeof more === 'function' ? more() : more)));

/** Shows the surface that belongs to a state. The conversation stays as it is. */
const show = earlier => (last = last.then(() => send({ paint: true, shows: selectState(store) }, { state: earlier })));

async function say(words) {
  await run({}, () => ({ messages: [...store.conversation(), { id: crypto.randomUUID(), role: 'user', content: words }] }));
  history.pushState(selectState(store), '');
}
addEventListener('popstate', ({ state: earlier }) => { if (earlier) void show(earlier); });

/** The catalog of this test has no views, so the page lists what its surface holds. */
function draw() {
  const rows = processor.surface('shopping')?.dataModel.get('/items') ?? [];
  document.querySelector('ul').replaceChildren(...rows.map(({ name }) => Object.assign(document.createElement('li'), { textContent: name })));
  document.querySelector('output').textContent = selectMessages(store).map(({ content }) => content).join(' / ');
  document.body.dataset.runs = String(Number(document.body.dataset.runs ?? 0) + 1);
}
document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  void say(event.target.elements.words.value);
});

// The thread has what the person was looking at last. If the last run was cut, or there is none, its state is drawn.
// After a reload the server needs a moment to see that the page before is gone.
while ((await run({ replay: true })).failure?.code === 'THREAD_BUSY') await new Promise(resolve => setTimeout(resolve, 200));
if (!bridge.trusted()) await run({ paint: true });
history.replaceState(selectState(store), '');
document.body.dataset.ready = 'yes';
