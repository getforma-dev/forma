import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunActiveError, createAgUiClient, text, type AgUiClient, type Limits, type RunStatus } from '../../src/index.js';
import { FINISHED, REQUEST, STARTED, frame, message, server } from '../support.js';

const LIMITS = { idleTimeoutMs: 1000, responseTimeoutMs: 5000 };

/** Every way a run ends before its stream does. */
const ENDINGS: [string, (client: AgUiClient, page: EventTarget) => unknown, object][] = [
  ['stop()', client => client.stop(), { status: 'aborted' }],
  ['dispose()', client => client.dispose(), { status: 'aborted' }],
  ['leaving the page', (_client, page) => page.dispatchEvent(new Event('pagehide')), { status: 'aborted' }],
  ['silence', () => vi.advanceTimersByTimeAsync(1001), { status: 'truncated', failure: { kind: 'timeout', limit: 'idleTimeoutMs', message: 'over idleTimeoutMs (1000)' } }],
];

describe('ending a run', () => {
  let page: EventTarget;
  let listening: number;
  beforeEach(() => {
    vi.useFakeTimers();
    page = new EventTarget();
    listening = 0;
    vi.stubGlobal('addEventListener', (type: string, listener: EventListener) => { listening++; page.addEventListener(type, listener); });
    vi.stubGlobal('removeEventListener', (type: string, listener: EventListener) => { listening--; page.removeEventListener(type, listener); });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function open(answer?: Parameters<typeof server>[0]) {
    const source = server(answer);
    const client = createAgUiClient({ url: '/run', families: [text()], fetch: source.fetch, limits: LIMITS });
    const statuses: RunStatus[] = [];
    client.store.subscribe(() => statuses.push(client.store.status()));
    const events: string[] = [];
    let settled = 0;
    const result = client.run(REQUEST, { onEvent: event => events.push(event.type) }).finally(() => settled++);
    return { source, client, statuses, events, result, settled: () => settled };
  }

  describe.each(ENDINGS)('by %s', (name, end, expected) => {
    it('during the stream ends the request, reads nothing more and settles once', async () => {
      const { source, client, statuses, events, result, settled } = open();
      source.send(frame(STARTED, ...message('m', 'a').slice(0, 2)));
      await vi.advanceTimersByTimeAsync(0);
      expect(source.signal()?.aborted).toBe(false);
      await end(client, page);
      expect(await result).toEqual(expected);
      expect([source.signal()?.aborted, source.wasCancelled()]).toEqual([true, true]);
      // Ending again, or time passing, changes nothing.
      client.stop();
      page.dispatchEvent(new Event('pagehide'));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(events).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
      expect([client.store.status(), settled()]).toEqual([(expected as { status: string }).status, 1]);
      // A disposed client tells nobody. Any other tells its subscribers of the end once.
      expect(statuses.filter(status => status !== 'running')).toEqual(name === 'dispose()' ? [] : [(expected as { status: string }).status]);
      expect([vi.getTimerCount(), listening]).toEqual([0, 0]);
    });

    it('before the server answers ends the request, although fetch never settles', async () => {
      const { source, client, result } = open({ responds: false });
      await vi.advanceTimersByTimeAsync(0);
      await end(client, page);
      expect(await result).toEqual(expected);
      expect(source.signal()?.aborted).toBe(true);
      expect([vi.getTimerCount(), listening]).toEqual([0, 0]);
    });

    it('while an error body is still coming ends the request', async () => {
      const { source, client, result } = open({ status: 500 });
      source.send('{"error":');
      await vi.advanceTimersByTimeAsync(0);
      await end(client, page);
      // Silence does not hide that the server refused. Whoever stops the run is not told of it.
      expect(await result).toEqual(name === 'silence' ? { status: 'rejected', failure: { kind: 'http', status: 500, message: 'HTTP 500' } } : expected);
      expect(source.wasCancelled()).toBe(true);
    });

    it.each<[string, object, object]>([
      ['RUN_FINISHED', { ...FINISHED, result: 5 }, { status: 'finished', result: 5 }],
      ['RUN_ERROR', { type: 'RUN_ERROR', message: 'quota' }, { status: 'failed', failure: { kind: 'run-error', message: 'quota' } }],
    ])('after %s, on a connection that stays open, does not change how the run ended', async (_event, last, ended) => {
      const { source, client, result } = open();
      source.send(frame(STARTED, last));
      await vi.advanceTimersByTimeAsync(0);
      await end(client, page);
      expect(await result).toEqual(ended);
      expect(client.store.status()).toBe((ended as { status: string }).status);
      expect([source.wasCancelled(), vi.getTimerCount(), listening]).toEqual([true, 0, 0]);
    });

    it.each<[string, string]>([
      ['a run that was only replayed', frame({ ...STARTED, runId: 'h1' }, { ...FINISHED, runId: 'h1', result: 5 })],
      ['half an event', `${frame(STARTED, FINISHED)}data: {"type":"RUN_ERROR"`],
    ])('after a run that finished and %s, does not pass for its end', async (_name, sent) => {
      const { source, client, result } = open();
      source.send(sent);
      await vi.advanceTimersByTimeAsync(0);
      await end(client, page);
      expect(await result).toEqual(expected);
    });
  });

  it('a stream that never ends is cut when the whole time is over, however lively it is', async () => {
    const { source, result, statuses } = open();
    source.send(frame(STARTED));
    for (let sent = 0; sent < 12; sent++) {
      await vi.advanceTimersByTimeAsync(500);
      source.send(': ping\n\n');
    }
    expect(await result).toEqual({ status: 'truncated', failure: { kind: 'timeout', limit: 'responseTimeoutMs', message: 'over responseTimeoutMs (5000)' } });
    expect(statuses.filter(status => status !== 'running')).toEqual(['truncated']);
    expect([source.wasCancelled(), vi.getTimerCount(), listening]).toEqual([true, 0, 0]);
  });

  it('the head of a response counts as heard, and a server that sends a head and then nothing is silent', async () => {
    const after = (ms: number) => {
      const source = server();
      const fetch: typeof source.fetch = async (...request) => {
        await new Promise(resolve => setTimeout(resolve, ms));
        return source.fetch(...request);
      };
      return { source, result: createAgUiClient({ url: '/run', families: [], fetch, limits: LIMITS }).run(REQUEST) };
    };
    const { source, result } = after(900);
    await vi.advanceTimersByTimeAsync(1800);
    source.send(frame(STARTED, FINISHED));
    source.end();
    expect(await result).toEqual({ status: 'finished' });

    const silent = after(900);
    let isOver = false;
    void silent.result.then(() => { isOver = true; });
    await vi.advanceTimersByTimeAsync(1899);
    expect(isOver).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await silent.result).toMatchObject({ status: 'truncated', failure: { kind: 'timeout', limit: 'idleTimeoutMs' } });
  });

  it('an error body that keeps coming is not silent', async () => {
    const { source, result } = open({ status: 422 });
    for (const part of ['{"error":', '"no such', ' action"}']) {
      await vi.advanceTimersByTimeAsync(900);
      source.send(part);
    }
    await vi.advanceTimersByTimeAsync(0);
    source.end();
    expect(await result).toEqual({ status: 'rejected', failure: { kind: 'http', status: 422, message: 'no such action' } });
  });

  it('stop() inside onEvent of the last event keeps how the run ended, and with an event left unread it does not', async () => {
    const stopAtEnd = async (...events: unknown[]) => {
      const source = server();
      source.send(frame(STARTED, { ...FINISHED, result: 5 }, ...events));
      const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch });
      return client.run(REQUEST, { onEvent: event => { if (event.type === 'RUN_FINISHED') client.stop(); } });
    };
    expect(await stopAtEnd()).toEqual({ status: 'finished', result: 5 });
    expect(await stopAtEnd({ type: 'RUN_ERROR', message: 'late' })).toEqual({ status: 'aborted' });
  });

  it('stop() right after run() sends nothing', async () => {
    const { source, client, result } = open();
    client.stop();
    expect(await result).toEqual({ status: 'aborted' });
    expect(source.requests).toHaveLength(0);
  });

  it('a run takes every listener for the abort off its signal again', async () => {
    let added = 0;
    let removed = 0;
    const source = server();
    const client = createAgUiClient({
      url: '/run', families: [],
      fetch(url, init) {
        const signal = init?.signal as AbortSignal;
        const { addEventListener, removeEventListener } = signal;
        signal.addEventListener = (...args: Parameters<typeof addEventListener>) => { added++; addEventListener.apply(signal, args); };
        signal.removeEventListener = (...args: Parameters<typeof removeEventListener>) => { removed++; removeEventListener.apply(signal, args); };
        return source.fetch(url, init);
      },
    });
    source.send(frame(STARTED), ': one\n', ': two\n', frame(FINISHED));
    source.end();
    expect(await client.run(REQUEST)).toEqual({ status: 'finished' });
    expect(added).toBeGreaterThan(4);
    expect(removed).toBe(added);
  });

  it('a run that a violation ends cancels the rest of its stream', async () => {
    const { source, result } = open();
    source.send(frame(STARTED, STARTED));
    expect((await result).failure?.kind).toBe('protocol');
    expect([source.wasCancelled(), vi.getTimerCount(), listening]).toEqual([true, 0, 0]);
  });

  it('a run that finishes leaves no timer and no listener behind', async () => {
    const { source, result } = open();
    source.send(frame(STARTED, FINISHED));
    source.end();
    expect(await result).toEqual({ status: 'finished' });
    expect([vi.getTimerCount(), listening]).toEqual([0, 0]);
  });

  it('a timeout does not carry the error of an earlier run as its own', async () => {
    const { source, result } = open();
    source.send(frame(STARTED, { type: 'RUN_ERROR', message: 'earlier' }, STARTED));
    await vi.advanceTimersByTimeAsync(1001);
    expect((await result).failure?.kind).toBe('timeout');
  });

  it('one run at a time: a second is refused without a request, and the first goes on', async () => {
    const { source, client, result } = open();
    await expect(client.run({ ...REQUEST, runId: 'r2' })).rejects.toBeInstanceOf(RunActiveError);
    source.send(frame(STARTED, FINISHED));
    source.end();
    expect(await result).toEqual({ status: 'finished' });
    expect(source.requests).toHaveLength(1);
  });

  it('a subscriber that hears the end may start the next run', async () => {
    const { client, result } = open({ responds: false });
    let next: Promise<unknown> | undefined;
    client.store.subscribe(() => { if (client.store.status() === 'aborted' && !next) next = client.run({ ...REQUEST, runId: 'r2' }); });
    client.stop();
    await result;
    expect(client.store.status()).toBe('running');
    client.stop();
    expect(await next).toEqual({ status: 'aborted' });
  });

  it('stop() without a run does nothing, and does not stop the next one', async () => {
    const source = server();
    const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch });
    client.stop();
    source.send(frame(STARTED, FINISHED));
    source.end();
    expect(await client.run(REQUEST)).toEqual({ status: 'finished' });
  });
});

describe('a stream that is queued while the page is slow', () => {
  /** Keeps the page busy, as drawing does. */
  const draw = (ms: number) => { for (const end = performance.now() + ms; performance.now() < end;); };
  const EVENTS = 1000;
  const queued = [STARTED, ...Array.from({ length: EVENTS }, () => ({ type: 'RAW', event: 1 })), FINISHED];

  // All events in one chunk, and each in a chunk of its own: neither gives the page a turn by itself.
  describe.each([['one chunk', [frame(...queued)]], ['many chunks', queued.map(event => frame(event))]])('in %s', (_name, chunks) => {
    async function read(limits: Partial<Limits>, stopAfter?: number) {
      const source = server();
      source.send(...chunks);
      source.end();
      const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch, limits });
      let events = 0;
      const timer = stopAfter === undefined ? undefined : setTimeout(client.stop, stopAfter);
      const result = await client.run(REQUEST, { onEvent: () => { events++; draw(1); } });
      clearTimeout(timer);
      return { result, events };
    }

    it('a timer that calls stop() ends it', async () => {
      const { result, events } = await read({}, 100);
      expect(result).toEqual({ status: 'aborted' });
      expect(events).toBeGreaterThan(0);
      expect(events).toBeLessThan(EVENTS / 2);
    });

    it('the time for the whole response ends it', async () => {
      const { result, events } = await read({ responseTimeoutMs: 100 });
      expect(result.failure?.limit).toBe('responseTimeoutMs');
      expect(events).toBeLessThan(EVENTS / 2);
    });

    it('a slow page is not a silent server', async () => {
      expect(await read({ idleTimeoutMs: 200 })).toEqual({ result: { status: 'finished' }, events: EVENTS + 2 });
    });
  });

  // As in a hidden tab. packages/a2ui/e2e/hidden-tab.spec.ts has a real one.
  it('waits for no timer, which a browser may hold back for a second', async () => {
    const real = globalThis.setTimeout;
    vi.stubGlobal('setTimeout', (then: () => void, ms = 0) => real(then, Math.max(ms, 1000)));
    try {
      const source = server();
      source.send(frame(...queued.slice(0, 400), FINISHED));
      source.end();
      const start = performance.now();
      expect(await createAgUiClient({ url: '/run', families: [], fetch: source.fetch }).run(REQUEST, { onEvent: () => draw(1) })).toEqual({ status: 'finished' });
      // Eight turns, at the least.
      expect(performance.now() - start).toBeGreaterThan(400);
      expect(performance.now() - start).toBeLessThan(2000);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each<[string, Partial<Limits>, number | undefined, string]>([
    ['finished', {}, undefined, 'finished'], ['was stopped', {}, 100, 'aborted'], ['took too long', { responseTimeoutMs: 100 }, undefined, 'truncated'], ['broke a limit', { maxResponseEvents: 200 }, undefined, 'rejected'],
  ])('a run that %s leaves nothing open that would keep a process alive', async (_name, limits, stopAfter, status) => {
    const source = server();
    source.send(frame(...queued.slice(0, 400), FINISHED));
    source.end();
    const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch, limits });
    if (stopAfter !== undefined) setTimeout(client.stop, stopAfter);
    expect((await client.run(REQUEST, { onEvent: () => draw(1) })).status).toBe(status);
    // A port that was closed goes a turn later.
    await vi.waitFor(() => { expect(process.getActiveResourcesInfo()).not.toContain('MessagePort'); });
  });

  it('a slow onBytes gives the page its turns too', async () => {
    const source = server();
    source.send(...Array.from({ length: EVENTS }, () => ': ping\n'));
    const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch });
    setTimeout(client.stop, 100);
    let chunks = 0;
    expect(await client.run(REQUEST, { onBytes: () => { chunks++; draw(1); } })).toEqual({ status: 'aborted' });
    expect(chunks).toBeLessThan(EVENTS / 2);
  });

  // The renderer counts its work until a microtask of its own runs, so a chunk of many events may not start that count anew with each.
  it('the events of one chunk are read without a microtask between them, until a turn is due', async () => {
    const microtasksDuring = async (msOfEvent: number) => {
      let now = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
      try {
        const source = server();
        source.send(frame(...queued.slice(0, 100), FINISHED));
        source.end();
        const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch });
        let events = 0;
        const readBy: number[] = [];
        let isAsked = false;
        const onEvent = () => {
          events++;
          now += msOfEvent;
          if (isAsked) return;
          isAsked = true;
          queueMicrotask(() => { isAsked = false; readBy.push(events); });
        };
        expect(await client.run(REQUEST, { onEvent })).toEqual({ status: 'finished' });
        return readBy;
      } finally {
        clock.mockRestore();
      }
    };
    expect(await microtasksDuring(0)).toEqual([101]);
    // More than 50 ms have passed after 6 events of 10 ms, and again after each 6 more.
    expect(await microtasksDuring(10)).toEqual([...Array.from({ length: 16 }, (_, turn) => (turn + 1) * 6), 101]);
  });

  // They run while the reader waits for the next chunk, so that wait is not always idle.
  it('slow microtasks of a subscriber give the page its turns too', async () => {
    const source = server();
    source.send(...queued.map(event => frame(event)));
    source.end();
    const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch });
    setTimeout(client.stop, 100);
    let events = 0;
    expect(await client.run(REQUEST, { onEvent: () => { events++; queueMicrotask(() => draw(1)); } })).toEqual({ status: 'aborted' });
    expect(events).toBeLessThan(EVENTS / 2);
  });
});
