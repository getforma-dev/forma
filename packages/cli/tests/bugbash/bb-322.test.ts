// BB-322 (3.2.8 bug hunt, round 1, B.3): a page imports the app's own sheet, as
// in Vite, and that sheet is an entry of cssEntries. What the build refuses of it
// stood at the sheet's own first line: "Could not resolve tailwindcss", and
// people took that line out, with all of Tailwind. The mistake is the import: a
// route links the sheet already. The finding stands there now, and the fix line
// says to take it out; also where the sheet does bundle, and takes the place of
// the one of cssEntries or comes onto the page a second time.
// Tried with the dashboard and the minimal starter and @getforma/build 3.2.0.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp, type Given } from '../lint-app.js';
import { checkBin } from './r3-fixtures.js';

const HOME = 'admin/src/home/app.tsx';
const TAILWIND = { 'node_modules/tailwindcss/package.json': '{"name":"tailwindcss","version":"4.3.3","exports":{".":{"style":"./index.css"}}}', 'node_modules/tailwindcss/index.css': '@layer theme;\n', 'src/styles/site.css': '@import "tailwindcss";\n.own {}\n' };
const OUT = /^Take this import out\. cssEntries of build\.ts makes the style sheet already, .*in the css list of its routes\.$/;

/** An app whose cssEntries and css lists of home are these, and `more` its other options. */
function app(home: string, { files = {}, ssr = false }: Given = {}, css = "{ input: 'src/styles/site.css', outfile: 'site.css', tailwind: true }", lists = ['site'], more = ''): string {
  const root = lintApp(home, { files: { ...TAILWIND, ...files }, ssr });
  write(path.join(root, 'admin/build.ts'), `import { build } from '@getforma/build';
await build({
  app: 'fake',
  ssr: ${ssr},
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }],
  cssEntries: [${css}],
  routes: { '/': { js: ['home'], css: ${JSON.stringify(lists)} }, '/about': { js: ['about'], css: [] } },
  outputDir: 'dist',${more}
});
`);
  return root;
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line, d.message, d.fix]);
const IMPORT = "import '../styles/site.css';\n";
const NO_TAILWIND = '../styles/site.css cannot be bundled: Could not resolve "tailwindcss" (admin/src/styles/site.css:1)';

describe('BB-322: a sheet of cssEntries that a page imports, and that does not bundle', () => {
  it.each(DOORS)("%s: CHECK-001 at the import, and nothing at the sheet's own line, on a browser page and a server-rendered one", async (_door, door) => {
    for (const ssr of [false, true]) expect(await said(app(`console.log(1);\n${IMPORT}`, { ssr }), door)).toEqual([['CHECK-001', 'error', HOME, 2, NO_TAILWIND, expect.stringMatching(OUT)]]);
  }, 60_000);

  it('a plain sheet with a font, which cssEntries copies as it is; and with more than one mistake', async () => {
    const files = { 'src/styles/site.css': "@font-face { src: url('./f.woff2') }\n.a { background: url('./gone.png') }\n", 'src/styles/f.woff2': 'x' };
    for (const ssr of [false, true]) {
      const [[code, , file, line, message, fix], ...more] = await said(app(IMPORT, { files, ssr }, "{ input: 'src/styles/site.css', outfile: 'site.css' }"));
      expect([code, file, line, more]).toEqual(['CHECK-001', HOME, 1, []]);
      expect(message).toMatch(/^\.\.\/styles\/site\.css cannot be bundled: .* \(admin\/src\/styles\/site\.css:\d; 1 more error in its files\)$/);
      expect(fix).toMatch(OUT);
    }
  });

  it('a mistake in a sheet that it @imports, and a sheet of a package', async () => {
    const files = { 'src/styles/site.css': "@import './next.css';\n", 'src/styles/next.css': ".a { background: url('./gone.png') }\n", 'node_modules/map/map.css': ".m { background: url('./pin.png') }\n", 'node_modules/map/pin.png': 'x' };
    const css = "{ input: 'src/styles/site.css', outfile: 'site.css' }, { input: 'node_modules/map/map.css', outfile: 'map.css' }";
    expect(await said(app(`${IMPORT}import 'map/map.css';\n`, { files }, css, ['site', 'map']))).toEqual([
      ['CHECK-001', 'error', HOME, 1, '../styles/site.css cannot be bundled: Could not resolve "./gone.png" (admin/src/styles/next.css:1)', expect.stringMatching(OUT)],
      ['CHECK-001', 'error', HOME, 2, 'map/map.css cannot be bundled: No loader is configured for ".png" files: admin/node_modules/map/pin.png (admin/node_modules/map/map.css:1)', expect.stringMatching(OUT)],
    ]);
  });

  it('each import of it: from two files, from a sheet that cssEntries does not make, and by a pattern', async () => {
    const files = { 'src/about/app.tsx': "import '../part';\n", 'src/part.ts': "import './styles/site.css';\n", 'src/styles/all.css': "@import './site.css';\n" };
    expect((await said(app(IMPORT, { files }))).map(([code, , file, line]) => [code, file, line])).toEqual([['CHECK-001', HOME, 1], ['CHECK-001', 'admin/src/part.ts', 1]]);
    expect((await said(app("import '../styles/all.css';\n", { files }))).map(([code, , file, line]) => [code, file, line])).toContainEqual(['CHECK-001', 'admin/src/styles/all.css', 1]);
    expect((await said(app('void import(`../styles/${document.title}.css`);\n'))).map(([code, , file, line, message]) => [code, file, line, message])).toEqual([['CHECK-001', HOME, 1, '"../styles/**/*.css" cannot be bundled: Could not resolve "tailwindcss" (admin/src/styles/site.css:1)']]);
  });

  it('a mistake that another way leads to as well stands at its own place', async () => {
    const files = { 'src/styles/site.css': "@import './next.css';\n", 'src/styles/next.css': ".a { background: url('./gone.png') }\n" };
    expect((await said(app("import '../styles/next.css';\n", { files }, "{ input: 'src/styles/site.css', outfile: 'site.css' }"))).map(([code, , file, line]) => [code, file, line])).toEqual([['CHECK-001', 'admin/src/styles/next.css', 1]]);
  });

  it("control: a sheet that cssEntries does not make keeps the finding at its line, and so does one that a package's script imports", async () => {
    const files = { 'src/home/card.css': ".a { background: url('./gone.png') }\n", 'node_modules/widget/index.js': "import './w.css';\n", 'node_modules/widget/w.css': ".w { background: url('./gone.png') }\n" };
    expect((await said(app("import './card.css';\n", { files }))).map(([code, , file, line]) => [code, file, line])).toEqual([['CHECK-001', 'admin/src/home/card.css', 1]]);
    const [[, , file, line, message, fix]] = await said(app("import 'widget';\n", { files }, "{ input: 'node_modules/widget/w.css', outfile: 'w.css' }", ['w']));
    expect([file, line, message]).toEqual([HOME, 1, 'widget cannot be bundled: Could not resolve "./gone.png" (admin/node_modules/widget/w.css:1)']);
    expect(fix).not.toMatch(/^Take this import out/);
  });

  it('the built CLI, whose bundles run in a worker', () => {
    expect(checkBin(app(IMPORT)).body).toMatchObject({ ok: false, total: 1, diagnostics: [{ code: 'CHECK-001', file: HOME, line: 1 }] });
  }, 60_000);
});

describe('BB-322: one that does bundle', () => {
  const PLAIN = { files: { 'src/styles/site.css': '.own {}\n', 'src/styles/more.css': '.more {}\n' } };

  it('under the name of the page Tailwind makes another sheet of it, which is replaced: the import is to be taken out', async () => {
    expect(await said(app(IMPORT, PLAIN, "{ input: 'src/styles/site.css', outfile: 'home.css', tailwind: true }", ['home']))).toEqual([['CHECK-104', 'error', HOME, 1, "'../styles/site.css' brings the style sheet admin/src/styles/site.css, which replaces home.css of cssEntries", expect.stringMatching(OUT)]]);
  });

  it('one that no route of the page lists: the note says so, and the fix line names the import too', async () => {
    expect(await said(app(IMPORT, PLAIN, "{ input: 'src/styles/site.css', outfile: 'site.css' }", []))).toEqual([['CHECK-104', 'note', HOME, 1, "'../styles/site.css' brings the style sheet admin/src/styles/site.css: cssEntries makes site.css of it, and no route of home has 'site' in its css list", expect.stringMatching(OUT)]]);
  });

  it('a second time on the page: in its own file, and in the one of the page, which a route links too', async () => {
    const css = "{ input: 'src/styles/site.css', outfile: 'site.css' }, { input: 'src/styles/more.css', outfile: 'home.css' }";
    const home = `${IMPORT}import '../styles/more.css';\n`;
    expect(await said(app(home, PLAIN, css, ['site', 'home']))).toEqual([['CHECK-104', 'note', HOME, 1, "'../styles/site.css' brings the style sheet admin/src/styles/site.css a second time: a route of home links it in site.css, and now in home.css too", expect.stringMatching(OUT)]]);
    // Once, in the one of the page.
    expect(await said(app(home, PLAIN, css, ['home']))).toEqual([]);
  });

  it('control: where codeSplitting is computed, nobody knows whether it is there twice', async () => {
    const css = "{ input: 'src/styles/site.css', outfile: 'site.css' }, { input: 'src/styles/more.css', outfile: 'home.css' }";
    expect(await said(app(`${IMPORT}import '../styles/more.css';\n`, PLAIN, css, ['site', 'home'], '\n  codeSplitting: Boolean(process.env.SPLIT),'))).toEqual([]);
  });

  it('control: once on the page, by its route: nothing to say', async () => {
    expect(await said(app(IMPORT, PLAIN, "{ input: 'src/styles/site.css', outfile: 'site.css' }"))).toEqual([]);
  });
});

describe('BB-322: a sheet of its own that begins with Tailwind', () => {
  it.each(DOORS)('%s: the fix line says how the build makes one, and not to take the line out', async (_door, door) => {
    const [[code, , file, line, message, fix], ...more] = await said(app("import './card.css';\n", { files: { 'src/home/card.css': '@import "tailwindcss";\n.card { @apply p-4; }\n' } }), door);
    expect([code, file, line, message, more]).toEqual(['CHECK-001', 'admin/src/home/card.css', 1, 'Could not resolve "tailwindcss"', []]);
    expect(fix).toMatch(/^Only an entry of cssEntries with tailwind: true knows Tailwind\. .*@reference.*\.$/);
  });

  it("where check cannot read cssEntries, it may be the app's own: the same fix line says to take the import out then", async () => {
    const root = app(IMPORT, {}, "...JSON.parse(process.env.CSS ?? '[]')");
    expect(await said(root)).toEqual([['CHECK-001', 'error', 'admin/src/styles/site.css', 1, 'Could not resolve "tailwindcss"', expect.stringMatching(/ Where one makes this sheet already, take the import of it out of the page\. Else /)]]);
  });
});
