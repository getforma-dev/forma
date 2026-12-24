// BB-243 (3.2.4 bug hunt, B.2): check's lint followed relative imports only. A
// counter that never updates (CHECK-101) was "no findings" in a component that
// a page imports by a tsconfig alias (`@/w/c`), or by the name of a local
// package that npm links from inside the app root (`npm i ./packages/ui`). The
// app's build is the judge: a file that the real esbuild bundles from inside
// the app root is a file the lint reads. An import that names an alias or such
// a package and leads to no file is named in one info line.

import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { CheckData } from '../../src/core/render.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

const esbuild = await import('esbuild');
afterAll(() => esbuild.stop());

/** Every file of the table holds this: the files with a finding are the files the lint read. */
const READ_ONCE = "import { createSignal, h } from '@getforma/core';\nexport function Counter() {\n  const [n, setN] = createSignal(0);\n  return <p onClick={() => setN(n() + 1)}>{n()}</p>;\n}\n";
const paths = (table: Record<string, string[]>, more: object = {}) => JSON.stringify({ compilerOptions: { paths: table, ...more } });

/** A linked package, admin/packages/<name>, with these files that read a signal once. */
const pkg = (name: string, manifest: object, ...files: string[]) => ({
  [`packages/${name}/package.json`]: JSON.stringify({ name: `@acme/${name}`, version: '1.0.0', ...manifest }),
  ...Object.fromEntries(files.map((file) => [`packages/${name}/${file}`, READ_ONCE])),
});

interface Case {
  /** What the home page imports. */
  from: string;
  /** Files under admin/. */
  files: Record<string, string>;
  /** The files under admin/ that the build bundles. */
  bundles?: string[];
}

/** The app of a case: two browser pages, and each of admin/packages linked in admin/node_modules/@acme, as npm does. */
function app({ from, files }: Case): string {
  const root = makeCheckApp(path.join(tempDir(), 'app'), { home: `import * as all from '${from}';\nconsole.log(all);\n`, about: '' }, BUILD_TS.replace('ssr: true', 'ssr: false'));
  const admin = path.join(root, 'admin');
  for (const [name, text] of Object.entries(files)) write(path.join(admin, ...name.split('/')), text);
  for (const name of new Set(Object.keys(files).flatMap((file) => /^packages\/([^/]+)/.exec(file)?.[1] ?? []))) {
    mkdirSync(path.join(admin, 'node_modules', '@acme'), { recursive: true });
    symlinkSync(path.join(admin, 'packages', name), path.join(admin, 'node_modules', '@acme', name), 'junction');
  }
  return root;
}

/** The files of the app root outside node_modules that esbuild bundles with the home page, called as the app's build calls it; null when it cannot. */
async function bundled(root: string): Promise<string[] | null> {
  const admin = path.join(root, 'admin');
  try {
    const { metafile } = await esbuild.build({ entryPoints: ['src/home/app.tsx'], absWorkingDir: admin, bundle: true, write: false, metafile: true, outdir: 'out', format: 'esm', target: 'es2022', jsx: 'transform', jsxFactory: 'h', external: ['@getforma/core'], logLevel: 'silent' });
    return Object.keys(metafile.inputs).filter((file) => file !== 'src/home/app.tsx' && !file.includes('node_modules')).sort();
  } catch {
    return null;
  }
}

const DOORS: Array<[string, (root: string) => Promise<CheckData>]> = [
  ['the shell', async (root) => JSON.parse((await forma(root, ['check', '--json', '--no-types'])).out) as CheckData],
  ['forma mcp', async (root) => (await call(await connect(root), 'check', { noTypes: true })).structuredContent as unknown as CheckData],
];

async function check(root: string, door = DOORS[0][1]) {
  const data = await door(root);
  expect(data.diagnostics.filter((d) => d.code !== 'CHECK-101')).toEqual([]);
  return { read: data.diagnostics.map((d) => d.file.replace(/^admin\//, '')).sort(), unread: data.info.filter((line) => /not check/.test(line)), info: data.info };
}

const TABLE: Array<[string, Case]> = [
  ['a relative path', { from: '../w/c', files: { 'src/w/c.tsx': READ_ONCE }, bundles: ['src/w/c.tsx'] }],
  ['a relative path to the script a file becomes', { from: '../w/c.js', files: { 'src/w/c.tsx': READ_ONCE }, bundles: ['src/w/c.tsx'] }],
  ['a tsconfig alias', { from: '@/w/c', files: { 'tsconfig.json': paths({ '@/*': ['./src/*'] }), 'src/w/c.tsx': READ_ONCE }, bundles: ['src/w/c.tsx'] }],
  [
    'an alias of a config that tsconfig.json extends',
    { from: '@/w/c', files: { 'tsconfig.json': '{\n  // shared\n  "extends": "../tsconfig.base", "compilerOptions": { "strict": true, },\n}\n', '../tsconfig.base.json': paths({ '@/*': ['admin/src/*'] }, { baseUrl: '.' }), 'src/w/c.tsx': READ_ONCE }, bundles: ['src/w/c.tsx'] },
  ],
  ["the folder that tsconfig's baseUrl names", { from: 'w/c', files: { 'tsconfig.json': paths({}, { baseUrl: 'src' }), 'src/w/c.tsx': READ_ONCE }, bundles: ['src/w/c.tsx'] }],
  ['the more exact of two aliases', { from: '@/w/c', files: { 'tsconfig.json': paths({ '@/*': ['./src/*'], '@/w/*': ['./gone/*', './wide/*'] }), 'src/w/c.tsx': READ_ONCE, 'wide/c.tsx': READ_ONCE }, bundles: ['wide/c.tsx'] }],
  ["package.json's imports", { from: '#w/c', files: { 'src/package.json': '{ "imports": { "#w/*": "./w/*.tsx" } }', 'src/w/c.tsx': READ_ONCE }, bundles: ['src/w/c.tsx'] }],
  ['a linked package by its name', { from: '@acme/ui', files: pkg('ui', { exports: { '.': { types: './index.d.ts', import: './src/index.tsx' } } }, 'src/index.tsx', 'index.tsx'), bundles: ['packages/ui/src/index.tsx'] }],
  ['a linked package with no exports', { from: '@acme/ui', files: pkg('ui', { module: './src/main.js', main: './index.js' }, 'src/main.tsx', 'index.tsx'), bundles: ['packages/ui/src/main.tsx'] }],
  ['a linked package whose alias leads to its declarations', { from: '@acme/ui', files: { ...pkg('ui', { main: 'src/index.tsx' }, 'src/index.tsx'), 'packages/ui/index.d.ts': 'export {};\n', 'tsconfig.json': paths({ '@acme/ui': ['./packages/ui/index.d.ts'] }) }, bundles: ['packages/ui/src/index.tsx'] }],
  ['a linked package with an index only', { from: '@acme/ui', files: pkg('ui', {}, 'index.tsx'), bundles: ['packages/ui/index.tsx'] }],
  ['a linked package by a subpath of its exports', { from: '@acme/ui/button', files: pkg('ui', { exports: { '.': './index.tsx', './*': './src/*.tsx' } }, 'src/button.tsx', 'index.tsx'), bundles: ['packages/ui/src/button.tsx'] }],
  ['a linked package by a subpath that is a file', { from: '@acme/ui/button', files: pkg('ui', { main: 'index.tsx' }, 'button.tsx', 'index.tsx'), bundles: ['packages/ui/button.tsx'] }],
  [
    'what a linked package imports itself',
    {
      from: '@acme/ui',
      files: { ...pkg('ui', { main: 'index.tsx' }, 'src/a.tsx'), 'packages/ui/index.tsx': `import '@/a';\nimport '@acme/icons';\n${READ_ONCE}`, 'packages/ui/tsconfig.json': paths({ '@/*': ['./src/*'] }), ...pkg('icons', {}, 'index.tsx') },
      bundles: ['packages/icons/index.tsx', 'packages/ui/index.tsx', 'packages/ui/src/a.tsx'],
    },
  ],
  ['a third-party package', { from: 'clicker', files: { 'node_modules/clicker/index.jsx': READ_ONCE }, bundles: [] }],
  ['a third-party package that an alias for anything matches', { from: 'clicker', files: { 'tsconfig.json': paths({ '*': ['./types/*'] }), 'node_modules/clicker/index.jsx': READ_ONCE }, bundles: [] }],
  ['an alias to nowhere', { from: '@/gone', files: { 'tsconfig.json': paths({ '@/*': ['./src/*'] }) } }],
  ['a linked package whose entry is not there', { from: '@acme/ui', files: pkg('ui', { exports: './dist/index.js' }, 'src/index.tsx') }],
  ['a linked package that is not built yet, and has only its types', { from: '@acme/ui', files: pkg('ui', { exports: { '.': { types: './src/index.tsx', import: './dist/index.js' } } }, 'src/index.tsx') }],
  ['a linked package whose exports give only types', { from: '@acme/ui', files: pkg('ui', { exports: { types: './src/index.tsx' } }, 'src/index.tsx') }],
  ["a name of package.json's imports that is a dependency", { from: '#clicker', files: { 'package.json': '{ "dependencies": { "@getforma/core": "3.2.0" }, "imports": { "#clicker": "clicker" } }', 'node_modules/clicker/index.jsx': READ_ONCE }, bundles: [] }],
  ["a name of package.json's imports that is a linked package", { from: '#ui/button', files: { 'package.json': '{ "dependencies": { "@getforma/core": "3.2.0" }, "imports": { "#ui/*": "@acme/ui/*" } }', ...pkg('ui', { main: 'index.tsx' }, 'button.tsx', 'index.tsx') }, bundles: ['packages/ui/button.tsx'] }],
];

describe.each(DOORS)('BB-243, %s: the lint reads what the build bundles', (_door, door) => {
  it.each(TABLE)('%s', async (_form, given) => {
    const root = app(given);
    const { bundles = null } = given;
    expect(await bundled(root)).toEqual(bundles);
    const r = await check(root, door);
    expect(r.read).toEqual(bundles ?? []);
    // The build fails on what it cannot find; the lint says what it did not check.
    expect(r.unread).toEqual(bundles === null ? [expect.stringContaining(given.from)] : []);
  });
});

describe('BB-243: nothing outside the app root is read for it', () => {
  /** An app whose alias is in a config above its root. */
  const above = { from: '@/w/c', files: { 'tsconfig.json': '{ "extends": "../../base.json" }', '../../base.json': paths({ '@/*': ['./app/admin/src/*'] }), 'src/w/c.tsx': `import '@/w/d';\n${READ_ONCE}`, 'src/w/d.tsx': READ_ONCE } };

  it('an alias in a config outside: its imports are not checked, and one line says so', async () => {
    const root = app(above);
    write(path.join(root, 'admin', 'src', 'about', 'app.tsx'), "import '@/w/d';\n");
    expect(await bundled(root)).toEqual(['src/w/c.tsx', 'src/w/d.tsx']);
    const r = await check(root);
    expect(r.read).toEqual([]);
    expect(r.unread).toEqual([expect.stringContaining('@/w/c')]);
  });

  it('an alias that leads outside: the file is named', async () => {
    const root = app({ from: '@shared/c', files: { 'tsconfig.json': paths({ '@shared/*': ['../../shared/*'] }), '../../shared/c.tsx': READ_ONCE } });
    const r = await check(root);
    expect(r.read).toEqual([]);
    expect(r.info.filter((line) => line.includes('outside the app root'))).toEqual([expect.stringContaining('<outside-root>/c.tsx')]);
  });

  it('control: an import that the build drops, of a type alone, gets no line', async () => {
    const root = app(above);
    write(path.join(root, 'admin', 'src', 'home', 'app.tsx'), "import { Shape } from '@/shapes';\nimport type { Other } from '@/others';\nexport const shape = {} as Shape & Other;\n");
    expect((await check(root)).unread).toEqual([]);
  });
});

describe('BB-243: a package.json made to break it', () => {
  it('exports nested without end: the package was not checked, and check answers', async () => {
    const root = app({ from: '@acme/ui', files: pkg('ui', {}, 'index.tsx') });
    const levels = 20_000;
    write(path.join(root, 'admin', 'packages', 'ui', 'package.json'), `{ "name": "@acme/ui", "exports": ${'{"import":'.repeat(levels)}"./index.tsx"${'}'.repeat(levels)} }`);
    const r = await check(root);
    expect(r).toMatchObject({ read: [], unread: [expect.stringContaining('@acme/ui')] });
  });
});

describe('BB-243: a file of a linked package that forma cannot parse', () => {
  it("is said on a server-rendered page too: the compiler layer follows no package's name", async () => {
    const root = app({ from: '@acme/ui', files: { ...pkg('ui', { main: 'index.js' }), 'packages/ui/index.js': "import './part';\n", 'packages/ui/part.js': 'const x = (;\n' } });
    write(path.join(root, 'admin', 'build.ts'), BUILD_TS);
    expect((await check(root)).unread).toEqual([expect.stringContaining('admin/packages/ui/part.js')]);
  });
});
