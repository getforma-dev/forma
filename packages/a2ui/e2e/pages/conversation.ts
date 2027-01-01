// A whole page as an application makes it: a client, the bridge, the surfaces and the line for what is not there yet. Its
// server is slow, and what the network hands over ends anywhere.
import { createSignal, onError } from '@getforma/core';
import { activities, createAgUiClient, snapshots, text } from '../../../ag-ui/src/index.js';
import { createSurfaceBridge } from '../../src/ag-ui.js';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderStatuses, renderSurfaces, type ComponentImplementation, type MountOptions } from '../../src/index.js';

/** What stood on the page, from one look to the next that differs: in each frame, and before each next piece of a response. */
export interface Seen {
  status: string;
  /** Boxes that keep room: for a whole surface, and in one. */
  room: number;
  parts: number;
  notice: string;
  text: string;
}
export interface Slowly {
  events: unknown[];
  /** Milliseconds between two pieces, and how many bytes each has. */
  pause: number;
  bytes: number;
  /** The connection is lost before the end. */
  isCut?: boolean;
  /** The person asked something new, and the page has one line for the last question, as the page for work by hand says. */
  isQuestion?: boolean;
}

function start(options: MountOptions = {}) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog] });
  const main = document.body.appendChild(document.createElement('main'));
  const [errors, reports]: [string[], string[]] = [[], []];
  onError(error => errors.push(String(error)));
  processor.onReport(({ level, code, componentId = '' }) => reports.push(`${level} ${code} ${componentId}`));
  const bridge = createSurfaceBridge(processor);
  const [earlier, setEarlier] = createSignal(bridge.statuses());
  renderStatuses(() => bridge.statuses().filter(status => !earlier().includes(status)), main, options);
  renderSurfaces(processor, main, options);

  let answer: Slowly;
  const fetch = async (_url: unknown, init?: RequestInit): Promise<Response> => {
    const { threadId, runId } = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const { events, pause, bytes, isCut } = answer;
    const all = [{ type: 'RUN_STARTED', threadId, runId }, ...events, ...(isCut ? [] : [{ type: 'RUN_FINISHED', threadId, runId }])];
    const body = new TextEncoder().encode(all.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''));
    let at = 0;
    return new Response(new ReadableStream({
      async pull(controller) {
        await new Promise(resolve => setTimeout(resolve, pause));
        // A busy machine may draw no frame between two pieces.
        look();
        if (at >= body.length) return controller.close();
        controller.enqueue(body.slice(at, at += bytes));
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots()], fetch: fetch as typeof globalThis.fetch });

  const seen: Seen[] = [];
  /** Of each film and sound: whether it is there, and the sentence that a person reads in its place. */
  const players: string[] = [];
  const texts = (selector: string): string => [...main.querySelectorAll(selector)].map(({ textContent }) => textContent).join('|');
  const look = (): void => {
    const now = { status: texts('.a2ui-status-text'), room: main.querySelectorAll('.a2ui-status > .a2ui-placeholder').length, parts: main.querySelectorAll('.a2ui-surface-content .a2ui-placeholder').length, notice: texts('.a2ui-surface-notice'), text: texts('.a2ui-surface-content') };
    if (JSON.stringify(now) !== JSON.stringify(seen.at(-1))) seen.push(now);
    const told = [...main.querySelectorAll('.a2ui-media-notice > span')].map(each => `${each.closest('[data-state]')?.getAttribute('data-state')} ${each.checkVisibility() ? each.textContent : ''}`.trim()).join('|');
    if (told !== players.at(-1)) players.push(told);
  };
  let runs = 0;
  return {
    errors, reports, seen, players,
    async run(next: Slowly): Promise<Seen[]> {
      answer = next;
      seen.length = 0;
      players.length = 0;
      let isOver = false;
      const watch = (): void => { look(); if (!isOver) requestAnimationFrame(watch); };
      watch();
      if (next.isQuestion) setEarlier(bridge.statuses());
      const result = await client.run({ threadId: 't', runId: `r${++runs}`, messages: [], ...await bridge.input() }, bridge.hooks(client.store));
      bridge.settled(result);
      await new Promise(requestAnimationFrame);
      isOver = true;
      look();
      return [...seen];
    },
  };
}

export const conversation = { start, current: undefined as ReturnType<typeof start> | undefined, basic: basicCatalog.id };
export type Conversation = typeof conversation;
Object.assign(globalThis, { conversation });
