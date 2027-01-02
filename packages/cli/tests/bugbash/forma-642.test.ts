// What FORMA-642 left (FORMA-663, item 9). Before it bundles, the build looks
// for server functions with a guard of its own: of each file that holds the
// words "use server" it makes a syntax tree with Babel, in the app and in the
// installed packages. check looked for the directive with its own parser, and in
// the app's own files alone. Not found were a directive in a package; one in a
// file with decorators, which check's parser does not know; and the words, in a
// comment too, in a file that Babel cannot read and esbuild can: the build stops
// there. Each case was tried with @getforma/build 3.2.0.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_FILES_READ } from '../../src/core/bundle.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp, type Given } from '../lint-app.js';

const HOME = 'admin/src/home/app.tsx';
const USE = "import { save } from 'actions';\nconsole.log(save);\n";
const actions = (files: Record<string, string>) => ({ 'node_modules/actions/package.json': '{"name":"actions","version":"1.0.0","type":"module","main":"./index.js"}', ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`node_modules/actions/${name}`, text])) });
const found = async (home: string, files: Given['files'], door = DOORS[0][1]) => (await check(lintApp(home, { files }), door)).data.diagnostics;
const HOLDS = (at: string) => `actions cannot be bundled: it holds a server function ("use server"), and server functions were removed (admin/node_modules/actions/${at})`;
const STOPS = 'the build looks for server functions by the words "use server", and cannot read this file: ';

describe('a server function in an installed package', () => {
  it.each(DOORS)("%s: BUILD-808 at the app's import of it", async (_door, door) => {
    for (const [files, at] of [
      [{ 'index.js': "'use server';\nexport async function save() {}\n" }, 'index.js:1'],
      [{ 'index.js': "export * from './lib/save.js';\n", 'lib/save.js': "export async function save() {\n  'use server';\n}\n" }, 'lib/save.js:2'],
    ] as const) {
      const [d, ...more] = await found(USE, actions(files), door);
      expect([d.code, d.severity, d.file, d.line, d.column, d.message, more]).toEqual(['BUILD-808', 'error', HOME, 1, 22, HOLDS(at), []]);
      expect(d.fix).toMatch(/^Use another package, or an entry of this one without server functions\./);
    }
  });

  it('on a server-rendered page, from two files of the app, and with more than one in the package', async () => {
    const files = { ...actions({ 'index.js': "export * from './a.js';\nexport * from './b.js';\n", 'a.js': "export async function save() {\n  'use server';\n}\nexport async function load() {\n  'use server';\n}\n", 'b.js': "'use server';\nexport const b = 1;\n" }), 'src/home/part.ts': USE };
    const r = await check(lintApp(`import './part';\n${USE}`, { files, ssr: true }));
    expect(r.found.map(([code, file, line]) => [code, file, line])).toEqual([['BUILD-808', HOME, 2]]);
    expect(r.found[0][4]).toMatch(/\(admin\/node_modules\/actions\/(?:a|b)\.js:\d; 2 more in its files\)$/);
  });

  it('control: the words in a comment or a string of a package', async () => {
    expect(await found(USE, actions({ 'index.js': "// no 'use server' here\nexport const save = 'use server';\n" }))).toEqual([]);
  });

  it(`control: with more than ${PACKAGE_FILES_READ} files of packages none is read`, async () => {
    const names = Array.from({ length: PACKAGE_FILES_READ }, (_, i) => `part-${i}.js`);
    const files = { ...actions({ 'index.js': "'use server';\nexport async function save() {}\n" }), 'node_modules/many/index.js': names.map((name) => `require('./${name}');\n`).join(''), ...Object.fromEntries(names.map((name) => [`node_modules/many/${name}`, 'exports.a = 1;\n'])) };
    expect(await found(`${USE}import 'many';\n`, files)).toEqual([]);
  }, 60_000);

  it('a package above the app root: no path of it is shown', async () => {
    const root = lintApp(USE);
    for (const [name, text] of Object.entries({ 'package.json': '{"name":"actions","version":"1.0.0","main":"./index.js"}', 'index.js': "'use server';\nexport async function save() {}\n" })) write(path.join(root, '../../node_modules/actions', name), text);
    expect((await check(root)).found).toEqual([['BUILD-808', HOME, 1, 22, 'actions cannot be bundled: it holds a server function ("use server"), and server functions were removed']]);
  });
});

describe('the words in a file of the app, as the build reads it', () => {
  it('a directive in a file with decorators', async () => {
    const dec = "const dec = (...a: unknown[]) => {};\n@dec export class B { @dec m() { 'use server'; } }\nconsole.log(B);\n";
    expect((await found("import './dec';\n", { 'src/home/dec.ts': dec })).map((d) => [d.code, d.file, d.line, d.column])).toEqual([['BUILD-808', 'admin/src/home/dec.ts', 2, 34]]);
  });

  it.each(DOORS)('%s: a file that Babel cannot read and esbuild can: the words in a comment stop the build', async (_door, door) => {
    const text = (words: string) => `// ${words}\nexport class B { accessor x = 1; }\nconsole.log(B);\n`;
    const [d, ...more] = await found("import './dec.js';\n", { 'src/home/dec.js': text('no "use server" here') }, door);
    expect([d.code, d.severity, d.file, d.line, d.column, more]).toEqual(['CHECK-001', 'error', 'admin/src/home/dec.js', 2, 27, []]);
    expect(d.message).toBe(`${STOPS}This experimental syntax requires enabling the parser plugin: "decoratorAutoAccessors".`);
    expect(d.fix).toMatch(/^Take the words use server out of the file/);
    // Without them the build takes it.
    expect(await found("import './dec.js';\n", { 'src/home/dec.js': text('nothing here') }, door)).toEqual([]);
  });

  it('the finding stands in place of the line that the file was not checked', async () => {
    const r = await check(lintApp("import './dec.js';\n", { files: { 'src/home/dec.js': '// use server\nexport class B { accessor x = 1; }\n' } }));
    expect(r.data.info.join('\n')).not.toContain('was not checked');
  });

  it('in an installed package: CHECK-001 at the import of it', async () => {
    const [d, ...more] = await found(USE, actions({ 'index.js': "// no 'use server' here\nexport class save { accessor x = 1; }\n" }));
    expect([d.code, d.file, d.line, more]).toEqual(['CHECK-001', HOME, 1, []]);
    expect(d.message).toBe(`actions cannot be bundled: ${STOPS}This experimental syntax requires enabling the parser plugin: "decoratorAutoAccessors". (admin/node_modules/actions/index.js:2)`);
    expect(d.fix).toMatch(/^Use another package/);
  });

  it('once: a file that esbuild refuses too has that finding alone', async () => {
    for (const [name, text] of [['bad.ts', '// use server\nexport const a = ;\n'], ['view.js', "'use server';\nexport const v = <p>x</p>;\n"]]) {
      expect((await found(`import './${name}';\n`, { [`src/home/${name}`]: text })).map((d) => [d.code, d.file, d.line])).toEqual([['CHECK-001', `admin/src/home/${name}`, 2]]);
    }
    const [d, ...more] = await found(USE, actions({ 'index.js': '// use server\nexport const save = ;\n' }));
    expect([d.code, d.message, more]).toEqual(['CHECK-001', 'actions cannot be bundled: Unexpected ";" (admin/node_modules/actions/index.js:2)', []]);
  });

  it('control: what the build reads and check\'s own parser does not: a return at the top of a CommonJS file, decorators', async () => {
    const files = { 'src/home/r.cjs': '// use server\nif (globalThis.x) return;\nmodule.exports = 1;\n', 'src/home/dec.js': '// use server\nconst dec = (v) => v;\n@dec class B { @dec m() {} }\nconsole.log(B);\n' };
    expect(await found("import './r.cjs';\nimport './dec.js';\n", files)).toEqual([]);
  });
});
