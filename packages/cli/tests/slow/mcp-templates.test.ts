// Slow suite (npm run test:slow): the MCP door as a client launches it. A copy
// of the published 3.2.0 minimal template, scaffolded in a temp directory with
// @getforma/create-app@3.2.0, gets this package's packed tarball installed in
// admin/; then a scripted stdio client spawns the plan §7 launch line,
// `node admin/node_modules/@getforma/cli/bin/forma.js mcp`, from a foreign
// directory (the root comes from the bin, D37), lists the tools and runs a
// clean check. Needs the npm registry.
//
// FORMA_CLI_SLOW_WORK=<dir> keeps and reuses the scaffolded app between runs.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMANDS } from '../../src/core/commands.js';
import { CHECK_NEXT } from '../../src/core/render.js';

const PKG = fileURLToPath(new URL('../..', import.meta.url));
const SDK = '@modelcontextprotocol/sdk';
const keep = process.env.FORMA_CLI_SLOW_WORK;
const work = keep ? path.resolve(keep) : mkdtempSync(path.join(tmpdir(), 'forma-cli-slow-mcp-'));
let packedFiles: string[] = [];
let root = '';
let admin = '';

function npm(args: string[], cwd: string): string {
  const env = {
    ...process.env,
    // create-app makes the app's first git commit; CI runners have no identity.
    GIT_AUTHOR_NAME: 'forma-cli-test',
    GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
    GIT_COMMITTER_NAME: 'forma-cli-test',
    GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
  };
  const cli = process.env.npm_execpath;
  const r =
    cli && /\.[cm]?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 300_000 })
      : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, env, encoding: 'utf8', timeout: 300_000, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

interface Session {
  responses: Map<number, Record<string, unknown>>;
  stdout: string;
  stderr: string;
  exit: number | null;
}

/**
 * Spawns the launch line, writes the JSON-RPC requests one per line, waits for
 * an answer to each, then closes stdin and waits for the server to exit.
 */
async function session(
  cwd: string,
  requests: Array<Record<string, unknown>>,
  opts: { node?: string[]; args?: string[] } = {},
): Promise<Session> {
  const bin = path.join(root, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js');
  const child = spawn(process.execPath, [...(opts.node ?? []), bin, 'mcp', ...(opts.args ?? [])], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const out: Session = { responses: new Map(), stdout: '', stderr: '', exit: null };
  const wanted = requests.filter((r) => r.id !== undefined).map((r) => r.id as number);
  child.stderr.on('data', (chunk) => (out.stderr += chunk));
  const answered = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in 60 s; stdout ${out.stdout}; stderr ${out.stderr}`)), 60_000);
    child.stdout.on('data', (chunk) => {
      out.stdout += chunk;
      for (const line of out.stdout.split('\n').slice(0, -1)) {
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (typeof msg.id === 'number') out.responses.set(msg.id, msg);
      }
      if (wanted.every((id) => out.responses.has(id))) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', () => {
      clearTimeout(timer);
      if (!wanted.every((id) => out.responses.has(id))) reject(new Error(`exited early: ${out.stderr}`));
    });
  });
  for (const r of requests) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...r })}\n`);
  await answered;
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  child.stdin.end();
  const timeout = setTimeout(() => child.kill('SIGKILL'), 10_000);
  out.exit = await exited;
  clearTimeout(timeout);
  return out;
}

const INIT = [
  { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'forma-cli-slow', version: '0.0.0' } } },
  { method: 'notifications/initialized' },
];

function result(s: Session, id: number): Record<string, unknown> {
  const msg = s.responses.get(id);
  expect(msg?.error, JSON.stringify(msg?.error)).toBeUndefined();
  return msg?.result as Record<string, unknown>;
}

beforeAll(() => {
  mkdirSync(work, { recursive: true });
  // One build from an empty dist, so the packed files are what a clean
  // checkout produces (the notices file once appeared only on a second build).
  rmSync(path.join(PKG, 'dist'), { recursive: true, force: true });
  npm(['run', 'build'], PKG);
  const packed = JSON.parse(npm(['pack', '--json', '--pack-destination', work], PKG)) as Array<{ filename: string; files: Array<{ path: string }> }>;
  packedFiles = packed[0].files.map((f) => f.path);
  const tarball = path.join(work, packed[0].filename);
  const app = path.join(work, 'mcp-app-minimal');
  if (!existsSync(path.join(app, 'admin', 'node_modules', '@getforma', 'core', 'package.json'))) {
    rmSync(app, { recursive: true, force: true });
    npm(['exec', '--yes', '--', '@getforma/create-app@3.2.0', 'mcp-app-minimal', '--template', 'minimal'], work);
    npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], path.join(app, 'admin'));
  }
  npm(['i', '-D', '-E', '--ignore-scripts', '--no-audit', '--no-fund', tarball], path.join(app, 'admin'));
  root = realpathSync.native(app);
  admin = path.join(root, 'admin');
}, 900_000);

afterAll(() => {
  if (!keep) rmSync(work, { recursive: true, force: true });
});

describe('mcp-templates: the packed package', () => {
  it('ships dist/THIRD-PARTY-NOTICES.txt from a single build of an empty dist', () => {
    expect(packedFiles).toContain('dist/THIRD-PARTY-NOTICES.txt');
    const notices = readFileSync(path.join(admin, 'node_modules', '@getforma', 'cli', 'dist', 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    expect(notices).toContain(`${SDK}@`);
  });

  it('has no runtime dependency on the MCP SDK, and installs none', () => {
    const pkg = JSON.parse(readFileSync(path.join(admin, 'node_modules', '@getforma', 'cli', 'package.json'), 'utf8'));
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) expect(pkg[field]?.[SDK], field).toBeUndefined();
    expect(existsSync(path.join(admin, 'node_modules', '@modelcontextprotocol'))).toBe(false);
    const dist = path.join(admin, 'node_modules', '@getforma', 'cli', 'dist');
    const bytes = readdirSync(dist).reduce((n, f) => n + statSync(path.join(dist, f)).size, 0);
    console.log(`packed dist: ${bytes} bytes in ${readdirSync(dist).join(', ')}`);
  });
});

describe('mcp-templates: a scripted stdio client on the minimal template', () => {
  it('lists the table’s tools and runs a clean check from a foreign cwd; the server exits on stdin close', async () => {
    const foreign = mkdtempSync(path.join(tmpdir(), 'forma-cli-foreign-'));
    try {
      const s = await session(foreign, [
        ...INIT,
        { id: 2, method: 'tools/list', params: {} },
        { id: 3, method: 'tools/call', params: { name: 'check', arguments: {} } },
        { id: 4, method: 'tools/call', params: { name: 'info', arguments: {} } },
      ]);
      const init = result(s, 1) as { serverInfo: { name: string }; instructions: string };
      expect(init.serverInfo.name).toBe('forma-stack');
      expect(init.instructions.length).toBeLessThanOrEqual(900);

      const list = result(s, 2) as { tools: Array<{ name: string; annotations: unknown }> };
      expect(list.tools.map((t) => t.name)).toEqual(COMMANDS.filter((c) => c.mcpTool).map((c) => c.mcpTool));
      expect(JSON.stringify(list).length).toBeLessThanOrEqual(4200);
      for (const t of list.tools) expect(t.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });

      const check = result(s, 3) as { isError?: boolean; structuredContent: { done: boolean; next: string[]; ok: boolean; total: number } };
      expect(check.isError).toBeFalsy();
      expect(Object.keys(check.structuredContent).slice(0, 2)).toEqual(['done', 'next']);
      expect(check.structuredContent).toMatchObject({ done: false, ok: true, total: 0 });
      expect(check.structuredContent.next[0]).toBe(CHECK_NEXT.verifyFull);

      const info = result(s, 4) as { structuredContent: { root: string; match: boolean } };
      expect(info.structuredContent).toMatchObject({ root, match: true });

      expect(s.exit).toBe(0);
    } finally {
      rmSync(foreign, { recursive: true, force: true });
    }
  });
});

describe('mcp-templates: concurrent checks with the real esbuild (D57)', () => {
  it('four checks sent at once all answer clean, and the server exits 0 on stdin close', async () => {
    const foreign = mkdtempSync(path.join(tmpdir(), 'forma-cli-foreign-'));
    try {
      // Written together, so the server runs them at once on one esbuild service.
      const calls = [20, 21, 22, 23].map((id) => ({ id, method: 'tools/call', params: { name: 'check', arguments: { noTypes: id % 2 === 0 } } }));
      const s = await session(foreign, [...INIT, ...calls]);
      for (const c of calls) {
        const r = result(s, c.id) as { isError?: boolean; structuredContent: { ok: boolean; total: number; layers: Record<string, string> } };
        expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
        expect(r.structuredContent).toMatchObject({ ok: true, total: 0, layers: { compiler: 'ran' } });
      }
      expect(s.exit).toBe(0);
    } finally {
      rmSync(foreign, { recursive: true, force: true });
    }
  });
});

describe('mcp-templates: no network on the minimal template (step 5.2)', () => {
  // tests/nonet-preload.mjs patches every socket, listener and request function
  // to throw and reports attempts and listening handles on stdin close.
  const PRELOAD = pathToFileURL(path.join(PKG, 'tests', 'nonet-preload.mjs')).href;
  const TOOLS = COMMANDS.filter((c) => c.mcpTool).map((c) => c.mcpTool as string);
  const KNOWLEDGE_ONLY = new Set(COMMANDS.filter((c) => c.knowledgeOnly).map((c) => c.mcpTool));
  const ARGS: Record<string, Record<string, unknown>> = { explain: { code: 'BUILD-601' }, scaffold: { kind: 'island', name: 'Clock', page: 'about' } };

  for (const docsOnly of [false, true]) {
    it(`${docsOnly ? '--docs-only' : 'full'}: every tool answers with the network off and nothing listens`, async () => {
      const foreign = mkdtempSync(path.join(tmpdir(), 'forma-cli-foreign-'));
      try {
        const calls = TOOLS.map((name, i) => ({ id: 10 + i, method: 'tools/call', params: { name, arguments: ARGS[name] ?? {} } }));
        const s = await session(foreign, [...INIT, ...calls], { node: ['--import', PRELOAD], args: docsOnly ? ['--docs-only'] : [] });
        for (const c of calls) {
          const r = result(s, c.id) as { isError?: boolean; structuredContent: { code?: string | null; ok?: boolean } };
          if (docsOnly && !KNOWLEDGE_ONLY.has(c.params.name)) expect(r.structuredContent.code, c.params.name).toBe('CLI-005');
          else expect(r.isError, `${c.params.name}: ${JSON.stringify(r.structuredContent)}`).toBeFalsy();
          if (!docsOnly && c.params.name === 'check') expect(r.structuredContent.ok).toBe(true);
        }
        const report = /^FORMA-NONET (.*)$/m.exec(s.stderr);
        expect(report, s.stderr).not.toBeNull();
        expect(JSON.parse(report![1])).toEqual({ attempts: [], listeners: [] });
        expect(s.exit).toBe(0);
      } finally {
        rmSync(foreign, { recursive: true, force: true });
      }
    });
  }
});
