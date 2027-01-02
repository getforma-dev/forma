// BB-326 (3.2.8 bug hunt, round 2, B.1): a name that build.ts declares twice, at
// the top and nearer to build(): a parameter, the variable of a loop, a name of a
// block or of a function. forma took what stands at the top for what build() is
// given. Since BB-324 an app that builds got an error from it (CHECK-001); before
// that, the pages and the style sheets of the other list. Such a name is not read
// now, like any other that a function is given. Each of these shapes was built
// with @getforma/build 3.2.0.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBuildConfig } from '../../src/core/entries.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const HOME = "{ entry: 'src/home/app.tsx', outfile: 'home.js' }", ABOUT = "{ entry: 'src/about/app.tsx', outfile: 'about.js' }";
const APP = "{ input: 'src/app.css', outfile: 'app.css' }", LOOK = "{ input: 'src/look.css', outfile: 'look.css' }";
const ROUTES = "{ '/': { js: ['home'], css: ['app', 'look'] }, '/about': { js: ['about'], css: ['look'] } }";
const call = ({ entries = `[${HOME}, ${ABOUT}]`, css = `[${APP}, ${LOOK}]`, routes = ROUTES } = {}) => `build({ app: 'fake', entryPoints: ${entries}, cssEntries: ${css}, routes: ${routes}, outputDir: 'dist' })`;
const source = (text: string) => `import { build } from '@getforma/build';\n${text}\n`;
const read = (text: string) => parseBuildConfig(source(text), '/app/admin/build.ts');

/** The list `css` at the top has one sheet, and the one that build() is given both. */
const SHEETS: Array<[string, string]> = [
  ["a function's parameter", `const css = [${APP}];\nasync function make(css: any[]) {\n  await ${call({ css: 'css' })};\n}\nawait make([...css, ${LOOK}]);`],
  ["an arrow function's, with a default", `const css = [${APP}];\nconst make = (css: any[] = []) => ${call({ css: 'css' })};\nawait make([...css, ${LOOK}]);`],
  ['one that is destructured', `const css = [${APP}];\nconst make = ({ css }: { css: any[] }) => ${call({ css: 'css' })};\nawait make({ css: [...css, ${LOOK}] });`],
  ["a method's", `const css = [${APP}];\nclass Maker { async make(css: any[]) { await ${call({ css: 'css' })}; } }\nawait new Maker().make([...css, ${LOOK}]);`],
  ['in a shorthand', `const cssEntries = [${APP}];\nconst make = (cssEntries: any[]) => build({ app: 'fake', entryPoints: [${HOME}, ${ABOUT}], cssEntries, routes: ${ROUTES}, outputDir: 'dist' });\nawait make([...cssEntries, ${LOOK}]);`],
  ['in a list that spreads it', `const css = [{ input: 'src/look.css', outfile: 'other.css' }];\nconst make = (css: any[]) => ${call({ css: `[${APP}, ...css]` })};\nawait make([${LOOK}]);\nconsole.log(css);`],
  ['the variable of a loop', `const css = [${APP}];\nfor (const css of [[${APP}, ${LOOK}]]) await ${call({ css: 'css' })};\nconsole.log(css);`],
  ['a name of a block', `const css = [${APP}];\n{\n  const css = [${APP}, ${LOOK}];\n  await ${call({ css: 'css' })};\n}\nconsole.log(css);`],
  ['a var of a function', `const css = [${APP}];\nasync function go() {\n  if (css === undefined) {\n    var css = [${APP}, ${LOOK}];\n    await ${call({ css: 'css' })};\n  }\n}\nawait go();`],
  ['a var of a static block', `const css = [${APP}];\nexport class Maker {\n  static done: Promise<unknown>;\n  static {\n    var css = [${APP}, ${LOOK}];\n    this.done = ${call({ css: 'css' })};\n  }\n}\nconsole.log(css);`],
  ['a name of a namespace', `const css = [${APP}];\nnamespace Site {\n  const css = [${APP}, ${LOOK}];\n  export const done = ${call({ css: 'css' })};\n}\nawait Site.done;\nconsole.log(css);`],
];

describe('BB-326: a name that is declared nearer to build() than the one at the top', () => {
  it.each(SHEETS)('%s: the style sheets are not those at the top', (_what, text) => {
    const config = read(text);
    expect([config.cssEntries, config.unmade]).toEqual([undefined, undefined]);
    expect(config.entryPoints.map(({ page }) => page)).toEqual(['home', 'about']);
  });

  it('the pages, the routes, the options and a file name: not read, and said so', () => {
    expect(read(`const entries = [${HOME}];\nconst make = (entries: any[]) => ${call({ entries: 'entries' })};\nawait make([...entries, ${ABOUT}]);`)).toMatchObject({ entryPoints: [], unread: ['entryPoints'] });
    const routes = read(`const routes = { '/old': { js: ['old'], css: ['old'] } };\nconst make = (routes: any) => ${call({ routes: 'routes' })};\nawait make(${ROUTES});\nconsole.log(routes);`);
    expect([routes.routes, routes.unread, routes.unmade]).toEqual([{}, ['routes'], undefined]);
    // The place of the pages is the call, and not the key of the options at the top.
    const options = read(`const options = {\n  app: 'fake', entryPoints: [${HOME}], routes: {}, outputDir: 'old',\n};\nconst make = (options: any) => build(options);\nawait make({ ...options, outputDir: 'dist' });`);
    expect(options).toMatchObject({ entryPoints: [], unread: ['build call'], outputUnknown: true, entriesAt: { line: 5 } });
    expect(read(`const file = 'old.js';\nconst make = (file: string) => ${call({ entries: `[${HOME}, { entry: 'src/about/app.tsx', outfile: file }]` })};\nawait make('about.js');\nconsole.log(file);`)).toMatchObject({ entryPoints: [{ page: 'home' }], unread: ['entryPoints[]'] });
  });

  it.each(DOORS)('%s: no error in an app that builds', async (_door, door) => {
    for (const [, text] of [SHEETS[0], SHEETS[6]]) {
      const root = lintApp('export {};\n', { files: { 'src/app.css': 'p {}\n', 'src/look.css': '.look {}\n' } });
      write(path.join(root, 'admin/build.ts'), source(text));
      expect((await check(root, door)).data.diagnostics).toEqual([]);
    }
  });

  it('nor one for a sheet that a page imports: whether it takes the place of another is not known', async () => {
    const root = lintApp("import '../look.css';\n", { files: { 'src/app.css': 'p {}\n', 'src/look.css': '.look {}\n' } });
    write(path.join(root, 'admin/build.ts'), source(`const css = [{ input: 'src/app.css', outfile: 'home.css' }];\nconst make = (css: any[]) => ${call({ css: 'css', routes: "{ '/': { js: ['home'], css: ['app'] } }" })};\nawait make([${APP}]);\nconsole.log(css);`));
    expect((await check(root)).data.diagnostics.map(({ code, severity, message }) => [code, severity, message])).toEqual([
      ['CHECK-104', 'note', "'../look.css' brings the style sheet admin/src/look.css, which takes the place of home.css if cssEntries makes one by that name; check cannot read cssEntries without running build.ts"],
    ]);
  });
});

describe('BB-326: what stands at the top is still read where no nearer name is in the way', () => {
  const TOP = `const entries = [${HOME}, ${ABOUT}];\nconst css = [${APP}, ${LOOK}];\nconst routes = ${ROUTES};\n`;
  const CALL = call({ entries: 'entries', css: 'css', routes: 'routes' });
  it.each([
    ['in a function', `async function make() { await ${CALL}; }\nawait make();`],
    ['in a loop, a block and a try', `for (const mode of ['a']) { try { console.log(mode); await ${CALL}; } catch (error) { console.log(error); } }`],
    ['where other functions and blocks have such names', `const names = (css: any[]) => css.map((entries) => entries.outfile);\nconsole.log(names([]));\n{ const routes = 1; console.log(routes); }\nfor (const entries of [1]) console.log(entries);\nawait ${CALL};`],
    ['where a function beside the call has one', `const make = (extra: any) => { const show = (css: number) => css; console.log(show(1), extra); return ${CALL}; };\nawait make(1);`],
  ])('%s', (_what, text) => {
    const config = read(TOP + text);
    expect(config.unread).toEqual([]);
    expect(config.entryPoints.map(({ page }) => page)).toEqual(['home', 'about']);
    expect(config.cssEntries?.map(({ outfile }) => outfile)).toEqual(['app.css', 'look.css']);
    expect(config.routes).toEqual({ '/': ['home'], '/about': ['about'] });
  });
});
