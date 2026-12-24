// BB-254 (3.2.5 bug hunt, round 1, C.2): a page that sets a cookie on the first
// visit and redirects to its own address, as a visitor session or a language
// choice does, was VERIFY-004, so verify full was never done with a working app.
// verify keeps no cookie, and with it the next request is another one. Such an
// answer is the app's choice, as other redirects are (BB-123): one info line
// names the page. Without a cookie it redirects to itself for ever, and stays
// an error.

import { createServer, type OutgoingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { serveOutcome, type RunState } from '../../src/commands/verify.js';
import type { Manifest } from '../../src/core/build-report.js';
import { probePages } from '../../src/core/serve-probe.js';

type Page = [status: number, headers?: OutgoingHttpHeaders];
const COOKIE = 'visitor=1; Path=/; HttpOnly';

/** What verify makes of an app whose pages answer so; PORT in an address is the server's own. */
async function probed(pages: Record<string, Page>): Promise<RunState> {
  const manifest = { routes: Object.fromEntries(Object.keys(pages).map((route) => [route, { mode: 'ssr' }])), aliases: {} } as unknown as Manifest;
  const server = createServer((req, res) => {
    const [status, { location, ...headers } = {}] = pages[decodeURI(req.url ?? '')] ?? [404];
    res.writeHead(status, location === undefined ? headers : { ...headers, location: String(location).replace('PORT', String(req.socket.localPort)) }).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const r = await probePages(url, manifest, { remainingMs: () => 60_000 });
    const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
    serveOutcome({ url, loopback: true, exitedEarly: false, exitCode: null, stdout: '', stderr: '', ...r }, { manifest, config: null, root: '/work/app' }, () => null, st);
    return st;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const lines = (st: RunState) => st.info.filter((line) => line.startsWith('pages: '));
const errors = (st: RunState) => st.diagnostics.map((d) => `${d.code} ${d.route}`);

describe('BB-254: a redirect to its own address that sets a cookie', () => {
  it('is no finding; the info line names the page and says that verify keeps no cookie', async () => {
    const st = await probed({ '/': [200], '/about': [303, { location: '/about', 'set-cookie': COOKIE }] });
    expect(st.diagnostics).toEqual([]);
    expect(st.steps.pages).toBe('ok');
    expect(lines(st)).toEqual(['pages: /about answered 303 to /about; verify follows no redirect, is not signed in and keeps no cookie, so it did not see that page']);
  });

  it.each(['/größe', '/größe#oben', '/gr%C3%B6%C3%9Fe', 'http://localhost:PORT/größe'])('however the address is written: %s', async (to) => {
    const st = await probed({ '/größe': [302, { location: Buffer.from(to).toString('latin1'), 'set-cookie': [COOKIE, 'lang=de'] }] });
    expect(st.diagnostics).toEqual([]);
    expect(lines(st)).toEqual([expect.stringMatching(/^pages: "?\/größe"? answered 302 to .* keeps no cookie, so it did not see that page$/)]);
  });

  it('beside a page that needs a sign-in: one line for both', async () => {
    const st = await probed({ '/members': [303, { location: '/sign-in' }], '/about': [303, { location: '/about', 'set-cookie': COOKIE }] });
    expect(lines(st)).toEqual(['pages: /members answered 303 to /sign-in, /about answered 303 to /about; verify follows no redirect, is not signed in and keeps no cookie, so it did not see those pages']);
  });
});

describe('BB-254: what stays as it was', () => {
  it('a redirect to its own address without a cookie, and any other status with one, are VERIFY-004', async () => {
    const st = await probed({
      '/self': [303, { location: '/self' }],
      '/none': [302, { 'set-cookie': COOKIE }],
      '/gone': [404, { 'set-cookie': COOKIE }],
      '/broken': [500, { location: '/broken', 'set-cookie': COOKIE }],
    });
    expect(errors(st)).toEqual(['VERIFY-004 /self', 'VERIFY-004 /none', 'VERIFY-004 /gone', 'VERIFY-004 /broken']);
    expect(st.steps.pages).toBe('failed');
    expect(lines(st)).toEqual([]);
  });

  it('a redirect to another address says nothing of cookies, also when it sets one', async () => {
    const st = await probed({ '/members': [303, { location: '/sign-in', 'set-cookie': COOKIE }] });
    expect(lines(st)).toEqual(['pages: /members answered 303 to /sign-in; verify follows no redirect and is not signed in, so it did not see that page']);
  });
});
