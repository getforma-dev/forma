import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunActiveError, createAgUiClient, text, type AgUiClient, type RunStatus } from '../../src/index.js';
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
      expect(await result).toEqual(expected);
      expect(source.wasCancelled()).toBe(true);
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
