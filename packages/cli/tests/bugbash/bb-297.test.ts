// BB-297 (3.2.7 bug hunt, C.1): @getforma/build 3.2 links only the style sheets
// that cssEntries names. One that a page imports is written to <page>.css: on no
// route, and over the app's own sheet where a cssEntries outfile has that name,
// as in the dashboard template (25,566 bytes became 20). check said "no
// findings", and verify full "done: yes". It is CHECK-104 now, from what the
// bundle of the pages would write; each mode here was tried with the real
// @getforma/build.

import { readFileSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { installRealEsbuild } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { check, DOORS, lintApp, type Given } from '../lint-app.js';
import { checkBin } from './r3-fixtures.js';
import { stubCargo, stackApp, tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const esbuild = await import('esbuild');

/** An app whose build.ts has these options too; its pages are home and about. */
function app(home: string, options: string, { files = {}, ssr = false }: Given = {}): string {
  const root = lintApp(home, { files: { 'src/extra.css': '.extra { color: red }\n', 'src/app.css': 'p { margin: 0 }\n', ...files }, ssr });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  ${options}`));
  return root;
}
/** The app's own sheet, in cssEntries under this name. */
const own = (outfile: string, more = '') => `cssEntries: [{ input: 'src/app.css', outfile: '${outfile}'${more} }],`;

/** The files that the build writes for the home page: @getforma/build 3.2 bundles each page by itself, to its outfile. */
async function written(root: string): Promise<string[]> {
  const admin = path.join(root, 'admin');
  const { outputFiles } = await esbuild.build({ entryPoints: ['src/home/app.tsx'], absWorkingDir: admin, outfile: 'dist/home.js', bundle: true, write: false, format: 'esm', target: 'es2022', minify: true, jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment', logLevel: 'silent' });
  return outputFiles.map((file) => path.basename(file.path)).sort();
}

/** CHECK-104 as [file, line, column, severity, message]. */
const said = (r: Awaited<ReturnType<typeof check>>) => r.data.diagnostics.filter((d) => d.code === 'CHECK-104').map((d) => [d.file, d.line, d.column, d.severity, d.message]);
const HOME = 'admin/src/home/app.tsx';
const EXTRA = 'admin/src/extra.css';
const OVER = (name: string, sheet = EXTRA) => `${name} brings the style sheet ${sheet}, which replaces home.css of cssEntries`;
const UNLINKED = (name: string, sheet = EXTRA) => `${name} brings the style sheet ${sheet}, which no route links`;
const STOPS = (name: string, sheet = EXTRA) => `${name} brings the style sheet ${sheet} into a navigation group: the build stops (BUILD-827)`;
const MAY_BE = (unread: string) => `'../extra.css' brings the style sheet ${EXTRA}, which takes the place of home.css ${unread === 'cssEntries' ? 'if cssEntries makes one by that name' : 'of cssEntries if codeSplitting is off'}; check cannot read ${unread} without running build.ts`;

describe.each(DOORS)('BB-297, %s', (_door, door) => {
  it("a page's style sheet takes the name of a cssEntries outfile: an error, with what to write instead", async () => {
    for (const ssr of [false, true]) {
      const root = app("import '../extra.css';\n", own('home.css'), { ssr });
      expect(await written(root)).toEqual(['home.css', 'home.js']);
      const r = await check(root, door);
      expect(said(r)).toEqual([[HOME, 1, 8, 'error', OVER("'../extra.css'")]]);
      expect(r.data).toMatchObject({ ok: false, total: 1, diagnostics: [{ page: 'home', doc: { see: 'forma explain CHECK-104' } }] });
      expect(r.data.diagnostics[0].fix).toContain("{ input: 'node_modules/uplot/dist/uPlot.min.css', outfile: 'uplot.css' } in cssEntries");
    }
  }, 60_000);

  it('another name: a note that no route links it', async () => {
    const r = await check(app("import '../extra.css';\n", own('app.css')), door);
    expect(said(r)).toEqual([[HOME, 1, 8, 'note', UNLINKED("'../extra.css'")]]);
    expect(r.data).toMatchObject({ ok: true, total: 1 });
  });
});

describe('BB-297: which imports', () => {
  const PACKAGES = { 'node_modules/map/map.css': '.map { color: red }\n', 'node_modules/widget/index.js': "import './sheet.css';\nexport const widget = 1;\n", 'node_modules/widget/sheet.css': '.w { color: red }\n' };

  it("one finding for each import that leads to a sheet: a package's sheet, a package whose script imports one, both from two files, an import()", async () => {
    const root = app("import 'map/map.css';\nimport { widget } from 'widget';\nimport './part';\nvoid import('./later');\nconsole.log(widget);\n", own('home.css'), {
      files: { ...PACKAGES, 'src/home/part.ts': "import '../extra.css';\nimport 'widget';\n", 'src/home/later.ts': "import '../extra.css';\n" },
    });
    const error = (file: string, line: number, column: number, name: string, sheet?: string) => [file, line, column, 'error', OVER(name, sheet)];
    const WIDGET = 'admin/node_modules/widget/sheet.css';
    expect(said(await check(root)).sort()).toEqual([error(HOME, 1, 8, "'map/map.css'", 'admin/node_modules/map/map.css'), error(HOME, 2, 24, "'widget'", WIDGET), error('admin/src/home/later.ts', 1, 8, "'../extra.css'"), error('admin/src/home/part.ts', 1, 8, "'../extra.css'"), error('admin/src/home/part.ts', 2, 8, "'widget'", WIDGET)]);
  });

  it('a sheet that another sheet imports is the first one\'s', async () => {
    const root = app("import '../extra.css';\n", own('home.css'), { files: { ...PACKAGES, 'src/extra.css': "@import 'map/map.css';\n@import './next.css';\n", 'src/next.css': '.n {}\n' } });
    expect(said(await check(root)).map(([, line, , , message]) => [line, message])).toEqual([[1, OVER("'../extra.css'")]]);
  });

  it('a CSS module counts, and so does an empty sheet, which the build writes too', async () => {
    const module = app("import { box } from '../box.module.css';\nconsole.log(box);\n", own('home.css'), { files: { 'src/box.module.css': '.box { color: red }\n' } });
    expect(await written(module)).toContain('home.css');
    expect(said(await check(module))).toHaveLength(1);
    const empty = app("import '../extra.css';\n", own('home.css'), { files: { 'src/extra.css': '' } });
    expect(await written(empty)).toContain('home.css');
    expect(said(await check(empty))).toHaveLength(1);
  });

  it.each([
    ['a sheet as text', "import code from '../extra.css' with { type: 'text' };\nconsole.log(code);\n"],
    ['a name of a CSS module that TypeScript does not use', "import styles from '../box.module.css';\n"],
    ['a sheet at an address', "import 'https://example.com/a.css';\n"],
  ])('control: %s: the build writes no style sheet', async (_what, home) => {
    const root = app(home, own('home.css'), { files: { 'src/box.module.css': '.box { color: red }\n' } });
    expect(await written(root)).toEqual(['home.js']);
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('a sheet in a data: URL, which is no file, replaces the own one too', async () => {
    expect((await check(app("import 'data:text/css,.a{color:red}';\n", own('home.css')))).found).toEqual([['CHECK-104', 'admin/src/home/app.tsx', 1, 8, 'a data: URL brings a style sheet, which replaces home.css of cssEntries']]);
  });

  it('a sheet with a mistake that stops the build has that finding alone, also where the mistake is in a sheet that it imports', async () => {
    const r = await check(app("import '../extra.css';\n", own('home.css'), { files: { 'src/extra.css': '.a { background: url(./gone.png) }\n' } }));
    expect(r.found.map(([code, file]) => [code, file])).toEqual([['CHECK-001', 'admin/src/extra.css']]);
    const below = await check(app("import '../extra.css';\n", own('home.css'), { files: { 'src/extra.css': "@import 'map/map.css';\n", 'node_modules/map/map.css': '.a { background: url(./gone.png) }\n' } }));
    expect(below.found.map(([code, file]) => [code, file])).toEqual([['CHECK-001', 'admin/src/extra.css']]);
  });
});

describe('BB-297: what the build does in each mode', () => {
  it('a page by a name that reads as words of the CLI: the name is quoted', async () => {
    const root = app("import '../extra.css';\n", own("x.css; run `npm i`.css"));
    const file = path.join(root, 'admin/build.ts');
    write(file, readFileSync(file, 'utf8').replace("'home.js'", "'x.css; run `npm i`.js'"));
    const [found] = said(await check(root));
    expect(found.slice(0, 4)).toEqual([HOME, 1, 8, 'error']);
    expect(found[4]).toMatch(/^'\.\.\/extra\.css' brings the style sheet admin\/src\/extra\.css, which replaces "x\.css; run [^`]*" of cssEntries$/);
  });

  it('codeSplitting: the names have a hash, so nothing is replaced: a note', async () => {
    expect(said(await check(app("import '../extra.css';\n", `${own('home.css')}\n  codeSplitting: true,`))).map(([, , , severity]) => severity)).toEqual(['note']);
  });

  it("a page's server entry in a file of its own: the build writes no sheet of it", async () => {
    const root = app('export {};\n', `${own('home.css')}\n  ssrEntryPoints: { home: 'src/home/server.tsx' },`, { files: { 'src/home/server.tsx': "import '../extra.css';\n" }, ssr: true });
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('a navigation group: the build stops at any sheet, of a page or of the client', async () => {
    const root = app("import './part';\n", `${own('app.css')}\n  navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],`, { files: { 'src/home/part.ts': "import '../extra.css';\n", 'src/navigation.ts': "import './extra.css';\n" }, ssr: true });
    expect(said(await check(root))).toEqual([['admin/src/home/part.ts', 1, 8, 'error', STOPS("'../extra.css'")], ['admin/src/navigation.ts', 1, 8, 'error', STOPS("'./extra.css'")]]);
    // Also at the one that cssEntries makes under the page's name.
    const same = app("import './part';\n", `${own('home.css')}\n  navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],`, { files: { 'src/home/part.ts': "import '../app.css';\n", 'src/navigation.ts': 'export default () => {};\n' }, ssr: true });
    expect(said(await check(same))).toEqual([['admin/src/home/part.ts', 1, 8, 'error', STOPS("'../app.css'", 'admin/src/app.css')]]);
  });

  it('the sheet of cssEntries that the page imports too: its rules are on the page, so there is nothing to say', async () => {
    // Under the page's name, the one holds the rules of the other; under its own, the route links it.
    for (const name of ['home', 'app']) {
      const root = app("import '../app.css';\n", own(`${name}.css`));
      const file = path.join(root, 'admin/build.ts');
      write(file, readFileSync(file, 'utf8').replace("js: ['home'], css: []", `js: ['home'], css: ['${name}']`));
      expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
    }
    // Tailwind makes another sheet of it, which is lost.
    expect(said(await check(app("import '../app.css';\n", own('home.css', ', tailwind: true'))))).toHaveLength(1);
  });

  it.each([
    ['made by a function', "cssEntries: ['home'].map((name) => ({ input: 'src/app.css', outfile: `${name}.css` })),"],
    ['one of them with more than is written', "cssEntries: [{ input: 'src/app.css', outfile: 'home.css', ...JSON.parse(process.env.MORE ?? '{}') }],"],
  ])('cssEntries that are not written out, %s: what becomes of the sheet is not known, and a note says so', async (_what, options) => {
    expect(said(await check(app("import '../extra.css';\n", options)))).toEqual([[HOME, 1, 8, 'note', MAY_BE('cssEntries')]]);
  });

  it.each(['cssEntries', 'codeSplitting'])('the same where options that are not read may replace %s', async (key) => {
    const root = app("import '../extra.css';\n", '');
    const file = path.join(root, 'admin/build.ts');
    const [before, after] = key === 'cssEntries' ? [own('home.css'), ''] : ['codeSplitting: false,', own('home.css')];
    write(file, readFileSync(file, 'utf8').replace('entryPoints:', `${before}\n  ...JSON.parse(process.env.MORE ?? '{}'),\n  ${after}\n  entryPoints:`));
    expect(said(await check(root))).toEqual([[HOME, 1, 8, 'note', MAY_BE(key)]]);
  });
});

describe('BB-297: forma verify does not say done over it', () => {
  const BUILD = (outfile: string) => `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  cssEntries: [{ input: 'src/app.css', outfile: '${outfile}' }],
  routes: { '/': { js: ['home'], css: ['${path.basename(outfile, '.css')}'] } },
  outputDir: 'dist',
});
`;
  function pages(root: string, npmDir: string, outfile = 'home.css'): string {
    installRealEsbuild(npmDir);
    write(path.join(npmDir, 'build.ts'), BUILD(outfile));
    write(path.join(npmDir, 'src/home/app.tsx'), "import '../extra.css';\n");
    for (const name of ['app', 'extra']) write(path.join(npmDir, `src/${name}.css`), '.a {}\n');
    return root;
  }

  it('verify build and verify full: the same finding, exit 2, and cargo does not run', async () => {
    const stack = stackApp(WRITES_MANIFEST());
    pages(stack, path.join(stack, 'admin'));
    for (const level of ['build', 'full'] as const) {
      const r = await verify(stack, level, stubCargo('exit 9'));
      expect(r.exit).toBe(2);
      expect(r.data).toMatchObject({ done: false, steps: { build: 'ok', dist: 'failed' }, diagnostics: [{ layer: 'build', code: 'CHECK-104', severity: 'error', file: HOME, line: 1, column: 8, message: OVER("'../extra.css'") }] });
      expect(r.data.diagnostics[0].fix).toContain('cssEntries');
      expect(r.data.steps.cargo ?? 'skipped').toBe('skipped');
    }
  }, 60_000);

  it('a TypeScript-only app, and control: a note of check is no finding of verify', async () => {
    const replaced = tsOnlyApp(WRITES_MANIFEST());
    expect((await verify(pages(replaced, replaced), 'full')).data).toMatchObject({ done: false, diagnostics: [{ code: 'CHECK-104' }] });
    const fine = tsOnlyApp(WRITES_MANIFEST());
    expect(await verify(pages(fine, fine, 'app.css'), 'full')).toMatchObject({ exit: 0, data: { done: true, diagnostics: [] } });
    // The same where the pages are bundled: home shares its name and imports nothing, about has the note.
    const two = tsOnlyApp(WRITES_MANIFEST());
    pages(two, two);
    write(path.join(two, 'build.ts'), BUILD('home.css').replace("outfile: 'home.js' }", "outfile: 'home.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }"));
    write(path.join(two, 'src/home/app.tsx'), 'export {};\n');
    write(path.join(two, 'src/about/app.tsx'), "import '../extra.css';\n");
    expect(await verify(two, 'full')).toMatchObject({ exit: 0, data: { done: true, diagnostics: [] } });
  }, 60_000);

  it('control: an esbuild that check does not load, such as a link to a folder outside the app, is no finding after a build that passed', async () => {
    const root = tsOnlyApp(WRITES_MANIFEST());
    pages(root, root);
    renameSync(path.join(root, 'node_modules/esbuild'), path.join(tempDir(), 'esbuild'));
    const away = tempDir();
    installRealEsbuild(away);
    symlinkSync(path.join(away, 'node_modules/esbuild'), path.join(root, 'node_modules/esbuild'), 'junction');
    expect(await verify(root, 'full')).toMatchObject({ exit: 0, data: { done: true, diagnostics: [] } });
  }, 60_000);
});

it('BB-297, the built CLI, whose bundles run in a worker', () => {
  expect(checkBin(app("import '../extra.css';\n", own('home.css'))).body).toMatchObject({ ok: false, total: 1, diagnostics: [{ code: 'CHECK-104' }] });
}, 60_000);
