// BB-327, BB-328 and BB-329 (3.2.8 bug hunt, round 2, B.2 to B.4): three apps
// that are right, where CHECK-104 said that a style sheet is not on the page, or
// that it is lost.
// BB-327: codeSplitting on, and an entry of cssEntries that a function makes: it
// said "which no route links" of the sheet that this entry has. Nobody knows.
// BB-328: the app's Tailwind sheet takes the widget's by way of another one:
// Tailwind follows the @imports of that one too, and refuses sheets that take
// each other (tried with @tailwindcss/cli 4.3.3).
// BB-329: the import has the name of the sheet in other letters, `./Home.css`, on
// a disk that does not tell the two apart. It is the one that cssEntries makes.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const HOME = 'admin/src/home/app.tsx';
const IMPORT = "import { widget } from 'widget';\nconsole.log(widget);\n";
const FILES = {
  'node_modules/widget/index.js': "import './dist/w.css';\nexport const widget = 1;\n",
  'node_modules/widget/dist/w.css': '.w {}\n',
  'node_modules/widget/all.css': "@import './dist/w.css';\n",
  'src/app.css': 'p {}\n',
  'src/look.css': '.look {}\n',
};
function app(home: string, css: string, lists: string, { files = {}, more = '', above = '' }: { files?: Record<string, string>; more?: string; above?: string } = {}): string {
  const root = lintApp(home, { files: { ...FILES, ...files } });
  write(path.join(root, 'admin/build.ts'), `import { build } from '@getforma/build';
${above}
await build({
  app: 'fake',
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  cssEntries: [${css}],
  routes: { '/': { js: ['home'], css: ${lists} } },
  outputDir: 'dist',${more}
});
`);
  return root;
}
const said = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line, d.message]);

describe('BB-327: codeSplitting, and an entry of cssEntries that is not read', () => {
  const above = "const sheet = (name: string, input: string) => ({ input, outfile: `${name}.css` });";
  const OWN = "{ input: 'src/app.css', outfile: 'app.css' }", MADE = "sheet('look', 'src/look.css')";

  it.each(DOORS)('%s: nothing is said of a sheet that this entry may have', async (_door, door) => {
    expect(await said(app("import '../look.css';\n", `${OWN}, ${MADE}`, "['app', 'look']", { above, more: '\n  codeSplitting: true,' }), door)).toEqual([]);
  });

  it('control: where all entries are read, the note stays; without codeSplitting, it says what is not known', async () => {
    const SHEET = "'../look.css' brings the style sheet admin/src/look.css";
    expect(await said(app("import '../look.css';\n", OWN, "['app']", { more: '\n  codeSplitting: true,' }))).toEqual([['CHECK-104', 'note', HOME, 1, `${SHEET}, which no route links`]]);
    expect(await said(app("import '../look.css';\n", `${OWN}, ${MADE}`, "['app', 'look']", { above }))).toEqual([
      ['CHECK-104', 'note', HOME, 1, `${SHEET}, which takes the place of home.css if cssEntries makes one by that name; check cannot read cssEntries without running build.ts`],
    ]);
  });
});

describe("BB-328: a sheet that the app's Tailwind sheet takes by way of others", () => {
  const TAILWIND = "{ input: 'src/styles/site.css', outfile: 'site.css', tailwind: true }";
  const NOTE = ['CHECK-104', 'note', HOME, 1, "'widget' brings the style sheet admin/node_modules/widget/dist/w.css, which no route links"];
  const site = (files: Record<string, string>) => said(app(IMPORT, TAILWIND, "['site']", { files: { 'src/styles/site.css': '@import "tailwindcss";\n@import "./widgets.css";\n.own {}\n', ...files } }));

  it.each(DOORS)('%s: two levels down', async (_door, door) => {
    expect(await said(app(IMPORT, TAILWIND, "['site']", { files: { 'src/styles/site.css': '@import "./widgets.css";\n', 'src/styles/widgets.css': '@import "widget/dist/w.css";\n' } }), door)).toEqual([]);
  });

  it.each([
    ['three, the last by a path in the package', { 'src/styles/widgets.css': '@import "widget/all.css" layer(components);\n' }],
    ['from another folder', { 'src/styles/widgets.css': "@import '../parts/more.css';\n", 'src/parts/more.css': "@import '../../node_modules/widget/dist/w.css';\n" }],
    ['in sheets that take each other: each is read once', { 'src/styles/widgets.css': "@import './site.css';\n@import './widgets.css';\n@import 'widget/dist/w.css';\n" }],
  ])('%s', async (_what, files) => {
    expect(await site(files)).toEqual([]);
  });

  it.each([
    ['the second sheet takes none', { 'src/styles/widgets.css': '.more {}\n' }],
    ['it is not there', {}],
    ['its @import stands in a comment, or is a url(…)', { 'src/styles/widgets.css': '/* @import "widget/dist/w.css"; */\n@import url("widget/dist/w.css");\n' }],
  ])('control: %s: the note stays', async (_what, files: Record<string, string>) => {
    expect(await site(files)).toEqual([NOTE]);
  });

  it('a second sheet outside the app root is not read: nobody knows what it takes', async () => {
    const root = app(IMPORT, TAILWIND, "['site']", { files: { 'src/styles/site.css': '@import "../../../../../shared/more.css";\n' } });
    write(path.join(root, '../../shared/more.css'), '.more {}\n');
    expect(await said(root)).toEqual([]);
  });
});

describe('BB-329: an import that has the name of the sheet in other letters', () => {
  /** Whether this disk opens a file by its name in another letter case, as macOS and Windows do. */
  const ANY_CASE = existsSync(import.meta.filename.toUpperCase());
  const OWN = "{ input: 'src/home/home.css', outfile: 'home.css' }";
  const files = { 'src/home/home.css': '.home {}\n' };

  it.runIf(ANY_CASE)('is the one that cssEntries makes: nothing is lost', async () => {
    expect(await said(app("import './Home.css';\n", OWN, "['home']", { files }))).toEqual([]);
    // As by its own letters, where no route lists it.
    for (const name of ['home', 'Home']) {
      expect((await said(app(`import './${name}.css';\n`, OWN, '[]', { files }))).map(([code, severity, , , message]) => [code, severity, message])).toEqual([
        ['CHECK-104', 'note', `'./${name}.css' brings the style sheet admin/src/home/${name}.css: cssEntries makes home.css of it, and no route of home has 'home' in its css list`],
      ]);
    }
  });

  it('control: another sheet of the page is lost, as before', async () => {
    expect(await said(app("import '../look.css';\n", OWN, "['home']", { files }))).toEqual([['CHECK-104', 'error', HOME, 1, "'../look.css' brings the style sheet admin/src/look.css, which replaces home.css of cssEntries"]]);
  });
});
