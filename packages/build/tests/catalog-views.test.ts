/**
 * The compiled views of an application's A2UI catalogs (FORMA-570): one module each, listed in the manifest under the
 * catalog's id with the Basic Catalog's, for a server that draws surfaces.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as compiler from '@getforma/compiler';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BASIC_CATALOG, catalogProblems, compileViews, runCatalogs } from '../src/catalogs';
import { installA2ui } from './helpers/a2ui';
import { build } from './helpers/named-build';
import { watching } from './helpers/watch';
import type { AssetManifest, BuildConfig } from '../src/types';

const A2UI = resolve(__dirname, '../../a2ui');
const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const temporary: string[] = [];
const folder = (): string => { const made = realpathSync(mkdtempSync(join(tmpdir(), 'forma-catalog-views-'))); temporary.push(made); return made; };
const remove = (paths: string[]): void => { for (const path of paths) rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); };

/** `@getforma/a2ui` as it is installed (helpers/a2ui.ts). */
let installed = '';
beforeAll(async () => {
  installed = folder();
  temporary.length = 0;
  await installA2ui(installed);
}, 60_000);
afterAll(() => remove([installed, installedData]));

const DATA = resolve(__dirname, '../../a2ui-data');
/** `@getforma/a2ui-data` as it is installed, made from source as `installed` is: a package that brings a catalog, with its views, its notes and its document. */
let installedData = '';
beforeAll(() => {
  installedData = folder();
  temporary.length = 0;
  const { name, version, type, exports } = JSON.parse(readFileSync(join(DATA, 'package.json'), 'utf8')) as Record<string, unknown>;
  const { catalogId: id, components } = JSON.parse(readFileSync(join(DATA, 'src/generated/catalog.json'), 'utf8')) as { catalogId: string; components: object };
  const { modules, diagnostics } = compileViews(compiler, Object.keys(components).map(component => join(DATA, `src/${component}.tsx`)), join(__dirname, '../node_modules'));
  expect(diagnostics).toEqual([]);
  mkdirSync(join(installedData, 'dist/views'), { recursive: true });
  writeFileSync(join(installedData, 'package.json'), JSON.stringify({ name, version, type, exports }));
  for (const [view, bytes] of modules) writeFileSync(join(installedData, `dist/views/${view}.ir`), bytes);
  cpSync(join(DATA, 'src/generated/catalog.json'), join(installedData, 'dist/catalog.json'));
  const server = JSON.parse(readFileSync(join(DATA, 'src/generated/server.json'), 'utf8')) as object;
  writeFileSync(join(installedData, 'dist/views.json'), JSON.stringify({ id, server, views: Object.fromEntries([...modules.keys()].map(view => [view, `views/${view}.ir`])), document: 'catalog.json' }));
}, 60_000);
afterEach(() => remove(temporary.splice(0)));

/** Bytes that no compiler gives, behind those that every compiled module begins with. */
const RELEASED = Buffer.from('\x89FMI\r\n\x1a\nas it was released', 'latin1');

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
  const write = (file: string, text: string | Buffer): void => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), text); };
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
    // So that it shows when the package's own are compiled again.
    write('node_modules/@getforma/a2ui/dist/views/Divider.ir', RELEASED);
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
      if (name === 'Divider') expect(bytes).toEqual(RELEASED);
      else expect(compiler.dumpFmir(bytes)).toMatch(/^FMIR v3 /);
    }
    // A view is no page: no route names it, and nothing in the output is left of compiling it.
    expect(Object.keys(manifest.aliases).sort()).toEqual(['home.ir']);
    expect(readdirSync(dist).filter(file => file.startsWith('.'))).toEqual([]);
    expect(readdirSync(join(root, 'catalogs/notes')).sort()).toEqual(['Note.ts', 'Pile.ts', 'catalog.ts', 'generated']);
  });

  it('come out of a package that brings a catalog: its views and notes under its id, and its document at the path of its id', async () => {
    const { root, dist, write, read, config } = application();
    const id = 'https://packages.example/catalogs/charts/v1/catalog.json';
    const notes = { Bars: { keys: { bars: 'name' } } };
    const document = JSON.stringify({ catalogId: id, components: {} });
    const install = (): void => {
      write('node_modules/@acme/charts/package.json', JSON.stringify({ name: '@acme/charts', version: '1.0.0', type: 'module', exports: { './views.json': './dist/views.json' } }));
      write('node_modules/@acme/charts/dist/views.json', JSON.stringify({ id, server: notes, views: { Bars: 'views/Bars.ir' }, document: 'catalog.json' }));
      write('node_modules/@acme/charts/dist/views/Bars.ir', RELEASED);
      write('node_modules/@acme/charts/dist/catalog.json', document);
    };
    const named = { ...config, catalogs: [...config.catalogs!, '@acme/charts'] };
    // In an application of its own: Node remembers where it found no package.
    const without = application();
    await expect(build({ ...without.config, catalogs: [...without.config.catalogs!, '@acme/charts'] })).rejects.toThrow("BUILD-809 catalogs names '@acme/charts', and no @acme/charts that can give a server the views of its catalog is installed where the build looks for it. Install one that has ./views.json in the application, or take '@acme/charts' out of catalogs");
    expect(existsSync(without.dist)).toBe(false);

    install();
    const { manifest } = await build(named);
    expect(Object.keys(manifest.catalogs!)).toEqual([ID, id, BASIC]);
    const { views, server } = manifest.catalogs![id]!;
    expect(server).toEqual(notes);
    const bytes = readFileSync(join(dist, views.Bars!));
    expect(bytes).toEqual(RELEASED);
    expect(views).toEqual({ Bars: `Bars.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.ir` });
    expect(manifest.assets[views.Bars!]).toEqual({ immutable: true, integrity: digest(bytes) });
    expect(read('dist/catalogs/charts/v1/catalog.json')).toBe(document);
    expect(manifest.assets['catalogs/charts/v1/catalog.json']).toMatchObject({ integrity: digest(Buffer.from(document)) });
    // Nothing is written into the package or beside the application's own catalog for it.
    expect(readdirSync(join(root, 'node_modules/@acme/charts/dist')).sort()).toEqual(['catalog.json', 'views', 'views.json']);

    // Without a server, the document alone. And the application's own catalog of that id goes before the package's.
    const plain = await build({ ...named, ssr: false });
    expect(plain.manifest.catalogs).toBeUndefined();
    expect(read('dist/catalogs/charts/v1/catalog.json')).toBe(document);
    write('catalogs/notes/catalog.ts', CATALOG.replace(ID, id));
    const both = await build(named);
    expect(Object.keys(both.manifest.catalogs!)).toEqual([id, BASIC]);
    expect(Object.keys(both.manifest.catalogs![id]!.views)).toEqual(['Note', 'Pile']);
    expect(JSON.parse(read('dist/catalogs/charts/v1/catalog.json'))).toMatchObject({ title: 'Notes' });
  });

  it('a package gives files of its own folder and of their kind, and the build says which entry is none', async () => {
    const { root, dist, write, read, config } = application();
    const at = 'node_modules/@acme/charts', id = 'https://packages.example/catalogs/charts/v1/catalog.json';
    const own = { id, server: {}, views: { Bars: 'views/Bars.ir' } as Record<string, unknown>, document: 'catalog.json' as unknown };
    const brings = (views: unknown): void => write(`${at}/dist/views.json`, JSON.stringify(views));
    write(`${at}/package.json`, JSON.stringify({ name: '@acme/charts', version: '1.0.0', type: 'module', exports: { './views.json': './dist/views.json' } }));
    write(`${at}/dist/views/Bars.ir`, RELEASED);
    write(`${at}/dist/catalog.json`, JSON.stringify({ catalogId: id, components: {} }));
    // What the application has beside its packages: a secret, a module and a document that would be right if they were the package's.
    write('.env', 'SECRET=stand-in');
    write('private/Bars.ir', RELEASED);
    write('private/catalog.json', JSON.stringify({ catalogId: id, components: {} }));
    write(`${at}/Bars.ir`, RELEASED);
    write(`${at}/dist/other.json`, JSON.stringify({ catalogId: `${id}x`, components: {} }));
    write(`${at}/dist/notes.txt`, 'no module');
    symlinkSync(join(root, 'private'), join(root, `${at}/dist/linked`), 'junction');
    const run = () => build({ ...config, catalogs: [...config.catalogs!, '@acme/charts'] });
    const refused = async (views: unknown, reason: string): Promise<void> => {
      brings(views);
      await expect(run(), reason).rejects.toThrow(`BUILD-809 the build takes no catalog from @acme/charts: ${reason}`);
      expect(readdirSync(root).sort(), reason).toEqual(['.env', 'catalogs', 'node_modules', 'package.json', 'private', 'src']);
      expect(existsSync(join(root, 'catalogs/notes/generated')), reason).toBe(false);
    };
    await refused({ ...own, document: '../../../../.env' }, 'its views.json names "../../../../.env" as its document, which leads to ');
    await refused({ ...own, document: '../../../../private/catalog.json' }, 'its views.json names "../../../../private/catalog.json" as its document, which leads to ');
    await refused({ ...own, document: 'linked/catalog.json' }, 'its views.json names "linked/catalog.json" as its document, which leads to ');
    await refused({ ...own, document: 'other.json' }, `its views.json names "other.json" as its document, which is no JSON with the catalogId "${id}"`);
    await refused({ ...own, document: 'notes.txt' }, `its views.json names "notes.txt" as its document, which is no JSON with the catalogId "${id}"`);
    await refused({ ...own, document: 'none.json' }, 'its views.json names "none.json" as its document, and there is no such file (ENOENT)');
    await refused({ ...own, views: { Bars: '../../../../private/Bars.ir' } }, 'its views.json names "../../../../private/Bars.ir" as the view of Bars, which leads to ');
    await refused({ ...own, views: { Bars: 'linked/Bars.ir' } }, 'its views.json names "linked/Bars.ir" as the view of Bars, which leads to ');
    await refused({ ...own, views: { Bars: '../Bars.ir' } }, 'its views.json names "../Bars.ir" as the view of Bars, which leads to ');
    await refused({ ...own, views: { Bars: 'notes.txt' } }, 'its views.json names "notes.txt" as the view of Bars, which is no compiled module');
    await refused({ ...own, views: { Bars: 'views' } }, 'its views.json names "views" as the view of Bars, and there is no such file (EISDIR)');
    for (const name of ['../../out', 'a/B', 'bars', 'B.ars', 'B\0']) await refused({ ...own, views: { [name]: 'views/Bars.ir' } }, `its views.json has a view with the name ${JSON.stringify(name)}, which is not the name of a component`);
    await refused({ ...own, id: undefined }, 'its views.json is no JSON with the "id" of a catalog and its "views"');

    // The list itself is a file of the package.
    brings(own);
    const list = join(root, at, 'dist/views.json');
    write('private/views.json', read(`${at}/dist/views.json`));
    write('private/views/Bars.ir', RELEASED);
    // A link to a file needs a right of its own on Windows.
    if (process.platform !== 'win32') {
      rmSync(list);
      symlinkSync(join(root, 'private/views.json'), list);
      await expect(run()).rejects.toThrow('BUILD-809 the build takes no catalog from @acme/charts: its views.json is a link to ');
      expect(existsSync(dist)).toBe(false);
      rmSync(list);
      brings(own);
    }

    // A package that is a link, as one of the same repository and every one of pnpm is, brings what is its own.
    cpSync(join(root, at), join(root, 'packages/charts'), { recursive: true, filter: path => !path.endsWith('linked') });
    rmSync(join(root, at), { recursive: true });
    symlinkSync(join(root, 'packages/charts'), join(root, at), 'junction');
    const { manifest } = await run();
    expect(readFileSync(join(dist, manifest.catalogs![id]!.views.Bars!))).toEqual(RELEASED);
    expect(JSON.parse(read('dist/catalogs/charts/v1/catalog.json'))).toEqual({ catalogId: id, components: {} });
  });

  it('a document of a package that another catalog has the address of fails the build, also between two packages, and names both', async () => {
    const at = (host: string): string => `https://${host}/catalogs/charts/v1/catalog.json`;
    const installed = (host: string, ...names: string[]) => {
      const made = application();
      for (const name of names) {
        const id = at(`${name}.example`);
        made.write(`node_modules/@acme/${name}/package.json`, JSON.stringify({ name: `@acme/${name}`, version: '1.0.0', type: 'module', exports: { './views.json': './dist/views.json' } }));
        made.write(`node_modules/@acme/${name}/dist/views.json`, JSON.stringify({ id, server: {}, views: {}, document: 'catalog.json' }));
        made.write(`node_modules/@acme/${name}/dist/catalog.json`, JSON.stringify({ catalogId: id, components: {} }));
      }
      made.write('catalogs/notes/catalog.ts', CATALOG.replace(ID, at(host)));
      return { dist: made.dist, built: build({ ...made.config, catalogs: [...made.config.catalogs!, ...names.map(name => `@acme/${name}`)] }) };
    };
    // One path on two hosts is one file in the output, and one of the two ids would lead to the other's document.
    const own = installed('own.example', 'charts');
    await expect(own.built).rejects.toThrow(`${join('catalogs', 'notes', 'catalog.ts')} and @acme/charts would both be served at /catalogs/charts/v1/catalog.json. Give one of them another id`);
    expect(existsSync(own.dist)).toBe(false);
    const two = installed('own.example/own', 'charts', 'plots');
    await expect(two.built).rejects.toThrow('@acme/charts and @acme/plots would both be served at /catalogs/charts/v1/catalog.json. Give one of them another id');
    expect(existsSync(two.dist)).toBe(false);
    // The same id is the same catalog, and the application's own goes before the package's.
    const same = installed('charts.example', 'charts');
    expect(Object.keys((await same.built).manifest.catalogs!)).toEqual([at('charts.example'), BASIC]);
    expect(JSON.parse(readFileSync(join(same.dist, 'catalogs/charts/v1/catalog.json'), 'utf8'))).toMatchObject({ title: 'Notes' });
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

/** Runs the build where the application is, as `tsx build.ts` does. */
async function from<T>(folder: string, run: () => Promise<T>): Promise<T> {
  const before = process.cwd();
  process.chdir(folder);
  try {
    return await run();
  } finally {
    process.chdir(before);
  }
}

/** An application whose page draws with `@getforma/a2ui/basic` and that declares no catalog. */
function plainApplication() {
  const { root, dist, write, read, config } = application();
  rmSync(join(root, 'catalogs'), { recursive: true });
  return { root, dist, write, read, config: { ...config, catalogs: [BASIC_CATALOG] } };
}

describe('the standard catalog by its name', () => {
  it('gives an application with no catalog of its own the views and the notes of the Basic Catalog, and writes nothing else', async () => {
    const { root, dist, write, config } = plainApplication();
    write('node_modules/@getforma/a2ui/dist/views/Divider.ir', RELEASED);
    const beside = (): string[] => Object.keys(snapshot(root)).filter(file => !file.startsWith('dist'));
    const before = beside();
    const { manifest } = await from(root, () => build(config));

    expect(Object.keys(manifest.catalogs!)).toEqual([BASIC]);
    const { views, server } = manifest.catalogs![BASIC]!;
    expect(Object.keys(views)).toHaveLength(18);
    expect(server).toEqual(JSON.parse(readFileSync(join(A2UI, 'src/generated/basic-server.json'), 'utf8')));
    for (const [name, file] of Object.entries(views)) {
      const bytes = readFileSync(join(dist, file));
      expect(file).toBe(`${name}.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.ir`);
      expect(manifest.assets[file]).toEqual({ immutable: true, integrity: digest(bytes) });
    }
    expect(readFileSync(join(dist, views.Divider!))).toEqual(RELEASED);
    // No document is served, and nothing is written beside the application's files.
    expect(Object.keys(manifest.assets).filter(file => file.endsWith('.json'))).toEqual([]);
    expect(existsSync(join(dist, 'catalogs'))).toBe(false);
    expect(beside()).toEqual(before);
  });

  it('changes nothing beside a catalog of the application, which brings the Basic Catalog already', async () => {
    const { root, dist, config } = application();
    await from(root, () => build(config));
    const alone = snapshot(dist);
    for (const catalogs of [[BASIC_CATALOG, ...config.catalogs!], [...config.catalogs!, BASIC_CATALOG, BASIC_CATALOG]]) {
      await from(root, () => build({ ...config, catalogs }));
      expect(snapshot(dist)).toEqual(alone);
    }
  });

  it('the standard catalog by its name does nothing in a build without ssr, and the build says so', async () => {
    const { root, dist, config } = plainApplication();
    const { manifest: without } = await from(root, () => build({ ...config, ssr: false, catalogs: [] }));
    const plain = snapshot(dist);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { manifest } = await from(root, () => build({ ...config, ssr: false }));
      expect(manifest.catalogs).toBeUndefined();
      expect(manifest).toEqual(without);
      expect(snapshot(dist)).toEqual(plain);
      expect(warn.mock.calls.flat().filter(line => String(line).includes(BASIC_CATALOG))).toEqual([
        `Warning: catalogs names '${BASIC_CATALOG}', which does nothing in a build without ssr: it brings the views of the Basic Catalog for a server that draws surfaces, and only a build with ssr writes for a server`,
      ]);
      // With ssr it says nothing, and an empty list is what it was: no member.
      warn.mockClear();
      expect((await from(root, () => build(config))).manifest.catalogs).toBeDefined();
      expect((await from(root, () => build({ ...config, catalogs: [] }))).manifest.catalogs).toBeUndefined();
      expect(warn.mock.calls.flat().filter(line => String(line).includes(BASIC_CATALOG))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('is no file to check or to write: the list is right with it, a tool that writes catalogs passes over it, and without the package the build says what to install', async () => {
    const { root, config } = application();
    const [file] = config.catalogs!;
    expect(catalogProblems([BASIC_CATALOG, file], () => false)).toEqual([]);
    expect(catalogProblems(['@getforma/a2ui/other'], () => false)).toEqual(["catalogs names '@getforma/a2ui/other', which is not a file"]);
    const runs = await runCatalogs([BASIC_CATALOG, file!]);
    expect(runs.map(run => run.file)).toEqual([realpathSync(file!)]);
    expect(await runCatalogs([BASIC_CATALOG])).toEqual([]);

    const bare = plainApplication();
    rmSync(join(bare.root, 'node_modules/@getforma/a2ui'), { recursive: true });
    await expect(from(bare.root, () => build(bare.config))).rejects.toThrow(`BUILD-809 catalogs needs @getforma/a2ui, and none that can give a server the views of the Basic Catalog is found from the folder of the build. Install @getforma/a2ui in the application that has the catalog, or take '${BASIC_CATALOG}' out of catalogs`);
    expect(existsSync(join(root, 'dist'))).toBe(false);
  });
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

/**
 * The catalog "Forma Data" as the Rust tests of the first HTML load it (crates/forma-a2ui/tests/ssr/data.rs): what this
 * build writes for an application that names the package `@getforma/a2ui-data` and has no catalog of its own.
 */
it('the views and the document of Forma Data that the Rust tests load are the ones that this build writes for the package', async () => {
  const committed = resolve(__dirname, '../../../crates/forma-a2ui/tests/fixtures/data-catalog');
  const { root, dist, config } = plainApplication();
  cpSync(installedData, join(root, 'node_modules/@getforma/a2ui-data'), { recursive: true });
  const { manifest } = await from(root, () => build({ ...config, catalogs: ['@getforma/a2ui-data'] }));
  const { catalogId: id } = JSON.parse(readFileSync(join(DATA, 'src/generated/catalog.json'), 'utf8')) as { catalogId: string };
  expect(Object.keys(manifest.catalogs!)).toEqual([id, BASIC]);
  const { views, server } = manifest.catalogs![id]!;
  expect(Object.keys(views)).toEqual(['Figure', 'Table']);
  const document = 'a2ui/catalogs/data/v1/catalog.json';
  expect(readFileSync(join(dist, document), 'utf8')).toBe(readFileSync(join(DATA, 'src/generated/catalog.json'), 'utf8'));
  if (process.env.FORMA_WRITE_FIXTURE === '1') {
    rmSync(committed, { recursive: true, force: true });
    mkdirSync(committed, { recursive: true });
    for (const file of Object.values(views)) cpSync(join(dist, file), join(committed, file));
    writeFileSync(join(committed, 'manifest.json'), `${JSON.stringify({ catalogs: { [id]: { views, server } } }, null, 2)}\n`);
  }
  const holds = (listed: { views: Record<string, string>; server: unknown }, from_: string) =>
    ({ server: listed.server, views: Object.entries(listed.views).map(([name, file]) => [name, compiler.dumpFmir(readFileSync(join(from_, file))).split('\n').slice(1)]) });
  const kept = (JSON.parse(readFileSync(join(committed, 'manifest.json'), 'utf8')) as AssetManifest).catalogs![id]!;
  expect(holds(kept, committed), 'write it again with FORMA_WRITE_FIXTURE=1').toEqual(holds({ views, server }, dist));
  expect(readdirSync(committed).sort()).toEqual([...Object.values(kept.views), 'manifest.json'].sort());
});

/**
 * The page that the Rust tests of `forma-a2ui`'s helper render (crates/forma-a2ui/tests/server.rs): a page with a place
 * for a surface, in an application with no catalog of its own. Held to this build as the fixture above is.
 */
it('the page with a place that the Rust tests render is the one that this build writes', async () => {
  const committed = resolve(__dirname, '../../../crates/forma-a2ui/tests/fixtures/served-page');
  const { root, dist, write, config } = plainApplication();
  write('src/orders.ts', "import { mount } from '@getforma/core';\nimport { OrdersPage } from './OrdersPage';\nmount(() => OrdersPage(), '#app');\n");
  write('src/OrdersPage.ts', "import { h } from '@getforma/core';\nexport function OrdersPage() { return h('main', null, h('h1', null, 'Orders'), h('div', { 'data-forma-place': 'orders' })); }\n");
  await from(root, () => build({ ...config, app: 'shop', entryPoints: [{ entry: join(root, 'src/orders.ts'), outfile: 'orders.js' }], routes: { '/orders': { js: ['orders'], css: [] } } }));
  const files = (from_: string): string[] => Object.keys(snapshot(from_)).filter(file => /(?:\.ir|^manifest\.json)$/.test(file));
  if (process.env.FORMA_WRITE_FIXTURE === '1') {
    rmSync(committed, { recursive: true, force: true });
    for (const file of files(dist)) cpSync(join(dist, file), join(committed, file));
  }
  const holds = (from_: string) => {
    const { catalogs, routes } = JSON.parse(readFileSync(join(from_, 'manifest.json'), 'utf8')) as AssetManifest;
    const dump = (file: string): string[] => compiler.dumpFmir(readFileSync(join(from_, file))).split('\n').slice(1);
    return {
      routes: Object.entries(routes).map(([route, { js, ir }]) => ({ route, js, page: dump(ir!) })),
      catalogs: Object.entries(catalogs!).map(([id, { views, server }]) => ({ id, server, views: Object.entries(views).map(([name, file]) => [name, dump(file)]) })),
    };
  };
  expect(holds(committed), 'write it again with FORMA_WRITE_FIXTURE=1').toEqual(holds(dist));
  expect(files(committed)).toHaveLength(20);
  expect(holds(dist).routes.map(({ route, js }) => ({ route, js }))).toEqual([{ route: '/orders', js: [] }]);
  expect(holds(dist).catalogs.map(({ id }) => id)).toEqual([BASIC]);
});

it('says once that a page with a place for a surface has no script, and is silent when it has one', async () => {
  const { root, dist, write, config } = plainApplication();
  write('src/orders.ts', "import { mount } from '@getforma/core';\nimport { OrdersPage } from './OrdersPage';\nmount(() => OrdersPage(), '#app');\n");
  write('src/OrdersPage.ts', "import { h } from '@getforma/core';\nexport function OrdersPage() { return h('main', null, h('div', { 'data-forma-place': 'orders' })); }\n");
  // A page that writes about the attribute has no place.
  write('src/HomePage.ts', "import { h } from '@getforma/core';\nexport function HomePage() { return h('main', { title: 'data-forma-place' }, h('code', null, 'data-forma-place')); }\n");
  write('src/assistant.ts', "document.title = 'live';\n");
  const entry = (name: string, ssr = true) => ({ entry: join(root, `src/${name}.ts`), outfile: `${name}.js`, ...(ssr ? {} : { ssr }) });
  const orders = (...js: string[]): BuildConfig => ({ ...config, app: 'shop',
    entryPoints: [entry('home'), entry('orders'), entry('assistant', false)],
    routes: { '/': { js: ['home'], css: [] }, '/orders': { js: ['orders', ...js], css: [] } } });
  const said = "/orders has a place for a surface (data-forma-place) and no script, so a surface there is shown and never becomes live. Name the page's script after its entry, js: ['orders', 'its-script'], as an entry with ssr: false";
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const about = (lines: unknown[]) => lines.filter(line => String(line).includes('data-forma-place'));
  try {
    const { warnings, manifest } = await from(root, () => build(orders()));
    expect(about(warnings)).toEqual([said]);
    expect(about(warn.mock.calls.flat())).toEqual([`   Warning: ${said}`]);
    expect(manifest.routes['/orders'].js).toEqual([]);
    warn.mockClear();
    const live = await from(root, () => build(orders('assistant')));
    expect([about(live.warnings), about(warn.mock.calls.flat())]).toEqual([[], []]);
    expect(live.manifest.routes['/orders'].js).toEqual([live.manifest.aliases['assistant.js']]);
    // A build without the views of a catalog has no server that draws a surface.
    expect(about((await from(root, () => build({ ...orders(), catalogs: undefined }))).warnings)).toEqual([]);
  } finally { warn.mockRestore(); }
  await watching(orders(), async watcher => {
    await watcher.ready();
    await vi.waitFor(() => expect(watcher.output().split(said)).toHaveLength(2));
  }, root);
  expect(existsSync(dist)).toBe(true);
}, 60_000);
