// BB-308 (3.2.7 bug hunt, round 4, A.3): a package whose own script imports its
// style sheets (@fullcalendar/core 5), on a page of a navigation group. With
// the advice of CHECK-104 followed in full, the entry in cssEntries and its name
// in the route, the build still stops (BUILD-827): the import is the package's.
// Tried with the native-router starter, @getforma/build 3.2.0, its server and
// Chromium: on a page outside the group, with the sheet in cssEntries and in the
// css list of the route, such a widget builds and has its styles.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const WIDGET = { 'node_modules/widget/index.js': "import './sheet.css';\nexport const widget = 1;\n", 'node_modules/widget/sheet.css': '.w {}\n', 'src/extra.css': '.extra {}\n', 'src/navigation.ts': 'export default () => {};\n' };
/** An app whose home page is in a navigation group, and whose about page is not. */
function app(home: string, about = ''): string {
  const root = lintApp(home, { files: { ...WIDGET, 'src/about/app.tsx': about }, ssr: true });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", "outputDir: 'dist',\n  navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],"));
  return root;
}
const IMPORT = "import { widget } from 'widget';\nconsole.log(widget);\n";
const fixes = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.fix]);
const OUTSIDE = /^A package's script brings this sheet, .*on a page outside the navigation group\..*\.$/;

describe("BB-308: a package's script that brings a style sheet into a navigation group", () => {
  it.each(DOORS)('%s: the fix line puts the widget on a page outside the group', async (_door, door) => {
    const [[code, severity, fix], ...more] = await fixes(app(IMPORT), door);
    expect([code, severity, more]).toEqual(['CHECK-104', 'error', []]);
    expect(fix).toMatch(OUTSIDE);
    // What was there does not help: the import is not the app's to take out.
    expect(fix).not.toContain("In place of a style sheet's import");
  });

  it('the same for the client of the group', async () => {
    const root = app('');
    write(path.join(root, 'admin/src/navigation.ts'), `${IMPORT}export default () => {};\n`);
    expect(await fixes(root)).toEqual([['CHECK-104', 'error', expect.stringMatching(OUTSIDE)]]);
  });

  it("control: a sheet that the app itself imports there, its own or a package's, goes to cssEntries", async () => {
    for (const name of ['../extra.css', 'widget/sheet.css']) expect(await fixes(app(`import '${name}';\n`))).toEqual([['CHECK-104', 'error', expect.stringMatching(/^In place of a style sheet's import, put /)]]);
  });

  it('control: the widget on a page outside the group has the fix line that it had', async () => {
    expect(await fixes(app('', IMPORT))).toEqual([['CHECK-104', 'note', expect.stringMatching(/^In place of a style sheet's import, put /)]]);
  });
});
