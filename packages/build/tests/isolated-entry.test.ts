/**
 * An entry marked `isolated` stays out of the shared split graph (FORMA-501):
 * it carries its own copy of what it uses, so adding a page never makes the
 * others heavier.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from './helpers/named-build';
import { watching } from './helpers/watch';
import { IDENTITY_BANNER_HEAD } from '../src/identity';
import type { AssetManifest, BuildConfig, BuildEntry, BuildResult } from '../src/types';

const temporary: string[] = [];
afterEach(() => temporary.splice(0).forEach(path => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));

const LICENCE = '/*! shared-notices 1.0 | MIT | (c) Fixture Authors */';

/** A page with one island: a native root activates the island, a browser root mounts the page. */
const NATIVE_PAGE = `import {h,mount,activateIslands} from '@getforma/core'; import {singleton} from './shared';
  export function Island(){return h('button',null,'NATIVE_ISLAND');} function Page(){return h('main',null,Island());}
  activateIslands({Island}); mount(Page,'#app'); export {singleton};`;

/**
 * `home` and `board` share `shared.ts`; `helper.ts` is `board`'s alone until
 * `agent` uses it too. `agent` and `board` each load a module on demand.
 */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'forma-isolated-')); temporary.push(root);
  const src = join(root, 'src'), dist = join(root, 'dist'); mkdirSync(src);
  const file = (name: string, text: string) => { writeFileSync(join(src, name), text); return join(src, name); };
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  const core = join(root, 'node_modules', '@getforma', 'core'); mkdirSync(core, { recursive: true });
  writeFileSync(join(core, 'package.json'), '{"name":"@getforma/core","version":"3.2.0","type":"module","exports":"./index.js"}');
  writeFileSync(join(core, 'index.js'), 'export const h=(...x)=>x; export const mount=(f)=>{f();}; export const activateIslands=()=>{}; export const __islandRegistration=(f)=>f; export const MARK="CORE_CODE";');
  file('shared.ts', `${LICENCE}\nimport { MARK } from "@getforma/core"; export const singleton = { value: "SHARED_CODE", mark: MARK };`);
  file('helper.ts', 'export const helper = () => "HELPER_CODE";');
  file('board-later.ts', 'import { singleton } from "./shared"; export const later = singleton; export const label = "BOARD_LATER";');
  file('agent-later.ts', 'import { singleton } from "./shared"; export const later = singleton; export const label = "AGENT_LATER";');
  const home = file('home.ts', 'import { singleton } from "./shared"; export const first = singleton;');
  const board = file('board.ts', 'import { singleton } from "./shared"; import { helper } from "./helper"; export const first = singleton; export const text = helper(); export const open = () => import("./board-later");');
  const agent = file('agent.ts', 'import { singleton } from "./shared"; import { helper } from "./helper"; export const first = singleton; export const text = helper() + "AGENT_CODE"; export const open = () => import("./agent-later");');
  const base: BuildConfig = {
    codeSplitting: true, outputDir: dist,
    entryPoints: [{ entry: home, outfile: 'home.js' }, { entry: board, outfile: 'board.js' }],
    routes: { '/': { js: ['home'], css: [] }, '/board': { js: ['board'], css: [] } },
  };
  const withAgent = (extra: Partial<BuildEntry> = {}): BuildConfig => ({
    ...base,
    entryPoints: [...base.entryPoints, { entry: agent, outfile: 'agent.js', ...extra }],
    routes: { ...base.routes, '/agent': { js: ['agent'], css: [] } },
  });
  return { root, src, dist, file, base, withAgent };
}

const scripts = (dist: string) => readdirSync(dist).filter(name => name.endsWith('.js') && name !== 'sw.js').sort();
const loads = (manifest: AssetManifest, route: string) => [...manifest.routes[route]!.js, ...(manifest.routes[route]!.modulepreload ?? [])];

/** Every script a route can load, its own `import()` chunks included, found through the names the files import. */
function reach(dist: string, manifest: AssetManifest, route: string): string[] {
  const seen = new Set<string>(), all = scripts(dist);
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const text = readFileSync(join(dist, name), 'utf8');
    for (const other of all) if (text.includes(other)) visit(other);
  };
  loads(manifest, route).forEach(visit);
  return [...seen];
}

/** A route's files with the build's identity, and the names that hash it, blanked: what is left is the route's own bytes. */
function routeBytes(dist: string, result: BuildResult, route: string) {
  const plain = (text: string) => text.replaceAll(result.manifest.build, '<identity>').replace(/\.[A-Z0-9]{8}\.js/g, '.<hash>.js');
  const entry = result.manifest.routes[route]!;
  const bytes = (names: string[]) => names.map(name => `${plain(name)}\n${plain(readFileSync(join(dist, name), 'utf8'))}`).sort();
  return {
    js: entry.js.map(plain), preloads: (entry.modulepreload ?? []).map(plain), css: entry.css, fonts: entry.fonts,
    loaded: bytes(loads(result.manifest, route)), reachable: bytes(reach(dist, result.manifest, route)),
    raw: result.sizes.find(size => size.route === route)!.files.map(file => file.raw),
  };
}

describe('An isolated entry', () => {
  it('adding an isolated entry leaves every other route byte-identical', async () => {
    const { dist, base, withAgent } = fixture();
    const snapshot = (result: BuildResult) => Object.fromEntries(Object.keys(base.routes).map(route => [route, routeBytes(dist, result, route)]));
    const before = snapshot(await build(base));
    expect(before['/board']!.loaded.join('')).toContain('HELPER_CODE');
    expect(before['/board']!.reachable.join('')).toContain('BOARD_LATER');
    expect(before['/']!.preloads).toHaveLength(1);

    expect(snapshot(await build(withAgent({ isolated: true })))).toEqual(before);
    // The control: in the shared graph the same page moves the helper out of /board.
    const shared = snapshot(await build(withAgent()));
    expect(shared['/board']!.preloads.length).toBeGreaterThan(before['/board']!.preloads.length);
    expect(shared['/board']).not.toEqual(before['/board']);
  });

  it('carries its own copy of what it uses and keeps its own import() deferred', async () => {
    const { dist, withAgent } = fixture();
    const { manifest } = await build(withAgent({ isolated: true }));
    const own = reach(dist, manifest, '/agent');
    const others = [...reach(dist, manifest, '/'), ...reach(dist, manifest, '/board')];
    expect(own.filter(name => others.includes(name))).toEqual([]);
    const first = loads(manifest, '/agent').map(name => readFileSync(join(dist, name), 'utf8')).join('');
    for (const mark of ['AGENT_CODE', 'SHARED_CODE', 'HELPER_CODE', 'CORE_CODE']) expect(first).toContain(mark);
    expect(first).not.toContain('AGENT_LATER');

    const load = (name: string) => import(pathToFileURL(join(dist, manifest.aliases[name]!)).href);
    const [home, board, agent] = [await load('home.js'), await load('board.js'), await load('agent.js')];
    expect(board.first).toBe(home.first);
    expect(agent.first).toEqual(home.first);
    expect(agent.first).not.toBe(home.first);
    const later = await agent.open();
    expect(later.label).toBe('AGENT_LATER');
    expect(later.later).toBe(agent.first);
  });

  it('is one script with no preload when it has no import() of its own', async () => {
    const { dist, file, withAgent } = fixture();
    file('agent.ts', 'import { singleton } from "./shared"; export const first = singleton;');
    const { manifest } = await build(withAgent({ isolated: true }));
    expect(manifest.routes['/agent']!.modulepreload).toBeUndefined();
    expect(reach(dist, manifest, '/agent')).toEqual(manifest.routes['/agent']!.js);
  });

  it('keeps the licence notices of what it bundles, as the shared graph does', async () => {
    const { dist, withAgent } = fixture();
    const { manifest } = await build(withAgent({ isolated: true }));
    for (const route of ['/', '/agent']) {
      const text = loads(manifest, route).map(name => readFileSync(join(dist, name), 'utf8')).join('');
      expect(text.split(LICENCE).length - 1, route).toBe(1);
    }
  });

  it('has the identity banner, the manifest metadata, the worker entry, compression and the size row of any split entry', async () => {
    const { dist, withAgent } = fixture();
    const { manifest, sizes } = await build({ ...withAgent({ isolated: true }), serverInlined: ['agent.js'] });
    const table = new Map(JSON.parse(readFileSync(join(dist, 'sw.js'), 'utf8').match(/const ASSET_INTEGRITY = new Map\((\[.*\])\);/)![1]!) as [string, string][]);
    const own = reach(dist, manifest, '/agent');
    expect(own.length).toBeGreaterThan(1);
    for (const name of own) {
      expect(readFileSync(join(dist, name), 'utf8')).toMatch(IDENTITY_BANNER_HEAD);
      expect(manifest.assets[name]).toMatchObject({ immutable: true });
      expect(Object.values(manifest.aliases)).toContain(name);
      expect(table.get(`/_assets/${name}`)).toBe(manifest.assets[name]!.integrity);
    }
    expect(existsSync(join(dist, `${manifest.aliases['agent.js']}.br`))).toBe(true);
    expect(readFileSync(join(dist, 'agent.js'))).toEqual(readFileSync(join(dist, manifest.aliases['agent.js']!)));
    const size = sizes.find(row => row.route === '/agent')!;
    expect(size.files.map(file => file.file)).toEqual(loads(manifest, '/agent'));
    expect(size.forma.raw).toBeGreaterThan(0);
  });

  it('is part of the deployment identity: an edit only it reaches renames the deploy', async () => {
    const { file, withAgent } = fixture();
    const before = await build(withAgent({ isolated: true }));
    expect((await build(withAgent({ isolated: true }))).manifest).toEqual(before.manifest);
    file('agent-later.ts', 'export const label = "EDITED";');
    expect((await build(withAgent({ isolated: true }))).buildHash).not.toBe(before.buildHash);
  });

  it('can be the whole build', async () => {
    const { withAgent } = fixture();
    const config = withAgent({ isolated: true });
    const { manifest } = await build({ ...config, entryPoints: config.entryPoints.map(entry => ({ ...entry, isolated: true })) });
    for (const route of ['/', '/board', '/agent']) expect(manifest.routes[route]!.js).toHaveLength(1);
  });

  it('is server-rendered with its islands, and its source may also be a browser entry of the shared graph', async () => {
    const { dist, file, base } = fixture();
    const entry = file('native.ts', NATIVE_PAGE);
    const { manifest } = await build({
      ...base, ssr: true,
      entryPoints: [
        ...base.entryPoints.map(item => ({ ...item, ssr: false })),
        { entry, outfile: 'native.js', isolated: true },
        { entry, outfile: 'client.js', ssr: false },
        { entry, outfile: 'client-alone.js', ssr: false, isolated: true },
      ],
      routes: { ...base.routes, '/native': { js: ['native'], css: [] }, '/client': { js: ['client'], css: [] }, '/client-alone': { js: ['client-alone'], css: [] } },
    });
    expect(manifest.routes['/native']).toMatchObject({ mode: 'ssr', ir: expect.stringMatching(/^native\..*\.ir$/) });
    expect(manifest.routes['/native']!.modulepreload).toBeUndefined();
    expect(manifest.routes['/client']!.modulepreload).toHaveLength(1);
    expect(manifest.routes['/client-alone']!.modulepreload).toBeUndefined();
    // The browser roots mount the page; the native one only activates its island.
    const text = (route: string) => readFileSync(join(dist, manifest.routes[route]!.js[0]!), 'utf8');
    expect(text('/client')).toContain('#app');
    expect(text('/client-alone')).toContain('#app');
    expect(text('/native')).toContain('NATIVE_ISLAND');
    expect(text('/native')).not.toContain('#app');
  });

  it('is a browser entry of its own when its source is also a native entry of the shared graph', async () => {
    const { dist, file, base } = fixture();
    const entry = file('native.ts', NATIVE_PAGE);
    const { manifest } = await build({
      ...base, ssr: true,
      entryPoints: [
        ...base.entryPoints.map(item => ({ ...item, ssr: false })),
        { entry, outfile: 'native.js' },
        { entry, outfile: 'client-alone.js', ssr: false, isolated: true },
      ],
      routes: { ...base.routes, '/native': { js: ['native'], css: [] }, '/client-alone': { js: ['client-alone'], css: [] } },
    });
    const text = (route: string) => readFileSync(join(dist, manifest.routes[route]!.js[0]!), 'utf8');
    expect(manifest.routes['/native']).toMatchObject({ mode: 'ssr', ir: expect.stringMatching(/^native\..*\.ir$/) });
    expect(manifest.routes['/native']!.modulepreload).toHaveLength(1);
    expect(text('/native')).toContain('NATIVE_ISLAND');
    expect(text('/native')).not.toContain('#app');
    expect(manifest.routes['/client-alone']).toMatchObject({ mode: 'browser' });
    expect(manifest.routes['/client-alone']!.ir ?? null).toBeNull();
    expect(reach(dist, manifest, '/client-alone')).toEqual(manifest.routes['/client-alone']!.js);
    expect(text('/client-alone')).toContain('#app');
    expect(text('/client-alone')).toContain('SHARED_CODE');
  });

  it('changes nothing without codeSplitting, where every entry is already its own bundle', async () => {
    const { dist, withAgent } = fixture();
    const files = () => Object.fromEntries(readdirSync(dist).sort().map(name => [name, readFileSync(join(dist, name)).toString('base64')]));
    await build({ ...withAgent(), codeSplitting: false });
    const before = files();
    await build({ ...withAgent({ isolated: true }), codeSplitting: false });
    expect(files()).toEqual(before);
  });

  it('refuses an isolated value that is not a boolean, before anything is written', async () => {
    const { dist, withAgent } = fixture();
    await expect(build(withAgent({ isolated: 'false' as unknown as boolean }))).rejects.toThrow(`entryPoints: isolated of 'agent.js' is "false": use true`);
    expect(existsSync(dist)).toBe(false);
  });

  it('is rebuilt on its own in watch mode, and its edits move no other route', async () => {
    const { dist, file, withAgent } = fixture();
    await watching(withAgent({ isolated: true }), async ({ manifest, ready }) => {
      await ready();
      const before = manifest() as AssetManifest;
      const own = reach(dist, before, '/agent');
      expect(own.filter(name => [...reach(dist, before, '/'), ...reach(dist, before, '/board')].includes(name))).toEqual([]);
      file('agent.ts', 'import { singleton } from "./shared"; export const first = singleton; export const text = "WATCHED_AGENT";');
      const after = await vi.waitFor(() => {
        const current = manifest() as AssetManifest;
        expect(readFileSync(join(dist, current.routes['/agent']!.js[0]!), 'utf8')).toContain('WATCHED_AGENT');
        return current;
      }, { timeout: 5000 });
      for (const route of ['/', '/board']) expect(after.routes[route]).toEqual(before.routes[route]);
      // A module both graphs use rebuilds both.
      file('shared.ts', 'export const singleton = { value: "WATCHED_SHARED" };');
      await vi.waitFor(() => {
        const current = manifest() as AssetManifest;
        for (const route of ['/', '/agent']) expect(loads(current, route).map(name => readFileSync(join(dist, name), 'utf8')).join('')).toContain('WATCHED_SHARED');
      }, { timeout: 5000 });
    });
  }, 20_000);
});
