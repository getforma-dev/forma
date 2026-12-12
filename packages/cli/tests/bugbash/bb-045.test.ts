// BB-045 (bug bash stage 1 round 2, T3.4): forma mcp said "one message may be
// at most 10485760 bytes" when the session ended on the SDK's read buffer,
// though a smaller message ends it too when more input arrives in the same
// read. The limit is the SDK's (D38, FORMA-378): it bounds the unread input
// the server holds, not one message. The CLI's sentence now says that. Runs
// the built bin as an MCP client launches it.

import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BIN_UNDER_ROOT, MAX_FRAME_BYTES } from '../../src/mcp.js';
import { makeStack, tempDir } from '../fixtures.js';

const PKG = fileURLToPath(new URL('../..', import.meta.url));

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

interface Session {
  /** The exit status, or 'running' when the server was still up after the answers (it is then stopped). */
  code: number | null | 'running';
  stdout: string;
  stderr: string;
}

/**
 * Starts `forma mcp` and sends in ONE write: initialize, a tools/call frame
 * of exactly `frameBytes` bytes (its newline included) and, with `followUp`,
 * a 2 KiB tools/call right behind it (the triage's shape: the frames share
 * the reads, so the last read of the large frame holds the next one too).
 * Waits until the last request is answered or the server exits.
 */
async function session(frameBytes: number, followUp: boolean): Promise<Session> {
  const app = appWithCli();
  const child = spawn(process.execPath, [path.join(app, ...BIN_UNDER_ROOT), 'mcp'], { cwd: app, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  child.stdin.on('error', () => {});
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  const answered = (id: number) =>
    new Promise<void>((resolve) => {
      const look = () => stdout.includes(`"id":${id}`) && resolve();
      child.stdout.on('data', look);
      look();
    });
  const frame = (msg: Record<string, unknown>) => `${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`;
  try {
    const hello =
      frame({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bb-045', version: '0.0.0' } } }) +
      frame({ method: 'notifications/initialized' });
    const call = (id: number, code: string) => frame({ id, method: 'tools/call', params: { name: 'explain', arguments: { code } } });
    const big = call(2, 'x'.repeat(frameBytes - Buffer.byteLength(call(2, ''))));
    expect(Buffer.byteLength(big)).toBe(frameBytes);
    child.stdin.write(hello + big + (followUp ? call(3, 'y'.repeat(2048)) : ''));
    const last = followUp ? 3 : 2;
    const code = await Promise.race([exited, answered(last).then(() => 'running' as const), new Promise<'running'>((resolve) => setTimeout(() => resolve('running'), 20_000))]);
    return { code, stdout, stderr };
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  }
}

describe('BB-045: what forma mcp says when the session ends on the read buffer', () => {
  it('a frame two bytes under the limit, sent alone, is answered and the session stays up', async () => {
    const s = await session(MAX_FRAME_BYTES - 2, false);
    expect(s.code, s.stderr).toBe('running');
    expect(s.stdout).toContain('"id":2');
    expect(s.stderr).toBe('');
  }, 40_000);

  it('the same frame with a small call right behind it: no message was over, and the line does not say one was', async () => {
    const s = await session(MAX_FRAME_BYTES - 2, true);
    if (s.code === 'running') {
      // The reads fell so that the buffer never passed its size: both calls answered.
      expect(s.stdout).toContain('"id":2');
      expect(s.stdout).toContain('"id":3');
      return;
    }
    expect(s.code).toBe(1);
    expect(s.stderr).toContain('ReadBuffer exceeded maximum size');
    expect(s.stderr).not.toContain('one message may be at most');
    expect(s.stderr).toMatch(/at most 10485760 bytes \(10 MiB\) of unread input/);
    expect(s.stderr).toContain('or a smaller one with more input right behind it');
    // D65(e), the review of #260: the SDK refuses on "larger than"; "passes it" read as "is allowed".
    expect(s.stderr).toContain('one message larger than that');
    expect(s.stderr).not.toContain('passes it');
    // stdout stays the JSON-RPC channel: the answers so far, nothing else.
    for (const line of s.stdout.trim().split('\n')) expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' });
  }, 40_000);

  it('a frame over the limit still ends the session with that line and status 1', async () => {
    const s = await session(MAX_FRAME_BYTES + 4096, false);
    expect(s.code).toBe(1);
    expect(s.stderr).toMatch(/at most 10485760 bytes \(10 MiB\) of unread input/);
    expect(s.stderr).not.toContain('one message may be at most');
  }, 40_000);
});
