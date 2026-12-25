// A page with an agent, as the README has it, that a test can mount the inspector beside. The test is the agent.
import { activities, createAgUiClient, selectMessages, snapshots, state, text, tools, type RunAgentInput, type RunResult } from '@getforma/ag-ui';
import { createSurfaceBridge } from '../../src/ag-ui.js';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderSurfaces, type A2uiReport, type SurfacesOptions, type UserAction } from '../../src/index.js';
import { inspect, readRecording, replay } from '../../src/inspector.js';

type Body = Record<string, unknown>;
const message = (operation: string, body: object): Body => ({ version: '1.0', [operation]: body });

function page(options: SurfacesOptions = { label: 'Reports assistant' }) {
  const host = document.createElement('main');
  document.body.append(host);
  const processor = new MessageProcessor({ catalogs: [basicCatalog], locale: 'en-US', timeZone: 'UTC' });
  const views = renderSurfaces(processor, host, options);
  const reports: A2uiReport[] = [];
  const actions: UserAction[] = [];
  processor.onReport(report => reports.push(report));
  processor.onAction(action => actions.push(action));
  let answer: (request: RunAgentInput) => Response;
  const fetch = async (_url: unknown, init?: RequestInit): Promise<Response> => answer(JSON.parse(String(init?.body)) as RunAgentInput);
  const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state(), tools()], fetch: fetch as typeof globalThis.fetch, limits: { maxResponseEvents: 200_000 } });
  const bridge = createSurfaceBridge(processor);
  let runs = 0;
  return {
    host, processor, views, reports, actions, client, bridge,
    said: () => selectMessages(client.store).map(({ content }) => content),
    send: (...messages: Body[]): void => processor.processMessages(messages),
    /** For a test that calls `client.run` by itself. */
    answerWith(next: typeof answer): void { answer = next; },
    inspect: (): (() => void) => inspect({ processor, views, client, options }),
    /** One run. `end` is its last event, and `null` cuts it. A `response` takes the place of the stream. */
    async run(events: Body[], { end = { type: 'RUN_FINISHED' }, response, more = {} }: { end?: Body | null; response?: { status: number; body: Body }; more?: Partial<RunAgentInput> } = {}): Promise<RunResult> {
      answer = ({ threadId, runId }) => {
        if (response) return new Response(JSON.stringify(response.body), { status: response.status, headers: { 'Content-Type': 'application/json' } });
        const all = [{ type: 'RUN_STARTED', threadId, runId }, ...events, ...(end ? [end.type === 'RUN_FINISHED' ? { threadId, runId, ...end } : end] : [])];
        return new Response(all.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
      };
      const result = await client.run({ threadId: 'thread', runId: `run-${runs += 1}`, messages: [], ...await bridge.input(), ...more }, bridge.hooks(client.store));
      bridge.settled(result);
      return result;
    },
  };
}

const messages = {
  create: (surfaceId: string, body: object = {}): Body => message('createSurface', { surfaceId, catalogId: basicCatalog.id, ...body }),
  components: (surfaceId: string, components: object[]): Body => message('updateComponents', { surfaceId, components }),
  data: (surfaceId: string, path: string, value: unknown): Body => message('updateDataModel', { surfaceId, path, value }),
  remove: (surfaceId: string): Body => message('deleteSurface', { surfaceId }),
};
const events = {
  paint: (messageId: string, ...sent: Body[]): Body => ({ type: 'ACTIVITY_SNAPSHOT', messageId, activityType: 'a2ui-surface', replace: true, content: { a2ui_operations: sent } }),
  add: (messageId: string, ...sent: Body[]): Body => ({ type: 'ACTIVITY_DELTA', messageId, activityType: 'a2ui-surface', patch: sent.map(value => ({ op: 'add', path: '/a2ui_operations/-', value })) }),
};

/**
 * The surfaces in a place, as text. Without the line that tells a screen reader of new content: it comes and goes by a
 * timer, a while after what it is about.
 */
const drawn = (root: ParentNode): string[] => [...root.querySelectorAll('.a2ui-surface')].map(surface => {
  const copy = surface.cloneNode(true) as Element;
  for (const news of copy.querySelectorAll('.a2ui-surface-news')) news.remove();
  return copy.outerHTML;
});

export const bench = { drawn, page, messages, events, inspect, readRecording, replay, basicCatalog, MessageProcessor, renderSurfaces };
export type Bench = typeof bench;
Object.assign(globalThis, { bench });
