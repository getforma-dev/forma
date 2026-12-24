// A page of the shopping list, as an application writes it: the client of @getforma/ag-ui, the engine and the bridge of
// @getforma/a2ui, against the example server of forma-a2ui.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSurfaceBridge } from '../../packages/a2ui/dist/ag-ui.js';
import { MessageProcessor, newBudget, resolveAction } from '../../packages/a2ui/dist/engine.js';
import { catalogFromDocument } from '../../packages/a2ui/dist/testing.js';
import { activities, createAgUiClient, createToolRegistry, interrupts, selectInterrupts, selectState, snapshots, state, text, tools } from '../../packages/ag-ui/dist/index.js';
import { LIMIT_MS, eventsIn } from './support.mjs';

const document = JSON.parse(readFileSync(new URL('../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json', import.meta.url), 'utf8'));
export const catalog = catalogFromDocument(document);

/** What a page shows. */
export const shown = surface => ({
  components: Object.fromEntries(surface.componentIds().sort().map(id => [id, surface.component(id).definition()])),
  data: structuredClone(surface.dataModel.get('/')),
});

/** A page that gets these messages and never had any others. */
export function fresh(messages) {
  const processor = new MessageProcessor({ catalogs: [catalog] });
  processor.onReport(report => assert.fail(report.message));
  processor.processMessages(messages);
  return shown(processor.surface('shopping'));
}

/** What a browser adds by itself: where the page is from, and its cookies. */
export const browserHeaders = (origin, visitor) => ({ Origin: origin, Cookie: `visitor=${visitor}` });

let threads = 0;
/**
 * A page of the list. `change` may rewrite a request on its way, as if the page were of another version, and `hear`
 * the response. `send` stands in for the network. A page with the thread of another one is that page loaded again, or a second tab of the same visitor.
 */
export function openPage({ server, change = request => request, hear = response => response, catalogs = [catalog], origin = () => server.origin, threadId = `list-${++threads}`, visitor = threadId, isTalking = false, send = globalThis.fetch }) {
  const processor = new MessageProcessor({ catalogs });
  const reports = [];
  processor.onReport(report => reports.push(report));
  const bridge = createSurfaceBridge(processor);
  const runs = [];
  const fetch = async (_url, init) => {
    const request = change(JSON.parse(init.body));
    const run = { request, chunks: [] };
    runs.push(run);
    const response = await send(`${origin()}/agent`, {
      ...init, mode: 'cors', body: JSON.stringify(request), headers: { ...init.headers, ...browserHeaders(origin(), visitor) }, signal: AbortSignal.any([init.signal, AbortSignal.timeout(LIMIT_MS)]),
    });
    if (!response.ok) return response;
    return hear(new Response(response.body.pipeThrough(new TransformStream({ transform(chunk, out) { run.chunks.push(chunk); out.enqueue(chunk); } })), response));
  };
  const registry = createToolRegistry();
  const located = [];
  registry.register({ name: 'locate', description: 'Says where the person is.' }, () => { located.push('Lyon'); return { town: 'Lyon' }; }, 'read-only');
  // A page that also answers questions and runs a tool.
  const more = isTalking ? [interrupts(), tools(registry)] : [];
  const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state(), ...more], fetch });
  const { store } = client;
  const pageId = threads += 1;
  /** One run, as an application makes it. */
  const run = async (asks = {}, members = {}) => {
    const result = await client.run({ threadId, runId: `run-${pageId}-${runs.length + 1}`, messages: store.conversation(), ...await bridge.input(asks), ...members }, bridge.hooks(store));
    bridge.settled(result);
    return result;
  };
  const surface = () => processor.surface('shopping');
  const pressed = [];
  processor.onAction(action => pressed.push(action));
  return {
    processor, bridge, client, store, runs, reports, run, surface, threadId, visitor, registry, located,
    asked: () => selectInterrupts(store),
    /** What a page does first: it asks for its thread, as the server has it. */
    async start() {
      let result = await run({ replay: true });
      // The server takes a moment to see that the page before is gone.
      for (const begun = performance.now(); result.failure?.code === 'THREAD_BUSY' && performance.now() - begun < LIMIT_MS;) {
        await new Promise(resolve => setTimeout(resolve, 100));
        result = await run({ replay: true });
      }
      return result;
    },
    say: words => run({}, { messages: [...store.conversation(), { id: `said-${pageId}-${runs.length}`, role: 'user', content: words }] }),
    type: words => surface().dataModel.set('/draft', words),
    /** What a press of the button sends. */
    action() {
      const live = surface();
      live.dispatch(resolveAction(live.component('add').property('action'), 'add', { surface: live, scope: { path: '/' }, read: path => live.dataModel.get(path), isUserActivated: true, inAction: true, budget: newBudget() }));
      return pressed.pop();
    },
    press() { return run({ action: this.action() }); },
    events: () => eventsIn(runs.at(-1).chunks),
    /** How the surface came in the last run. */
    carried: () => eventsIn(runs.at(-1).chunks).filter(({ type }) => type.startsWith('ACTIVITY')).map(({ type }) => type),
    rows: () => surface().dataModel.get('/items').map(({ name }) => name),
    items: () => selectState(store)?.items ?? [],
  };
}
