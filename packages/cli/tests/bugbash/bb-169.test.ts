// BB-169 (bug bash round 6, C.5): `forma check` said "no findings" of a browser
// page that imports a file that is not there (`import './polyfills'`), where a
// server-rendered page gets CHECK-001 and the app's build fails. A relative
// import in a browser page's modules that resolves to no file is the page's
// CHECK-001, where it is written. What the build takes is no finding: each case
// is asked of the real esbuild as well, with the build's own options.

import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { explainOwnCode } from '../../src/commands/explain.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { checkText } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, installRealEsbuild, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { build as firstPass } from '../lint-app.js';

const esbuild = await import('esbuild');
afterAll(() => esbuild.stop());

const BROWSER = BUILD_TS.replace('ssr: true', 'ssr: false');

/** An app of two browser pages, the first holding `home`, with these files beside it. */
/** An admin/package.json that names left-pad: since BB-301 check is silent about a package that is not installed only there. */
const NAMED = { '../../package.json': '{ "name": "admin", "dependencies": { "left-pad": "^1.3.0" } }\n' };

function app(home: string, files: Record<string, string> = {}): string {
  const root = makeCheckApp(tempDir(), { home }, BROWSER);
  // FORMA-586: what the build refuses is the app's own esbuild's to say, so the app has the real one.
  installRealEsbuild(path.join(root, 'admin'));
  for (const [name, text] of Object.entries(files)) write(path.join(root, 'admin', 'src', 'home', ...name.split('/')), text);
  return root;
}

async function check(root: string) {
  const { exit, data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { exit, data, found: data.diagnostics.map((d) => [d.code, d.severity, d.layer, d.page, d.file, d.line, d.column, d.message]) };
}

/** What esbuild says of the page, as the app's build calls it. */
async function build(root: string): Promise<string[]> {
  try {
    await esbuild.build({ entryPoints: [path.join(root, 'admin', 'src', 'home', 'app.tsx')], bundle: true, write: false, outdir: path.join(root, 'out'), format: 'esm', packages: 'external', jsx: 'transform', jsxFactory: 'h', minify: true, logLevel: 'silent' });
    return [];
  } catch (err) {
    return (err as { errors: Array<{ text: string }> }).errors.map((e) => e.text);
  }
}

const GONE = 'Could not resolve "./gone"';

describe("BB-169: a relative import that resolves to no file is a browser page's CHECK-001", () => {
  it.each([
    ['for its side effect', "import './gone';\n", 1, 8],
    ['by name', "import { a } from './gone';\nconsole.log(a);\n", 1, 19],
    ['of a component', "import { Card } from './gone';\nexport const view = <Card />;\n", 1, 22],
    ['of a class it extends', "\nimport { Base } from './gone';\nexport class X extends Base {}\n", 2, 22],
    ['exported again', "export { a } from './gone';\n", 1, 19],
    ['exported whole', "export * from './gone';\n", 1, 15],
    ['import()', "export const later = () => import('./gone');\n", 1, 35],
  ])('%s', async (_what, home, line, column) => {
    const root = app(home);
    expect(await build(root)).toEqual([GONE]);
    const r = await check(root);
    expect(r.found).toEqual([['CHECK-001', 'error', 'lint', 'home', 'admin/src/home/app.tsx', line, column, GONE]]);
    expect(r.exit).toBe(2);
    expect(checkText(r.data)).toContain(`admin/src/home/app.tsx:${line}:${column} CHECK-001`);
  });

  it('in a module the page imports, once for the two pages that reach it', async () => {
    const root = app("import './parts/list';\n", { 'parts/list.ts': "export const list = [];\nimport '../gone.js';\n" });
    write(path.join(root, 'admin', 'src', 'about', 'app.tsx'), "import '../home/parts/list';\n");
    const r = await check(root);
    expect(r.found).toEqual([['CHECK-001', 'error', 'lint', 'home', 'admin/src/home/parts/list.ts', 2, 8, 'Could not resolve "../gone.js"']]);
  });

  it.each([
    ['a type import', "import type { A } from './gone';\nexport const a = 1 as unknown as A;\n"],
    ['a name that only a type uses', "import { A } from './only';\nexport const a: A = 1;\nexport const b = { A: a }.A;\n"],
    ['a name that nothing uses', "import { A } from './gone';\n"],
    ['a class that it implements', "import { A } from './only';\nexport class X implements A {}\n"],
    ['an import() whose failure it handles', "import('./gone').catch(() => {});\nexport async function f() {\n  try {\n    await import('./gone');\n  } catch {}\n}\n"],
    ['a file by its other names', "import './real';\nimport './real.js';\nimport './view.jsx';\nimport './real.ts?x';\nimport './folder';\nimport '.';\nimport './sheet';\nimport './data.json';\n"],
    ['a package', "import 'left-pad';\n"],
  ])('control: %s', async (_what, home) => {
    const root = app(home, { ...NAMED, 'only.d.ts': 'export type A = number;\n', 'real.ts': '', 'view.tsx': '', 'folder/index.tsx': '', 'index.ts': '', 'sheet.css': 'p { color: red }\n', 'data.json': '{}\n' });
    expect(await build(root)).toEqual([]);
    const r = await check(root);
    // A style sheet that a page imports has its note (CHECK-104, BB-297).
    expect(r.found.map(([code, severity]) => [code, severity])).toEqual(home.includes('./sheet') ? [['CHECK-104', 'note']] : []);
    expect(r.exit).toBe(0);
  });
});

// FORMA-586: these three were controls, "no findings", judged against a build with `packages: 'external'` and `minify`.
// The first pass of the app's build has neither (@getforma/build 3.2 assertNoServerFunctions), and fails on each:
// tried with the real 3.2.0 build on 2026-12-31. check makes that pass now, so each is CHECK-001.
describe("BB-169: what only a minified build, or one that leaves packages out, would take", () => {
  it.each([
    ['a name with a dot in front that is no path, and no package that npm could install', "import 'left-pad';\nimport '.hidden';\n", 2, 8, 'Could not resolve ".hidden"'],
    ['import() on a const that is false', "const DEBUG = false;\nexport const a = DEBUG ? import('./gone') : null;\n", 2, 33, GONE],
    ['import() on NODE_ENV', "declare const process: { env: Record<string, string> };\nif (process.env.NODE_ENV !== 'production') import('./gone');\n", 2, 51, GONE],
  ])('%s: the first pass of the build fails, and it is CHECK-001', async (_what, home, line, column, message) => {
    const root = app(home, NAMED);
    expect(await firstPass(root)).toMatchObject({ errors: expect.arrayContaining([message]) });
    const r = await check(root);
    expect(r.found).toEqual([['CHECK-001', 'error', 'lint', 'home', 'admin/src/home/app.tsx', line, column, message]]);
    expect(r.exit).toBe(2);
  });
});

describe.skipIf(process.platform === 'win32')('BB-169: the build reads an import from the real path of the file that holds it', () => {
  /** A browser app with a linked file (theme.ts) and a linked folder (ui), each leading to admin/lib. */
  function linked(home: string, files: Record<string, string>): string {
    const root = app(home);
    for (const [name, text] of Object.entries(files)) write(path.join(root, 'admin', ...name.split('/')), text);
    symlinkSync('../../lib/theme.ts', path.join(root, 'admin', 'src', 'home', 'theme.ts'));
    symlinkSync('../../lib/ui', path.join(root, 'admin', 'src', 'home', 'ui'));
    return root;
  }

  it.each([
    ['a linked file', "import './theme';\n"],
    ['a module of a linked folder', "import './ui/card';\n"],
  ])('control: %s, whose imports are there', async (_what, home) => {
    const root = linked(home, { 'lib/theme.ts': "import './colors';\n", 'lib/colors.ts': '', 'lib/ui/card.ts': "import '../util/u';\n", 'lib/util/u.ts': '' });
    expect(await build(root)).toEqual([]);
    expect((await check(root)).found).toEqual([]);
  });

  // FORMA-586: the finding is at esbuild's own place, which is the real path of the linked file (admin/lib/theme.ts), as the build prints it; it was at the link.
  it('a file that is beside the link only is not there, and what the linked file imports is followed', async () => {
    const root = linked("import './theme';\n", { 'src/home/colors.ts': '', 'lib/theme.ts': "import './colors';\nimport './next';\n", 'lib/next.ts': "import './gone';\n" });
    expect((await build(root)).sort()).toEqual(['Could not resolve "./colors"', GONE]);
    expect((await check(root)).found.map(([code, , , , file, line, , message]) => [code, file, line, message])).toEqual([
      ['CHECK-001', 'admin/lib/theme.ts', 1, 'Could not resolve "./colors"'],
      ['CHECK-001', 'admin/lib/next.ts', 1, GONE],
    ]);
  });

  it('a module that is imported through the link and by its own path is checked once', async () => {
    const root = linked("import './ui/card';\nimport './ui/button';\n", { 'lib/ui/card.ts': "import './button';\n", 'lib/ui/button.ts': "import './gone';\n", 'lib/theme.ts': '' });
    expect((await check(root)).found.map((d) => d[7])).toEqual([GONE]);
  });
});

// The build fails on it ("Could not resolve"). It is a note, with exit 0: a
// test that is on main (check-fast.test.ts, "runs navigation owners ...")
// declares a client that is not there and holds check to exit 0.
describe("BB-169: a navigation group's client file that is not there", () => {
  /** The app, its pages server-rendered, with `groups` as build.ts's navigationGroups on line 12. */
  const groupApp = (groups: string, ssr = true): string => makeCheckApp(tempDir(), {}, (ssr ? BUILD_TS : BROWSER).replace("outputDir: 'dist',", `outputDir: 'dist',\n  navigationGroups: ${groups},`));

  it.each([
    ['a string', "[{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }]", 12, 62],
    ['a string with a type', "[{ id: 'main', owners: ['home'], client: './src/navigation.ts' as const }]", 12, 62],
  ])('%s: CHECK-001 where build.ts names it', async (_what, groups, line, column) => {
    const r = await check(groupApp(groups));
    const named = /client: '([^']*)'/.exec(groups)![1];
    expect(r.found).toEqual([['CHECK-001', 'note', 'lint', '', 'admin/build.ts', line, column, `Could not resolve "${named}"`]]);
    expect(checkText(r.data)).not.toContain('no findings');
    expect(checkText(r.data)).toContain(`admin/build.ts:${line}:${column} CHECK-001`);
  });

  it('for each group', async () => {
    const r = await check(groupApp("[{ id: 'a', owners: ['home'], client: 'src/nav' },\n    { id: 'b', owners: ['about'], client: 'src/nav' }]"));
    expect(r.found.map((d) => [d[5], d[7]])).toEqual([
      [12, 'Could not resolve "src/nav"'],
      [13, 'Could not resolve "src/nav"'],
    ]);
  });

  /** The app with a client file and a client folder, and what esbuild says of `client` as the entry the build makes it. */
  async function withClient(client: string, tsconfig?: string): Promise<{ root: string; build: string[] }> {
    const root = groupApp(`[{ id: 'main', owners: ['home'], client: ${client} }]`);
    if (tsconfig !== undefined) write(path.join(root, 'admin', 'tsconfig.json'), tsconfig);
    write(path.join(root, 'admin', 'src', 'navigation.ts'), 'export default () => {};\n');
    write(path.join(root, 'admin', 'src', 'nav', 'index.ts'), 'export default () => {};\n');
    const literal = /^'([^']*)'$/.exec(client);
    if (literal === null) return { root, build: [] };
    try {
      await esbuild.build({ entryPoints: [literal[1]], absWorkingDir: path.join(root, 'admin'), bundle: true, write: false, outdir: path.join(root, 'out'), logLevel: 'silent' });
      return { root, build: [] };
    } catch (err) {
      return { root, build: (err as { errors: Array<{ text: string }> }).errors.map((e) => e.text) };
    }
  }

  it.each([
    ['by its name', "'src/navigation.ts'"],
    ['without its extension', "'./src/navigation'"],
    ['by the name of its script', "'./src/navigation.js'"],
    ['as a folder', "'./src/nav'"],
    ['not read: no literal', "process.env.NAV ?? 'src/gone.ts'"],
  ])('control: %s', async (_what, client) => {
    const { root, build } = await withClient(client);
    expect(build).toEqual([]);
    expect((await check(root)).found).toEqual([]);
  });

  it('control: not read, outside the app root', async () => {
    expect((await check((await withClient("'../../gone.ts'")).root)).found).toEqual([]);
  });

  // Without ./ it is a file as it is written, or a package, which tsconfig's baseUrl or paths
  // may lead to the file: where a file stands under that name, check says nothing.
  it.each([
    ['without its extension', "'src/navigation'"],
    ['as a folder', "'src/nav'"],
  ])("control: %s and without ./, in an app with tsconfig's baseUrl", async (_what, client) => {
    const { root, build } = await withClient(client, '{ "compilerOptions": { "baseUrl": "." } }');
    expect(build).toEqual([]);
    expect((await check(root)).found).toEqual([]);
  });

  it('forma explain says that this CHECK-001 is a note', () => {
    expect(explainOwnCode(loadBundle('3.2.0'), 'CHECK-001')!.why).toContain("a navigation group's client file that is not there is a note (exit 0)");
  });

  it('control: a build that renders no page on the server opens none', async () => {
    expect((await check(groupApp("[{ id: 'main', owners: ['home'], client: 'src/gone.ts' }]", false))).found).toEqual([]);
  });
});

describe('BB-169: what the build makes of an import is what check makes of it', () => {
  it.each([
    ['require()', "export const a = require('./gone');\n", 1, 26],
    ['import() with a plain template literal', 'export const later = () => import(`./gone`);\n', 1, 35],
    ['import() on a test that the app makes', "declare const wide: boolean;\nif (wide) import('./gone');\n", 2, 18],
    ['a name that an inner name hides in one place only', "import { A } from './gone';\nexport const f = (A: number) => A;\nexport const g = () => A;\n", 1, 19],
  ])('%s of a file that is not there', async (_what, home, line, column) => {
    const root = app(home);
    expect(await build(root)).toEqual([GONE]);
    expect((await check(root)).found.map((d) => [d[0], d[5], d[6], d[7]])).toEqual([['CHECK-001', line, column, GONE]]);
  });

  it.each([
    ['an enum member', "import { A } from './only';\nexport enum K { A, B = A }\nexport const a: A = 1;\n"],
    ['a parameter', "import { A } from './only';\nexport const f = (A: number): A => A;\nexport class C { constructor(private A: A) {} m(A: A) { return A; } }\n"],
    ['an inner const', "import { A } from './only';\nexport function f() { const A: A = 1; return A; }\n"],
    ['a declared class', "import { A } from './only';\ndeclare class K extends A {}\nexport const k = (x: K) => x;\n"],
    ['a declared const and a declared property', "import { A } from './only';\ndeclare const b: { [A: string]: A };\nexport class C { declare A: A; [A: string]: unknown; }\nexport const c = b;\n"],
    ['a declared module', "import { A } from './only';\ndeclare module 'x' { export const b: A; export class C extends A {} }\n"],
    ['an overload', "import { A } from './only';\nexport function f(A: A): void;\nexport function f(...all: unknown[]) { return all; }\nexport abstract class C { abstract m(A: A): void; }\n"],
    ['a type of that name', "import { A } from './only';\nexport type B = A;\nexport type C<A> = A[];\n"],
    ['another name that is exported as it', "import { A } from './only';\nconst b: A = 1;\nexport { b as A };\n"],
    ['a label', "import { A } from './only';\nexport const b: A = 1;\nA: for (;;) { break A; }\n"],
    ['an element of the page', "import { a } from './only';\nexport const b: a = 1;\nexport const view = <a>x</a>;\n"],
  ])('control: a type whose name is also %s', async (_what, home) => {
    const root = app(home, { 'only.d.ts': 'export type A = number;\nexport type a = number;\n' });
    expect(await build(root)).toEqual([]);
    expect((await check(root)).found).toEqual([]);
  });

  it.each([
    ['if (false)', "if (false) {\n  import('./gone');\n}\n"],
    ['if (true) ... else', "if (true) console.log(1);\nelse import('./gone');\n"],
    ['false &&', "false && import('./gone');\n"],
  ])('control: import() that the build drops, %s', async (_what, home) => {
    const root = app(home);
    expect(await build(root)).toEqual([]);
    expect((await check(root)).found).toEqual([]);
  });
});
