import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgUiClient, type AgUiClient, type ClientOptions, type RunResult } from '../../src/index.js';
import { FINISHED, REQUEST, STARTED, frame, wire } from '../support.js';

/** What a browser gives for a redirect that it was told not to follow: no status, no header and no body. */
const redirect = (): Response => Object.defineProperties(Response.error(), { type: { value: 'opaqueredirect' } });
/** What it gives after it has followed one: the answer of the last address, which knows that it was not the first. */
const followed = (response: Response): Response => Object.defineProperty(response, 'redirected', { value: true });
const page = (status = 200): Response => new Response('<h1>Sign in</h1>', { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
/** A network that fails, and a redirect to another origin that the browser was to follow: a page cannot tell them apart. */
const refused = (): never => { throw new TypeError('Failed to fetch'); };
const silent = (): Promise<Response> => new Promise(() => undefined);

type Answer = (client: AgUiClient) => Response | Promise<Response>;

/** One run whose requests are answered one after the other. A request too many fails the test. */
async function run(answers: Answer[], options: Partial<ClientOptions> = {}): Promise<{ result: RunResult; asked: (RequestInit | undefined)[] }> {
  const asked: (RequestInit | undefined)[] = [];
  const client: AgUiClient = createAgUiClient({
    url: '/run', families: [],
    fetch: async (_url, init) => {
      const answer = answers[asked.push(init) - 1];
      if (!answer) throw new Error('one request too many');
      return answer(client);
    },
    ...options,
  });
  return { result: await client.run(REQUEST), asked };
}
const FAILED = { kind: 'network', message: 'Failed to fetch' };

describe('an address that redirects', () => {
  afterEach(() => vi.useRealTimers());

  it('is sent the request once, which follows, whatever answers it: a run that began there is not begun again', async () => {
    const body = JSON.stringify({ ...REQUEST, protocolVersion: '1.0' });
    for (const answer of [() => followed(wire(STARTED, FINISHED)), () => wire(STARTED, FINISHED), () => followed(page()), () => page(), () => page(401), () => page(503)]) {
      const { asked } = await run([answer]);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ method: 'POST', mode: 'same-origin', body });
      expect(asked[0]?.redirect ?? 'follow').toBe('follow');
    }
    expect((await run([() => followed(wire(STARTED, FINISHED))])).result).toEqual({ status: 'finished' });
  });

  it('is asked once more after the error of a network, without the request and without following, and a redirect has the code REDIRECTED', async () => {
    const { result, asked } = await run([refused, redirect]);
    expect(result).toStrictEqual({ status: 'rejected', failure: { ...FAILED, code: 'REDIRECTED' } });
    expect(asked).toHaveLength(2);
    // To the sign-in in front of the agent it is the same request: the same method and the same headers.
    expect(asked[1]).toEqual({ ...asked[0], body: undefined, redirect: 'manual' });
  });

  it('gives no code when that finds no redirect: a network that fails stays one', async () => {
    for (const answer of [refused, () => page(), () => page(400), () => wire(STARTED, FINISHED)]) {
      const { result, asked } = await run([refused, answer]);
      expect(result).toStrictEqual({ status: 'rejected', failure: FAILED });
      expect(asked).toHaveLength(2);
    }
  });

  it('is judged by the answer that the browser followed to', async () => {
    const failureOf = async (answer: Answer) => (await run([answer])).result.failure;
    expect(await failureOf(() => followed(page()))).toEqual({ kind: 'http', status: 200, message: 'the response is not text/event-stream', code: 'REDIRECTED' });
    // Also where a sign-in redirects an address to itself once.
    expect(await failureOf(() => followed(page(401)))).toEqual({ kind: 'http', status: 401, message: 'HTTP 401', code: 'REDIRECTED' });
    expect(await failureOf(() => followed(page(404)))).toEqual({ kind: 'http', status: 404, message: 'HTTP 404' });
    expect(await failureOf(() => page(401))).toEqual({ kind: 'http', status: 401, message: 'HTTP 401' });
  });

  it('is not asked again by a run that was stopped meanwhile, and one that is stopped later settles as stopped', async () => {
    const before = await run([client => { client.stop(); return refused(); }]);
    expect([before.result, before.asked.length]).toEqual([{ status: 'aborted' }, 1]);
    const after = await run([refused, client => { client.stop(); return silent(); }]);
    expect([after.result, after.asked.length]).toEqual([{ status: 'aborted' }, 2]);
    expect(after.asked[1]?.signal?.aborted).toBe(true);
  });

  it('gets no more time for the second answer, and nobody reads that one', async () => {
    const cancel = vi.fn();
    const endless = () => new Response(new ReadableStream({ cancel }));
    expect((await run([refused, endless])).result.failure).toEqual(FAILED);
    expect(cancel).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    const late: Answer = () => new Promise((_resolve, reject) => setTimeout(() => reject(new TypeError('Failed to fetch')), 600));
    const settled = run([late, silent], { limits: { idleTimeoutMs: 1_000 } });
    await vi.advanceTimersByTimeAsync(1_001);
    expect((await settled).result).toEqual({ status: 'truncated', failure: { kind: 'timeout', message: 'over idleTimeoutMs (1000)', limit: 'idleTimeoutMs' } });
  });

  it.each([
    ['never answers', () => new Promise<void>(() => undefined)],
    ['fails', () => Promise.reject(new Error('the body is gone'))],
  ])('does not wait until the body of the second answer is cancelled: a cancel that %s', async (_how, answer) => {
    const cancel = vi.fn(answer);
    const { result, asked } = await run([refused, () => new Response(new ReadableStream({ cancel }))]);
    expect(result).toStrictEqual({ status: 'rejected', failure: FAILED });
    expect([asked.length, cancel.mock.calls.length]).toEqual([2, 1]);
  }, 10_000);

  it.each([307, 308])('is followed outside a browser too, where a fetch shows a redirect as it came: a %s to a run', async status => {
    const saw: string[] = [];
    const server = createServer((request, response) => {
      saw.push(`${request.method} ${request.url}`);
      if (request.url === '/run') response.writeHead(status, { location: '/moved' }).end();
      else response.writeHead(200, { 'content-type': 'text/event-stream' }).end(frame(STARTED, FINISHED));
    });
    await new Promise<void>(listening => server.listen(0, '127.0.0.1', listening));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const client = createAgUiClient({ url: '/run', families: [], fetch: (url, init) => fetch(new URL(String(url), origin), { ...init, mode: 'cors' }) });
      expect(await client.run(REQUEST)).toEqual({ status: 'finished' });
      expect(saw).toEqual(['POST /run', 'POST /moved']);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
