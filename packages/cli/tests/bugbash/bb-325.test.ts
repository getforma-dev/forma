// BB-325 (3.2.8 bug hunt, round 1, B.6): a widget whose script brings its style
// sheet, in an app whose own Tailwind sheet takes that one by an @import. The
// rules are in the sheet that the route links, and CHECK-104 said "which no
// route links". An entry of cssEntries with tailwind: true has the sheets that
// its file @imports, at any level (BB-328). Tried with @tailwindcss/cli
// 4.3: it takes a name in quotes, also with a layer or a media query, and
// leaves url(…) in the sheet as it is. Without tailwind no @import is followed.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const HOME = 'admin/src/home/app.tsx';
const IMPORT = "import { widget } from 'widget';\nconsole.log(widget);\n";
const SHEET = "'widget' brings the style sheet admin/node_modules/widget/dist/w.css";
const NOTE = ['CHECK-104', 'note', HOME, 1, `${SHEET}, which no route links`];

/** An app whose own sheet, src/styles/site.css, is this, and is made by an entry with these options. */
function app(sheet: string, { more = ', tailwind: true', lists = "['site']", outfile = 'site.css', input = "'src/styles/site.css'", home = IMPORT } = {}): string {
  const root = lintApp(home, {
    files: {
      'node_modules/widget/index.js': "import './dist/w.css';\nexport const widget = 1;\n",
      'node_modules/widget/dist/w.css': '.w {}\n',
      'src/styles/site.css': sheet,
      'src/styles/next.css': "@import url('widget/dist/w.css');\n",
      'src/extra.css': '.extra {}\n',
    },
  });
  write(path.join(root, 'admin/build.ts'), `import { build } from '@getforma/build';
await build({
  app: 'fake',
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  cssEntries: [{ input: ${input}, outfile: '${outfile}'${more} }],
  routes: { '/': { js: ['home'], css: ${lists} } },
  outputDir: 'dist',
});
`);
  return root;
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line, d.message]);

describe("BB-325: a style sheet that the app's Tailwind sheet takes by an @import", () => {
  it.each(DOORS)("%s: the widget's sheet is on the page, and nothing is said", async (_door, door) => {
    expect(await said(app('@import "tailwindcss";\n@import "widget/dist/w.css";\n.own {}\n'), door)).toEqual([]);
  });

  it.each(["@import 'widget/dist/w.css' layer(components);", '@import "../../node_modules/widget/dist/w.css" screen;', '@layer base;\n@import "widget/dist/w.css";'])('by %s', async (statement) => {
    expect(await said(app(`${statement}\n.own {}\n`))).toEqual([]);
  });

  it('a sheet of the app that a page imports too', async () => {
    expect(await said(app('@import "../extra.css";\n', { home: "import '../extra.css';\n" }))).toEqual([]);
  });

  it.each([
    ['in a comment', '/* @import "widget/dist/w.css"; */\n'],
    ['by url(…)', '@import url("widget/dist/w.css");\n'],
    ['by url(…) two levels down', '@import "./next.css";\n'],
    ['another sheet', '@import "../extra.css";\n'],
  ])('control: %s: the note stays', async (_what, sheet) => {
    expect(await said(app(sheet))).toEqual([NOTE]);
  });

  it('control: an entry without tailwind, which copies its file as it is, and a second input, which Tailwind does not take', async () => {
    const sheet = '@import "widget/dist/w.css";\n';
    expect(await said(app(sheet, { more: '' }))).toEqual([NOTE]);
    expect(await said(app(sheet, { input: "['src/extra.css', 'src/styles/site.css']" }))).toEqual([NOTE]);
  });

  it('a Tailwind sheet outside the app root is not read: nobody knows what it takes, and nothing is said', async () => {
    const root = app('', { input: "'../../../shared/site.css'" });
    write(path.join(root, '../../shared/site.css'), '.own {}\n');
    expect(await said(root)).toEqual([]);
  });

  it('where no route of the page lists the Tailwind sheet, the note says so; under the name of the page it is replaced, as before', async () => {
    const sheet = '@import "widget/dist/w.css";\n';
    expect(await said(app(sheet, { lists: '[]' }))).toEqual([['CHECK-104', 'note', HOME, 1, `${SHEET}: cssEntries makes site.css of it, and no route of home has 'site' in its css list`]]);
    expect(await said(app(sheet, { outfile: 'home.css', lists: "['home']" }))).toEqual([['CHECK-104', 'error', HOME, 1, `${SHEET}, which replaces home.css of cssEntries`]]);
  });
});
