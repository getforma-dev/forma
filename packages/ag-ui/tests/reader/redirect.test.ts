import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgUiClient, type AgUiClient, type ClientOptions, type RunHooks, type RunResult } from '../../src/index.js';
import { FINISHED, REQUEST, STARTED, frame, wire } from '../support.js';

/** What a browser gives for a redirect that it was told not to follow: no status, no header and no body. */
const redirect = (): Response => Object.defineProperties(Response.error(), { type: { value: 'opaqueredirect' } });
/** What it gives after it has followed one: the answer of the last address, which knows that it was not the first. */
const followed = (response: Response): Response => Object.defineProperty(response, 'redirected', { value: true });
const page = (status = 200): Response => new Response('<h1>Sign in</h1>', { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const refused = (): never => { throw new TypeError('Failed to fetch'); };
const silent = (): Promise<Response> => new Promise(() => undefined);

type Answer = (client: AgUiClient) => Response | Promise<Response>;

/** One run whose requests are answered one after the other. A request too many fails the test. */
async function run(answers: Answer[], options: Partial<ClientOptions> = {}, hooks: RunHooks = {}): Promise<{ result: RunResult; asked: (RequestInit | undefined)[]; client: AgUiClient }> {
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
  return { result: await client.run(REQUEST, hooks), asked, client };
}
const SIGNED_OUT = { status: 'rejected', failure: { kind: 'network', message: 'Failed to fetch', code: 'REDIRECTED' } };

describe('an address that redirects', () => {
  afterEach(() => vi.useRealTimers());

  it('is asked once without following, and then the same once more, which follows: a route that has moved gives its run', async () => {
    const onRequest = vi.fn();
    const { result, asked, client } = await run([redirect, () => followed(wire(STARTED, FINISHED))], {}, { onRequest });
    expect(result).toEqual({ status: 'finished' });
    expect(asked.map(init => init?.redirect)).toEqual(['manual', 'follow']);
    const [first, second] = asked.map(init => ({ ...init, redirect: undefined }));
    expect(second).toEqual(first);
    expect(first).toMatchObject({ method: 'POST', mode: 'same-origin', body: JSON.stringify({ ...REQUEST, protocolVersion: '1.0' }) });
    // It is one request to the page, and one run.
    expect(onRequest).toHaveBeenCalledTimes(1);
    expect(client.store.warnings()).toEqual([]);
  });

  it('is asked once when it does not redirect, whatever it answers', async () => {
    for (const answer of [() => wire(STARTED, FINISHED), () => page(), () => page(401), refused]) expect((await run([answer])).asked.map(init => init?.redirect)).toEqual(['manual']);
  });

  it('gives the code REDIRECTED when nothing that the page may read answers the second request, and a network that fails has no code', async () => {
    expect((await run([redirect, refused])).result).toStrictEqual(SIGNED_OUT);
    expect((await run([refused])).result).toStrictEqual({ status: 'rejected', failure: { kind: 'network', message: 'Failed to fetch' } });
  });

  it('is judged by the answer to the second request, as before', async () => {
    const failureOf = async (answer: Answer) => (await run([redirect, answer])).result.failure;
    expect(await failureOf(() => followed(page()))).toEqual({ kind: 'http', status: 200, message: 'the response is not text/event-stream', code: 'REDIRECTED' });
    expect(await failureOf(() => followed(page(403)))).toEqual({ kind: 'http', status: 403, message: 'HTTP 403', code: 'REDIRECTED' });
    expect(await failureOf(() => followed(page(404)))).toEqual({ kind: 'http', status: 404, message: 'HTTP 404' });
    // A proxy that redirects for a moment and then no more: the address itself answers, and nothing was sent on.
    expect(await failureOf(() => page(503))).toEqual({ kind: 'http', status: 503, message: 'HTTP 503' });
    expect(await failureOf(() => page(401))).toEqual({ kind: 'http', status: 401, message: 'HTTP 401' });
    expect((await run([redirect, () => wire(STARTED, FINISHED)])).result).toEqual({ status: 'finished' });
  });

  it('is never asked a third time, also where the fetch of an application follows nothing', async () => {
    const { result, asked } = await run([redirect, redirect, () => wire(STARTED, FINISHED)]);
    expect([result.status, result.failure?.kind, asked.length]).toEqual(['rejected', 'http', 2]);
  });

  it('is not asked again by a run that was stopped meanwhile, and one that is stopped later settles as stopped', async () => {
    const before = await run([client => { client.stop(); return redirect(); }]);
    expect([before.result, before.asked.length]).toEqual([{ status: 'aborted' }, 1]);
    const after = await run([redirect, client => { client.stop(); return silent(); }]);
    expect([after.result, after.asked.length]).toEqual([{ status: 'aborted' }, 2]);
    expect(after.asked[1]?.signal?.aborted).toBe(true);
  });

  it('starts the time of a silence again with its redirect, and not the time for the whole response', async () => {
    vi.useFakeTimers();
    const late = (answer: Answer, ms: number): Answer => client => new Promise(resolve => setTimeout(() => resolve(answer(client)), ms));
    const timed = async (limits: ClientOptions['limits'], ...answers: Answer[]) => {
      const settled = run(answers, { limits });
      await vi.advanceTimersByTimeAsync(5_000);
      return (await settled).result;
    };
    const run600 = [late(redirect, 600), late(() => new Response(frame(STARTED, FINISHED), { headers: { 'Content-Type': 'text/event-stream' } }), 600)];
    expect(await timed({ idleTimeoutMs: 1_000 }, ...run600)).toEqual({ status: 'finished' });
    expect((await timed({ idleTimeoutMs: 1_000, responseTimeoutMs: 1_000 }, ...run600)).failure).toMatchObject({ kind: 'timeout', limit: 'responseTimeoutMs' });
    // A second request that nothing answers is a silence like any other, and says nothing of a redirect.
    expect(await timed({ idleTimeoutMs: 1_000 }, redirect, silent)).toEqual({ status: 'truncated', failure: { kind: 'timeout', message: 'over idleTimeoutMs (1000)', limit: 'idleTimeoutMs' } });
  });
});
