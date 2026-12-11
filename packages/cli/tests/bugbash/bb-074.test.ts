// BB-074 (bug bash stage 1 round 3, T2.1): `forma check --log` failed with an
// uncoded internal error, exit 1, on a BIND line whose route is constructor,
// __proto__, toString, valueOf or hasOwnProperty: `config.routes[route] ?? []`
// found the inherited member and the spread threw. A log is untrusted text
// (D59, A3), so no lookup by its text may reach Object.prototype: the tables
// of build.ts and of dist/manifest.json have no prototype. One root with
// BB-070. The line is then what any BIND line with an unknown route is: a
// BIND-101 finding, exit 2.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { parseServerLog, resolveTsFile, type ResolveContext } from '../../src/core/bind-parse.js';
import { browserRoutesForSsrPages, readManifest, routePages } from '../../src/core/build-report.js';
import { parseBuildConfig, readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const ROUTES = ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty'];
const line = (route: string) => `BIND-101 route ${route} props count: msg; TypeScript app.tsx:3:20\n`;

function ctxOf(root: string, manifest: ResolveContext['manifest'] = null): ResolveContext {
  return { manifest, config: readBuildConfig(findProject(root)), root };
}

async function checkLog(cwd: string, log: string, ...args: string[]) {
  writeFileSync(path.join(cwd, 'server.log'), log);
  let out = '';
  let err = '';
  const exit = await run(['check', '--no-types', '--log', 'server.log', ...args], { cwd, env: {}, reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

describe('BB-074: a log line whose route is an Object.prototype member name', () => {
  for (const route of ROUTES) {
    it(`parseServerLog gives one BIND-101 finding for route ${route}`, () => {
      const root = makeCheckApp(tempDir());
      const found = parseServerLog(line(route), ctxOf(root));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ code: 'BIND-101', route });
    });

    it(`forma check --log answers for route ${route}: BIND-101, exit 2, never an internal error`, async () => {
      const root = makeCheckApp(tempDir());
      const r = await checkLog(root, line(route), '--json');
      expect(r.out + r.err).not.toContain('internal error');
      expect(r.exit).toBe(2);
      const body = JSON.parse(r.out) as { diagnostics: Array<{ code: string; route?: string }> };
      expect(body.diagnostics.filter((d) => d.code === 'BIND-101').map((d) => d.route)).toEqual([route]);
    });

    it(`resolveTsFile finds no page for route ${route}, with and without a manifest`, () => {
      const root = makeCheckApp(tempDir());
      const manifestFile = path.join(root, 'admin', 'dist', 'manifest.json');
      write(manifestFile, JSON.stringify({ routes: { '/': { mode: 'ssr', ir: 'home.abc.ir' } }, aliases: { 'home.ir': 'home.abc.ir' } }));
      const manifest = readManifest(manifestFile);
      expect(manifest).not.toBeNull();
      expect(resolveTsFile('app.tsx', route, ctxOf(root))).toBeNull();
      expect(resolveTsFile('app.tsx', route, ctxOf(root, manifest))).toBeNull();
    });
  }

  it('the control keeps its answer: a route build.ts declares resolves its page entry', () => {
    const root = makeCheckApp(tempDir());
    expect(resolveTsFile('app.tsx', '/about', ctxOf(root))).toBe(path.join(findProject(root).npmDir, 'src', 'about', 'app.tsx'));
  });
});

describe('BB-074: the manifest tables have no prototype', () => {
  function manifestOf(json: string) {
    const file = path.join(tempDir(), 'manifest.json');
    write(file, json);
    return readManifest(file);
  }

  it('routes and aliases: a lookup by a prototype member name finds nothing', () => {
    const manifest = manifestOf(JSON.stringify({ routes: { '/': { mode: 'ssr', ir: 'home.abc.ir' } }, aliases: { 'home.ir': 'home.abc.ir' } }));
    if (!manifest) throw new Error('no manifest');
    expect(Object.getPrototypeOf(manifest.routes)).toBeNull();
    expect(Object.getPrototypeOf(manifest.aliases)).toBeNull();
    for (const name of [...ROUTES, 'isPrototypeOf']) {
      expect(manifest.routes[name], name).toBeUndefined();
      expect(manifest.aliases[name], name).toBeUndefined();
      expect(routePages(manifest, name), name).toEqual([]);
    }
    expect(routePages(manifest, '/')).toEqual(['home']);
  });

  it('a manifest without routes or aliases gives empty prototype-less tables', () => {
    const manifest = manifestOf('{}');
    if (!manifest) throw new Error('no manifest');
    expect(Object.getPrototypeOf(manifest.routes)).toBeNull();
    expect(Object.getPrototypeOf(manifest.aliases)).toBeNull();
    expect(Object.keys(manifest.routes)).toEqual([]);
  });

  it('a manifest route and alias named __proto__ are keys like any other', () => {
    const manifest = manifestOf('{"routes":{"__proto__":{"mode":"browser"},"/":{"mode":"ssr"}},"aliases":{"__proto__":"x.ir"}}');
    if (!manifest) throw new Error('no manifest');
    expect(Object.getPrototypeOf(manifest.routes)).toBeNull();
    expect(Object.keys(manifest.routes).sort()).toEqual(['/', '__proto__']);
    expect(manifest.routes['__proto__']).toEqual({ mode: 'browser' });
    expect(Object.keys(manifest.aliases)).toEqual(['__proto__']);
  });

  for (const route of ROUTES) {
    it(`CLI-007's reader does not throw on a browser route named ${route} (verify)`, () => {
      const manifest = manifestOf(JSON.stringify({ routes: JSON.parse(`{"${route}":{"mode":"browser"},"/about":{"mode":"browser"}}`), aliases: {} }));
      if (!manifest) throw new Error('no manifest');
      const config = parseBuildConfig(BUILD_TS, path.resolve('/app/admin/build.ts'));
      expect(browserRoutesForSsrPages(manifest, config)).toEqual([{ route: '/about', page: 'about' }]);
    });
  }
});
