// BB-169 (bug bash round 6, C.5): `forma check` said "no findings" of a browser
// page that imports a file that is not there (`import './polyfills'`), where a
// server-rendered page gets CHECK-001 and the app's build fails. A relative
// import in a browser page's modules that resolves to no file is the page's
// CHECK-001, where it is written. What the build takes is no finding: each case
// is asked of the real esbuild as well, with the build's own options.

import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { checkText } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const esbuild = await import('esbuild');
afterAll(() => esbuild.stop());

const BROWSER = BUILD_TS.replace('ssr: true', 'ssr: false');

/** An app of two browser pages, the first holding `home`, with these files beside it. */
function app(home: string, files: Record<string, string> = {}): string {
  const root = makeCheckApp(tempDir(), { home }, BROWSER);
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
    await esbuild.build({ entryPoints: [path.join(root, 'admin', 'src', 'home', 'app.tsx')], bundle: true, write: false, outdir: path.join(root, 'out'), format: 'esm', packages: 'external', jsx: 'transform', jsxFactory: 'h', logLevel: 'silent' });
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
    ['a package', "import 'left-pad';\nimport '.hidden';\n"],
  ])('control: %s', async (_what, home) => {
    const root = app(home, { 'only.d.ts': 'export type A = number;\n', 'real.ts': '', 'view.tsx': '', 'folder/index.tsx': '', 'index.ts': '', 'sheet.css': 'p { color: red }\n', 'data.json': '{}\n' });
    expect(await build(root)).toEqual([]);
    const r = await check(root);
    expect(r.found).toEqual([]);
    expect(r.exit).toBe(0);
  });
});
