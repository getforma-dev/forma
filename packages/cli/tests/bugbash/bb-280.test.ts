// BB-280 (3.2.6 bug hunt, E.2): macOS opens a file by either Unicode form of an
// accented name; esbuild compares the name with the folder's listing. An import,
// or an entry in build.ts, in the other form than the disk's was "no findings",
// and the build could not resolve it. Where the file system keeps the forms
// apart, the file is not there, and it was a finding already.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { build, check, DOORS, lintApp, READ_ONCE, tsconfig, type Given } from '../lint-app.js';
import { installRealEsbuild } from './r2-fixtures.js';

/** One name in its two forms: é as one character, and as e with an accent after it. */
const ONE = 'caf\u00e9';
const TWO = 'cafe\u0301';

function app(home: string, files: Given['files'], more: Given = {}): string {
  const root = lintApp(home, { ...more, files });
  installRealEsbuild(path.join(root, 'admin'));
  return root;
}

describe.each(DOORS)('BB-280, %s: an import in the other Unicode form than the disk is CHECK-001', (_door, door) => {
  it.each([
    ['a script, with no extension', `./${ONE}`, `${TWO}.ts`, 'export {};\n'],
    ['JSON that is not strict, which the build does not get to', `./${ONE}.json`, `${TWO}.json`, '{"a":1,}'],
    ['the other way round', `./${TWO}.ts`, `${ONE}.ts`, 'export {};\n'],
  ])('%s', async (_what, from, file, text) => {
    const root = app(`import '${from}';\n`, { [`src/home/${file}`]: text });
    expect(await build(root)).toEqual({ errors: [`Could not resolve "${from}"`] });
    expect((await check(root, door)).found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 8, expect.stringContaining(`Could not resolve "${from}"`)]]);
  });
});

describe('BB-280: a name is found as esbuild finds it', () => {
  it.each([
    ['the same form', `import './${TWO}';\n`, { [`src/home/${TWO}.tsx`]: READ_ONCE }, `src/home/${TWO}.tsx`],
    ['a folder in the same form', `import './${TWO}';\n`, { [`src/home/${TWO}/index.tsx`]: READ_ONCE }, `src/home/${TWO}/index.tsx`],
  ])('control: %s', async (_what, home, files, read) => {
    const root = app(home, files as unknown as Given['files']);
    expect(await build(root)).toEqual({ files: [read] });
    expect(await check(root)).toMatchObject({ found: [], unread: [], read: [read] });
  });

  // What the file system itself takes for the same name: the build is the judge on each.
  it.each([
    ['another letter case', "import './part';\n", 'src/home/Part.tsx'],
    ['another letter case of an accented name', `import './CAF\u00c9.tsx';\n`, `src/home/${ONE}.tsx`],
    ['a folder in the other form, a part of the path', `import './${ONE}/part';\n`, `src/home/${TWO}/part.tsx`],
    ['a folder in the other form, the last part', `import './${ONE}';\n`, `src/home/${TWO}/index.tsx`],
  ])('%s: as the build has it', async (_what, home, file) => {
    const root = app(home, { [file]: READ_ONCE });
    const built = await build(root);
    expect((await check(root)).found).toHaveLength('errors' in built ? 1 : 0);
  });

  // FORMA-586: it was a line, "forma found no file for it". The build's own esbuild says it now, as a finding.
  it('an alias in the other form: CHECK-001, and the file is not read', async () => {
    const root = app(`import '@/${ONE}';\n`, { [`src/home/${TWO}.tsx`]: READ_ONCE, 'tsconfig.json': tsconfig({ paths: { '@/*': ['./src/home/*'] } }) });
    expect(await build(root)).toEqual({ errors: [`Could not resolve "@/${ONE}"`] });
    expect(await check(root)).toMatchObject({ found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 8, `Could not resolve "@/${ONE}"`]], read: [], unread: [] });
  });

  it('the message says why, where the file opens by both names', async () => {
    const root = app(`import './${ONE}';\n`, { [`src/home/${TWO}.ts`]: 'export {};\n' });
    const [finding] = (await check(root)).found;
    expect(String(finding[4]).includes('Unicode form')).toBe(existsSync(path.join(root, 'admin/src/home', `${ONE}.ts`)));
  });

  it.each([['a browser page', false], ['a server-rendered page', true]])('an entry in build.ts, of %s: one finding', async (_page, ssr) => {
    const root = app('export {};\n', { [`src/${TWO}.tsx`]: 'export {};\n' }, { ssr });
    const file = path.join(root, 'admin/build.ts');
    write(file, readFileSync(file, 'utf8').replace('src/home/app.tsx', `src/${ONE}.tsx`));
    expect((await check(root)).found.map(([code]) => code)).toEqual(['CHECK-001']);
  }, 60_000);
});
