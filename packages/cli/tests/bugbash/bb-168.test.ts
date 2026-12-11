// BB-168 (bug bash round 6, C.3): a route with a space was VERIFY-004 "is not
// a path on the server", and the page that answers 200 was never requested,
// so the app could never be done. A browser sends the space as %20.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { Manifest } from '../../src/core/build-report.js';
import { isLocalRoute, parameterRoutes, probePages, probeUrl } from '../../src/core/serve-probe.js';

const manifest = (...routes: string[]) => ({ routes: Object.fromEntries(routes.map((r) => [r, {}])), aliases: {} }) as unknown as Manifest;

describe('BB-168: a route with a space', () => {
  it('is requested as a browser requests it, and its answer is the page\'s', async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url ?? '');
      res.writeHead(req.url === '/gone%20away' ? 404 : 200).end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const r = await probePages(base, manifest('/unser team', '/unser team', '/gone away'), { remainingMs: () => 60_000 });
      expect(seen).toEqual(['/unser%20team', '/unser%C2%A0team', '/gone%20away']);
      expect(r.pages).toBe(3);
      expect(r.findings.map((d) => [d.route, d.message])).toEqual([['/gone away', 'GET /gone away answered 404']]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);

  it('at its end, which the parser drops: no request, and the sentence shows it', async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url ?? '');
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const r = await probePages(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, manifest('/about', '/about '), { remainingMs: () => 60_000 });
      expect(seen).toEqual(['/about']);
      expect(r.findings.map((d) => d.message)).toEqual(['route "/about " ends in a space, which no address keeps; verify sent it no request']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);

  it('with a parameter is named among the routes not requested', () => {
    expect(parameterRoutes(manifest('/unser team/{id}'))).toEqual(['/unser team/{id}']);
  });

  it('what could leave the server, or holds a character the parser drops, is refused as it was', () => {
    for (const r of ['/\t/example.com', '/\n/example.com', '/\r/example.com', '/a\u0000b', '/a\u007fb', '// example.com', '/\\ example.com', ' /about', ' //example.com', '/about ', '/unser team  ', '/ ']) {
      expect(isLocalRoute(r), JSON.stringify(r)).toBe(false);
      expect(probeUrl('http://127.0.0.1:1', r), JSON.stringify(r)).toBeNull();
    }
  });
});
