// BB-184 (bug bash round 7, C.4): `forma check` said "no findings" of a
// browser page that imports a file esbuild has no loader for (a .svg with a
// `declare module` file), where the app's build fails on it. Such an import,
// where the build keeps it, is the page's CHECK-001, in esbuild's words. Each
// case is asked of the real esbuild as well.

import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, installRealEsbuild, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const esbuild = await import('esbuild');
afterAll(() => esbuild.stop());

const BROWSER = BUILD_TS.replace('ssr: true', 'ssr: false');
const FILES = { 'logo.svg': '<svg/>\n', 'notes.md': '# notes\n', 'sheet.css': 'p { color: red }\n', 'data.json': '{}\n', 'words.txt': 'hi\n', 'plain.mjs': 'export const m = 1;\n' };

function app(home: string, files: Record<string, string> = {}): string {
  const root = makeCheckApp(tempDir(), { home }, BROWSER);
  // FORMA-586: what the build refuses is the app's own esbuild's to say, so the app has the real one.
  installRealEsbuild(path.join(root, 'admin'));
  for (const [name, text] of Object.entries({ ...FILES, ...files })) write(path.join(root, 'admin', 'src', 'home', ...name.split('/')), text);
  return root;
}

async function check(root: string) {
  const { exit, data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { exit, found: data.diagnostics.map((d) => [d.code, d.file, d.line, d.column, d.message]) };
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

const NO_LOADER = 'No loader is configured for ".svg" files';

describe('BB-184: an import that esbuild has no loader for is a browser page\'s CHECK-001', () => {
  it.each([
    ['used by name', "import logo from './logo.svg';\nexport const view = <img src={logo} />;\n", 'admin/src/home/app.tsx', 1, 18],
    ['for its side effect', "\nimport './logo.svg';\n", 'admin/src/home/app.tsx', 2, 8],
    ['with a query', "import logo from './logo.svg?raw';\nconsole.log(logo);\n", 'admin/src/home/app.tsx', 1, 18],
    ['in a script, unused', "import './parts/a.js';\n", 'admin/src/home/parts/a.js', 1, 18],
  ])('%s', async (_what, home, file, line, column) => {
    const root = app(home, { 'parts/a.js': "import logo from '../logo.svg';\n" });
    expect((await build(root))[0]).toContain(NO_LOADER);
    const r = await check(root);
    expect(r.found).toHaveLength(1);
    expect(r.found[0].slice(0, 4)).toEqual(['CHECK-001', file, line, column]);
    expect(r.found[0][4]).toContain(NO_LOADER);
    expect(r.exit).toBe(2);
  });

  it.each([
    ['unused in a .tsx file', "import logo from './logo.svg';\n"],
    ['a type import', "import type logo from './logo.svg';\nexport const a = 1 as unknown as typeof logo;\n"],
    ['an import attribute', "import notes from './notes.md' with { type: 'text' };\nconsole.log(notes);\n"],
    ["esbuild's own kinds", "import './sheet.css';\nimport data from './data.json';\nimport words from './words.txt';\nimport { m } from './plain.mjs';\nconsole.log(data, words, m);\n"],
  ])('control: %s', async (_what, home) => {
    const root = app(home);
    expect(await build(root)).toEqual([]);
    const r = await check(root);
    // A style sheet that a page imports has its note (CHECK-104, BB-297).
    expect(r.found.map(([code]) => code)).toEqual(home.includes('.css') ? ['CHECK-104'] : []);
    expect(r.exit).toBe(0);
  });
});
