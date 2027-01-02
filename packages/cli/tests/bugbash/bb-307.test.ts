// BB-307 (3.2.7 bug hunt, round 4, A.2): half of the advice of CHECK-104, the
// entry in cssEntries without its name in the css list of a route, ended the
// note, and the page was as bare as before. The note stays now until a route of
// that page lists the sheet that cssEntries makes. Where check cannot read
// routes, it ends with the entry, as it did.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const HOME = 'admin/src/home/app.tsx';
const SHEETS = { 'src/app.css': 'p { margin: 0 }\n', 'src/extra.css': '.extra { color: red }\n', 'src/second.css': '.second { color: red }\n' };
const OWN = "{ input: 'src/app.css', outfile: 'app.css' }";
const EXTRA = "{ input: 'src/extra.css', outfile: 'extra.css' }";

/** An app with pages home and about, and these entries of cssEntries and routes in its build.ts. */
function app(home: string, css: string, routes: string, { above = '', files = {}, more = '' } = {}): string {
  const root = lintApp(home, { files: { ...SHEETS, ...files } });
  write(path.join(root, 'admin/build.ts'), `import { build } from '@getforma/build';
${above}
await build({
  app: 'fake',
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }],
  cssEntries: [${css}],
  routes: ${routes},
  outputDir: 'dist',${more}
});
`);
  return root;
}
const routes = (home: string[], about: string[] = ['app']) => `{ '/': { js: ['home'], css: ${JSON.stringify(home)} }, '/about': { js: ['about'], css: ${JSON.stringify(about)} } }`;
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line, d.message]);
const HALF = (css: string, name: string, sheet = 'admin/src/extra.css', as = "'../extra.css'", page = 'home') => `${as} brings the style sheet ${sheet}: cssEntries makes ${css} of it, and no route of ${page} has ${name} in its css list`;
const IMPORT = "import '../extra.css';\n";

describe('BB-307: a sheet that cssEntries makes, and that no route of the page lists', () => {
  it.each(DOORS)('%s: the note stays, and names what is missing', async (_door, door) => {
    const half = app(IMPORT, `${OWN}, ${EXTRA}`, routes(['app']));
    expect(await said(half, door)).toEqual([['CHECK-104', 'note', HOME, 1, HALF('extra.css', "'extra'")]]);
    expect((await check(half, door)).data.diagnostics[0].fix).toContain('in the css list of its routes');
    expect(await said(app(IMPORT, `${OWN}, ${EXTRA}`, routes(['app', 'extra'])), door)).toEqual([]);
  });

  it('a route of another page lists it', async () => {
    const root = app(IMPORT, `${OWN}, ${EXTRA}`, routes(['app'], ['app', 'extra']));
    expect(await said(root)).toEqual([['CHECK-104', 'note', HOME, 1, HALF('extra.css', "'extra'")]]);
  });

  it('control: one of two routes of the page lists it', async () => {
    expect(await said(app(IMPORT, `${OWN}, ${EXTRA}`, `{ '/': { js: ['home'], css: ['app'] }, '/print': { js: ['home'], css: ['extra'] } }`))).toEqual([]);
  });

  it('the one of two sheets of a package that is not listed', async () => {
    const files = { 'node_modules/widget/index.js': "import './a.css';\nimport './b.css';\nexport const widget = 1;\n", 'node_modules/widget/a.css': '.a {}\n', 'node_modules/widget/b.css': '.b {}\n' };
    const css = `${OWN}, { input: 'node_modules/widget/a.css', outfile: 'a.css' }, { input: 'node_modules/widget/b.css', outfile: 'b.css' }`;
    const home = "import { widget } from 'widget';\nconsole.log(widget);\n";
    expect(await said(app(home, css, routes(['a']), { files }))).toEqual([['CHECK-104', 'note', HOME, 1, HALF('b.css', "'b'", 'admin/node_modules/widget/b.css', "'widget'")]]);
    expect(await said(app(home, css, routes(['a', 'b']), { files }))).toEqual([]);
  });

  it('under the name of the page: the sheet of the page is that one, and a route must list it all the same', async () => {
    const same = "{ input: 'src/extra.css', outfile: 'home.css' }";
    expect(await said(app(IMPORT, `${OWN}, ${same}`, routes(['app'])))).toEqual([['CHECK-104', 'note', HOME, 1, HALF('home.css', "'home'")]]);
    expect(await said(app(IMPORT, `${OWN}, ${same}`, routes(['app', 'home'])))).toEqual([]);
    // home.css holds all that the page imports, so the route that lists it links the second sheet too.
    const two = `${IMPORT}import '../second.css';\n`;
    expect(await said(app(two, `${OWN}, ${same}`, routes(['home'])))).toEqual([]);
    expect((await said(app(two, `${OWN}, ${same}`, routes(['app'])))).map(([, , , line, message]) => [line, message])).toEqual([[1, HALF('home.css', "'home'")], [2, "'../second.css' brings the style sheet admin/src/second.css, which no route of home links"]]);
  });

  it('with Tailwind, which makes a sheet of the first file alone', async () => {
    const tailwind = "{ input: ['src/extra.css', 'src/second.css'], outfile: 'extra.css', tailwind: true }";
    expect(await said(app(IMPORT, tailwind, routes(['extra'], [])))).toEqual([]);
    expect(await said(app("import '../second.css';\n", tailwind, routes(['extra'], [])))).toEqual([['CHECK-104', 'note', HOME, 1, "'../second.css' brings the style sheet admin/src/second.css, which no route links"]]);
  });

  it('with codeSplitting, by which the sheet of the page has another name', async () => {
    const same = "{ input: 'src/extra.css', outfile: 'home.css' }";
    const SPLIT = { more: '\n  codeSplitting: true,' };
    expect(await said(app(IMPORT, same, routes(['home'], []), SPLIT))).toEqual([]);
    expect(await said(app(IMPORT, same, routes([], []), SPLIT))).toEqual([['CHECK-104', 'note', HOME, 1, HALF('home.css', "'home'")]]);
    // Here home.css does not hold the second one.
    expect((await said(app(`${IMPORT}import '../second.css';\n`, same, routes(['home'], []), SPLIT))).map(([, , , line]) => line)).toEqual([2]);
  });
});

describe('BB-307: control: routes that check cannot read', () => {
  const pages = "[['/', 'home'], ['/about', 'about']]";
  it.each([
    ['made by a function', `Object.fromEntries(${pages}.map(([at, page]) => [at, { js: [page], css: ['app'] }]))`],
    ['a css list that is computed', "{ '/': { js: ['home'], css: css() }, '/about': { js: ['about'], css: ['app'] } }"],
    ['a js list that is computed', "{ '/': { js: ['home'], css: ['app'] }, '/print': { js: js(), css: ['extra'] } }"],
    ['one with more routes in it', "{ '/': { js: ['home'], css: ['app'] }, ...more }"],
  ])('%s: the entry in cssEntries ends the note, as before', async (_what, computed) => {
    const above = "declare const css: () => string[], js: () => string[], more: Record<string, { js: string[]; css: string[] }>;";
    expect(await said(app(IMPORT, `${OWN}, ${EXTRA}`, computed, { above }))).toEqual([]);
    // And without the entry it stands.
    expect(await said(app(IMPORT, OWN, computed, { above }))).toEqual([['CHECK-104', 'note', HOME, 1, "'../extra.css' brings the style sheet admin/src/extra.css, which no route links"]]);
  });
});
