import { describe, expect, it, vi } from 'vitest';
import { createAgUiClient, createRunStore, selectMessages, state, steps, text, type EventFamily, type RunStore } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond } from '../support.js';

const counter = (name = 'counter'): EventFamily<number> => ({ name, types: ['CUSTOM'], init: () => 0, reduce: (_event, draft) => { draft.state++; } });
const CUSTOM = { type: 'CUSTOM', name: 'n', value: 1 };

describe('the run store', () => {
  it('begins empty', () => {
    const store = createRunStore();
    expect([store.status(), store.outcome(), store.failure(), store.warnings(), store.conversation(), store.state(counter())]).toEqual(['idle', undefined, undefined, [], [], 0]);
  });

  it('tells its subscribers once for each event, before onEvent, and once for the start and the end', async () => {
    const store = createRunStore();
    const heard: string[] = [];
    store.subscribe(() => heard.push(`${store.status()} ${selectMessages(store).map(({ content, open }) => `${String(content)}${open ? '…' : '.'}`).join()}`));
    const client = createAgUiClient({ url: '/run', families: [text()], store, fetch: scriptAgent([STARTED, ...message('m', 'a', 'b'), { type: 'FUTURE', x: 1 }, FINISHED]).fetch });
    expect(client.store).toBe(store);
    await client.run(REQUEST, { onEvent: event => heard.push(event.type) });
    expect(heard).toEqual([
      'running ', 'running ', 'RUN_STARTED', 'running …', 'TEXT_MESSAGE_START', 'running a…', 'TEXT_MESSAGE_CONTENT', 'running ab…', 'TEXT_MESSAGE_CONTENT',
      // The event that was dropped left a warning, so the store changed.
      'running ab.', 'TEXT_MESSAGE_END', 'running ab.', 'running ab.', 'RUN_FINISHED', 'finished ab.',
    ]);
  });

  it('a subscriber or a hook that throws is reported and stops nothing', async () => {
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    try {
      const store = createRunStore();
      let heard = 0;
      store.subscribe(() => { throw new Error('subscriber'); });
      store.subscribe(() => { heard++; });
      const fail = (name: string) => () => { throw new Error(name); };
      const client = createAgUiClient({ url: '/run', families: [], store, fetch: scriptAgent([STARTED, FINISHED]).fetch });
      expect(await client.run(REQUEST, { onRequest: fail('request'), onEvent: fail('event'), onBytes: fail('bytes') })).toEqual({ status: 'finished' });
      expect(heard).toBe(4);
      expect(new Set(reportError.mock.calls.map(([error]) => (error as Error).message))).toEqual(new Set(['subscriber', 'request', 'event', 'bytes']));
    } finally { vi.unstubAllGlobals(); }
  });

  it('stops telling a listener that left, and one that was added twice leaves once', async () => {
    const store = createRunStore();
    let heard = 0;
    const listener = () => { heard++; };
    const leave = store.subscribe(listener);
    store.subscribe(listener);
    leave();
    leave();
    await createAgUiClient({ url: '/run', families: [], store, fetch: scriptAgent([STARTED, FINISHED]).fetch }).run(REQUEST);
    expect(heard).toBe(4);
  });

  it('every subscriber hears how a run settled, also when one of them starts the next', async () => {
    const client = createAgUiClient({ url: '/run', families: [], fetch: scriptAgent([STARTED, FINISHED], [STARTED, { type: 'RUN_ERROR', message: 'no' }]).fetch });
    let next: Promise<unknown> | undefined;
    client.store.subscribe(() => { if (client.store.status() === 'finished') next ??= client.run({ ...REQUEST, runId: 'r2' }); });
    const heard: string[] = [];
    client.store.subscribe(() => heard.push(client.store.status()));
    await client.run(REQUEST);
    await next;
    expect(heard).toEqual(['running', 'running', 'running', 'finished', 'running', 'running', 'running', 'failed']);
  });

  it('a listener that is dropped while the others are told is told no more', async () => {
    const client = createAgUiClient({ url: '/run', families: [], fetch: scriptAgent([STARTED, FINISHED]).fetch });
    const heard: string[] = [];
    client.store.subscribe(() => { heard.push('first'); client.dispose(); });
    client.store.subscribe(() => heard.push('second'));
    expect(await client.run(REQUEST)).toEqual({ status: 'aborted' });
    expect(heard).toEqual(['first']);
  });

  it('a family that throws ends the run as an internal failure and keeps its state as it was', async () => {
    const broken: EventFamily<number> = { ...counter(), reduce(event, draft) { draft.state++; if (event.type === 'CUSTOM' && event.name === 'bad') throw new Error('a bug in a family'); } };
    const { result, client } = await respond([frame(STARTED, CUSTOM, { ...CUSTOM, name: 'bad' }, CUSTOM)], { families: [broken] });
    expect(result).toEqual({ status: 'rejected', failure: { kind: 'internal', message: 'a bug in a family' } });
    expect(client.store.state(broken)).toBe(1);
  });

  it('a family that throws is reported once, as a defect of the page, and a broken order is not', async () => {
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    try {
      const bug = new Error('a bug in a family');
      const broken: EventFamily<undefined> = { name: 'broken', types: ['CUSTOM'], init: () => undefined, reduce: () => { throw bug; } };
      expect((await respond([frame(STARTED, CUSTOM, FINISHED)], { families: [broken] })).result.failure?.kind).toBe('internal');
      expect(reportError.mock.calls).toEqual([[bug]]);
      const [, content] = message('m', 'x');
      expect((await respond([frame(STARTED, content, FINISHED)], { families: [text()] })).result.failure?.kind).toBe('protocol');
      expect(reportError).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('families that list one type run in the order the page gave', async () => {
    const order: string[] = [];
    const named = (name: string): EventFamily<undefined> => ({ name, types: ['CUSTOM'], init: () => undefined, check: () => void order.push(`check ${name}`), reduce: () => void order.push(name) });
    await respond([frame(STARTED, CUSTOM, FINISHED)], { families: [named('b'), named('a')] });
    expect(order).toEqual(['check b', 'check a', 'b', 'a']);
  });

  it('a family is reset at the request and at each run, and one without a reset keeps its state', async () => {
    const at: string[] = [];
    const watching: EventFamily<number> = { ...counter('watching'), reset(draft, moment) { at.push(`${moment} ${draft.state}`); draft.state = 0; } };
    const replay = scriptAgent([STARTED, CUSTOM, CUSTOM, FINISHED, STARTED, CUSTOM, FINISHED], [STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [watching, counter()], fetch: replay.fetch });
    await client.run(REQUEST);
    await client.run({ ...REQUEST, runId: 'r2' });
    expect(at).toEqual(['request 0', 'run 0', 'run 2', 'request 1', 'run 0']);
    expect(client.store.state(counter())).toBe(3);
  });

  it('a family is given the request as it was sent, after its reset, at the first run of the response only', async () => {
    const at: unknown[] = [];
    const watching: EventFamily<number> = { ...counter(), input: () => ({ state: 7 }), reset: (_draft, moment) => void at.push(moment), start: input => void at.push([input.runId, input.state]), reduce: () => void at.push('event') };
    await respond([frame(STARTED, CUSTOM, FINISHED, STARTED, FINISHED)], { families: [watching] });
    expect(at).toEqual(['request', 'run', ['r', 7], 'event', 'run']);
  });

  it('keeps one warning of a kind, a hundred of them, and none longer than 200 characters', async () => {
    const unknown = Array.from({ length: 300 }, (_, index) => ({ type: `X${index}` }));
    const { client } = await respond([frame(STARTED, { type: 'X0' }, { type: 'X0' }, { type: 'L'.repeat(100_000) }, ...unknown, FINISHED)]);
    const warnings = client.store.warnings();
    expect(warnings).toHaveLength(100);
    expect(warnings.filter(warning => warning === 'dropped-event:X0')).toHaveLength(1);
    expect(Math.max(...warnings.map(warning => warning.length))).toBe(200);
  });

  it('a state change that did not apply is told also when the warnings are full, once', async () => {
    const lost = (path: string) => ({ type: 'STATE_DELTA', delta: [{ op: 'replace', path, value: 1 }] });
    const unknown = Array.from({ length: 100 }, (_, index) => ({ type: `X${index}` }));
    const { client } = await respond([frame(STARTED, ...unknown, lost('/a'), lost('/b'), { type: 'X100' }, FINISHED)], { families: [state()] });
    expect(client.store.warnings().slice(99)).toEqual(['dropped-event:X99', 'patch-not-applied:STATE_DELTA: /a does not resolve']);
    const few = await respond([frame(STARTED, lost('/a'), lost('/b'), ...unknown, FINISHED)], { families: [state()], limits: { maxDiagnostics: 1 } });
    expect(few.client.store.warnings()).toEqual(['patch-not-applied:STATE_DELTA: /a does not resolve']);
  });

  it('a new request clears the outcome, the failure and the warnings, and keeps the conversation', async () => {
    const replay = scriptAgent([STARTED, { type: 'FUTURE' }, ...message('m', 'a'), { type: 'RUN_ERROR', message: 'no' }], [STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [text(), steps()], fetch: replay.fetch });
    await client.run(REQUEST);
    expect([client.store.failure()?.message, client.store.warnings()]).toEqual(['no', ['dropped-event:FUTURE']]);
    const running = client.run({ ...REQUEST, runId: 'r2' });
    await Promise.resolve();
    expect([client.store.status(), client.store.failure(), client.store.warnings(), client.store.conversation().length]).toEqual(['running', undefined, [], 1]);
    await running;
    expect([client.store.status(), client.store.outcome()]).toEqual(['finished', { type: 'success' }]);
  });

  it('what a caller does to the lists it reads does not reach the store', async () => {
    const { client } = await respond([frame(STARTED, { type: 'FUTURE' }, ...message('m', 'a'), FINISHED)], { families: [text()] });
    client.store.conversation().length = 0;
    client.store.warnings().length = 0;
    expect([client.store.conversation().length, client.store.warnings().length]).toEqual([1, 1]);
  });

  it('refuses a store it did not make', () => {
    expect(() => createAgUiClient({ url: '/run', families: [], store: { ...createRunStore(), [Symbol('x')]: 1 } as RunStore })).not.toThrow();
    expect(() => createAgUiClient({ url: '/run', families: [], store: {} as RunStore })).toThrow('options.store must come from createRunStore()');
  });
});
