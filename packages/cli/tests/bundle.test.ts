// FORMA-586, the engine (src/core/bundle.ts): the first pass of the app's
// build, made in memory with the app's own esbuild. What esbuild refuses is
// noted, left out, and the bundle is made again, so that one error hides no
// other and the last, clean pass gives the import graph. The esbuild is the
// real one; what check says of the same apps is in bugbash/bb-288.test.ts.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bundlePages, MAX_PASSES, reaches, type Bundled, type PageBundle } from '../src/core/bundle.js';
import { loadEsbuild, type LoadedEsbuild } from '../src/core/compiler.js';
import { compilerWorker, type CompilerWorker } from '../src/core/compiler-host.js';
import { keptImports } from '../src/core/lint.js';
import { installRealEsbuild } from './check-fixtures.js';
import { makeStack, tempDir, write } from './fixtures.js';

const WORKER = pathToFileURL(path.resolve(import.meta.dirname, '..', 'dist', 'compiler-worker.js'));
const POSIX = process.platform !== 'win32';
/** Whether this disk opens a file by its name in another letter case, as macOS and Windows do. */
const ANY_CASE = existsSync(import.meta.filename.toUpperCase());

const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

interface App {
  root: string;
  admin: string;
  /** The absolute path of a file, by its path from admin/. */
  at(name: string): string;
}

/** An app at <temp>/repo/app with the real esbuild and these files, by their path from admin/. */
function app(files: Record<string, string>, links: Record<string, string> = {}): App {
  const root = makeStack(path.join(tempDir(), 'repo', 'app'), { core: '3.2.0', build: '3.2.0' });
  const admin = path.join(root, 'admin');
  installRealEsbuild(admin);
  const at = (name: string) => path.join(admin, ...name.split('/'));
  for (const [name, text] of Object.entries(files)) write(at(name), text);
  for (const [name, target] of Object.entries(links)) {
    mkdirSync(path.dirname(at(name)), { recursive: true });
    symlinkSync(path.resolve(path.dirname(at(name)), target), at(name), 'junction');
  }
  return { root, admin, at };
}

async function bundle({ root, admin, at }: App, entries: string[] = ['src/main.tsx'], deadlineMs?: number): Promise<Bundled> {
  const esbuild = await loadEsbuild(admin);
  if (esbuild.stop) stops.push(esbuild.stop);
  return bundlePages(esbuild, { npmDir: admin, root, entries: entries.map(at), ...(deadlineMs !== undefined ? { deadlineMs } : {}) }, { importsOf: keptImports });
}

/** The bundle, which is there. */
async function bundled(given: App, entries?: string[]): Promise<PageBundle> {
  const found = await bundle(given, entries);
  if (found.kind !== 'bundle') throw new Error(`no bundle: ${JSON.stringify(found)}`);
  return found;
}

/** A file by its path from admin/, with `/` on every system. */
const from = (admin: string, file: string) => path.relative(admin, file).split(path.sep).join('/');
/** The errors as [file from admin/, line, text]. */
const said = ({ admin }: App, found: PageBundle) => found.errors.map((e) => [from(admin, e.file), e.line, e.text]);
const names = ({ admin }: App, files: string[]) => files.map((file) => from(admin, file)).sort();

describe('FORMA-586: an app that the build takes', () => {
  it('one clean pass: no errors, the files of the app, and the graph with each import as it is written', async () => {
    const given = app({
      'src/main.tsx': "import { h } from '@getforma/core';\nimport { label } from './label';\nimport './sheet.css';\nimport data from './data.json';\nexport const view = <p>{label}{data.a}</p>;\n",
      'src/label.ts': "export const label = 'a';\n",
      'src/sheet.css': 'p { color: red }\n',
      'src/data.json': '{ "a": 1 }\n',
    });
    const found = await bundled(given);
    expect(found).toMatchObject({ errors: [], passes: 1, outside: [], unread: [], replaced: [] });
    expect(names(given, found.own)).toEqual(['src/data.json', 'src/label.ts', 'src/main.tsx', 'src/sheet.css']);
    const main = found.inputs!.find((input) => input.file === given.at('src/main.tsx'))!;
    expect(main.imports.map((to) => [to.original, from(given.admin, to.file)])).toEqual([
      ['@getforma/core', 'node_modules/@getforma/core/index.js'],
      ['./label', 'src/label.ts'],
      ['./sheet.css', 'src/sheet.css'],
      ['./data.json', 'src/data.json'],
    ]);
  });

  it('nothing is written, and nothing of the app runs', async () => {
    const given = app({
      'src/main.tsx': "import 'marks';\nimport './mark';\n",
      'src/mark.ts': "import { writeFileSync } from 'node:fs';\nwriteFileSync('ran-app', '');\n",
      'node_modules/marks/index.js': "require('fs').writeFileSync(__dirname + '/ran-package', '');\n",
    });
    const before = readdirSync(given.admin).sort();
    await bundled(given);
    expect(readdirSync(given.admin).sort()).toEqual(before);
    expect(existsSync(given.at('node_modules/marks/ran-package'))).toBe(false);
  });

  it('two entries of one name, and one file that both import', async () => {
    const given = app({ 'src/a/app.tsx': "import '../shared';\n", 'src/b/app.tsx': "import '../shared';\n", 'src/shared.ts': 'export {};\n' });
    const found = await bundled(given, ['src/a/app.tsx', 'src/b/app.tsx']);
    expect(found.errors).toEqual([]);
    expect(names(given, found.own)).toEqual(['src/a/app.tsx', 'src/b/app.tsx', 'src/shared.ts']);
  });
});

describe('FORMA-586: what the build refuses, each in one or more passes that end clean', () => {
  it("a package's style sheet that names pictures: three errors in its file, no loader for .png", async () => {
    const given = app({
      'src/main.tsx': "import 'map/dist/map.css';\n",
      'node_modules/map/package.json': '{"name":"map","version":"1.0.0"}',
      'node_modules/map/dist/map.css': '.a{background:url(images/a.png)}\n.b{background:url(images/b.png)}\n.c{background:url(images/c.png)}\n',
      ...Object.fromEntries(['a', 'b', 'c'].map((n) => [`node_modules/map/dist/images/${n}.png`, 'x'])),
    });
    const found = await bundled(given);
    expect(said(given, found)).toEqual(['a', 'b', 'c'].map((n, i) => ['node_modules/map/dist/map.css', i + 1, `No loader is configured for ".png" files: node_modules/map/dist/images/${n}.png`]));
    expect(found.inputs).not.toBeNull();
    expect(found.passes).toBe(2);
  });

  it('a package that needs Node.js', async () => {
    const given = app({ 'src/main.tsx': "import read from 'reader';\nconsole.log(read);\n", 'node_modules/reader/index.js': "const fs = require('fs');\nmodule.exports = () => fs.readdirSync('.');\n" });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['node_modules/reader/index.js', 1, 'Could not resolve "fs"']]);
    expect(found.inputs).not.toBeNull();
  });

  it("a style sheet of the app that names a font that is there, and a picture that is not", async () => {
    const given = app({ 'src/main.tsx': "import './sheet.css';\n", 'src/sheet.css': "@font-face { font-family: f; src: url('./f.woff2') }\n.a { background: url(./gone.png) }\n", 'src/f.woff2': 'x' });
    const found = await bundled(given);
    expect(said(given, found).sort()).toEqual([
      ['src/sheet.css', 1, 'No loader is configured for ".woff2" files: src/f.woff2'],
      ['src/sheet.css', 2, 'Could not resolve "./gone.png"'],
    ]);
    expect(found.inputs).not.toBeNull();
  });

  it('a name that the other .js file does not export, and one that a package does not: found once the files parse', async () => {
    const given = app({
      'src/main.tsx': "import { wrong } from './lib/all.js';\nimport { nope } from 'chart';\nconsole.log(wrong, nope);\n",
      'src/lib/all.js': "export * from './plain.js';\n",
      'src/lib/plain.js': 'export const plain = 1;\n',
      'node_modules/chart/package.json': '{"name":"chart","version":"1.0.0","type":"module"}',
      'node_modules/chart/index.js': 'export const chart = 1;\n',
    });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([
      ['src/main.tsx', 1, 'No matching export in "src/lib/all.js" for import "wrong"'],
      ['src/main.tsx', 2, 'No matching export in "node_modules/chart/index.js" for import "nope"'],
    ]);
    expect(names(given, found.replaced)).toEqual(['node_modules/chart/index.js', 'src/lib/all.js']);
    expect(found.inputs).not.toBeNull();
  });

  it('one error does not hide another: a syntax error, then the wrong name that esbuild links only without it', async () => {
    const given = app({
      'src/main.tsx': "import './broken';\nimport { wrong } from './plain.js';\nconsole.log(wrong);\n",
      'src/broken.ts': 'export const a = ;\n',
      'src/plain.js': 'export const plain = 1;\n',
    });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([
      ['src/broken.ts', 1, 'Unexpected ";"'],
      ['src/main.tsx', 2, 'No matching export in "src/plain.js" for import "wrong"'],
    ]);
    expect(found).toMatchObject({ passes: 3 });
    expect(found.inputs).not.toBeNull();
  });

  it('a package that is not installed is left out, and hides no other error', async () => {
    const given = app({ 'src/main.tsx': "import x from 'not-installed';\nimport './gone';\nimport '@none/such/deep';\nconsole.log(x);\n" });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([
      ['src/main.tsx', 1, 'Could not resolve "not-installed"'],
      ['src/main.tsx', 2, 'Could not resolve "./gone"'],
      ['src/main.tsx', 3, 'Could not resolve "@none/such/deep"'],
    ]);
    expect(found.inputs).not.toBeNull();
    // What was left out is in the graph as it is written, and leads nowhere.
    expect(found.inputs!.find((input) => input.file === given.at('src/main.tsx'))!.imports).toEqual([
      { file: '', original: 'not-installed', external: true },
      { file: '', original: './gone', external: true },
      { file: '', original: '@none/such/deep', external: true },
    ]);
  });

  it('the same name is left out for the file that could not resolve it alone', async () => {
    const given = app({ 'src/main.tsx': "import './same';\nimport './sub/other';\n", 'src/sub/other.ts': "import './same';\n", 'src/sub/same.ts': 'export {};\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/main.tsx', 1, 'Could not resolve "./same"']]);
    expect(names(given, found.own)).toEqual(['src/main.tsx', 'src/sub/other.ts', 'src/sub/same.ts']);
  });

  it('files that a pattern takes: the one that the build refuses is found', async () => {
    const given = app({ 'src/main.tsx': 'const lang = location.hash;\nimport(`./i18n/${lang}.json`);\n', 'src/i18n/de.json': '{ "a": 1 }\n', 'src/i18n/en.json': '{ "a": 1, }\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/i18n/en.json', 1, 'JSON does not support trailing commas']]);
    expect(names(given, found.own)).toEqual(['src/i18n/de.json', 'src/i18n/en.json', 'src/main.tsx']);
  });

  it("a page of Node's fs, JSX that tsconfig.json hands to a package, and a name with a quote in it", async () => {
    const given = app({
      'src/main.tsx': "import fs from 'node:fs';\nimport './a\"b';\nexport const view = <p>{String(fs)}</p>;\n",
      'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx" } }',
    });
    const found = await bundled(given);
    expect(said(given, found).sort()).toEqual([
      ['src/main.tsx', 1, 'Could not resolve "node:fs"'],
      ['src/main.tsx', 2, 'Could not resolve "./a\\"b"'],
      ['src/main.tsx', 3, 'Could not resolve "react/jsx-runtime"'],
    ]);
    expect(found).toMatchObject({ passes: 2 });
    expect(found.inputs).not.toBeNull();
  });

  it('two entries that share a broken file: its error once', async () => {
    const given = app({ 'src/a/app.tsx': "import '../broken';\n", 'src/b/app.tsx': "import '../broken';\n", 'src/broken.ts': 'export const a = ;\n' });
    const found = await bundled(given, ['src/a/app.tsx', 'src/b/app.tsx']);
    expect(said(given, found)).toEqual([['src/broken.ts', 1, 'Unexpected ";"']]);
  });

  it.skipIf(!ANY_CASE)('a file that is imported in another letter case than the disk has: esbuild names it as the import does, and it is left out by that name', async () => {
    const given = app({ 'src/main.tsx': "import './Part';\n", 'src/part.ts': 'export const a = ;\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/Part.ts', 1, 'Unexpected ";"']]);
    expect(names(given, found.replaced)).toEqual(['src/Part.ts']);
    expect(found).toMatchObject({ passes: 2 });
    expect(found.inputs).not.toBeNull();
  });

  it("an error in a file that esbuild reads on its own account (a package.json) cannot be left out: no graph, and the error stands", async () => {
    const given = app({ 'src/main.tsx': "import './ui/part';\n", 'src/ui/part.ts': 'export {};\n', 'src/ui/package.json': '{ "private": true, }\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/ui/package.json', 1, 'JSON does not support trailing commas']]);
    expect(found).toMatchObject({ inputs: null, passes: 1 });
  });

  it(`at most ${MAX_PASSES} passes`, async () => {
    // Each file's wrong name shows only when the one before it is left out.
    const files: Record<string, string> = { 'src/main.tsx': "import { a0 } from './m0.js';\nconsole.log(a0);\n" };
    for (let i = 0; i < 8; i++) files[`src/m${i}.js`] = `import { nope } from './m${i + 1}.js';\nexport const a${i} = nope;\n`;
    files['src/m8.js'] = 'export const last = 1;\n';
    const found = await bundled(app(files));
    expect(found.passes).toBeLessThanOrEqual(MAX_PASSES);
  });
});

describe("FORMA-586: an error that the stand-in of a file makes is check's own, and is never noted", () => {
  /** <temp>/repo/shared, from admin/src/ and from admin/. */
  const OUT = '../../../shared';
  const THERE = '../../shared';

  it('a CSS module outside the app, imported by a name: the name is given to its stand-in, and the pass is clean', async () => {
    const given = app({ 'src/main.tsx': `import styles, { button, other } from '${OUT}/ui.module.css';\nconsole.log(styles, button, other);\n`, [`${THERE}/ui.module.css`]: '.button { color: red }\n.other { color: blue }\n' });
    const found = await bundled(given);
    expect(found.errors).toEqual([]);
    expect(found.inputs).not.toBeNull();
    expect(found.outside.map((file) => path.basename(file))).toEqual(['ui.module.css']);
  });

  it('a CSS module of the app that composes from one outside', async () => {
    const given = app({ 'src/main.tsx': "import { button } from './x.module.css';\nconsole.log(button);\n", 'src/x.module.css': `.button { composes: base from '${OUT}/base.module.css'; }\n`, [`${THERE}/base.module.css`]: '.base { color: red }\n' });
    const found = await bundled(given);
    expect(found.errors).toEqual([]);
    expect(found.inputs).not.toBeNull();
  });

  it('a package that is linked in from outside, and its CSS module by a name', async () => {
    const given = app(
      { 'src/main.tsx': "import { ui } from '@acme/ui';\nimport { b } from '@acme/ui/b.module.css';\nconsole.log(ui, b);\n", '../../ui/package.json': JSON.stringify({ name: '@acme/ui', type: 'module', exports: { '.': './src/index.ts', './*': './src/*' } }), '../../ui/src/index.ts': 'export const ui = 1;\n', '../../ui/src/b.module.css': '.b { color: red }\n' },
      { 'node_modules/@acme/ui': '../../../../ui' },
    );
    const found = await bundled(given);
    expect(found.errors).toEqual([]);
    expect(found.inputs).not.toBeNull();
  });

  it('a CSS module of the app with one mistake: that one error, and none for the file that imports a name of it', async () => {
    const given = app({ 'src/main.tsx': "import { button } from './x.module.css';\nconsole.log(button);\n", 'src/x.module.css': ".button { composes: nope from './base.module.css'; }\n", 'src/base.module.css': '.base { color: red }\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/x.module.css', 1, 'The name "nope" never appears in "src/base.module.css"']]);
    expect(names(given, found.replaced)).toEqual(['src/x.module.css']);
    expect(found.inputs).not.toBeNull();
  });

  it('a style sheet outside that is no CSS module, imported by a name: the file that imports it is left out without a word', async () => {
    const given = app({ 'src/main.tsx': `import { a } from '${OUT}/plain.css';\nimport './next';\nconsole.log(a);\n`, 'src/next.ts': 'export {};\n', [`${THERE}/plain.css`]: '.a { color: red }\n' });
    const found = await bundled(given);
    expect(found.errors).toEqual([]);
    expect(found.inputs).not.toBeNull();
    // What the file imports is still in the graph.
    expect(names(given, found.own)).toEqual(['src/main.tsx', 'src/next.ts']);
    expect(found.inputs!.find((input) => input.file === given.at('src/main.tsx'))!.imports.filter((to) => !to.external).map((to) => to.original)).toEqual([`${OUT}/plain.css`, './next']);
  });

  it('a file outside that a style sheet names in url(): no error of "Cannot use … as a URL"', async () => {
    const given = app({ 'src/main.tsx': "import './sheet.css';\n", 'src/sheet.css': `.a { background: url(${OUT}/o.txt) }\n`, [`${THERE}/o.txt`]: 'outside\n' });
    const found = await bundled(given);
    expect(found.errors).toEqual([]);
    expect(found.inputs).not.toBeNull();
  });
});

describe('FORMA-586: a file that is left out for its mistake keeps its imports', () => {
  const MAP = { 'node_modules/map/package.json': '{"name":"map","version":"1.0.0","sideEffects":false}', 'node_modules/map/map.css': '.a{background:url(a.png)}\n', 'node_modules/map/a.png': 'x' };

  it('an assignment to an import beside a broken package: the package is still reached from the file', async () => {
    const given = app({ ...MAP, 'src/main.tsx': "import 'map/map.css';\nimport { c } from './c';\n(c as any) = 2;\n", 'src/c.ts': "import './below';\nexport let c = 1;\n", 'src/below.ts': 'export {};\n' });
    const found = await bundled(given);
    expect(said(given, found).sort()).toEqual([
      ['node_modules/map/map.css', 1, 'No loader is configured for ".png" files: node_modules/map/a.png'],
      ['src/main.tsx', 3, 'Cannot assign to import "c"'],
    ]);
    expect(names(given, found.replaced)).toEqual(['src/main.tsx']);
    const main = found.inputs!.find((input) => input.file === given.at('src/main.tsx'))!;
    expect(main.imports.filter((to) => !to.external).map((to) => from(given.admin, to.file))).toEqual(['node_modules/map/map.css', 'src/c.ts']);
    expect(reaches(found.inputs!, [given.at('src/main.tsx')], new Set(found.own)).get(given.at('node_modules/map/map.css'))).toEqual({ entry: 0, from: { file: given.at('src/main.tsx'), original: 'map/map.css' } });
  });

  it('a pattern that matches nothing: a wrong name two files below is still found', async () => {
    const given = app({
      'src/main.tsx': "import './part';\nconst l = location.hash;\nimport(`./none/${l}.json`);\n",
      'src/part.ts': "import { wrong } from './all';\nexport const p = wrong;\n",
      'src/all.ts': "export * from './plain.js';\n",
      'src/plain.js': 'export const plain = 1;\n',
    });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([
      ['src/main.tsx', 3, 'Could not resolve import("./none/**/*.json")'],
      ['src/part.ts', 1, 'No matching export in "src/all.ts" for import "wrong"'],
    ]);
    expect(found.inputs).not.toBeNull();
  });

  it('a style sheet of the app keeps its @import', async () => {
    const given = app({ 'src/main.tsx': "import './x.module.css';\n", 'src/x.module.css': "@import './base.css';\n.button { composes: nope from './y.module.css'; }\n", 'src/base.css': 'p { margin: 0 }\n', 'src/y.module.css': '.y {}\n' });
    const found = await bundled(given);
    expect(found.errors).toHaveLength(1);
    expect(found.inputs!.find((input) => input.file === given.at('src/x.module.css'))!.imports.map((to) => from(given.admin, to.file))).toEqual(['src/base.css']);
  });

  it("a file that forma's parser cannot read is left out whole, as before", async () => {
    const given = app({ 'src/main.tsx': "import './broken';\n", 'src/broken.ts': "import './below';\nexport const a = ;\n", 'src/below.ts': 'export {};\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/broken.ts', 2, 'Unexpected ";"']]);
    expect(names(given, found.own)).toEqual(['src/broken.ts', 'src/main.tsx']);
  });
});

describe('FORMA-642: the stand-in of a file keeps each import in the form that the file has it', () => {
  /** A package that gives a require() one file, and an import another one, which needs Node.js. */
  const DUAL = {
    'node_modules/dual/package.json': JSON.stringify({ name: 'dual', version: '1.0.0', exports: { import: './i.mjs', require: './r.cjs' } }),
    'node_modules/dual/i.mjs': "import fs from 'node:fs';\nexport const where = fs;\n",
    'node_modules/dual/r.cjs': "exports.where = 'r';\n",
  };
  const CONSTANT = 'Cannot assign to "q" because it is a constant';
  /** Where the imports of a file lead in the clean pass. */
  const leadsTo = (given: App, found: PageBundle, file: string) => found.inputs!.find((input) => input.file === given.at(file))!.imports.filter((to) => !to.external).map((to) => from(given.admin, to.file));

  it('a require() stays a require(): the package gives it the same file as before', async () => {
    const given = app({ ...DUAL, 'src/main.tsx': "import './part.js';\n", 'src/part.js': "const dual = require('dual');\nconst q = 1;\nq = 2;\nmodule.exports = dual;\n" });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/part.js', 3, CONSTANT]]);
    expect(leadsTo(given, found, 'src/part.js')).toEqual(['node_modules/dual/r.cjs']);
  });

  it('one name by a require() and by an import: both are kept', async () => {
    const given = app({ ...DUAL, 'src/main.tsx': "import './part.js';\n", 'src/part.js': "import { where } from 'dual';\nconst q = require('dual');\nq = where;\n" });
    const found = await bundled(given);
    expect(said(given, found).sort()).toEqual([['node_modules/dual/i.mjs', 1, 'Could not resolve "node:fs"'], ['src/part.js', 3, CONSTANT]]);
    expect(leadsTo(given, found, 'src/part.js')).toEqual(['node_modules/dual/i.mjs', 'node_modules/dual/r.cjs']);
  });

  // esbuild makes a file with no exports of its own a CommonJS module where anything loads it by a call: no name is missing in it then.
  it.each(['require', 'import'])('%s() of a file whose names another file imports: no name is missing in it, as in the build', async (call) => {
    const given = app({ 'src/main.tsx': "import './part.js';\nimport { b } from './data.json';\nconsole.log(b);\n", 'src/part.js': `const q = 1;\nq = 2;\n${call}('./data.json');\n`, 'src/data.json': '{ "a": 1 }\n' });
    expect(said(given, await bundled(given))).toEqual([['src/part.js', 2, CONSTANT]]);
  });

  it('an import() of a module with a top-level await does not become a part of the file: another file may still require() it', async () => {
    const given = app({ 'src/main.tsx': "import './user.cjs';\n", 'src/user.cjs': "module.exports = require('./part.js');\n", 'src/part.js': "const q = 1;\nq = 2;\nexport const later = () => import('./waits.js');\n", 'src/waits.js': 'await 0;\n' });
    expect(said(given, await bundled(given))).toEqual([['src/part.js', 2, CONSTANT]]);
  });

  it('a require() that esbuild refuses in the stand-in as in the file (a top-level await): one error, a clean last pass, and what is behind it is judged', async () => {
    const given = app({
      // The file that requires the refused one is not to blame.
      'src/main.tsx': "import './first.cjs';\n",
      'src/first.cjs': "module.exports = require('./user.cjs');\n",
      'src/user.cjs': "module.exports = [require('./waits.js'), require('./next.js')];\n",
      'src/waits.js': "import { wrong } from './plain.js';\nawait wrong;\n",
      'src/next.js': "import { nope } from './plain.js';\nconsole.log(nope);\n",
      'src/plain.js': 'export const plain = 1;\n',
    });
    const found = await bundled(given);
    expect(said(given, found).sort()).toEqual([
      ['src/next.js', 1, 'No matching export in "src/plain.js" for import "nope"'],
      ['src/user.cjs', 1, 'This require call is not allowed because the imported file "src/waits.js" contains a top-level await'],
      ['src/waits.js', 1, 'No matching export in "src/plain.js" for import "wrong"'],
    ]);
    expect(leadsTo(given, found, 'src/user.cjs')).toEqual(['src/waits.js', 'src/next.js']);
  });
});

describe('FORMA-642: a style sheet that is left out for its mistake keeps only the @imports that the build takes', () => {
  const SHEETS = { 'src/a.css': '.a {}\n', 'src/b.css': '.b {}\n', 'src/c.css': '.c {}\n', 'src/data.json': '{}\n' };
  /** The errors, and the sheets that src/page.css leads to: those it imports in the build, or those that its stand-in keeps. */
  const page = async (text: string) => {
    const given = app({ ...SHEETS, 'src/main.tsx': "import './page.css';\n", 'src/page.css': text });
    const found = await bundled(given);
    return { errors: said(given, found).map(([, , words]) => words), imports: found.inputs!.find((input) => input.file === given.at('src/page.css'))!.imports.filter((to) => !to.external).map((to) => from(given.admin, to.file)) };
  };

  it.each([
    ['the first rules', "@import './a.css';\n@import url(./b.css) screen;\n@import url( \"./c.css\" ) layer(x) supports(display: grid);", ['a', 'b', 'c']],
    ['after a comment, @charset and @layer statements', '/* page */\n@charset "utf-8";\n@layer base, page.x;\n@layer more;\n@import "./a.css" layer(base);\n/* and */ @IMPORT \'./b.css\';', ['a', 'b']],
    ['after a rule', ".y { color: red }\n@import './a.css';", []],
    ['one before a rule, and one after it', "@import './a.css';\n@media print { .y { color: red } }\n@import './b.css';", ['a']],
    ['after a @layer block', "@layer base { .y { color: red } }\n@import './a.css';", []],
    ['after a @layer statement that comes after an @import', "@import './a.css';\n@layer base;\n@import './b.css';", ['a']],
    ['after another at-rule', "@namespace svg url(http://www.w3.org/2000/svg);\n@import './a.css';", []],
    ['in a comment, and in a string', "/* @import './a.css'; */\n.y::after { content: \"@import './b.css';\" }", []],
    ['one that names nothing, before another', "@import a.css;\n@import './b.css';", []],
    ['a semicolon in a string, and an escape in a name', "@import './a.css' supports(content: ';');\n@import './\\62.css';\n@import './c.css';", ['a', 'b', 'c']],
  ])('%s', async (_what, head, names) => {
    const imports = names.map((name) => `src/${name}.css`);
    expect(await page(`${head}\n.x { color: red }\n`)).toEqual({ errors: [], imports });
    expect(await page(`${head}\n.x { background: url(./data.json) }\n`)).toEqual({ errors: ['Cannot use "src/data.json" as a URL'], imports });
  });
});

describe('FORMA-642: an import by a pattern that matches nothing leaves the rest of its file to be judged', () => {
  const PLAIN = { 'src/plain.js': 'export const plain = 1;\n' };
  const NONE = 'Could not resolve import("./none/**/*.json")';
  const WRONG = 'No matching export in "src/plain.js" for import "wrong"';
  /** The errors as [line, column, text] of a page that is this text. */
  const page = async (text: string, files: Record<string, string> = {}) => {
    const given = app({ ...PLAIN, ...files, 'src/main.tsx': text });
    const found = await bundled(given);
    expect(found.inputs).not.toBeNull();
    expect(found.errors.every((e) => e.file === given.at('src/main.tsx'))).toBe(true);
    return found.errors.map((e) => [e.line, e.column, e.text]);
  };

  it('a wrong name in the same file: both in one run, and the file is not replaced', async () => {
    const given = app({ ...PLAIN, 'src/main.tsx': "import { wrong } from './plain.js';\nconst l = location.hash;\nimport(`./none/${l}.json`);\nconsole.log(wrong);\n" });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/main.tsx', 3, NONE], ['src/main.tsx', 1, WRONG]]);
    expect(names(given, found.replaced)).toEqual(['src/plain.js']);
    expect(found).toMatchObject({ passes: 3 });
    expect(found.inputs).not.toBeNull();
  });

  // TypeScript drops an import of which no name is used, with all that lies below it.
  it('a name that only the pattern uses is still used', async () => {
    expect(await page("import { wrong } from './plain.js';\nimport(`./none/${wrong}.json`);\n")).toEqual([[2, 8, NONE], [1, 10, WRONG]]);
  });

  /** Each argument is followed on its last line by an import of a name that is not there, whose place must be the one in the file. */
  it.each([
    ['a template', '`./none/${l}.json`', [NONE]],
    ['a template over three lines', '`./none/${\n  l\n}.json`', [NONE]],
    ['strings', "'./none/' + l + '.json'", [NONE]],
    ['strings over three lines, with comments', "\n  './none/' + // the folder (\n  l /* and its file ) */ + '.json'", [NONE]],
    ['brackets around its last part', "'./none/' + (l)", ['Could not resolve import("./none/**/*")']],
    ['brackets around its first parts', "('./none/' + l) + '.json'", [NONE]],
    ['a call at its end', "'./none/' + String((l))", ['Could not resolve import("./none/**/*")']],
    ['a member at its end', "'../none/' + location.hash", ['Could not resolve import("../none/**/*")']],
    ['a type', "('./none/' + (l as string)) as any", ['Could not resolve import("./none/**/*")']],
    ['one of two', "l ? `./none/${l}.json` : `./gone/${l}.json`", [NONE, 'Could not resolve import("./gone/**/*.json")']],
  ])('%s', async (_what, argument, refused) => {
    const text = `const l: string = location.hash;\nconsole.log('件数é'); import(${argument}); import { wrong } from './plain.js'; console.log(wrong);\n`;
    const found = await page(text);
    const last = text.slice(0, text.indexOf('wrong')).split('\n');
    expect(found.map(([, , words]) => words)).toEqual([...refused, WRONG]);
    expect(found.at(-1)).toEqual([last.length, last.at(-1)!.length + 1, WRONG]);
  });

  it.each([
    ['a byte order mark', '\uFEFFimport(`./none/${location.hash}.json`); ', 1],
    ['lines that end in CRLF, and a line separator in a string', "const a = '\u2028';\r\nimport(`./none/${a}.json`); ", 3],
  ])('after %s', async (_what, head, line) => {
    const text = `${head}import { wrong } from './plain.js'; console.log(wrong);\n`;
    const row = text.split(/\r\n|[\n\u2028]/)[line - 1];
    expect(await page(text)).toEqual([[line, row.indexOf('`') + 1, NONE], [line, row.indexOf('wrong') + 1, WRONG]]);
  });

  it('a require() in a .js file, and two patterns in one file', async () => {
    const given = app({ ...PLAIN, 'src/main.tsx': "import './part.js';\n", 'src/part.js': "import { wrong } from './plain.js';\nrequire('./none/' + wrong + '.json');\nimport(`./none/${wrong}.json`);\n" });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/part.js', 2, NONE.replace('import', 'require')], ['src/part.js', 3, NONE], ['src/part.js', 1, WRONG]]);
  });

  it.each([2, 12])('the same pattern in %i places of a file is one error, as in the build, and the passes end clean', async (places) => {
    const found = await page(`import { wrong } from './plain.js';\n${'import(`./none/${wrong}.json`);\n'.repeat(places)}`);
    expect(found[0]).toEqual([2, 8, NONE]);
    // Each pass shows one more of them; where there are many, the whole file is left out as for any other mistake.
    expect(found.slice(1)).toEqual(places === 2 ? [[1, 10, WRONG]] : []);
  });

  it('in a file of an installed package: what that file leads to is judged too', async () => {
    const given = app({ 'src/main.tsx': "import 'pkg';\n", 'node_modules/pkg/index.js': "require('./none/' + globalThis.x + '.json');\nrequire('./deep');\n", 'node_modules/pkg/deep.js': "import { nope } from './data.js';\nconsole.log(nope);\n", 'node_modules/pkg/data.js': 'export const a = 1;\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['node_modules/pkg/index.js', 1, NONE.replace('import', 'require')], ['node_modules/pkg/deep.js', 1, 'No matching export in "node_modules/pkg/data.js" for import "nope"']]);
  });

  it('a file that is imported as text too: the text is loaded as it is', async () => {
    const given = app({ 'src/main.tsx': "import { a } from './part';\nimport code from './part.ts' with { type: 'text' };\nconsole.log(a, code);\n", 'src/part.ts': "export const a = 1;\nimport(`./none/${a}.json`);\n" });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/part.ts', 2, NONE]]);
    expect(found.inputs).not.toBeNull();
  });
});

describe('FORMA-642: what can be left out in the next pass, so that the last one is clean', () => {
  const PLAIN = { 'src/plain.js': 'export const plain = 1;\n' };
  const WRONG = 'No matching export in "src/plain.js" for import "wrong"';

  it('files outside the app root that esbuild has no loader for, in a script and in a style sheet', async () => {
    const given = app({ ...PLAIN, 'src/main.tsx': "import logo from '../../../shared/logo.svg';\nimport './page.css';\nimport { wrong } from './plain.js';\nconsole.log(logo, wrong);\n", 'src/page.css': "@font-face { font-family: f; src: url('../../../shared/f.woff2') }\n", '../../shared/logo.svg': '<svg>SECRET</svg>\n', '../../shared/f.woff2': 'SECRET' });
    const found = await bundled(given);
    expect(said(given, found).sort()).toEqual([['src/main.tsx', 1, 'No loader is configured for ".svg" files: ../../shared/logo.svg'], ['src/main.tsx', 3, WRONG], ['src/page.css', 1, 'No loader is configured for ".woff2" files: ../../shared/f.woff2']]);
    expect(found.inputs).not.toBeNull();
    expect(JSON.stringify(found)).not.toContain('SECRET');
  });

  it("an @import of what is no style sheet, which the sheet's stand-in does without: the sheet beside it is still judged", async () => {
    const given = app({ 'src/main.tsx': "import './page.css';\n", 'src/page.css': "@import './data.json';\n@import './next.css';\n", 'src/data.json': '{}\n', 'src/next.css': "@import 'map/map.css';\n", 'node_modules/map/map.css': '.a{background:url(a.png)}\n', 'node_modules/map/a.png': 'x' });
    const found = await bundled(given);
    expect(said(given, found).sort()).toEqual([['node_modules/map/map.css', 1, 'No loader is configured for ".png" files: node_modules/map/a.png'], ['src/page.css', 1, 'Cannot import "src/data.json" into a CSS file']]);
    expect(reaches(found.inputs!, [given.at('src/main.tsx')], new Set(found.own)).get(given.at('node_modules/map/map.css'))).toEqual({ entry: 0, from: { file: given.at('src/next.css'), original: 'map/map.css' } });
  });

  // Windows has no such mode, and root reads any file.
  it.skipIf(!POSIX || process.getuid?.() === 0)('a file that cannot be read: what imports it is judged in the same run', async () => {
    const given = app({ ...PLAIN, 'src/main.tsx': "import { locked } from './locked';\nimport { wrong } from './plain.js';\nconsole.log(locked, wrong);\n", 'src/locked.ts': 'export const locked = 1;\n' });
    chmodSync(given.at('src/locked.ts'), 0o000);
    try {
      const found = await bundled(given);
      expect(said(given, found)).toEqual([['src/main.tsx', 1, 'Cannot read file "src/locked.ts": permission denied'], ['src/main.tsx', 2, WRONG]]);
      expect(found.inputs).not.toBeNull();
    } finally {
      chmodSync(given.at('src/locked.ts'), 0o644);
    }
  });
});

const NODE_MODULES = ['fs', 'os', 'path', 'net', 'tls', 'http', 'https', 'zlib', 'util', 'url', 'dns', 'vm', 'tty', 'dgram', 'cluster', 'crypto', 'stream', 'events', 'assert', 'child_process'];
/** A page that imports a package whose file is one line of 3 MB, as a minified bundle is, with twenty modules of Node.js in it. */
const ONE_LINE = {
  'src/main.tsx': "import pad from 'min-pkg';\nconsole.log(pad);\n",
  'node_modules/min-pkg/index.js': `var pad="${'x'.repeat(3 * 1024 * 1024)}";${NODE_MODULES.map((m, i) => `var m${i}=require("${m}");`).join('')}module.exports=pad;`,
};

describe('FORMA-586: what an error carries', () => {
  it('its words, its file, its line and its column in characters: no line of the source', async () => {
    const given = app({ 'src/main.tsx': "const a = '件数件数件数'; import './gone';\n" });
    const found = await bundled(given);
    expect(found.errors).toEqual([{ text: 'Could not resolve "./gone"', file: given.at('src/main.tsx'), line: 1, column: 28 }]);
  });

  it('a package whose file is one line of megabytes, with many errors in it: the answer stays small', async () => {
    const given = app(ONE_LINE);
    const found = await bundled(given);
    expect(found.errors).toHaveLength(NODE_MODULES.length);
    expect(JSON.stringify(found).length).toBeLessThan(20_000);
    expect(found.errors[0]).toEqual({ text: 'Could not resolve "fs"', file: given.at('node_modules/min-pkg/index.js'), line: 1, column: ONE_LINE['node_modules/min-pkg/index.js'].indexOf('"fs"') + 1 });
  }, 60_000);

  // The separator ends a line for esbuild, so the second import is on the third.
  it('a name with a line separator in it (U+2028) is left out like any other', async () => {
    const given = app({ 'src/main.tsx': "import './a\u2028b';\nimport './nope';\n" });
    const found = await bundled(given);
    expect(said(given, found).map(([file, line, text]) => [file, line, String(text).slice(0, 17)])).toEqual([['src/main.tsx', 1, 'Could not resolve'], ['src/main.tsx', 3, 'Could not resolve']]);
    expect(found.inputs).not.toBeNull();
  });
});

describe('FORMA-586: what is outside the app root', () => {
  /** <temp>/repo/shared, from admin/src/ and from admin/. */
  const OUT = '../../../shared';
  const THERE = '../../shared';

  it('a file there is not read: its mistake is not found, it is named, and what imports it links', async () => {
    const given = app({
      'src/main.tsx': `import d, { a } from '${OUT}/out';\nimport * as all from '${OUT}/out';\nimport '${OUT}/sheet.css';\nimport j from '${OUT}/data.json';\nexport { a as b } from '${OUT}/out';\nconsole.log(d, a, all, j);\n`,
      [`${THERE}/out.ts`]: 'export const = SECRET;\n',
      [`${THERE}/sheet.css`]: '.a { background: url(./gone.png) }\n',
      [`${THERE}/data.json`]: '{ "a": 1, }\n',
    });
    const found = await bundled(given);
    expect(found).toMatchObject({ errors: [], passes: 1 });
    expect(found.outside.map((file) => path.basename(file)).sort()).toEqual(['data.json', 'out.ts', 'sheet.css']);
    expect(JSON.stringify(found)).not.toContain('SECRET');
  });

  it('a file there that esbuild has no loader for is left to esbuild, which names it', async () => {
    const given = app({ 'src/main.tsx': `import logo from '${OUT}/logo.svg';\nconsole.log(logo);\n`, [`${THERE}/logo.svg`]: '<svg>SECRET</svg>\n' });
    const found = await bundled(given);
    expect(said(given, found)).toEqual([['src/main.tsx', 1, 'No loader is configured for ".svg" files: ../../shared/logo.svg']]);
    expect(found.outside).toEqual([]);
    expect(JSON.stringify(found)).not.toContain('SECRET');
  });

  it('a package that is linked in from there is not read either', async () => {
    const given = app({ 'src/main.tsx': "import { far } from '@acme/far';\nconsole.log(far);\n", '../../far/package.json': '{"name":"@acme/far","main":"index.ts"}', '../../far/index.ts': 'export const = 1;\n' }, { 'node_modules/@acme/far': '../../../../far' });
    const found = await bundled(given);
    expect(found.errors).toEqual([]);
    expect(found.outside.map((file) => path.basename(file))).toEqual(['index.ts']);
  });

  it('a package that is installed above the app root is bundled, and its error is placed in its file', async () => {
    const given = app({ 'src/main.tsx': "import 'hoisted';\n", '../../node_modules/hoisted/index.js': 'export const a = ;\n' });
    const found = await bundled(given);
    expect(found.errors.map((e) => [from(given.root, e.file), e.text])).toEqual([['../node_modules/hoisted/index.js', 'Unexpected ";"']]);
    expect(found.outside).toEqual([]);
  });
});

describe('FORMA-586: files that esbuild is kept from', () => {
  it.skipIf(!POSIX)('a module that is not a regular file is not read, and is named', async () => {
    const given = app({ 'src/main.tsx': "import './pipe.ts';\nimport './next';\n", 'src/next.ts': 'export {};\n' });
    expect(spawnSync('mkfifo', [given.at('src/pipe.ts')]).status).toBe(0);
    const found = await bundled(given);
    expect(found.unread).toEqual([{ file: given.at('src/pipe.ts'), why: 'not-file' }]);
    expect(found.errors).toEqual([]);
    expect(names(given, found.own)).toEqual(['src/main.tsx', 'src/next.ts']);
  });
});

describe('FORMA-586: no bundle', () => {
  /** An esbuild whose build() is `build`, counting what it is told. */
  function fake(build: LoadedEsbuild['build']): LoadedEsbuild & { told: string[] } {
    const told: string[] = [];
    return { version: '0', file: '', build, stop: () => void told.push('stop'), abandon: () => void told.push('abandon'), told };
  }
  const request = { npmDir: tempDir(), root: tempDir(), entries: ['/x/main.tsx'] };

  it('a service that never answers costs one deadline, and is given up', async () => {
    let builds = 0;
    const silent = fake(() => {
      builds++;
      return new Promise(() => {});
    });
    const began = Date.now();
    expect(await bundlePages(silent, { ...request, deadlineMs: 40 })).toEqual({ kind: 'none', why: 'stalled', ms: 40 });
    expect(Date.now() - began).toBeLessThan(2_000);
    expect({ builds, told: silent.told }).toEqual({ builds: 1, told: ['abandon'] });
  });

  it('a service that is dead, and a machine with no handle left', async () => {
    const dead = fake(() => Promise.reject(new Error('The service is no longer running: write EPIPE')));
    expect(await bundlePages(dead, request)).toEqual({ kind: 'none', why: 'service', errno: 'EPIPE' });
    expect(dead.told).toEqual(['abandon']);
    const full = fake(() => Promise.reject(Object.assign(new Error('Build failed'), { errors: [{ text: 'Cannot read file "src/main.tsx": too many open files', pluginName: '' }] })));
    expect(await bundlePages(full, request)).toEqual({ kind: 'none', why: 'machine', errno: 'EMFILE' });
  });

  it('an esbuild that answers without a metafile is a stand-in of the tests', async () => {
    expect(await bundlePages(fake(async () => ({ errors: [], warnings: [] })), request)).toEqual({ kind: 'none', why: 'stand-in' });
  });

  /** An esbuild that refuses one file in its first pass, and does `then` in its second. */
  const second = (then: () => Promise<unknown>) => {
    let builds = 0;
    const file = path.join(request.root, 'first.ts');
    const given = fake(async (options) => {
      if (builds++ > 0) return then();
      const plugins = options.plugins as Array<{ setup(build: unknown): void }>;
      let load: (args: { path: string }) => unknown = () => undefined;
      plugins[0].setup({ onLoad: (_o: unknown, fn: typeof load) => void (load = fn), onResolve() {} });
      load({ path: file });
      throw Object.assign(new Error('Build failed'), { errors: [{ text: 'Unexpected ";"', pluginName: '', location: { file, line: 1, column: 17, lineText: 'export const a = ;' } }] });
    });
    return { given, file, builds: () => builds };
  };

  it('the deadline is of all passes together, and what an earlier pass found stays when a later one does not answer', async () => {
    const { given, file, builds } = second(() => new Promise(() => {}));
    // No real time passes: the first pass ends at once, and the clock is moved past the deadline for the second.
    vi.useFakeTimers();
    try {
      const pending = bundlePages(given, { ...request, deadlineMs: 5_000 });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await pending).toEqual({ kind: 'bundle', errors: [{ text: 'Unexpected ";"', file, line: 1, column: 18 }], inputs: null, own: [file], outside: [], unread: [], replaced: [file], passes: 2, lost: { why: 'stalled', ms: 5_000 } });
    } finally {
      vi.useRealTimers();
    }
    expect({ builds: builds(), told: given.told }).toEqual({ builds: 2, told: ['abandon'] });
  });

  it('a service that dies in a later pass: what the earlier pass found stays, with why there is no graph', async () => {
    const { given, file } = second(() => Promise.reject(new Error('The service is no longer running: write EPIPE')));
    expect(await bundlePages(given, request)).toMatchObject({ kind: 'bundle', errors: [{ text: 'Unexpected ";"', file }], inputs: null, lost: { why: 'service', errno: 'EPIPE' } });
    expect(given.told).toEqual(['abandon']);
  });
});

describe('FORMA-586: the worker makes the same bundle', () => {
  const open: CompilerWorker[] = [];
  afterEach(async () => {
    for (const w of open.splice(0)) await w.close();
  });

  it('off the calling thread: the same errors, as plain data', async () => {
    const given = app({ 'src/main.tsx': "import './broken';\nimport './gone';\n", 'src/broken.ts': 'export const a = ;\n' });
    const here = await bundled(given);
    const w = compilerWorker({ file: WORKER });
    open.push(w);
    const there = await w.bundle({ npmDir: given.admin, root: given.root, entries: [given.at('src/main.tsx')] });
    expect(there).toEqual(here);
    expect(here.errors).toHaveLength(2);
  });

  it('a file of one line of megabytes with many errors in it: the worker answers, and no line of the source comes back', async () => {
    const given = app(ONE_LINE);
    const w = compilerWorker({ file: WORKER });
    open.push(w);
    const there = await w.bundle({ npmDir: given.admin, root: given.root, entries: [given.at('src/main.tsx')] });
    expect(there.kind === 'bundle' && there.errors.map((e) => Object.keys(e).sort().join())).toEqual(NODE_MODULES.map(() => 'column,file,line,text'));
    expect(JSON.stringify(there).length).toBeLessThan(20_000);
  }, 60_000);

  it('a worker that died before it answered: no bundle, and why', async () => {
    const gone = path.join(tempDir(), 'gone-worker.mjs');
    write(gone, 'process.exit(0);\n');
    const w = compilerWorker({ file: pathToFileURL(gone) });
    open.push(w);
    expect(await w.bundle({ npmDir: tempDir(), root: tempDir(), entries: [] })).toEqual({ kind: 'none', why: 'service' });
  });

  it('a worker whose thread is blocked is ended at the deadline: one deadline, no more', async () => {
    const blocked = path.join(tempDir(), 'blocked-worker.mjs');
    write(blocked, "import { parentPort } from 'node:worker_threads';\nparentPort.on('message', () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0));\n");
    const w = compilerWorker({ file: pathToFileURL(blocked), probe: () => undefined });
    open.push(w);
    const began = Date.now();
    expect(await w.bundle({ npmDir: tempDir(), root: tempDir(), entries: [], deadlineMs: 50 })).toEqual({ kind: 'none', why: 'stalled', ms: 50 });
    expect(Date.now() - began).toBeLessThan(5_000);
  });
});

describe('FORMA-586: where a file of the bundle is reached from', () => {
  it('the first entry that reaches it, and for a file of a package the import of the app that leads there', () => {
    const input = (file: string, ...imports: Array<[string, string]>) => ({ file, imports: imports.map(([original, to]) => ({ file: to, original, external: to === '' })) });
    const inputs = [
      input('/app/a.tsx', ['./shared', '/app/shared.ts'], ['gone', '']),
      input('/app/b.tsx', ['./shared', '/app/shared.ts'], ['./only-b', '/app/only-b.ts']),
      input('/app/shared.ts', ['map/map.css', '/app/node_modules/map/map.css']),
      input('/app/only-b.ts'),
      input('/app/node_modules/map/map.css', ['./deep.css', '/app/node_modules/map/deep.css']),
      input('/app/node_modules/map/deep.css'),
      input('/app/unreached.ts'),
    ];
    const own = new Set(['/app/a.tsx', '/app/b.tsx', '/app/shared.ts', '/app/only-b.ts', '/app/unreached.ts']);
    const found = reaches(inputs, ['/app/a.tsx', '/app/b.tsx'], own);
    expect(Object.fromEntries(found)).toEqual({
      '/app/a.tsx': { entry: 0 },
      '/app/shared.ts': { entry: 0 },
      '/app/node_modules/map/map.css': { entry: 0, from: { file: '/app/shared.ts', original: 'map/map.css' } },
      '/app/node_modules/map/deep.css': { entry: 0, from: { file: '/app/shared.ts', original: 'map/map.css' } },
      '/app/b.tsx': { entry: 1 },
      '/app/only-b.ts': { entry: 1 },
    });
  });
});
