// BB-078 (bug bash round 3, T3.2; D68(d)): in `forma mcp`, stdout is the
// JSON-RPC channel until the process exits. When the client closed stdin
// while a check call was building, serveStdio closed the session at once and
// gave the console back to stdout while the build still ran inside quietly():
// the compiler's next console line (`   IR emitted (real): home.ir ...`) was
// written to stdout, raw, and the call the server had accepted got no reply.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FAKE_COMPILER, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { installOwnCli } from './r2-fixtures.js';

const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bb-078', version: '0' } } };
const READY = { jsonrpc: '2.0', method: 'notifications/initialized' };
const toolCall = (id: number, name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

interface Session {
  exit: number | null;
  /** stdout, line by line: the parsed frame, or the raw line when it is not JSON. */
  lines: Array<{ frame: { id?: number; result?: { isError?: boolean; structuredContent?: Record<string, unknown> }; error?: unknown } } | { raw: string }>;
  stderr: string;
}

/** `forma mcp` as a client launches it: `input` is written to stdin, which then ends. */
async function session(bin: string, cwd: string, input: Array<string | Buffer>): Promise<Session> {
  const child = spawn(process.execPath, [bin, 'mcp'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  child.stdin.on('error', () => {});
  const exited = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)));
  const kill = setTimeout(() => child.kill('SIGKILL'), 25_000);
  for (const part of input) child.stdin.write(part);
  child.stdin.end();
  const exit = await exited;
  clearTimeout(kill);
  const lines = stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      try {
        return { frame: JSON.parse(line) as { id?: number } };
      } catch {
        return { raw: line };
      }
    });
  return { exit, lines, stderr };
}

const frames = (...messages: unknown[]) => messages.map((m) => `${JSON.stringify(m)}\n`);
const raw = (s: Session) => s.lines.filter((l): l is { raw: string } => 'raw' in l).map((l) => l.raw);
const answer = (s: Session, id: number) => s.lines.find((l) => 'frame' in l && l.frame.id === id) as { frame: { result?: { isError?: boolean; structuredContent?: Record<string, unknown> } } } | undefined;

/**
 * The fixture's compiler, as slow as a real one: it prints its console line
 * (the real compiler's `   IR emitted (real): home.ir (758 bytes, 1 islands)`)
 * 400 ms into the build, long after the client's end of stdin has arrived.
 */
const START = 'build.onStart(() => {';
const SLOW_COMPILER = FAKE_COMPILER.replace(START, 'build.onStart(async () => {\n        await new Promise((resolve) => setTimeout(resolve, 400));');

function app(): { root: string; bin: string } {
  expect(FAKE_COMPILER).toContain(START);
  expect(FAKE_COMPILER).toContain("console.log('   IR emitted (real): fake');");
  const root = makeCheckApp(tempDir());
  write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), SLOW_COMPILER);
  return { root, bin: installOwnCli(root) };
}

describe('forma mcp: stdin ends while a check call is building (BB-078)', () => {
  it('stdout holds JSON-RPC frames only, the accepted call is answered, and the server exits 0', async () => {
    const { root, bin } = app();
    // Three sessions: the line reached stdout by a race between the end of stdin and the build.
    for (let i = 0; i < 3; i++) {
      const s = await session(bin, root, frames(INIT, READY, toolCall(2, 'check', { noTypes: true })));
      expect(raw(s), `run ${i}: a line that is not JSON on stdout`).toEqual([]);
      expect(s.lines.map((l) => ('frame' in l ? l.frame.id : null)), `run ${i}`).toEqual([1, 2]);
      const check = answer(s, 2)?.frame.result;
      expect(check?.isError, `run ${i}`).toBeFalsy();
      expect(check?.structuredContent, `run ${i}`).toMatchObject({ ok: true });
      expect(s.exit, `run ${i}: ${s.stderr}`).toBe(0);
      // The compiler's line is nowhere: quietly() silences it, and nothing gives the console back before it runs.
      expect(s.stderr, `run ${i}`).not.toContain('IR emitted');
    }
  }, 90_000);
});

// The class (the triage's audit): every way the session can end while calls
// are in flight. Each accepted call is answered before the session closes,
// and no path gives the console back to stdout.
describe('forma mcp: every call accepted before stdin ends is answered (BB-078, D68(d))', () => {
  it('several calls in flight, a refusal among them: each gets its reply, in frames only', async () => {
    const { root, bin } = app();
    const s = await session(
      bin,
      root,
      frames(INIT, READY, toolCall(2, 'check', { noTypes: true }), toolCall(3, 'docs'), toolCall(4, 'check', { log: 'missing.log', noTypes: true }), toolCall(5, 'no-such-tool'), toolCall(6, 'check', { noTypes: true })),
    );
    expect(raw(s)).toEqual([]);
    expect(s.lines.map((l) => ('frame' in l ? l.frame.id : null)).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(answer(s, 2)?.frame.result?.structuredContent).toMatchObject({ ok: true });
    expect(answer(s, 6)?.frame.result?.structuredContent).toMatchObject({ ok: true });
    expect(answer(s, 3)?.frame.result?.isError).toBeFalsy();
    expect(answer(s, 4)?.frame.result?.isError).toBe(true);
    expect(answer(s, 5)?.frame.result?.isError).toBe(true);
    expect(s.exit, s.stderr).toBe(0);
  }, 60_000);

  it('a call the client cancelled is not waited for: the server still exits', async () => {
    const { root, bin } = app();
    const cancel = { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2, reason: 'gone' } };
    const s = await session(bin, root, frames(INIT, READY, toolCall(2, 'check', { noTypes: true }), cancel, toolCall(3, 'docs')));
    expect(raw(s)).toEqual([]);
    expect(answer(s, 3)?.frame.result?.isError).toBeFalsy();
    expect(s.exit, s.stderr).toBe(0);
  }, 60_000);

  it('with no call in flight the server exits at once, as before', async () => {
    const { root, bin } = app();
    const s = await session(bin, root, frames(INIT, READY));
    expect(s.lines.map((l) => ('frame' in l ? l.frame.id : null))).toEqual([1]);
    expect([s.exit, s.stderr]).toEqual([0, '']);
  }, 60_000);

  it('a session that ends on a transport error during a build writes frames only, and exits 1', async () => {
    const { root, bin } = app();
    // More unread input than the server holds, right behind a check call: the transport closes while the build runs.
    const s = await session(bin, root, [...frames(INIT, READY, toolCall(2, 'check', { noTypes: true })), Buffer.alloc(11 * 1024 * 1024, 0x78)]);
    expect(raw(s)).toEqual([]);
    expect(s.exit).toBe(1);
    expect(s.stderr).toContain('forma mcp: error:');
    expect(s.stderr).not.toContain('IR emitted');
  }, 60_000);
});

// BB-078 with BB-079 (D68(d) and D68(e)): a client that ends stdin is owed the
// replies of its accepted calls; one that has stopped reading stdout as well
// can get none, so the session ends, without a stack and with exit 0.
describe.runIf(process.platform !== 'win32')('forma mcp: stdin ends with calls in flight and the reader of stdout has gone (BB-078, BB-079)', () => {
  it('the server exits 0, with no stack and nothing on stderr', async () => {
    const { root, bin } = app();
    const child = spawn(process.execPath, [bin, 'mcp'], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    child.stdin.on('error', () => {});
    const exited = new Promise<[number | null, NodeJS.Signals | null]>((resolve) => child.on('exit', (code, signal) => resolve([code, signal])));
    const kill = setTimeout(() => child.kill('SIGKILL'), 25_000);
    const initialized = new Promise<void>((resolve) => child.stdout.once('data', () => resolve()));
    for (const part of frames(INIT)) child.stdin.write(part);
    await initialized;
    for (const part of frames(READY, toolCall(2, 'check', { noTypes: true }), toolCall(3, 'check', { noTypes: true }))) child.stdin.write(part);
    child.stdin.end();
    child.stdout.destroy();
    const ended = await exited;
    clearTimeout(kill);
    expect(ended, stderr).toEqual([0, null]);
    expect(stderr).toBe('');
  }, 60_000);
});
