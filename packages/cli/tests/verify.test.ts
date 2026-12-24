// forma verify's parsers and decisions, without building or running anything
// (plan steps 2.1-2.2). `npm test -- verify` selects this file; the real runs on
// scaffolded templates are in tests/slow/verify-templates.test.ts.

import { chmodSync, renameSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { BIND_LINE, parseBindLine, parseServerOutput, resolveTsFile, tracingMessage } from '../src/core/bind-parse.js';
import {
  browserRoutesForSsrPages,
  buildScript,
  distMode,
  parseBuildOutput,
  readDiagnosticsJson,
  routePages,
  type Manifest,
} from '../src/core/build-report.js';
import { CARGO_ARGS, childSignal, crateName, parseCargo } from '../src/core/cargo.js';
import { COMMANDS, commandTableProblems, findCommand } from '../src/core/commands.js';
import { parseBuildConfig } from '../src/core/entries.js';
import { CODES } from '../src/core/codes.js';
import { execDisabled, killTree, npmCliPath, processCommand, processStartTime, sameCommand, sameProcess, sameStart, taskkillArgs } from '../src/core/exec.js';
import { compareStart, ownerAlive, ProcessSession, procBootId, procCommand, procStartTicks, procStartTime, readIdentity, sameIdentity, readPidfile, RENAME_RETRIES, RENAME_RETRY_MS, writePidfile, type PidFile } from '../src/core/exec.js';
import { renderVerify, toJson, verifyText, type RawVerifyDiagnostic } from '../src/core/render.js';
import { isLocalRoute, isLoopback, listenOrigin, loopbackBase, probePages, probeRoutes, probeUrl, serveAndProbe, serveEnv } from '../src/core/serve-probe.js';
import { exitFor, inputsChanged, runLevels, snapshotInputs, stoppedFromOutside, VERIFY_CATALOGUE, VERIFY_NEXT, type Levels } from '../src/commands/verify.js';
import { tempDir, write } from './fixtures.js';
import * as C from './verify-corpus.js';

const ROOT = path.resolve('/work/app');
const sub = (s: string) => s.split(C.ROOT_TOKEN).join(ROOT);
/** For the JSON corpus: the root as a JSON string body (a Windows root has backslashes). */
const subJson = (s: string) => s.split(C.ROOT_TOKEN).join(JSON.stringify(ROOT).slice(1, -1));

const MINIMAL_BUILD_TS = `import { build } from '@getforma/build';
const isSsr = process.argv.includes('--ssr');
await build({
  app: 'm',
  entryPoints: [
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  routes: { '/': { js: ['home'], css: ['app'] }, '/about': { js: ['about'], css: ['app'] } },
  outputDir: 'dist',
  ssr: isSsr,
  ...(isSsr ? { ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' } } : {}),
});`;
const DASHBOARD_BUILD_TS = `import { build } from '@getforma/build';
await build({
  app: 'd',
  entryPoints: [{ entry: 'src/app.tsx', outfile: 'dashboard.js', ssr: false }],
  routes: { '/': { js: ['dashboard'], css: ['dashboard'] } },
  outputDir: 'dist',
});`;
const minimalConfig = () => parseBuildConfig(MINIMAL_BUILD_TS, path.join(ROOT, 'admin', 'build.ts'));

const SSR_MANIFEST: Manifest = {
  routes: { '/': { mode: 'ssr', ir: 'home.d4acd1ea.ir' }, '/about': { mode: 'ssr', ir: 'about.87b21233.ir' } },
  aliases: { 'home.ir': 'home.d4acd1ea.ir', 'about.ir': 'about.87b21233.ir' },
};
/** minimal after `npm run build` (spike 0.2 §4): per-route mode browser, no ir. */
const BROWSER_MANIFEST: Manifest = { routes: { '/': { mode: 'browser' }, '/about': { mode: 'browser' } }, aliases: {} };
const NATIVE_ROUTER_MANIFEST: Manifest = {
  routes: {
    '/_layout': { mode: 'ssr', ir: 'shell.6ec1e03f.ir', navigation: { group: 'main', owner: 'shell', outlet: 'main' } },
    '/': { mode: 'ssr', ir: 'home.4ff1d4b3.ir', navigation: { group: 'main', owner: 'home', outlet: null } },
    '/about': { mode: 'ssr', ir: 'about.35f37114.ir', navigation: { group: 'main', owner: 'about', outlet: null } },
    '/items/{id}': { mode: 'ssr' },
  },
  aliases: { 'shell.ir': 'shell.6ec1e03f.ir', 'home.ir': 'home.4ff1d4b3.ir', 'about.ir': 'about.35f37114.ir' },
};

describe('BIND parser (spike 0.2 strings)', () => {
  it('reads BIND-101 with route, path and both locations through the spike regex', () => {
    expect(BIND_LINE.exec(C.BIND_101_LABEL)?.slice(1)).toEqual([
      'BIND-101',
      '/',
      'label',
      'TypeScript declares "label", but Rust has no such field (Rust fields: ["count"])',
      'app.tsx',
      '4',
      '39',
      'src/main.rs',
      '20',
      '8',
    ]);
    expect(parseBindLine(C.BIND_101_LABEL)).toEqual({
      code: 'BIND-101',
      route: '/',
      prop_path: 'label',
      message: 'TypeScript declares "label", but Rust has no such field (Rust fields: ["count"])',
      ts: { file: 'app.tsx', line: 4, col: 39 },
      rust: { file: 'src/main.rs', line: 20, col: 8 },
    });
  });

  it('reads the casing trap and a type mismatch', () => {
    const snake = parseBindLine(C.BIND_101_SNAKE)!;
    expect(snake.prop_path).toBe('done_count');
    expect(snake.message).toContain('(Rust fields: ["count", "doneCount"])');
    expect(parseBindLine(C.BIND_102_TYPE)).toMatchObject({ code: 'BIND-102', prop_path: 'count', ts: { line: 3, col: 20 }, rust: { line: 21, col: 5 } });
  });

  it('reads BIND-201 from a tracing WARN line with ANSI codes and fields', () => {
    expect(tracingMessage(C.BIND_201_STDOUT)).toEqual({
      level: 'WARN',
      message: 'BIND-201 route / props extra: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5',
    });
    expect(tracingMessage(C.SERVER_INFO_STDOUT.split('\n')[0])).toBeNull();
  });

  it('resolves the TS basename through route, manifest and build.ts; Rust paths from the crate root', () => {
    const ctx = { manifest: SSR_MANIFEST, config: minimalConfig(), root: ROOT };
    expect(resolveTsFile('app.tsx', '/', ctx)).toBe(path.join(ROOT, 'admin', 'src', 'home', 'app.tsx'));
    expect(resolveTsFile('app.tsx', '/about', ctx)).toBe(path.join(ROOT, 'admin', 'src', 'about', 'app.tsx'));
    expect(resolveTsFile('page.tsx', '/', ctx)).toBeNull();
    expect(routePages(NATIVE_ROUTER_MANIFEST, '/')).toEqual(['home', 'home']);

    const found = parseServerOutput(`${C.SERVER_INFO_STDOUT}\n${C.BIND_201_STDOUT}\n${C.RENDER_404_STDOUT}\n`, `${C.BIND_101_LABEL}\n${C.LOAD_102_STDERR}\n`, ctx);
    expect(found.map((d) => [d.layer, d.code, d.severity, d.route, d.prop_path ?? null])).toEqual([
      ['bind', 'BIND-101', 'error', '/', 'label'],
      ['bind', 'LOAD-102', 'error', '/about', null],
      ['bind', 'BIND-201', 'warning', '/', 'extra'],
      ['serve', 'RENDER-404', 'error', '/', 'count'],
    ]);
    expect(found[0].ts).toEqual({ file: path.join(ROOT, 'admin', 'src', 'home', 'app.tsx'), line: 4, col: 39 });
    expect(found[0].rust).toEqual({ file: path.join(ROOT, 'src', 'main.rs'), line: 20, col: 8 });
    expect(found[0].file).toBe(path.join(ROOT, 'admin', 'src', 'home', 'app.tsx'));
    expect(found[2].ts).toBeNull();
    expect(found[2].file).toBe(path.join(ROOT, 'src', 'main.rs'));
  });
});

describe('build level', () => {
  it('runs build:ssr when the app has it, else build', () => {
    expect(buildScript({ scripts: { build: 'tsx build.ts --strict', 'build:ssr': 'tsx build.ts --ssr --strict' } })).toBe('build:ssr');
    expect(buildScript({ scripts: { build: 'tsx build.ts --strict' } })).toBe('build');
    expect(buildScript({ scripts: {} })).toBeNull();
    expect(buildScript(null)).toBeNull();
  });

  it('parses a strict BUILD-610 failure once, with its place, and no code or path in the message', () => {
    const found = parseBuildOutput(sub(C.BUILD_610_STDERR), true, path.join(ROOT, 'admin'));
    expect(found.map((d) => ({ ...d, file: path.resolve(d.file) }))).toEqual([
      {
        layer: 'build',
        code: 'BUILD-610',
        severity: 'error',
        file: path.join(ROOT, 'admin', 'src', 'home', 'app.tsx'),
        line: 28,
        column: 8,
        message: 'missing declared island input label',
      },
    ]);
  });

  it('parses a planted BUILD-8xx thrown from build()', () => {
    const found = parseBuildOutput(sub(C.BUILD_815_STDERR), true, path.join(ROOT, 'admin'));
    expect(found.map((d) => [d.code, d.file, d.severity])).toEqual([['BUILD-815', '', 'error']]);
    expect(found[0].message).toMatch(/^app is "Bad_Name": use 1 to 63/);
  });

  it('falls back to stderr when esbuild failed (no diagnostics JSON), as VERIFY-001 at its place', () => {
    const found = parseBuildOutput(sub(C.ESBUILD_STDERR), true, path.join(ROOT, 'admin'));
    expect(found.map((d) => [d.code, d.file, d.line, d.column, d.message])).toEqual([
      ['VERIFY-001', 'src/fx/BUILD-401/app.tsx', 2, 22, 'Could not resolve "fixture-fancy-ui"'],
    ]);
    const bare = parseBuildOutput('Error: Cannot find module \'tsx\'\n    at x (y.js:1:1)', true, ROOT);
    expect(bare.map((d) => [d.code, d.message])).toEqual([['VERIFY-001', "Cannot find module 'tsx'"]]);
    expect(parseBuildOutput('> build\nall good', false, ROOT)).toEqual([]);
    const budget = '   FORMA-301 N3/N4: verified navigation groups allow 40,708 B aggregate Forma and 65,536 B total JavaScript; incremental <= 12,288 B requires paired consumer qualification.';
    expect(parseBuildOutput(budget, false, ROOT)).toEqual([]);
  });

  it('coded lines of a passing build are warnings', () => {
    const found = parseBuildOutput('   IR: BUILD-205 BUILD-205 /work/app/admin/src/a.tsx:2:1: a note', false, ROOT);
    expect(found.map((d) => [d.code, d.severity])).toEqual([['BUILD-205', 'warning']]);
  });

  it('reads the diagnostics JSON when this run wrote it', () => {
    const dir = tempDir();
    const file = path.join(dir, 'diag.json');
    write(
      file,
      JSON.stringify({
        version: 1,
        strict: true,
        diagnostics: [{ code: 'BUILD-610', severity: 'error', page: 'home', file: '/a/app.tsx', line: 3, column: 4, message: 'BUILD-610 /a/app.tsx:3:4: bad props' }],
      }),
    );
    expect(readDiagnosticsJson(file, Date.now() - 5000)).toEqual([
      { layer: 'build', code: 'BUILD-610', severity: 'error', file: '/a/app.tsx', line: 3, column: 4, message: 'bad props' },
    ]);
    expect(readDiagnosticsJson(file, Date.now() + 60_000)).toBeNull();
    expect(readDiagnosticsJson(path.join(dir, 'none.json'), 0)).toBeNull();
    expect(parseBuildConfig(`import { build } from '@getforma/build';\nawait build({ outputDir: 'out', diagnosticsJson: '../diag.json' });`, 'b.ts')).toMatchObject({
      outputDir: 'out',
      diagnosticsJson: '../diag.json',
    });
  });
});

describe('dist level (CLI-007)', () => {
  it('flags minimal after npm run build: browser routes for pages build.ts declares SSR', () => {
    expect(browserRoutesForSsrPages(BROWSER_MANIFEST, minimalConfig())).toEqual([
      { route: '/', page: 'home' },
      { route: '/about', page: 'about' },
    ]);
    expect(browserRoutesForSsrPages(SSR_MANIFEST, minimalConfig())).toEqual([]);
  });

  it("never flags the dashboard's declared browser '/'", () => {
    const config = parseBuildConfig(DASHBOARD_BUILD_TS, path.join(ROOT, 'admin', 'build.ts'));
    expect(browserRoutesForSsrPages({ routes: { '/': { mode: 'browser' } }, aliases: {} }, config)).toEqual([]);
  });

  it('states the dist mode', () => {
    expect(distMode(SSR_MANIFEST)).toBe('ssr');
    expect(distMode(BROWSER_MANIFEST)).toBe('browser');
    expect(distMode({ routes: { '/': { mode: 'ssr' }, '/x': { mode: 'browser' } }, aliases: {} })).toBe('mixed');
    expect(distMode(null)).toBe('absent');
  });
});

describe('cargo level', () => {
  it('turns rustc errors into layer rust findings with rustc\'s code, and finds the binary', () => {
    const stdout = [subJson(C.CARGO_ARTIFACT_JSON(false)), subJson(C.CARGO_RUSTC_ERROR_JSON), C.CARGO_ABORTING_JSON].join('\n');
    const r = parseCargo(stdout, 'error: could not compile `s02-minimal`', 101, ROOT, 's02-minimal');
    expect(r.findings).toEqual([
      { layer: 'rust', code: 'VERIFY-002', severity: 'error', file: path.join(ROOT, 'src', 'main.rs'), line: 140, column: 50, message: 'E0308 mismatched types' },
    ]);
    expect(r.environment).toBeNull();
    const ok = parseCargo(subJson(C.CARGO_ARTIFACT_JSON(true)), '', 0, ROOT, 's02-minimal');
    expect(ok).toMatchObject({ executable: `${ROOT}/target/debug/s02-minimal`, findings: [], rebuilt: 0 });
  });

  it('gives CLI-011 for an out-of-date Cargo.lock and CLI-010 for a sandbox E403', () => {
    expect(parseCargo('', sub(C.CARGO_LOCK_STDERR), 101, ROOT).environment?.code).toBe('CLI-011');
    const net = parseCargo('', sub(C.CARGO_E403_STDERR), 101, ROOT);
    expect(net.environment?.code).toBe('CLI-010');
    expect(net.environment?.message).toContain('E403');
    expect(parseCargo('', 'error: something else broke', 101, ROOT).findings.map((d) => d.code)).toEqual(['VERIFY-002']);
  });

  it("a failing build.rs whose output says 'Permission denied' is the code's failure, not CLI-010", () => {
    const stderr = [
      '   Compiling app v0.1.0 (/work/app)',
      'error: failed to run custom build command for `app v0.1.0 (/work/app)`',
      '',
      'Caused by:',
      '  process didn\'t exit successfully: `/work/app/target/debug/build/app-1/build-script-build` (exit status: 101)',
      "  --- stderr",
      "  thread 'main' panicked at build.rs:3:5:",
      '  could not open assets/x: Permission denied (os error 13)',
    ].join('\n');
    const r = parseCargo('', stderr, 101, ROOT);
    expect(r.environment).toBeNull();
    expect(r.findings).toMatchObject([{ code: 'VERIFY-002', message: 'error: failed to run custom build command for `app v0.1.0 (/work/app)`' }]);
    // A bare permission failure of cargo itself is still the environment's.
    expect(parseCargo('', 'error: failed to open: /work/app/target/debug/.cargo-lock\n\nCaused by:\n  Permission denied (os error 13)', 101, ROOT).environment?.code).toBe('CLI-010');
  });

  it('cargo ended by a signal is reported as stopped, never as success or as its last stderr line', () => {
    const stdout = subJson(C.CARGO_ARTIFACT_JSON(true));
    const r = parseCargo(stdout, '   Compiling app-minimal v0.1.0 (.)', null, ROOT, 's02-minimal', 'SIGTERM');
    expect(r.executable).toBeNull();
    expect(r.environment).toBeNull();
    expect(r.findings).toEqual([
      { layer: 'rust', code: 'VERIFY-002', severity: 'error', file: '', line: 0, column: 0, message: 'cargo build was stopped by SIGTERM before it finished; it reported no Rust error' },
    ]);
  });

  it('always runs cargo build --locked --message-format=json, and reads the crate name', () => {
    expect(CARGO_ARGS).toEqual(['build', '--locked', '--message-format=json']);
    expect(crateName('[package]\nname = "s02-minimal"\nversion = "0.1.0"\n\n[dependencies]\nname = "x"\n')).toBe('s02-minimal');
    expect(crateName('[workspace]\nmembers = []\n')).toBeNull();
  });
});

describe('server level', () => {
  it('GETs parameterless routes, skips layout owners, and sends the navigation Accept only where a route has navigation', () => {
    expect(probeRoutes(NATIVE_ROUTER_MANIFEST)).toEqual([
      { route: '/', navigation: true },
      { route: '/about', navigation: true },
    ]);
    expect(probeRoutes(SSR_MANIFEST)).toEqual([
      { route: '/', navigation: false },
      { route: '/about', navigation: false },
    ]);
  });

  it('requests only local paths on the server origin: //host, /\\host, a scheme and control characters are refused', () => {
    const base = 'http://127.0.0.1:50804';
    for (const r of ['/', '/about', '/a/b?x=1', '/%2F%2Fexample.com']) {
      expect(isLocalRoute(r)).toBe(true);
      expect(probeUrl(base, r)?.origin).toBe(base);
    }
    for (const r of ['//example.com/x', '/\\example.com', '\\\\example.com', 'http://example.com', 'https://example.com/', '/\t/example.com', '/\n/example.com', 'about', '']) {
      expect(isLocalRoute(r)).toBe(false);
      expect(probeUrl(base, r)).toBeNull();
    }
    const manifest = { routes: { '/': {}, '//example.com/x': {}, '/\\example.com': {}, 'http://example.com': {} } } as unknown as Manifest;
    expect(probeRoutes(manifest)).toEqual([{ route: '/', navigation: false }]);
  });

  it('probes a manifest with hostile routes without one request leaving 127.0.0.1, each refused route a finding', async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url ?? '');
      res.writeHead(200).end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const realFetch = globalThis.fetch;
    const fetched: string[] = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      fetched.push(String(input instanceof Request ? input.url : input));
      return realFetch(input, init);
    });
    try {
      const manifest = {
        routes: { '/': {}, '//example.com/x': {}, '/\\example.com': {}, 'http://example.com': {}, '/\t/example.com': {}, '/users/{id}': {} },
      } as unknown as Manifest;
      const r = await probePages(base, manifest, { remainingMs: () => 10_000 });
      expect(r.pages).toBe(1);
      expect(seen).toEqual(['/']);
      expect(fetched.map((u) => new URL(u).hostname)).toEqual(['127.0.0.1']);
      expect(r.findings.map((d) => `${d.code} ${d.route}`)).toEqual([
        'VERIFY-004 //example.com/x',
        'VERIFY-004 /\\example.com',
        'VERIFY-004 http://example.com',
        'VERIFY-004 /\t/example.com',
      ]);
      expect(r.findings.every((d) => d.severity === 'error' && d.message.includes('no request'))).toBe(true);
    } finally {
      spy.mockRestore();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('accepts only loopback listeners (else CLI-008) and sets the port, host and check switch', () => {
    for (const a of ['127.0.0.1:50804', '127.4.0.9:1', '[::1]:3000', 'localhost:80']) expect(isLoopback(a)).toBe(true);
    for (const a of ['0.0.0.0:3000', '[::]:3000', '192.168.1.4:3000', '10.0.0.1:80']) expect(isLoopback(a)).toBe(false);
    expect(serveEnv({ A: '1', FORMA_PORT: '3000' })).toMatchObject({ A: '1', FORMA_PORT: '0', FORMA_HOST: '127.0.0.1', FORMA_CLI_CHECK: '1' });
  });
});

describe('exec helpers', () => {
  it('finds npm through npm_execpath (npx swapped for npm), else beside node, never a shell', () => {
    const has = (set: string[]) => (p: string) => set.includes(p);
    expect(npmCliPath({ npm_execpath: '/n/lib/npm/bin/npm-cli.js' }, '/n/bin/node', 'linux', has(['/n/lib/npm/bin/npm-cli.js']))).toBe('/n/lib/npm/bin/npm-cli.js');
    expect(npmCliPath({ npm_execpath: '/n/lib/npm/bin/npx-cli.js' }, '/n/bin/node', 'linux', has(['/n/lib/npm/bin/npm-cli.js']))).toBe('/n/lib/npm/bin/npm-cli.js');
    expect(npmCliPath({}, '/n/bin/node', 'linux', has(['/n/lib/node_modules/npm/bin/npm-cli.js']))).toBe('/n/lib/node_modules/npm/bin/npm-cli.js');
    expect(npmCliPath({ npm_execpath: '/usr/bin/npm' }, 'C:\\node\\node.exe', 'win32', has(['C:\\node\\node_modules\\npm\\bin\\npm-cli.js']))).toBe(
      'C:\\node\\node_modules\\npm\\bin\\npm-cli.js',
    );
    expect(npmCliPath({}, '/n/bin/node', 'linux', has([]))).toBeNull();
  });

  it('kills a Windows tree with taskkill /T /F and reads tasklist; POSIX reads ps', () => {
    const calls: Array<[string, string[]]> = [];
    killTree(4242, 'SIGTERM', 'win32', (cmd, args) => {
      calls.push([cmd, args]);
      return { stdout: '', status: 0 };
    });
    expect(calls).toEqual([['taskkill', ['/PID', '4242', '/T', '/F']]]);
    expect(taskkillArgs(7)).toEqual(['/PID', '7', '/T', '/F']);
    const tasklist = () => ({ stdout: '"cargo.exe","4242","Console","1","10,000 K"\r\n', status: 0 });
    expect(processCommand(4242, 'win32', tasklist)).toBe('cargo.exe');
    expect(processCommand(4243, 'win32', tasklist)).toBeNull();
    expect(processCommand(4242, 'linux', () => ({ stdout: '/usr/bin/cargo build --locked\n', status: 0 }))).toBe('/usr/bin/cargo build --locked');
    expect(sameCommand('cargo', 'cargo.exe')).toBe(true);
    expect(sameCommand('/app/target/debug/s02-minimal', '/app/target/debug/s02-minimal')).toBe(true);
    expect(sameCommand('cargo', '/bin/zsh')).toBe(false);
    expect(sameCommand('cargo', null)).toBe(false);
  });

  it('reads a start time from ps lstart (C locale, UTC) or PowerShell, and a different start time is another process', () => {
    const calls: Array<[string, string[], Record<string, unknown>]> = [];
    const ps = (cmd: string, args: string[], opts: Record<string, unknown>) => {
      calls.push([cmd, args, opts]);
      return { stdout: 'Thu Dec  3 10:00:05 2026    \n', status: 0 };
    };
    expect(processStartTime(4242, 'darwin', ps)).toBe(Date.UTC(2026, 11, 3, 10, 0, 5));
    expect(processStartTime(4242, 'linux', ps)).toBe(Date.UTC(2026, 11, 3, 10, 0, 5));
    expect(calls[0][0]).toBe('ps');
    expect(calls[0][1]).toEqual(['-o', 'lstart=', '-p', '4242']);
    expect(calls[0][2].env).toMatchObject({ LC_ALL: 'C', TZ: 'UTC' });
    expect(processStartTime(4242, 'linux', () => ({ stdout: '', status: 1 }))).toBeNull();
    const pwsh = () => ({ stdout: '2026-12-03T10:00:05.1234567Z\r\n', status: 0 });
    expect(processStartTime(4242, 'win32', pwsh)).toBe(Date.UTC(2026, 11, 3, 10, 0, 5, 123));

    const t = Date.UTC(2026, 11, 3, 10, 0, 5);
    expect(sameStart(t, t)).toBe(true);
    expect(sameStart(t + 900, t)).toBe(true);
    expect(sameStart(t - 3_600_000, t)).toBe(false);
    expect(sameStart(t, null)).toBe(false);
    expect(sameStart(undefined, null)).toBe(true);

    const live = (cmd: string) => (cmd === 'ps' ? { stdout: 'x', status: 0 } : { stdout: '', status: 1 });
    const runner = (cmd: string, args: string[]) =>
      args[1] === 'lstart=' ? { stdout: 'Thu Dec  3 10:00:05 2026\n', status: 0 } : { stdout: '/usr/bin/cargo build\n', status: live(cmd).status };
    expect(sameProcess(4242, { command: 'cargo', started: t }, 'linux', runner)).toBe(true);
    expect(sameProcess(4242, { command: 'cargo', started: t - 3_600_000 }, 'linux', runner)).toBe(false);
    expect(sameProcess(4242, { command: 'node', started: t }, 'linux', runner)).toBe(false);
  });

  it('CLI-013 refuses a second verify in the same app with exit 3', () => {
    expect(CODES['CLI-013']).toEqual({
      meaning: 'Another forma verify is using this app or its Cargo target directory',
      exit: 3,
      next: 'Wait for its pid; if none runs, delete target/forma-cli/verify.pid (or .lock)',
    });
  });

  it('reads FORMA_CLI_NO_EXEC', () => {
    expect(execDisabled({ FORMA_CLI_NO_EXEC: '1' })).toBe(true);
    expect(execDisabled({ FORMA_CLI_NO_EXEC: 'yes' })).toBe(true);
    for (const v of [undefined, '', '0', 'false']) expect(execDisabled({ FORMA_CLI_NO_EXEC: v })).toBe(false);
  });

  it('notices an input that changed while verify ran', () => {
    const dir = tempDir();
    write(path.join(dir, 'src', 'main.rs'), 'fn main() {}');
    write(path.join(dir, 'target', 'debug', 'x'), 'bin');
    const before = snapshotInputs(dir);
    expect([...before.keys()]).toEqual([path.join(dir, 'src', 'main.rs')]);
    write(path.join(dir, 'target', 'debug', 'y'), 'bin');
    expect(inputsChanged(before, snapshotInputs(dir))).toBe(false);
    write(path.join(dir, 'src', 'lib.rs'), '');
    expect(inputsChanged(before, snapshotInputs(dir))).toBe(true);
  });
});

describe('forma verify, the command', () => {
  it('executes (as only new also does), and has no MCP tool', () => {
    const verify = findCommand('verify')!;
    expect(verify.caps).toEqual({ writes: true, execs: true });
    expect(verify.mcpTool).toBeUndefined();
    expect(verify.positional).toBe('level');
    expect(COMMANDS.filter((c) => c.caps.execs).map((c) => c.name)).toEqual(['verify', 'new', 'catalog']);
    expect(commandTableProblems(COMMANDS)).toEqual([]);
  });

  it('refuses with CLI-005 under FORMA_CLI_NO_EXEC=1, before looking for an app', async () => {
    let out = '';
    let err = '';
    const io = { stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } };
    const exit = await run(['verify', 'full', '--json'], { cwd: tempDir(), env: { FORMA_CLI_NO_EXEC: '1' }, reexec: false, ...io });
    expect(exit).toBe(2);
    expect(JSON.parse(out)).toMatchObject({ schema: 'forma-refusal/1', ok: false, code: 'CLI-005', next: ['forma check (static; it runs nothing)'] });
    const textExit = await run(['verify', 'build'], { cwd: tempDir(), env: { FORMA_CLI_NO_EXEC: '1' }, reexec: false, ...io });
    expect(textExit).toBe(2);
    expect(err).toContain('forma: CLI-005 Execution disabled');
  });

  it('refuses an unknown level and takes --timeout in seconds', async () => {
    let err = '';
    const io = { stdout: { write: () => true }, stderr: { write: (s: string) => (err += s) } };
    expect(await run(['verify', 'fast'], { cwd: tempDir(), env: { FORMA_CLI_NO_EXEC: '1' }, reexec: false, ...io })).toBe(2);
    expect(err).toContain('invalid level');
    expect(findCommand('verify')!.input.safeParse({ level: 'full', timeout: 60 }).success).toBe(true);
    expect(findCommand('verify')!.input.safeParse({ level: 'full', timeout: 0 }).success).toBe(false);
  });

  it('answers forma-verify/1 with done and next first, BIND locations rendered, and exit 2 on errors', () => {
    const raw: RawVerifyDiagnostic[] = [
      {
        layer: 'bind',
        code: 'BIND-201',
        severity: 'warning',
        file: path.join(ROOT, 'src', 'main.rs'),
        line: 22,
        column: 5,
        message: 'extra Rust field is ignored and never encoded',
        route: '/',
        prop_path: 'extra',
        ts: null,
        rust: { file: path.join(ROOT, 'src', 'main.rs'), line: 22, col: 5 },
      },
      {
        layer: 'bind',
        code: 'BIND-101',
        severity: 'error',
        file: path.join(ROOT, 'admin', 'src', 'home', 'app.tsx'),
        line: 4,
        column: 39,
        message: `TypeScript declares "label" in ${ROOT}/admin/src/home/app.tsx\u202e`,
        route: '/',
        prop_path: 'label',
        ts: { file: path.join(ROOT, 'admin', 'src', 'home', 'app.tsx'), line: 4, col: 39 },
        rust: { file: path.join(ROOT, 'src', 'main.rs'), line: 20, col: 8 },
      },
    ];
    const data = renderVerify({
      level: 'full',
      done: false,
      next: ['Fix each finding at its file:line, then run forma verify full again'],
      dist_mode: 'ssr',
      stale: false,
      versions: { cli: '3.2.1', core: '3.2.0', build: '3.2.0' },
      steps: { build: 'ok', dist: 'ok', cargo: 'ok', bind: 'failed', pages: 'skipped' },
      info: [],
      diagnostics: raw,
      ctx: { root: ROOT },
      catalogue: (code) => VERIFY_CATALOGUE[code] ?? (code === 'BIND-101' ? { title: 'TypeScript field missing from Rust', why: 'w', fix: 'f' } : null),
    });
    expect(Object.keys(data).slice(0, 3)).toEqual(['done', 'next', 'schema']);
    expect(data.schema).toBe('forma-verify/1');
    expect(data.ok).toBe(false);
    expect(data.diagnostics[0]).toMatchObject({
      code: 'BIND-101',
      file: 'admin/src/home/app.tsx',
      route: '/',
      prop_path: 'label',
      ts: { file: 'admin/src/home/app.tsx', line: 4, col: 39 },
      rust: { file: 'src/main.rs', line: 20, col: 8 },
      message: 'TypeScript declares "label" in admin/src/home/app.tsx',
    });
    expect(data.diagnostics[1]).toMatchObject({ code: 'BIND-201', severity: 'warning' });
    expect(toJson(data)).not.toContain(ROOT);
    const text = verifyText(data);
    expect(text).toContain('admin/src/home/app.tsx:4:39 BIND-101 TypeScript field missing from Rust');
    expect(text).toContain('  ts: admin/src/home/app.tsx:4:39  rust: src/main.rs:20:8');
    expect(text).toContain('done: no');
    expect(exitFor(data, raw)).toBe(2);
    expect(exitFor({ ...data, ok: true }, [raw[0]])).toBe(0);
    expect(exitFor(data, [{ ...raw[1], code: 'CLI-010' }])).toBe(3);
  });
});

describe('verify review round 2 (FX-242)', () => {
  // The identity lines below are POSIX-shaped, so they are judged as 'linux' on every host.
  it('fails closed: a live owner whose identity cannot be read is alive; dead only when its pid is gone or its identity differs', () => {
    // process.ppid is alive and is not this process.
    const owner = { owner: process.ppid, ownerCommand: 'node', ownerStarted: 1_700_000_000_000 };
    const unreadable = () => ({ command: null, started: null });
    expect(ownerAlive(owner, process.pid, 'linux', unreadable)).toBe(true);
    // The command reads, the start time does not: still alive.
    expect(ownerAlive(owner, process.pid, 'linux', () => ({ command: '/usr/bin/node x.js', started: null }))).toBe(true);
    // Read and different: dead (the pid was reused).
    expect(ownerAlive(owner, process.pid, 'linux', () => ({ command: '/bin/zsh', started: null }))).toBe(false);
    expect(ownerAlive(owner, process.pid, 'linux', () => ({ command: 'node', started: owner.ownerStarted - 3_600_000 }))).toBe(false);
    expect(ownerAlive(owner, process.pid, 'linux', () => ({ command: 'node', started: owner.ownerStarted + 1_000 }))).toBe(true);
    // A pid that is not alive is dead whatever is read.
    expect(ownerAlive({ ...owner, owner: 2 ** 22 + 12345 }, process.pid, 'linux', unreadable)).toBe(false);
  });

  it('CLI-013 next line names the pid and a way out for a reused pid', () => {
    expect(VERIFY_NEXT.busy(4242)).toBe(
      'Wait for forma verify (pid 4242) to finish, then run forma verify again. If no forma verify is running (a reboot can reuse the pid), delete target/forma-cli/verify.pid and run forma verify again.',
    );
    expect(VERIFY_NEXT.busy(4242, 'target/forma-cli/verify.pid.lock')).toMatch(/delete target\/forma-cli\/verify\.pid\.lock and run forma verify again\.$/);
  });

  it('reads a Linux identity from /proc without ps: cmdline, and field 22 of stat plus btime', () => {
    const proc = tempDir();
    write(path.join(proc, 'stat'), 'cpu  1 2 3\nbtime 1765000000\nprocesses 99\n');
    // A command field with spaces and parentheses; field 22 (starttime) is 12345 ticks.
    const fields = ['S', '1', '4242', '4242', '0', '-1', '4194560', '100', '0', '0', '0', '5', '2', '0', '0', '20', '0', '1', '0', '12345', '100000'];
    write(path.join(proc, '4242', 'stat'), `4242 (my (odd) node) ${fields.join(' ')}\n`);
    write(path.join(proc, '4242', 'cmdline'), '/usr/bin/cargo\0build\0--locked\0');
    expect(procCommand(4242, proc)).toBe('/usr/bin/cargo build --locked');
    expect(procStartTime(4242, proc)).toBe(1_765_000_000_000 + 123_450);
    const noPs = () => ({ stdout: '', status: null as unknown as number });
    expect(readIdentity(4242, 'linux', noPs, proc)).toEqual({ command: '/usr/bin/cargo build --locked', started: 1_765_000_123_450 });
    // No such pid in /proc and no ps: unreadable.
    expect(readIdentity(4243, 'linux', noPs, proc)).toEqual({ command: null, started: null });
  });

  it.skipIf(process.platform !== 'linux')('on Linux the default reader needs no ps: it reads this process through /proc', () => {
    const id = readIdentity(process.pid, 'linux', () => ({ stdout: '', status: 1 }), '/proc');
    expect(id.command).toContain(path.basename(process.execPath));
    expect(Math.abs(id.started! - (Date.now() - process.uptime() * 1000))).toBeLessThan(3_000);
  });

  it('writePidfile retries a busy rename (Windows EPERM) for at most about 200 ms, then keeps the old file and does not throw', () => {
    const dir = tempDir();
    const file = path.join(dir, 'verify.pid');
    const old: PidFile = { schema: 'forma-cli-pids/1', owner: 1, ownerCommand: 'node', groups: [] };
    writePidfile(file, old);
    const eperm = () => Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    let calls = 0;
    const waits: number[] = [];
    expect(
      writePidfile(
        file,
        { ...old, owner: 2 },
        () => {
          calls++;
          throw eperm();
        },
        (ms) => waits.push(ms),
      ),
    ).toBe(false);
    // Counted, not timed: RENAME_RETRIES attempts with a wait between each, at most about 200 ms of waiting in all.
    expect(calls).toBe(RENAME_RETRIES);
    expect(calls).toBeGreaterThan(1);
    expect(waits).toEqual(Array(RENAME_RETRIES - 1).fill(RENAME_RETRY_MS));
    expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(200);
    expect(readPidfile(file)?.owner).toBe(1);
    let n = 0;
    expect(writePidfile(file, { ...old, owner: 3 }, (from, to) => {
      if (n++ < 2) throw eperm();
      renameSync(from, to);
    })).toBe(true);
    expect(n).toBe(3);
    expect(readPidfile(file)?.owner).toBe(3);
  });

  it('CLI-014: a build step ended by a signal verify did not send is exit 3; one verify forwarded is not CLI-014', () => {
    expect(CODES['CLI-014']).toEqual({
      meaning: 'A build step was stopped by a signal verify did not send (out of memory or killed)',
      exit: 3,
      next: 'Free memory or stop other builds, then run forma verify full again',
    });
    expect(stoppedFromOutside({ signal: 'SIGKILL' }, { abortedBy: null })).toBe(true);
    expect(stoppedFromOutside({ signal: 'SIGTERM' }, { abortedBy: 'SIGTERM' })).toBe(false);
    expect(stoppedFromOutside({ signal: null }, { abortedBy: null })).toBe(false);
    const raw: RawVerifyDiagnostic[] = [
      { layer: 'rust', code: 'CLI-014', severity: 'error', file: '', line: 0, column: 0, message: 'cargo build was stopped by SIGKILL, a signal verify did not send (out of memory or killed)' },
    ];
    const data = renderVerify({
      level: 'full',
      done: false,
      next: [VERIFY_NEXT.signalled],
      dist_mode: 'ssr',
      stale: false,
      versions: { cli: '3.2.1', core: '3.2.0', build: '3.2.0' },
      steps: { build: 'ok', dist: 'ok', cargo: 'failed' },
      info: [],
      diagnostics: raw,
      ctx: { root: ROOT },
      catalogue: (code) => VERIFY_CATALOGUE[code] ?? null,
    });
    expect(exitFor(data, raw)).toBe(3);
    expect(data.diagnostics[0].message).toContain('SIGKILL');
  });

  it('live() gating: after a forwarded signal no further level starts', async () => {
    const calls: string[] = [];
    let aborted = false;
    const levels = (abortAfter: string): Levels => {
      const mark = (name: string) => {
        calls.push(name);
        if (name === abortAfter) aborted = true;
      };
      return {
        build: async () => (mark('build'), true),
        dist: () => (mark('dist'), true),
        tsOnly: () => mark('tsOnly'),
        cargo: async () => (mark('cargo'), '/bin/app'),
        serve: async () => (mark('serve'), true),
      };
    };
    const live = () => !aborted;
    expect(await runLevels('full', false, live, levels('none'))).toBe(true);
    expect(calls).toEqual(['build', 'dist', 'cargo', 'serve']);
    for (const [at, ran] of [
      ['build', ['build']],
      ['dist', ['build', 'dist']],
      ['cargo', ['build', 'dist', 'cargo']],
    ] as const) {
      calls.length = 0;
      aborted = false;
      expect(await runLevels('full', false, live, levels(at))).toBe(false);
      expect(calls).toEqual(ran);
    }
    calls.length = 0;
    aborted = false;
    expect(await runLevels('full', true, live, levels('build'))).toBe(false);
    expect(calls).toEqual(['build']);
    calls.length = 0;
    aborted = false;
    expect(await runLevels('build', false, live, levels('none'))).toBe(false);
    expect(calls).toEqual(['build']);
  });

  it('parses the listen line strictly: http, no userinfo, hostname 127.0.0.1, localhost or [::1]; the origin is the probe base', () => {
    expect(listenOrigin('http://127.0.0.1:50804')).toBe('http://127.0.0.1:50804');
    expect(listenOrigin('http://[::1]:3000/')).toBe('http://[::1]:3000');
    expect(listenOrigin('http://localhost:80')).toBe('http://localhost');
    for (const text of [
      'http://[::1]@example.com/',
      'http://[::1]:80@example.com',
      'http://127.0.0.1:80@example.com',
      'http://user:pw@127.0.0.1:5000',
      'https://127.0.0.1:5000',
      'http://0.0.0.0:3000',
      'http://[::1]x.example.com:80',
      'http://127.0.0.1.example.com:80',
    ]) {
      expect(listenOrigin(text)).toBeNull();
    }
  });

  it.skipIf(process.platform === 'win32')('"FORMA_LISTENING http://[::1]@example.com/" gives CLI-008, and no request is made', async () => {
    const dir = tempDir();
    const exe = path.join(dir, 'server.mjs');
    write(exe, `#!${process.execPath}\nconsole.log('FORMA_LISTENING http://[::1]@example.com/');\nsetInterval(() => {}, 1000);\n`);
    chmodSync(exe, 0o755);
    const s = new ProcessSession({ pidfile: path.join(dir, 'verify.pid'), deadline: Date.now() + 20_000, watchdog: false, forwardSignals: false });
    await s.start();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const r = await serveAndProbe(s, exe, dir, process.env, { routes: { '/': {} } } as unknown as Manifest);
      expect(r.findings.map((d) => d.code)).toEqual(['CLI-008']);
      expect(r.loopback).toBe(false);
      expect(r.pages).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      await s.close();
    }
  });

  it('on Windows a forwarded signal exits with 128 + the signal number instead of signalling itself', async () => {
    const dir = tempDir();
    const s = new ProcessSession({ pidfile: path.join(dir, 'verify.pid'), deadline: Date.now() + 5_000, platform: 'win32', watchdog: false, forwardSignals: false });
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const kill = vi.spyOn(process, 'kill');
    try {
      await s.abort('SIGHUP');
      expect(exit).toHaveBeenCalledWith(128 + 1);
      expect(kill.mock.calls.some(([pid]) => pid === process.pid)).toBe(false);
    } finally {
      exit.mockRestore();
      kill.mockRestore();
    }
    const t = new ProcessSession({ pidfile: path.join(dir, 'other.pid'), deadline: Date.now() + 5_000, platform: 'win32', watchdog: false, forwardSignals: false });
    const exit2 = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      await t.abort('SIGINT');
      expect(exit2).toHaveBeenCalledWith(128 + 2);
    } finally {
      exit2.mockRestore();
    }
  });
});

describe('verify review round 3 (FX-242)', () => {
  /** A fake /proc: one pid's stat and cmdline, btime and boot_id. */
  const fakeProc = (btime: number, bootId: string | null, ticks = 12345) => {
    const proc = tempDir();
    write(path.join(proc, 'stat'), `cpu  1 2 3\nbtime ${btime}\nprocesses 99\n`);
    if (bootId !== null) write(path.join(proc, 'sys', 'kernel', 'random', 'boot_id'), `${bootId}\n`);
    const fields = ['S', '1', '4242', '4242', '0', '-1', '4194560', '100', '0', '0', '0', '5', '2', '0', '0', '20', '0', '1', '0', String(ticks), '100000'];
    write(path.join(proc, '4242', 'stat'), `4242 (my (odd) node) ${fields.join(' ')}\n`);
    write(path.join(proc, '4242', 'cmdline'), '/usr/bin/cargo\0build\0--locked\0');
    return proc;
  };
  const noPs = () => ({ stdout: '', status: 1 });

  it('a Linux identity is the raw start ticks plus the boot id, so a stepped clock (btime moves) does not change it', () => {
    const before = readIdentity(4242, 'linux', noPs, fakeProc(1_765_000_000, 'b0b0-1'));
    expect(procStartTicks(4242, fakeProc(1_765_000_000, 'b0b0-1'))).toBe(12345);
    expect(procBootId(fakeProc(1, 'b0b0-1'))).toBe('b0b0-1');
    expect(before).toEqual({ command: '/usr/bin/cargo build --locked', started: 1_765_000_123_450, ticks: 12345, boot: 'b0b0-1' });
    // The wall clock was stepped by an hour: btime moved, the ticks and the boot did not.
    const stepped = readIdentity(4242, 'linux', noPs, fakeProc(1_765_003_600, 'b0b0-1'));
    expect(stepped.started! - before.started!).toBe(3_600_000);
    const recorded = { command: '/usr/bin/cargo', started: before.started!, ticks: before.ticks, boot: before.boot };
    expect(compareStart(recorded, stepped)).toBe('same');
    expect(sameIdentity(recorded, stepped, 'linux')).toBe(true);
    const owner = { owner: process.ppid, ownerCommand: '/usr/bin/cargo', ownerStarted: before.started!, ownerTicks: before.ticks, ownerBoot: before.boot };
    expect(ownerAlive(owner, process.pid, 'linux', () => stepped)).toBe(true);
    // Another start (ticks) or another boot is another process, whatever the wall time says.
    const other = readIdentity(4242, 'linux', noPs, fakeProc(1_765_000_000, 'b0b0-1', 12346));
    expect(compareStart(recorded, other)).toBe('differs');
    expect(ownerAlive(owner, process.pid, 'linux', () => other)).toBe(false);
    const rebooted = readIdentity(4242, 'linux', noPs, fakeProc(1_765_000_000, 'b0b0-2'));
    expect(rebooted.started).toBe(before.started);
    expect(compareStart(recorded, rebooted)).toBe('differs');
    expect(sameIdentity(recorded, rebooted, 'linux')).toBe(false);
    // No boot id: no ticks either, and the wall time is compared.
    expect(readIdentity(4242, 'linux', noPs, fakeProc(1_765_000_000, null))).toEqual({ command: '/usr/bin/cargo build --locked', started: 1_765_000_123_450 });
    // A record without ticks compares wall times; unreadable is unknown.
    expect(compareStart({ started: 1_000_000 }, { command: 'x', started: 1_000_500 })).toBe('same');
    expect(compareStart({ started: 1_000_000 }, { command: 'x', started: null })).toBe('unknown');
    expect(compareStart({}, { command: 'x', started: null })).toBe('same');
  });

  it.skipIf(process.platform !== 'linux')('on Linux this process reads with ticks and the boot id', () => {
    const id = readIdentity(process.pid);
    expect(id.ticks).toBeTypeOf('number');
    expect(id.boot).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("sameCommand compares argv[0]'s basename exactly (without .exe), not a substring", () => {
    // POSIX command lines are judged as 'linux' on every host (on win32 the whole line is the image name).
    expect(sameCommand('node', '/usr/bin/node /x/cli.js', 'linux')).toBe(true);
    expect(sameCommand('/opt/n/bin/node', 'node /x/cli.js', 'linux')).toBe(true);
    expect(sameCommand('node', '/usr/bin/nodemon app.js', 'linux')).toBe(false);
    expect(sameCommand('node', '/usr/bin/python3 /srv/node', 'linux')).toBe(false);
    expect(sameCommand('node', '/opt/node-app/bin/server --port 1', 'linux')).toBe(false);
    expect(sameCommand('cargo', '/home/u/.cargo/bin/cargo-watch', 'linux')).toBe(false);
    expect(sameCommand('cargo', '/home/u/.cargo/bin/cargo build --locked', 'linux')).toBe(true);
    // A recorded path with a space in a directory still matches the line it starts.
    expect(sameCommand('/Users/A B/.nvm/bin/node', '/Users/A B/.nvm/bin/node /x/parent.mjs', 'linux')).toBe(true);
    // Windows: tasklist's image name is argv[0]; .exe dropped, case folded.
    expect(sameCommand('C:\\Program Files\\nodejs\\node.exe', 'Node.EXE', 'win32')).toBe(true);
    expect(sameCommand('cargo', 'cargo-watch.exe', 'win32')).toBe(false);
    expect(sameCommand('node', 'My node.exe', 'win32')).toBe(false);
  });

  it('D51: cargo failing because rustc or the linker was killed by a signal is CLI-014 naming the signal, not VERIFY-002', () => {
    // Recorded from an out-of-memory kill of rustc: cargo exits 101 and prints this.
    const oom = [
      '   Compiling app-minimal v0.1.0 (/work/app)',
      'error: could not compile `app-minimal` (bin "app-minimal")',
      '',
      'Caused by:',
      '  process didn\'t exit successfully: `/home/u/.rustup/toolchains/stable-x86_64-unknown-linux-gnu/bin/rustc --crate-name app_minimal --edition=2021 src/main.rs` (signal: 9, SIGKILL: kill)',
    ].join('\n');
    expect(childSignal(oom)).toBe('SIGKILL');
    const r = parseCargo('', oom, 101, ROOT, 'app-minimal', null);
    expect(r.environment?.code).toBe('CLI-014');
    expect(r.environment?.message).toContain('SIGKILL');
    expect(r.findings).toEqual([]);
    expect(r.executable).toBeNull();
    // The linker killed: rustc's error comes as a compiler-message in the JSON stdout.
    const linker = JSON.stringify({ reason: 'compiler-message', message: { level: 'error', message: 'linking with `cc` failed: signal: 9 (SIGKILL)', spans: [] } });
    expect(childSignal(linker)).toBe('SIGKILL');
    const l = parseCargo(linker, 'error: could not compile `app-minimal` (bin "app-minimal") due to 1 previous error', 101, ROOT);
    expect(l.environment?.code).toBe('CLI-014');
    expect(l.findings.map((d) => d.code)).not.toContain('VERIFY-002');
    // A number alone is named from this platform's signal table.
    expect(childSignal('(signal: 15')).toBe('SIGTERM');
    // A plain compile error is still the code's.
    expect(parseCargo('', 'error: could not compile `x`', 101, ROOT).environment).toBeNull();
    expect(childSignal('error[E0308]: mismatched types')).toBeNull();
  });

  it('a listen line on localhost is probed on 127.0.0.1, then [::1], never through the resolver', async () => {
    const tried: string[] = [];
    const only = (ok: string) => async (host: string) => (tried.push(host), host === ok);
    expect(await loopbackBase('http://localhost:5000', only('127.0.0.1'))).toBe('http://127.0.0.1:5000');
    expect(tried).toEqual(['127.0.0.1']);
    tried.length = 0;
    expect(await loopbackBase('http://localhost:5000', only('::1'))).toBe('http://[::1]:5000');
    expect(tried).toEqual(['127.0.0.1', '::1']);
    tried.length = 0;
    expect(await loopbackBase('http://localhost', only('none'))).toBe('http://127.0.0.1');
    expect(tried).toEqual(['127.0.0.1', '::1']);
    // 127.0.0.1 and [::1] are used as they are, with no connect.
    tried.length = 0;
    expect(await loopbackBase('http://127.0.0.1:7', only('x'))).toBe('http://127.0.0.1:7');
    expect(await loopbackBase('http://[::1]:7', only('x'))).toBe('http://[::1]:7');
    expect(tried).toEqual([]);
    // A real server on 127.0.0.1: the default connect finds it.
    const server = createServer((_q, res) => res.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const port = (server.address() as AddressInfo).port;
      expect(await loopbackBase(`http://localhost:${port}`)).toBe(`http://127.0.0.1:${port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.skipIf(process.platform === 'win32')('"FORMA_LISTENING http://localhost:<port>" sends every GET to 127.0.0.1', async () => {
    const dir = tempDir();
    const exe = path.join(dir, 'server.mjs');
    write(
      exe,
      `#!${process.execPath}\nimport { createServer } from 'node:http';\nconst s = createServer((q, r) => r.end('ok'));\ns.listen(0, '127.0.0.1', () => console.log('FORMA_LISTENING http://localhost:' + s.address().port));\n`,
    );
    chmodSync(exe, 0o755);
    const s = new ProcessSession({ pidfile: path.join(dir, 'verify.pid'), deadline: Date.now() + 20_000, watchdog: false, forwardSignals: false });
    await s.start();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const r = await serveAndProbe(s, exe, dir, process.env, { routes: { '/': {} } } as unknown as Manifest);
      expect(r.loopback).toBe(true);
      expect(r.findings).toEqual([]);
      expect(r.pages).toBe(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(new URL(String(fetchSpy.mock.calls[0][0])).hostname).toBe('127.0.0.1');
    } finally {
      fetchSpy.mockRestore();
      await s.close();
    }
  });
});
