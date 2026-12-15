// BB-105 and info: of a routes object that build.ts changes, info claims
// nothing. It said "no route" and "built missing" of every page of an app
// whose pages all had routes and were all built: `routes: not read` was one
// line, and the claims that rest on it stayed. The build's manifest says
// which page a route serves; without one, the route is unknown.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand, infoText, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const ENTRIES = ['shell', 'home', 'about'].map((p) => `{ entry: 'src/${p}/app.tsx', outfile: '${p}.js' }`).join(', ');
const buildTs = (routes: string, call = 'routes') => `import { build } from '@getforma/build';
import { more } from './more.js';
${routes}
await build({ ssr: true, entryPoints: [${ENTRIES}], navigationGroups: [{ id: 'main', owners: ['shell', 'home', 'about'] }], ${call}, outputDir: 'dist' });
`;
const LOOP = buildTs("const routes = { '/_layout': { js: ['shell'] } };\nfor (const [p, n] of [['/', 'home'], ['/about', 'about']]) routes[p] = { js: [n] };");
const MAIN = 'fn main() { Router::new().route("/", get(home)).route("/about", get(about)); }\n';
const ALIASES = Object.fromEntries(['shell', 'home', 'about'].flatMap((p) => [[`${p}.js`, `${p}-1.js`], [`${p}.ir`, `${p}-1.ir`]]));
const nav = (owner: string, outlet: string | null) => ({ navigation: { group: 'main', owner, outlet } });
const ssr = (p: string) => ({ mode: 'ssr', js: [`${p}-1.js`], ir: `${p}-1.ir` });

function info(source: string, routes: Record<string, unknown> | null): { data: InfoData; text: string } {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), source);
  write(path.join(root, 'src', 'main.rs'), MAIN);
  if (routes) write(path.join(root, 'admin', 'dist', 'manifest.json'), JSON.stringify({ routes, aliases: ALIASES }));
  const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
  return { data, text: infoText(data) };
}
const rows = (data: InfoData) => data.pages?.map((p) => [p.name, p.route, p.mode_built, p.rust_route, p.flag, p.layout_owner ?? false]);

describe('BB-105: the routes of a build.ts that were not read', () => {
  it('a route and a built mode are unknown, not absent', () => {
    for (const source of [LOOP, buildTs('', '...more'), buildTs('', 'routes: more')]) {
      const r = info(source, null);
      expect(rows(r.data), source).toEqual(['shell', 'home', 'about'].map((p) => [p, 'unknown', 'unknown', 'unknown', null, false]));
      expect(r.text).toContain('home: route unknown, declared ssr, built unknown');
      expect(r.text).not.toContain('no route');
      expect(r.text).not.toContain('built missing');
    }
  });

  it("the manifest's own: by owner, by IR and by script", () => {
    const owners = info(LOOP, { '/_layout': { ...ssr('shell'), ...nav('shell', 'main') }, '/': { ...ssr('home'), ...nav('home', null) }, '/about': { ...ssr('about'), js: [] } });
    expect(rows(owners.data)).toEqual([
      ['shell', '/_layout', 'ssr', false, null, true],
      ['home', '/', 'ssr', true, null, false],
      ['about', '/about', 'ssr', true, null, false],
    ]);
    expect(owners.text).toContain('shell: route /_layout, declared ssr, built ssr, entry admin/src/shell/app.tsx, rust none, a layout owner (not an HTTP route)');
    // A browser shell is still CLI-007's, and a page the manifest does not list is unknown.
    const shells = info(LOOP, { '/': { mode: 'browser', js: ['home-1.js', 'about-1.js'] } });
    expect(rows(shells.data)).toEqual([
      ['shell', 'unknown', 'unknown', 'unknown', null, false],
      ['home', '/', 'browser', true, 'CLI-007', false],
      ['about', 'unknown', 'unknown', 'unknown', null, false],
    ]);
  });

  it('a route that was read is the one shown', () => {
    const r = info(buildTs("const routes = { '/': { js: ['home'] }, ...more };"), { '/x': ssr('home') });
    expect(rows(r.data)?.[1]).toEqual(['home', '/', 'missing', true, null, false]);
  });

  it('control: routes that were read whole still say that a page has none', () => {
    const r = info(buildTs("const routes = { '/': { js: ['home'] } };"), { '/about': ssr('about') });
    expect(rows(r.data)?.[2]).toEqual(['about', null, 'missing', null, null, false]);
    expect(r.text).toContain('about: no route, declared ssr, built missing');
  });

  it('control: routes not read, and a manifest with no such tables, is no crash', () => {
    const r = info(LOOP, { '/': { mode: 'ssr', ir: 7, js: 'home-1.js' } });
    expect(rows(r.data)?.[1]).toEqual(['home', 'unknown', 'unknown', 'unknown', null, false]);
  });
});
