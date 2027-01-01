// BB-257 (3.2.5 bug hunt, D.2): the build fails on an import of a file that
// esbuild has no loader for, such as an .svg. check gave CHECK-001 where it is
// written as a relative path, and "no findings" where it goes by an alias of
// tsconfig.json, a #name of package.json or the name of a package. What counts is
// the file that the import leads to, wherever it is and however the import is
// written. Its name is enough: a file outside the app root is not read.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, tsconfig, type Given } from '../lint-app.js';
import { installRealEsbuild } from './r2-fixtures.js';

const GIVEN: Given = {
  files: {
    'src/home/logo.svg': '<svg/>\n',
    'src/home/sheet.css': 'p { color: red }\n',
    'src/home/data.json': '{}\n',
    'src/home/words.txt': 'hi\n',
    'tsconfig.json': tsconfig({ paths: { '@/*': ['./src/home/*'], '@shared/*': ['../../../packages/*'] } }),
    'package.json': JSON.stringify({ name: 'admin', dependencies: { '@getforma/core': '3.2.0' }, imports: { '#img/*': './src/home/*' } }),
    'packages/ui/package.json': JSON.stringify({ name: '@acme/ui', main: 'index.js' }),
    'packages/ui/index.js': "import './logo.svg';\nimport './gone';\n",
    'packages/ui/logo.svg': '<svg/>\n',
    'node_modules/icons/package.json': JSON.stringify({ name: 'icons', exports: { './*': './svg/*', './drawn/*.svg': './drawn/*.js' } }),
    'node_modules/icons/svg/bell.svg': '<svg/>\n',
    'node_modules/icons/drawn/bell.svg': '<svg/>\n',
    'node_modules/icons/drawn/bell.js': 'export default 1;\n',
    '../../../packages/far/package.json': JSON.stringify({ name: '@acme/far', main: 'index.js' }),
    '../../../packages/far/logo.svg': '<svg/>\n',
  },
  links: { 'node_modules/@acme/ui': '../../packages/ui', 'node_modules/@acme/far': '../../../../../packages/far' },
};
const NO_LOADER = 'No loader is configured for ".svg" files';
const using = (from: string) => `import logo from '${from}';\nconsole.log(logo);\n`;

describe.each(DOORS)('BB-257, %s: an import of a file that esbuild has no loader for is CHECK-001', (_door, door) => {
  it.each([
    ['a relative path', './logo.svg', 'admin/src/home/logo.svg'],
    ['an alias of tsconfig.json', '@/logo.svg', 'admin/src/home/logo.svg'],
    ["a #name of package.json's imports", '#img/logo.svg', 'admin/src/home/logo.svg'],
    ["a linked package's name", '@acme/ui/logo.svg', 'admin/packages/ui/logo.svg'],
    ["an installed package's name", 'icons/bell.svg', 'admin/node_modules/icons/svg/bell.svg'],
    ['a relative path into node_modules', '../../node_modules/icons/svg/bell.svg', 'admin/node_modules/icons/svg/bell.svg'],
    ['a relative path out of the app root', '../../../../../packages/far/logo.svg', '"<outside-root>/logo.svg"'],
    ['an alias out of the app root', '@shared/far/logo.svg', '"<outside-root>/logo.svg"'],
    ['the name of a package that is linked in from outside the app root', '@acme/far/logo.svg', '"<outside-root>/logo.svg"'],
  ])('by %s', async (_how, from, file) => {
    const root = lintApp(using(from), GIVEN);
    expect(await build(root)).toEqual({ errors: [expect.stringContaining(NO_LOADER)] });
    const r = await check(root, door);
    // One finding, no line about a file that was not read, and no path of this machine.
    expect(r).toMatchObject({ found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 18, `${NO_LOADER}: ${file}`]], unread: [], data: { ok: false } });
    expect(JSON.stringify(r.data)).not.toContain(path.basename(path.resolve(root, '..', '..')));
  });
});

describe('BB-257: the file is judged where the build opens it', () => {
  it.each([
    ['import() that handles its failure', "import('@/logo.svg').catch(() => {});\n"],
    ['import() in a try', "export async function f() { try { await import('./logo.svg'); } catch {} }\n"],
  ])('%s: the build fails all the same', async (_what, home) => {
    const root = lintApp(home, GIVEN);
    expect(await build(root)).toEqual({ errors: [expect.stringContaining(NO_LOADER)] });
    expect((await check(root)).found.map(([code]) => code)).toEqual(['CHECK-001']);
  });

  it.each([
    ['unused', "import logo from '@/logo.svg';\n"],
    ['a type import', "import type logo from '#img/logo.svg';\nexport const a = 1 as unknown as typeof logo;\n"],
    ['with an import attribute', "import logo from '@/logo.svg' with { type: 'text' };\nconsole.log(logo);\n"],
    ['in code that the build drops', "if (false) import('@/logo.svg');\n"],
    ["esbuild's own kinds", "import '@/sheet.css';\nimport data from '#img/data.json';\nimport words from '@/words.txt';\nconsole.log(data, words);\n"],
    ['a name for which the package gives a script', "import bell from 'icons/drawn/bell.svg';\nconsole.log(bell);\n"],
  ])('control: %s', async (_what, home) => {
    const root = lintApp(home, GIVEN);
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    // A style sheet that a page imports has its note (CHECK-104, BB-297).
    expect((await check(root)).data).toMatchObject({ ok: true, total: home.includes('.css') ? 1 : 0 });
  });

  // FORMA-586: forma reads no package.json outside the root, so it said nothing of this name. The build's own esbuild says that it leads nowhere.
  it('what a package from outside the root gives for a name is esbuild\'s to say: a file that is not there is CHECK-001, and the package keeps its line', async () => {
    const root = lintApp(using('@acme/far/gone.svg'), GIVEN);
    expect(await build(root)).toEqual({ errors: ['Could not resolve "@acme/far/gone.svg"'] });
    expect(await check(root)).toMatchObject({ found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 18, 'Could not resolve "@acme/far/gone.svg"']], unread: [expect.stringMatching(/package @acme\/far .*outside the app root/)] });
  });
});

describe('BB-257: a server-rendered page', () => {
  // The compiler layer follows no name of a package: the lint says what fails behind one, and leaves it the others.
  it.each([
    ['an alias', "import '@/logo.svg';\n", 'compiler', 'admin/src/home/app.tsx', NO_LOADER],
    ['an alias out of the app root', "import '@shared/far/logo.svg';\n", 'compiler', 'admin/src/home/app.tsx', NO_LOADER],
    ["a linked package's name", "import '@acme/ui/logo.svg';\n", 'lint', 'admin/src/home/app.tsx', NO_LOADER],
    ['the name of a package from outside the app root', "import '@acme/far/logo.svg';\n", 'lint', 'admin/src/home/app.tsx', NO_LOADER],
    ["an installed package's name", "import 'icons/bell.svg';\n", 'lint', 'admin/src/home/app.tsx', NO_LOADER],
    ['a file that is not there, in a linked package', "import '@acme/ui/part';\n", 'lint', 'admin/packages/ui/part.ts', 'Could not resolve "./gone"'],
  ])('%s: the build fails on it, and it is one finding', async (_how, home, layer, file, message) => {
    const root = lintApp(home, { ...GIVEN, files: { ...GIVEN.files, 'packages/ui/part.ts': "import './gone';\n" }, ssr: true });
    installRealEsbuild(path.join(root, 'admin'));
    expect(await build(root)).toEqual({ errors: [expect.stringContaining(message)] });
    const { data } = await check(root);
    expect(data.diagnostics.map((d) => [d.code, d.layer, d.file, d.line])).toEqual([['CHECK-001', layer, file, 1]]);
    expect(data.diagnostics[0].message).toContain(message);
  }, 60_000);
});
