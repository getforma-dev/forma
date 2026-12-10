/**
 * The JSON diagnostics report without editing the build script, and kept
 * current while watching (FORMA-382, plan step 8.2, framework change F2).
 *
 * `FORMA_DIAGNOSTICS_JSON=<path>` asks for the report when the config's
 * `diagnosticsJson` is unset; an explicit config value wins. In watch mode the
 * report is rewritten after every rebuild, failed or not, by renaming a
 * complete temporary file over it, so a reader never sees a partial report.
 * The report's schema (`{ version, strict, diagnostics }`) is unchanged.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { build } from './helpers/named-build';
import { diagnosticsJsonSetting, resolveDiagnosticOptions } from '../src/diagnostics';
import type { BuildConfig } from '../src/types';

let root: string;
let srcDir: string;
let outDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forma-build-diag-env-'));
  srcDir = join(root, 'src');
  outDir = join(root, 'dist');
  mkdirSync(srcDir, { recursive: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  writeFileSync(join(srcDir, 'forma-stub.js'), 'export const h = () => {};\nexport const mount = () => {};\n');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function page(name: string, lines: string[]): string {
  const file = join(srcDir, `${name}.ts`);
  writeFileSync(file, [`import { h, mount } from 'formajs';`, ...lines, ''].join('\n'));
  return file;
}

/** A page whose SSR child is an unsupported call: BUILD-610 at line 3. */
const broken = () => [
  `const helpers = { extra: () => h('em', null, 'x') };`,
  `mount(() => h('main', null, h('div', null, helpers.extra())), '#app');`,
];
const fixed = () => [`mount(() => h('main', null, h('div', null, 'fixed')), '#app');`];

function config(entries: Record<string, string>, extra: Partial<BuildConfig> = {}): BuildConfig {
  return {
    entryPoints: Object.entries(entries).map(([name, entry]) => ({ entry, outfile: `${name}.js` })),
    routes: Object.fromEntries(Object.keys(entries).map((name) => [`/${name}`, { js: [name], css: [] }])),
    outputDir: outDir,
    formaAlias: join(srcDir, 'forma-stub.js'),
    ssr: true,
    ...extra,
  };
}

const readReport = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

describe('FORMA_DIAGNOSTICS_JSON', () => {
  it('alone writes the report, with the schema the config option writes, also when the build fails', async () => {
    const report = join(root, 'reports', 'ssr-diagnostics.json');
    vi.stubEnv('FORMA_DIAGNOSTICS_JSON', report);
    const home = page('home', broken());
    await expect(build(config({ home }))).rejects.toThrow(/BUILD-610/);
    const json = readReport(report);
    expect(Object.keys(json)).toEqual(['version', 'strict', 'diagnostics']);
    expect(json.version).toBe(1);
    expect(json.strict).toBe(true);
    expect(json.diagnostics.filter((d: { code: string }) => d.code === 'BUILD-610')
      .map((d: { file: string; line: number; severity: string }) => [d.file, d.line, d.severity]))
      .toEqual([[realpathSync(home), 3, 'error']]);
  }, 30_000);

  it('alone writes the report of a passing build, resolved against the working directory like diagnosticsJson', async () => {
    vi.stubEnv('FORMA_DIAGNOSTICS_JSON', 'relative-report.json');
    const cwd = process.cwd();
    process.chdir(root);
    try {
      await build(config({ home: page('home', fixed()) }));
    } finally {
      process.chdir(cwd);
    }
    expect(readReport(join(root, 'relative-report.json'))).toEqual({ version: 1, strict: true, diagnostics: [] });
  }, 30_000);

  it('an explicit diagnosticsJson wins over FORMA_DIAGNOSTICS_JSON, and an empty variable asks for nothing', async () => {
    const fromEnv = join(root, 'from-env.json');
    const fromConfig = join(root, 'from-config.json');
    vi.stubEnv('FORMA_DIAGNOSTICS_JSON', fromEnv);
    const home = page('home', fixed());
    await build(config({ home }, { diagnosticsJson: fromConfig }));
    expect(existsSync(fromConfig)).toBe(true);
    expect(existsSync(fromEnv)).toBe(false);

    // The same precedence where the build resolves its options.
    const base = config({ home });
    expect(diagnosticsJsonSetting({ diagnosticsJson: fromConfig }, { FORMA_DIAGNOSTICS_JSON: fromEnv }))
      .toEqual({ path: fromConfig, from: 'diagnosticsJson' });
    expect(diagnosticsJsonSetting({}, { FORMA_DIAGNOSTICS_JSON: fromEnv })).toEqual({ path: fromEnv, from: 'FORMA_DIAGNOSTICS_JSON' });
    expect(resolveDiagnosticOptions(base, { FORMA_DIAGNOSTICS_JSON: fromEnv })).toEqual({ strict: true, diagnosticsJson: fromEnv });
    expect(resolveDiagnosticOptions({ ...base, diagnosticsJson: fromConfig }, { FORMA_DIAGNOSTICS_JSON: fromEnv }))
      .toEqual({ strict: true, diagnosticsJson: fromConfig });
    // An empty variable is unset, and an explicit empty config asks for no report even with the variable set.
    expect(resolveDiagnosticOptions(base, { FORMA_DIAGNOSTICS_JSON: '' })).toEqual({ strict: true });
    expect(resolveDiagnosticOptions({ ...base, diagnosticsJson: '' }, { FORMA_DIAGNOSTICS_JSON: fromEnv })).toEqual({ strict: true });
  }, 30_000);

  it('refuses a FORMA_DIAGNOSTICS_JSON path inside outputDir, naming the variable, before anything is written', async () => {
    vi.stubEnv('FORMA_DIAGNOSTICS_JSON', join(outDir, 'diag.json'));
    await expect(build(config({ home: page('home', fixed()) })))
      .rejects.toThrow(/FORMA_DIAGNOSTICS_JSON '.*' is inside outputDir '.*': the build replaces outputDir whole/);
    expect(existsSync(outDir)).toBe(false);
  }, 30_000);
});

describe('the report in watch mode', () => {
  it('rewrites the report after every watch rebuild, failed or not, and only by rename', async () => {
    const { watching } = await import('./helpers/watch');
    const reports = join(root, 'reports');
    const report = join(reports, 'diag.json');
    // The watcher is a child process; it inherits the variable.
    vi.stubEnv('FORMA_DIAGNOSTICS_JSON', report);
    const home = page('home', broken());

    // A reader polling the path the whole time: once the report exists, every
    // read must find a complete report (no ENOENT, no truncated JSON).
    const torn: string[] = [];
    let reads = 0;
    const reader = setInterval(() => {
      let text: string;
      try { text = readFileSync(report, 'utf8'); } catch (error) {
        if (reads > 0) torn.push(String(error));
        return;
      }
      reads++;
      try { JSON.parse(text); } catch { torn.push(`partial: ${JSON.stringify(text.slice(0, 80))}`); }
    }, 2);

    const codes = () => readReport(report).diagnostics.map((d: { code: string }) => d.code);
    const inode = () => statSync(report, { bigint: true }).ino;
    try {
      await watching(config({ home }), async ({ output, change }) => {
        // The first cycle fails (BUILD-610) and holds back the manifest; the report is written anyway.
        await vi.waitFor(() => {
          expect(output()).toContain('[watch] build finished');
          expect(existsSync(report), output()).toBe(true);
          expect(codes()).toContain('BUILD-610');
        }, { timeout: 10_000 });
        const first = readFileSync(report, 'utf8');
        const firstInode = inode();

        // A successful rebuild: the second report differs, and replaced the first by rename.
        await change(() => { page('home', fixed()); });
        await vi.waitFor(() => expect(codes(), output()).not.toContain('BUILD-610'), { timeout: 10_000 });
        const second = readFileSync(report, 'utf8');
        expect(second).not.toBe(first);
        const secondInode = inode();
        expect(secondInode).not.toBe(firstInode);

        // A failed rebuild rewrites it too.
        await change(() => { page('home', broken()); });
        await vi.waitFor(() => expect(codes(), output()).toContain('BUILD-610'), { timeout: 10_000 });
        expect(inode()).not.toBe(secondInode);
        expect(readReport(report)).toMatchObject({ version: 1, strict: true });
      });
    } finally {
      clearInterval(reader);
    }
    expect(reads).toBeGreaterThan(0);
    expect(torn).toEqual([]);
    // No temporary file is left beside the report.
    expect(readdirSync(reports)).toEqual(['diag.json']);
  }, 60_000);
});
