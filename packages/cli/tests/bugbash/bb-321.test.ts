// BB-321 (3.2.8 bug hunt, round 1, B.2): the advice for a page of a navigation
// group that imports a style sheet, followed word for word. With the entry in
// cssEntries and its name in the css list of the page's routes the build stops
// at the lists: "all routes in group main must have identical CSS and font sets"
// (BUILD-827). Tried with the native-router starter, its server and Chromium:
// with the same list in every route of the group, the layout's too, the page
// has the sheet.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const LISTS = / In a navigation group every route, the layout's too, needs the same css list, or the build stops \(BUILD-827\)\.$/;
/** An app whose home page is in a navigation group, and whose about page is not; `css` is its cssEntries. */
function app(home: string, about = '', css = ''): string {
  const files = { 'src/extra.css': '.extra {}\n', 'src/home/themes/dark.css': '.dark {}\n', 'src/navigation.ts': 'export default () => {};\n', 'src/about/app.tsx': about, 'node_modules/widget/index.js': "import './w.css';\n", 'node_modules/widget/w.css': '.w {}\n' };
  const root = lintApp(home, { files, ssr: true });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],\n  cssEntries: [${css}],`));
  return root;
}
const fixes = async (root: string, door = DOORS[0][1]) => (await check(root, door)).data.diagnostics.map((d) => [d.code, d.severity, d.fix]);

describe('BB-321: a style sheet of a page in a navigation group', () => {
  it.each(DOORS)('%s: the fix line says what goes into cssEntries, and that every route of the group needs the same list', async (_door, door) => {
    const [[code, severity, fix], ...more] = await fixes(app("import '../extra.css';\n"), door);
    expect([code, severity, more]).toEqual(['CHECK-104', 'error', []]);
    expect(fix).toMatch(/^In place of a style sheet's import, put \{ input: /);
    expect(fix).toMatch(LISTS);
  });

  it('the same for the client of the group, for a sheet that cssEntries makes already, and for a pattern', async () => {
    const client = app('');
    write(path.join(client, 'admin/src/navigation.ts'), "import './extra.css';\nexport default () => {};\n");
    for (const root of [client, app("import '../extra.css';\n", '', "{ input: 'src/extra.css', outfile: 'extra.css' }"), app('void import(`./themes/${document.title}.css`);\n')]) {
      expect(await fixes(root)).toEqual([['CHECK-104', 'error', expect.stringMatching(LISTS)]]);
    }
  });

  it('where the sheet does not bundle, by a font or by its language, or is made by cssEntries already', async () => {
    const files = { 'src/home/font.css': "@font-face { src: url('./f.woff2') }\n", 'src/home/f.woff2': 'x', 'src/home/card.scss': '$a: 1;\n', 'src/home/tail.css': "@import 'tailwindcss';\n", 'node_modules/map/map.css': "@font-face { src: url('./f.woff2') }\n", 'node_modules/map/f.woff2': 'x', 'node_modules/tailwindcss/package.json': '{"name":"tailwindcss","exports":{".":{"style":"./index.css"}}}', 'node_modules/tailwindcss/index.css': '' };
    for (const [name, css] of [['./font.css', ''], ['./card.scss', ''], ['./tail.css', ''], ['map/map.css', ''], ['./font.css', "{ input: 'src/home/font.css', outfile: 'font.css' }"]]) {
      const root = app(`import '${name}';\n`, '', css);
      for (const [file, text] of Object.entries(files)) write(path.join(root, 'admin', file), text);
      expect([name, css, await fixes(root)]).toEqual([name, css, [['CHECK-001', 'error', expect.stringMatching(LISTS)]]]);
    }
  });

  it('control: a widget whose script brings its sheet goes outside the group, where a list is its own; and a page outside it has no such word', async () => {
    for (const root of [app("import 'widget';\n"), app('', "import '../extra.css';\n"), app('', "import 'widget';\n")]) {
      const [[code, , fix], ...more] = await fixes(root);
      expect([code, more]).toEqual(['CHECK-104', []]);
      expect(fix).not.toMatch(LISTS);
    }
  });
});
