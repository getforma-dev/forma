// BB-266 (3.2.5 bug hunt, round 2, B.2): a package.json inside the app with a
// comment or a trailing comma, in a linked package or in a folder above a
// module. npm and esbuild read it as strict JSON, so the build fails; check read
// it as it reads tsconfig.json, which may hold both, and said "no findings".

import { rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { build, check, DOORS, lintApp, READ_ONCE, tsconfig, type Given } from '../lint-app.js';
import { installRealEsbuild } from './r2-fixtures.js';

const UI = '{\n  "name": "@acme/ui",\n  "main": "src/index.tsx",\n}\n';
const NO_COMMA = 'JSON does not support trailing commas';
const HOME = "import { Counter } from '@acme/ui';\nconsole.log(Counter);\n";

function app(home: string, files: Given['files'] = {}, more: Given = {}): string {
  const root = lintApp(home, {
    links: { 'node_modules/@acme/ui': '../../packages/ui' },
    ...more,
    files: { 'packages/ui/package.json': UI, 'packages/ui/src/index.tsx': READ_ONCE, ...files },
  });
  installRealEsbuild(path.join(root, 'admin'));
  return root;
}

describe.each(DOORS)('BB-266, %s: a package.json that the build refuses is CHECK-001 at the file', (_door, door) => {
  it.each([
    ['a trailing comma', UI, 3, NO_COMMA],
    ['a comment', '{ "main": "src/index.tsx" } // ours\n', 1, 'JSON does not support comments'],
  ])('%s, in a linked package: one finding, and its files are read all the same', async (_what, text, line, message) => {
    const root = app(HOME, { 'packages/ui/package.json': text });
    expect(await build(root)).toEqual({ errors: expect.arrayContaining([message]) });
    const r = await check(root, door);
    expect(r).toMatchObject({ found: [['CHECK-001', 'admin/packages/ui/package.json', line, expect.any(Number), message]], unread: [], read: ['packages/ui/src/index.tsx'] });
    expect(r.data.ok).toBe(false);
  });
});

describe('BB-266: every package.json that the build reads', () => {
  const BAD = '{ "private": true, }\n';
  it.each([
    ['above a module', "import './ui/part';\n", { 'src/home/ui/part.ts': 'export {};\n', 'src/home/ui/package.json': BAD }, 'src/home/ui/package.json'],
    ['above a module, by two folders', "import './ui/part';\n", { 'src/home/ui/part.ts': 'export {};\n', 'src/package.json': BAD }, 'src/package.json'],
    ['above imported JSON', "import a from './data/a.json';\nconsole.log(a);\n", { 'src/home/data/a.json': '{}', 'src/home/data/package.json': BAD }, 'src/home/data/package.json'],
    ['above imported text', "import a from './data/a.txt';\nconsole.log(a);\n", { 'src/home/data/a.txt': 'a', 'src/home/data/package.json': BAD }, 'src/home/data/package.json'],
    ['that leads a folder to a file elsewhere', "import './ui';\n", { 'src/home/part.ts': 'export {};\n', 'src/home/ui/package.json': '{ "main": "../part.ts", }' }, 'src/home/ui/package.json'],
    ['that leads a #name', "import '#part';\n", { 'src/home/part.ts': 'export {};\n', 'src/package.json': '{ "imports": { "#part": "./home/part.ts" }, }' }, 'src/package.json'],
    ['with nothing in it', "import './ui/part';\n", { 'src/home/ui/part.ts': 'export {};\n', 'src/home/ui/package.json': '' }, 'src/home/ui/package.json'],
  ])('one %s: CHECK-001', async (_which, home, files, at) => {
    const root = app(home, files as Given['files']);
    expect(await build(root)).toEqual({ errors: expect.any(Array) });
    expect((await check(root)).found.map(([code, file]) => [code, file])).toEqual([['CHECK-001', `admin/${at}`]]);
  });

  it('that of the app root, above admin/', async () => {
    const root = app("export {};\n");
    write(path.join(root, 'package.json'), BAD);
    expect(await build(root)).toEqual({ errors: [NO_COMMA] });
    expect((await check(root)).found.map(([code, file]) => [code, file])).toEqual([['CHECK-001', 'package.json']]);
  });

  it.each([
    ['one that no module lies under', "import './part';\n", { 'src/home/ui/package.json': BAD }],
    ['one that only an import in dropped code leads to', "import './part';\nif (false) import('./ui');\n", { 'src/home/ui/index.ts': 'export {};\n', 'src/home/ui/package.json': BAD }],
    ['one that only an unused import leads to', "import './part';\nimport x from './ui';\n", { 'src/home/ui/index.ts': 'export default 1;\n', 'src/home/ui/package.json': BAD }],
    ['one of a folder beside the file that is taken', "import './part';\n", { 'src/home/part/index.ts': 'export {};\n', 'src/home/part/package.json': BAD }],
    ['a tsconfig.json with comments and trailing commas', "import '@/part';\n", { 'tsconfig.json': tsconfig({ paths: { '@/*': ['./src/home/*'] } }).replace(/}$/, ',} // ours') }],
    ['strict JSON', HOME, { 'packages/ui/package.json': UI.replace(',\n}', '\n}').replace(/^/, '\uFEFF') }],
  ])('control: %s', async (_which, home, files) => {
    const root = app(home, { 'src/home/part.ts': 'export {};\n', ...(files as Given['files']) });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    expect((await check(root)).found).toEqual([]);
  });

  it('control: an installed package is not the app\'s', async () => {
    const files = { 'node_modules/words/package.json': '{ "main": "index.js", }', 'node_modules/words/index.js': 'export default 1;\n' };
    expect((await check(app("import words from 'words';\nconsole.log(words);\n", files))).found).toEqual([]);
  });

  it('two pages and many modules: one finding', async () => {
    const root = app(`${HOME}import '@acme/ui/src/more';\n`, { 'packages/ui/src/more.ts': 'export {};\n' });
    write(path.join(root, 'admin/src/about/app.tsx'), HOME);
    expect((await check(root)).found).toHaveLength(1);
  });

  it.each([
    ['by the name of a linked package, which the compiler layer does not follow', HOME, {}, 'admin/packages/ui/package.json'],
    ['by a path, which it does', "import './ui';\n", { 'src/home/ui/index.ts': 'export {};\n', 'src/home/ui/package.json': BAD }, 'admin/src/home/ui/package.json'],
  ])('a server-rendered page, %s: one finding', async (_how, home, files, at) => {
    const { data } = await check(app(home, files as Given['files'], { ssr: true }));
    expect(data.diagnostics.filter((d) => d.code !== 'CHECK-101').map((d) => [d.code, d.file])).toEqual([['CHECK-001', at]]);
  }, 60_000);

  // FORMA-586: the line named the one file. Where esbuild cannot be asked there is no bundle at all now, and one line says so of every page.
  it('where esbuild could not be asked, a line says that the imports were not checked', async () => {
    const root = lintApp("import './ui/part';\n", { files: { 'src/home/ui/part.ts': 'export {};\n', 'src/home/ui/package.json': BAD } });
    rmSync(path.join(root, 'admin/node_modules/esbuild'), { recursive: true });
    const { data } = await check(root);
    expect(data.total).toBe(0);
    expect(data.info).toContainEqual(expect.stringMatching(/^the imports, style sheets and packages of the pages were not checked: esbuild is not installed/));
  });
});
