// The page of streaming.test.mjs: the shopping list and the plan, drawn with the components of the Basic Catalog, as the
// page for work by hand has it (docs/agent-ui/by-hand-page.md). A person can stop a run.
import { createSurfaceBridge } from '../../packages/a2ui/dist/ag-ui.js';
import { basicCatalog } from '../../packages/a2ui/dist/basic.js';
import { MessageProcessor, renderSurfaces } from '../../packages/a2ui/dist/index.js';
import { activities, createAgUiClient, snapshots, state, text } from '../../packages/ag-ui/dist/index.js';
import { openThread } from './thread.mjs';

const threadId = new URL(location.href).searchParams.get('thread');
const processor = new MessageProcessor({ catalogs: [basicCatalog] });
const reports = [];
processor.onReport(report => reports.push(`${report.code}: ${report.message}`));
renderSurfaces(processor, document.querySelector('main'), { label: 'Shopping' });
const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()] });
const bridge = createSurfaceBridge(processor);

async function send(asks, more) {
  const request = { threadId, runId: crypto.randomUUID(), messages: client.store.conversation(), ...await bridge.input(asks), ...more };
  const result = await client.run(request, bridge.hooks(client.store));
  bridge.settled(result);
  return result;
}
/** One run after the other. The run of a page that was stopped may still be open on the server for a moment. */
let last = Promise.resolve();
function run(asks = {}, more = () => ({})) {
  document.body.dataset.open = 'yes';
  last = last.then(() => openThread(() => send(asks, more()))).then(result => {
    Object.assign(document.body.dataset, { runs: String(Number(document.body.dataset.runs ?? 0) + 1), ended: result.status, reports: JSON.stringify(reports) });
    delete document.body.dataset.open;
  });
  return last;
}

/** What a surface holds, for the test to compare with what the server has of it. */
window.held = id => {
  const surface = processor.surface(id);
  return surface ? { components: Object.fromEntries(surface.componentIds().sort().map(id => [id, surface.component(id).definition()])), data: structuredClone(surface.dataModel.get('/')) } : null;
};

processor.onAction(action => void run({ action }));
document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  const words = event.target.elements.words.value;
  void run({}, () => ({ messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content: words }] }));
});
document.querySelector('#stop').addEventListener('click', () => client.stop());

await run({ replay: true });
if (!bridge.trusted()) await run({ paint: true });
document.body.dataset.ready = 'yes';
