// A whole conversation with the guarded route of the example server, POST /agent: a tool that the page runs, an action
// that needs an approval, lost connections and a second tab.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { HttpAgent } from '@ag-ui/client';
import { createAgUiClient, createToolRegistry, interrupts, resume, selectInterrupts, selectPendingToolCalls, selectState, state, text, tools } from '../../packages/ag-ui/dist/index.js';
import { startServer } from './server.mjs';
import { LIMIT_MS, assertValid, called, cutting, eventsIn, isEvent, isRequest, said } from './support.mjs';

let server;
before(async () => { server = await startServer(); });
after(() => server?.stop());

/** What a browser adds by itself to a request of a page: where the page is from, and its cookies. */
const browserHeaders = (origin, person = 'ada') => ({ Origin: origin, Cookie: `session=demo-${person}` });

const BOOK = { name: 'book', description: 'Books seats.', parameters: { type: 'object', properties: { seats: { type: 'integer' } }, required: ['seats'] } };
const SEAT = { seat: '12A' };
const words = (id, content) => ({ id, role: 'user', content });
const yes = ({ id: interruptId }) => ({ interruptId, status: 'resolved', payload: { approved: true } });
const no = ({ id: interruptId }) => ({ interruptId, status: 'cancelled' });

/** A `fetch` to the server as from a page of its origin. It keeps the requests, and the bytes of the responses. */
function line(origin, person, added = browserHeaders(origin, person)) {
  const requests = [];
  const chunks = [];
  const fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const response = await globalThis.fetch(`${origin}/agent`, {
      ...init, mode: 'cors', headers: { ...init.headers, ...added }, signal: AbortSignal.any([init.signal, AbortSignal.timeout(LIMIT_MS)].filter(Boolean)),
    });
    if (!response.ok) return response;
    return new Response(response.body.pipeThrough(new TransformStream({ transform(chunk, out) { chunks.push(chunk); out.enqueue(chunk); } })), response);
  };
  return { fetch, requests, chunks };
}

/** Our reader as a page has it, on one thread. */
function openPage(fetch, threadId) {
  const booked = [];
  const registry = createToolRegistry({ consent: () => true });
  registry.register(BOOK, args => { booked.push(args); return SEAT; }, 'side-effects');
  const client = createAgUiClient({ url: '/agent', families: [text(), state(), interrupts(), tools(registry)], fetch });
  const { store } = client;
  let runs = 0;
  let sent;
  const run = (request, runId = `run-${++runs}`) => client.run({ state: {}, context: [], ...request, threadId, runId }, { onRequest: input => { sent = input; } });
  return { store, booked, registry, run, again: () => run(sent), open: () => selectInterrupts(store), pending: () => selectPendingToolCalls(store) };
}

test('the official client and our reader hold one conversation with a page tool and an approval, and end in one state', async () => {
  const ours = [];
  const official = [];
  const spring = 'run-3/spring';
  const held = (messages, stateHeld, open) => ({
    messages: structuredClone(messages), state: structuredClone(stateHeld),
    open: open.map(({ id, message, metadata }) => ({ id, message, metadata })),
  });

  const wire = line(server.origin);
  const page = openPage(wire.fetch, 'ours');
  const hear = async request => {
    assert.deepEqual(await page.run(request), { status: 'finished' });
    ours.push(held(page.store.conversation(), selectState(page.store), page.open()));
  };
  const say = (id, content) => hear({ messages: [...page.store.conversation(), words(id, content)] });
  await say('user-1', 'book 2');
  await Promise.all(page.pending().map(page.registry.run));
  await hear({ messages: page.store.conversation() });
  await say('user-2', 'delete the spring report');
  await hear(resume(page.store, page.open().map(yes)));
  await say('user-3', 'How long is this?');
  assert.deepEqual(page.booked, [{ seats: 2 }]);
  assert.deepEqual(page.store.warnings(), []);

  const theirs = line(server.origin, 'ada', {});
  // As e2e/agent-ui/README.md has it.
  const agent = new HttpAgent({ url: `${server.origin}/agent`, threadId: 'official', headers: browserHeaders(server.origin), fetch: theirs.fetch });
  let runs = 0;
  const go = async more => {
    const failures = [];
    let pending = [];
    await agent.runAgent({ runId: `run-${++runs}`, tools: [BOOK], ...more }, {
      onRunFinishedEvent: ({ event }) => { pending = event.outcome.pendingToolCallIds ?? []; },
      onRunFailed: ({ error }) => { failures.push(error); },
    });
    assert.deepEqual(failures, []);
    official.push(held(agent.messages, agent.state, agent.pendingInterrupts));
    return pending;
  };
  const tell = (id, content) => { agent.addMessage(words(id, content)); return go(); };
  const [call] = await tell('user-1', 'book 2');
  agent.addMessage({ id: `${call}-result`, role: 'tool', toolCallId: call, content: JSON.stringify(SEAT) });
  await go();
  await tell('user-2', 'delete the spring report');
  await go({ resume: agent.pendingInterrupts.map(yes) });
  await tell('user-3', 'How long is this?');

  assert.deepEqual(ours, official, 'after every run');
  assert.deepEqual(ours.map(({ open }) => open.length), [0, 0, 1, 0, 0]);
  assert.deepEqual(ours[2].open, [{ id: spring, message: 'Delete the spring report?', metadata: { report: 'spring' } }]);
  assert.deepEqual(ours.at(-1), {
    state: {}, open: [],
    messages: [
      words('user-1', 'book 2'), said('run-1/answer', 'One moment.'), called('run-1/book', 'book', '{"seats":2}'),
      { id: 'run-1/book-result', role: 'tool', toolCallId: 'run-1/book', content: '{"seat":"12A"}' }, said('run-2/answer', 'The page said: {"seat":"12A"}'),
      words('user-2', 'delete the spring report'), said('run-3/answer', 'That needs your approval.'), said('run-4/answer', 'The spring report is deleted.'),
      words('user-3', 'How long is this?'), said('run-5/answer', 'This conversation has 9 messages.'),
    ],
  });
  for (const { requests, chunks } of [wire, theirs]) {
    assert.equal(requests.length, 5);
    for (const request of requests) assertValid(isRequest, request);
    for (const event of eventsIn(chunks)) assertValid(isEvent, event);
  }
});

test('a client outside a browser names its content type, an origin and who it is', async () => {
  const post = (headers, runId) => fetch(`${server.origin}/agent`, { method: 'POST', body: JSON.stringify({ threadId: 'headers', runId, messages: [words(`${runId}-user`, 'hello')] }), headers });
  const all = { 'Content-Type': 'application/json', ...browserHeaders(server.origin) };
  const without = name => Object.fromEntries(Object.entries(all).filter(([key]) => key !== name));
  for (const [headers, status, code] of [
    [without('Origin'), 403, 'CROSS_SITE'],
    [{ ...all, Origin: 'https://evil.example' }, 403, 'CROSS_SITE'],
    [without('Content-Type'), 415, 'NOT_JSON'],
    [without('Cookie'), 401],
  ]) {
    const response = await post(headers, 'run-1');
    assert.equal(response.status, status);
    if (code) assert.equal((await response.json()).code, code);
  }
  for (const [runId, headers] of [['run-1', all], ['run-2', { ...without('Origin'), 'Sec-Fetch-Site': 'same-origin' }]]) {
    const response = await post(headers, runId);
    assert.deepEqual([response.status, response.headers.get('Content-Type')], [200, 'text/event-stream']);
    assert.match(await response.text(), /"type":"RUN_FINISHED"/);
  }
});

test('a message that waited behind a question is acted on once the question has its answer', async () => {
  const wire = line(server.origin, 'ben');
  let isLost = true;
  // The page is stopped before it hears the question.
  const page = openPage(async (url, init) => {
    if (!isLost) return wire.fetch(url, init);
    isLost = false;
    await (await wire.fetch(url, init)).text();
    throw new TypeError('the connection was lost');
  }, 'waited');
  assert.notEqual((await page.run({ messages: [words('user-1', 'delete the spring report')] })).status, 'finished');
  await converse(page, words('user-2', 'book 2'));
  assert.deepEqual(page.booked, [{ seats: 2 }]);
  assert.deepEqual([page.open(), page.pending()], [[], []]);
  const heard = page.store.conversation().flatMap(({ role, content }) => role === 'assistant' && content ? [content] : []);
  assert.deepEqual(heard, ['The spring report is deleted.', 'One moment.', 'The page said: {"seat":"12A"}']);
});

/** What an application does for one message: sends it, runs the tools, approves what is asked, and tries again what failed. */
async function converse(page, message) {
  let result = await page.run({ messages: [...page.store.conversation(), message] });
  const begun = performance.now();
  for (let tries = 0; tries < 12;) {
    const pending = page.pending();
    if (result.status !== 'finished') {
      // The server takes a moment to see that a connection is gone. How long is no matter of tries.
      if (result.failure?.code === 'THREAD_BUSY' && performance.now() - begun < LIMIT_MS) await new Promise(resolve => setTimeout(resolve, 20));
      else tries++;
      result = await page.again();
    } else if (page.open().length > 0) {
      tries++;
      result = await page.run(resume(page.store, page.open().map(yes)));
    } else if (pending.length > 0) {
      tries++;
      await Promise.all(pending.map(page.registry.run));
      result = await page.run({ messages: page.store.conversation() });
    } else return;
  }
  assert.fail(`the page does not get out: ${JSON.stringify([result, page.open(), page.pending()])}`);
}

test('a page that loses its connection at any point gets out by itself, and nothing is done twice', { concurrency: 4 }, async t => {
  // The four runs before the last message: the call, its result, the question and the answer.
  await Promise.all([0, 1, 2, 3].flatMap(which => ['lost', 'closed'].map(how => t.test(`run ${which + 1} is ${how}`, async () => {
    // A server each: one person may ask 60 times a minute.
    const own = await startServer();
    try {
      for (let events = 0; events < 9; events++) {
        const at = `${how} after ${events} events of run ${which + 1}`;
        const wire = line(own.origin, events % 2 ? 'ben' : 'ada');
        const page = openPage(cutting(wire.fetch, which, events, how), `cut-${events}`);
        await converse(page, words('user-1', 'book 2'));
        await converse(page, words('user-2', 'delete the spring report'));
        await converse(page, words('user-3', 'How long is this?'));
        const heard = page.store.conversation().map(({ content }) => String(content)).join('\n');
        assert.match(heard, /The page said: \{"seat":"12A"\}/, at);
        assert.match(heard, /The spring report (is deleted|was deleted before)\./, at);
        assert.match(heard, /This conversation has \d+ messages\.$/, at);
        const text = eventsIn(wire.chunks).map(({ delta = '' }) => delta).join('');
        const deleted = text.split('is deleted.').length - 1;
        assert(how === 'lost' ? deleted === 1 : deleted <= 1, `${at}: deleted ${deleted} times`);
      }
    } finally {
      await own.stop();
    }
  }))));
});

test('what a cut left of a character does not close a conversation: in a message, and in an answer', async () => {
  const half = '\u{1F600}'.slice(0, 1);
  const page = openPage(line(server.origin, 'ben').fetch, 'halves');
  const say = (id, content) => page.run({ messages: [...page.store.conversation(), words(id, content)] });
  assert.deepEqual(await say('user-1', `hello ${half}`), { status: 'finished' });
  assert.deepEqual(await say('user-2', 'delete the spring report'), { status: 'finished' });
  assert.deepEqual(await page.run(resume(page.store, page.open().map(open => ({ ...yes(open), payload: { approved: true, note: half } })))), { status: 'finished' });
  assert.equal(page.store.conversation().at(-1).content, 'The spring report is deleted.');
  assert.deepEqual(await say('user-3', 'How long is this?'), { status: 'finished' });
});

test('a conversation too long for a request goes on with its latest messages', async () => {
  const page = openPage(line(server.origin, 'ben').fetch, 'long');
  const say = (messages, id, content) => page.run({ messages: [...messages, words(id, content)] });
  for (const id of ['user-1', 'user-2']) assert.deepEqual(await say(page.store.conversation(), id, 'x'.repeat(900_000)), { status: 'finished' });
  const whole = page.store.conversation();
  // The server may close the connection before it has read all of it, and then there is no code.
  assert.equal((await say(whole, 'user-3', 'y'.repeat(400_000))).status, 'rejected');
  assert.deepEqual(await say([], 'user-3', 'How long is this?'), { status: 'finished' });
  assert.equal(page.store.conversation().at(-1).content, `This conversation has ${whole.length + 1} messages.`);
});

test('a second tab is asked too, and the one whose answer comes second hears why and goes on', async () => {
  const first = openPage(line(server.origin, 'ben').fetch, 'tabs');
  const second = openPage(line(server.origin, 'ben').fetch, 'tabs');
  const third = openPage(line(server.origin, 'ben').fetch, 'tabs');
  const ask = (page, id, content, runId) => page.run({ messages: [...page.store.conversation(), words(id, content)] }, runId);
  await ask(first, 'user-1', 'delete the spring report', 'first-1');
  // The others never saw the question. What they say waits until it has its answer.
  for (const [page, name] of [[second, 'second'], [third, 'third']]) {
    assert.deepEqual(await ask(page, `${name}-user`, 'hello?', `${name}-1`), { status: 'finished' });
    assert.deepEqual(page.open().map(({ id }) => id), ['first-1/spring']);
    assert.equal(page.store.outcome().type, 'interrupt');
  }
  assert.equal((await first.run(resume(first.store, first.open().map(yes)), 'first-2')).status, 'finished');
  assert.equal(first.store.conversation().at(-1).content, 'The spring report is deleted.');

  const { status, failure } = await second.run(resume(second.store, second.open().map(no)), 'second-2');
  assert.deepEqual({ status, ...failure }, { status: 'rejected', kind: 'http', status: 409, code: 'INTERRUPT_ANSWERED', message: 'This question already has another answer.' });
  assert.deepEqual(second.open(), [], 'the page no longer shows it');
  assert.deepEqual(await ask(second, 'second-more', 'How long is this?', 'second-3'), { status: 'finished' });
  assert.match(second.store.conversation().at(-1).content, /^This conversation has \d+ messages\.$/);

  assert.deepEqual(await third.run(resume(third.store, third.open().map(yes)), 'third-2'), { status: 'finished' });
  // The answer to what this tab said comes too, although it waited behind the question.
  const [settled, reply] = third.store.conversation().slice(-2);
  assert.equal(settled.content, 'The spring report was deleted before.');
  assert.match(reply.content, /^This conversation has \d+ messages\.$/);
});

test('a page of the official client that holds an older question is refused until it lets go of it', async t => {
  t.mock.method(console, 'error', () => undefined); // it prints each refusal
  const open = () => new HttpAgent({ url: `${server.origin}/agent`, threadId: 'older', headers: browserHeaders(server.origin, 'ben'), fetch: line(server.origin, 'ben', {}).fetch });
  let runs = 0;
  const say = (agent, content) => { agent.addMessage(words(`older-user-${++runs}`, content)); return agent.runAgent({ runId: `older-${runs}` }); };
  const answer = (agent, how) => agent.runAgent({ runId: `older-${++runs}`, resume: agent.pendingInterrupts.map(how) });
  const held = agent => agent.pendingInterrupts.map(({ id }) => id);
  const [faster, slower] = [open(), open()];
  await say(faster, 'delete the spring report');
  await say(slower, 'hello?');
  assert.deepEqual(held(slower), ['older-1/spring']);
  // The other page answers that question, and one that this page never hears of.
  await answer(faster, no);
  await say(faster, 'delete the spring report');
  assert.notDeepEqual(held(faster), held(slower));
  await answer(faster, no);

  for (const how of [no, yes]) {
    await assert.rejects(answer(slower, how), /409.*INTERRUPT_ANSWERED/s);
    await assert.rejects(say(slower, 'How long is this?'), /not addressed by resume/);
  }
  // Either way out: a new client on the thread, or the old one without the question.
  const anew = open();
  slower.pendingInterrupts = [];
  for (const agent of [anew, slower]) {
    await say(agent, 'How long is this?');
    assert.match(agent.messages.at(-1).content, /^This conversation has \d+ messages\.$/);
  }
});
