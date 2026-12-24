// What our producer sends, held to the official AG-UI schema and read by the official client and by our own
// reader. Upstream has no suite for a producer, so this is the strongest check there is.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { HttpAgent } from '@ag-ui/client';
import { activities, createAgUiClient, interrupts, resume, selectInterrupts, selectState, state, steps, text, tools } from '../../packages/ag-ui/dist/index.js';
import { MessageProcessor } from '../../packages/a2ui/dist/engine.js';
import { catalogFromDocument } from '../../packages/a2ui/dist/testing.js';
import { SURFACES, startServer } from './server.mjs';
import { LIMIT_MS, assertValid, called, eventsIn, isEvent, isRequest, said } from './support.mjs';

/** Every family our reader has. A ticket that adds one adds it here. */
const families = () => [text(), steps(), activities(), state(), interrupts(), tools()];

let server;
before(async () => { server = await startServer(); });
after(() => server?.stop());

const PAGE_TOOL = { name: 'confirm', description: 'Asks the person' };

/** Every request of this file goes through here, so each one ends, its response included. */
const send = (url, { signal, ...init }, limit = LIMIT_MS) =>
  fetch(new URL(url, server.origin), { ...init, mode: 'cors', signal: AbortSignal.any([AbortSignal.timeout(limit), ...(signal ? [signal] : [])]) });

/** A `fetch` that keeps every request and the bytes of every response. `onChunk` hears each chunk as it comes. */
function recorder(onChunk = () => undefined, limit = LIMIT_MS) {
  const requests = [];
  const chunks = [];
  const fetch = async (url, init) => {
    requests.push(JSON.parse(init.body));
    const response = await send(url, init, limit);
    if (!response.ok) return response;
    return new Response(response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        chunks.push(chunk);
        onChunk(chunk);
        controller.enqueue(chunk);
      },
    })), { status: response.status, headers: response.headers });
  };
  return { fetch, requests, chunks };
}

/** Runs the official client on a thread, and says what it holds at the end. */
async function readOfficially(agent, { runId, resume: entries, tools = [PAGE_TOOL] } = {}) {
  let end;
  const failures = [];
  await agent.runAgent({ runId, tools, ...(entries && { resume: entries }) }, {
    onRunFinishedEvent: ({ event }) => { end = event.outcome; },
    onRunErrorEvent: ({ event }) => { end = { code: event.code, message: event.message }; },
    onRunFailed: ({ error }) => { failures.push(error); },
  });
  assert.deepEqual(failures, [], 'the official client accepts the stream');
  return { end, messages: agent.messages, state: agent.state, interrupts: agent.pendingInterrupts };
}

/** Runs our reader, and says what its store holds at the end, in the same words. */
async function readOurselves(client, request) {
  const { status, failure } = await client.run(request);
  assert(status === 'finished' || status === 'failed', `our reader accepts the stream: ${JSON.stringify(failure)}`);
  const { store } = client;
  return {
    end: failure ? { code: failure.code, message: failure.message } : store.outcome(),
    messages: store.conversation(),
    state: selectState(store),
    interrupts: selectInterrupts(store).map(({ expired, ...interrupt }) => interrupt),
  };
}
const ourClient = (fetch, url = '/run') => createAgUiClient({ url, families: families(), fetch });

/** A `fetch` that answers with recorded bytes, in the chunks they came in. */
function replay(chunks) {
  const requests = [];
  const fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return new Response(ReadableStream.from(chunks), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  return { fetch, requests };
}

const REQUEST = { state: {}, tools: [PAGE_TOOL], context: [], forwardedProps: {} };
const ourRequest = (threadId, runId, rest = { messages: [] }) => ({ threadId, runId, ...REQUEST, ...rest });

/** What a client holds after each scenario. What a line leaves out is the usual end of a run that said nothing. */
const EXPECTED = {
  text: { messages: [said('message-1', 'Two changes went out today.')] },
  tool: { messages: [called('call-1', 'count_changes', '{"since":"today"}'), { id: 'result-1', role: 'tool', toolCallId: 'call-1', content: '2' }, said('message-1', 'Two changes went out today.')] },
  'page-tool': { end: { type: 'success', pendingToolCallIds: ['call-1'] }, messages: [called('call-1', 'confirm', '{"question":"Send it?"}')] },
  state: { state: { period: 'day', rows: [{ id: 1 }] } },
  activity: { messages: [{ id: 'activity-1', role: 'activity', activityType: 'search', content: { found: 3 } }] },
  error: { end: { code: 'REPORT_FAILED', message: 'The report could not be finished.' }, messages: [said('message-1', 'Two changes')] },
  cancel: { end: { type: 'cancelled' }, messages: [said('message-1', 'Two changes')] },
  interrupt: { end: { type: 'interrupt', interrupts: ['spring', 'autumn'] }, messages: [said('message-1', 'This deletes two reports.')], interrupts: ['spring', 'autumn'] },
};
const expected = scenario => ({ end: { type: 'success' }, messages: [], state: {}, interrupts: [], ...EXPECTED[scenario] });

/** The interrupts as the server made them, with the report each is about in place of the whole. */
function reportsOf(list, runId) {
  for (const interrupt of list) {
    const { report } = interrupt.metadata;
    assert.deepEqual(interrupt, {
      id: `${runId}/${report}`, reason: 'approval', message: `Delete the ${report} report?`, metadata: { report }, expiresAt: interrupt.expiresAt,
      responseSchema: { type: 'object', properties: { approved: { type: 'boolean' } }, required: ['approved'] },
    });
    assert.equal(new Date(interrupt.expiresAt).toISOString(), interrupt.expiresAt, 'JavaScript reads the time as it was written');
  }
  return list.map(({ metadata }) => metadata.report);
}
const short = (held, runId) => ({
  ...held, interrupts: reportsOf(held.interrupts, runId),
  ...(held.end.type === 'interrupt' && { end: { ...held.end, interrupts: reportsOf(held.end.interrupts, runId) } }),
});

const readings = new Map();
/** Both clients on one scenario, read once: the official one from the server, ours from the same bytes. */
function readBoth(scenario) {
  const read = async () => {
    const runId = `${scenario}-1`;
    let stopped;
    // The stop button, pressed once the message has begun. Without it the scenario stops itself after a second.
    const press = chunk => {
      if (scenario === 'cancel' && Buffer.from(chunk).includes('TEXT_MESSAGE_CONTENT')) stopped ??= send(`/stop/${runId}`, { method: 'POST' });
    };
    const wire = recorder(press);
    const begun = performance.now();
    const official = await readOfficially(new HttpAgent({ url: `${server.origin}/run/${scenario}`, threadId: scenario, fetch: wire.fetch }), { runId });
    const took = performance.now() - begun;
    const again = replay(wire.chunks);
    const ours = await readOurselves(ourClient(again.fetch), ourRequest(scenario, runId));
    return { wire, again, took, stopped: await stopped, official: short(official, runId), ours: short(ours, runId) };
  };
  if (!readings.has(scenario)) readings.set(scenario, read());
  return readings.get(scenario);
}

test('every scenario validates against the schema and is accepted by the official client', async t => {
  for (const scenario of Object.keys(EXPECTED)) await t.test(scenario, async () => {
    const { wire, official } = await readBoth(scenario);
    const events = eventsIn(wire.chunks);
    assert(events.length >= 4);
    for (const event of events) assertValid(isEvent, event);
    assert.deepEqual(official, expected(scenario));
  });
});

test('our reader ends every scenario as the official client does, from the same bytes', async t => {
  for (const scenario of Object.keys(EXPECTED)) await t.test(scenario, async () => {
    const { official, ours } = await readBoth(scenario);
    assert.deepEqual(ours, official);
  });
});

test('every scenario completes on one request and one response', async t => {
  for (const scenario of Object.keys(EXPECTED)) await t.test(scenario, async () => {
    const { wire, again } = await readBoth(scenario);
    for (const { requests } of [wire, again]) {
      assert.equal(requests.length, 1);
      assertValid(isRequest, requests[0]);
    }
    const types = eventsIn(wire.chunks).map(({ type }) => type);
    assert.equal(types.filter(type => type === 'RUN_STARTED').length, 1);
    assert.match(types.at(-1), /^RUN_(FINISHED|ERROR)$/);
  });
});

test('the stop button is what cancels the run', async () => {
  const { stopped, took } = await readBoth('cancel');
  assert.equal(stopped.status, 204);
  assert(took < 900, `the run stopped itself after ${took} ms`);
});

test('a broken stream fails the schema, the official client and our reader', async t => {
  t.mock.method(console, 'error', () => undefined); // the official client prints what it refuses
  const events = eventsIn((await readBoth('text')).wire.chunks);
  const frames = list => [new TextEncoder().encode(list.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''))];
  const verdicts = async list => {
    const official = await readOfficially(new HttpAgent({ url: 'http://localhost/', threadId: 'text', fetch: replay(frames(list)).fetch }), { runId: 'text-1' }).then(() => 'accepted', () => 'refused');
    const ours = await readOurselves(ourClient(replay(frames(list)).fetch), ourRequest('text', 'text-1')).then(() => 'accepted', () => 'refused');
    return { schema: list.every(event => isEvent(event)) ? 'accepted' : 'refused', official, ours };
  };
  assert.deepEqual(await verdicts(events), { schema: 'accepted', official: 'accepted', ours: 'accepted' });
  const unclosed = events.filter(({ type }) => type !== 'TEXT_MESSAGE_END');
  assert.deepEqual(await verdicts(unclosed), { schema: 'accepted', official: 'refused', ours: 'refused' });
  const misspelt = events.map(event => (event.type === 'TEXT_MESSAGE_CONTENT' ? { ...event, delta: 1 } : event));
  assert.deepEqual(await verdicts(misspelt), { schema: 'refused', official: 'refused', ours: 'refused' });
});

const yes = interruptId => ({ interruptId, status: 'resolved', payload: { approved: true } });
const no = interruptId => ({ interruptId, status: 'cancelled' });

/** Our client on a live run that has just asked its two questions, with its recorder. */
async function askedOurselves(scenario, threadId) {
  const wire = recorder();
  const client = ourClient(wire.fetch, `/run/${scenario}`);
  await readOurselves(client, ourRequest(threadId, `${threadId}-1`));
  assert.deepEqual(selectInterrupts(client.store).map(({ metadata }) => metadata.report), ['spring', 'autumn']);
  return { client, wire, spring: `${threadId}-1/spring`, autumn: `${threadId}-1/autumn` };
}

test('a run that asked goes on with the answers, for our reader and for the official client', async () => {
  const outcome = {
    end: { type: 'success' }, state: {}, interrupts: [],
    messages: [said('message-1', 'This deletes two reports.'), said('message-2', 'Deleted "spring". Kept "autumn". ')],
  };

  const { client, wire, spring, autumn } = await askedOurselves('interrupt', 'ours');
  const answer = resume(client.store, [no(autumn), yes(spring)]);
  assert.deepEqual(await readOurselves(client, ourRequest('ours', 'ours-2', answer)), outcome);

  const official = recorder();
  const agent = new HttpAgent({ url: `${server.origin}/run/interrupt`, threadId: 'official', fetch: official.fetch });
  await readOfficially(agent, { runId: 'official-1' });
  assert.deepEqual(await readOfficially(agent, { runId: 'official-2', resume: [no('official-1/autumn'), yes('official-1/spring')] }), outcome);

  for (const { requests, chunks } of [wire, official]) {
    assert.equal(requests.length, 2);
    for (const request of requests) assertValid(isRequest, request);
    for (const event of eventsIn(chunks)) assertValid(isEvent, event);
  }
});

test('an answer that is incomplete, unknown, repeated or too late is refused by the page and by the server', async t => {
  const refusals = [
    { name: 'no answer', scenario: 'interrupt', entries: () => [], id: 'spring', page: 'has no entry', code: 'INTERRUPT_UNCOVERED' },
    { name: 'incomplete', scenario: 'interrupt', entries: ({ spring }) => [yes(spring)], id: 'autumn', page: 'has no entry', code: 'INTERRUPT_UNCOVERED' },
    { name: 'unknown', scenario: 'interrupt', entries: ({ spring, autumn }) => [yes(spring), no(autumn), yes('unknown-1/winter')], id: 'winter', page: 'is not pending', code: 'INTERRUPT_NOT_PENDING' },
    { name: 'repeated', scenario: 'interrupt', entries: ({ spring, autumn }) => [yes(spring), no(autumn), yes(autumn)], id: 'autumn', page: 'has two entries', code: 'INTERRUPT_REPEATED' },
    { name: 'expired', scenario: 'expired', entries: ({ spring, autumn }) => [no(spring), yes(autumn)], id: 'autumn', page: 'has expired, so it can only be cancelled', code: 'INTERRUPT_EXPIRED' },
  ];
  for (const { name, scenario, entries, id, page, code } of refusals) await t.test(name, async () => {
    const threadId = name.replace(' ', '-');
    const asked = await askedOurselves(scenario, threadId);
    const { client, wire } = asked;
    const list = entries(asked);
    const refused = await client.run(ourRequest(threadId, `${threadId}-2`, resume(client.store, list)));
    assert.deepEqual(refused, { status: 'rejected', failure: { kind: 'malformed', message: `request/resume: interrupt ${threadId}-1/${id} ${page}` } });
    assert.equal(wire.requests.length, 1, 'nothing was sent');
    assert.equal(selectInterrupts(client.store).every(({ expired }) => expired === (name === 'expired')), true);

    // A page that skips its own check meets the server's.
    const { status, headers, body } = await send(`/run/${scenario}`, { method: 'POST', body: JSON.stringify(ourRequest(threadId, `${threadId}-3`, { messages: [], resume: list })) })
      .then(async response => ({ status: response.status, headers: response.headers, body: await response.json() }));
    assert.deepEqual([status, headers.get('Content-Type'), body.code], [409, 'application/json', code]);

    // Neither refusal cost the thread anything: cancelling both always moves it on.
    const moved = await readOurselves(client, ourRequest(threadId, `${threadId}-2`, resume(client.store, [no(asked.spring), no(asked.autumn)])));
    assert.equal(moved.messages.at(-1).content, 'Kept "spring". Kept "autumn". ');
  });
});

test('an answer that went out counts once, also when another page sends it again', async () => {
  const { client, spring, autumn } = await askedOurselves('interrupt', 'twice');
  const list = [yes(spring), yes(autumn)];
  await readOurselves(client, ourRequest('twice', 'twice-2', resume(client.store, list)));
  const other = ourClient(recorder().fetch, '/run/state');
  assert.deepEqual(await readOurselves(other, ourRequest('twice', 'twice-3', resume(other.store, list))), expected('state'));
});

test('a thread goes on when the page never saw its answer arrive, and nothing runs twice', async t => {
  /** The server takes the answer and acts on it. The page hears of that what `heard` makes of the response. */
  const missing = heard => {
    const wire = recorder();
    const fetch = async (url, init) => {
      // The request after the missed one is an ordinary run, in which the server says nothing.
      const response = await wire.fetch(wire.requests.length < 2 ? url : '/run/state', init);
      return wire.requests.length === 2 ? heard(await response.text()) : response;
    };
    return { wire, fetch };
  };
  const faults = {
    'the response is lost': () => { throw new TypeError('the connection was lost'); },
    'the run fails': body => new Response(`${body.slice(0, body.indexOf('\n\n'))}\n\ndata: {"type":"RUN_ERROR","message":"the model is gone"}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }),
  };
  const deleted = ({ chunks }) => Buffer.concat(chunks).toString('utf8').split('Deleted').length - 1;

  for (const [index, [name, heard]] of Object.entries(faults).entries()) {
    await t.test(`${name}, our reader`, async () => {
      const thread = `missed-ours-${index}`;
      const { wire, fetch } = missing(heard);
      const client = ourClient(fetch, '/run/interrupt');
      await readOurselves(client, ourRequest(thread, `${thread}-1`));
      const answers = () => selectInterrupts(client.store).map(({ id }) => yes(id));
      const missed = await client.run(ourRequest(thread, `${thread}-2`, resume(client.store, answers())));
      assert.notEqual(missed.status, 'finished');
      const { end, state: held, interrupts: open } = await readOurselves(client, ourRequest(thread, `${thread}-3`, resume(client.store, answers())));
      assert.deepEqual({ end, state: held, interrupts: open, deleted: deleted(wire) }, { end: { type: 'success' }, state: expected('state').state, interrupts: [], deleted: 2 });
    });
    await t.test(`${name}, the official client`, async t => {
      t.mock.method(console, 'error', () => undefined); // it prints the lost connection
      const thread = `missed-official-${index}`;
      const { wire, fetch } = missing(heard);
      const agent = new HttpAgent({ url: `${server.origin}/run/interrupt`, threadId: thread, fetch });
      await readOfficially(agent, { runId: `${thread}-1` });
      const answers = () => agent.pendingInterrupts.map(({ id }) => yes(id));
      await agent.runAgent({ runId: `${thread}-2`, resume: answers() }).catch(() => undefined);
      assert.equal(agent.pendingInterrupts.length, 2, 'it holds the questions until a run finishes');
      const { end, state: held, interrupts: open } = await readOfficially(agent, { runId: `${thread}-3`, resume: answers() });
      assert.deepEqual({ end, state: held, interrupts: open, deleted: deleted(wire) }, { end: { type: 'success' }, state: expected('state').state, interrupts: [], deleted: 2 });
    });
  }
});

test('the official client draws the same run with the Forma additions present and absent', async () => {
  const surfaces = await startServer(SURFACES);
  const catalog = catalogFromDocument(JSON.parse(readFileSync(new URL('../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json', import.meta.url), 'utf8')));
  try {
    /** A conversation of the official client, and what a renderer of the standard draws from the messages it holds. */
    const hold = async (visitor, forwardedProps) => {
      const wire = recorder();
      const agent = new HttpAgent({ url: `${surfaces.origin}/agent`, threadId: 'list', headers: { Origin: surfaces.origin, Cookie: `visitor=${visitor}` }, fetch: wire.fetch });
      const ends = [];
      for (const [index, words] of ['Milk', 'Bread', 'Tea'].entries()) {
        agent.addMessage({ id: `said-${index}`, role: 'user', content: words });
        await agent.runAgent({ runId: `run-${index}`, forwardedProps: index === 0 ? {} : forwardedProps }, {
          onRunFinishedEvent: ({ event }) => { ends.push(event.outcome); },
          onRunFailed: ({ error }) => { throw error; },
        });
      }
      const [activity] = agent.messages.filter(({ role }) => role === 'activity');
      const processor = new MessageProcessor({ catalogs: [catalog] });
      processor.onReport(report => assert.fail(report.message));
      processor.processMessages(activity.content.a2ui_operations);
      const surface = processor.surface('shopping');
      const events = eventsIn(wire.chunks);
      for (const event of events) assertValid(isEvent, event);
      return {
        types: new Set(events.map(({ type, name }) => name ?? type)),
        held: {
          ends, state: agent.state, words: agent.messages.filter(({ role }) => role !== 'activity').map(({ id, role, content }) => ({ id, role, content })),
          components: Object.fromEntries(surface.componentIds().sort().map(id => [id, surface.component(id).definition()])), data: surface.dataModel.get('/'),
        },
      };
    };
    const absent = await hold('absent', {});
    // The page asks for changes, says what it can draw, and sends something the server drops, which it says in a custom event.
    const present = await hold('present', {
      unknown: 1,
      forma: { surface: { version: 1, surfaceId: 'shopping' }, a2ui: { version: 1, a2uiRendererCapabilities: { '1.0': { supportedCatalogIds: [catalog.id] } } } },
    });
    // The additions did something, on both ways.
    const additions = types => ['ACTIVITY_DELTA', 'forma.input.dropped'].map(type => types.has(type));
    assert.deepEqual([additions(absent.types), additions(present.types)], [[false, false], [true, true]]);
    assert.deepEqual(present.held, absent.held);
    assert.deepEqual(present.held.data.items.map(({ name }) => name), ['Milk', 'Bread', 'Tea']);
    assert.deepEqual(present.held.words.at(-1), { id: 'run-2/answer', role: 'assistant', content: 'Tea is on the list.' });
  } finally {
    await surfaces.stop();
  }
});

test('a server that goes silent fails its scenario and does not hang the lane', async t => {
  t.mock.method(console, 'error', () => undefined); // the official client prints the end of the wait
  const silent = createServer((request, response) => {
    if (request.url !== '/begun') return;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: {"type":"RUN_STARTED","threadId":"silent","runId":"silent-1"}\n\n');
  }).listen(0, '127.0.0.1');
  await once(silent, 'listening');
  try {
    for (const path of ['/nothing', '/begun']) await t.test(path, async () => {
      const wire = recorder(undefined, 300);
      const agent = new HttpAgent({ url: `http://127.0.0.1:${silent.address().port}${path}`, threadId: 'silent', fetch: wire.fetch });
      const reading = readOfficially(agent, { runId: 'silent-1' }).then(() => 'accepted', () => 'failed');
      let timer;
      const hung = new Promise(resolve => { timer = setTimeout(resolve, 5_000, 'hung'); });
      assert.equal(await Promise.race([reading, hung]), 'failed');
      clearTimeout(timer);
      assert.equal(wire.chunks.length, path === '/begun' ? 1 : 0);
    });
  } finally {
    silent.closeAllConnections();
    silent.close();
  }
});
