import { activities, createAgUiClient, interrupts, selectActivities, snapshots, state, text, tools, type RunAgentInput, type RunResult } from '../../../ag-ui/src/index.js';
import { createSurfaceBridge, type BridgeOptions, type BridgeRequest } from '../../src/ag-ui.js';
import { functions } from '../../src/basic/functions.js';
import { MessageProcessor, type A2uiReport, type Catalog, type ProcessorOptions, type UserAction } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { readUpstreamJson } from '../conformance/suites.js';

export type Fields = Record<string, unknown>;

export const BASIC: Catalog = { ...catalogFromDocument(readUpstreamJson('catalogs/basic/v1/catalog.json')), functions };

export const message = (kind: string, body: Fields): Fields => ({ version: '1.0', [kind]: body });
export const create = (surfaceId = 's', body: Fields = {}): Fields => message('createSurface', { surfaceId, catalogId: BASIC.id, ...body });
export const components = (list: Fields[], surfaceId = 's'): Fields => message('updateComponents', { surfaceId, components: list });
export const data = (path: string, value: unknown, surfaceId = 's'): Fields => message('updateDataModel', { surfaceId, path, value });
export const remove = (surfaceId = 's'): Fields => message('deleteSurface', { surfaceId });
export const label = (id: string, text: unknown): Fields => ({ id, component: 'Text', text });
/** A surface with one text, whole in one message. */
export const surface = (text: unknown, surfaceId = 's', body: Fields = {}): Fields => create(surfaceId, { components: [label('root', text)], ...body });

export const snapshot = (messages: unknown, id = 'a', more: Fields = {}): Fields => ({ type: 'ACTIVITY_SNAPSHOT', messageId: id, activityType: 'a2ui-surface', replace: true, content: { a2ui_operations: messages }, ...more });
export const patch = (patch: unknown, id = 'a'): Fields => ({ type: 'ACTIVITY_DELTA', messageId: id, activityType: 'a2ui-surface', patch });
export const append = (messages: unknown[], id = 'a'): Fields => patch(messages.map(value => ({ op: 'add', path: '/a2ui_operations/-', value })), id);
export const status = (content: Fields, id = 'a'): Fields => ({ type: 'ACTIVITY_SNAPSHOT', messageId: id, activityType: 'a2ui-surface', replace: true, content });

/** How the server answers one request. `events` go between the start and the end of its run. */
export interface Answer {
  events?: unknown[];
  /** The last event. `null` cuts the stream before it. */
  end?: Fields | null;
  /** In place of a stream. */
  response?: () => Response | Promise<Response>;
}
const finished = (outcome?: Fields): Fields => ({ type: 'RUN_FINISHED', ...(outcome && { outcome }) });
export const CANCELLED = finished({ type: 'cancelled' });
export const FAILED: Fields = { type: 'RUN_ERROR', message: 'It failed.', code: 'FAILED' };

/** What a page shows of each surface: its components and its data. */
export function shown(processor: MessageProcessor): Fields {
  return Object.fromEntries(processor.surfaceIds().sort().map(id => {
    const live = processor.surface(id)!;
    const list = live.componentIds().sort().map(each => live.component(each).definition());
    return [id, { catalogId: live.catalogId, sendDataModel: live.sendDataModel, metadata: live.metadata(), components: list, data: JSON.parse(JSON.stringify(live.dataModel.get('/'))) as unknown }];
  }));
}

/** A page with a client, an engine and the bridge between them, on one thread. */
export function page({ options, bridging }: { options?: Partial<ProcessorOptions>; bridging?: BridgeOptions } = {}) {
  const processor = new MessageProcessor({ catalogs: [BASIC], locale: 'en-US', ...options });
  const [reports, actions, requests, answers]: [A2uiReport[], UserAction[], RunAgentInput[], Answer[]] = [[], [], [], []];
  processor.onReport(report => reports.push(report));
  processor.onAction(action => actions.push(action));
  const bridge = createSurfaceBridge(processor, bridging);
  const fetch = async (_url: unknown, init?: RequestInit): Promise<Response> => {
    const input = JSON.parse(String(init?.body)) as RunAgentInput;
    requests.push(input);
    const { events = [], end = finished(), response } = answers.shift() ?? {};
    if (response) return response();
    const { threadId, runId } = input;
    const all = [{ type: 'RUN_STARTED', threadId, runId }, ...events, ...(end ? [end.type === 'RUN_FINISHED' ? { threadId, runId, ...end } : end] : [])];
    return new Response(all.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state(), tools(), interrupts()], fetch: fetch as typeof globalThis.fetch });
  let runs = 0;
  return {
    processor, bridge, client, reports, actions, requests,
    errors: () => reports.filter(({ level }) => level === 'error').map(({ code, surfaceId }) => [code, surfaceId]),
    contents: () => selectActivities(client.store).map(({ content }) => content),
    /** One request, as an application makes it, and its answer. */
    async run(answer: Answer | unknown[] = {}, request?: BridgeRequest, members: Partial<RunAgentInput> = {}): Promise<RunResult> {
      answers.push(Array.isArray(answer) ? { events: answer } : answer);
      const parts = await bridge.input(request);
      const result = await client.run({ threadId: 't', runId: `r${++runs}`, messages: [], ...parts, ...members }, bridge.hooks(client.store));
      bridge.settled(result);
      return result;
    },
    /** What the last request said under `forwardedProps`. */
    asked: () => requests.at(-1)?.forwardedProps as { a2uiAction?: { userAction: UserAction }; forma: { surface?: Fields; paint?: Fields; a2ui: Fields } },
  };
}
