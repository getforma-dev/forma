/**
 * The A2UI catalogs an application names in build.ts (FORMA-500): written before the bundles and again on each save,
 * refused with the place in the author's file, and served at the address each id names.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { build as bundle } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runCatalogs } from '../src/catalogs';
import { buildInChild } from './helpers/child-build';
import { build } from './helpers/named-build';
import { watching } from './helpers/watch';
import { bundleBuildRunner } from './helpers/runner';
import type { AssetManifest, BuildConfig } from '../src/types';

const A2UI = resolve(__dirname, '../../a2ui');
const temporary: string[] = [];
const folder = (): string => { const made = realpathSync(mkdtempSync(join(tmpdir(), 'forma-catalogs-'))); temporary.push(made); return made; };
const remove = (paths: string[]): void => { for (const path of paths) rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); };

/** The real `@getforma/a2ui`, its two build-time entries bundled from source, and what a generated page calls. */
let installed = '';
let scratch = '';
beforeAll(async () => {
  [installed, scratch] = [folder(), folder()];
  temporary.length = 0;
  const { name, version, type, exports } = JSON.parse(readFileSync(join(A2UI, 'package.json'), 'utf8')) as Record<string, unknown>;
  mkdirSync(join(installed, 'dist'));
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ name, version, type, exports }));
  writeFileSync(join(installed, 'dist/index.js'), 'export const createCatalog = parts => parts; export const componentParts = parts => parts; export const extendSchema = (id, rows) => rows;');
  await bundle({ entryPoints: { build: join(A2UI, 'src/build/index.ts'), define: join(A2UI, 'src/define.ts') }, outdir: join(installed, 'dist'), bundle: true, splitting: true, format: 'esm', platform: 'node', logLevel: 'warning' });
  await bundleBuildRunner(join(scratch, `build-runner-${process.pid}.mjs`));
});
afterAll(() => remove([installed, scratch]));
afterEach(() => remove(temporary.splice(0)));

const ID = 'https://example.com/catalogs/notes/v1/catalog.json';
const SERVED = 'catalogs/notes/v1/catalog.json';
const CATALOG = `import { defineCatalog, defineComponent, bound, string, type DeclaredComponent } from '@getforma/a2ui/define';

const Note: DeclaredComponent = defineComponent({
  description: 'A note.',
  props: { text: [bound(string), 'The words of the note.'] },
});

export default defineCatalog({ catalogId: '${ID}', title: 'Notes', description: 'Notes.', components: { Note } });
`;

function application() {
  const root = folder(), dist = join(root, 'dist');
  const write = (file: string, text: string): void => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), text); };
  const read = (file: string): string => readFileSync(join(root, file), 'utf8');
  const edit = (file: string, from: string, to: string): void => { expect(read(file)).toContain(from); write(file, read(file).replace(from, () => to)); };
  write('package.json', '{"type":"module"}');
  cpSync(installed, join(root, 'node_modules/@getforma/a2ui'), { recursive: true });
  write('catalogs/notes/catalog.ts', CATALOG);
  write('catalogs/notes/Note.ts', 'export const Note = (props) => [props.text];\n');
  write('src/notes.ts', 'import { catalog } from "../catalogs/notes/generated/page"; globalThis.catalog = catalog;');
  write('src/home.ts', 'globalThis.home = "HOME_PAGE";');
  /** Paths from the application's folder, as build.ts has them: for a build that runs there. */
  const config: BuildConfig = {
    outputDir: 'dist', catalogs: ['catalogs/notes/catalog.ts'],
    entryPoints: [{ entry: 'src/home.ts', outfile: 'home.js' }, { entry: 'src/notes.ts', outfile: 'notes.js' }],
    routes: { '/': { js: ['home'], css: [] }, '/notes': { js: ['notes'], css: [] } },
  };
  /** The same with full paths. */
  const here: BuildConfig = {
    ...config, outputDir: dist, catalogs: config.catalogs!.map(file => join(root, file)),
    entryPoints: config.entryPoints.map(entry => ({ ...entry, entry: join(root, entry.entry) })),
  };
  const child = (extra: Partial<BuildConfig> = {}) => buildInChild({ ...config, ...extra }, root, scratch);
  return { root, dist, write, read, edit, config, here, child };
}

const integrity = (text: string): string => `sha384-${createHash('sha384').update(text).digest('base64')}`;
/** Every file under a folder with its bytes. */
const snapshot = (root: string): Record<string, string> => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort().map(file => [file.slice(root.length + 1).replaceAll('\\', '/'), readFileSync(file).toString('base64')]));

describe('catalogs', () => {
  it('an unchanged catalog is byte-identical and a changed one is rewritten', async () => {
    const { root, dist, read, edit, here } = application();
    const first = await build(here);
    const files = snapshot(join(root, 'catalogs'));
    expect(Object.keys(files)).toEqual(['notes/Note.ts', 'notes/catalog.ts', ...['catalog.json', 'instructions.md', 'page.ts', 'server.json', 'types.ts'].map(file => `notes/generated/${file}`)]);
    const output = snapshot(dist);
    await build(here);
    expect(snapshot(join(root, 'catalogs'))).toEqual(files);
    expect(snapshot(dist)).toEqual(output);

    edit('catalogs/notes/catalog.ts', "text: [bound(string), 'The words of the note.']", "text: [bound(string), 'The words of the note.'], tone: [string, 'How it sounds.']");
    const second = await build(here);
    expect(JSON.parse(read('catalogs/notes/generated/catalog.json')).components.Note.properties.tone).toEqual({ type: 'string', description: 'How it sounds.' });
    expect(read(`dist/${SERVED}`)).toBe(read('catalogs/notes/generated/catalog.json'));
    // The page was bundled after the catalog was written, so it has the new setting in the same build.
    expect(read(`dist/${second.manifest.aliases['notes.js']}`)).toContain('tone');
    expect(read('dist/manifest.json')).not.toBe(Buffer.from(output['manifest.json']!, 'base64').toString());
    expect(first.manifest.build).not.toBe(second.manifest.build);
  });

  it('the document is served at the address its id names, through the manifest', async () => {
    const { read, edit, write, here } = application();
    const first = await build(here);
    const text = read(`dist/${SERVED}`);
    expect(JSON.parse(text).catalogId).toBe(ID);
    // It may still change until it is published, so a browser asks again.
    expect(first.manifest.assets[SERVED]).toEqual({ immutable: false, integrity: integrity(text) });
    expect((JSON.parse(read('dist/manifest.json')) as AssetManifest).assets[SERVED]).toEqual(first.manifest.assets[SERVED]);

    // A better sentence changes no script, but it is another deployment.
    edit('catalogs/notes/catalog.ts', 'The words of the note.', 'The text of the note.');
    write('src/notes.ts', 'globalThis.none = 1;');
    const other = await build(here);
    edit('catalogs/notes/catalog.ts', 'The text of the note.', 'What the note says.');
    expect((await build(here)).manifest.build).not.toBe(other.manifest.build);

    // Released, then changed under a new id: the address of the older one still leads to it.
    const released = read(`dist/${SERVED}`);
    write('catalogs/notes/published/v1.json', released);
    edit('catalogs/notes/catalog.ts', '/v1/', '/v2/');
    const { manifest } = await build(here);
    expect(Object.keys(manifest.assets).filter(file => file.includes('/'))).toEqual([SERVED, SERVED.replace('v1', 'v2')]);
    expect(read(`dist/${SERVED}`)).toBe(released);
    expect(JSON.parse(read(`dist/${SERVED.replace('v1', 'v2')}`)).catalogId).toBe(ID.replace('v1', 'v2'));
  });

  it('a tool runs the catalogs without a build: what check would write, each refusal with its place and code, and no catalog held up by another', async () => {
    const { root, edit, write } = application();
    const [notes, memos] = ['notes', 'memos'].map(name => join(root, `catalogs/${name}/catalog.ts`)) as [string, string];
    write('catalogs/memos/catalog.ts', CATALOG.replace('/notes/', '/memos/'));
    write('catalogs/memos/Note.ts', 'export const Note = (props) => [props.text];\n');
    const files = ['catalog.json', 'types.ts', 'page.ts', 'server.json', 'instructions.md'].map(file => `generated/${file}`);
    expect(await runCatalogs([notes, memos], { check: true })).toEqual([notes, memos].map(file => ({ file, changed: files, findings: [] })));
    expect(existsSync(join(root, 'catalogs/notes/generated'))).toBe(false);
    expect(await runCatalogs([notes])).toEqual([{ file: notes, changed: files, findings: [] }]);
    expect(await runCatalogs([notes], { check: true })).toEqual([{ file: notes, changed: [], findings: [] }]);

    cpSync(join(root, 'catalogs/notes/generated/catalog.json'), join(root, 'catalogs/notes/published/v1.json'));
    edit('catalogs/notes/catalog.ts', 'The words of the note.', 'The text of the note.');
    const [refused, written] = await runCatalogs([notes, memos]);
    expect(refused).toEqual({ file: notes, changed: [], findings: [{ file: notes, line: 8, column: 16, code: 'FORMA_E_CATALOG_PUBLISHED', message: expect.stringContaining('is published, and a published catalog never changes') as string }] });
    expect(written).toEqual({ file: memos, changed: files, findings: [] });
  });

  it('a build without catalogs has nothing of them', async () => {
    const { root, here, dist } = application();
    const plain = { ...here, entryPoints: [here.entryPoints[0]!], routes: { '/': here.routes['/']! } };
    const { catalogs: _, ...without } = plain;
    await build(without);
    const output = snapshot(dist);
    expect(existsSync(join(root, 'catalogs/notes/generated'))).toBe(false);
    expect(Object.keys(output).filter(file => file.includes('/'))).toEqual([]);
    await build({ ...without, catalogs: [] });
    expect(snapshot(dist)).toEqual(output);
    // The control: with one, the output differs.
    await build(plain);
    expect(snapshot(dist)).not.toEqual(output);
  });

  it('a refused catalog fails the build at its line and column, before anything is bundled', async () => {
    const { root, read, write, edit, child } = application();
    await child();
    const before = snapshot(join(root, 'dist'));
    const says = async (text: string): Promise<string> => {
      write('catalogs/notes/catalog.ts', text);
      const { message = 'no error' } = await child();
      expect(snapshot(join(root, 'dist'))).toEqual(before);
      return message.replace('@getforma/build: the catalog was not written:\n', '');
    };
    const line = (text: string, part: string): string => { const head = text.slice(0, text.indexOf(part)).split('\n'); return `${head.length}:${head.at(-1)!.length + 1}`; };
    const at = 'catalogs/notes/catalog.ts';

    // The generator's refusal, at the call that was wrong. The type arguments above it move every line of the bundle.
    const badParent = CATALOG.replace("description: 'A note.',", "description: 'A note.', allowedParents: ['Colum'],");
    expect(await says(badParent)).toBe(`${at}:${line(badParent, 'defineComponent({')}  Note: allowedParents names "Colum", which is not a component of this catalog or of the Basic Catalog`);
    const badAddress = CATALOG.replace(ID, 'notes/v1');
    expect(await says(badAddress)).toBe(`${at}:${line(badAddress, 'defineCatalog({')}  "notes/v1" is not an address the catalog can be served at. Use http or https, a folder and a file name that ends in .json, such as "https://example.com/catalogs/reports/v1/catalog.json"`);
    // An error of the author's own code, and one that the bundler finds.
    const thrown = CATALOG.replace('const Note', 'const missing: string = (undefined as unknown as { a: string }).a;\nconst Note');
    expect(await says(thrown)).toBe(`${at}:${line(thrown, 'a;\n')}  Cannot read properties of undefined (reading 'a')`);
    const syntax = CATALOG.replace('props: {', 'props: {{');
    expect(await says(syntax)).toBe(`${at}:${line(syntax, '{ text')}  Expected identifier but found "{"`);
    expect(await says('export const a = 1;\n')).toBe(`${at}  has no catalog as its default export. End it with "export default defineCatalog({ ... })"`);

    write('catalogs/notes/catalog.ts', CATALOG);
    write('catalogs/notes/published/v1.json', read('catalogs/notes/generated/catalog.json'));
    edit('catalogs/notes/catalog.ts', 'The words of the note.', 'The text of the note.');
    expect(await says(read('catalogs/notes/catalog.ts'))).toContain(`"${ID}" is published, and a published catalog never changes`);
  }, 60_000);

  it('an application without @getforma/a2ui is told to install it, and only when it names a catalog', async () => {
    const { root, child } = application();
    rmSync(join(root, 'node_modules/@getforma/a2ui'), { recursive: true });
    const { message } = await child();
    expect(message).toBe('BUILD-809 catalogs needs @getforma/a2ui, and none that can write a catalog is found from catalogs/notes/catalog.ts. Install @getforma/a2ui in the application that has the catalog, or take the catalog out of catalogs');
    expect(existsSync(join(root, 'dist'))).toBe(false);
    const { manifest } = await child({ catalogs: [], entryPoints: [{ entry: 'src/home.ts', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } } });
    expect(Object.keys(manifest!.routes)).toEqual(['/']);
  });

  it('a configuration that cannot be right is refused before anything is written', async () => {
    const { root, dist, write, read, here } = application();
    const refused = (catalogs: unknown) => expect(build({ ...here, catalogs: catalogs as string[] })).rejects;
    const [own] = here.catalogs!;
    await refused(own).toThrow('catalogs must be a list of paths, one for each catalog.ts');
    await refused([join(root, 'none.ts')]).toThrow("none.ts', which is not a file");
    await refused([own, own]).toThrow('beside another catalog: each needs a folder of its own');
    write('dist/catalog.ts', CATALOG);
    await refused([join(root, 'dist/catalog.ts')]).toThrow('which is inside outputDir');
    rmSync(dist, { recursive: true });
    expect(existsSync(join(root, 'catalogs/notes/generated'))).toBe(false);
    // Found once both are written: they would be one file in the output.
    write('catalogs/copy/catalog.ts', read('catalogs/notes/catalog.ts'));
    write('catalogs/copy/Note.ts', read('catalogs/notes/Note.ts'));
    await refused([own, join(root, 'catalogs/copy/catalog.ts')]).toThrow(`would both be served at /${SERVED}. Give one of them another id`);
    expect(existsSync(dist)).toBe(false);
  });

  it('watch mode writes a catalog again on each save, and a broken one leaves the last good files in use', async () => {
    const { root, read, edit, here } = application();
    await watching(here, async watcher => {
      await watcher.ready();
      const page = (): string => read(`dist/${watcher.manifest().aliases['notes.js']}`);
      const saved = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 50 });
      expect(page()).not.toContain('tone');

      edit('catalogs/notes/catalog.ts', "'The words of the note.']", "'The words of the note.'], tone: [string, 'How it sounds.']");
      await saved(() => {
        expect(page()).toContain('tone');
        expect(read(`dist/${SERVED}`)).toContain('How it sounds.');
        expect(watcher.manifest().assets[SERVED].integrity).toBe(integrity(read(`dist/${SERVED}`)));
      });

      const good = read(`dist/${SERVED}`);
      edit('catalogs/notes/catalog.ts', "[string, 'How it sounds.']", "[string, '']");
      await saved(() => expect(watcher.output()).toMatch(/catalog\.ts:3:\d+ {2}"tone" has no sentence for the model\n {3}The files written last stay in use until this is fixed\./));
      expect(read(`dist/${SERVED}`)).toBe(good);

      edit('catalogs/notes/catalog.ts', "[string, '']", "[string, 'Its tone.']");
      await saved(() => {
        expect(read(`dist/${SERVED}`)).toContain('Its tone.');
        expect(watcher.manifest().assets[SERVED].integrity).toBe(integrity(read(`dist/${SERVED}`)));
      });

      // A handler added to a view is part of the page's file.
      edit('catalogs/notes/Note.ts', 'export const Note', 'export const on = { click() {} };\nexport const Note');
      await saved(() => expect(read('catalogs/notes/generated/page.ts')).toContain('on: noteOn'));
    }, root);
  }, 60_000);

  it('watch mode follows a catalog that no page imports, in the output and in the manifest', async () => {
    const { root, read, edit, here } = application();
    const { '/': home } = here.routes;
    await watching({ ...here, entryPoints: [here.entryPoints[0]!], routes: { '/': home! } }, async watcher => {
      await watcher.ready();
      const recorded = (): string => watcher.manifest().assets[SERVED].integrity;
      expect(recorded()).toBe(integrity(read(`dist/${SERVED}`)));
      edit('catalogs/notes/catalog.ts', 'The words of the note.', 'What the note says.');
      await vi.waitFor(() => {
        expect(read(`dist/${SERVED}`)).toContain('What the note says.');
        expect(recorded()).toBe(integrity(read(`dist/${SERVED}`)));
      }, { timeout: 10_000, interval: 50 });
    }, root);
  }, 60_000);
});

it('a surface route over its allowance fails and is named', async () => {
  const { root, dist, write, here } = application();
  const letters = Array.from({ length: 120_000 }, (_, index) => createHash('md5').update(String(index)).digest('base64')[0]).join('');
  write('node_modules/@getforma/a2ui/dist/index.js', `export * from './large.js'; ${readFileSync(join(installed, 'dist/index.js'), 'utf8')}`);
  write('node_modules/@getforma/a2ui/dist/large.js', `export const LARGE = ${JSON.stringify(letters)};`);
  write('src/notes.ts', 'import { LARGE } from "@getforma/a2ui"; import { catalog } from "../catalogs/notes/generated/page"; globalThis.catalog = [catalog, LARGE];');
  await expect(build(here)).rejects.toThrow(/BUILD-819 a route is over its size ceiling .*: \/notes \(whole-page mount\) agent UI code [\d,]+ B against 68,500 B \(notes\.[0-9a-f]+\.js\), the largest parts \(estimated\) @getforma\/a2ui\/dist\/large\.js [\d,]{5,} B, @getforma\/a2ui\/dist\/index\.js \d+ B\. /);
  expect(existsSync(dist)).toBe(false);
  expect(existsSync(join(root, 'dist.size-report.json'))).toBe(true);
});
