/**
 * BUILD-304 on browser-mode entries, polish round (FORMA-385, FX-228b):
 * the refusal headline names browser mode, a failing analysis skips its entry
 * with a note instead of failing the build, and a finding both passes reach in
 * an SSR build is listed once.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { DiagnosticsCollector, strictFailure } from '../src/diagnostics';
import { checkBrowserReactiveReads } from '../src/reactive-reads';
import type { BuildConfig, BuildDiagnostic } from '../src/types';

let root: string;
let warnings: string[];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forma-build-reactive-polish-')));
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

function diagnostic(page: string, line: number): BuildDiagnostic {
  return {
    code: 'BUILD-304', severity: 'error', page, file: `/app/src/${page}.tsx`, line, column: 17,
    message: 'signal read once', why: 'why', fix: 'fix',
  };
}

function headline(error: Error): string {
  return error.message.split('\n')[0];
}

function write(name: string, lines: string[]): string {
  const file = join(root, 'src', name);
  writeFileSync(file, [...lines, ''].join('\n'));
  return file;
}

function browserConfig(file: string, extra: Partial<BuildConfig> = {}): BuildConfig {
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

describe('the refusal headline', () => {
  it('keeps the SSR-only headline byte for byte', () => {
    expect(headline(strictFailure([diagnostic('home', 3)])))
      .toBe('@getforma/build: 1 SSR diagnostic is an error; 3.0 requires the published server-renderable subset:');
    expect(headline(strictFailure([diagnostic('home', 3), diagnostic('about', 4)], new Set(['other']))))
      .toBe('@getforma/build: 2 SSR diagnostics are errors; 3.0 requires the published server-renderable subset:');
  });

  it('names browser mode, and does not ask for server-renderability, when every error is from an ssr:false entry', () => {
    const one = headline(strictFailure([diagnostic('app', 3)], new Set(['app'])));
    expect(one).toBe('@getforma/build: 1 browser-mode diagnostic is an error in an ssr: false entry, which renders in the browser alone and need not be server-renderable; fix each one below:');
    const two = headline(strictFailure([diagnostic('app', 3), diagnostic('app', 4)], new Set(['app'])));
    expect(two).toMatch(/^@getforma\/build: 2 browser-mode diagnostics are errors in an ssr: false entry/);
    for (const text of [one, two]) {
      expect(text).not.toContain('SSR');
      expect(text).not.toContain('requires the published server-renderable subset');
    }
  });

  it('splits a mixed refusal into its SSR and browser-mode counts', () => {
    const text = headline(strictFailure([diagnostic('home', 3), diagnostic('home', 4), diagnostic('app', 3)], new Set(['app'])));
    expect(text).toBe('@getforma/build: 3 diagnostics are errors: 2 SSR, on server-rendered pages, which 3.0 requires to be in the published server-renderable subset, and 1 browser-mode, in ssr: false entries, which need not be:');
  });

  it('a browser-mode build refuses with the browser headline end to end', async () => {
    const { build } = await import('../src/build');
    const file = write('app.tsx', [
      "import { h, mount, createSignal } from 'formajs';",
      'const [count, setCount] = createSignal(0);',
      "mount(() => <p>{count()}</p>, '#app');",
    ]);
    await expect(build(browserConfig(file))).rejects.toThrow(/^@getforma\/build: 1 browser-mode diagnostic is an error in an ssr: false entry/);
  }, 30_000);
});

describe('an analysis that throws', () => {
  it('skips the entry with one note naming it and the message; nothing refuses', () => {
    const file = write('app.tsx', ['export {};']);
    const collector = new DiagnosticsCollector(true, ['app']);
    const reported = checkBrowserReactiveReads(browserConfig(file), () => { throw new Error('traverse exploded'); }, collector);
    expect(reported).toEqual([]);
    expect(collector.errors()).toEqual([]);
    const notes = collector.all();
    expect(notes.map((d) => [d.code, d.severity, d.page, d.file])).toEqual([['BUILD-304', 'note', 'app', file]]);
    expect(notes[0].message).toContain(file);
    expect(notes[0].message).toContain('traverse exploded');
    expect(warnings.some((w) => w.includes('traverse exploded'))).toBe(true);
  });

  it('lets the build go on as it did without the pass', async () => {
    vi.doMock('@getforma/compiler', async () => ({
      ...(await vi.importActual<Record<string, unknown>>('@getforma/compiler')),
      analyzeReactiveReadsFrom: () => { throw new Error('traverse exploded'); },
    }));
    const { build } = await import('../src/build');
    const file = write('app.tsx', [
      "import { h, mount, createSignal } from 'formajs';",
      'const [count, setCount] = createSignal(0);',
      "mount(() => <p>{count()}</p>, '#app');",
    ]);
    const result = await build(browserConfig(file));
    expect(result.manifest.routes['/'].mode).toBe('browser');
    expect(result.diagnostics.map((d) => [d.code, d.severity, d.page])).toEqual([['BUILD-304', 'note', 'app']]);
    expect(result.diagnostics[0].message).toContain('traverse exploded');
  }, 30_000);
});

describe('a module an SSR page and an ssr:false entry share', () => {
  it('reports its finding once across the SSR walk and the browser pass', async () => {
    const { build } = await import('../src/build');
    const shared = write('shared.tsx', [
      "import { h, createSignal } from 'formajs';",
      'const [count, setCount] = createSignal(0);',
      'export const view = <p>{count()}</p>;',
    ]);
    const home = write('home.tsx', [
      "import { h, mount } from 'formajs';",
      "import { view } from './shared';",
      "mount(() => h('main', null, 'home'), '#app');",
      'export { view };',
    ]);
    const app = write('app.tsx', [
      "import { h, mount } from 'formajs';",
      "import { view } from './shared';",
      "mount(() => view, '#app');",
    ]);
    let failure: (Error & { diagnostics?: BuildDiagnostic[] }) | undefined;
    try {
      await build({
        app: 'fixture',
        entryPoints: [{ entry: home, outfile: 'home.js' }, { entry: app, outfile: 'app.js', ssr: false }],
        routes: { '/': { js: ['home'], css: [] }, '/app': { js: ['app'], css: [] } },
        outputDir: join(root, 'dist'),
        formaAlias: join(root, 'src', 'forma-stub.js'),
        ssr: true,
      });
    } catch (error) { failure = error as Error & { diagnostics?: BuildDiagnostic[] }; }
    expect(failure, 'the build refuses').toBeDefined();
    const reads = failure!.diagnostics!.filter((d) => d.code === 'BUILD-304');
    expect(reads.map((d) => [d.page, d.file, d.line, d.column])).toEqual([['home', shared, 3, 25]]);
  }, 30_000);
});
