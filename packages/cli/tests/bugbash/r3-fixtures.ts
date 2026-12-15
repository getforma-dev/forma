// Fixtures of the round 3 bug bash tests on check's compiler layer (BB-068,
// BB-069, BB-073): the built bin run as a user's shell runs it, and `forma mcp`
// run as an MCP client launches it, over stdio. Both doors run the compiler
// layer in the worker thread the CLI owns, which the in-memory transport of
// tests/mcp-client.ts does not (its toolchain stays on the calling thread).

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BIN_UNDER_ROOT } from '../../src/mcp.js';
import { BIN } from './r2-fixtures.js';

const PKG = fileURLToPath(new URL('../..', import.meta.url));

export interface CheckAnswer {
  ok: boolean;
  code?: string | null;
  message?: string;
  next?: string[];
  total: number;
  info: string[];
  layers: Record<string, string>;
  diagnostics: Array<{ code: string; file: string; line: number; column: number; message: string; page?: string; severity?: string }>;
}

/** `forma check --json` from the built bin in `root`, ended at `timeout`. `body` is null when it did not answer. */
export function checkBin(root: string, args: string[] = ['--no-types'], timeout = 20_000, env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [BIN, 'check', '--json', ...args], { cwd: root, env: { ...process.env, FORMA_CLI_REEXEC: '1', ...env }, encoding: 'utf8', timeout });
  let body: CheckAnswer | null = null;
  try {
    body = JSON.parse(r.stdout) as CheckAnswer;
  } catch {
    // No answer: the run was killed at the limit, or printed something else.
  }
  return { exit: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr, body };
}

/** Installs this package's built CLI at `<app>/admin/node_modules/@getforma/cli`, where `forma mcp` must start from. */
export function installCli(app: string): void {
  const nm = path.join(app, 'admin', 'node_modules');
  const cli = path.join(app, ...BIN_UNDER_ROOT.slice(0, -2));
  for (const part of ['package.json', 'bin', 'dist', 'knowledge']) cpSync(path.join(PKG, part), path.join(cli, part), { recursive: true });
  for (const dep of ['zod', '@babel/parser']) {
    mkdirSync(path.dirname(path.join(nm, dep)), { recursive: true });
    symlinkSync(path.join(PKG, 'node_modules', dep), path.join(nm, dep), 'junction');
  }
}

export interface ToolAnswer {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
}

/** A `forma mcp` child of the CLI installed in `app` (installCli), initialized. `call` rejects when no answer comes in `ms`. */
export async function mcpChild(app: string) {
  const child = spawn(process.execPath, [path.join(app, ...BIN_UNDER_ROOT), 'mcp'], { cwd: app, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  const waiting = new Map<number, (result: unknown) => void>();
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    let at: number;
    while ((at = stdout.indexOf('\n')) >= 0) {
      const line = stdout.slice(0, at);
      stdout = stdout.slice(at + 1);
      try {
        const msg = JSON.parse(line) as { id?: number; result?: unknown };
        if (typeof msg.id === 'number') waiting.get(msg.id)?.(msg.result);
      } catch {
        // Not a frame: the test's own assertion on the answer fails.
      }
    }
  });
  child.stderr.on('data', (chunk) => (stderr += chunk));
  child.stdin.on('error', () => {});
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  let nextId = 1;
  const request = (method: string, params: Record<string, unknown>, ms: number): Promise<unknown> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer to ${method} in ${ms} ms; stderr: ${stderr}`)), ms);
      waiting.set(id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  };
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bugbash-r3', version: '0.0.0' } }, 15_000);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  return {
    pid: child.pid,
    stderr: () => stderr,
    call: (name: string, args: Record<string, unknown>, ms = 20_000) => request('tools/call', { name, arguments: args }, ms) as Promise<ToolAnswer>,
    async close(): Promise<number | null> {
      child.stdin.end();
      const code = await Promise.race([exited, new Promise<'running'>((resolve) => setTimeout(() => resolve('running'), 5_000))]);
      if (code !== 'running') return code;
      child.kill('SIGKILL');
      await exited;
      return null;
    },
  };
}
