// BB-265 (3.2.5 bug hunt, round 2, B.1): a browser page imports a .json file
// that is not strict JSON (a trailing comma, a comment, an empty file). The
// build fails on it, TypeScript accepts it, and check said "no findings". What
// the installed esbuild rejects with its own JSON loader is CHECK-001 there.

import { rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, tsconfig, type Given } from '../lint-app.js';
import { write } from '../fixtures.js';
import { installRealEsbuild } from './r2-fixtures.js';

const COMMA = '{\n  "title": "Shop",\n}\n';
const NO_COMMA = 'JSON does not support trailing commas';

function app(home: string, given: Given = {}): string {
  const files = { 'src/home/de.json': COMMA, 'tsconfig.json': tsconfig({ paths: { '@/*': ['./src/home/*'] } }), ...given.files };
  const root = lintApp(home, { ...given, files });
  installRealEsbuild(path.join(root, 'admin'));
  return root;
}
const using = (from: string) => `import de from '${from}';\nconsole.log(de);\n`;

describe.each(DOORS)('BB-265, %s: imported JSON that the build refuses is CHECK-001 at the file', (_door, door) => {
  it.each([
    ['a trailing comma', COMMA, 2, NO_COMMA],
    ['a comment', '{\n  // the title\n  "title": "Shop"\n}\n', 2, 'JSON does not support comments'],
    ['an empty file', '', 1, 'Unexpected end of file in JSON'],
  ])('%s', async (_what, text, line, message) => {
    const root = app(using('./de.json'), { files: { 'src/home/de.json': text } });
    expect(await build(root)).toEqual({ errors: [message] });
    const r = await check(root, door);
    expect(r.found).toEqual([['CHECK-001', 'admin/src/home/de.json', line, expect.any(Number), message]]);
    expect(r.data.ok).toBe(false);
  });
});

describe('BB-265: the file is judged as the build loads it', () => {
  it.each([
    ['by an alias', using('@/de.json')],
    ['with no extension', using('./de')],
    ['by import(), its failure handled', "import('./de.json').catch(() => {});\n"],
    ['by a re-export', "export { default as de } from './de.json';\n"],
    ["with { type: 'json' }", "import de from './de.json' with { type: 'json' };\nconsole.log(de);\n"],
    ["by import() with { type: 'json' }", "import('./de.json', { with: { type: 'json' } });\n"],
  ])('%s: CHECK-001, once', async (_how, home) => {
    const root = app(`${home}import './again';\n`, { files: { 'src/home/again.ts': using('./de.json') } });
    // esbuild loads it once more for an import with attributes.
    expect(await build(root)).toEqual({ errors: expect.arrayContaining([NO_COMMA]) });
    expect((await check(root)).found).toEqual([['CHECK-001', 'admin/src/home/de.json', 2, 18, NO_COMMA]]);
  });

  it.each([
    ['as text', "import de from './de.json' with { type: 'text' };\nconsole.log(de);\n"],
    ['by import() as text', "import('./de.json', { with: { type: 'text' } });\n"],
    ['unused', "import de from './de.json';\n"],
    ['as a type', "import type de from './de.json';\nexport const a = 1 as unknown as typeof de;\n"],
    ['in code that the build drops', "if (false) import('./de.json');\n"],
    ['by a file that only such code imports', "if (false) import('./again');\n"],
    ['valid, with a byte order mark', using('./bom.json')],
    ['installed', using('words/de.json')],
  ])('control: %s, the app builds and check is quiet', async (_what, home) => {
    const files = { 'src/home/bom.json': '\uFEFF{ "a": 1, "a": 2 }\n', 'src/home/again.ts': using('./de.json'), 'node_modules/words/package.json': '{}', 'node_modules/words/de.json': '{}' };
    const root = app(home, { files });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    const { data } = await check(root);
    expect(data).toMatchObject({ ok: true, total: 0 });
    expect(data.info.join('\n')).not.toContain('.json');
  });

  it('a server-rendered page: the compiler layer has it, and it is one finding', async () => {
    const { data } = await check(app(using('./de.json'), { ssr: true }));
    expect(data.diagnostics.map((d) => [d.code, d.file, d.line])).toEqual([['CHECK-001', 'admin/src/home/de.json', 2]]);
  }, 60_000);

  // FORMA-586: the line named the one file. Where esbuild cannot be asked there is no bundle at all now, and one line says so of every page.
  it('where esbuild could not be asked, a line says that the imports were not checked', async () => {
    const root = lintApp(using('./de.json'), { files: { 'src/home/de.json': COMMA } });
    rmSync(path.join(root, 'admin/node_modules/esbuild'), { recursive: true });
    const { data } = await check(root);
    expect(data.total).toBe(0);
    expect(data.info).toContainEqual(expect.stringMatching(/^the imports, style sheets and packages of the pages were not checked: esbuild is not installed/));
  });
});

// FORMA-586: forma read at most 200 JSON files of 1 MiB each, and said how many it left. esbuild reads each file that the build reads, so nothing is left.
describe('BB-265: no bound of one run', () => {
  const NOT_CHECKED = /JSON files? (?:was|were) not checked/;

  it('203 files are read: the last of them is found too, and no line says that one was not checked', async () => {
    const names = Array.from({ length: 203 }, (_, i) => `t${i}`);
    const root = app(names.map((n) => `import './${n}.json';\n`).join(''));
    for (const n of names) write(path.join(root, 'admin/src/home', `${n}.json`), n === 't0' || n === 't202' ? COMMA : '{}');
    const { data, found } = await check(root);
    expect(found.map(([, file]) => file)).toEqual(['admin/src/home/t0.json', 'admin/src/home/t202.json']);
    expect(data.info.filter((l) => NOT_CHECKED.test(l))).toEqual([]);
  });

  it('a file over 1 MiB is checked as well', async () => {
    const { data, found } = await check(app(using('./de.json'), { files: { 'src/home/de.json': `[${' '.repeat(1024 * 1024)}1,]` } }));
    expect(found.map(([code, file, , , message]) => [code, file, message])).toEqual([['CHECK-001', 'admin/src/home/de.json', NO_COMMA]]);
    expect(data.info.filter((l) => NOT_CHECKED.test(l))).toEqual([]);
  });
});
