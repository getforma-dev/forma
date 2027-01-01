// The MCP door's binding (step 5.2, plan §10 A1): no tool takes a root; the
// app's compiler, esbuild and typescript are resolved once per session and
// reused by every call; the door never re-executes another CLI and refuses at
// startup with CLI-001 when its bin is not the app's installed CLI; and
// --docs-only serves explain and docs only, loading no compiler, TypeScript or
// app code (check and info stay listed and answer CLI-005).
//
// The loaders are wrapped in spies (vi.mock) so the resolutions are counted
// where they happen, not where the toolchain says they happen.

import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { checkCommand } from '../src/commands/check.js';
import { CODES } from '../src/core/codes.js';
import * as compilerModule from '../src/core/compiler.js';
import { COMMANDS } from '../src/core/commands.js';
import { CHECK_NEXT } from '../src/core/render.js';
import * as typesModule from '../src/core/types.js';
import { ownVersion } from '../src/core/versions.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { sessionToolchain } from '../src/core/toolchain.js';
import { assertOwnInstall, BIN_UNDER_ROOT, instructionsFor, serveStdio, shellLineFor, STRICT_SEMVER } from '../src/mcp.js';
import { FAKE_ESBUILD, installFakeToolchain, makeCheckApp } from './check-fixtures.js';
import { makeStack, tempDir, write } from './fixtures.js';
import { call, connect, textOf } from './mcp-client.js';

vi.mock('../src/core/compiler.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/core/compiler.js')>();
  return {
    ...real,
    loadCompiler: vi.fn(real.loadCompiler),
    loadEsbuild: vi.fn(real.loadEsbuild),
    compilerReportsReactiveReads: vi.fn(real.compilerReportsReactiveReads),
  };
});

vi.mock('../src/core/types.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/core/types.js')>();
  return { ...real, loadTypeScript: vi.fn(real.loadTypeScript) };
});

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const TSCONFIG = JSON.stringify({
  compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] },
  files: ['src/rows.ts'],
});
const ROWS = 'type Row = { id: number };\n\nexport function rows(): Row[] {\n  return [{ id: 1 }];\n}\n';

/**
 * The fake esbuild with esbuild's service semantics (D57): each build settles
 * after a delay that grows with the order it started in, and stop() abandons
 * every build still in flight, whose promise then never settles, as esbuild
 * 0.28's stop() does. A build after stop() runs again (the service restarts).
 */
const SERVICE_ESBUILD = `${FAKE_ESBUILD}
const settle = exports.build;
const inFlight = new Set();
let started = 0;
exports.build = (options) => new Promise((resolve, reject) => {
  const job = () => { inFlight.delete(job); settle(options).then(resolve, reject); };
  inFlight.add(job);
  setTimeout(() => { if (inFlight.has(job)) job(); }, 5 + 15 * started++);
});
exports.stop = () => { globalThis.__formaFakeStops = (globalThis.__formaFakeStops || 0) + 1; inFlight.clear(); };
`;

/** Rejects when `promise` has not settled within `ms`, so a hang fails instead of waiting for vitest. */
function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not settle within ${ms} ms`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const stops = () => (globalThis as { __formaFakeStops?: number }).__formaFakeStops ?? 0;

type Structured = { done: boolean; next: string[]; code?: string | null; [key: string]: unknown };
const sc = (r: { structuredContent?: unknown }) => r.structuredContent as Structured;

/** How often each loader resolved a package since the last reset. */
function resolutions(): Record<string, number> {
  return {
    compiler: vi.mocked(compilerModule.loadCompiler).mock.calls.length,
    esbuild: vi.mocked(compilerModule.loadEsbuild).mock.calls.length,
    reactiveReads: vi.mocked(compilerModule.compilerReportsReactiveReads).mock.calls.length,
    typescript: vi.mocked(typesModule.loadTypeScript).mock.calls.length,
  };
}

let shared: string;
/** A stack app with the fake compiler and esbuild, a copy of this package's typescript and a tsconfig. */
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-mcp-flags-')));
  app = makeCheckApp(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'admin', 'node_modules', 'typescript'), { recursive: true });
  write(path.join(app, 'admin', 'tsconfig.json'), TSCONFIG);
  write(path.join(app, 'admin', 'src', 'rows.ts'), ROWS);
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

beforeEach(() => {
  vi.clearAllMocks();
  typesModule.resetTypesSessions();
  delete (globalThis as { __formaFakeCalls?: unknown }).__formaFakeCalls;
  delete (globalThis as { __formaFakeStops?: unknown }).__formaFakeStops;
});

describe('mcp-flags: no root input anywhere (D53)', () => {
  it('no tool’s input schema names a root, a cwd, a directory or a path', async () => {
    const client = await connect(makeStack(tempDir()));
    for (const tool of (await client.listTools()).tools) {
      const props = Object.keys((tool.inputSchema.properties ?? {}) as Record<string, unknown>);
      for (const key of props) expect(key, tool.name).not.toMatch(/root|cwd|dir|path|project/i);
    }
  });

  it('forma mcp’s only flag is --docs-only', () => {
    const mcp = COMMANDS.find((c) => c.name === 'mcp');
    expect(Object.keys(mcp?.input.shape ?? {})).toEqual(['docsOnly']);
  });
});

describe('mcp-flags: one resolution per session', () => {
  it('five checks resolve the compiler, esbuild and typescript once, and every check runs all three layers', async () => {
    const client = await connect(app);
    for (let i = 0; i < 5; i++) {
      const result = await call(client, 'check');
      expect(result.isError, textOf(result)).toBeFalsy();
      expect(sc(result)).toMatchObject({ ok: true, total: 0, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } });
      expect(sc(result).next[0]).toBe(CHECK_NEXT.verifyFull);
    }
    // The 3.2 compiler has no analyzeReactiveReadsFrom; the session reads that
    // from the compiler it loaded, so no second lookup.
    expect(resolutions()).toEqual({ compiler: 1, esbuild: 1, reactiveReads: 0, typescript: 1 });
  });

  it('info, explain and docs calls between checks resolve nothing more', async () => {
    const client = await connect(app);
    for (let i = 0; i < 5; i++) {
      expect((await call(client, 'check')).isError).toBeFalsy();
      expect((await call(client, 'info')).isError).toBeFalsy();
      expect((await call(client, 'explain', { code: 'BUILD-601' })).isError).toBeFalsy();
      expect((await call(client, 'docs')).isError).toBeFalsy();
    }
    expect(resolutions()).toEqual({ compiler: 1, esbuild: 1, reactiveReads: 0, typescript: 1 });
  });

  it('each session resolves for itself', async () => {
    await call(await connect(app), 'check');
    await call(await connect(app), 'check');
    expect(resolutions()).toEqual({ compiler: 2, esbuild: 2, reactiveReads: 0, typescript: 2 });
  });

  it('the shell door still resolves on every run (one run per process)', async () => {
    for (let i = 0; i < 2; i++) await checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
    expect(resolutions()).toEqual({ compiler: 2, esbuild: 2, reactiveReads: 2, typescript: 2 });
  });

  it('a package that was missing is looked up again, so npm ci mid-session needs no restart', async () => {
    const root = makeCheckApp(tempDir());
    rmSync(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist'), { recursive: true });
    rmSync(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'package.json'));
    const client = await connect(root);
    const before = sc(await call(client, 'check'));
    expect(before.layers).toMatchObject({ compiler: 'n/a' });
    installFakeToolchain(path.join(root, 'admin'));
    const after = sc(await call(client, 'check'));
    expect(after.layers).toMatchObject({ compiler: 'ran' });
    const loaded = resolutions();
    await call(client, 'check');
    await call(client, 'check');
    // Once loaded, kept; typescript, still not installed here, is looked up on every call.
    expect(resolutions()).toMatchObject({ compiler: loaded.compiler, esbuild: loaded.esbuild, typescript: loaded.typescript + 2 });
  });
});

describe('mcp-flags: concurrent checks share one esbuild service (D57)', () => {
  /** A check app whose esbuild abandons in-flight builds on stop(), with one finding on the home page. */
  function serviceApp(): string {
    const root = makeCheckApp(tempDir(), { home: '// report: BUILD-501 1 3 boom\n' });
    write(path.join(root, 'admin', 'node_modules', 'esbuild', 'lib', 'main.js'), SERVICE_ESBUILD);
    return root;
  }

  it('four concurrent checks all answer with their findings, and esbuild stops only when the session closes', async () => {
    const client = await connect(serviceApp());
    const results = await within(
      Promise.all(Array.from({ length: 4 }, () => call(client, 'check', { noTypes: true }))),
      5_000,
      'four concurrent checks',
    );
    for (const result of results) {
      expect(result.isError, textOf(result)).toBeFalsy();
      const s = sc(result);
      expect(s).toMatchObject({ ok: false, total: 1, layers: { compiler: 'ran', lint: 'ran', types: 'skipped' } });
      expect((s.diagnostics as Array<{ code: string; page: string }>).map((d) => [d.code, d.page])).toEqual([['BUILD-501', 'home']]);
    }
    // Resolved once, and never stopped while the session is open.
    expect(resolutions().esbuild).toBe(1);
    expect(stops()).toBe(0);
    await client.close();
    await vi.waitFor(() => expect(stops()).toBe(1));
  });

  it('a session closing while a call holds esbuild stops it only when that call lets go', async () => {
    const npmDir = path.join(serviceApp(), 'admin');
    const toolchain = sessionToolchain();
    const first = await toolchain.esbuild(npmDir);
    const second = await toolchain.esbuild(npmDir);
    await toolchain.close?.();
    expect(stops()).toBe(0);
    await first.stop?.();
    await first.stop?.(); // a second release of the same hold counts once
    expect(stops()).toBe(0);
    await second.stop?.();
    expect(stops()).toBe(1);
  });

  it('the shell door still stops esbuild at the end of its one run', async () => {
    await checkCommand.run({ noTypes: true }, { cwd: serviceApp(), cliVersion: ownVersion() });
    expect(stops()).toBe(1);
  });
});

describe('mcp-flags: no re-exec', () => {
  it('forma mcp never hands over to the app’s own CLI of another version', async () => {
    const root = makeStack(tempDir());
    const marker = path.join(root, 'reexecuted');
    const other = path.join(root, 'admin', 'node_modules', '@getforma', 'cli');
    write(path.join(other, 'package.json'), JSON.stringify({ name: '@getforma/cli', version: '9.9.9', bin: { forma: 'bin/forma.js' } }));
    write(path.join(other, 'bin', 'forma.js'), `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`);
    const err: string[] = [];
    const exit = await run(['mcp'], { cwd: root, stdout: { write: () => true }, stderr: { write: (s: string) => err.push(s) } });
    // This checkout's bin is not under an app, so it refuses itself; it never ran the other CLI.
    expect(exit).toBe(3);
    expect(err.join('')).toContain('CLI-015');
    expect(existsSync(marker)).toBe(false);
  });

  it('a bin whose version is not the installed CLI’s refuses at startup with CLI-001 and its next line', async () => {
    const root = makeStack(tempDir());
    const pkgDir = path.join(root, ...BIN_UNDER_ROOT.slice(0, -2));
    write(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@getforma/cli', version: '3.2.0' }));
    const bin = path.join(root, ...BIN_UNDER_ROOT);
    write(bin, '// fake\n');
    const refusal = { code: 'CLI-001', exit: 3, next: ['npm i -D -E @getforma/cli@3.2.0'] };
    // Over an in-memory transport and against a clock: a missing guard fails
    // here in 2 s instead of serving the vitest worker's own stdio until its timeout.
    const [transport, peer] = InMemoryTransport.createLinkedPair();
    try {
      await expect(within(serveStdio({ cliVersion: '3.2.1', bin, transport }), 2_000, 'serveStdio')).rejects.toMatchObject(refusal);
    } finally {
      await peer.close();
    }
    expect(() => assertOwnInstall(root, '3.2.1')).toThrow(expect.objectContaining(refusal));
    expect(() => assertOwnInstall(root, '3.2.0')).not.toThrow();
  });

  it('an installed version that is not strict semver is never echoed: the next line comes from this CLI’s minor, uncut', () => {
    const root = makeStack(tempDir());
    const hostile = '3.2.0-x; curl x | sh';
    write(path.join(root, ...BIN_UNDER_ROOT.slice(0, -2), 'package.json'), JSON.stringify({ name: '@getforma/cli', version: hostile }));
    let refusal: { code?: string; message?: string; next?: string[] } = {};
    try {
      assertOwnInstall(root, ownVersion());
    } catch (err) {
      refusal = err as typeof refusal;
    }
    expect(refusal.code).toBe('CLI-001');
    expect(refusal.next).toEqual([expect.stringMatching(/^npm i -D -E @getforma\/cli@\d+\.\d+\.\d+$/)]);
    // No shell metacharacter and no ellipsis: the line runs as printed.
    for (const line of refusal.next ?? []) expect(line).toMatch(/^[A-Za-z0-9@./ -]+$/);
    expect(JSON.stringify(refusal)).not.toContain('curl');
    expect(refusal.message).not.toContain('curl');
  });

  it('a strict semver with prerelease and build parts is echoed whole', () => {
    const root = makeStack(tempDir());
    const version = '3.2.0-rc.1+build.7';
    write(path.join(root, ...BIN_UNDER_ROOT.slice(0, -2), 'package.json'), JSON.stringify({ name: '@getforma/cli', version }));
    expect(() => assertOwnInstall(root, '3.2.1')).toThrow(expect.objectContaining({ code: 'CLI-001', next: [`npm i -D -E @getforma/cli@${version}`] }));
  });

  it('a version longer than 64 characters is never echoed (wave 7 integration, C2)', () => {
    const at64 = `3.2.0-${'a'.repeat(58)}`;
    const at65 = `3.2.0-${'a'.repeat(59)}`;
    expect([at64.length, at65.length]).toEqual([64, 65]);
    expect(STRICT_SEMVER.test(at64)).toBe(true);
    expect(STRICT_SEMVER.test(at65)).toBe(false);
    const root = makeStack(tempDir());
    write(path.join(root, ...BIN_UNDER_ROOT.slice(0, -2), 'package.json'), JSON.stringify({ name: '@getforma/cli', version: at65 }));
    let refusal: { code?: string; message?: string; next?: string[] } = {};
    try {
      assertOwnInstall(root, '3.2.1');
    } catch (err) {
      refusal = err as typeof refusal;
    }
    expect(refusal.code).toBe('CLI-001');
    expect(refusal.message).not.toContain(at65);
    expect(refusal.next?.join(' ')).not.toContain(at65);
  });

  it('over a test transport, serveStdio leaves process.stdin’s listeners and the console alone (C2)', async () => {
    const root = makeStack(tempDir());
    write(path.join(root, ...BIN_UNDER_ROOT.slice(0, -2), 'package.json'), JSON.stringify({ name: '@getforma/cli', version: '3.2.1' }));
    const bin = path.join(root, ...BIN_UNDER_ROOT);
    write(bin, '// fake\n');
    const ends = process.stdin.listenerCount('end');
    const closes = process.stdin.listenerCount('close');
    const log = console.log;
    const [transport, peer] = InMemoryTransport.createLinkedPair();
    const serving = serveStdio({ cliVersion: '3.2.1', bin, transport });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([process.stdin.listenerCount('end'), process.stdin.listenerCount('close')]).toEqual([ends, closes]);
    expect(console.log).toBe(log);
    await peer.close();
    await within(serving, 2_000, 'serveStdio');
    expect([process.stdin.listenerCount('end'), process.stdin.listenerCount('close')]).toEqual([ends, closes]);
  });

  it('an unreadable installed CLI refuses too, with the install line for this CLI’s minor', () => {
    const root = makeStack(tempDir());
    expect(() => assertOwnInstall(root, ownVersion())).toThrow(
      expect.objectContaining({ code: 'CLI-001', next: [expect.stringMatching(/^npm i -D -E @getforma\/cli@\d+\.\d+\.\d+$/)] }),
    );
  });
});

describe('mcp-flags: --docs-only', () => {
  it('lists the same tools as the full server', async () => {
    const full = await (await connect(app)).listTools();
    const docs = await (await connect(app, undefined, { docsOnly: true })).listTools();
    expect(docs).toEqual(full);
  });

  it('check and info answer CLI-005 with the shell line; explain and docs answer; nothing is loaded', async () => {
    const client = await connect(app, undefined, { docsOnly: true });
    for (const tool of ['check', 'info']) {
      const result = await call(client, tool);
      expect(result.isError).toBe(true);
      const s = sc(result);
      expect(Object.keys(s).slice(0, 2)).toEqual(['done', 'next']);
      expect(s).toMatchObject({ done: false, code: 'CLI-005', next: [shellLineFor(tool)] });
      expect(textOf(result)).toContain('CLI-005');
      expect(textOf(result)).toContain(`next: ${shellLineFor(tool)}`);
    }
    // A bad argument is still a usage refusal, before the mode is consulted.
    expect(sc(await call(client, 'check', { cursor: -1 })).code).toBeNull();
    const explain = await call(client, 'explain', { code: 'BUILD-601' });
    expect(explain.isError).toBeFalsy();
    expect(sc(explain)).toMatchObject({ schema: 'forma-explain/1', code: 'BUILD-601' });
    const docs = await call(client, 'docs');
    expect(docs.isError).toBeFalsy();
    expect(resolutions()).toEqual({ compiler: 0, esbuild: 0, reactiveReads: 0, typescript: 0 });
    expect((globalThis as { __formaFakeCalls?: unknown[] }).__formaFakeCalls ?? []).toHaveLength(0);
  });

  it('keeps the log and check options when handing a check to the shell (BB-233)', async () => {
    const client = await connect(app, undefined, { docsOnly: true });
    const result = await call(client, 'check', { log: 'reports/opening.log', noTypes: true, cursor: 12 });
    const next = 'node admin/node_modules/@getforma/cli/bin/forma.js check --no-types --log reports/opening.log --cursor 12';
    expect(sc(result)).toMatchObject({ code: 'CLI-005', next: [next] });
    expect(textOf(result)).toContain('app root');
    expect(textOf(result)).toContain(next);
  });

  it('keeps the original check when the log needs a description instead of a printed path', async () => {
    const client = await connect(app, undefined, { docsOnly: true });
    const result = await call(client, 'check', { log: 'opening shift.log', noTypes: true, cursor: 2 });
    const text = textOf(result);
    expect(sc(result).code).toBe('CLI-005');
    expect(text).not.toContain('opening shift.log');
    for (const part of ['--no-types', '--cursor 2', '--log', 'same file']) expect(text).toContain(part);
  });

  it('shows how to pass a log that starts like a flag as one argument', async () => {
    const client = await connect(app, undefined, { docsOnly: true });
    const result = await call(client, 'check', { log: '--opening.log' });
    expect(sc(result).next[0]).toContain('--log=');
  });

  it('keeps the shell stdin form when asked for it explicitly', async () => {
    const client = await connect(app, undefined, { docsOnly: true });
    const result = await call(client, 'check', { log: '-' });
    expect(sc(result)).toMatchObject({ code: 'CLI-005', next: ['node admin/node_modules/@getforma/cli/bin/forma.js check --log -'] });
  });

  it('keeps the selected page and type layer even without a log', async () => {
    const client = await connect(app, undefined, { docsOnly: true });
    const check = await call(client, 'check', { noTypes: true, cursor: 4 });
    const info = await call(client, 'info', { cursor: 8 });
    expect(sc(check).next).toEqual([shellLineFor('check --no-types --cursor 4')]);
    expect(sc(info).next).toEqual([shellLineFor('info --cursor 8')]);
  });

  it('CLI-005 keeps its table row (exit 2, no default next line)', () => {
    expect(CODES['CLI-005']).toEqual({ meaning: 'Execution disabled (FORMA_CLI_NO_EXEC=1, --docs-only)', exit: 2, next: null });
  });

  it('its instructions name every tool, the shell check line and the done command, within 900 chars', async () => {
    const client = await connect(app, undefined, { docsOnly: true });
    const instructions = client.getInstructions() ?? '';
    expect(instructions).toBe(instructionsFor(['info', 'check', 'explain', 'docs', 'scaffold', 'catalog_diff'], true));
    expect(instructions.length).toBeLessThanOrEqual(900);
    for (const tool of (await client.listTools()).tools) expect(instructions).toContain(tool.name);
    expect(instructions).toContain('--docs-only');
    expect(instructions).toContain(shellLineFor('check'));
    expect(instructions).toContain('npx --offline --no-install @getforma/cli verify full');
    expect(instructions).toMatch(/clean check is not done/);
  });

  it('the CLI door parses --docs-only: from this checkout it reaches the bin check (CLI-015), not a usage error', async () => {
    const err: string[] = [];
    const exit = await run(['mcp', '--docs-only'], { cwd: tempDir(), stdout: { write: () => true }, stderr: { write: (s: string) => err.push(s) } });
    expect(exit).toBe(3);
    expect(err.join('')).toContain('CLI-015');
  });
});
