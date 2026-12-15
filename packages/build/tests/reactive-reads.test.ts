/**
 * BUILD-304 on browser-mode entries (FORMA-385, D32): with the optional
 * compiler installed, every `ssr: false` entry is checked for a signal read
 * once in a reactive position, and the finding refuses publication like an
 * SSR page's; without the compiler the build proceeds without a word.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import type { BuildConfig, BuildDiagnostic } from '../src/types';

let root: string;
let warnings: string[];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forma-build-reactive-')));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'forma-stub.js'), [
    'export const h = () => {};',
    'export const mount = () => {};',
    'export const createSignal = (v) => [() => v, () => {}];',
    '',
  ].join('\n'));
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args.map(String).join(' ')); });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.resetModules();
});

afterEach(() => {
  vi.doUnmock('@getforma/compiler');
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

/** A browser entry whose third line mounts `child` as a paragraph's child. */
function entry(child: string): string {
  const file = join(root, 'src', 'app.tsx');
  writeFileSync(file, [
    "import { h, mount, createSignal } from 'formajs';",
    'const [count, setCount] = createSignal(0);',
    `mount(() => <p>{${child}}</p>, '#app');`,
    '',
  ].join('\n'));
  return file;
}

function config(file: string, extra: Partial<BuildConfig> = {}): BuildConfig {
  return {
    app: 'fixture',
    entryPoints: [{ entry: file, outfile: 'app.js' }],
    routes: { '/': { js: ['app'], css: [] } },
    outputDir: join(root, 'dist'),
    formaAlias: join(root, 'src', 'forma-stub.js'),
    ssr: false,
    ...extra,
  };
}

async function failureOf(run: Promise<unknown>): Promise<Error & { diagnostics?: BuildDiagnostic[] }> {
  try { await run; } catch (error) { return error as Error & { diagnostics?: BuildDiagnostic[] }; }
  throw new Error('the build succeeded');
}

describe('BUILD-304 on ssr:false entries', () => {
  it('refuses {count()} in a browser-mode entry at its file and line', async () => {
    const { build } = await import('../src/build');
    const file = entry('count()');
    const failure = await failureOf(build(config(file)));
    expect(failure.name).toBe('FormaStrictBuildError');
    expect(failure.diagnostics!.map((d) => [d.page, d.code, d.file, d.line, d.column, d.severity])).toEqual([
      ['app', 'BUILD-304', file, 3, 17, 'error'],
    ]);
    expect(failure.message).toContain(`${file}:3:`);
    expect(failure.message).toContain('BUILD-304');
    // A refused build leaves no output.
    expect(existsSync(join(root, 'dist'))).toBe(false);
  }, 30_000);

  it('refuses an ssr:false entry of an SSR build the same way', async () => {
    const { build } = await import('../src/build');
    const file = entry('count()');
    const failure = await failureOf(build(config(file, { ssr: true, entryPoints: [{ entry: file, outfile: 'app.js', ssr: false }] })));
    expect(failure.diagnostics!.map((d) => [d.page, d.code, d.line])).toEqual([['app', 'BUILD-304', 3]]);
  }, 30_000);

  it('passes {() => count()}', async () => {
    const { build } = await import('../src/build');
    const result = await build(config(entry('() => count()')));
    expect(result.diagnostics).toEqual([]);
    expect(result.manifest.routes['/'].mode).toBe('browser');
  }, 30_000);

  it('without the compiler installed, the pass is skipped and the build proceeds without a word', async () => {
    vi.doMock('@getforma/compiler', () => { throw Object.assign(new Error("Cannot find package '@getforma/compiler'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
    const { build } = await import('../src/build');
    const result = await build(config(entry('count()')));
    expect(result.diagnostics).toEqual([]);
    expect(result.manifest.routes['/'].mode).toBe('browser');
    expect(warnings.filter((w) => w.includes('BUILD-304'))).toEqual([]);
  }, 30_000);
});
