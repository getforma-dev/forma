// BB-287 (3.2.6 bug hunt, C.1): a browser page that imports by a pattern, such
// as import(`./i18n/${lang}.json`). The build bundles every file that matches,
// and check neither read them nor said so. In 3.2.6 a line said so, once for
// each import. Since FORMA-586 check bundles the pages with the app's own
// esbuild, which takes those files as the build does: they are checked, and the
// line is gone. What these tests protect stays: check says nothing false of the
// files that a pattern takes, for each form that esbuild expands and no other.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { build, check, DOORS, lintApp, type Given } from '../lint-app.js';

const LANG = "const lang = String(document.documentElement.lang);\n";
const files: Given['files'] = { 'src/home/i18n/de.json': '{}\n', 'src/home/i18n/en.json': '{}\n' };
const BOTH = ['src/home/i18n/de.json', 'src/home/i18n/en.json'];
const said = (info: string[]) => info.filter((line) => /pattern|not checked/.test(line));
/** One more file that the pattern takes, which the build refuses. */
const refuse = (root: string) => write(path.join(root, 'admin/src/home/i18n/xx.json'), '{ "a": 1, }\n');
const REFUSED = [['CHECK-001', 'admin/src/home/i18n/xx.json', 1, 9, 'JSON does not support trailing commas']];

describe.each(DOORS)('BB-287, %s: the files that an import by a pattern takes are checked', (_door, door) => {
  it('no line says that they are not; one that the build refuses is CHECK-001', async () => {
    const root = lintApp(`${LANG}import(\`./i18n/\${lang}.json\`);\n`, { files });
    const { data } = await check(root, door);
    expect(said(data.info)).toEqual([]);
    expect(data).toMatchObject({ ok: true, total: 0 });
    refuse(root);
    expect((await check(root, door)).found).toEqual(REFUSED);
  });
});

describe('BB-287: the imports that esbuild expands, and no other', () => {
  it.each([
    ['joined strings', "import('./i18n/' + lang + '.json');\n"],
    ['a path from a folder above', 'import(`../home/i18n/${lang}.json`);\n'],
    ['require()', 'require(`./i18n/${lang}.json`);\n'],
    ['in a choice', "import(lang ? `./i18n/${lang}.json` : './i18n/en.json');\n"],
    ['with a type assertion', 'import(`./i18n/${lang}.json` as string);\n'],
    ['with attributes', "import(`./i18n/${lang}.json`, { with: { type: 'json' } });\n"],
    ['in a branch that is not taken, which esbuild expands all the same', 'if (false) import(`./i18n/${lang}.json`);\n'],
  ])('%s: the build has the files, and so has check', async (_how, home) => {
    const root = lintApp(LANG + home, { files });
    expect(await build(root)).toEqual({ files: BOTH });
    expect(said((await check(root)).data.info)).toEqual([]);
    refuse(root);
    expect((await check(root)).found).toEqual(REFUSED);
  });

  it.each([
    ['a name alone', 'import(lang);\n'],
    ['a name first', "import(lang + './i18n/de.json');\n"],
    ['no ./ in front', 'import(`i18n/${lang}.json`);\n'],
    ['a dot alone in front', 'import(`.${lang}`);\n'],
    ['options that are not written out', 'const o = {};\nimport(`./i18n/${lang}.json`, o);\n'],
    ['a require of its own', 'export function f(require: any) { require(`./i18n/${lang}.json`); }\n'],
  ])('control: %s: the build has none, and check is quiet', async (_how, home) => {
    const root = lintApp(LANG + home, { files });
    expect(await build(root)).toEqual({ files: [] });
    refuse(root);
    const r = await check(root);
    expect(said(r.data.info)).toEqual([]);
    expect(r.found).toEqual([]);
  });

  it('seven imports by the pattern in a module of two pages: no line, and a file that the build refuses is one finding', async () => {
    const seven = LANG + 'import(`./i18n/${lang}.json`);\n'.repeat(7);
    const root = lintApp("import './more';\n", { files: { ...files, 'src/home/more.ts': seven, 'src/about/app.tsx': "import '../home/more';\n" } });
    expect(said((await check(root)).data.info)).toEqual([]);
    refuse(root);
    expect((await check(root)).found).toEqual(REFUSED);
  });

  it('a server-rendered page: the compiler layer bundles the files', async () => {
    const root = lintApp(`${LANG}import(\`./i18n/\${lang}.json\`);\n`, { files, ssr: true });
    expect(said((await check(root)).data.info)).toEqual([]);
  });
});
