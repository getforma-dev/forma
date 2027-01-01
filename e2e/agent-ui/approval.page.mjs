// The page of approval.test.mjs: a conversation with the guarded route of the example server, and the forms for what its
// agent asks. As docs/agent-ui/by-hand-page.md has it, with a page that says what it was told.
import { renderInterrupts } from '../../packages/a2ui/dist/approvals.js';
import { basicCatalog } from '../../packages/a2ui/dist/basic.js';
import { mirror } from '../../packages/ag-ui/dist/forma.js';
import { createAgUiClient, interrupts, resume, selectAnswerable, selectMessages, snapshots, text } from '../../packages/ag-ui/dist/index.js';
import { openThread } from './thread.mjs';

const threadId = new URL(location.href).searchParams.get('thread');
const client = createAgUiClient({ url: '/agent', families: [text(), snapshots(), interrupts()] });
const { store } = client;
const run = (more = {}) => client.run({ threadId, runId: crypto.randomUUID(), messages: store.conversation(), ...more });

renderInterrupts(mirror(store, selectAnswerable), document.querySelector('main'), { catalog: basicCatalog, label: 'Reports assistant', answer: entries => run(resume(store, entries)) });
store.subscribe(() => { document.querySelector('output').textContent = selectMessages(store).map(({ content }) => content).join(' / '); });
document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  void run({ messages: [...store.conversation(), { id: crypto.randomUUID(), role: 'user', content: event.target.elements.words.value }] });
});
await openThread(() => run({ forwardedProps: { forma: { replay: { version: 1 } } } }));
document.body.dataset.ready = 'yes';
