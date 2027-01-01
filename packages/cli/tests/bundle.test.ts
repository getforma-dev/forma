// FORMA-586, the engine (src/core/bundle.ts): the first pass of the app's
// build, made in memory with the app's own esbuild. What esbuild refuses is
// noted, left out, and the bundle is made again, so that one error hides no
// other and the last, clean pass gives the import graph. The esbuild is the
// real one; what check says of the same apps is in bugbash/bb-288.test.ts.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { bundlePages, MAX_PASSES, reaches, type Bundled, type PageBundle } from '../src/core/bundle.js';
import { loadEsbuild, type LoadedEsbuild } from '../src/core/compiler.js';
import { compilerWorker, type CompilerWorker } from '../src/core/compiler-host.js';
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
  return bundlePages(esbuild, { npmDir: admin, root, entries: entries.map(at), ...(deadlineMs !== undefined ? { deadlineMs } : {}) });
}

/** The bundle, which is there. */
async function bundled(given: App, entries?: string[]): Promise<PageBundle> {
  const found = await bundle(given, entries);
  if (found.kind !== 'bundle') throw new Error(`no bundle: ${JSON.stringify(found)}`);
  return found;
}

/** The errors as [file from admin/, line, text]. */
const said = ({ admin }: App, found: PageBundle) => found.errors.map((e) => [path.relative(admin, e.file), e.line, e.text]);
const names = ({ admin }: App, files: string[]) => files.map((file) => path.relative(admin, file)).sort();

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
    expect(main.imports.map((to) => [to.original, path.relative(given.admin, to.file)])).toEqual([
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
    expect(found.errors.map((e) => [path.relative(given.root, e.file), e.text])).toEqual([[path.join('..', 'node_modules', 'hoisted', 'index.js'), 'Unexpected ";"']]);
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

  it('the deadline is of all passes together', async () => {
    let builds = 0;
    // Every pass fails on a new file, slowly.
    const slow = fake(async (options) => {
      const n = builds++;
      const plugins = options.plugins as Array<{ setup(build: unknown): void }>;
      let load: (args: { path: string }) => unknown = () => undefined;
      plugins[0].setup({ onLoad: (_o: unknown, fn: typeof load) => void (load = fn), onResolve() {} });
      load({ path: path.join(request.root, `f${n}.ts`) });
      await new Promise((resolve) => setTimeout(resolve, 40));
      throw Object.assign(new Error('Build failed'), { errors: [{ text: 'Unexpected ";"', pluginName: '', location: { file: path.join(request.root, `f${n}.ts`), line: 1, column: 0 } }] });
    });
    expect(await bundlePages(slow, { ...request, deadlineMs: 100 })).toEqual({ kind: 'none', why: 'stalled', ms: 100 });
    expect(builds).toBeLessThan(MAX_PASSES);
    expect(slow.told).toEqual(['abandon']);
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
