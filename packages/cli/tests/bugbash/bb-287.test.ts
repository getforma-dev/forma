// BB-287 (3.2.6 bug hunt, C.1): a browser page that imports by a pattern, such
// as import(`./i18n/${lang}.json`). The build bundles every file that matches,
// and check neither read them nor said so. It says so now, once for each import.

import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, type Given } from '../lint-app.js';

const LANG = "const lang = String(document.documentElement.lang);\n";
const files: Given['files'] = { 'src/home/i18n/de.json': '{}\n', 'src/home/i18n/en.json': '{}\n' };
const BOTH = ['src/home/i18n/de.json', 'src/home/i18n/en.json'];
const said = (info: string[]) => info.filter((line) => line.includes('by a pattern'));

describe.each(DOORS)('BB-287, %s: an import by a pattern is said not to be checked', (_door, door) => {
  it('one line, with the place and the command that builds the files', async () => {
    const { data } = await check(lintApp(`${LANG}import(\`./i18n/\${lang}.json\`);\n`, { files }), door);
    expect(said(data.info)).toEqual([expect.stringMatching(/^admin\/src\/home\/app\.tsx:2:8 .*not checked.*forma verify build/)]);
    expect(data).toMatchObject({ ok: true, total: 0 });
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
  ])('%s: the build has the files, and one line says so', async (_how, home) => {
    const root = lintApp(LANG + home, { files });
    expect(await build(root)).toEqual({ files: BOTH });
    expect(said((await check(root)).data.info)).toHaveLength(1);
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
    expect(said((await check(root)).data.info)).toEqual([]);
  });

  it('five lines, then how many more; a module of two pages counts once', async () => {
    const seven = LANG + 'import(`./i18n/${lang}.json`);\n'.repeat(7);
    const root = lintApp("import './more';\n", { files: { ...files, 'src/home/more.ts': seven, 'src/about/app.tsx': "import '../home/more';\n" } });
    const lines = said((await check(root)).data.info);
    expect(lines).toHaveLength(6);
    expect(lines[5]).toMatch(/^2 more /);
  });

  it('a server-rendered page: the compiler layer bundles the files', async () => {
    const root = lintApp(`${LANG}import(\`./i18n/\${lang}.json\`);\n`, { files, ssr: true });
    expect(said((await check(root)).data.info)).toEqual([]);
  });
});
