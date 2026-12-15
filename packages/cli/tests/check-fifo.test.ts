// BB-022 (the fix review of #256): `forma check` hung on a FIFO that is not an
// entry: a module an entry imports (the compiler reads its relative imports
// with readFileSync before esbuild loads anything, and esbuild reads the rest
// itself), or admin/tsconfig.json (esbuild and TypeScript both read it). A
// file that is not a regular file, or is over the source cap, is never opened
// by either layer: the page or the layer is skipped with an info line, and
// check answers.
//
// The toolchain here is a stand-in that reads the way the real one does
// (@getforma/compiler 3.2.0's module loader, esbuild's tsconfig.json and
// onLoad), so a missing guard hangs these tests as it hung the real command;
// scripts/e2e-table.mjs runs the same cases on the real packages. FIFO cases
// run the built bin in a child with a timeout: a blocking read in this worker
// could not be interrupted.

import { spawnSync } from 'node:child_process';
import { cpSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkEntry, type LoadedCompiler, type LoadedEsbuild } from '../src/core/compiler.js';
import type { RawDiagnostic } from '../src/core/render.js';
import { BUILD_TS } from './check-fixtures.js';
import { makeStack, tempDir, write } from './fixtures.js';

const BIN = fileURLToPath(new URL('../bin/forma.js', import.meta.url));
const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const POSIX = process.platform !== 'win32';
/** The bound the brief sets: check answers within 5 s. */
const ANSWER_MS = 5_000;
/** Room for the runs of one test when a guard is missing and each is killed at ANSWER_MS. */
const TEST_MS = 30_000;

// Reads every relative import from the entry in onStart, as 3.2.0's
// fsModuleLoader does: the first of path, .ts/.tsx/.jsx/.js, index.* that
// exists and is not a directory, read whole with readFileSync.
const READING_COMPILER = `
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
export const DIAGNOSTIC_CATALOGUE = Object.freeze([]);
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
function resolveFilePath(fromDir, spec) {
  const base = path.resolve(fromDir, spec);
  const candidates = [base, ...['.ts', '.tsx', '.jsx', '.js'].map((e) => base + e), ...['index.ts', 'index.tsx', 'index.jsx', 'index.js'].map((i) => path.join(base, i))];
  return candidates.find((c) => existsSync(c) && !isDir(c)) ?? null;
}
export function formaSsrPlugin(options) {
  return {
    name: 'reading-forma-ssr',
    setup(build) {
      build.onStart(() => {
        const seen = new Set();
        const queue = [options.entryPoint];
        while (queue.length) {
          const file = queue.shift();
          if (seen.has(file)) continue;
          seen.add(file);
          const src = readFileSync(file, 'utf8');
          for (const m of src.matchAll(/from\\s+['"](\\.[^'"]*)['"]/g)) {
            const next = resolveFilePath(path.dirname(file), m[1]);
            if (next) queue.push(next);
          }
        }
        options.onDiagnostics?.([], options.page);
      });
    },
  };
}
`;

// Reads tsconfig.json beside the working directory, as esbuild's resolver
// does, then offers every "alias:" import to the onLoad callbacks in order (a
// tsconfig paths alias: only esbuild resolves it) and reads what none took.
const READING_ESBUILD = `
const fs = require('fs');
const path = require('path');
exports.build = async (options) => {
  const starts = [];
  const loads = [];
  const api = { initialOptions: options, onStart: (f) => starts.push(f), onEnd() {}, onResolve() {}, onLoad: (o, f) => loads.push({ o, f, plugin: current }) };
  let current = '';
  for (const plugin of options.plugins || []) { current = plugin.name; plugin.setup(api); }
  for (const f of starts) await f();
  const tsconfig = path.join(options.absWorkingDir, 'tsconfig.json');
  if (fs.existsSync(tsconfig)) fs.readFileSync(tsconfig, 'utf8');
  const errors = [];
  for (const entry of options.entryPoints) {
    const file = path.resolve(options.absWorkingDir, entry);
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/from\\s+['"]alias:([^'"]*)['"]/g)) {
      const target = path.resolve(options.absWorkingDir, m[1]);
      let taken = false;
      for (const { o, f, plugin } of loads) {
        if (o.namespace && o.namespace !== 'file') continue;
        if (!o.filter.test(target)) continue;
        const r = await f({ path: target, namespace: 'file' });
        if (r && r.errors) { errors.push(...r.errors.map((e) => ({ ...e, pluginName: plugin }))); taken = true; break; }
        if (r) { taken = true; break; }
      }
      if (!taken) fs.readFileSync(target, 'utf8');
    }
  }
  if (errors.length) {
    const err = new Error('Build failed with ' + errors.length + ' error(s)');
    err.errors = errors;
    throw err;
  }
  return { errors: [], warnings: [], outputFiles: [] };
};
exports.stop = () => {};
`;

// checkEntry's skip callback arrives with the fix; called through a loose type
// so this file type-checks on either side of it.
const runEntry = checkEntry as (...args: unknown[]) => Promise<RawDiagnostic[]>;

const HOME = "import { mount } from '@getforma/core';\nimport { dep } from './dep';\nmount(() => dep, '#app');\n";

/** A stack app whose toolchain reads as the real one does; `types` installs this package's typescript in it. */
function app(opts: { home?: string; types?: boolean } = {}): string {
  const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
  const admin = path.join(root, 'admin');
  const nm = path.join(admin, 'node_modules');
  write(path.join(nm, '@getforma', 'compiler', 'package.json'), JSON.stringify({ name: '@getforma/compiler', version: '3.2.0', type: 'module', exports: { '.': { import: './dist/index.js' } } }));
  write(path.join(nm, '@getforma', 'compiler', 'dist', 'index.js'), READING_COMPILER);
  write(path.join(nm, 'esbuild', 'package.json'), JSON.stringify({ name: 'esbuild', version: '0.28.2', main: 'lib/main.js' }));
  write(path.join(nm, 'esbuild', 'lib', 'main.js'), READING_ESBUILD);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), opts.home ?? HOME);
  write(path.join(admin, 'src', 'home', 'dep.ts'), 'export const dep = 1;\n');
  write(path.join(admin, 'src', 'about', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(admin, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, jsx: 'preserve', moduleResolution: 'bundler', module: 'esnext', target: 'es2022' }, include: ['src'] }));
  if (opts.types) cpSync(OWN_TS, path.join(nm, 'typescript'), { recursive: true });
  return root;
}

function mkfifo(file: string): void {
  unlinkSync(file);
  const r = spawnSync('mkfifo', [file]);
  if (r.status !== 0) throw new Error(`mkfifo failed: ${r.stderr}`);
}

function check(cwd: string, argv: string[]) {
  const env = { ...process.env };
  delete env.FORMA_CLI_REEXEC;
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [BIN, 'check', ...argv, '--json'], { cwd, env, encoding: 'utf8', timeout: ANSWER_MS });
  const body = r.stdout ? (JSON.parse(r.stdout) as { ok: boolean; info: string[]; layers: Record<string, string>; diagnostics: Array<{ code: string }> }) : null;
  return { exit: r.status, signal: r.signal, ms: performance.now() - t0, body, err: r.stderr };
}

describe('check never opens a file that is not a regular file (BB-022)', () => {
  it.skipIf(!POSIX)('a FIFO at a module an entry imports: check answers, the page is skipped with an info line', () => {
    const root = app();
    mkfifo(path.join(root, 'admin', 'src', 'home', 'dep.ts'));
    for (const argv of [['--no-types'], []]) {
      const r = check(root, argv);
      expect(r.signal).toBeNull();
      expect([0, 2]).toContain(r.exit);
      expect(r.body!.info.some((l) => l.includes('home') && l.includes('admin/src/home/dep.ts') && l.includes('not a regular file'))).toBe(true);
      // The other page is still checked.
      expect(r.body!.layers.compiler).toBe('ran');
    }
  }, TEST_MS);

  // The types layer itself, on the real TypeScript (this package's, installed
  // in the fixture): its host is asked for the FIFO and answers "missing".
  it.skipIf(!POSIX)('a FIFO at a module an entry imports: the types layer runs on the real TypeScript and answers, naming the file', () => {
    const root = app({ types: true });
    mkfifo(path.join(root, 'admin', 'src', 'home', 'dep.ts'));
    const r = check(root, []);
    expect(r.signal).toBeNull();
    expect([0, 2]).toContain(r.exit);
    expect(r.body!.layers.types).toBe('ran');
    expect(r.body!.info).toContain('types layer skipped admin/src/home/dep.ts: it is not a regular file');
    // TypeScript was told the module is missing, so the import is its finding.
    expect(r.body!.diagnostics.map((d) => d.code)).toContain('TS2307');
    // The compiler layer skipped the page for the same file.
    expect(r.body!.info.some((l) => l.startsWith('page home skipped') && l.includes('admin/src/home/dep.ts'))).toBe(true);
  }, TEST_MS);

  it.skipIf(!POSIX)('a FIFO at admin/tsconfig.json: check answers, with an info line from the compiler layer', () => {
    const root = app();
    mkfifo(path.join(root, 'admin', 'tsconfig.json'));
    const r = check(root, ['--no-types']);
    expect(r.signal).toBeNull();
    expect([0, 2]).toContain(r.exit);
    expect(r.body!.info.some((l) => l.includes('admin/tsconfig.json') && l.includes('not a regular file'))).toBe(true);
  }, TEST_MS);

  it.skipIf(!POSIX)('a FIFO at admin/tsconfig.json: the types layer is n/a with an info line, never a hang', () => {
    const root = app({ types: true });
    mkfifo(path.join(root, 'admin', 'tsconfig.json'));
    const r = check(root, []);
    expect(r.signal).toBeNull();
    expect([0, 2]).toContain(r.exit);
    expect(r.body!.layers.types).toBe('n/a');
    expect(r.body!.info.some((l) => l.startsWith('types layer n/a') && l.includes('tsconfig.json') && l.includes('not a regular file'))).toBe(true);
  }, TEST_MS);

  it.skipIf(!POSIX)('a FIFO at a tsconfig.json that admin/tsconfig.json extends: the types layer answers', () => {
    const root = app({ types: true });
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'tsconfig.json'), JSON.stringify({ extends: './tsconfig.base.json', include: ['src'] }));
    write(path.join(admin, 'tsconfig.base.json'), '{}');
    mkfifo(path.join(admin, 'tsconfig.base.json'));
    const r = check(root, []);
    expect(r.signal).toBeNull();
    expect([0, 2]).toContain(r.exit);
    expect(r.body!.info.some((l) => l.includes('tsconfig.base.json') && l.includes('not a regular file'))).toBe(true);
  }, TEST_MS);

  it('an imported module over the source cap is not read: the page is skipped with an info line', () => {
    const root = app();
    write(path.join(root, 'admin', 'src', 'home', 'dep.ts'), `export const dep = 1;\n${'// pad pad pad pad\n'.repeat(250_000)}`);
    const r = check(root, ['--no-types']);
    expect(r.signal).toBeNull();
    expect([0, 2]).toContain(r.exit);
    expect(r.body!.info.some((l) => l.includes('home') && l.includes('admin/src/home/dep.ts') && l.includes('larger than'))).toBe(true);
  }, TEST_MS);

  it('a regular imported module is read as before: no skip line', () => {
    const r = check(app(), ['--no-types']);
    expect(r.exit).toBe(0);
    expect(r.body!.layers.compiler).toBe('ran');
    expect(r.body!.info.filter((l) => l.startsWith('page ') || l.includes('not read'))).toEqual([]);
  }, TEST_MS);
});

describe("the compiler layer's esbuild load guard (BB-022)", () => {
  // A file only esbuild resolves (a tsconfig paths alias) reaches the guard's
  // onLoad before esbuild's own read. The stub records a read instead of
  // making it, so a missing guard fails here without blocking the worker.
  function stubs(target: string) {
    const diskReads: string[] = [];
    const compiler: LoadedCompiler = {
      version: '3.2.0',
      file: '',
      formaSsrPlugin: () => ({ name: 'stub-forma-ssr', setup() {} }),
      catalogue: () => null,
      reportsReactiveReads: false,
    };
    const esbuild: LoadedEsbuild = {
      version: '0.28.2',
      file: '',
      async build(options) {
        const loads: Array<{ plugin: string; filter: RegExp; namespace?: string; fn: (a: { path: string; namespace: string }) => unknown }> = [];
        for (const plugin of options.plugins as Array<{ name: string; setup(api: unknown): void }>) {
          plugin.setup({
            initialOptions: options,
            onStart() {},
            onEnd() {},
            onResolve() {},
            onLoad: (o: { filter: RegExp; namespace?: string }, fn: (a: { path: string; namespace: string }) => unknown) => loads.push({ plugin: plugin.name, ...o, fn }),
          });
        }
        for (const l of loads) {
          if ((l.namespace ?? 'file') !== 'file' || !l.filter.test(target)) continue;
          const r = (await l.fn({ path: target, namespace: 'file' })) as { errors?: Array<{ text: string }> } | undefined;
          if (r?.errors) throw Object.assign(new Error('Build failed'), { errors: r.errors.map((e) => ({ ...e, pluginName: l.plugin })) });
          if (r) return {};
        }
        diskReads.push(target);
        return {};
      },
    };
    return { compiler, esbuild, diskReads };
  }

  const entry = (admin: string) => ({ page: 'home', entry: path.join(admin, 'src', 'home', 'app.tsx'), client: path.join(admin, 'src', 'home', 'app.tsx'), navigationOwner: false });

  it.skipIf(!POSIX)('a FIFO esbuild would load is refused before the read and reported as skipped, not as a finding', async () => {
    const root = app();
    const admin = path.join(root, 'admin');
    const target = path.join(admin, 'src', 'data.json');
    write(target, '{}');
    mkfifo(target);
    const { compiler, esbuild, diskReads } = stubs(target);
    const skipped: Array<{ page: string; file: string; why: string }> = [];
    const found = await runEntry(compiler, esbuild, entry(admin), admin, (page: string, file: string, why: string) => skipped.push({ page, file, why }));
    expect(diskReads).toEqual([]);
    expect(skipped).toEqual([{ page: 'home', file: target, why: 'not-file' }]);
    expect(found).toEqual([]);
  }, TEST_MS);

  it('a regular file within the cap passes the guard and is loaded as before', async () => {
    const root = app();
    const admin = path.join(root, 'admin');
    const target = path.join(admin, 'src', 'data.json');
    write(target, '{}');
    const { compiler, esbuild, diskReads } = stubs(target);
    const skipped: unknown[] = [];
    const found = await runEntry(compiler, esbuild, entry(admin), admin, () => skipped.push(1));
    expect(diskReads).toEqual([target]);
    expect(skipped).toEqual([]);
    expect(found).toEqual([]);
  }, TEST_MS);
});
