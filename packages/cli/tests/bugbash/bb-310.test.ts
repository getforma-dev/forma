// BB-310 (3.2.7 bug hunt, round 4, B.1): for an imported .scss file the advice of
// CHECK-001 was that of a style sheet, an entry in cssEntries. That copies the
// file as it is: no rule of it works in a browser, and forma verify full said
// "done". The build knows none of these languages, so the file is compiled to
// .css first. No command stands there: which compiler is the app's own choice.

import { describe, expect, it } from 'vitest';
import { check, DOORS, lintApp } from '../lint-app.js';

const KNOWS = (language: string) => `The build knows no ${language}: compile the file to .css first, or take the .css that its package brings. `;

describe('BB-310: a style sheet in a language that the build does not know', () => {
  it.each(DOORS)('%s: the fix line says to compile it first, and to name the .css in cssEntries', async (_door, door) => {
    for (const ssr of [false, true]) {
      for (const [name, language] of [['card.scss', 'Sass'], ['card.sass', 'Sass'], ['card.less', 'Less'], ['card.styl', 'Stylus'], ['Card.SCSS', 'Sass']]) {
        const r = await check(lintApp(`import './${name}';\n`, { files: { [`src/home/${name}`]: '$pad: 12px;\n' }, ssr }), door);
        expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 8, expect.stringMatching(/^No loader is configured for "\.\w+" files: admin\/src\/home\/\w+\.\w+$/)]]);
        const { fix } = r.data.diagnostics[0];
        expect(fix.startsWith(KNOWS(language))).toBe(true);
        expect(fix).toContain("{ input: 'src/styles/page.css', outfile: 'page.css' } in cssEntries of build.ts, and 'page' in the css list of its routes");
        expect(fix).toMatch(/\.$/);
        expect(fix).not.toMatch(/\b(?:npx|npm|pnpm|yarn|sass |lessc|stylus )/);
      }
    }
  }, 60_000);

  it("a package's own, that a page or a style sheet of the app names", async () => {
    const files = { 'node_modules/kit/scss/kit.scss': '$a: 1;\n', 'src/home/page.css': "@import 'kit/scss/kit.scss';\n" };
    for (const [name, file] of [['kit/scss/kit.scss', 'admin/src/home/app.tsx'], ['./page.css', 'admin/src/home/page.css']]) {
      const r = await check(lintApp(`import '${name}';\n`, { files }));
      expect(r.found.map(([code, at]) => [code, at])).toEqual([['CHECK-001', file]]);
      expect(r.data.diagnostics[0].fix.startsWith(KNOWS('Sass'))).toBe(true);
    }
  });

  it("control: one that a package's own script imports, which the app cannot change, and another kind of file have the line that they had", async () => {
    for (const [home, files] of [
      ["import 'kit';\n", { 'node_modules/kit/index.js': "import './kit.scss';\n", 'node_modules/kit/kit.scss': '$a: 1;\n' }],
      ["import words from './words.md';\nconsole.log(words);\n", { 'src/home/words.md': 'x' }],
    ] as const) {
      const r = await check(lintApp(home, { files }));
      expect(r.found.map(([code]) => code)).toEqual(['CHECK-001']);
      expect(r.data.diagnostics[0].fix).toMatch(/^The build takes only /);
    }
  });
});
