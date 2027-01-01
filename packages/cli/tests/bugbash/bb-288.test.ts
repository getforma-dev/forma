// BB-288 and FORMA-586 (3.2.6 bug hunt, C.2): `forma check` said "no findings"
// of what the app's build refuses when it joins files: a name that another
// .js file does not export, an installed package that cannot be bundled for a
// browser, a style sheet that names a font. Its lint layer judged each file by
// itself, and never looked into a package. Now check makes the build's first
// pass itself, with the app's own esbuild (src/core/bundle.ts): what esbuild
// refuses there is CHECK-001, on a browser page and on a server-rendered one.
// Every control is an app that the real esbuild builds, and where check is
// quiet. The engine's own tests are in tests/bundle.test.ts.

import { spawnSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { pagesBundle } from '../../src/commands/check.js';
import type { LoadedEsbuild } from '../../src/core/compiler.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { lintLayer, onceOnly, type LintLayer } from '../../src/core/lint.js';
import { findProject } from '../../src/core/project.js';
import type { RawDiagnostic } from '../../src/core/render.js';
import { freshToolchain } from '../../src/core/toolchain.js';
import { write } from '../fixtures.js';
import { build, check, DOORS, lintApp, READ_ONCE, tsconfig, type Given } from '../lint-app.js';
import { checkBin } from './r3-fixtures.js';

const POSIX = process.platform !== 'win32';

/** A text of a file outside the root, which no answer may hold. */
const SECRET = 'ghpFAKE0123456789';
const NOT_BUNDLED = /^the imports, style sheets and packages of the pages were not checked/;

interface Case {
  home: string;
  files: Given['files'];
  /** What the first pass of the build says; none where only a plugin of @getforma/build refuses it. */
  refused: string[];
  /** The findings, as [code, file, line, what the message holds]. */
  found: Array<[string, string, number, string]>;
}

const MAP = {
  'node_modules/map/package.json': '{"name":"map","version":"1.0.0"}',
  'node_modules/map/dist/map.css': '.a{background:url(images/a.png)}\n.b{background:url(images/b.png)}\n.c{background:url(images/c.png)}\n',
  'node_modules/map/dist/images/a.png': 'x',
  'node_modules/map/dist/images/b.png': 'x',
  'node_modules/map/dist/images/c.png': 'x',
};
const READER = { 'node_modules/reader/index.js': "const fs = require('fs');\nmodule.exports = () => fs.readdirSync('.');\n" };

/** The cases that were measured on 2026-12-31: the build fails, and check said "no findings". */
const REFUSED: Array<[string, Case]> = [
  [
    "a package's style sheet that names pictures",
    {
      home: "import 'map/dist/map.css';\n",
      files: MAP,
      refused: ['a', 'b', 'c'].map((n) => `No loader is configured for ".png" files: node_modules/map/dist/images/${n}.png`),
      found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 'map/dist/map.css cannot be bundled: No loader is configured for ".png" files: admin/node_modules/map/dist/images/a.png (admin/node_modules/map/dist/map.css:1; 2 more errors in its files)']],
    },
  ],
  [
    'a package that needs Node.js',
    {
      home: "import read from 'reader';\nconsole.log(read);\n",
      files: READER,
      refused: ['Could not resolve "fs"'],
      found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 'reader cannot be bundled: Could not resolve "fs", a module of Node.js, which a browser does not have (admin/node_modules/reader/index.js:1)']],
    },
  ],
  [
    'a style sheet of the app that names a font, and a picture that is not there',
    {
      home: "import './sheet.css';\n",
      files: { 'src/home/sheet.css': "@font-face { font-family: f; src: url('./f.woff2') }\n.a { background: url(./gone.png) }\n", 'src/home/f.woff2': 'x' },
      refused: ['Could not resolve "./gone.png"', 'No loader is configured for ".woff2" files: src/home/f.woff2'],
      found: [
        ['CHECK-001', 'admin/src/home/sheet.css', 1, 'No loader is configured for ".woff2" files'],
        ['CHECK-001', 'admin/src/home/sheet.css', 2, 'Could not resolve "./gone.png"'],
      ],
    },
  ],
  [
    'in a .js file, a name that the other file, or an installed package, does not export',
    {
      home: "import './parts/a.js';\n",
      files: {
        'src/home/parts/a.js': "import { wrong } from './b.js';\nimport { nope } from 'chart';\nconsole.log(wrong, nope);\n",
        'src/home/parts/b.js': 'export const right = 1;\n',
        'node_modules/chart/package.json': '{"name":"chart","version":"1.0.0","type":"module"}',
        'node_modules/chart/index.js': 'export const chart = 1;\n',
      },
      refused: ['No matching export in "node_modules/chart/index.js" for import "nope"', 'No matching export in "src/home/parts/b.js" for import "wrong"'],
      found: [
        // The first is the compiler layer's on a server-rendered page: in the same words, with the path as the answer shows it.
        ['CHECK-001', 'admin/src/home/parts/a.js', 1, 'No matching export in "admin/src/home/parts/b.js" for import "wrong"'],
        ['CHECK-001', 'admin/src/home/parts/a.js', 2, 'No matching export in "admin/node_modules/chart/index.js" for import "nope"'],
      ],
    },
  ],
  [
    "'use server' (BUILD-808)",
    {
      home: "import { save } from './save';\nconsole.log(save);\n",
      files: { 'src/home/save.ts': "export async function save(x: string) {\n  'use server';\n  return x;\n}\n" },
      refused: [],
      found: [['BUILD-808', 'admin/src/home/save.ts', 2, 'Server functions ("use server") were removed']],
    },
  ],
];

describe.each(DOORS)('FORMA-586, %s: what the build refuses is a finding', (_door, door) => {
  describe.each([
    ['a browser page', false],
    ['a server-rendered page', true],
  ])('%s', (_page, ssr) => {
    it.each(REFUSED)('%s', async (_what, { home, files, refused, found }) => {
      const root = lintApp(home, { files, ssr });
      expect(await build(root)).toEqual(refused.length > 0 ? { errors: refused.sort() } : { files: expect.any(Array) });
      const r = await check(root, door);
      expect(r.found.map(([code, file, line]) => [code, file, line])).toEqual(found.map(([code, file, line]) => [code, file, line]));
      r.found.forEach((d, i) => expect(d[4]).toContain(found[i][3]));
      expect(r.data).toMatchObject({ ok: false, layers: { lint: 'ran' } });
      expect(r.data.diagnostics.every((d) => d.severity === 'error' && d.page === 'home')).toBe(true);
    }, 60_000);
  });

  it.each<[string, string, Given['files']]>([
    ['a package that is bundled whole: CommonJS, a style sheet with a data: URL, JSON', "import old from 'old-lib';\nimport 'old-lib/sheet.css';\nimport data from 'old-lib/data.json';\nconsole.log(old, data);\n", { 'node_modules/old-lib/index.js': "module.exports = require('./lib/deep');\n", 'node_modules/old-lib/lib/deep.js': 'exports.deep = 1;\n', 'node_modules/old-lib/sheet.css': '.a { background: url(data:image/png;base64,AA==) }\n', 'node_modules/old-lib/data.json': '{}\n' }],
    ['the right names, over two files', "import { right, plain } from './all.js';\nconsole.log(right, plain);\n", { 'src/home/all.js': "export * from './plain.js';\nexport const right = 1;\n", 'src/home/plain.js': 'export const plain = 1;\n' }],
    ["a style sheet that imports another, and a text file", "import './sheet.css';\nimport words from './words.txt';\nconsole.log(words);\n", { 'src/home/sheet.css': "@import './base.css';\n.a { color: red }\n", 'src/home/base.css': 'p { margin: 0 }\n', 'src/home/words.txt': 'hi\n' }],
    ['what the build drops: a type, an unused name, code that is not taken', "import type { Gone } from './gone';\nimport { unused } from './gone-too';\nif (false) import('./never');\nexport const a = 1 as unknown as Gone;\n", {}],
    ['a file type with no loader, as text', "import notes from './notes.md' with { type: 'text' };\nconsole.log(notes);\n", { 'src/home/notes.md': '# notes\n' }],
  ])('control: %s', async (_what, home, files) => {
    const root = lintApp(home, { files });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    const r = await check(root, door);
    // A style sheet that a page imports has its note (CHECK-104, BB-297).
    expect(r.data).toMatchObject({ ok: true, total: home.includes('.css') ? 1 : 0 });
    expect(r.data.info.filter((line) => /not checked|did not check|outside the app root/.test(line))).toEqual([]);
  });
});

/** An admin/package.json that names these packages: since BB-301 check is silent about a package that is not installed only there. */
const naming = (...names: string[]) => ({ 'package.json': JSON.stringify({ name: 'admin', dependencies: Object.fromEntries(names.map((name) => [name, '^1.0.0'])) }) });

describe('FORMA-586: a package that is not installed is not the page\'s fault (D36)', () => {
  it('stays silent, with no line, and hides no other error', async () => {
    const root = lintApp("import x from 'not-installed';\nimport '@none/such/deep';\nimport './gone';\nconsole.log(x);\n", { files: naming('not-installed', '@none/such') });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "./gone"', 'Could not resolve "@none/such/deep"', 'Could not resolve "not-installed"'] });
    const r = await check(root);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 3, 8, 'Could not resolve "./gone"']]);
    expect(r.data.info.join('\n')).not.toMatch(/not-installed|@none/);
  });

  it.each([
    ['an alias that leads nowhere', "import '@/gone';\n", 'Could not resolve "@/gone"'],
    ['a #name that is none', "import '#gone';\n", 'Could not resolve "#gone"'],
    ['a path that an installed package does not have', "import 'map/gone.css';\n", 'Could not resolve "map/gone.css"'],
    ['a package that an installed package needs, and that is missing', "import 'peer';\n", 'peer cannot be bundled: Could not resolve "preact" (admin/node_modules/peer/index.js:1)'],
  ])('%s is a finding all the same', async (_what, home, message) => {
    const root = lintApp(home, { files: { ...MAP, 'tsconfig.json': tsconfig({ paths: { '@/*': ['./src/home/*'] } }), 'node_modules/peer/index.js': "require('preact');\n" } });
    expect(await build(root)).toEqual({ errors: [expect.stringContaining('Could not resolve')] });
    expect((await check(root)).found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 8, message]]);
  });

  it('where tsconfig.json extends a config that was not read, its aliases are not known: a line, and no finding', async () => {
    const root = lintApp("import '@maybe/alias';\n", { files: { 'tsconfig.json': tsconfig({}, { extends: '../../../base.json' }), '../../../base.json': tsconfig({}) } });
    const r = await check(root);
    expect(r.found).toEqual([]);
    expect(r.unread).toEqual([expect.stringMatching(/did not check '@maybe\/alias'.*its aliases are not known/)]);
  });
});

describe('FORMA-642: what a file writes is the value of its strings, not their text', () => {
  /** Ways to import this name, with an escape in it or none. */
  const ways = (name: string, escaped: string): Array<[string, string]> => [
    ['an escape', `import '${escaped}';\n`],
    ['an escape in an import()', `import(\`${escaped}\`);\n`],
    ['two strings', `import('${name.slice(0, 4)}' + '${name.slice(4)}');\n`],
    ['one of two', `import(location.hash ? '${name}' : 'https://example.com/x.js');\n`],
    ['a string with a type', `import('${name}' as string);\n`],
  ];

  it.each(ways('left-pad', 'left\\u002dpad'))('a package that is not installed is no finding: %s', async (_what, home) => {
    const root = lintApp(home, { files: naming('left-pad') });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "left-pad"'] });
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });

  it.each(ways('./gone', './g\\u006fne'))('control: a file that is not there is one: %s', async (_what, home) => {
    const r = await check(lintApp(home));
    expect(r.found.map(([code, file, line, , message]) => [code, file, line, message])).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 'Could not resolve "./gone"']]);
  });
});

describe('FORMA-586: a name that the file does not write itself', () => {
  const JSX = "import { h } from '@getforma/core';\nexport const view = <p>x</p>;\n";

  it.each(DOORS)('%s: a JSX runtime that tsconfig.json asks for is one finding for the app, with what Forma needs', async (_door, door) => {
    const root = lintApp(`${JSX}import './part';\n`, { files: { 'tsconfig.json': tsconfig({ jsx: 'react-jsx' }), 'src/home/part.tsx': JSX, 'src/about/app.tsx': JSX } });
    expect(await build(root)).toEqual({ errors: Array(3).fill('Could not resolve "react/jsx-runtime"') });
    const r = await check(root, door);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 2, 21, 'Could not resolve "react/jsx-runtime"']]);
    expect(r.data.diagnostics[0].fix).toContain('"jsx": "react" (or "preserve") with "jsxFactory": "h" and "jsxFragmentFactory": "Fragment" in tsconfig.json');
  });

  it.each([
    ["the templates' own options", { jsx: 'react', jsxFactory: 'h', jsxFragmentFactory: 'Fragment' }, {}],
    ['"preserve"', { jsx: 'preserve' }, {}],
    ['that runtime, installed', { jsx: 'react-jsx' }, { 'node_modules/react/jsx-runtime.js': 'exports.jsx = () => null;\nexports.jsxs = () => null;\n' }],
  ])('control: %s', async (_what, options, files) => {
    const root = lintApp(JSX, { files: { 'tsconfig.json': tsconfig(options), ...files } });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });
});

describe('FORMA-586: the files that the bundle took are the files that the lint reads', () => {
  it('a wrong name two imports away: one finding, and what lies behind it is still read', async () => {
    const root = lintApp("import { wrong } from './all';\nconsole.log(wrong);\n", { files: { 'src/home/all.ts': "export * from './plain.js';\nexport * from './counter';\n", 'src/home/plain.js': 'export const plain = 1;\n', 'src/home/counter.tsx': READ_ONCE } });
    expect(await build(root)).toEqual({ errors: ['No matching export in "src/home/all.ts" for import "wrong"'] });
    expect(await check(root)).toMatchObject({ found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 10, 'No matching export in "admin/src/home/all.ts" for import "wrong"']], read: ['src/home/counter.tsx'] });
  });

  it('files that a pattern takes: the one that the build refuses is found, and a component among them is read', async () => {
    const root = lintApp('const name = location.hash;\nimport(`./i18n/${name}.json`);\nimport(`./views/${name}.tsx`);\n', { files: { 'src/home/i18n/de.json': '{}\n', 'src/home/i18n/en.json': '{ "a": 1, }\n', 'src/home/views/counter.tsx': READ_ONCE } });
    expect(await build(root)).toEqual({ errors: ['JSON does not support trailing commas'] });
    const r = await check(root);
    expect(r).toMatchObject({ found: [['CHECK-001', 'admin/src/home/i18n/en.json', 1, 9, 'JSON does not support trailing commas']], read: ['src/home/views/counter.tsx'] });
    expect(r.data.info.join('\n')).not.toContain('pattern');
  });

  it('two pages that share a broken file report it once, for the first of them', async () => {
    const root = lintApp("import '../shared';\n", { files: { 'src/shared.ts': 'export const a = ;\n', 'src/about/app.tsx': "import '../shared';\n" } });
    const { data } = await check(root);
    expect(data.diagnostics.map((d) => [d.code, d.page, d.file, d.line])).toEqual([['CHECK-001', 'home', 'admin/src/shared.ts', 1]]);
  });

  it("a page of Node's fs: the finding says that a browser has none, and what to do", async () => {
    const root = lintApp("import fs from 'node:fs';\nconsole.log(fs);\n");
    const { found, data } = await check(root);
    expect(found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 16, 'Could not resolve "node:fs", a module of Node.js, which a browser does not have']]);
    expect(data.diagnostics[0].fix).toContain('Rust server');
  });

  it('a file type with no loader: the fix line says what the build takes', async () => {
    const { data } = await check(lintApp("import logo from './logo.svg';\nconsole.log(logo);\n", { files: { 'src/home/logo.svg': '<svg/>\n' } }));
    expect(data.diagnostics.map((d) => d.code)).toEqual(['CHECK-001']);
    expect(data.diagnostics[0].fix).toContain('.ts, .tsx, .js, .jsx, .json, .css and .txt');
  });

  it("BUILD-808 has the row of the version's diagnostics, where no compiler is installed", async () => {
    const root = lintApp("'use server';\nexport {};\n");
    rmSync(path.join(root, 'admin/node_modules/@getforma/compiler'), { recursive: true });
    const { data } = await check(root);
    expect(data.diagnostics.map((d) => [d.code, d.layer, d.line, d.column, d.title])).toEqual([['BUILD-808', 'lint', 1, 1, 'Server functions were removed']]);
    expect(data.diagnostics[0].fix).toContain('Rust route');
  });
});

describe("FORMA-586: the bundle has the options of the build's first pass", () => {
  /** An old formajs, which lacks the name that the page imports. */
  const OLD = { 'node_modules/formajs/package.json': '{"name":"formajs","version":"0.1.0","type":"module"}', 'node_modules/formajs/index.js': 'export const old = 1;\n' };
  const HOME = "import { createSignal } from 'formajs';\nconsole.log(createSignal);\n";
  /** The app, with `formaAlias` in build.ts as it is written here. */
  const aliased = (alias: string | null): string => {
    const root = lintApp(HOME, { files: OLD });
    const file = path.join(root, 'admin/build.ts');
    if (alias !== null) write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  formaAlias: ${alias},`));
    return root;
  };

  it('formaAlias of build.ts: a bare formajs import leads where the build leads it', async () => {
    expect((await check(aliased(null))).found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 10, 'No matching export in "admin/node_modules/formajs/index.js" for import "createSignal"']]);
    expect((await check(aliased("'@getforma/core'"))).data).toMatchObject({ ok: true, total: 0 });
  });

  it('a formaAlias that build.ts does not write out: where formajs leads is not known, and nothing is said of it', async () => {
    expect((await check(aliased('process.env.FORMA_ALIAS'))).data).toMatchObject({ ok: true, total: 0 });
  });

  it('the first pass is not minified: an import that only a minified build would drop is looked for', async () => {
    const root = lintApp("const DEBUG = false;\nexport const a = DEBUG ? import('./gone') : null;\nif (false) import('./never');\n");
    expect(await build(root)).toEqual({ errors: ['Could not resolve "./gone"'] });
    expect((await check(root)).found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 2, 33, 'Could not resolve "./gone"']]);
  });

  it("an installed package's package.json that npm would not take is a broken install, not the page's: no finding, and one line", async () => {
    const root = lintApp("import words from 'words';\nconsole.log(words);\n", { files: { 'node_modules/words/package.json': '{ "main": "index.js", }', 'node_modules/words/index.js': 'module.exports = 1;\n' } });
    expect(await build(root)).toEqual({ errors: ['JSON does not support trailing commas'] });
    const r = await check(root);
    expect(r.found).toEqual([]);
    expect(r.data.info.filter((line) => NOT_BUNDLED.test(line))).toEqual(['the imports, style sheets and packages of the pages were not checked to the end: esbuild refused the bundle, and check could not set the reason aside; forma verify build runs the real build']);
  });
});

describe('FORMA-586: what is outside the app root is not read, and not shown', () => {
  /** <temp>/apps/shared, from admin/src/home/ and from admin/. */
  const OUT = '../../../../shared';
  const THERE = '../../shared';

  it.each(DOORS)('%s: a file there with a mistake: no finding, one line, none of its text', async (_door, door) => {
    const root = lintApp(`import { out } from '${OUT}/out';\nconsole.log(out);\n`, { files: { [`${THERE}/out.ts`]: `export const = '${SECRET}';\n` } });
    const r = await check(root, door);
    expect(r).toMatchObject({ found: [], unread: [expect.stringMatching(/^lint layer skipped "<outside-root>\/out\.ts".*outside the app root/)] });
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
    expect(JSON.stringify(r.data)).not.toContain(path.basename(path.resolve(root, '..', '..')));
  });

  it('a package that is linked in from there: the one line of the package', async () => {
    const root = lintApp("import { far } from '@acme/far';\nconsole.log(far);\n", { files: { '../../far/package.json': JSON.stringify({ name: '@acme/far', main: 'index.ts' }), '../../far/index.ts': `export const = '${SECRET}';\n` }, links: { 'node_modules/@acme/far': '../../../../far' } });
    const r = await check(root);
    expect(r).toMatchObject({ found: [], unread: [expect.stringMatching(/^package @acme\/far was not checked: its real path is outside the app root/)] });
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
  });

  it("a package that is installed above the app root is bundled, and its text is not shown", async () => {
    const root = lintApp("import 'hoisted';\n", { files: { '../../node_modules/hoisted/index.js': `export const ${SECRET} = ;\n` } });
    expect(await build(root)).toEqual({ errors: ['Unexpected ";"'] });
    const r = await check(root);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 8, 'hoisted cannot be bundled: it is in a package outside the app root, so the reason is not shown; forma verify build shows it']]);
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
  });
});

describe('FORMA-586: check writes nothing, and runs nothing of the app', () => {
  it.each(DOORS)('%s', async (_door, door) => {
    const root = lintApp("import 'marks';\nimport './mark';\n", { files: { 'src/home/mark.ts': "import { writeFileSync } from 'node:fs';\nwriteFileSync('ran-app', '');\n", 'node_modules/marks/index.js': "require('fs').writeFileSync(__dirname + '/ran-package', '');\n" } });
    const listing = () => ['.', 'admin', 'admin/src/home', 'admin/node_modules/marks'].map((dir) => readdirSync(path.join(root, dir)).sort());
    const before = listing();
    await check(root, door);
    expect(listing()).toEqual(before);
  });
});

describe("FORMA-586, the review (B1): an error that check's own stand-in makes is no finding", () => {
  /** <temp>/apps/shared, from admin/src/home/ and from admin/. */
  const OUT = '../../../../shared';
  const THERE = '../../shared';
  const LEFT = /not checked to the end/;

  it.each(DOORS)('%s: a CSS module outside the app, imported by a name, on a browser page and a server-rendered one', async (_door, door) => {
    for (const ssr of [false, true]) {
      const root = lintApp(`import styles, { button } from '${OUT}/ui.module.css';\nconsole.log(styles, button);\n`, { files: { [`${THERE}/ui.module.css`]: `.button { color: red }\n.${SECRET} { color: blue }\n` }, ssr });
      expect(await build(root)).toEqual({ files: expect.any(Array) });
      const r = await check(root, door);
      expect(r.data).toMatchObject({ ok: true, total: 1, diagnostics: [{ code: 'CHECK-104' }] });
      expect(r.unread).toEqual([expect.stringMatching(/^lint layer skipped "<outside-root>\/ui\.module\.css".*outside the app root/)]);
      expect(r.data.info.filter((line) => LEFT.test(line))).toEqual([]);
      expect(JSON.stringify(r.data)).not.toContain(SECRET);
    }
  }, 60_000);

  it('a CSS module of the app that composes from one outside the app', async () => {
    const root = lintApp("import { button } from './x.module.css';\nconsole.log(button);\n", { files: { 'src/home/x.module.css': `.button { composes: base from '${OUT}/base.module.css'; }\n`, [`${THERE}/base.module.css`]: '.base { color: red }\n' } });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    const r = await check(root);
    expect(r.data).toMatchObject({ ok: true, total: 1, diagnostics: [{ code: 'CHECK-104' }] });
    expect(r.data.info.filter((line) => LEFT.test(line))).toEqual([]);
  });

  it('a workspace package that is linked in from outside the app, and its CSS module by a name', async () => {
    const root = lintApp("import { ui } from '@acme/ui';\nimport { b } from '@acme/ui/b.module.css';\nimport { gap } from '@acme/ui/tokens.json';\nconsole.log(ui, b, gap);\n", {
      files: { '../../ui/package.json': JSON.stringify({ name: '@acme/ui', type: 'module', exports: { '.': './src/index.ts', './*': './src/*' } }), '../../ui/src/index.ts': "export { default as styles } from './b.module.css';\nexport const ui = 1;\n", '../../ui/src/b.module.css': '.b { color: red }\n', '../../ui/src/tokens.json': '{"gap":4}\n' },
      links: { 'node_modules/@acme/ui': '../../../../ui' },
    });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    const r = await check(root);
    expect(r).toMatchObject({ found: [['CHECK-104', 'admin/src/home/app.tsx', 2, 19, expect.any(String)]], unread: [expect.stringMatching(/^package @acme\/ui was not checked/)] });
    expect(r.data.info.filter((line) => LEFT.test(line))).toEqual([]);
  });

  it('a CSS module of the app with one mistake is one finding: the file that imports a name of it gets none', async () => {
    const root = lintApp("import { button } from './x.module.css';\nconsole.log(button);\n", { files: { 'src/home/x.module.css': ".button { composes: nope from './base.module.css'; }\n", 'src/home/base.module.css': '.base { color: red }\n' } });
    expect(await build(root)).toEqual({ errors: ['The name "nope" never appears in "src/home/base.module.css"'] });
    const r = await check(root);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/x.module.css', 1, 21, 'The name "nope" never appears in "admin/src/home/base.module.css"']]);
    expect(r.data.info.filter((line) => LEFT.test(line))).toEqual([]);
  });
});

describe('FORMA-586, the review (M2, m2): what is outside the app root is named in the answer\'s own form', () => {
  /** A package whose real path is outside the app and holds node_modules: hoisted by a workspace. Its package.json names the file. */
  const hoisted = (name: string) => ({ [`../../node_modules/${name}/package.json`]: JSON.stringify({ name, version: '1.0.0', type: 'module', exports: `./${SECRET}.js` }), [`../../node_modules/${name}/${SECRET}.js`]: 'export const a = 1;\n' });

  it.each(DOORS)('%s: a wrong name of a package that is installed above the app: the package by its name, none of its files', async (_door, door) => {
    const root = lintApp("import { wrong } from 'hp3';\nconsole.log(wrong);\n", { files: hoisted('hp3') });
    expect(await build(root)).toEqual({ errors: [expect.stringContaining('No matching export in')] });
    const r = await check(root, door);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 10, 'No matching export in "hp3" for import "wrong"']]);
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
    expect(JSON.stringify(r.data)).not.toContain(path.basename(path.resolve(root, '..', '..')));
  });

  it('the same one step further in: a package of the app imports the wrong name', async () => {
    const root = lintApp("import { i } from 'inner';\nconsole.log(i);\n", { files: { ...hoisted('hp2'), 'node_modules/inner/package.json': '{"name":"inner","version":"1.0.0","type":"module","main":"i.js"}', 'node_modules/inner/i.js': "import { wrong } from 'hp2';\nexport const i = wrong;\n" } });
    const r = await check(root);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 19, 'inner cannot be bundled: No matching export in "hp2" for import "wrong" (admin/node_modules/inner/i.js:1)']]);
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
  });

  it('a style sheet, JSON and text outside the app: each is left out, and each has its line', async () => {
    const OUT = '../../../../shared';
    const root = lintApp(`import './page.css';\nimport data from '${OUT}/data.json';\nimport text from '${OUT}/note.txt';\nconsole.log(data, text);\n`, {
      files: { 'src/home/page.css': `@import '${OUT}/theme.css';\n`, '../../shared/theme.css': `@import "./more.css";\n.t { background: url(./${SECRET}.png) }\n`, '../../shared/data.json': '{ "a": 1, }\n', '../../shared/note.txt': `${SECRET}\n` },
    });
    const r = await check(root);
    expect(r.found.map(([code, file, line]) => [code, file, line])).toEqual([['CHECK-104', 'admin/src/home/app.tsx', 1]]);
    expect(r.unread.map((line) => /"<outside-root>\/([^"]+)"/.exec(line)?.[1]).sort()).toEqual(['data.json', 'note.txt', 'theme.css']);
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
  });
});

describe('FORMA-586, the review (m3, m4, H9): the words and the place', () => {
  it("a style sheet that names a path from the server's root: its own words, and what to do", async () => {
    const root = lintApp("import './page.css';\n", { files: { 'src/home/page.css': '.logo { background: url(/static/logo.png) }\n' } });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "/static/logo.png"'] });
    const { found, data } = await check(root);
    expect(found).toEqual([['CHECK-001', 'admin/src/home/page.css', 1, 21, expect.stringContaining('static/logo.png')]]);
    expect(data.diagnostics[0].message).toMatch(/server's root/);
    expect(data.diagnostics[0].message).not.toContain('outside-root');
    expect(data.diagnostics[0].fix).toContain('cssEntries');
  });

  it('the place of a package that cannot be bundled is its import, not a comment or a string that holds its name', async () => {
    const root = lintApp("// 'map/dist/map.css' is the style sheet of \"map\"\nconst note = 'map/dist/map.css';\nimport 'map/dist/map.css';\nconsole.log(note);\n", { files: MAP });
    expect((await check(root)).found.map(([code, file, line, column]) => [code, file, line, column])).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 3, 8]]);
  });

  it('the same in a style sheet: the @import, not the comment above it', async () => {
    const root = lintApp("import './page.css';\n", { files: { ...MAP, 'src/home/page.css': "/* 'map/dist/map.css' comes first */\n@import 'map/dist/map.css';\n" } });
    expect((await check(root)).found.map(([code, file, line, column]) => [code, file, line, column])).toEqual([['CHECK-001', 'admin/src/home/page.css', 2, 9]]);
  });

  it.skipIf(!POSIX)('a link that leads to itself: not resolved, and no word about Unicode', async () => {
    const root = lintApp("import './loop';\n");
    symlinkSync('loop.ts', path.join(root, 'admin/src/home/loop.ts'));
    expect((await check(root)).found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 8, 'Could not resolve "./loop"']]);
  });

  it('in a style sheet a bare name in url() is a path, so a missing one is a finding; a bare @import keeps the rule of a package that is not installed', async () => {
    const root = lintApp("import './page.css';\n", { files: { ...naming('not-installed'), 'src/home/page.css': "@import 'not-installed/sheet.css';\n.a { background: url(gone.png) }\n.b { background: url( 'lost.png' ) }\n" } });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "gone.png"', 'Could not resolve "lost.png"', 'Could not resolve "not-installed/sheet.css"'] });
    expect((await check(root)).found).toEqual([
      ['CHECK-001', 'admin/src/home/page.css', 2, 18, 'Could not resolve "gone.png"'],
      ['CHECK-001', 'admin/src/home/page.css', 3, 22, 'Could not resolve "lost.png"'],
    ]);
  });
});

describe('FORMA-586, the review: one line for one file that was not read', () => {
  const BIG = `export const big = 1;\n${'// filler\n'.repeat(4 * 1024 * 1024 / 10 + 1)}`;
  const NOT_READ = /was not read|^page \S+ skipped/;

  it.each(DOORS)('%s: a module over the cap does not leave its page out: one line, and the rest of the page is checked', async (_door, door) => {
    const root = lintApp("import './big';\nimport './gone';\n", { files: { 'src/home/big.ts': BIG } });
    const r = await check(root, door);
    expect(r.data.info.filter((line) => NOT_READ.test(line))).toEqual(['admin/src/home/big.ts was not read: it is larger than the CLI reads']);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 2, 8, 'Could not resolve "./gone"']]);
  });

  it('a server-rendered page: the file that the compiler layer has named gets no second line', async () => {
    const root = lintApp("import './big';\n", { files: { 'src/home/big.ts': BIG }, ssr: true });
    const { data } = await check(root);
    expect(data.info.filter((line) => NOT_READ.test(line))).toEqual(['page home skipped: admin/src/home/big.ts, which its build reads, is larger than the CLI reads']);
  }, 60_000);

  it.skipIf(!POSIX)("what only esbuild's resolver reads still leaves the page out: a tsconfig.json that is not a regular file", async () => {
    const root = lintApp(`import './gone';\n${READ_ONCE}`, { files: { 'src/about/app.tsx': "import './gone-too';\n" } });
    expect(spawnSync('mkfifo', [path.join(root, 'admin/src/home/tsconfig.json')]).status).toBe(0);
    const r = await check(root);
    expect(r.data.info.filter((line) => NOT_READ.test(line))).toEqual(['page home skipped: admin/src/home/tsconfig.json, which its build reads, is not a regular file']);
    // The other page is bundled, and this one is still read for CHECK-101.
    expect(r).toMatchObject({ found: [['CHECK-001', 'admin/src/about/app.tsx', 1, 8, 'Could not resolve "./gone-too"']], read: ['src/home/app.tsx'] });
  });
});

describe('FORMA-642: one mistake is one finding, whatever the file with the mistake imports', () => {
  /** [what, the files, what the repair changes, the finding]: home imports ./part.js or ./part.css, which has the mistake. */
  const CASES: Array<[string, Record<string, string>, Record<string, string>, [string, number, string]]> = [
    [
      'a package by require(), which gives an import another file, one that needs Node.js',
      {
        'src/home/part.js': "const dual = require('dual');\nconst q = 1;\nq = 2;\nmodule.exports = dual;\n",
        'node_modules/dual/package.json': JSON.stringify({ name: 'dual', version: '1.0.0', exports: { import: './i.mjs', require: './r.cjs' } }),
        'node_modules/dual/i.mjs': "import fs from 'node:fs';\nexport const where = fs;\n",
        'node_modules/dual/r.cjs': "exports.where = 'r';\n",
      },
      { 'src/home/part.js': "const dual = require('dual');\nconst q = 1;\nmodule.exports = [dual, q];\n" },
      ['part.js', 3, 'Cannot assign to "q" because it is a constant'],
    ],
    [
      'JSON by require(), of which another file imports a name',
      { 'src/home/part.js': "import './names';\nconst q = 1;\nq = 2;\nrequire('./data.json');\n", 'src/home/names.ts': "import { b } from './data.json';\nconsole.log(b);\n", 'src/home/data.json': '{ "a": 1 }\n' },
      { 'src/home/part.js': "import './names';\nrequire('./data.json');\n" },
      ['part.js', 3, 'Cannot assign to "q" because it is a constant'],
    ],
    [
      'a style sheet, and after a rule an @import that the build passes over, of a sheet with a mistake of its own',
      { 'src/home/part.css': ".a { background: url(./data.json) }\n@import './late.css';\n", 'src/home/late.css': '.l { background: url(./gone.png) }\n', 'src/home/data.json': '{}\n' },
      { 'src/home/part.css': ".a { color: red }\n@import './late.css';\n" },
      ['part.css', 1, 'Cannot use "src/home/data.json" as a URL'],
    ],
  ];

  it.each(CASES)('%s', async (_what, files, repair, [file, line, message]) => {
    const home = `import './${file}';\n`;
    const root = lintApp(home, { files });
    expect(await build(root)).toEqual({ errors: [message] });
    for (const [, door] of DOORS) {
      const r = await check(root, door);
      expect(r.found.map(([code, at, row, , text]) => [code, at, row, text])).toEqual([['CHECK-001', `admin/src/home/${file}`, line, message.replace('"src/', '"admin/src/')]]);
      expect(r.data.info.filter((text) => NOT_BUNDLED.test(text))).toEqual([]);
    }
    const repaired = lintApp(home, { files: { ...files, ...repair } });
    expect(await build(repaired)).toEqual({ files: expect.any(Array) });
    // A style sheet that a page imports has its note (CHECK-104, BB-297).
    expect((await check(repaired)).data).toMatchObject({ ok: true, total: file.endsWith('.css') ? 1 : 0 });
  });
});

describe('FORMA-642: an import by a pattern that matches nothing', () => {
  const NONE = 'Could not resolve import("./none/**/*.json")';

  it.each(DOORS)('%s: a wrong name of a package in the same file is found in the same run', async (_door, door) => {
    const home = "import { wrong } from 'chart';\nconst name = location.hash;\nimport(`./none/${name}.json`);\nconsole.log(wrong);\n";
    const files = { 'node_modules/chart/package.json': '{"name":"chart","version":"1.0.0","type":"module"}', 'node_modules/chart/index.js': 'export const chart = 1;\n' };
    const root = lintApp(home, { files });
    expect(await build(root)).toEqual({ errors: [NONE] });
    // What the build says next, once the folder is there.
    expect(await build(lintApp(home, { files: { ...files, 'src/home/none/a.json': '{}\n' } }))).toEqual({ errors: ['No matching export in "node_modules/chart/index.js" for import "wrong"'] });
    const r = await check(root, door);
    expect(r.found).toEqual([
      ['CHECK-001', 'admin/src/home/app.tsx', 1, 10, 'No matching export in "admin/node_modules/chart/index.js" for import "wrong"'],
      ['CHECK-001', 'admin/src/home/app.tsx', 3, 8, NONE],
    ]);
    expect(r.data.info.filter((line) => NOT_BUNDLED.test(line))).toEqual([]);
  });

  it('stays a finding on a line where the types layer says something else', async () => {
    const root = lintApp('const load = (name) => import(`./none/${name}.json`);\nconsole.log(load);\n');
    const project = findProject(root);
    const config = readBuildConfig(project)!;
    const ctx = { root, aliases: [root] };
    const layer = lintLayer(project, config, ctx, { bundle: await pagesBundle(project, config, ctx, freshToolchain) });
    onceOnly(layer, [], [{ layer: 'types', code: 'TS7006', strict: true, page: '', file: path.join(root, 'admin/src/home/app.tsx'), line: 1, column: 15, message: "Parameter 'name' implicitly has an 'any' type." }], ctx);
    expect(layer.diagnostics.map((d) => [d.code, d.line, d.message])).toEqual([['CHECK-001', 1, NONE]]);
  });
});

describe('FORMA-642: a file that the build does not load is left out in the next pass, and the rest of the app is checked', () => {
  /** What is wrong in the same page besides. */
  const REST = "import { wrong } from './plain.js';\nconsole.log(wrong);\n";
  const PLAIN = { 'src/home/plain.js': 'export const plain = 1;\n' };
  const SECOND = 'No matching export in "admin/src/home/plain.js" for import "wrong"';

  it.each(DOORS)('%s: a picture outside the app root', async (_door, door) => {
    const root = lintApp(`import logo from '../../../../shared/logo.svg';\n${REST}console.log(logo);\n`, { files: { ...PLAIN, '../../shared/logo.svg': `<svg>${SECRET}</svg>\n` } });
    expect(await build(root)).toEqual({ errors: ['No loader is configured for ".svg" files: ../../shared/logo.svg'] });
    const r = await check(root, door);
    expect(r.found).toEqual([
      ['CHECK-001', 'admin/src/home/app.tsx', 1, 18, 'No loader is configured for ".svg" files: "<outside-root>/logo.svg"'],
      ['CHECK-001', 'admin/src/home/app.tsx', 2, 10, SECOND],
    ]);
    expect(r.data.info.filter((line) => NOT_BUNDLED.test(line))).toEqual([]);
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
  });

  // Windows has no such mode, and root reads any file.
  it.skipIf(!POSIX || process.getuid?.() === 0)('a file of the app that cannot be read', async () => {
    const root = lintApp(`import { locked } from './locked';\n${REST}console.log(locked);\n`, { files: { ...PLAIN, 'src/home/locked.ts': 'export const locked = 1;\n' } });
    const locked = path.join(root, 'admin/src/home/locked.ts');
    chmodSync(locked, 0o000);
    try {
      expect(await build(root)).toEqual({ errors: ['Cannot read file "src/home/locked.ts": permission denied'] });
      const r = await check(root);
      expect(r.found.map(([, file, line, , message]) => [file, line, message])).toEqual([
        ['admin/src/home/app.tsx', 1, 'Cannot read file "admin/src/home/locked.ts": permission denied'],
        ['admin/src/home/app.tsx', 2, SECOND],
      ]);
      expect(r.data.info.filter((line) => NOT_BUNDLED.test(line))).toEqual([]);
    } finally {
      chmodSync(locked, 0o644);
    }
  });
});

describe('FORMA-586: no bundle', () => {
  const layerOf = async (root: string, esbuild: LoadedEsbuild | null, deadlineMs?: number): Promise<LintLayer> => {
    const project = findProject(root);
    const config = readBuildConfig(project)!;
    const ctx = { root, aliases: [root] };
    const toolchain = esbuild === null ? freshToolchain : { ...freshToolchain, esbuild: async () => esbuild };
    const layer = lintLayer(project, config, ctx, { bundle: await pagesBundle(project, config, ctx, toolchain, undefined, undefined, deadlineMs) });
    onceOnly(layer, [], [], ctx);
    return layer;
  };

  it('a service that never answers costs one deadline and gives one line; CHECK-101 is still looked for', async () => {
    const root = lintApp(`import './gone';\n${READ_ONCE}`);
    let builds = 0;
    const silent: LoadedEsbuild = { version: '0', file: '', build: () => (builds++, new Promise(() => {})), stop: () => {} };
    const began = Date.now();
    const layer = await layerOf(root, silent, 40);
    expect(Date.now() - began).toBeLessThan(3_000);
    expect(builds).toBe(1);
    expect(layer.info.filter((line) => NOT_BUNDLED.test(line))).toEqual(['the imports, style sheets and packages of the pages were not checked: esbuild did not bundle the pages in 1 s; forma verify build runs the real build']);
    expect(layer.diagnostics.map((d) => d.code)).toEqual(['CHECK-101']);
  });

  it.each(DOORS)('%s: esbuild is not installed: one line, and no finding of what only the build knows', async (_door, door) => {
    const root = lintApp(`import './gone';\n${READ_ONCE}`);
    for (const name of ['esbuild', '@esbuild']) rmSync(path.join(root, 'admin/node_modules', name), { recursive: true });
    rmSync(path.join(root, 'admin/node_modules/@getforma/compiler'), { recursive: true });
    const r = await check(root, door);
    expect(r.data.info.filter((line) => NOT_BUNDLED.test(line))).toEqual(['the imports, style sheets and packages of the pages were not checked: esbuild is not installed in admin/; forma verify build runs the real build']);
    expect(r).toMatchObject({ found: [], read: ['src/home/app.tsx'] });
  });

  it('a later pass that does not answer: what the earlier pass found is a finding, and the line says why the rest was not checked', async () => {
    const root = lintApp("import './broken';\n", { files: { 'src/home/broken.ts': 'export const a = ;\n' } });
    const broken = path.join(root, 'admin/src/home/broken.ts');
    let builds = 0;
    // The first pass refuses the file, as esbuild does; the second never answers.
    const esbuild: LoadedEsbuild = {
      version: '0',
      file: '',
      stop: () => {},
      build: async (options) => {
        if (builds++ > 0) return new Promise(() => {});
        let load: (args: { path: string }) => unknown = () => undefined;
        (options.plugins as Array<{ setup(build: unknown): void }>)[0].setup({ onLoad: (_o: unknown, fn: typeof load) => void (load = fn), onResolve() {} });
        load({ path: broken });
        throw Object.assign(new Error('Build failed'), { errors: [{ text: 'Unexpected ";"', pluginName: '', location: { file: broken, line: 1, column: 17, lineText: 'export const a = ;' } }] });
      },
    };
    // No real time passes: the clock is moved past the deadline.
    vi.useFakeTimers();
    try {
      const pending = layerOf(root, esbuild, 4_000);
      await vi.advanceTimersByTimeAsync(4_000);
      const layer = await pending;
      expect(layer.diagnostics.map((d) => [d.code, d.page, path.basename(d.file), d.line, d.column, d.message])).toEqual([['CHECK-001', 'home', 'broken.ts', 1, 18, 'Unexpected ";"']]);
      expect(layer.info.filter((line) => NOT_BUNDLED.test(line))).toEqual(['the imports, style sheets and packages of the pages were not checked to the end: esbuild did not bundle the pages in 4 s; forma verify build runs the real build']);
    } finally {
      vi.useRealTimers();
    }
    expect(builds).toBe(2);
  });

  it('whatever the bundle throws costs the layer its one line, on the calling thread and in the worker: never the command its answer', async () => {
    const root = lintApp(`import './gone';\n${READ_ONCE}`);
    const layer = await layerOf(root, { version: '0', file: '', build: async () => ({ get metafile(): never { throw new RangeError('Invalid string length'); } }) });
    const LINE = 'the imports, style sheets and packages of the pages were not checked: the bundle of the pages failed (RangeError); forma verify build runs the real build';
    expect(layer.info.filter((line) => NOT_BUNDLED.test(line))).toEqual([LINE]);
    expect(layer.diagnostics.map((d) => d.code)).toEqual(['CHECK-101']);
    // The same esbuild as the app's own, for the built CLI, which bundles in its worker.
    write(path.join(root, 'admin/node_modules/esbuild/lib/main.js'), "exports.build = async (options) => (options.metafile ? { get metafile() { throw new RangeError('Invalid string length'); } } : { errors: [], warnings: [] });\nexports.stop = () => {};\n");
    const r = checkBin(root);
    expect(r.body).toMatchObject({ ok: false, total: 1 });
    expect(r.body!.info.filter((line) => NOT_BUNDLED.test(line))).toEqual([LINE]);
    expect(r.exit).toBe(2);
  });

  it('an esbuild that answers without a metafile, a stand-in of the tests: the walk, without a line', async () => {
    const root = lintApp(READ_ONCE);
    const layer = await layerOf(root, { version: '0', file: '', build: async () => ({ errors: [], warnings: [] }) });
    expect(layer.info).toEqual([]);
    expect(layer.diagnostics.map((d) => d.code)).toEqual(['CHECK-101']);
  });
});

describe('FORMA-586: a mistake that another layer reports is said once', () => {
  const ctx = { root: '/app', aliases: ['/app'] };
  const finding = (layer: RawDiagnostic['layer'], code: string, file: string, line: number, message: string): RawDiagnostic => ({ layer, code, strict: true, page: 'home', file, line, column: 1, message });
  /** A layer that holds one finding of the bundle, as the lint layer leaves it for onceOnly. */
  const holding = (kind: LintLayer['refused'][number]['kind'], d: RawDiagnostic, parsed = true): LintLayer => ({ state: 'ran', info: [], diagnostics: [], refused: [{ d, kind, raw: d.message, parsed }], refusedAt: 0, unparsed: [], outside: new Set() });
  const kept = (layer: LintLayer, compiler: RawDiagnostic[], types: RawDiagnostic[]) => {
    onceOnly(layer, compiler, types, ctx);
    return layer.diagnostics.length;
  };
  const GONE = finding('lint', 'CHECK-001', '/app/a.ts', 3, 'Could not resolve "./gone"');
  const WRONG = finding('lint', 'CHECK-001', '/app/a.js', 3, 'No matching export in "b.js" for import "wrong"');
  const SYNTAX = finding('lint', 'CHECK-001', '/app/a.ts', 3, 'Unexpected ";"');
  const SERVER = finding('lint', 'BUILD-808', '/app/a.ts', 3, 'Server functions ("use server") were removed.');

  it('what the compiler layer reports at the same file and line in the same words', () => {
    expect(kept(holding('other', GONE), [{ ...GONE, layer: 'compiler' }], [])).toBe(0);
    expect(kept(holding('other', GONE), [{ ...GONE, layer: 'compiler', line: 4 }], [])).toBe(1);
    expect(kept(holding('other', GONE), [{ ...GONE, layer: 'compiler', message: 'another' }], [])).toBe(1);
    expect(kept(holding('other', GONE), [], [finding('types', 'TS2307', '/app/a.ts', 3, "Cannot find module './gone'")])).toBe(1);
  });

  it('an error of linking on a line where the types layer reports one', () => {
    expect(kept(holding('link', WRONG), [], [finding('types', 'TS2305', '/app/a.js', 3, 'no exported member')])).toBe(0);
    expect(kept(holding('link', WRONG), [], [finding('types', 'TS2305', '/app/a.js', 9, 'no exported member')])).toBe(1);
    expect(kept(holding('link', WRONG), [], [])).toBe(1);
  });

  it("a syntax error in a file that another layer reports: where forma's parser could not read it either, or on that line", () => {
    const typed = finding('types', 'TS1109', '/app/a.ts', 9, 'Expression expected.');
    expect(kept(holding('syntax', SYNTAX, false), [], [typed])).toBe(0);
    expect(kept(holding('syntax', SYNTAX, true), [], [typed])).toBe(1);
    expect(kept(holding('syntax', SYNTAX, true), [], [{ ...typed, line: 3 }])).toBe(0);
    expect(kept(holding('syntax', SYNTAX, false), [], [])).toBe(1);
  });

  it("a 'use server' directive that the compiler layer reports", () => {
    expect(kept(holding('server', SERVER), [finding('compiler', 'BUILD-808', '/app/a.ts', 3, 'its own words')], [])).toBe(0);
    expect(kept(holding('server', SERVER), [finding('compiler', 'BUILD-501', '/app/a.ts', 3, 'a signal')], [])).toBe(1);
  });

  it('a server-rendered page: esbuild is asked twice, and the answer has each mistake once', async () => {
    const root = lintApp("import './gone';\nimport { wrong } from './plain.js';\nimport 'reader';\nconsole.log(wrong);\n", { files: { 'src/home/plain.js': 'export const plain = 1;\n', ...READER }, ssr: true });
    const { data } = await check(root);
    expect(data.diagnostics.map((d) => [d.code, d.layer, d.file, d.line])).toEqual([
      ['CHECK-001', 'compiler', 'admin/src/home/app.tsx', 1],
      ['CHECK-001', 'lint', 'admin/src/home/app.tsx', 2],
      ['CHECK-001', 'lint', 'admin/src/home/app.tsx', 3],
    ]);
  }, 60_000);
});
