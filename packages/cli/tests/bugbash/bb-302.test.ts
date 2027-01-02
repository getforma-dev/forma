// BB-302 (3.2.7 bug hunt, round 3, A.1): CHECK-104 asked the first step of the
// build which style sheets a page brings. That one does not minify, so
// process.env.NODE_ENV is "development" in it; what is written to dist/ comes
// from the second, which does. A sheet for development alone was an error on an
// app whose own sheet is whole, and one for production alone, which takes that
// sheet's place, was no finding. Each case was tried with @getforma/build 3.2.0.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundlePages } from '../../src/core/bundle.js';
import { loadEsbuild } from '../../src/core/compiler.js';
import { installRealEsbuild } from '../check-fixtures.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp, READ_ONCE, type Given } from '../lint-app.js';
import { tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const esbuild = await import('esbuild');
const HOME = 'admin/src/home/app.tsx';
const branch = (is: '===' | '!==', load = "import('../extra.css')") => `if (process.env.NODE_ENV ${is} 'production') void ${load};\n`;

/** An app whose own sheet has the name of its home page. */
function app(home: string, { files = {}, ssr = false }: Given = {}, options = ''): string {
  const root = lintApp(home, { files: { 'src/extra.css': '.extra { color: red }\n', 'src/app.css': 'p { margin: 0 }\n', ...files }, ssr });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }],${options}`));
  return root;
}

/** Whether the second step of the build writes a style sheet beside the script of the home page. */
async function written(root: string): Promise<boolean> {
  const { outputFiles } = await esbuild.build({ entryPoints: ['src/home/app.tsx'], absWorkingDir: path.join(root, 'admin'), outfile: 'dist/home.js', bundle: true, write: false, format: 'esm', target: 'es2022', minify: true, jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment', logLevel: 'silent' });
  return outputFiles.some((file) => file.path.endsWith('.css'));
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line]);

describe('BB-302: CHECK-104 is about what the second step of the build writes', () => {
  it.each(DOORS)('%s: a sheet for development alone is no finding, one for production alone is, on a browser page and a server-rendered one', async (_door, door) => {
    for (const ssr of [false, true]) {
      const development = app(branch('!=='), { ssr });
      expect(await written(development)).toBe(false);
      expect((await check(development, door)).data).toMatchObject({ ok: true, total: 0 });
      const production = app(branch('==='), { ssr });
      expect(await written(production)).toBe(true);
      expect(await said(production, door)).toEqual([['CHECK-104', 'error', HOME, 1]]);
    }
  }, 60_000);

  it('codeSplitting: nothing is written for development alone, and for production a sheet that no route links', async () => {
    const SPLIT = '\n  codeSplitting: true,';
    expect(await said(app(branch('!=='), {}, SPLIT))).toEqual([]);
    expect(await said(app(branch('==='), {}, SPLIT))).toEqual([['CHECK-104', 'note', HOME, 1]]);
  });

  it('in a file that only that branch loads, and in a package', async () => {
    const files = { 'src/home/only.ts': "import '../extra.css';\n" };
    expect(await said(app(branch('===', "import('./only')"), { files }))).toEqual([['CHECK-104', 'error', 'admin/src/home/only.ts', 1]]);
    expect(await said(app(branch('!==', "import('./only')"), { files }))).toEqual([]);
    // That file goes to dist/, so it is read as any other of the app.
    expect((await check(app(branch('===', "import('./only')"), { files: { 'src/home/only.tsx': READ_ONCE } }))).read).toEqual(['src/home/only.tsx']);
    const widget = (is: string) => ({ files: { 'node_modules/widget/index.js': `if (process.env.NODE_ENV ${is} 'production') require('./w.css');\nexports.a = 1;\n`, 'node_modules/widget/w.css': '.w {}\n' } });
    expect(await said(app("import { a } from 'widget';\nconsole.log(a);\n", widget('!==')))).toEqual([]);
  });

  it.each([
    ['at the top of its file', "const SHOW = false;\nif (SHOW) void import('../extra.css');\n", false],
    ['in a function', "const SHOW = false;\nexport const f = () => { if (SHOW) void import('../extra.css'); };\nconsole.log(f);\n", false],
    ['after another statement', "console.log(1);\nconst SHOW = false;\nif (SHOW) void import('../extra.css');\n", true],
  ])('a flag that is false, %s: what esbuild makes of it in that step', async (_what, home, sheet) => {
    const root = app(home);
    expect(await written(root)).toBe(sheet);
    expect((await said(root)).map(([code]) => code)).toEqual(sheet ? ['CHECK-104'] : []);
  });

  it('what the build refuses is asked of both its steps', async () => {
    const r = await check(app(`${branch('!==', "import('./gone')")}import '../extra.css';\n`));
    expect(r.found.map(([code, file, line]) => [code, file, line])).toEqual([['CHECK-001', HOME, 1], ['CHECK-104', HOME, 2]]);
    // What only the second refuses is a finding too, and costs the answer nothing else.
    const second = await check(app(`${branch('===', "import('./gone')")}import './part';\n`, { files: { 'src/home/part.tsx': READ_ONCE } }));
    expect(second.read).toEqual(['src/home/part.tsx']);
    expect(second.found.map(([code, file, line]) => [code, file, line])).toEqual([['CHECK-001', HOME, 1]]);
    expect(second.data).toMatchObject({ total: 2, layers: { lint: 'ran' } });
    expect(second.data.info.join('\n')).not.toContain('not checked');
  });

  it('the second bundle is made only where a style sheet may come of it', async () => {
    const asked = async (home: string, files = {}) => {
      const root = lintApp(home, { files });
      const npmDir = path.join(root, 'admin');
      const own = await loadEsbuild(npmDir);
      const minified: unknown[] = [];
      await bundlePages({ ...own, build: (options: Record<string, unknown>) => (minified.push(options.minify), own.build(options)) } as typeof own, { npmDir, root, entries: [path.join(npmDir, 'src/home/app.tsx')] });
      return minified;
    };
    expect(await asked("import './part';\n", { 'src/home/part.ts': 'export {};\n' })).toEqual([false]);
    // One that is named and that neither step takes.
    expect(await asked("// page.css is in cssEntries.\nif (false) void import('./page.css');\n", { 'src/home/page.css': '.a {}\n' })).toEqual([false]);
    expect(await asked("import './page.css';\n", { 'src/home/page.css': '.a {}\n' })).toEqual([false, true]);
    expect(await asked(branch('===', "import('./page.css')"), { 'src/home/page.css': '.a {}\n' })).toEqual([false, true]);
  });

  it('forma verify: done over the one, and not over the other', async () => {
    for (const [is, done] of [['!==', true], ['===', false]] as const) {
      const root = tsOnlyApp(WRITES_MANIFEST());
      installRealEsbuild(root);
      write(path.join(root, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 'web', entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }], routes: { '/': { js: ['home'], css: ['home'] } }, outputDir: 'dist' });\n");
      for (const name of ['app', 'extra']) write(path.join(root, `src/${name}.css`), '.a {}\n');
      write(path.join(root, 'src/home/app.tsx'), branch(is));
      expect((await verify(root, 'full')).data).toMatchObject({ done, diagnostics: done ? [] : [{ code: 'CHECK-104' }] });
    }
  }, 60_000);
});
