// BB-267 (3.2.5 bug hunt, round 2, B.3): the build loads .js, .mjs and .cjs as
// JavaScript without JSX, and no script but .ts and .tsx as TypeScript. check
// read each by the widest syntax, so JSX in an imported .js file, or a type in
// one, was "no findings" on a browser page, and the build failed on it.

import { renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, READ_ONCE, type Given } from '../lint-app.js';
import { installRealEsbuild } from './r2-fixtures.js';

const JSX = "import { h } from '@getforma/core';\nexport const Note = () => <p>Closed</p>;\n";
const NO_JSX = 'The JSX syntax extension is not currently enabled';

function app(home: string, files: Given['files'], more: Given = {}): string {
  const root = lintApp(home, { ...more, files });
  installRealEsbuild(path.join(root, 'admin'));
  return root;
}
const using = (file: string) => `import * as note from './${file}';\nconsole.log(note);\n`;

describe.each(DOORS)('BB-267, %s: syntax that the build does not take in a script is CHECK-001 at the file', (_door, door) => {
  it.each([
    ['JSX in .js', 'note.js', JSX, 2, NO_JSX],
    ['JSX in .mjs', 'note.mjs', JSX, 2, NO_JSX],
    ['JSX in .cjs', 'note.cjs', 'exports.note = () => <p>Closed</p>;\n', 1, NO_JSX],
    ['a type in .js', 'note.js', 'export const n: number = 1;\n', 1, 'found ":"'],
    ['a type in .jsx', 'note.jsx', 'export const n: number = 1;\n', 1, 'found ":"'],
  ])('%s', async (_what, file, text, line, message) => {
    const root = app(using(file), { [`src/home/${file}`]: text });
    expect(await build(root)).toEqual({ errors: [expect.stringContaining(message)] });
    const r = await check(root, door);
    expect(r.found).toEqual([['CHECK-001', `admin/src/home/${file}`, line, expect.any(Number), expect.stringContaining(message)]]);
    expect(r.data.ok).toBe(false);
  });
});

describe('BB-267: the file is judged as the build loads it', () => {
  it('what such a file imports is still read', async () => {
    const root = app(using('note.js'), { 'src/home/note.js': `import './counter';\n${JSX}`, 'src/home/counter.tsx': READ_ONCE });
    expect(await check(root)).toMatchObject({ found: [['CHECK-001', 'admin/src/home/note.js', 3, expect.any(Number), expect.stringContaining(NO_JSX)]], read: ['src/home/counter.tsx'] });
  });

  it.each([
    ['plain scripts', "import './a.js';\nimport './b.mjs';\nimport './c.cjs';\n", { 'src/home/a.js': 'export class A { #n = 1; static { this.a = 1 < 2 > (3); } }\n', 'src/home/b.mjs': 'export default await 1;\n', 'src/home/c.cjs': 'module.exports = { type: 1 };\n' }],
    ['JSX in .jsx', using('note.jsx'), { 'src/home/note.jsx': JSX }],
    ['a .js file as text', "import note from './note.js' with { type: 'text' };\nconsole.log(note);\n", { 'src/home/note.js': JSX }],
    ['a .js file that only dropped code imports', "if (false) import('./note.js');\n", { 'src/home/note.js': JSX }],
    ['a .js file that only an unused import names', "import { Note } from './note.js';\n", { 'src/home/note.js': JSX }],
    ['a .ts file, imported as .js', using('note.js'), { 'src/home/note.ts': 'export const n: number = 1;\n' }],
  ])('control: %s, the app builds and check is quiet', async (_what, home, files) => {
    const root = app(home, files as Given['files']);
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    const { data } = await check(root);
    expect(data).toMatchObject({ ok: true, total: 0 });
    expect(data.info.join('\n')).not.toContain('was not checked');
  });

  it('control: a link named .js to a .tsx file is loaded as that file', async () => {
    const root = app(using('note.js'), { 'src/home/note.tsx': JSX });
    const home = path.join(root, 'admin/src/home');
    renameSync(path.join(home, 'note.tsx'), path.join(home, 'real.tsx'));
    symlinkSync('real.tsx', path.join(home, 'note.js'));
    expect(await build(root)).toEqual({ files: ['src/home/real.tsx'] });
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('a server-rendered page: the compiler layer has it, and it is one finding', async () => {
    const { data } = await check(app(using('note.js'), { 'src/home/note.js': JSX }, { ssr: true }));
    expect(data.diagnostics.map((d) => [d.code, d.file, d.line])).toEqual([['CHECK-001', 'admin/src/home/note.js', 2]]);
    expect(data.info.join('\n')).not.toContain('was not checked');
  }, 60_000);
});
