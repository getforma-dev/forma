// BB-320 (3.2.8 bug hunt, round 1, B.1): style sheets that come by a pattern,
// import(`./themes/${name}.css`), or by a file that a pattern loads, go into
// <page>.css like any other and replace the app's own. check had no findings
// and forma verify said "done": esbuild's account of a bundle has a pattern as
// an import that leads nowhere, so nothing there led to those files. They are
// imports of the files that they match now, for every finding. And where the
// second step of the build writes a sheet over the app's own, check is never
// silent: it points at the import, at the pattern, or else at the page's entry.
// Each case was tried with @getforma/build 3.2.0.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { appImports } from '../../src/core/app-imports.js';
import { PACKAGE_FILES_READ, type PageBundle } from '../../src/core/bundle.js';
import { parseBuildConfig } from '../../src/core/entries.js';
import { linkedPackages } from '../../src/core/linked-packages.js';
import { importedSheets } from '../../src/core/lint.js';

import { installRealEsbuild } from '../check-fixtures.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp, type Given } from '../lint-app.js';
import { stubCargo, stackApp, tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const HOME = 'admin/src/home/app.tsx';
const THEMES = { 'src/home/themes/dark.css': '.dark {}\n', 'src/home/themes/more/light.css': '.light {}\n', 'src/app.css': 'p { margin: 0 }\n' };
const PATTERN = 'const name = document.title;\nvoid import(`./themes/${name}.css`);\n';

/** An app whose own sheet has this name in cssEntries. */
function app(home: string, { files = {}, ssr = false }: Given = {}, outfile = 'home.css', options = ''): string {
  const root = lintApp(home, { files: { ...THEMES, ...files }, ssr });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  cssEntries: [{ input: 'src/app.css', outfile: '${outfile}' }],${options}`));
  return root;
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.page, d.file, d.line, d.column, d.message]);
const BRINGS = (pattern: string, sheet = 'dark.css', what = ', which replaces home.css of cssEntries') => expect.stringMatching(new RegExp(`^the pattern "${pattern.replace(/[.*]/g, '\\$&')}" brings the style sheet admin/src/home/themes/${sheet.replace('.', '\\.')}${what}$`));

describe('BB-320: a pattern that matches style sheets', () => {
  it.each(DOORS)('%s: CHECK-104 at the pattern, on a browser page and a server-rendered one', async (_door, door) => {
    for (const ssr of [false, true]) expect(await said(app(PATTERN, { ssr }), door)).toEqual([['CHECK-104', 'error', 'home', HOME, 2, 13, BRINGS('./themes/**/*.css', '(?:dark|more/light).css')]]);
  }, 60_000);

  it.each([
    ['a sum of strings', "const name = document.title;\nvoid import('./themes/' + name + '.css');\n", './themes/**/*.css', '(?:dark|more/light).css', 2],
    ['a part of a name', 'const name = document.title;\nvoid import(`./themes/d${name}.css`);\n', './themes/d*.css', 'dark.css', 2],
    ['a folder', 'const name = document.title;\nvoid import(`./${name}/more/light.css`);\n', './**/*/more/light.css', 'more/light.css', 2],
    // esbuild takes a pattern before it drops the code.
    ['for development alone', 'const name = document.title;\nif (process.env.NODE_ENV !== "production")\n  void import(`./themes/${name}.css`);\n', './themes/**/*.css', '(?:dark|more/light).css', 3],
    ['the second of two', 'const name = document.title;\nvoid import(`./themes/${name}.json`);\nvoid import(`./themes/${name}.css`);\n', './themes/**/*.css', '(?:dark|more/light).css', 3],
  ])('%s', async (_what, home, pattern, sheet, line) => {
    expect((await said(app(home, { files: { 'src/home/themes/a.json': '{}' } }))).map(([code, , , file, at, , message]) => [code, file, at, message])).toEqual([['CHECK-104', HOME, line, BRINGS(pattern, sheet)]]);
  });

  it('by require() in a .js file', async () => {
    const r = await said(app("import './load.js';\n", { files: { 'src/home/load.js': 'require(`./themes/${document.title}.css`);\n' } }));
    expect(r.map(([code, , , file, line, column]) => [code, file, line, column])).toEqual([['CHECK-104', 'admin/src/home/load.js', 1, 9]]);
  });

  it('another name: a note at the pattern; and nothing where cssEntries makes them all and the route lists them', async () => {
    expect(await said(app(PATTERN, {}, 'app.css'))).toEqual([['CHECK-104', 'note', 'home', HOME, 2, 13, BRINGS('./themes/**/*.css', '(?:dark|more/light).css', ', which no route links')]]);
    const root = app(PATTERN, {}, 'app.css');
    const file = path.join(root, 'admin/build.ts');
    write(file, readFileSync(file, 'utf8').replace("{ input: 'src/app.css', outfile: 'app.css' }", "{ input: ['src/home/themes/dark.css', 'src/home/themes/more/light.css'], outfile: 'themes.css' }").replace("js: ['home'], css: []", "js: ['home'], css: ['themes']"));
    expect(await said(root)).toEqual([]);
  });

  it('the fix line: what a pattern does, and how to have themes', async () => {
    const { fix } = (await check(app(PATTERN))).data.diagnostics[0];
    expect(fix).toMatch(/^A pattern brings every style sheet that it matches, all at once\..*cssEntries of build\.ts.*\.$/);
    // BB-330: [data-theme="dark"] :root, as the line before had it with the rules of a theme behind it, matches nothing: the attribute is on <html>, which is :root.
    expect(fix).toContain('begin the rules of each with :root and an attribute of its own, such as :root[data-theme="dark"], and set that on <html>.');
  });

  it('computed cssEntries: the note of BB-306 is at the pattern', async () => {
    const root = app(PATTERN);
    const file = path.join(root, 'admin/build.ts');
    write(file, readFileSync(file, 'utf8').replace(/cssEntries: \[.*\],/, "cssEntries: ['home'].map((name) => ({ input: 'src/app.css', outfile: `${name}.css` })),"));
    expect((await said(root)).map(([code, severity, , file, line, , message]) => [code, severity, file, line, message])).toEqual([
      ['CHECK-104', 'note', HOME, 2, expect.stringMatching(/^the pattern "\.\/themes\/\*\*\/\*\.css" brings .*, which takes the place of home\.css if cssEntries makes one by that name; check cannot read cssEntries without running build\.ts$/)],
    ]);
  });

  it('control: a pattern that matches no style sheet, and a name that esbuild takes for none', async () => {
    for (const home of ['void import(`./data/${document.title}.json`);\n', "const dir = './themes/';\nvoid import(`${dir}${document.title}.css`);\n"]) {
      expect(await said(app(home, { files: { 'src/home/data/a.json': '{}' } }))).toEqual([]);
    }
  });
});

describe('BB-320: a file that a pattern loads', () => {
  const WIDGETS = 'const name = document.title;\nvoid import(`../widgets/${name}.ts`);\n';
  const DATE = 'admin/src/widgets/date.ts';

  it.each(DOORS)('%s: CHECK-104 at the import by name in that file', async (_door, door) => {
    const files = { 'src/widgets/date.ts': "import 'map/map.css';\nexport const date = 1;\n", 'src/widgets/clock.ts': 'export const clock = 1;\n', 'node_modules/map/map.css': '.map {}\n' };
    expect(await said(app(WIDGETS, { files }), door)).toEqual([['CHECK-104', 'error', 'home', DATE, 1, 8, "'map/map.css' brings the style sheet admin/node_modules/map/map.css, which replaces home.css of cssEntries"]]);
  });

  it("a package's script that such a file imports, and one that the pattern itself matches", async () => {
    const files = { 'src/widgets/date.ts': "import { widget } from 'widget';\nexport const date = widget;\n", 'node_modules/widget/index.js': "import './w.css';\nexport const widget = 1;\n", 'node_modules/widget/w.css': '.w {}\n' };
    const sheet = 'admin/node_modules/widget/w.css, which replaces home.css of cssEntries';
    expect((await said(app(WIDGETS, { files }))).map(([, , , file, line, , message]) => [file, line, message])).toEqual([[DATE, 1, `'widget' brings the style sheet ${sheet}`]]);
    expect((await said(app('void import(`../../node_modules/widget/${document.title}.js`);\n', { files }))).map(([, , , file, line, , message]) => [file, line, message])).toEqual([[HOME, 1, `the pattern "../../node_modules/widget/**/*.js" brings the style sheet ${sheet}`]]);
  });

  it('what the build refuses behind a pattern has the page and the import that lead there', async () => {
    const root = lintApp('export {};\n', { files: { 'src/about/app.tsx': WIDGETS, 'src/widgets/date.ts': "import read from 'reader';\nimport './gone';\nexport const date = read;\n", 'node_modules/reader/index.js': "module.exports = require('fs');\n" } });
    expect((await check(root)).data.diagnostics.map((d) => [d.code, d.page, d.file, d.line])).toEqual([['CHECK-001', 'about', DATE, 1], ['CHECK-001', 'about', DATE, 2]]);
  });
});

describe('BB-320: forma verify does not say done over it', () => {
  const BUILD = `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }],
  routes: { '/': { js: ['home'], css: ['home'] } },
  outputDir: 'dist',
});
`;
  it('verify build and verify full', async () => {
    const stack = stackApp(WRITES_MANIFEST()), web = tsOnlyApp(WRITES_MANIFEST());
    for (const [root, npmDir] of [[stack, path.join(stack, 'admin')], [web, web]]) {
      installRealEsbuild(npmDir);
      for (const [name, text] of Object.entries({ ...THEMES, 'build.ts': BUILD, 'src/home/app.tsx': PATTERN })) write(path.join(npmDir, name), text);
      const r = await verify(root, 'full', stubCargo('exit 9'));
      expect(r).toMatchObject({ exit: 2, data: { done: false, steps: { build: 'ok', dist: 'failed' }, diagnostics: [{ code: 'CHECK-104', line: 2 }] } });
    }
  }, 60_000);
});

describe("BB-320: a sheet that the build's second step alone brings, where the first shows nothing of it", () => {
  // Of a package's branch for production alone check reads a few files, and one below each. Where a sheet of the app may be lost, that step is made whatever they say.
  const PROD = "if (process.env.NODE_ENV === 'production') module.exports = require('./prod');\nelse exports.widget = 1;\n";
  const WIDGET = { 'node_modules/widget/index.js': PROD, 'node_modules/widget/prod.js': "module.exports = require('./styles');\n", 'node_modules/widget/styles.js': "require('./w.css');\nexports.widget = 1;\n", 'node_modules/widget/w.css': '.w {}\n' };
  const IMPORT = "import { widget } from 'widget';\nconsole.log(widget);\n";
  const LOST = [['CHECK-104', 'error', 'home', HOME, 1, 24, "'widget' brings the style sheet admin/node_modules/widget/w.css, which replaces home.css of cssEntries"]];

  it.each(DOORS)('%s: two files below the branch', async (_door, door) => {
    expect(await said(app(IMPORT, { files: WIDGET }), door)).toEqual(LOST);
  });

  it('in a package with more files than check reads', async () => {
    const parts = Array.from({ length: PACKAGE_FILES_READ }, (_, i) => `part-${i}`);
    const many = { 'node_modules/many/index.js': parts.map((name) => `require('./${name}');\n`).join(''), ...Object.fromEntries(parts.map((name) => [`node_modules/many/${name}.js`, 'exports.a = 1;\n'])) };
    expect(await said(app(`${IMPORT}import 'many';\n`, { files: { ...WIDGET, ...many, 'node_modules/widget/index.js': "if (process.env.NODE_ENV === 'production') require('./w.css');\nexports.widget = 1;\n" } }))).toEqual(LOST);
  }, 60_000);

  it('on a page of a navigation group, whose build stops at any style sheet', async () => {
    const root = app(IMPORT, { files: { ...WIDGET, 'src/navigation.ts': 'export default () => {};\n' }, ssr: true }, 'app.css', "\n  navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],");
    expect(await said(root)).toEqual([['CHECK-104', 'error', 'home', HOME, 1, 24, "'widget' brings the style sheet admin/node_modules/widget/w.css into a navigation group: the build stops (BUILD-827)"]]);
  });

  it('where cssEntries is computed, the note; and nothing where the branch brings none', async () => {
    const root = app(IMPORT, { files: WIDGET });
    const file = path.join(root, 'admin/build.ts');
    write(file, readFileSync(file, 'utf8').replace(/cssEntries: \[.*\],/, "cssEntries: ['home'].map((name) => ({ input: 'src/app.css', outfile: `${name}.css` })),"));
    expect((await said(root)).map(([code, severity, , at, line]) => [code, severity, at, line])).toEqual([['CHECK-104', 'note', HOME, 1]]);
    expect(await said(app(IMPORT, { files: { ...WIDGET, 'node_modules/widget/styles.js': 'exports.widget = 1;\n' } }))).toEqual([]);
  });
});

describe('BB-320: where no import is found to point at', () => {
  const sheets = (root: string, outfile: string, second: NonNullable<PageBundle['second']>) => {
    const npmDir = path.join(root, 'admin'), file = path.join(npmDir, 'build.ts');
    const config = parseBuildConfig(readFileSync(file, 'utf8').replace(/outfile: 'home\.css'/, `outfile: '${outfile}'`), file);
    const entry = path.join(npmDir, 'src/home/app.tsx');
    return importedSheets(config, { entries: [{ page: 'home', file: entry, browser: true }], info: [], bundled: { kind: 'bundle', errors: [], inputs: [], second, own: [entry], outside: [], unread: [], replaced: [], passes: 1 } }, { root }, appImports(root, linkedPackages({ root, npmDir })));
  };

  it("an error at the page's entry, where the app's own sheet is replaced; where nothing is lost, nothing is said", () => {
    const root = app('export {};\n');
    const sheet = path.join(root, 'admin/src/home/themes/dark.css');
    const second = { inputs: [{ file: path.join(root, 'admin/src/home/app.tsx'), imports: [] }, { file: sheet, imports: [] }], sheets: [[sheet]] };
    expect(sheets(root, 'home.css', second)).toEqual([expect.objectContaining({ code: 'CHECK-104', strict: true, page: 'home', file: path.join(root, 'admin/src/home/app.tsx'), line: 0, column: 0, message: 'the page brings the style sheet admin/src/home/themes/dark.css, which replaces home.css of cssEntries' })]);
    expect(sheets(root, 'app.css', second)).toEqual([]);
  });
});

describe('BB-320: an import that has more than the name of a file', () => {
  const THEME = 'admin/src/home/themes/dark.css';

  it('a data: URL takes the place as any other, from the page, a file of it and a package', async () => {
    const URL = 'data:text/css,.a{color:red}';
    const FOUND = (file: string, line: number, subject: string) => [['CHECK-104', 'error', 'home', file, line, 8, `${subject} brings a style sheet, which replaces home.css of cssEntries`]];
    expect(await said(app(`console.log(1);\nimport '${URL}';\n`))).toEqual(FOUND(HOME, 2, 'a data: URL'));
    expect(await said(app("import './part';\n", { files: { 'src/home/part.ts': `import '${URL}';\n` } }))).toEqual(FOUND('admin/src/home/part.ts', 1, 'a data: URL'));
    expect(await said(app("import 'widget';\n", { files: { 'node_modules/widget/index.js': `import '${URL}';\n` } }))).toEqual(FOUND(HOME, 1, "'widget'"));
  });

  it('a query, as Vite has it: the sheet is the file without it', async () => {
    const [[code, severity, , file, line, , message], ...more] = await said(app("import css from './themes/dark.css?inline';\nconsole.log(css);\n"));
    expect([code, severity, file, line, more]).toEqual(['CHECK-104', 'error', HOME, 1, []]);
    expect(message).toMatch(new RegExp(`brings the style sheet ${THEME}, which replaces home\\.css of cssEntries$`));
    // The sheet of cssEntries itself: nothing is lost.
    expect(await said(app("import css from '../app.css?inline';\nconsole.log(css);\n"))).toEqual([['CHECK-104', 'note', 'home', HOME, 1, 17, expect.stringMatching(/brings the style sheet admin\/src\/app\.css: cssEntries makes home\.css of it, and no route of home has 'home' in its css list$/)]]);
  });
});

describe('BB-320: the file of the page and the one of cssEntries are one, by another way to write its name', () => {
  /** Whether this disk opens a file by its name in another letter case, as macOS and Windows do. */
  const ANY_CASE = existsSync(import.meta.filename.toUpperCase());
  const IMPORT = "import './themes/dark.css';\n";
  const LOST = (outfile: string) => [['CHECK-104', 'error', 'home', HOME, 1, 8, `'./themes/dark.css' brings the style sheet admin/src/home/themes/dark.css, which replaces ${outfile} of cssEntries`]];

  it('by a path', async () => {
    for (const outfile of ['./home.css', 'sheets/../home.css']) expect(await said(app(IMPORT, {}, outfile))).toEqual(LOST(outfile));
  });

  it('in another letter case, where the disk does not tell them apart', async () => {
    const found = await said(app(IMPORT, {}, 'Home.css'));
    if (ANY_CASE) expect(found).toEqual(LOST('Home.css'));
    else expect(found.map(([code, severity]) => [code, severity])).toEqual([['CHECK-104', 'note']]);
  });

  it('forma verify asks by the same rule', async () => {
    for (const outfile of ['./home.css', ...(ANY_CASE ? ['Home.css'] : [])]) {
      const root = tsOnlyApp(WRITES_MANIFEST());
      installRealEsbuild(root);
      const build = `import { build } from '@getforma/build';\nawait build({ app: 'web', entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], cssEntries: [{ input: 'src/app.css', outfile: '${outfile}' }], routes: { '/': { js: ['home'], css: ['${path.basename(outfile, '.css')}'] } }, outputDir: 'dist' });\n`;
      for (const [name, text] of Object.entries({ ...THEMES, 'build.ts': build, 'src/home/app.tsx': IMPORT })) write(path.join(root, name), text);
      expect((await verify(root, 'full')).data).toMatchObject({ done: false, diagnostics: [{ code: 'CHECK-104' }] });
    }
  }, 60_000);
});
