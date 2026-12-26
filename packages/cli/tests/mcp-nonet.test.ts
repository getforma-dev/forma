// The MCP door never touches the network (step 5.2, plan §10 A1: stdio only,
// never network-reachable). With every socket, listener and request function
// patched to throw (tests/nonet.mjs), the server runs over the in-memory
// transport and as a stdio child of the built bin, both in full and in
// --docs-only mode, and every tool is called on a minimal app: nothing throws
// from the patch, and no server or UDP socket is among the active handles.
// The bundle holds the SDK's stdio server path only: no http, SSE or
// streamable-HTTP server code, and no import of a network module but verify's
// loopback serve probe (#242), which no MCP tool runs.

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import http2 from 'node:http2';
import net, { createServer as namedCreateServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/core/commands.js';
import { resetTypesSessions } from '../src/core/types.js';
import { BIN_UNDER_ROOT } from '../src/mcp.js';
import { makeCheckApp } from './check-fixtures.js';
import { write } from './fixtures.js';
import { call, connect } from './mcp-client.js';
import { blockNetwork, listeners } from './nonet.mjs';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const PRELOAD = pathToFileURL(path.join(PKG, 'tests', 'nonet-preload.mjs')).href;
const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const TSCONFIG = JSON.stringify({
  compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] },
  files: ['src/rows.ts'],
});

/** The served tools, in table order, with arguments each accepts. */
const TOOLS = COMMANDS.filter((c) => c.mcpTool).map((c) => c.mcpTool as string);
const ARGS: Record<string, Record<string, unknown>> = { explain: { code: 'BUILD-601' }, scaffold: { kind: 'island', name: 'Clock', page: 'about' } };
const KNOWLEDGE_ONLY = new Set(COMMANDS.filter((c) => c.knowledgeOnly).map((c) => c.mcpTool));

let shared: string;
let app: string;

/**
 * A minimal stack app: the fake compiler and esbuild, a copy of this
 * package's typescript, and this package's built CLI installed at
 * admin/node_modules/@getforma/cli (a copy, so the bin's real path is under
 * the app; its runtime dependencies are links to this package's).
 */
beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-nonet-')));
  app = makeCheckApp(path.join(shared, 'app'), { about: "import { h, mount } from '@getforma/core';\nfunction About() { return <main></main>; }\nmount(() => About(), '#app');\n" });
  const nm = path.join(app, 'admin', 'node_modules');
  cpSync(OWN_TS, path.join(nm, 'typescript'), { recursive: true });
  write(path.join(app, 'admin', 'tsconfig.json'), TSCONFIG);
  write(path.join(app, 'admin', 'src', 'rows.ts'), 'export const rows: number[] = [1];\n');
  const cli = path.join(app, ...BIN_UNDER_ROOT.slice(0, -2));
  for (const part of ['package.json', 'bin', 'dist', 'knowledge']) cpSync(path.join(PKG, part), path.join(cli, part), { recursive: true });
  for (const dep of ['zod', '@babel/parser']) {
    mkdirSync(path.dirname(path.join(nm, dep)), { recursive: true });
    symlinkSync(path.join(PKG, 'node_modules', dep), path.join(nm, dep), 'junction');
  }
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

type Result = { isError?: boolean; structuredContent?: { code?: string | null; next?: string[] } };

/** What a tool must answer: CLI-005 for a non-knowledge tool under --docs-only, else not an error. */
function expectAnswer(tool: string, result: Result, docsOnly: boolean): void {
  if (docsOnly && !KNOWLEDGE_ONLY.has(tool)) {
    expect(result.isError, tool).toBe(true);
    expect(result.structuredContent?.code, tool).toBe('CLI-005');
  } else {
    expect(result.isError, `${tool}: ${JSON.stringify(result.structuredContent)}`).toBeFalsy();
  }
}

describe('mcp-nonet: the patch bites', () => {
  it('every patched function throws and is recorded, named ESM imports included; restore undoes it', async () => {
    const blocked = blockNetwork();
    try {
      expect(() => net.createServer()).toThrow(/network is off/);
      expect(() => namedCreateServer()).toThrow(/network is off/);
      expect(() => net.connect(1)).toThrow(/network is off/);
      expect(() => fetch('http://127.0.0.1:9/')).toThrow(/network is off/);
      expect(blocked.attempts).toEqual(['net.createServer', 'net.createServer', 'net.connect', 'globalThis.fetch']);
    } finally {
      blocked.restore();
    }
    expect(typeof net.createServer()).toBe('object');
  });

  it('a bare socket’s connect and http2 are covered too', () => {
    const blocked = blockNetwork();
    try {
      expect(() => new net.Socket().connect(9, '127.0.0.1')).toThrow(/network is off/);
      expect(() => http2.connect('http://127.0.0.1:9')).toThrow(/network is off/);
      expect(() => http2.createServer()).toThrow(/network is off/);
      expect(blocked.attempts).toEqual(['net.Socket.prototype.connect', 'http2.connect', 'http2.createServer']);
    } finally {
      blocked.restore();
    }
    expect(typeof net.Socket.prototype.connect).toBe('function');
  });

  it('listeners() sees a listening server', async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      expect(listeners()).toEqual(['Server']);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('the preload reports an attempt from a child', () => {
    const r = spawnSync(process.execPath, ['--import', PRELOAD, '-e', "try { require('node:dgram').createSocket('udp4') } catch {} process.stdin.resume()"], {
      input: '',
      encoding: 'utf8',
    });
    expect(r.stderr).toContain('FORMA-NONET {"attempts":["dgram.createSocket"],"listeners":[]}');
  });
});

describe('mcp-nonet: over the in-memory transport', () => {
  for (const docsOnly of [false, true]) {
    it(`${docsOnly ? '--docs-only' : 'full'}: every tool answers with the network off, and nothing listens`, async () => {
      resetTypesSessions();
      const blocked = blockNetwork();
      try {
        const client = await connect(app, undefined, { docsOnly });
        expect((await client.listTools()).tools.map((t) => t.name)).toEqual(TOOLS);
        for (const tool of TOOLS) {
          // Twice: the second call runs on the session's loaded toolchain.
          for (let i = 0; i < 2; i++) expectAnswer(tool, (await call(client, tool, ARGS[tool] ?? {})) as Result, docsOnly);
        }
        expect(blocked.attempts).toEqual([]);
        expect(listeners()).toEqual([]);
      } finally {
        blocked.restore();
      }
    });
  }
});

interface Child {
  responses: Map<number, Record<string, unknown>>;
  stderr: string;
  exit: number | null;
}

/** Runs the built bin as an MCP client launches it, with the network off, and sends the requests. */
async function stdioChild(args: string[], requests: Array<Record<string, unknown>>): Promise<Child> {
  const foreign = mkdtempSync(path.join(shared, 'foreign-'));
  const child = spawn(process.execPath, ['--import', PRELOAD, path.join(app, ...BIN_UNDER_ROOT), 'mcp', ...args], {
    cwd: foreign,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const out: Child = { responses: new Map(), stderr: '', exit: null };
  let stdout = '';
  const wanted = requests.filter((r) => r.id !== undefined).map((r) => r.id as number);
  child.stderr.on('data', (chunk) => (out.stderr += chunk));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  const answered = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in 30 s; stderr ${out.stderr}`)), 30_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      for (const line of stdout.split('\n').slice(0, -1)) {
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (typeof msg.id === 'number') out.responses.set(msg.id, msg);
      }
      if (wanted.every((id) => out.responses.has(id))) {
        clearTimeout(timer);
        resolve();
      }
    });
    void exited.then(() => {
      clearTimeout(timer);
      if (!wanted.every((id) => out.responses.has(id))) reject(new Error(`exited early: ${out.stderr}`));
    });
  });
  for (const r of requests) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...r })}\n`);
  await answered;
  child.stdin.end();
  const kill = setTimeout(() => child.kill('SIGKILL'), 10_000);
  out.exit = await exited;
  clearTimeout(kill);
  return out;
}

describe('mcp-nonet: as a stdio child of the built bin', () => {
  for (const docsOnly of [false, true]) {
    it(`${docsOnly ? '--docs-only' : 'full'}: every tool answers with the network off, nothing listens, and it exits 0`, async () => {
      const calls = TOOLS.map((name, i) => ({ id: 10 + i, method: 'tools/call', params: { name, arguments: ARGS[name] ?? {} } }));
      const s = await stdioChild(docsOnly ? ['--docs-only'] : [], [
        { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'nonet', version: '0.0.0' } } },
        { method: 'notifications/initialized' },
        { id: 2, method: 'tools/list', params: {} },
        ...calls,
      ]);
      expect((s.responses.get(2)?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name)).toEqual(TOOLS);
      for (const c of calls) {
        const msg = s.responses.get(c.id);
        expect(msg?.error, JSON.stringify(msg?.error)).toBeUndefined();
        expectAnswer(c.params.name, msg?.result as Result, docsOnly);
      }
      const report = /^FORMA-NONET (.*)$/m.exec(s.stderr);
      expect(report, s.stderr).not.toBeNull();
      expect(JSON.parse(report![1])).toEqual({ attempts: [], listeners: [] });
      expect(s.exit).toBe(0);
    }, 60_000);
  }
});

describe('mcp-nonet: only the SDK’s stdio server path is bundled', () => {
  const dist = path.join(PKG, 'dist');
  const files = readdirSync(dist).filter((f) => f.endsWith('.js'));
  const chunk = files.find((f) => /^mcp-[A-Za-z0-9]+\.js$/.test(f));
  const text = chunk ? readFileSync(path.join(dist, chunk), 'utf8') : '';
  // esbuild marks each bundled module with a `// node_modules/<path>` line (no minify).
  const modules = [...text.matchAll(/^\/\/ node_modules\/(.+)$/gm)].map((m) => m[1]);
  const sdk = [...new Set(modules.filter((m) => m.startsWith('@modelcontextprotocol/sdk/')).map((m) => m.replace('@modelcontextprotocol/sdk/dist/esm/', '')))];

  it('the MCP chunk holds the stdio server transport and no other transport', () => {
    expect(chunk).toBeDefined();
    expect(sdk).toContain('server/stdio.js');
    expect(sdk).toContain('server/index.js');
    for (const m of sdk) expect(m).not.toMatch(/sse|streamable|http|express|hono|auth|client\/|inMemory|websocket/i);
    for (const name of ['StreamableHTTPServerTransport', 'SSEServerTransport', 'createMcpExpressApp', 'createServer']) {
      expect(text.includes(name), name).toBe(false);
    }
    expect(text).not.toMatch(/\.listen\(/);
  });

  it('bundles no web framework or HTTP package', () => {
    const packages = new Set(modules.map((m) => (m.startsWith('@') ? m.split('/').slice(0, 2).join('/') : m.split('/')[0])));
    for (const pkg of ['express', 'hono', '@hono/node-server', 'eventsource', 'eventsource-parser', 'cors', 'raw-body', 'jose', 'cross-spawn', 'pkce-challenge']) {
      expect(packages.has(pkg), pkg).toBe(false);
    }
  });

  // tsup.config.ts puts a stand-in in its place. If the SDK moves the file or uses it elsewhere, Ajv is back in here.
  it('leaves out the JSON Schema validator, which only a server that asks a person something needs', () => {
    expect(sdk).toContain('validation/ajv-provider.js');
    expect(modules.filter((m) => /^(?:ajv|ajv-formats|fast-uri)\//.test(m))).toEqual([]);
    expect(text).toContain('forma mcp is built without a JSON Schema validator');
    // The one method that reads it. Ours never calls it.
    for (const file of files) expect(readFileSync(path.join(dist, file), 'utf8').match(/\.elicitInput\(/g), file).toBeNull();
  });

  // forma verify (#242) starts the app's server and probes it on loopback, so
  // its serve probe (src/core/serve-probe.ts) imports `connect` from net. That
  // one import is allowed, in the chunk that holds the probe and nowhere else:
  // verify is not an MCP tool, and the runtime tests above show the MCP door
  // makes no attempt and opens no listener.
  const PROBE_NET_IMPORT = /^import \{ connect \} from "net";$/m;

  it('no file in dist imports a network module, but for the verify serve probe’s loopback connect', () => {
    const NET = /^(?:node:)?(?:http|https|http2|net|tls|dgram)$/;
    let probes = 0;
    for (const file of files) {
      const src = readFileSync(path.join(dist, file), 'utf8');
      const holdsProbe = src.includes('\n// src/core/serve-probe.ts\n');
      const scanned = holdsProbe ? src.replace(PROBE_NET_IMPORT, '') : src;
      if (holdsProbe) {
        expect(file, 'the serve probe stays out of the MCP chunk').not.toBe(chunk);
        expect(src, file).toMatch(PROBE_NET_IMPORT);
        probes++;
      }
      const specifiers = [
        ...[...scanned.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)].map((m) => m[1]),
        ...[...scanned.matchAll(/^import\s*["']([^"']+)["']/gm)].map((m) => m[1]),
        ...[...scanned.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]),
        ...[...scanned.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]),
      ];
      expect(specifiers.length, file).toBeGreaterThan(0);
      for (const s of specifiers) expect(s, file).not.toMatch(NET);
    }
    expect(probes).toBe(1);
  });
});
