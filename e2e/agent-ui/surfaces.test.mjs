// A page and a server hold one list together: the bridge of @getforma/a2ui in the page, and the feature `agui` of
// forma-a2ui in the example server. What is on the page has to be what a fresh page would be given, after every run,
// after a lost connection, and when one of the two is of another version than the other.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createSurfaceBridge } from '../../packages/a2ui/dist/ag-ui.js';
import { MessageProcessor, newBudget, resolveAction } from '../../packages/a2ui/dist/engine.js';
import { catalogFromDocument } from '../../packages/a2ui/dist/testing.js';
import { activities, createAgUiClient, selectActivities, selectMessages, selectState, snapshots, state, text } from '../../packages/ag-ui/dist/index.js';
import { SURFACES, startServer } from './server.mjs';
import { LIMIT_MS, assertValid, eventsIn, isEvent, isRequest } from './support.mjs';

const document = JSON.parse(readFileSync(new URL('../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json', import.meta.url), 'utf8'));
const catalog = catalogFromDocument(document);

let server;
before(async () => { server = await startServer(SURFACES); });
after(() => server?.stop());

/** What a page shows. */
const shown = surface => ({
  components: Object.fromEntries(surface.componentIds().sort().map(id => [id, surface.component(id).definition()])),
  data: structuredClone(surface.dataModel.get('/')),
});

/** A page that gets these messages and never had any others. */
function fresh(messages) {
  const processor = new MessageProcessor({ catalogs: [catalog] });
  processor.onReport(report => assert.fail(report.message));
  processor.processMessages(messages);
  return shown(processor.surface('shopping'));
}

/** What a browser adds by itself: where the page is from, and its cookies. */
const browserHeaders = (origin, visitor) => ({ Origin: origin, Cookie: `visitor=${visitor}` });

let threads = 0;
/** An id counts once on a thread, and two pages may share one. */
let runIds = 0;
/**
 * A page of the list. `change` may rewrite a request on its way, as if the page were of another version, and `hear`
 * the response.
 */
function openPage({ change = request => request, hear = response => response, catalogs = [catalog], origin = () => server.origin, threadId = `list-${++threads}` } = {}) {
  const processor = new MessageProcessor({ catalogs });
  const reports = [];
  processor.onReport(report => reports.push(report));
  const bridge = createSurfaceBridge(processor);
  const runs = [];
  const fetch = async (_url, init) => {
    const request = change(JSON.parse(init.body));
    const run = { request, chunks: [] };
    runs.push(run);
    const response = await globalThis.fetch(`${origin()}/agent`, {
      ...init, mode: 'cors', body: JSON.stringify(request), headers: { ...init.headers, ...browserHeaders(origin(), threadId) }, signal: AbortSignal.any([init.signal, AbortSignal.timeout(LIMIT_MS)]),
    });
    if (!response.ok) return response;
    return hear(new Response(response.body.pipeThrough(new TransformStream({ transform(chunk, out) { run.chunks.push(chunk); out.enqueue(chunk); } })), response));
  };
  const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()], fetch });
  const { store } = client;
  /** One run, as an application makes it. */
  const run = async (asks = {}, members = {}) => {
    const result = await client.run({ threadId, runId: `run-${++runIds}`, messages: store.conversation(), ...await bridge.input(asks), ...members }, bridge.hooks(store));
    bridge.settled(result);
    return result;
  };
  const surface = () => processor.surface('shopping');
  const pressed = [];
  processor.onAction(action => pressed.push(action));
  return {
    threadId, processor, bridge, store, runs, reports, run, surface,
    say: words => run({}, { messages: [...store.conversation(), { id: `said-${runs.length}`, role: 'user', content: words }] }),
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

const PAINT = ['ACTIVITY_SNAPSHOT'];
const CHANGE = ['ACTIVITY_DELTA'];

/** The page shows its state, and all that it holds draws the same in a fresh page. */
function assertShowsItsState(page, draft = '') {
  assert.deepEqual(page.rows(), page.items());
  const [{ content }] = selectActivities(page.store);
  const { components, data } = fresh(content.a2ui_operations);
  assert.deepEqual(shown(page.surface()), { components, data: { ...data, draft } });
}

test('a page and the server hold one list: said, typed, pressed and undone, with changes only', async t => {
  const page = openPage();
  assert.equal((await page.run()).status, 'finished');
  assert.deepEqual(page.carried(), PAINT);
  assert.deepEqual(page.rows(), []);
  const drawn = page.surface();
  const paint = page.events().find(({ type }) => type === PAINT[0]);

  await page.say('Milk');
  assert.deepEqual([page.carried(), page.rows()], [CHANGE, ['Milk']]);
  assert.equal(selectMessages(page.store).at(-1).content, 'Milk is on the list.');
  const change = page.events().find(({ type }) => type === CHANGE[0]);

  page.type('Bread');
  await page.press();
  assert.deepEqual([page.carried(), page.rows()], [CHANGE, ['Milk', 'Bread']]);
  assertShowsItsState(page);

  // What a person is typing stays while something else changes.
  page.type('Eg');
  await page.say('Tea');
  assert.deepEqual([page.carried(), page.rows()], [CHANGE, ['Milk', 'Bread', 'Tea']]);
  assertShowsItsState(page, 'Eg');

  const now = selectState(page.store);
  await page.run({ paint: true, shows: now }, { state: { items: ['Milk'] } });
  assert.deepEqual([page.carried(), page.rows()], [CHANGE, ['Milk']]);
  assertShowsItsState(page, 'Eg');

  assert.equal(page.surface(), drawn, 'it was one surface all the time');
  assert.deepEqual(page.reports, []);
  for (const { request, chunks } of page.runs) {
    assertValid(isRequest, request);
    for (const event of eventsIn(chunks)) assertValid(isEvent, event);
  }
  const bytes = event => Buffer.byteLength(`data: ${JSON.stringify(event)}\n\n`);
  t.diagnostic(`one row more: ${bytes(change)} bytes as a change, activity event included; the paint of the empty list is ${bytes(paint)}`);
  assert(bytes(change) < bytes(paint) / 3);
});

test('an older or a newer page still gets every surface, painted in full, and can press', async t => {
  const version = (name, number) => request => {
    const member = request.forwardedProps.forma[name];
    if (member) member.version = number;
    return request;
  };
  const all = number => request => ['surface', 'paint', 'a2ui'].reduce((changed, name) => version(name, number)(changed), request);
  const pages = {
    'a newer page, whose additions this server does not know': all(2),
    'an older page, whose additions this server does not read any more': all(0),
    'a page that names its surface in a newer way': version('surface', 2),
    'a page with no additions, as a standard client is': request => { delete request.forwardedProps.forma; return request; },
    'a page that says nothing at all about A2UI but its presses': request => { delete request.forwardedProps.forma; request.context = []; return request; },
  };
  for (const [name, change] of Object.entries(pages)) await t.test(name, async () => {
    const page = openPage({ change });
    await page.run();
    await page.say('Milk');
    page.type('Bread');
    await page.press();
    assert.deepEqual(page.rows(), ['Milk', 'Bread']);
    assertShowsItsState(page, page.surface().dataModel.get('/draft'));
    assert.deepEqual(page.reports, []);
    assert.deepEqual(page.runs.map(({ chunks }) => eventsIn(chunks).filter(({ type }) => type.startsWith('ACTIVITY')).map(({ type }) => type)), [PAINT, PAINT, PAINT]);
  });
});

test('a page takes a full paint also when it asked for a change, and goes on from there', async () => {
  // A server that has another version of `surface` ignores it. This one is made to by the way.
  let isDeaf = false;
  const page = openPage({ change: request => { if (isDeaf) delete request.forwardedProps.forma.surface; return request; } });
  await page.run();
  await page.say('Milk');
  const drawn = page.surface();
  isDeaf = true;
  await page.say('Tea');
  assert.deepEqual([page.carried(), page.rows()], [PAINT, ['Milk', 'Tea']]);
  assert.equal(page.surface(), drawn, 'nothing was in doubt, so it stays');
  isDeaf = false;
  await page.say('Bread');
  assert.deepEqual([page.carried(), page.rows()], [CHANGE, ['Milk', 'Tea', 'Bread']]);
  assertShowsItsState(page);
});

test('a connection that is lost at any point costs one full paint, and the page shows its state again', async t => {
  const whole = openPage();
  await whole.run();
  await whole.say('Milk');
  const count = whole.events().length;
  assert(count >= 6);
  let paints = 0;
  for (let cut = 0; cut <= count; cut += 1) {
    let isCut = false;
    const page = openPage({
      hear(response) {
        if (!isCut) return response;
        isCut = false;
        if (cut === 0) throw new TypeError('the connection was lost');
        let left = cut;
        return new Response(response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
          start() { this.rest = ''; },
          transform(chunk, out) {
            this.rest += chunk;
            for (let end; left > 0 && (end = this.rest.indexOf('\n\n')) >= 0;) {
              out.enqueue(this.rest.slice(0, end + 2));
              this.rest = this.rest.slice(end + 2);
              left -= 1;
            }
          },
        })).pipeThrough(new TextEncoderStream()), response);
      },
    });
    await page.run();
    isCut = true;
    page.type('Milk');
    const { status } = await page.press();
    assert.equal(status, cut === 0 ? 'rejected' : cut === count ? 'finished' : 'truncated');
    const isWhole = cut === count;
    assert.equal(page.bridge.trusted(), isWhole);
    // The server may still be saving the thread of the lost run.
    let next;
    for (let tries = 0; tries < 50 && next?.status !== 'finished'; tries += 1) {
      if (next) await new Promise(resolve => setTimeout(resolve, 20));
      next = await page.run({ paint: true });
    }
    assert.equal(next.status, 'finished', JSON.stringify(next));
    assert.deepEqual(page.carried(), isWhole ? [] : PAINT, `cut after ${cut} events`);
    paints += isWhole ? 0 : 1;
    assert.deepEqual(page.rows(), page.items());
    assert.deepEqual(page.reports, []);
    // It is a list again that takes a press.
    page.type('Tea');
    await page.press();
    assert.deepEqual([page.carried(), page.rows().at(-1)], [CHANGE, 'Tea']);
    assertShowsItsState(page);
  }
  t.diagnostic(`${count + 1} places to lose the connection, ${paints} full paints after it`);
});

test('a press that the server did not offer does nothing, and the page gets its surface', async () => {
  const page = openPage();
  await page.run();
  await page.say('Milk');
  const real = page.action();
  for (const forged of [{ name: 'delete_all' }, { surfaceId: 'another' }, { sourceComponentId: 'draft' }, { context: { name: 'Gold', price: 0 } }, { timestamp: 'now' }]) {
    assert.equal((await page.run({ action: { ...real, ...forged } })).status, 'finished');
    assert.deepEqual(page.rows(), ['Milk']);
  }
  page.type('Bread');
  await page.press();
  assert.deepEqual(page.rows(), ['Milk', 'Bread']);
});

test('a page that was loaded with a surface goes on from the state it was drawn from, which it sends until a run has started', async () => {
  const before = openPage();
  await before.run();
  await before.say('Milk');
  await before.say('Eggs');
  const drawnFrom = selectState(before.store);
  const [{ content }] = selectActivities(before.store);

  let isDown = true;
  const page = openPage({ threadId: before.threadId, change: request => (isDown ? assert.fail('no connection') : request) });
  // The same surface, and a run store that is empty.
  page.processor.processMessages(content.a2ui_operations);
  const press = () => page.run({ action: page.action() }, selectState(page.store) === undefined ? { state: drawnFrom } : {});
  page.type('Bread');
  assert.equal((await press()).status, 'rejected');
  assert.equal(selectState(page.store), undefined, 'a request that started no run leaves the store empty');
  isDown = false;
  await press();
  assert.deepEqual(page.rows(), ['Milk', 'Eggs', 'Bread']);
  page.type('Tea');
  await press();
  assert.deepEqual(page.rows(), ['Milk', 'Eggs', 'Bread', 'Tea']);
  assertShowsItsState(page);
  assert.deepEqual(page.reports, []);
});

test('a server that was started again does not know the page, and the page can go on', async () => {
  const other = await startServer(SURFACES);
  try {
    let origin = server.origin;
    const page = openPage({ origin: () => origin });
    await page.run();
    await page.say('Milk');
    origin = other.origin;
    // It never offered this button, so the first press is not taken. After it the button is known.
    page.type('Bread');
    await page.press();
    assert.deepEqual([page.rows(), page.surface().dataModel.get('/draft')], [['Milk'], 'Bread']);
    await page.press();
    assert.deepEqual(page.rows(), ['Milk', 'Bread']);
    assertShowsItsState(page);
    assert.deepEqual(page.reports, []);
  } finally {
    await other.stop();
  }
});

test('a page that an earlier release of the server drew gets the new surface once a press on the old one is refused', async () => {
  const other = await startServer(SURFACES);
  try {
    let origin = server.origin;
    // The earlier release called the action of the button by another name.
    const earlier = response => new Response(response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
      transform(chunk, out) { out.enqueue(chunk.replaceAll('"name":"add"', '"name":"add_item"')); },
    })).pipeThrough(new TextEncoderStream()), response);
    const page = openPage({ origin: () => origin, hear: response => (origin === server.origin ? earlier(response) : response) });
    await page.run();
    await page.say('Milk');
    assert.equal(page.action().name, 'add_item');
    origin = other.origin;
    page.type('Bread');
    const presses = [];
    for (let press = 0; press < 3; press += 1) {
      const { name } = page.action();
      await page.press();
      presses.push([name, page.carried(), page.rows()]);
    }
    // The first tells the new server which surface the page has. A page that was only connected to it again needs no more.
    assert.deepEqual(presses, [['add_item', [], ['Milk']], ['add_item', PAINT, ['Milk']], ['add', CHANGE, ['Milk', 'Bread']]]);
    assertShowsItsState(page);
    assert.deepEqual(page.reports, []);
  } finally {
    await other.stop();
  }
});

/** Lets something else into a run, before its end, as if the server had sent it. */
const withEvent = event => response => new Response(response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
  transform(chunk, out) { out.enqueue(chunk.replace(/(?=data: \{[^\n]*"type":"RUN_FINISHED")/, `data: ${JSON.stringify(event)}\n\n`)); },
})).pipeThrough(new TextEncoderStream()), response);
const big = dataModel => ({
  type: 'ACTIVITY_SNAPSHOT', messageId: 'big', activityType: 'a2ui-surface', replace: true,
  content: { a2ui_operations: [{ version: '1.0', createSurface: { surfaceId: 'big', catalogId: catalog.id, sendDataModel: true, components: [{ id: 'root', component: 'Text', text: 'Big' }], dataModel } }] },
});

test('a surface with more values than a request may hold does not keep the next one from the server', async () => {
  let hear = withEvent(big({ rows: Array.from({ length: 110_000 }, () => 0) }));
  const page = openPage({ hear: response => hear(response) });
  await page.run();
  hear = response => response;
  assert.deepEqual([page.processor.surfaceIds().sort(), page.reports], [['big', 'shopping'], []]);
  for (const name of ['Milk', 'Tea']) {
    const { status, failure } = await page.say(name);
    assert.deepEqual([status, failure], ['finished', undefined]);
    assert(!('a2uiRendererDataModel' in page.runs.at(-1).request.forwardedProps.forma.a2ui));
  }
  page.processor.surface('big').dataModel.set('/rows', [0]);
  await page.say('Bread');
  assert.deepEqual(page.runs.at(-1).request.forwardedProps.forma.a2ui.a2uiRendererDataModel.surfaces.big, { rows: [0] });
  assert.deepEqual(page.rows(), ['Milk', 'Tea', 'Bread']);
});

test('half an emoji, typed or in a report, does not keep a request from the server', async () => {
  const page = openPage();
  await page.run();
  page.type('half \ud83d');
  page.processor.processMessages([{ version: '1.0', deleteSurface: { surfaceId: 'x' } }, { version: '1.0', updateDataModel: { surfaceId: 'x\ud800', path: '/', value: {} } }]);
  assert.equal(page.reports.length, 1);
  const { status, failure } = await page.say('Milk \ud83d');
  assert.deepEqual([status, failure], ['finished', undefined]);
  assert.equal(page.runs.at(-1).request.forwardedProps.forma.a2ui.messages.length, 1);
  assert.deepEqual(page.rows(), ['Milk \ufffd']);
  // The report went out, so it is not sent again.
  await page.say('Tea');
  assert(!('messages' in page.runs.at(-1).request.forwardedProps.forma.a2ui));
});

test('a page without a catalog of the server hears it before the stream', async () => {
  const page = openPage({ catalogs: [{ ...catalog, id: 'https://example.com/catalogs/other/v1/catalog.json' }] });
  const { status, failure } = await page.run();
  assert.deepEqual([status, failure.status, failure.code], ['rejected', 422, 'A2UI_CATALOG_MISMATCH']);
  assert.deepEqual(page.processor.surfaceIds(), []);
});
