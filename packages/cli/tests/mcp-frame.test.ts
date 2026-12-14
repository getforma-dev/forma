// BB-013 (FORMA-400): one frame over the SDK's 10 MiB read buffer ends the
// MCP session. The server must not stay alive with a dead session: it writes
// a line naming the error to stderr and exits non-zero, without the client
// closing stdin. Runs the built bin as an MCP client launches it.

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BIN_UNDER_ROOT } from '../src/mcp.js';
import { makeStack, tempDir } from './fixtures.js';

const PKG = fileURLToPath(new URL('..', import.meta.url));

/** A stack app with this package's built CLI installed at admin/node_modules/@getforma/cli. */
function appWithCli(): string {
  const app = makeStack(tempDir());
  const nm = path.join(app, 'admin', 'node_modules');
  const cli = path.join(app, ...BIN_UNDER_ROOT.slice(0, -2));
  for (const part of ['package.json', 'bin', 'dist', 'knowledge']) cpSync(path.join(PKG, part), path.join(cli, part), { recursive: true });
  for (const dep of ['zod', '@babel/parser']) {
    mkdirSync(path.dirname(path.join(nm, dep)), { recursive: true });
    symlinkSync(path.join(PKG, 'node_modules', dep), path.join(nm, dep), 'junction');
  }
  return app;
}

/**
 * Starts `forma mcp`, initializes, sends one tools/call frame whose argument is
 * `argBytes` long and nothing after it, then checks that the server reports
 * the error on stderr and exits non-zero by itself within 10 s.
 */
async function oversizeFrameExits(argBytes: number): Promise<void> {
  const app = appWithCli();
  const child = spawn(process.execPath, [path.join(app, ...BIN_UNDER_ROOT), 'mcp'], { cwd: app, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  // The server may close its end mid-write; the frame is then cut short, as intended.
  child.stdin.on('error', () => {});
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  try {
    const initialized = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no initialize answer in 15 s; stderr ${stderr}`)), 15_000);
      child.stdout.on('data', () => {
        if (stdout.includes('"id":1')) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const send = (msg: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bb-013', version: '0.0.0' } } });
    await initialized;
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/call', params: { name: 'explain', arguments: { code: 'x'.repeat(argBytes) } } });
    const code = await Promise.race([exited, new Promise<'running'>((resolve) => setTimeout(() => resolve('running'), 10_000))]);
    expect(code, `stderr: ${stderr}`).not.toBe('running');
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/forma mcp: .*(10485760|10 MiB)/);
    // stdout stays the JSON-RPC channel: only the initialize answer is on it.
    expect(stdout.trim().split('\n')).toHaveLength(1);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  }
}

describe('BB-013: forma mcp and a frame over the read buffer', () => {
  it('writes the error to stderr and exits non-zero without the client closing stdin', async () => {
    // One 11 MiB frame: a tools/call whose argument alone is over the 10 MiB buffer.
    await oversizeFrameExits(11 * 1024 * 1024);
  }, 30_000);

  it('does not stay alive after one frame just over 10 MiB with nothing after it (the hang)', async () => {
    // The triage shape: the argument is 10 MiB plus one byte, and the client
    // then sends nothing and keeps stdin open. Before the fix the server lived on.
    await oversizeFrameExits(10 * 1024 * 1024 + 1);
  }, 30_000);
});

describe('JSON-RPC input errors on the stdio door', () => {
  it('answers parse and invalid-request errors, then accepts a valid initialize request', () => {
    const app = appWithCli();
    const init = { jsonrpc: '2.0', id: 7, method: 'initialize', params: {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'frame-test', version: '1' },
    } };
    const child = spawnSync(process.execPath, [path.join(app, ...BIN_UNDER_ROOT), 'mcp'], {
      cwd: app, encoding: 'utf8', timeout: 15000,
      input: ['{', JSON.stringify({ jsonrpc: '2.0', method: 12 }), JSON.stringify(init), ''].join('\n'),
    });
    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line));
    expect(replies).toHaveLength(3);
    expect(replies).toEqual(expect.arrayContaining([
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } },
      expect.objectContaining({ id: 7, result: expect.objectContaining({ serverInfo: expect.any(Object) }) }),
    ]));
  });
});
