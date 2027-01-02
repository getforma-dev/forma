// The page without `conversation`, as docs/agent-ui/by-hand-page.md shows it: our client, our bridge, our renderer. What
// the other pages draw is held to it, and with `their` it reads what somebody else's agent sends.
import { activities, createAgUiClient, interrupts, resume, selectInterrupts, snapshots, state, text, tools, createToolRegistry, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor, renderStatuses, renderSurfaces } from '@getforma/a2ui';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const problems: string[] = [];
const presses: object[] = [];
let their: typeof fetch | undefined;
let threadId = 'thread';
const main = document.querySelector('main')!;
main.replaceChildren();
const processor = new MessageProcessor({ catalogs: [basicCatalog] });
renderSurfaces(processor, main, { label: 'Assistant' });
const client = createAgUiClient({
  url: '/agent', families: [text(), activities(), snapshots(), state(), interrupts(), tools(createToolRegistry())],
  fetch: (url, init) => (their ?? fetch)(url, init),
});
const bridge = createSurfaceBridge(processor);
renderStatuses(bridge.statuses, main);
processor.onReport(({ level, code, message }) => problems.push(`${level} ${code}: ${message}`));

async function run(asks: BridgeRequest = {}, more: Partial<RunRequest> = {}) {
  const request = { threadId, runId: crypto.randomUUID(), messages: client.store.conversation(), ...await bridge.input(asks), ...more };
  const result = await client.run(request, bridge.hooks(client.store));
  bridge.settled(result);
  return result.failure ? { code: result.failure.code, message: result.failure.message, status: result.status } : client.store.outcome();
}
let pressed: Promise<unknown> = Promise.resolve();
processor.onAction(action => { presses.push(structuredClone(action)); pressed = run({ action }); });
Object.assign(globalThis, {
  interop: {
    presses, problems, run, settled: () => pressed,
    draw: (messages: object[]) => { processor.processMessages(messages as never); processor.complete(); },
    open(thread: string) { threadId = thread; return run(); },
    say: (content: string) => run({}, { messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content }] }),
    answer: (payload: never) => run({}, resume(client.store, selectInterrupts(client.store).map(({ id }) => ({ interruptId: id, status: 'resolved', payload })))),
    asked: () => selectInterrupts(client.store).map(({ message }) => message),
    heard: () => client.store.conversation().filter(({ role }) => role === 'assistant').map(({ content }) => content),
    statuses: () => bridge.statuses(),
    talkWith(agent: typeof fetch) { their = agent; },
  },
});
