// BB-073, the members of its class (the fix commit's tests): every place the
// lint layer dropped a file of a browser page without a word while it reported
// 'ran' (the triage's audit of core/lint.ts).
// 1. A parse failure: analyzeFile says where, and keeps `findings` empty (the
//    pin, tests/lint.test.ts:142-144).
// 2. A module the bounded read refuses (over the cap, not a regular file).
// 3. The walk's bound, with modules left unvisited.
// 4. What esbuild is asked: its verdict on this thread and in the worker, and
//    a file another layer already reports is not reported twice. Since
//    FORMA-586 esbuild is not asked about one file at a time (transformVerdict,
//    unparsedFiles): it bundles the pages once (src/core/bundle.ts), and what
//    that bundle says of each file is the verdict.

import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { pagesBundle } from '../../src/commands/check.js';
import { bundlePages } from '../../src/core/bundle.js';
import { loadEsbuild } from '../../src/core/compiler.js';
import { compilerWorker, type CompilerWorker } from '../../src/core/compiler-host.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { analyzeFile, lintLayer, LINT_FILE_CAP, onceOnly, reactiveReadsFrom } from '../../src/core/lint.js';
import { findProject } from '../../src/core/project.js';
import { freshToolchain } from '../../src/core/toolchain.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { installRealEsbuild, POSIX } from './r2-fixtures.js';

const WORKER = pathToFileURL(path.resolve(import.meta.dirname, '..', '..', 'dist', 'compiler-worker.js'));

const open: CompilerWorker[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
  await (await import('esbuild')).stop();
});

function browserApp(files: Record<string, string>): { root: string; admin: string } {
  const root = makeStack(path.join(tempDir(), 'app'), { core: '3.2.0', build: '3.2.0' });
  const admin = path.join(root, 'admin');
  installRealEsbuild(admin);
  write(
    path.join(admin, 'build.ts'),
    "import { build } from '@getforma/build';\nawait build({ app: 't', ssr: true, entryPoints: [{ entry: 'src/main.tsx', outfile: 'app.js', ssr: false }], routes: {}, outputDir: 'dist' });\n",
  );
  for (const [name, text] of Object.entries(files)) write(path.join(admin, 'src', name), text);
  return { root, admin };
}

function lint(root: string) {
  const project = findProject(root);
  return lintLayer(project, readBuildConfig(project), { root, aliases: [root] });
}

/** The layer as check makes it: with the bundle of the pages, and after the layers in `reported` said what they report. */
async function checked(root: string, reported: string[] = []) {
  const project = findProject(root);
  const config = readBuildConfig(project)!;
  const ctx = { root, aliases: [root] };
  const layer = lintLayer(project, config, ctx, { bundle: await pagesBundle(project, config, ctx, freshToolchain) });
  onceOnly(layer, reported.map((file) => ({ layer: 'types' as const, code: 'TS1109', strict: true, page: '', file, line: 9, column: 1, message: 'Expression expected.' })), [], ctx);
  return layer;
}

describe('1. a parse failure is carried out of analyzeFile (BB-073)', () => {
  it('the place the parser stopped, 1-based, and no findings', () => {
    expect(analyzeFile('const a = 1;\nconst x = (;\n', '/app/src/main.ts')).toEqual({ findings: [], imports: [], mount: null, parseError: { line: 2, column: 12 } });
    expect(analyzeFile('const a = 1;\n', '/app/src/main.ts').parseError).toBeUndefined();
  });

  it('the layer lists a browser page file once, with its page, and still reports ran', () => {
    const { root, admin } = browserApp({ 'main.tsx': "import './a';\nimport './b';\n", 'a.ts': "import './bad';\n", 'b.ts': "import './bad';\n", 'bad.ts': 'function (\n' });
    const layer = lint(root);
    expect(layer.state).toBe('ran');
    expect(layer.unparsed).toEqual([{ page: 'app', file: path.join(admin, 'src', 'bad.ts'), line: 1, column: 10 }]);
    expect(layer.diagnostics).toEqual([]);
  });
});

describe('2. a module of a browser page that the bounded read refuses (BB-073)', () => {
  it('over the cap: an info line names it', () => {
    const { root } = browserApp({ 'main.tsx': "import './big';\n", 'big.ts': `export const big = 1;\n${'// filler\n'.repeat(LINT_FILE_CAP / 10 + 1)}` });
    expect(lint(root).info).toEqual(['admin/src/big.ts was not read: it is larger than the CLI reads']);
  });

  it.skipIf(!POSIX)('not a regular file: an info line names it', () => {
    const { root, admin } = browserApp({ 'main.tsx': "import './pipe.ts';\n" });
    expect(spawnSync('mkfifo', [path.join(admin, 'src', 'pipe.ts')]).status).toBe(0);
    // resolveRelative takes only regular files, so the FIFO is reached as an entry: its own skip line.
    write(path.join(admin, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 't', ssr: true, entryPoints: [{ entry: 'src/pipe.ts', outfile: 'app.js', ssr: false }], routes: {}, outputDir: 'dist' });\n");
    expect(lint(root).info.join('\n')).toContain('is not a regular file');
  });
});

describe("3. the walk's bound (BB-073)", () => {
  it('modules left unvisited: the hook is told the bound; a walk that fits is not', () => {
    const { root, admin } = browserApp({ 'main.tsx': "import './a';\n", 'a.ts': "import './b';\n", 'b.ts': "import './c';\n", 'c.ts': 'export {};\n' });
    const bounds: number[] = [];
    reactiveReadsFrom(path.join(admin, 'src', 'main.tsx'), root, { onBound: (max) => bounds.push(max) }, 2);
    expect(bounds).toEqual([2]);
    reactiveReadsFrom(path.join(admin, 'src', 'main.tsx'), root, { onBound: (max) => bounds.push(max) }, 4);
    reactiveReadsFrom(path.join(admin, 'src', 'main.tsx'), root, { onBound: (max) => bounds.push(max) });
    expect(bounds).toEqual([2]);
  });
});

describe("4. esbuild's verdict (BB-073, D68c)", () => {
  const FILES = { 'main.tsx': "import './bad';\nimport './decorated';\nimport './view.jsx';\n", 'bad.ts': 'const a = 1;\nconst x = (;\n', 'decorated.ts': 'declare const tag: ClassDecorator;\n@tag\nexport class Widget {}\n', 'view.jsx': 'export const v = <p>hi</p>;\n' };

  it('on this thread and in the worker: rejected with a place, and accepted', async () => {
    const { root, admin } = browserApp(FILES);
    const src = (name: string) => path.join(admin, 'src', name);
    const request = { npmDir: admin, root, entries: [src('main.tsx')] };
    const esbuild = await loadEsbuild(admin);
    const w = compilerWorker({ file: WORKER });
    open.push(w);
    try {
      for (const ask of [() => bundlePages(esbuild, request), () => w.bundle(request)]) {
        const answer = await ask();
        // The one file that esbuild rejects, at its place; the others are in the bundle.
        expect(answer).toMatchObject({ kind: 'bundle', errors: [{ file: src('bad.ts'), line: 2, column: 11, text: 'Unexpected ";"' }] });
        expect(answer.kind === 'bundle' && answer.own.sort()).toEqual(['bad.ts', 'decorated.ts', 'main.tsx', 'view.jsx'].map(src));
      }
    } finally {
      await esbuild.stop?.();
    }
  });

  it("the layer: CHECK-001 where esbuild rejects the file, a line where only forma's parser does", async () => {
    const { root, admin } = browserApp(FILES);
    const layer = await checked(root);
    expect(layer.diagnostics.map((d) => [d.code, d.file, d.line, d.column, d.message])).toEqual([['CHECK-001', path.join(admin, 'src', 'bad.ts'), 2, 12, 'Unexpected ";"']]);
    expect(layer.info).toEqual(["admin/src/decorated.ts was not checked: forma's parser could not read it at 2:1"]);
  });

  it('no esbuild installed: the file was not checked, in an info line; one that does not load is the refusal that it is for a server-rendered page', async () => {
    const { root, admin } = browserApp({ 'main.tsx': 'const x = (;\n' });
    rmSync(path.join(admin, 'node_modules', 'esbuild'), { recursive: true });
    const layer = await checked(root);
    expect(layer.diagnostics).toEqual([]);
    expect(layer.info).toEqual([
      'the imports, style sheets and packages of the pages were not checked: esbuild is not installed in admin/; forma verify build runs the real build',
      "admin/src/main.tsx was not checked: forma's parser could not read it at 1:12",
    ]);
    write(path.join(admin, 'node_modules', 'esbuild', 'package.json'), '{');
    await expect(checked(root)).rejects.toMatchObject({ code: 'CLI-003' });
  });

  it('a file another layer already reports gets neither a finding nor a line', async () => {
    const { root, admin } = browserApp({ 'main.tsx': 'const x = (;\n' });
    const layer = await checked(root, [path.join(admin, 'src', 'main.tsx')]);
    expect(layer.diagnostics).toEqual([]);
    expect(layer.info).toEqual([]);
  });
});
