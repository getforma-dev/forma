// BB-124 (bug bash round 5): verify full requests no page whose route has a
// parameter, and said pages ok without a word on it. One info line names them.

import { describe, expect, it } from 'vitest';
import { serveOutcome, type RunState } from '../../src/commands/verify.js';
import { listens, verifyServer } from './r4-verify-app.js';

const pageLines = (info: string[]) => info.filter((l) => l.startsWith('pages: '));

/** The pages lines of a run on a manifest with these routes. */
function said(routes: Record<string, unknown>): string[] {
  const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
  const manifest = { routes, aliases: {} } as never;
  serveOutcome({ url: 'http://127.0.0.1:1', loopback: true, exitedEarly: false, exitCode: null, stdout: '', stderr: '', findings: [], pages: 1 }, { manifest, config: null, root: '/work/app' }, () => null, st);
  expect(st.steps.pages).toBe('ok');
  return pageLines(st.info);
}

const ssr = { mode: 'ssr' };

describe('BB-124: the routes verify does not request', () => {
  it('are named, in one line', () => {
    expect(said({ '/': ssr, '/blog/:slug': ssr })).toEqual(['pages: "/blog/:slug" has a parameter, so verify did not request it; open one yourself']);
    expect(said({ '/': ssr, '/blog/:slug': ssr, '/users/{id}': ssr })).toEqual(['pages: "/blog/:slug", "/users/{id}" have a parameter, so verify did not request them; open one of each yourself']);
  });

  it('at most five, and a count of the rest', () => {
    const routes = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `/r${n}/:id`);
    expect(said(Object.fromEntries(routes.map((r) => [r, ssr])))).toEqual([`pages: ${routes.slice(0, 5).map((r) => `"${r}"`).join(', ')} and 3 more have a parameter, so verify did not request them; open one of each yourself`]);
  });

  it('a layout owner is no address; neither is it named, nor is a route that has no parameter', () => {
    const layout = { mode: 'ssr', navigation: { group: 'main', owner: 'layout', outlet: 'page' } };
    expect(said({ '/': ssr, '/_layout': layout, '/teams/:id/_layout': layout })).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('done and the exit status stay', async () => {
    const r = await verifyServer(listens("res.end('ok');"), ['/', '/blog/:slug']);
    expect(pageLines(r.data.info)).toHaveLength(1);
    expect(r.data.info).toContain('server: started in the app root and listened on loopback; 1 GET');
    expect(r.data.done).toBe(true);
    expect(r.exit).toBe(0);
  }, 60_000);
});
