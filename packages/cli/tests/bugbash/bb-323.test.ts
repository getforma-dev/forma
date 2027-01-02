// BB-323 (3.2.8 bug hunt, round 1, B.4): cssEntries with an input that build.ts
// computes, as by require.resolve, and with outfiles that are written out. The
// note of BB-306 stayed on an app that is right: its names say that no sheet
// takes the place of another, and the one with the computed input is the one
// that the widget of the page brings. What is not known gives no note now. Only
// where the sheet of the page has the name of such an entry it does take its
// place, and nobody knows whether anything is lost: that is said.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { installRealEsbuild } from '../check-fixtures.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';
import { tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const HOME = 'admin/src/home/app.tsx';
const WIDGET = { 'node_modules/widget/index.js': "import './w.css';\nexport const widget = 1;\n", 'node_modules/widget/w.css': '.w {}\n', 'src/app.css': 'p {}\n', 'src/extra.css': '.extra {}\n' };
const IMPORT = "import { widget } from 'widget';\nconsole.log(widget);\n";
const OWN = "{ input: 'src/app.css', outfile: 'site.css' }";

const buildTs = (css: string, lists: string, more = '') => `import { createRequire } from 'node:module';
import { build } from '@getforma/build';

const { resolve } = createRequire(import.meta.url);
await build({
  app: 'fake',
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  cssEntries: [${css}],
  routes: { '/': { js: ['home'], css: ${lists} } },
  outputDir: 'dist',${more}
});
`;
function app(home: string, css: string, lists: string, more = ''): string {
  const root = lintApp(home, { files: WIDGET });
  write(path.join(root, 'admin/build.ts'), buildTs(css, lists, more));
  return root;
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line, d.message]);
const SHEET = "'widget' brings the style sheet admin/node_modules/widget/w.css";

describe('BB-323: an input that build.ts computes, and outfiles that are written out', () => {
  it.each(DOORS)('%s: an app that is right has no finding', async (_door, door) => {
    for (const input of ["[resolve('widget/w.css')]", "resolve('widget/w.css')", "['src/extra.css', resolve('widget/w.css')]", "['w'].map((name) => `node_modules/widget/${name}.css`)"]) {
      expect(await said(app(IMPORT, `${OWN}, { input: ${input}, outfile: 'widget.css' }`, "['site', 'widget']"), door)).toEqual([]);
    }
  });

  it('the same where routes are not read', async () => {
    expect(await said(app(IMPORT, `${OWN}, { input: resolve('widget/w.css'), outfile: 'widget.css' }`, "String(process.env.CSS).split(',')"))).toEqual([]);
  });

  it('where no route of the page lists that entry, no route links the sheet: the note stays', async () => {
    expect(await said(app(IMPORT, `${OWN}, { input: resolve('widget/w.css'), outfile: 'widget.css' }`, "['site']"))).toEqual([['CHECK-104', 'note', HOME, 1, `${SHEET}, which no route links`]]);
  });

  it("under the page's name: the sheet of the page takes its place, and what that one held is not known", async () => {
    const MAY = ['CHECK-104', 'note', HOME, 1, `${SHEET}, which takes the place of home.css of cssEntries; check cannot read the input of that one without running build.ts`];
    for (const input of ["resolve('widget/w.css')", "['node_modules/widget/w.css', resolve('other')]"]) expect(await said(app(IMPORT, `${OWN}, { input: ${input}, outfile: 'home.css' }`, "['site', 'home']"))).toEqual([MAY]);
    // Whether Tailwind makes another sheet of it is computed.
    expect(await said(app(IMPORT, `{ input: 'node_modules/widget/w.css', outfile: 'home.css', tailwind: Boolean(process.env.TAILWIND) }`, "['home']"))).toEqual([MAY]);
    // With codeSplitting the page's has another name.
    expect(await said(app(IMPORT, `{ input: resolve('widget/w.css'), outfile: 'home.css' }`, "['home']", '\n  codeSplitting: true,'))).toEqual([]);
  });

  it('a file of that one which is written out and which the page does not bring is lost: an error, as before', async () => {
    expect(await said(app(IMPORT, `{ input: ['src/app.css', resolve('widget/w.css')], outfile: 'home.css' }`, "['home']"))).toEqual([['CHECK-104', 'error', HOME, 1, `${SHEET}, which replaces home.css of cssEntries`]]);
  });

  it('control: a computed outfile may be the name of the page: the note of BB-306', async () => {
    expect(await said(app(IMPORT, `${OWN}, { input: 'src/extra.css', outfile: String(process.env.OUT) }`, "['site']"))).toEqual([['CHECK-104', 'note', HOME, 1, `${SHEET}, which takes the place of home.css if cssEntries makes one by that name; check cannot read cssEntries without running build.ts`]]);
  });
});

describe('BB-323: forma verify', () => {
  const lines = async (css: string, lists: string) => {
    const root = tsOnlyApp(WRITES_MANIFEST());
    installRealEsbuild(root);
    for (const [name, text] of Object.entries({ ...WIDGET, 'src/home/app.tsx': IMPORT, 'build.ts': buildTs(css, lists) })) write(path.join(root, name), text);
    const { data } = await verify(root, 'full');
    expect([data.done, data.diagnostics]).toEqual([true, []]);
    return data.info.filter((line) => line.includes('style sheet'));
  };

  it('no line for an app that is right, and one where the names are the same', async () => {
    expect(await lines(`${OWN}, { input: resolve('widget/w.css'), outfile: 'widget.css' }`, "['site', 'widget']")).toEqual([]);
    expect(await lines(`{ input: resolve('widget/w.css'), outfile: 'home.css' }`, "['home']")).toEqual(["src/home/app.tsx:1: 'widget' brings the style sheet node_modules/widget/w.css, which takes the place of home.css of cssEntries; verify cannot read the input of that one without running build.ts"]);
  }, 60_000);
});
