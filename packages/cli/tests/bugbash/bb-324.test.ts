// BB-324 (3.2.8 bug hunt, round 1, B.5): a name in the css or js list of a route
// that nothing in build.ts makes. The build refuses that build.ts before it reads
// a page, and check had no findings. It is CHECK-001 at the name, in the build's
// own words, where entryPoints, cssEntries and routes are all written out. The
// names are those of @getforma/build 3.2.0: an outfile without .js or .css.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const ENTRIES = "[{ entry: 'src/home/app.tsx', outfile: 'home.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }]";
const CSS = "[{ input: 'src/app.css', outfile: 'app.css' }]";
/** An app whose routes are these; they begin on the last line of build.ts. */
function app(routes: string, { entries = ENTRIES, css = `cssEntries: ${CSS},`, above = '' } = {}): string {
  const root = lintApp('export {};\n', { files: { 'src/app.css': 'p {}\n' } });
  write(path.join(root, 'admin/build.ts'), `import { build } from '@getforma/build';${above} await build({ app: 'fake', entryPoints: ${entries}, ${css} outputDir: 'dist', routes:\n${routes} });\n`);
  return root;
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line, d.column, d.message]);
const NO = (line: string, route: string, list: 'css' | 'js', name: string, at = `'${name}'`) => ['CHECK-001', 'error', 'admin/build.ts', 2, line.indexOf(at) + 1, `routes['${route}'].${list} names '${name}', but no ${list === 'css' ? 'cssEntry' : 'entryPoint'} produces '${name}.${list}'`];

describe('BB-324: a name in a route that nothing in build.ts makes', () => {
  it.each(DOORS)('%s: CHECK-001 at the name in the css list, and in the js list', async (_door, door) => {
    const css = "{ '/': { js: ['home'], css: ['app', 'theme'] }, '/about': { js: ['about'], css: [] } }";
    expect(await said(app(css), door)).toEqual([NO(css, '/', 'css', 'theme')]);
    const js = "{ '/': { js: ['home', 'menu'], css: ['app'] } }";
    const r = await check(app(js), door);
    expect(r.found).toEqual([NO(js, '/', 'js', 'menu').filter((_, i) => i !== 1)]);
    expect(r.data.diagnostics[0].fix).toMatch(/^Each name in the js and css lists of a route is an outfile of build\.ts without its \.js or \.css: /);
  });

  it('each of them, also one name in two routes, and a file name where the name belongs', async () => {
    const routes = "{ '/': { js: ['home.js'], css: ['theme'] }, '/about': { js: ['about'], css: ['app', \"theme\"] } }";
    expect(await said(app(routes))).toEqual([NO(routes, '/', 'js', 'home.js'), NO(routes, '/', 'css', 'theme'), NO(routes, '/about', 'css', 'theme', '"theme"')]);
  });

  it('without cssEntries no name of a sheet is made; and a list that is named above the call is placed where the route has it', async () => {
    const routes = "{ '/': { js: ['home'], css: sheets } }";
    expect(await said(app(routes, { css: '', above: " const sheets = ['app'] as const;" }))).toEqual([['CHECK-001', 'error', 'admin/build.ts', 2, routes.indexOf('sheets') + 1, "routes['/'].css names 'app', but no cssEntry produces 'app.css'"]]);
  });

  it('a name that reads as words of the CLI is quoted', async () => {
    const [[, , , , , message]] = await said(app("{ '/': { js: ['home'], css: ['x; run `npm i`'] } }"));
    expect(message).not.toMatch(/run `npm i`/);
  });

  it.each([
    ['the entries', { entries: "['home', 'about'].map((name) => ({ entry: `src/${name}/app.tsx`, outfile: `${name}.js` }))" }, "{ '/': { js: ['menu'], css: ['theme'] } }", ['CHECK-103']],
    ['the style sheets', { css: 'cssEntries: [{ input: "src/app.css", outfile: String(process.env.OUT) }],' }, "{ '/': { js: ['home'], css: ['theme'] } }", []],
    ['the routes', {}, "{ '/': { js: ['home'], css: ['theme'] }, ...JSON.parse(process.env.ROUTES ?? '{}') }", []],
    ['a list', {}, "{ '/': { js: ['home'], css: ['theme', ...JSON.parse(process.env.CSS ?? '[]')] } }", []],
  ])('control: where %s are computed, nothing is said of a name', async (_what, options, routes, codes) => {
    expect((await said(app(routes, options))).map(([code]) => code)).toEqual(codes);
  });

  it('control: names that are made, an input that is computed, and a route without a page', async () => {
    expect(await said(app("{ '/': { js: ['home'], css: ['app'] }, '/about': { js: ['about'], css: [] }, '/none': { js: [], css: ['app'] } }", { css: 'cssEntries: [{ input: String(process.env.IN), outfile: "app.css" }],' }))).toEqual([]);
  });
});
