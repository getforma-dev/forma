// BB-123 (bug bash round 5): verify full asks as a visitor who is not signed
// in, and said VERIFY-004 for the redirect or the 401 such a page rightly
// answers, so an app with a page behind a sign-in was never done. Such an
// answer is the app's choice: one info line names the page. Every other status
// but 200 stays an error.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { serveOutcome, VERIFY_CATALOGUE, type RunState } from '../../src/commands/verify.js';
import { probePages } from '../../src/core/serve-probe.js';
import { listens, verifyServer } from './r4-verify-app.js';

const TAIL = 'verify follows no redirect and is not signed in, so it did not see';
/** Node source: answers `status`, with a Location when one is given, at `url`. */
const at = (url: string, status: number, location?: string) => `if (req.url === '${url}') return res.writeHead(${status}${location ? `, { location: '${location}' }` : ''}).end();\n`;
const pageLines = (info: string[]) => info.filter((l) => l.startsWith('pages: '));

describe.skipIf(process.platform === 'win32')('BB-123: a page that sends the visitor elsewhere', () => {
  it('a redirect to another address is an info line, and verify full is done', async () => {
    const r = await verifyServer(listens(`${at('/members', 303, '/sign-in')}res.end('ok');`), ['/', '/members', '/sign-in']);
    expect(r.data.diagnostics).toEqual([]);
    expect(pageLines(r.data.info)).toEqual([`pages: /members answered 303 to /sign-in; ${TAIL} that page`]);
    expect(r.data.steps.pages).toBe('ok');
    expect(r.data.done).toBe(true);
    expect(r.exit).toBe(0);
  }, 60_000);

  it('so are a 401 and a 403, in the one line', async () => {
    const r = await verifyServer(listens(`${at('/a', 401)}${at('/b', 403)}res.end('ok');`), ['/', '/a', '/b']);
    expect(pageLines(r.data.info)).toEqual([`pages: /a answered 401, /b answered 403; ${TAIL} those pages`]);
    expect(r.data.done).toBe(true);
  }, 60_000);

  it('a RENDER finding for that page stays an error', async () => {
    const r = await verifyServer(
      listens(`if (req.url === '/members') console.log('2026-12-11T04:00:00.000000Z ERROR app: RENDER-404 route /members props count: Vec needs an array declared type');\n${at('/members', 303, '/sign-in')}res.end('ok');`),
      ['/', '/members'],
    );
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.route}`)).toEqual(['RENDER-404 /members']);
    expect(r.data.steps.pages).toBe('failed');
    expect(r.exit).toBe(2);
  }, 60_000);
});

/** probePages on an app whose pages answer so, then what verify makes of it. */
async function probed(answers: Record<string, [status: number, location?: string]>): Promise<RunState> {
  const manifest = { routes: Object.fromEntries(Object.keys(answers).map((r) => [r, { mode: 'ssr' }])), aliases: {} } as never;
  const server = createServer((req, res) => {
    const [status, location] = answers[req.url ?? ''] ?? [200];
    res.writeHead(status, location === undefined ? {} : { location: location.replace('PORT', String(req.socket.localPort)) }).end();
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

describe('BB-123: which answers are the app’s choice', () => {
  it('a redirect to itself, one with no address, and every other status stay errors', async () => {
    const st = await probed({ '/self': [303, '/self'], '/none': [302], '/same': [304], '/gone': [404], '/teapot': [418], '/broken': [500] });
    expect(st.diagnostics.map((d) => `${d.code} ${d.route}`)).toEqual(['/self', '/none', '/same', '/gone', '/teapot', '/broken'].map((r) => `VERIFY-004 ${r}`));
    expect(pageLines(st.info)).toEqual([]);
    expect(st.steps.pages).toBe('failed');
  });

  it('a redirect to itself under another name of this machine, or with a #fragment, stays an error', async () => {
    const own = { '/a': '/a#top', '/b': 'http://localhost:PORT/b', '/c': 'http://[::1]:PORT/c', '/d': 'http://LOCALHOST:PORT/d#top' };
    const st = await probed(Object.fromEntries(Object.entries(own).map(([route, to]) => [route, [302, to] as [number, string]])));
    expect(st.diagnostics.map((d) => `${d.code} ${d.route}`)).toEqual(Object.keys(own).map((r) => `VERIFY-004 ${r}`));
    expect(pageLines(st.info)).toEqual([]);
    // Another page or another port of this machine is elsewhere.
    const others = await probed({ '/a': [302, '/b#top'], '/c': [302, 'http://localhost:9/c'], '/d': [302, 'http://example.com:PORT/d'] });
    expect(others.diagnostics).toEqual([]);
    expect(pageLines(others.info)).toHaveLength(1);
  });

  it('at most five are named, and the rest are counted', async () => {
    const st = await probed(Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`/p${n}`, [401] as [number]])));
    expect(pageLines(st.info)).toEqual([`pages: ${[1, 2, 3, 4, 5].map((n) => `/p${n} answered 401`).join(', ')} and 2 more; ${TAIL} those pages`]);
  });

  it('where it redirects to is project text, and long ones never push the sentence out of the line', async () => {
    const one = await probed({ '/m': [302, '/sign-in?next=$(id)'] });
    expect(pageLines(one.info)).toEqual([`pages: /m answered 302 to "/sign-in?next=\\u0024(id)"; ${TAIL} that page`]);
    const long = await probed(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`/p${n}`, [302, `https://accounts.example.com/${'authorize'.repeat(30)}`] as [number, string]])));
    const [line] = pageLines(long.info);
    expect(line.length).toBeLessThanOrEqual(300);
    expect(line).toMatch(/ and \d more; verify follows no redirect .* those pages$/);
  });

  it('VERIFY-004 says what a not-found page needs', () => {
    expect(VERIFY_CATALOGUE['VERIFY-004'].why).toContain('a route that build.ts declares and nobody serves answers 404');
    expect(VERIFY_CATALOGUE['VERIFY-004'].fix).toContain('its own route answers 200, and the fallback that shows the same page answers 404');
  });
});
