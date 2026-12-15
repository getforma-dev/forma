// BB-073, the members of its class (the fix commit's tests): every place the
// lint layer dropped a file of a browser page without a word while it reported
// 'ran' (the triage's audit of core/lint.ts).
// 1. A parse failure: analyzeFile says where, and keeps `findings` empty (the
//    pin, tests/lint.test.ts:142-144).
// 2. A module the bounded read refuses (over the cap, not a regular file).
// 3. The walk's bound, with modules left unvisited.
// 4. What esbuild is asked: its verdict on this thread and in the worker, and
//    a file another layer already reports is not reported twice.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { unparsedFiles } from '../../src/commands/check.js';
import { loadEsbuild, transformVerdict } from '../../src/core/compiler.js';
import { compilerWorker, type CompilerWorker } from '../../src/core/compiler-host.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { analyzeFile, lintLayer, LINT_FILE_CAP, reactiveReadsFrom } from '../../src/core/lint.js';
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
  it('on this thread and in the worker: rejected with a place, accepted, unknown', async () => {
    const { admin } = browserApp({ 'bad.ts': 'const a = 1;\nconst x = (;\n', 'decorated.ts': 'declare const tag: ClassDecorator;\n@tag\nexport class Widget {}\n', 'view.jsx': 'export const v = <p>hi</p>;\n', 'page.html': '<p>' });
    const src = (name: string) => path.join(admin, 'src', name);
    const esbuild = await loadEsbuild(admin);
    const w = compilerWorker({ file: WORKER });
    open.push(w);
    try {
      for (const ask of [(file: string) => transformVerdict(esbuild, file), (file: string) => w.transform(admin, file)]) {
        expect(await ask(src('bad.ts'))).toEqual({ verdict: 'rejected', line: 2, column: 12, text: 'Unexpected ";"' });
        expect(await ask(src('decorated.ts'))).toEqual({ verdict: 'accepted' });
        expect(await ask(src('view.jsx'))).toEqual({ verdict: 'accepted' });
        // Not a source esbuild is asked about, and a file that is not there.
        expect(await ask(src('page.html'))).toEqual({ verdict: 'unknown' });
        expect(await ask(src('gone.ts'))).toEqual({ verdict: 'unknown' });
      }
    } finally {
      await esbuild.stop?.();
    }
  });

  it('an esbuild with no transform, or none installed: the file was not checked, in an info line', async () => {
    const { root, admin } = browserApp({ 'main.tsx': 'const x = (;\n' });
    const file = path.join(admin, 'src', 'main.tsx');
    expect(await transformVerdict({ version: '0', file: '', build: async () => ({}) }, file)).toEqual({ verdict: 'unknown' });
    write(path.join(admin, 'node_modules', 'esbuild', 'package.json'), '{');
    const layer = lint(root);
    await unparsedFiles(layer, new Set(), admin, { root, aliases: [root] }, freshToolchain);
    expect(layer.diagnostics).toEqual([]);
    expect(layer.info).toEqual(["admin/src/main.tsx was not checked: forma's parser could not read it at 1:12"]);
  });

  it('a file another layer already reports gets neither a finding nor a line', async () => {
    const { root, admin } = browserApp({ 'main.tsx': 'const x = (;\n' });
    const layer = lint(root);
    await unparsedFiles(layer, new Set([path.join(admin, 'src', 'main.tsx')]), admin, { root, aliases: [root] }, freshToolchain);
    expect(layer.diagnostics).toEqual([]);
    expect(layer.info).toEqual([]);
  });
});
