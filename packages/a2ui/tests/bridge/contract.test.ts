// @vitest-environment node
// The contract itself, docs/design/agent-ui/BRIDGE.md: its examples, its rule about runs that do not finish, and upstream's recorded stream.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Catalog } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { append, BASIC, CANCELLED, create, data, FAILED, page, remove, shown, snapshot, status, surface, type Answer, type Fields } from './support.js';

const ROOT = resolve(__dirname, '../../../..');
const CONTRACT = readFileSync(`${ROOT}/docs/design/agent-ui/BRIDGE.md`, 'utf8');
/** The eight JSON objects of section 7, in order. */
const EXAMPLES = CONTRACT.split('**Example ').slice(1).map((part, index) => {
  expect(part.startsWith(`${index + 1}.`)).toBe(true);
  return JSON.parse(/```json\n([\s\S]*?)```/.exec(part)![1]!) as Fields;
});
const [PAINT, CHANGE, RETRYING, PRESS, REPORT, UNDO, CALL, ANSWER] = EXAMPLES as [Fields, Fields, Fields, Fields, Fields, Fields, Fields, Fields];
/** The Basic Catalog with the four components that the examples name, in their order. */
const FOUR: Catalog = { ...BASIC, components: Object.fromEntries(['Text', 'Column', 'TextField', 'Button'].map(name => [name, BASIC.components[name]!])) };
const example = () => page({ options: { catalogs: [FOUR], now: () => new Date('2026-12-23T10:00:00Z') } });
const pressed = (PRESS.forwardedProps as { a2uiAction: { userAction: never } }).a2uiAction.userAction;
const orders = (total: string, note = '') => ({ total, note });

/** What each example has to do. One that is read is played to the page. One that is written is compared with the request. */
const HOLDS: Record<number, () => Promise<void>> = {
  async 1() {
    const { run, processor, reports } = example();
    await run([PAINT]);
    const live = processor.surface('orders')!;
    expect([live.componentIds(), live.sendDataModel, live.dataModel.get('/')]).toEqual([['root', 'total', 'note', 'send', 'send_label'], true, orders('3 orders')]);
    expect(reports).toEqual([]);
  },
  async 2() {
    const { run, processor, reports, contents } = example();
    await run([PAINT]);
    const live = processor.surface('orders');
    await run([CHANGE]);
    expect(processor.surface('orders')).toBe(live);
    expect(live!.dataModel.get('/')).toEqual(orders('4 orders'));
    expect((contents()[0]!.a2ui_operations as unknown[]).length).toBe(2);
    expect(reports).toEqual([]);
  },
  async 3() {
    const { run, bridge, processor, reports } = example();
    await run({ events: [RETRYING], end: null, response: undefined });
    // The stream was cut, so no other state will come.
    expect(bridge.statuses()).toEqual([{ messageId: 'a2ui-surface-call_7', status: 'failed' }]);
    expect([processor.surfaceIds(), reports]).toEqual([[], []]);
  },
  async 4() {
    const { run, processor, requests, bridge } = example();
    await run([PAINT, CHANGE]);
    processor.surface('orders')!.dataModel.set('/note', 'Leave at the desk');
    expect(bridge.trusted()).toBe(true);
    await run([], { action: pressed }, { runId: 'r2', threadId: 't', state: { range: 'today' } });
    expect(requests.at(-1)).toEqual({ ...PRESS, threadId: 't' });
    // Member for member, as text.
    expect(JSON.stringify(requests.at(-1)!.context)).toBe(JSON.stringify(PRESS.context));
  },
  async 5() {
    const { run, requests } = example();
    // A change of a surface that is not there.
    await run([snapshot([data('/total', '4 orders', 'orders')])]);
    const { messages, state } = REPORT as { messages: never; state: never };
    await run([], undefined, { runId: 'r3', messages, state });
    const { context, ...request } = requests.at(-1)!;
    expect(request).toEqual({ ...REPORT, threadId: 't' });
  },
  async 6() {
    const { run, requests } = example();
    await run([PAINT]);
    await run([], { paint: true, shows: { range: 'week' } }, { runId: 'r5', state: { range: 'today' } });
    const { context, ...request } = requests.at(-1)!;
    const { a2ui, ...forma } = (request.forwardedProps as { forma: Fields }).forma;
    // The document leaves out what every request has.
    expect({ ...request, forwardedProps: { forma } }).toEqual({ ...UNDO, threadId: 't' });
    expect(a2ui).toMatchObject({ version: 1 });
  },
  async 7() {
    const { run, processor, reports, asked } = example();
    await run([PAINT]);
    const before = shown(processor);
    await run([CALL]);
    // Reserved: nothing runs, the developer hears of it, and nothing is answered or in doubt.
    expect(reports.map(({ level, code }) => [level, code])).toEqual([['warning', 'VALIDATION_FAILED']]);
    await run([]);
    expect(shown(processor)).toEqual(before);
    expect(asked().forma.a2ui).not.toHaveProperty('messages');
    expect(asked().forma).toHaveProperty('surface');
  },
  async 8() {
    const { run, asked } = example();
    // The same call where the surfaces are. A replay of the content would run it again.
    await run([snapshot([...(PAINT.content as { a2ui_operations: unknown[] }).a2ui_operations, ...(CALL.value as { messages: unknown[] }).messages])]);
    await run([]);
    expect(ANSWER.forwardedProps).toHaveProperty('forma.a2ui.messages');
    expect(asked().forma.a2ui).not.toHaveProperty('messages');
  },
};

describe('section 7', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('example %s of BRIDGE.md is read and written as shown', number => HOLDS[number]!());
});

describe('a run that did not finish', () => {
  const lost: [string, Answer, string][] = [
    ['an error event', { events: [append([data('/', { n: 2 })])], end: FAILED }, 'failed'],
    ['an error event after the end', { events: [{ type: 'RUN_FINISHED', threadId: 't', runId: 'r2' }], end: FAILED }, 'failed'],
    ['a cut stream', { events: [append([data('/', { n: 2 })])], end: null }, 'truncated'],
    ['a paint that was itself cut', { response: () => {
      const events = [{ type: 'RUN_STARTED', threadId: 't', runId: 'r2' }, snapshot([surface('New')])].map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
      return new Response(events.slice(0, -40), { headers: { 'Content-Type': 'text/event-stream' } });
    } }, 'truncated'],
    ['an HTTP error', { response: () => new Response('{"error":"Later.","code":"THREAD_BUSY"}', { status: 409 }) }, 'rejected'],
    ['no connection', { response: () => Promise.reject(new TypeError('offline')) }, 'rejected'],
    ['a stream that breaks the standard', { events: [{ type: 'TEXT_MESSAGE_CONTENT', messageId: 'never', delta: 'x' }] }, 'rejected'],
    ['a run that was cancelled', { end: CANCELLED }, 'finished'],
  ];
  const painted = async () => {
    const it = page();
    await it.run([snapshot([surface('Old', 's', { dataModel: { n: 1 } })])]);
    expect(it.bridge.trusted()).toBe(true);
    return it;
  };
  /** The next request asks for everything. The paint that answers it counts again. */
  const asksForAll = async ({ run, asked, bridge, processor }: Awaited<ReturnType<typeof painted>>): Promise<void> => {
    expect(bridge.trusted()).toBe(false);
    await run([append([data('/', { n: 3 })])]);
    expect(asked().forma).not.toHaveProperty('surface');
    // It got a change, which is no full paint, so it goes on asking.
    await run([snapshot([surface('Whole', 's', { dataModel: { n: 4 } })])]);
    expect(asked().forma).not.toHaveProperty('surface');
    await run([]);
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 's' });
    expect(processor.surface('s')!.component('root').property('text')).toBe('Whole');
    expect(processor.surface('s')!.dataModel.get('/')).toEqual({ n: 4 });
  };

  it('an error event, a cut stream and an HTTP error each make the next request a full paint', async () => {
    for (const [name, answer, status] of lost) {
      const it = await painted();
      const result = await it.run(answer);
      expect(result.status, name).toBe(status);
      expect(it.asked().forma.surface, name).toEqual({ version: 1, surfaceId: 's' });
      await asksForAll(it);
    }
  });

  it('a replay or a paint that the server refused changes nothing: the surface is as sure as before, and nothing is reported again', async () => {
    const HALF = create('half', { components: [{ id: 'root', component: 'Column', children: ['never'] }] });
    const refusedWith = (status: number): Answer => ({ response: () => new Response('{"error":"Not now."}', { status }) });
    for (const asks of [{ replay: true }, { paint: true }] as const) for (const status of [400, 409, 429, 499]) {
      const name = `${Object.keys(asks).join()} ${status}`;
      const it = await painted();
      // A run that left half a surface behind: its end reports that, once.
      await it.run([snapshot([surface('Old', 's', { dataModel: { n: 1 } })]), snapshot([HALF], 'b')]);
      expect(it.errors(), name).toEqual([['INTEGRITY_ERROR', 'half']]);
      await it.run([snapshot([surface('Old', 's', { dataModel: { n: 1 } })])]);
      const [reports, isSure] = [it.errors().length, it.bridge.trusted()];
      for (let time = 0; time < 3; time += 1) expect((await it.run(refusedWith(status), asks)).status, name).toBe('rejected');
      expect([it.errors().length, it.bridge.trusted()], name).toEqual([reports, isSure]);

      // And with nothing in doubt, the next request names the surface and asks for changes only.
      const whole = await painted();
      await whole.run(refusedWith(status), asks);
      expect(whole.bridge.trusted(), name).toBe(true);
      await whole.run([]);
      expect(whole.asked().forma.surface, name).toEqual({ version: 1, surfaceId: 's' });
    }
    // Nobody knows what a server that is down has done, or one that could not be reached.
    for (const asks of [{ replay: true }, { paint: true }] as const) for (const answer of [refusedWith(500), refusedWith(502), { response: () => Promise.reject(new TypeError('offline')) }]) {
      const it = await painted();
      await it.run(answer, asks);
      await asksForAll(it);
    }
  });

  it('a removal that was lost with its run takes the surface away when it is sent again', async () => {
    const { run, bridge, processor, asked, reports } = page();
    const removal = snapshot([{ version: '1.0', createSurface: { surfaceId: 'c' } }, remove('c')], 'c');
    await run([snapshot([surface('B', 'b', { sendDataModel: true })], 'b'), snapshot([surface('C', 'c', { sendDataModel: true })], 'c')]);
    await run({ events: [], end: null });
    await run([removal, snapshot([surface('B again', 'b', { sendDataModel: true })], 'b')]);
    expect(asked().forma).not.toHaveProperty('surface');
    expect([processor.surfaceIds(), bridge.trusted(), reports]).toEqual([['b'], true, []]);
    // A page that never had it, or has nothing, is left as it is.
    await run([removal]);
    expect([processor.surfaceIds(), bridge.trusted(), reports]).toEqual([['b'], true, []]);
    expect(asked().forma).toMatchObject({ surface: { surfaceId: 'b' }, a2ui: { a2uiRendererDataModel: { surfaces: { b: {} } } } });
    expect(asked().forma.a2ui.a2uiRendererDataModel).not.toHaveProperty('surfaces.c');
  });

  it('a removal that is sent again to a page with 32 other surfaces is reported once, and the paints after it settle the doubt', async () => {
    const { run, bridge, processor, asked, reports, errors } = page();
    const removal = snapshot([{ version: '1.0', createSurface: { surfaceId: 'gone' } }, remove('gone')], 'gone');
    const others = Array.from({ length: 32 }, (_, index) => `s${index}`);
    const paints = others.map(id => snapshot([surface(id, id)], id));
    // The page got the removal and all of the paints, and not the end of the run.
    await run({ events: [removal, ...paints], end: null });
    expect([processor.surfaceIds(), reports]).toEqual([others, []]);

    await run([removal, ...paints]);
    expect(asked().forma).not.toHaveProperty('surface');
    expect(errors()).toEqual([['INTEGRITY_ERROR', 'gone']]);
    expect([processor.surfaceIds(), others.map(id => processor.surface(id)!.component('root').property('text')), bridge.trusted()]).toEqual([others, others, true]);

    // The agent hears of it with the next request, which names a surface and so ends the repetition.
    processor.surface('s0')!.dataModel.set('/typed', 'x');
    await run([]);
    expect(asked().forma).toMatchObject({ surface: { surfaceId: 's31' }, a2ui: { messages: [{ error: { code: 'INTEGRITY_ERROR', surfaceId: 'gone' } }] } });
    await run([]);
    expect(asked().forma.a2ui).not.toHaveProperty('messages');
    expect([reports.length, bridge.trusted(), processor.surface('s0')!.dataModel.get('/typed')]).toEqual([1, true, 'x']);
  });

  it("so does a person's stop, in the middle of a run", async () => {
    const it = await painted();
    const { client } = it;
    const unsubscribe = client.store.subscribe(() => { if (it.processor.surface('s')!.dataModel.get('/n') === 1 && client.store.status() === 'running' && client.store.conversation().length > 1) client.stop(); });
    const encoder = new TextEncoder();
    const result = await it.run({ response: () => new Response(new ReadableStream({
      start(controller) {
        for (const event of [{ type: 'RUN_STARTED', threadId: 't', runId: 'r2' }, { type: 'TEXT_MESSAGE_START', messageId: 'm' }]) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } }) });
    unsubscribe();
    expect(result.status).toBe('aborted');
    await asksForAll(it);
  });

  it('so does an earlier run that the response replays, although the last one finishes', async () => {
    const of = (runId: string, ...events: Fields[]): Fields[] => [{ type: 'RUN_STARTED', threadId: 't', runId }, ...events];
    for (const [name, end] of [['an error', FAILED], ['cancelled', { ...CANCELLED, threadId: 't', runId: 'old' }]] as const) {
      const it = await painted();
      const events = [...of('old', end), ...of('r2', { type: 'RUN_FINISHED', threadId: 't', runId: 'r2' })];
      const result = await it.run({ response: () => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }) });
      expect(result.status, name).toBe('finished');
      await asksForAll(it);
    }
  });

  it('a run that finished leaves everything as it was, also when it asked something or drew nothing', async () => {
    const it = await painted();
    for (const end of [{ type: 'RUN_FINISHED' }, { type: 'RUN_FINISHED', outcome: { type: 'success' } }]) {
      await it.run({ end });
      expect(it.bridge.trusted()).toBe(true);
    }
    await it.run({ events: [append([data('/n', 2)])], end: { type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval' }] } } });
    expect(it.bridge.trusted()).toBe(true);
    await it.run([]);
    expect(it.asked().forma.surface).toEqual({ version: 1, surfaceId: 's' });
  });
});

describe("upstream's recorded stream", () => {
  const FIXTURES = `${ROOT}/spec/vendor/ag-ui/upstream/middlewares/a2ui-middleware/__tests__/fixtures`;
  const read = (name: string) => JSON.parse(readFileSync(`${FIXTURES}/${name}`, 'utf8')) as Fields;

  it("upstream's adk-express-1.0-live.json replays without an error", async () => {
    const { runs } = read('adk-express-1.0-live.json') as { runs: { events: { type: string; runId?: string; threadId?: string }[] }[] };
    const catalog = catalogFromDocument(read('a2ui-1.0-basic-catalog.json'));
    const it = page({ options: { catalogs: [catalog] } });
    const [first, second] = runs.map(({ events }) => events.slice(1, -1));
    const play = (events: unknown[], { runId, threadId } = runs[0]!.events[0]!) => it.run({ events }, undefined, { runId, threadId });

    await play(first!);
    const live = it.processor.surface('validation-surface')!;
    expect(live.dataModel.get('/')).toEqual({ title: 'CPK187_CREATE', items: [{ name: 'Alpha' }, { name: 'Beta' }] });
    // Upstream's middleware finds the catalog in the context.
    expect(JSON.parse(it.requests[0]!.context![0]!.value)).toMatchObject({ catalogId: catalog.id, protocolVersion: '1.0', components: { Text: {}, List: {} } });

    // The second run makes the same surface again, in an activity of its own.
    await play(second!, runs[1]!.events[0]);
    expect(it.reports).toEqual([]);
    expect(it.contents()).toHaveLength(2);
    expect(it.processor.surfaceIds()).toEqual(['validation-surface']);
    // Everything in it is as before but the data, so the surface on the page is still the one of the first run.
    expect(it.processor.surface('validation-surface')).toBe(live);
    expect(live.dataModel.get('/title')).not.toBe('CPK187_CREATE');
    expect(it.bridge.trusted()).toBe(true);
    // It was made to return its data, and the next request does.
    await play([], { ...runs[0]!.events[0]!, runId: 'after' });
    expect(it.asked().forma.a2ui.a2uiRendererDataModel).toEqual({ version: '1.0', surfaces: { 'validation-surface': live.dataModel.get('/') } });
  });

  it('a status before the paint is replaced by it', async () => {
    const { run, bridge, processor } = page();
    await run([status({ status: 'building', progressTokens: 20 }), snapshot([surface('Done')])]);
    expect(bridge.statuses()).toEqual([]);
    expect(processor.surfaceIds()).toEqual(['s']);
  });
});
