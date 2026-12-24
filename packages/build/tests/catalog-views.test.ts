/**
 * The compiled views of an application's A2UI catalogs (FORMA-570): one module each, listed in the manifest under the
 * catalog's id with the Basic Catalog's, for a server that draws surfaces.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as compiler from '@getforma/compiler';
import { build as bundle } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compileViews } from '../src/catalogs';
import { build } from './helpers/named-build';
import { watching } from './helpers/watch';
import type { AssetManifest, BuildConfig } from '../src/types';

const A2UI = resolve(__dirname, '../../a2ui');
const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const temporary: string[] = [];
const folder = (): string => { const made = realpathSync(mkdtempSync(join(tmpdir(), 'forma-catalog-views-'))); temporary.push(made); return made; };
const remove = (paths: string[]): void => { for (const path of paths) rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); };

/** `@getforma/a2ui` as it is installed, made from source: its build-time entries, what a page calls, and the Basic Catalog's views. */
let installed = '';
beforeAll(async () => {
  installed = folder();
  temporary.length = 0;
  const { name, version, type, exports } = JSON.parse(readFileSync(join(A2UI, 'package.json'), 'utf8')) as Record<string, unknown>;
  mkdirSync(join(installed, 'dist/views'), { recursive: true });
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ name, version, type, exports }));
  writeFileSync(join(installed, 'dist/index.js'), 'export const createCatalog = parts => parts; export const component = parts => parts; export const extendSchema = (id, rows) => rows;');
  await bundle({ entryPoints: { build: join(A2UI, 'src/build/index.ts'), define: join(A2UI, 'src/define.ts') }, outdir: join(installed, 'dist'), bundle: true, splitting: true, format: 'esm', platform: 'node', logLevel: 'warning' });

  // In the package, not in the system's folder: on Windows that can be on another drive.
  const near = join(__dirname, '../node_modules');
  mkdirSync(near, { recursive: true });
  const files = readdirSync(join(A2UI, 'src/basic')).filter(file => file.endsWith('.tsx')).sort().map(file => join(A2UI, 'src/basic', file));
  const { modules, diagnostics } = compileViews(compiler, files, near);
  expect(diagnostics).toEqual([]);
  for (const [view, bytes] of modules) writeFileSync(join(installed, `dist/views/${view}.ir`), bytes);
  const server = JSON.parse(readFileSync(join(A2UI, 'src/generated/basic-server.json'), 'utf8')) as object;
  writeFileSync(join(installed, 'dist/views.json'), JSON.stringify({ id: BASIC, server, views: Object.fromEntries([...modules.keys()].map(view => [view, `views/${view}.ir`])) }));
}, 60_000);
afterAll(() => remove([installed]));
afterEach(() => remove(temporary.splice(0)));

const ID = 'https://example.com/catalogs/notes/v1/catalog.json';
const NOTE = `import { h } from '@getforma/core';
import type { NoteProps } from './generated/types';
export function Note(props: NoteProps) { return h('p', { class: 'note' }, () => props.text); }
`;
const CATALOG = `import { bound, defineCatalog, defineComponent, keyIn, rows, string } from '@getforma/a2ui/define';

const Note = defineComponent({ description: 'A note.', props: { text: [bound(string), 'The words of the note.'] } });
const Pile = defineComponent({
  description: 'A pile of notes.',
  props: { notes: [bound(rows('id', { id: [string, 'Its name.'], text: [string, 'Its words.'] })), 'The notes.'], top: [bound(string), 'The one on top.'] },
  derive: { 'notes.first': keyIn('top') },
});

export default defineCatalog({ catalogId: '${ID}', title: 'Notes', description: 'Notes.', components: { Note, Pile } });
`;
const PILE = `import { createList, h } from '@getforma/core';
import type { PileProps } from './generated/types';
export function Pile(props: PileProps) {
  return h('ul', null, createList(() => props.notes, row => row.id, row => h('li', { 'aria-current': () => row.first }, () => row.text)));
}
`;

function application() {
  const root = folder(), dist = join(root, 'dist');
  const write = (file: string, text: string): void => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), text); };
  const read = (file: string): string => readFileSync(join(root, file), 'utf8');
  const edit = (file: string, from: string, to: string): void => { expect(read(file)).toContain(from); write(file, read(file).replace(from, () => to)); };
  write('package.json', '{"type":"module"}');
  cpSync(installed, join(root, 'node_modules/@getforma/a2ui'), { recursive: true });
  write('node_modules/@getforma/core/package.json', '{"name":"@getforma/core","version":"3.2.0","type":"module","exports":"./index.js"}');
  write('node_modules/@getforma/core/index.js', 'export const h=()=>{}; export const mount=()=>{}; export const createList=()=>{}; export const __islandRegistration=component=>component;');
  write('catalogs/notes/catalog.ts', CATALOG);
  write('catalogs/notes/Note.ts', NOTE);
  write('catalogs/notes/Pile.ts', PILE);
  write('src/home.ts', "import { mount } from '@getforma/core';\nimport { HomePage } from './HomePage';\nmount(() => HomePage(), '#app');\n");
  write('src/HomePage.ts', "import { h } from '@getforma/core';\nexport function HomePage() { return h('main', null, 'Home'); }\n");
  const config: BuildConfig = {
    outputDir: dist, ssr: true, catalogs: [join(root, 'catalogs/notes/catalog.ts')],
    entryPoints: [{ entry: join(root, 'src/home.ts'), outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } },
  };
  return { root, dist, write, read, edit, config };
}

const digest = (bytes: Buffer): string => `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
/** Every file of an output with its bytes. */
const snapshot = (root: string): Record<string, string> => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort().map(file => [file.slice(root.length + 1).replaceAll('\\', '/'), readFileSync(file).toString('base64')]));

describe('the compiled views of a catalog', () => {
  it('are a module each, in the manifest under the id of their catalog with its notes for the server, and those of the Basic Catalog beside them', async () => {
    const { root, dist, write, read, config } = application();
    // Bytes that no compiler gives, so that it shows when the package's own are compiled again.
    write('node_modules/@getforma/a2ui/dist/views/Divider.ir', 'as it was released');
    const { manifest } = await build(config);
    expect(JSON.parse(read('dist/manifest.json'))).toEqual(manifest);
    expect(Object.keys(manifest.catalogs!)).toEqual([ID, BASIC]);

    const { views, server } = manifest.catalogs![ID]!;
    expect(Object.keys(views)).toEqual(['Note', 'Pile']);
    expect(server).toEqual(JSON.parse(read('catalogs/notes/generated/server.json')));
    expect(server).toEqual({ Pile: { keys: { notes: 'id' }, derive: { 'notes.first': { keyIn: 'top' } } } });
    const basic = manifest.catalogs![BASIC]!;
    const upstream = JSON.parse(readFileSync(resolve(__dirname, '../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8')) as { catalogId: string; components: object };
    expect(upstream.catalogId).toBe(BASIC);
    expect(Object.keys(basic.views).sort()).toEqual(Object.keys(upstream.components).sort());
    expect(Object.keys(basic.views)).toHaveLength(18);
    expect(basic.server).toEqual(JSON.parse(readFileSync(join(A2UI, 'src/generated/basic-server.json'), 'utf8')));

    for (const [name, file] of [...Object.entries(views), ...Object.entries(basic.views)]) {
      const bytes = readFileSync(join(dist, file));
      expect(file).toBe(`${name}.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.ir`);
      expect(manifest.assets[file]).toEqual({ immutable: true, integrity: digest(bytes) });
      if (name === 'Divider') expect(bytes.toString()).toBe('as it was released');
      else expect(compiler.dumpFmir(bytes)).toMatch(/^FMIR v3 /);
    }
    // A view is no page: no route names it, and nothing in the output is left of compiling it.
    expect(Object.keys(manifest.aliases).sort()).toEqual(['home.ir']);
    expect(readdirSync(dist).filter(file => file.startsWith('.'))).toEqual([]);
    expect(readdirSync(join(root, 'catalogs/notes')).sort()).toEqual(['Note.ts', 'Pile.ts', 'catalog.ts', 'generated']);
  });

  it('have the same bytes in another folder, and a change in one view changes one module', async () => {
    const [one, other] = [application(), application()];
    const first = await build(one.config);
    await build(other.config);
    expect(snapshot(other.dist)).toEqual(snapshot(one.dist));

    one.edit('catalogs/notes/Note.ts', "class: 'note'", "class: 'memo'");
    const second = await build(one.config);
    const changed = (Object.keys(first.manifest.catalogs!) as string[]).flatMap(id => Object.entries(first.manifest.catalogs![id]!.views)
      .filter(([name, file]) => second.manifest.catalogs![id]!.views[name] !== file).map(([name]) => name));
    expect(changed).toEqual(['Note']);
    // No page imports the catalog here, and it is another deployment all the same.
    expect(second.manifest.build).not.toBe(first.manifest.build);
    expect(existsSync(join(one.dist, first.manifest.catalogs![ID]!.views.Note!))).toBe(false);
  });

  it('the notes for the server are part of the deployment, also when they alone are other ones', async () => {
    const { edit, config } = application();
    edit('catalogs/notes/catalog.ts', "'The one on top.'] }", "'The one on top.'], best: [bound(string), 'The best one.'] }");
    const first = (await build(config)).manifest;
    edit('catalogs/notes/catalog.ts', "keyIn('top')", "keyIn('best')");
    const second = (await build(config)).manifest;
    expect(second.catalogs![ID]!.server.Pile!.derive).toEqual({ 'notes.first': { keyIn: 'best' } });
    // The modules, the document and the page are the same files.
    expect(second.assets).toEqual(first.assets);
    expect(second.build).not.toBe(first.build);
  });

  it('a view that a server cannot draw fails the build at its place, and one marked browserOnly is named in the manifest', async () => {
    const { dist, write, edit, config } = application();
    await build(config);
    const before = snapshot(dist);
    write('catalogs/notes/Note.ts', NOTE.replace("() => props.text", "() => props.text + '!'").replace("class: 'note'", "class: 'a-' + props.text"));
    const refusal = await build(config).then(() => undefined, (error: Error & { diagnostics?: { page: string; file: string; line: number }[] }) => error);
    expect(refusal?.message).toMatch(/catalogs[\\/]notes[\\/]Note\.ts:3:\d+ {2}BUILD-\d{3} {2}/);
    expect(refusal?.message).toMatch(/Or mark the component browserOnly in .*catalog\.ts/);
    expect(refusal?.diagnostics?.every(({ page, line }) => page === config.catalogs![0] && line === 3)).toBe(true);
    expect(snapshot(dist)).toEqual(before);

    edit('catalogs/notes/catalog.ts', "'The words of the note.'] } }", "'The words of the note.'] }, browserOnly: true }");
    write('catalogs/notes/Note.ts', "export const Note = { render: () => document.createElement('p') };\n");
    const { manifest } = await build(config);
    expect(Object.keys(manifest.catalogs![ID]!.views)).toEqual(['Pile']);
    expect(manifest.catalogs![ID]!.server.Note).toEqual({ browserOnly: true });
  });

  it('a view that cannot be parsed, or is no function, is told so, and not how a page imports its component', async () => {
    const { write, config } = application();
    const refusal = () => build(config).then(() => undefined, (error: Error & { diagnostics?: { code: string; message: string; fix: string }[] }) => error.diagnostics);
    for (const [view, reason] of [[NOTE.replace("'p', {", "'p' {"), /could not be parsed \(.*\(3:\d+\)\)/], ["export const Note = { render: () => document.createElement('p') };\n", /not a function/]] as const) {
      write('catalogs/notes/Note.ts', view);
      const [only, ...others] = await refusal() ?? [];
      expect(others).toEqual([]);
      expect(only).toMatchObject({ code: 'BUILD-602', message: expect.stringMatching(reason) });
      expect(only!.fix).toMatch(/^Correct the file if it cannot be parsed, and export the component from it as a function\. A ComponentImplementation is no function: it needs browserOnly in .*catalog\.ts\.$/);
    }
  });

  it('are only in a build with ssr and catalogs, and without them the manifest has what it had', async () => {
    const { dist, config } = application();
    const { catalogs: _, ...plain } = config;
    const { manifest } = await build(plain);
    expect(Object.keys(manifest)).toEqual(['version', 'writer', 'app', 'build', 'aliases', 'assets', 'routes']);
    const output = snapshot(dist);
    expect(Object.keys(output).filter(file => file.endsWith('.ir'))).toEqual([manifest.routes['/']!.ir]);
    await build({ ...plain, catalogs: [] });
    expect(snapshot(dist)).toEqual(output);
    // A page that only the browser draws has no server that could load a module.
    const browser = await build({ ...config, ssr: false });
    expect(browser.manifest.catalogs).toBeUndefined();
    expect(Object.keys(snapshot(dist)).filter(file => file.endsWith('.ir'))).toEqual([]);
    expect(Object.keys(browser.manifest.assets)).toContain('catalogs/notes/v1/catalog.json');
  });

  it('need an @getforma/a2ui that brings those of the Basic Catalog, unless the application declares that catalog itself', async () => {
    const older = application();
    older.edit('node_modules/@getforma/a2ui/package.json', '"./views.json"', '"./none.json"');
    await expect(build(older.config)).rejects.toThrow(/BUILD-809 catalogs needs @getforma\/a2ui, and none that can give a server the views of the Basic Catalog is found from .*catalog\.ts/);
    const { root, edit, config } = application();
    edit('catalogs/notes/catalog.ts', ID, BASIC);
    const { manifest } = await build(config);
    expect(Object.keys(manifest.catalogs!)).toEqual([BASIC]);
    expect(Object.keys(manifest.catalogs![BASIC]!.views)).toEqual(['Note', 'Pile']);
    expect(readdirSync(join(root, 'dist')).filter(file => file.startsWith('Slider'))).toEqual([]);
  });

  it('are compiled again on each save in watch mode, and a refused one leaves the last good modules in use', async () => {
    const { root, dist, read, edit, config } = application();
    const reported = (): string[] => (JSON.parse(read('report.json')) as { diagnostics: { page: string }[] }).diagnostics.map(({ page }) => page);
    await watching({ ...config, diagnosticsJson: join(root, 'report.json') }, async watcher => {
      await watcher.ready();
      const note = (): string => (watcher.manifest() as AssetManifest).catalogs![ID]!.views.Note!;
      const saved = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 50 });
      const first = note();
      expect(readFileSync(join(dist, first)).includes('note')).toBe(true);

      edit('catalogs/notes/Note.ts', "class: 'note'", "class: 'memo'");
      await saved(() => expect(note()).not.toBe(first));
      const second = note();
      expect(readFileSync(join(dist, second)).includes('memo')).toBe(true);
      expect((watcher.manifest() as AssetManifest).assets[second]).toEqual({ immutable: false, integrity: digest(readFileSync(join(dist, second))) });

      edit('catalogs/notes/Note.ts', "class: 'memo'", "class: 'a-' + props.text");
      await saved(() => expect(watcher.output()).toMatch(/Note\.ts:3:\d+ {2}BUILD-\d{3}[^]*The views compiled last stay in use on the server until this is fixed\./));
      expect(note()).toBe(second);
      await saved(() => expect(new Set(reported())).toEqual(new Set(config.catalogs)));
      edit('catalogs/notes/Note.ts', "class: 'a-' + props.text", "class: 'last'");
      await saved(() => expect(readFileSync(join(dist, note())).includes('last')).toBe(true));
      await saved(() => expect(reported()).toEqual([]));
    }, root);
  }, 60_000);

  it('in watch mode a refused view holds back its own catalog and no other, and the message says whether the server has any', async () => {
    const { root, dist, write, edit, config } = application();
    const OTHER = 'https://example.com/catalogs/other/v1/catalog.json';
    write('catalogs/other/catalog.ts', CATALOG.replace(ID, OTHER));
    write('catalogs/other/Note.ts', NOTE);
    write('catalogs/other/Pile.ts', PILE);
    write('catalogs/notes/Note.ts', NOTE.replace("class: 'note'", "class: 'a-' + props.text"));
    await watching({ ...config, catalogs: [...config.catalogs!, join(root, 'catalogs/other/catalog.ts')] }, async watcher => {
      await watcher.ready();
      const catalogs = () => (watcher.manifest() as AssetManifest).catalogs!;
      const holds = (id: string, text: string) => vi.waitFor(() => expect(readFileSync(join(dist, catalogs()[id]!.views.Note!)).includes(text)).toBe(true), { timeout: 10_000, interval: 50 });
      const kept = 'The views compiled last stay in use on the server until this is fixed.';
      expect(Object.keys(catalogs())).toEqual([OTHER, BASIC]);
      expect(Object.keys(catalogs()[BASIC]!.views)).toHaveLength(18);
      expect(watcher.output()).toMatch(/The server has no views of .*notes[\\/]catalog\.ts until this is fixed\./);
      expect(watcher.output()).not.toContain(kept);

      edit('catalogs/notes/Note.ts', "class: 'a-' + props.text", "class: 'mended'");
      await holds(ID, 'mended');
      expect(Object.keys(catalogs())).toEqual([ID, OTHER, BASIC]);
      const good = catalogs()[ID];

      edit('catalogs/notes/Note.ts', "class: 'mended'", "class: 'b-' + props.text");
      await vi.waitFor(() => expect(watcher.output()).toContain(kept), { timeout: 10_000, interval: 50 });
      edit('catalogs/other/Note.ts', "class: 'note'", "class: 'later'");
      await holds(OTHER, 'later');
      expect(catalogs()[ID]).toEqual(good);
    }, root);
  }, 60_000);

  it('a watcher that starts with a catalog that was never written waits for the save that mends it', async () => {
    const { root, edit, config } = application();
    edit('catalogs/notes/catalog.ts', 'defineCatalog({ c', 'defineCatalog({{ c');
    await watching(config, async watcher => {
      await watcher.ready();
      expect(watcher.output()).toContain('the catalog was not written');
      expect(Object.keys(watcher.manifest().catalogs)).toEqual([BASIC]);
      edit('catalogs/notes/catalog.ts', 'defineCatalog({{ c', 'defineCatalog({ c');
      await vi.waitFor(() => expect(Object.keys(watcher.manifest().catalogs)).toEqual([ID, BASIC]), { timeout: 10_000, interval: 50 });
    }, root);
  }, 60_000);

  it('in watch mode the Basic Catalog of the package does not stand in for a refused one that the application declares itself', async () => {
    const { root, write, edit, config } = application();
    edit('catalogs/notes/catalog.ts', ID, BASIC);
    write('catalogs/notes/Note.ts', NOTE.replace("class: 'note'", "class: 'a-' + props.text"));
    await watching(config, async watcher => {
      await watcher.ready();
      expect(watcher.manifest().catalogs).toEqual({});
      expect(watcher.output()).toContain('The server has no views of ');
    }, root);
  }, 60_000);
});

/**
 * What the Rust side loads (crates/forma-server/tests/catalog_views.rs) is what a build writes, on each system that runs this. The
 * first line of a dump is left out: it has the version of the writer, which a release moves and a reader accepts.
 */
it('the output that the Rust tests load is the one that this build writes', async () => {
  const committed = resolve(__dirname, '../../../crates/forma-server/tests/fixtures/catalog-views');
  const root = folder(), dist = join(root, 'dist');
  cpSync(installed, join(root, 'node_modules/@getforma/a2ui'), { recursive: true });
  cpSync(join(A2UI, 'tests/fixtures/reports'), join(root, 'reports'), { recursive: true });
  await build({ app: 'reports', outputDir: dist, ssr: true, catalogs: [join(root, 'reports/catalog.ts')], entryPoints: [], routes: {} });
  if (process.env.FORMA_WRITE_FIXTURE === '1') {
    rmSync(committed, { recursive: true, force: true });
    for (const file of Object.keys(snapshot(dist)).filter(file => /(?:\.ir|^manifest\.json|catalog\.json)$/.test(file))) cpSync(join(dist, file), join(committed, file));
  }
  const holds = (from: string) => {
    const { catalogs } = JSON.parse(readFileSync(join(from, 'manifest.json'), 'utf8')) as AssetManifest;
    return Object.entries(catalogs!).map(([id, { views, server }]) => ({ id, server,
      views: Object.entries(views).map(([name, file]) => [name, compiler.dumpFmir(readFileSync(join(from, file))).split('\n').slice(1)]) }));
  };
  expect(holds(committed), 'write it again with FORMA_WRITE_FIXTURE=1').toEqual(holds(dist));
});
