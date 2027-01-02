// What BB-302 left (FORMA-663, item 8): an import for production alone that
// leads nowhere stops the build in its second step, which minifies and so has
// "production" for process.env.NODE_ENV. check made that step too, for the style
// sheets, and said nothing of what it refuses. It is CHECK-001 now, in the words
// and at the place that it would have in the first step.
//
// That step does not take each file as it is. Out of the entry of a
// server-rendered page the compiler takes the call of mount(), and a file of
// ssrEntryPoints alone goes to no browser: what stands there alone builds. Each
// case was tried with @getforma/build 3.2.0.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundlePages, type PageBundle } from '../../src/core/bundle.js';
import { loadEsbuild, type LoadedEsbuild } from '../../src/core/compiler.js';
import { write } from '../fixtures.js';
import { build, check, DOORS, lintApp, type Given } from '../lint-app.js';
import { checkBin } from './r3-fixtures.js';

const HOME = 'admin/src/home/app.tsx';
const only = (load: string, is: '===' | '!==' = '===') => `if (process.env.NODE_ENV ${is} 'production') void import('${load}');\n`;

/** An app with these options in its build.ts too. */
function app(home: string, given: Given = {}, options = ''): string {
  const root = lintApp(home, given);
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  ${options}`));
  return root;
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).found;
const GONE = (file: string, line: number, column: number) => ['CHECK-001', file, line, column, 'Could not resolve "./gone"'];

describe('what only the second step of the build refuses is CHECK-001 too', () => {
  it.each(DOORS)('%s: an import for production alone that leads nowhere, on a browser page and a server-rendered one', async (_door, door) => {
    for (const ssr of [false, true]) {
      const root = app(only('./gone'), { ssr });
      // The first step takes it.
      expect(await build(root)).toEqual({ files: [] });
      const r = await check(root, door);
      expect(r.found).toEqual([GONE(HOME, 1, 56)]);
      expect(r.data).toMatchObject({ ok: false, total: 1, diagnostics: [{ page: 'home', severity: 'error' }] });
    }
  }, 60_000);

  it.each([
    ['an import that leads nowhere', 'only.ts', "import './gone';\n"],
    ['a syntax error', 'only.ts', 'export const a = ;\n'],
    ['a name that another file does not export', 'only.ts', "import { nope } from './lib.js';\nconsole.log(nope);\n"],
    ['JSON that is not strict', 'only.ts', "import rows from './bad.json';\nconsole.log(rows);\n"],
    ['a picture', 'only.ts', "import './p.png';\n"],
    ['a font in a style sheet', 'only.css', "@font-face { src: url('./f.woff2') }\n"],
    ['a module of Node.js', 'only.ts', "import fs from 'node:fs';\nconsole.log(fs);\n"],
    ['a package that needs Node.js', 'only.ts', "import read from 'reader';\nconsole.log(read);\n"],
    ['a package that is not installed', 'only.ts', "import 'left-pad';\n"],
  ])('%s, in a file for production alone: as in a file that is always there', async (_what, name, text) => {
    const files = { [`src/home/${name}`]: text, 'src/home/lib.js': 'export const a = 1;\n', 'src/home/bad.json': '{ "a": 1, }\n', 'src/home/p.png': 'x', 'src/home/f.woff2': 'x', 'node_modules/reader/index.js': "module.exports = require('fs');\n" };
    const always = await said(app(`void import('./${name}');\n`, { files }));
    expect(always.map(([code]) => code)).toEqual(['CHECK-001']);
    expect(await said(app(only(`./${name}`), { files }))).toEqual(always);
  });

  it('a package that package.json names is silent there too (D36)', async () => {
    const files = { 'package.json': JSON.stringify({ name: 'admin', private: true, dependencies: { 'left-pad': '^1.0.0' } }), 'src/home/only.ts': "import 'left-pad';\n" };
    expect(await said(app(only('./only'), { files }))).toEqual([]);
  });

  it('beside what the first step refuses, each once and in the order of the file; and two of which one hides the other', async () => {
    expect(await said(app(`import './gone';\n${only('./gone')}${only('./gone', '!==')}`))).toEqual([GONE(HOME, 1, 8), GONE(HOME, 2, 56), GONE(HOME, 3, 56)]);
    const files = { 'src/home/only.ts': "import './broken';\nimport { nope } from './lib.js';\nconsole.log(nope);\n", 'src/home/broken.ts': 'export const a = ;\n', 'src/home/lib.js': 'export const a = 1;\n' };
    expect((await said(app(only('./only'), { files }))).map(([code, file, line]) => [code, file, line])).toEqual([['CHECK-001', 'admin/src/home/only.ts', 2], ['CHECK-001', 'admin/src/home/broken.ts', 1]]);
  });

  it('beside a style sheet that step brings: CHECK-104 is still said', async () => {
    const root = app(`${only('./gone')}${only('./page.css')}`, { files: { 'src/home/page.css': '.a {}\n', 'src/app.css': 'p {}\n' } }, "cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }],");
    expect((await check(root)).data.diagnostics.map((d) => [d.code, d.severity, d.line])).toEqual([['CHECK-001', 'error', 1], ['CHECK-104', 'error', 2]]);
  });

  it('an import by a pattern for production alone, which no file matches', async () => {
    const root = app("if (process.env.NODE_ENV === 'production') void import(`./none/${document.title}.json`);\n");
    // esbuild takes a pattern before it drops the code, so the first step refuses it already: once.
    expect((await said(root)).map(([code, file, line]) => [code, file, line])).toEqual([['CHECK-001', HOME, 1]]);
  });

  it('the built CLI, whose bundles run in a worker', () => {
    expect(checkBin(app(only('./gone'))).body).toMatchObject({ ok: false, total: 1, diagnostics: [{ code: 'CHECK-001', line: 1 }] });
  }, 60_000);
});

describe('what the second step does not take of a server-rendered page', () => {
  const MOUNT = (code: string) => `import { h, mount } from '@getforma/core';\nfunction Home() { return <main>home</main>; }\nmount(() => { ${code} return Home(); }, '#app');\n`;
  const SHEET = { files: { 'src/home/page.css': '.a {}\n', 'src/app.css': 'p {}\n' }, options: "cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }]," };
  const codes = async (root: string) => (await said(root)).map(([code, file, line]) => [code, file, line]);

  it('its call of mount(), which the compiler takes out: an import for production alone in it builds', async () => {
    const code = only('./gone').trim();
    expect(await codes(app(MOUNT(code), { ssr: true }))).toEqual([]);
    // A browser page keeps it.
    expect(await codes(app(MOUNT(code)))).toEqual([['CHECK-001', HOME, 3]]);
    // In the first step the call is there, so what is not for production alone stops the build.
    expect(await codes(app(MOUNT("void import('./gone');"), { ssr: true }))).toEqual([['CHECK-001', HOME, 3]]);
  });

  it('a style sheet that only mount() loads is not written, and replaces none', async () => {
    const code = "void import('./page.css');";
    expect(await codes(app(MOUNT(code), { files: SHEET.files, ssr: true }, SHEET.options))).toEqual([]);
    expect(await codes(app(MOUNT(code), { files: SHEET.files }, SHEET.options))).toEqual([['CHECK-104', HOME, 3]]);
    // One beside the call is, with the place that it has in the file.
    const beside = app(`/* é\u2028 */ ${MOUNT(code).replace(/\n$/, '')} void import('./page.css');\n`, { files: SHEET.files, ssr: true }, SHEET.options);
    expect((await said(beside)).map(([code]) => code)).toEqual(['CHECK-104']);
  });

  it('the place of what stands after the call, on its line', async () => {
    const line = `mount(() => { 'é'; return Home(); }, '#app'); ${only('./gone').trim()}`;
    const root = app(`import { h, mount } from '@getforma/core';\nfunction Home() { return <main>home</main>; }\n${line}\n`, { ssr: true });
    expect(await said(root)).toEqual([GONE(HOME, 3, line.indexOf("'./gone'") + 1)]);
  });

  it('a file that is a browser page too keeps the call there', async () => {
    const root = app(MOUNT(only('./gone').trim()), { ssr: true });
    const file = path.join(root, 'admin/build.ts');
    write(file, readFileSync(file, 'utf8').replace("{ entry: 'src/about/app.tsx', outfile: 'about.js' }", "{ entry: 'src/home/app.tsx', outfile: 'about.js', ssr: false }"));
    expect(await codes(root)).toEqual([['CHECK-001', HOME, 3]]);
  });

  it('a file of ssrEntryPoints alone, which no browser gets', async () => {
    const files = { 'src/home/server.tsx': `import './name';\n${only('./gone')}`, 'src/home/name.ts': only('./gone') };
    expect(await codes(app('export {};\n', { files, ssr: true }, "ssrEntryPoints: { home: 'src/home/server.tsx' },"))).toEqual([]);
    // The first step bundles it.
    expect(await codes(app('export {};\n', { files: { 'src/home/server.tsx': "import './gone';\n" }, ssr: true }, "ssrEntryPoints: { home: 'src/home/server.tsx' },"))).toEqual([['CHECK-001', 'admin/src/home/server.tsx', 1]]);
  });
});

describe('a second step that gives no answer', () => {
  /** The bundle of a page, with an esbuild that does `then` in place of the second step. */
  async function bundle(then: () => Promise<unknown>, deadlineMs?: number): Promise<PageBundle> {
    const root = app(`${only('./gone', '!==')}${only('./other')}`);
    const npmDir = path.join(root, 'admin');
    const own = await loadEsbuild(npmDir);
    const given = { ...own, build: (options: Record<string, unknown>) => (options.minify ? then() : own.build(options)) } as LoadedEsbuild;
    return (await bundlePages(given, { npmDir, root, entries: [path.join(npmDir, 'src/home/app.tsx')], ...(deadlineMs ? { deadlineMs } : {}) })) as PageBundle;
  }

  it('what the first found stands, and the answer says that there is no more', async () => {
    const dead = await bundle(() => Promise.reject(new Error('The service is no longer running: write EPIPE')));
    expect(dead).toMatchObject({ kind: 'bundle', errors: [{ text: 'Could not resolve "./gone"', line: 1 }], second: null, lost: { why: 'service', errno: 'EPIPE' } });
    expect(dead.inputs).not.toBeNull();
    expect(await bundle(() => new Promise(() => {}), 1_500)).toMatchObject({ kind: 'bundle', errors: [{ line: 1 }], second: null, lost: { why: 'stalled', ms: 1_500 } });
  }, 30_000);
});
