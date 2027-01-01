import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgUiClient, createToolRegistry, interrupts, resume, selectMessages, selectPendingToolCalls, text, tools, type ClientOptions, type RunHooks } from '../src/index.js';
import { cut, hang, message, pause, recordedAnswers, refuse, scriptAgent, type Answer } from '../src/testing.js';
import { FINISHED, REQUEST, STARTED } from './support.js';

afterEach(() => { vi.useRealTimers(); });

/** A page with a client and the agent of a script. Each run has an id of its own. */
function page(answers: Answer[], options: Partial<ClientOptions> = {}) {
  const agent = scriptAgent(...answers);
  const client = createAgUiClient({ url: '/run', families: [text()], fetch: agent.fetch, ...options });
  let runs = 0;
  return { agent, client, run: (hooks?: RunHooks) => client.run({ ...REQUEST, runId: `r${(runs += 1)}` }, hooks), said: () => selectMessages(client.store).map(({ content }) => content) };
}

describe('scriptAgent', () => {
  it('answers each request with its own events, and keeps every request, also one that it has no answer to', async () => {
    const { agent, run } = page([[STARTED, FINISHED], [{ type: 'RUN_ERROR', message: 'second' }]]);
    expect((await run()).status).toBe('finished');
    expect((await run()).failure?.message).toBe('second');
    expect((await run()).failure).toEqual({ kind: 'network', message: 'the script has no answer to request 3 of the page (run "r3")' });
    expect(agent.requests.map(({ runId }) => runId)).toEqual(['r1', 'r2', 'r3']);
  });

  it('says so when the page asks it for something else', async () => {
    const agent = scriptAgent([]);
    await expect(agent.fetch('/api/seats')).rejects.toThrow('the scripted agent was asked for something that is no run: GET /api/seats');
    await expect(agent.fetch(new URL('https://page.test/api'), { method: 'POST', body: '{"seats":2}' })).rejects.toThrow('no run: POST https://page.test/api');
    // The answer is still there for the request that it is for.
    expect((await agent.fetch('/run', { body: JSON.stringify(REQUEST) })).status).toBe(200);
    expect(agent.requests).toEqual([REQUEST]);
  });

  it('puts a run around the steps, with the ids of the request, and leaves a list that begins with one as it is', async () => {
    const question = { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval' }] } as const;
    const seen = async (answer: Answer) => {
      const events: unknown[] = [];
      const { status } = await page([answer]).run({ onEvent: event => { events.push(event); } });
      return [status, ...events];
    };
    const ids = { threadId: 't', runId: 'r1' };
    const [started, finished] = [{ type: 'RUN_STARTED', ...ids }, { type: 'RUN_FINISHED', ...ids }];
    const said = message('m', 'Hello.');
    expect(await seen([])).toEqual(['finished', started, finished]);
    expect(await seen(said)).toEqual(['finished', started, ...said, finished]);
    expect(await seen([{ type: 'RUN_FINISHED', outcome: question }])).toEqual(['finished', started, { ...finished, outcome: question }]);
    expect(await seen([...said, { type: 'RUN_ERROR', message: 'no' }])).toEqual(['failed', started, ...said, { type: 'RUN_ERROR', message: 'no' }]);
    // Forgotten here is forgotten there.
    expect(await seen([{ type: 'RUN_STARTED' }, ...said])).toEqual(['truncated', started, ...said]);
    expect(await seen([{ type: 'RUN_STARTED', threadId: 't', runId: 'other' }, { type: 'RUN_FINISHED', runId: 'other' }])).toEqual(['finished', { ...started, runId: 'other' }, { ...finished, runId: 'other' }]);
  });

  it('waits under the clock of the test', async () => {
    vi.useFakeTimers();
    const { agent, run, said } = page([[...message('a', 'One.'), pause(500), pause(500), ...message('b', 'Two.')]]);
    const running = run();
    await vi.advanceTimersByTimeAsync(999);
    expect([said(), agent.open]).toEqual([['One.'], 1]);
    // To the millisecond: the turn that the reader gives the page after a wait is no timer.
    await vi.advanceTimersByTimeAsync(1);
    expect([said(), agent.open, await running]).toEqual([['One.', 'Two.'], 0, { status: 'finished' }]);
  });

  it('a pause of 30 seconds is waited for by a page that sets no limit, and a longer one is not', async () => {
    for (const [time, status] of [[30_000, 'finished'], [30_001, 'truncated']] as const) {
      vi.useFakeTimers();
      const running = page([[pause(time), ...message('a', 'Here.')]]).run();
      await vi.advanceTimersByTimeAsync(time + 100);
      expect((await running).status, `${time}`).toBe(status);
      vi.useRealTimers();
    }
  });

  it('a silence is one, however many pauses it is written as', async () => {
    vi.useFakeTimers();
    const { run } = page([[pause(600), pause(600)]], { limits: { idleTimeoutMs: 1_000 } });
    const running = run();
    await vi.advanceTimersByTimeAsync(1_300);
    expect((await running).failure).toMatchObject({ kind: 'timeout', limit: 'idleTimeoutMs' });
  });

  it('cuts the connection, never ends, refuses, and is not there', async () => {
    const { agent, client, run, said } = page([
      [...message('a', 'Half'), cut, ...message('b', 'never')], [...message('c', 'On and on'), hang, ...message('d', 'never')],
      refuse(409, 'THREAD_BUSY', 'Another answer is open.'), () => { throw new TypeError('offline'); },
    ]);
    expect(await run()).toEqual({ status: 'truncated' });
    expect([said(), agent.open]).toEqual([['Half'], 0]);
    const running = run();
    await vi.waitFor(() => { expect(said()).toEqual(['Half', 'On and on']); });
    expect(agent.open).toBe(1);
    client.stop();
    expect([await running, agent.open]).toEqual([{ status: 'aborted' }, 0]);
    expect((await run()).failure).toEqual({ kind: 'http', status: 409, code: 'THREAD_BUSY', message: 'Another answer is open.' });
    expect((await run()).failure).toEqual({ kind: 'network', message: 'offline' });
    expect(agent.open).toBe(0);
  });

  it('a cut is an error of the connection for whoever reads the body, and not its end', async () => {
    const { body } = await scriptAgent([...message('a', 'Half'), cut]).fetch('/run', { body: JSON.stringify(REQUEST) });
    await expect(new Response(body).text()).rejects.toThrow('the connection was lost');
  });

  it('makes an answer of the request, also piece by piece when the test says so', async () => {
    let go = (): void => undefined;
    const { agent, client, run, said } = page([]);
    agent.answer(({ runId }) => message('a', `This is ${runId}.`), async function* () {
      yield* message('b', 'One.');
      await new Promise<void>(resolve => { go = resolve; });
      yield* message('c', 'Two.');
    });
    agent.answer(async function* () {
      // The run has begun by now.
      expect(client.store.status()).toBe('running');
      await vi.waitFor(() => { expect(started).toEqual(['r1', 'r2', 'r3']); });
    });
    const started: string[] = [];
    const note = { onEvent: (event: { type: string; runId?: unknown }) => { if (event.type === 'RUN_STARTED') started.push(String(event.runId)); } };
    await run(note);
    const running = run(note);
    await vi.waitFor(() => { expect(said()).toEqual(['This is r1.', 'One.']); });
    go();
    expect(await running).toEqual({ status: 'finished' });
    expect(said()).toEqual(['This is r1.', 'One.', 'Two.']);
    expect(await run(note)).toEqual({ status: 'finished' });
  });

  it('gives up as a browser does when whoever reads it ends the request, and leaves no timer', async () => {
    vi.useFakeTimers();
    let went = 0;
    const agent = scriptAgent([pause(60_000)], [hang], () => new Promise(() => { went += 1; }), async () => { went += 1; throw new TypeError('offline'); });
    for (let count = 0; count < 4; count += 1) {
      const giveUp = new AbortController();
      const request = { body: JSON.stringify(REQUEST), signal: giveUp.signal };
      const reading = expect(agent.fetch('/run', request).then(({ body }) => new Response(body).text()), String(count)).rejects.toThrow(count === 3 ? 'offline' : 'gone');
      await vi.advanceTimersByTimeAsync(0);
      giveUp.abort(new Error('gone'));
      await reading;
      expect([agent.open, vi.getTimerCount()]).toEqual([0, 0]);
    }
    expect([agent.requests.length, went]).toEqual([4, 2]);
  });

  it('never gets a request that was given up before it was sent, and keeps the answer for the next', async () => {
    const agent = scriptAgent(refuse(409, 'THREAD_BUSY'));
    const send = (signal?: AbortSignal) => agent.fetch('/run', { body: JSON.stringify(REQUEST), signal: signal ?? null });
    await expect(send(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(agent.requests).toEqual([]);
    expect((await send()).status).toBe(409);
    expect(agent.requests).toHaveLength(1);
  });
});

describe('recordedAnswers', () => {
  const run = (status: string, events: object[], more: object = {}) => ({ status, warnings: [], bytes: 0, at: 0, missing: 0, request: { threadId: 'thread-7', runId: 'run-7', messages: [] }, events: events.map(event => ({ at: 1, event })), ...more });
  const file = (...runs: object[]) => JSON.stringify({ format: 'forma-a2ui-recording', version: 1, scrubbed: false, runs });
  const ids = { threadId: 'thread-7', runId: 'run-7' };
  const started = { type: 'RUN_STARTED', ...ids };

  it('plays what the page was given again, in runs of this page', async () => {
    const [before, after] = [{ type: 'RUN_STARTED', threadId: 'thread-7', runId: 'run-6' }, { type: 'RUN_FINISHED', threadId: 'thread-7', runId: 'run-6' }];
    const events: unknown[] = [];
    const { agent, run: next, said } = page(recordedAnswers(file(run('finished', [before, after, started, ...message('m', 'Hello.'), { type: 'RUN_FINISHED', ...ids }]))));
    expect(await next({ onEvent: event => { events.push(event); } })).toEqual({ status: 'finished' });
    expect(said()).toEqual(['Hello.']);
    // An earlier run that the server told again keeps its own id.
    expect(events.filter(event => /RUN_/.test((event as { type: string }).type)).map(event => { const { threadId, runId } = event as typeof ids; return [threadId, runId]; })).toEqual([['t', 'run-6'], ['t', 'run-6'], ['t', 'r1'], ['t', 'r1']]);
    expect(agent.requests).toHaveLength(1);
  });

  it('ends each run as it ended', async () => {
    const answers = recordedAnswers(file(
      run('failed', [started, { type: 'RUN_ERROR', message: 'no' }]), run('truncated', [started]), run('rejected', [started], { failure: { kind: 'protocol', message: 'x' } }),
      run('rejected', [], { failure: { kind: 'http', status: 409, code: 'THREAD_BUSY', message: 'Busy.' } }), run('rejected', [], { failure: { kind: 'network', message: 'offline' } }),
      // The page refused this one itself.
      run('rejected', [], { request: undefined, failure: { kind: 'malformed', message: 'x' } }), run('aborted', [started]),
    ));
    expect(answers).toHaveLength(6);
    const { agent, client, run: next } = page(answers);
    const ends: unknown[] = [];
    for (let count = 0; count < 5; count += 1) ends.push(await next());
    expect(ends).toEqual([
      { status: 'failed', failure: { kind: 'run-error', message: 'no' } }, { status: 'truncated' }, { status: 'truncated' },
      { status: 'rejected', failure: { kind: 'http', status: 409, code: 'THREAD_BUSY', message: 'Busy.' } }, { status: 'rejected', failure: { kind: 'network', message: 'offline' } },
    ]);
    const running = next();
    await vi.waitFor(() => { expect(agent.open).toBe(1); });
    client.stop();
    expect(await running).toEqual({ status: 'aborted' });
  });

  it.each<[string, string, string]>([
    ['no JSON', 'x', 'This is no recording: it is not JSON.'],
    ['another file', '{"runs":[]}', 'This is no recording that can be read: /format is missing.'],
    ['a later version', JSON.stringify({ format: 'forma-a2ui-recording', version: 2, runs: [] }), 'This is no recording that can be read: /version is not right.'],
    ['an event without a type', file(run('finished', [{}])), 'This is no recording that can be read: /runs/0/events/0/event/type is missing.'],
    ['one that lost its first events', file(run('finished', [])).replace('"missing":0', '"missing":12'), 'This recording is not whole: 12 events of /runs/0 were not kept.'],
  ])('says what is wrong with %s', (_name, given, said) => {
    expect(() => recordedAnswers(given)).toThrow(new TypeError(said));
  });
});

it('a chat with a tool of the page and a question is tested without a server', async () => {
  const registry = createToolRegistry();
  registry.register({ name: 'clock', description: 'Reads the clock.' }, () => 'noon', 'read-only');
  const { agent, client } = page([
    [{ type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'clock' }, { type: 'TOOL_CALL_END', toolCallId: 'c' }],
    [{ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval' }] } }], [],
  ], { families: [text(), interrupts(), tools(registry)] });
  await client.run(REQUEST);
  await Promise.all(selectPendingToolCalls(client.store).map(registry.run));
  await client.run({ ...REQUEST, runId: 'r2', messages: client.store.conversation() });
  await client.run({ ...REQUEST, runId: 'r3', ...resume(client.store, [{ interruptId: 'i', status: 'resolved' }]) });
  expect(agent.requests.map(({ messages, resume: answers }) => [messages.map(({ role }) => role), answers])).toEqual([
    [[], undefined], [['assistant', 'tool'], undefined], [['assistant', 'tool'], [{ interruptId: 'i', status: 'resolved' }]],
  ]);
});
