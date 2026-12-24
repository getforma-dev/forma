// BB-247 (3.2.4 bug hunt, round 1, E.1): verify full read a redirect's address
// as Latin-1. Axum sends Redirect::to("/größe") as raw UTF-8, so the info line
// named an address that the app never sent, and a page that redirects to itself
// for ever was "elsewhere": done, exit 0. The header's bytes are UTF-8 where
// they are valid UTF-8, and Latin-1 otherwise, as a browser reads them.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { serveOutcome, type RunState } from '../../src/commands/verify.js';
import type { Manifest } from '../../src/core/build-report.js';
import { probePages } from '../../src/core/serve-probe.js';

/** What verify makes of an app whose page `route` answers 303 with these bytes as its Location. */
async function redirected(route: string, location: Buffer): Promise<RunState> {
  const manifest = { routes: { [route]: { mode: 'ssr' } }, aliases: {} } as unknown as Manifest;
  // Node writes each character of a header as one byte.
  const server = createServer((_req, res) => res.writeHead(303, { location: location.toString('latin1') }).end());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const probed = await probePages(url, manifest, { remainingMs: () => 60_000 });
    const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
    serveOutcome({ url, loopback: true, exitedEarly: false, exitCode: null, stdout: '', stderr: '', ...probed }, { manifest, config: null, root: '/work/app' }, () => null, st);
    return st;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const pages = (st: RunState) => st.info.filter((line) => line.startsWith('pages: '));

describe("BB-247: the bytes of a redirect's address", () => {
  it.each(['/anmelden/größe', '/login?next=/größe', '/ログイン', '/🚆/abfahrt'])('raw UTF-8, %s: the info line names it as the app sent it', async (to) => {
    const st = await redirected('/größe', Buffer.from(to));
    expect(st.diagnostics).toEqual([]);
    expect(pages(st)).toEqual([expect.stringContaining(` answered 303 to "${to}"; `)]);
  });

  it.each([
    ['raw letters', '/größe'],
    ['percent-encoded letters', '/gr%C3%B6%C3%9Fe'],
    ['raw letters and a #fragment', '/größe#oben'],
  ])('a page that redirects to itself, %s: VERIFY-004', async (_name, to) => {
    const st = await redirected('/größe', Buffer.from(to));
    expect(st.diagnostics.map((d) => `${d.code} ${d.route}`)).toEqual(['VERIFY-004 /größe']);
    expect(st.steps.pages).toBe('failed');
    expect(pages(st)).toEqual([]);
  });

  it('bytes that are no UTF-8 are Latin-1, as they were', async () => {
    const latin1 = Buffer.from('/größe', 'latin1');
    expect(pages(await redirected('/about', latin1))).toEqual([expect.stringContaining(' answered 303 to "/größe"; ')]);
    expect((await redirected('/größe', latin1)).diagnostics).toHaveLength(1);
  });

  it('guard: a plain address, and one percent-encoded, are shown as sent', async () => {
    expect(pages(await redirected('/members', Buffer.from('/sign-in')))).toEqual([expect.stringContaining(' answered 303 to /sign-in; ')]);
    expect(pages(await redirected('/members', Buffer.from('/gr%C3%B6%C3%9Fe')))).toEqual([expect.stringContaining('/gr%C3%B6%C3%9Fe')]);
  });
});
