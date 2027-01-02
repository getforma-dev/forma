// BB-303 (3.2.7 bug hunt, round 3, A.2): the advice of CHECK-104, followed word
// for word. An entry of cssEntries copies its sheet as it is, so one that holds
// `@import "./colors.css"` ended in "done: yes" and a 404 in the browser. Tried
// with @getforma/build 3.2.0, the dashboard template's server and Chromium: a
// list with the imported sheet first gives the rules in their order, and the
// browser asks for nothing more; with the imported one last it does. With
// `tailwind: true` the build takes the first of a list alone, and that sheet's
// @imports are followed and its @apply made. And where a package's script brings
// the sheet, the message did not say which file the advice is about.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { explainOwnCode } from '../../src/commands/explain.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const HOME = 'admin/src/home/app.tsx';
/** A package whose script imports two style sheets, the first of which imports another, and that gives one by a name of its exports. */
const WIDGET = {
  'node_modules/widget/package.json': JSON.stringify({ name: 'widget', version: '1.0.0', type: 'module', exports: { '.': './index.js', './css': './dist/widget.css' } }),
  'node_modules/widget/index.js': "import './dist/widget.css';\nimport './dist/print.css';\nexport const widget = 1;\n",
  'node_modules/widget/dist/widget.css': "@import './base.css';\n.w { color: red }\n",
  'node_modules/widget/dist/base.css': '.b { color: red }\n',
  'node_modules/widget/dist/print.css': '.p { color: red }\n',
};
/** An app whose cssEntries make one sheet of these, which the route of its home page lists. */
function app(home: string, made: string[] = [], files = {}): string {
  const root = lintApp(home, { files: { ...WIDGET, ...files } });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  cssEntries: [{ input: ${JSON.stringify(made)}, outfile: 'widget.css' }],`).replace("js: ['home'], css: []", "js: ['home'], css: ['widget']"));
  return root;
}
const IMPORT = "import { widget } from 'widget';\nconsole.log(widget);\n";
const messages = async (root: string, door = DOORS[0][1]) => (await check(root, door)).found.map(([code, file, line, , message]) => [code, file, line, message]);
const BRINGS = (name: string, sheet: string) => `${name} brings the style sheet ${sheet}, which no route links`;

describe('BB-303: the message names the file that the advice is about', () => {
  it.each(DOORS)('%s: of a package whose script imports it, and not one that it imports itself', async (_door, door) => {
    const [[code, file, line, message], ...more] = await messages(app(IMPORT), door);
    expect([code, file, line, more]).toEqual(['CHECK-104', HOME, 1, []]);
    expect(message).toMatch(/^'widget' brings the style sheet admin\/node_modules\/widget\/dist\/(?:widget|print)\.css, which no route links$/);
  });

  it('by a name that package.json gives it', async () => {
    expect(await messages(app("import 'widget/css';\n"))).toEqual([['CHECK-104', HOME, 1, BRINGS("'widget/css'", 'admin/node_modules/widget/dist/widget.css')]]);
  });

  it('the next one, once cssEntries makes the first, and nothing when it makes them all', async () => {
    const sheets = (...names: string[]) => names.map((name) => `node_modules/widget/dist/${name}.css`);
    expect(await messages(app(IMPORT, sheets('base', 'widget')))).toEqual([['CHECK-104', HOME, 1, BRINGS("'widget'", 'admin/node_modules/widget/dist/print.css')]]);
    expect(await messages(app(IMPORT, sheets('print')))).toEqual([['CHECK-104', HOME, 1, BRINGS("'widget'", 'admin/node_modules/widget/dist/widget.css')]]);
    expect(await messages(app(IMPORT, sheets('base', 'widget', 'print')))).toEqual([]);
  });

  it('a sheet outside the app root, by its name alone', async () => {
    const [[, , , message]] = await messages(app("import '../../../../../shared/theme.css';\n", [], { '../../../shared/theme.css': '.t {}\n' }));
    expect(message).toMatch(/ brings the style sheet "?<outside-root>\/theme\.css"?, which no route links$/);
  });
});

describe('BB-303: the advice', () => {
  const ADVICE = [/@imports is not followed: name that one too, before it, as input: \['a\.css', 'b\.css'\]/, /Only an entry with tailwind: true, of one file, follows an @import and knows @apply/];

  it('says what becomes of an @import and of a Tailwind directive, whole, in check and in explain', async () => {
    const sheet = (await check(app("import '../page.css';\n", [], { 'src/page.css': '.a {}\n' }))).data.diagnostics[0].fix;
    const font = (await check(app("import '../page.css';\n", [], { 'src/page.css': "@font-face { src: url('./f.woff2') }\n", 'src/f.woff2': 'x' }))).data.diagnostics[0].fix;
    for (const fix of [sheet, font, explainOwnCode(loadBundle('3.2.0'), 'CHECK-104')!.fix]) {
      for (const part of ADVICE) expect(fix).toMatch(part);
      // Not cut at the cap of a fix line.
      expect(fix).toMatch(/\.$/);
    }
  });
});
