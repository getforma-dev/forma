// BB-132 (bug bash round 5): a page that verify gave up on after 10 s was
// reported as 'no response', as a closed connection is, and nothing named the
// bound.

import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VERIFY_CATALOGUE } from '../../src/commands/verify.js';
import { GET_TIMEOUT_MS, probePages } from '../../src/core/serve-probe.js';

afterEach(() => {
  vi.restoreAllMocks();
});

async function messages(handler: RequestListener): Promise<string[]> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const manifest = { routes: { '/about': { mode: 'ssr' } }, aliases: {} } as never;
    const r = await probePages(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, manifest, { remainingMs: () => 60_000 });
    return r.findings.map((d) => d.message);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('BB-132: a page that is too slow', () => {
  it('a request verify gave up on says so, and for how long', async () => {
    // The bound passes at once: nothing waits for the 10 s.
    const bound = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('the bound passed', 'TimeoutError')));
    expect(await messages(() => {})).toEqual(['GET /about gave no answer within 10 s']);
    expect(bound).toHaveBeenCalledWith(GET_TIMEOUT_MS);
  });

  it('a connection that closed is no response, as before', async () => {
    expect(await messages((req) => req.socket.destroy())).toEqual(['GET /about answered nothing (no response)']);
  });

  it('VERIFY-004 names the bound', () => {
    expect(VERIFY_CATALOGUE['VERIFY-004'].why).toContain(`within ${GET_TIMEOUT_MS / 1000} s`);
  });
});
