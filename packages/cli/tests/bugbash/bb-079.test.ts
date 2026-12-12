// BB-079 (bug bash stage 1 round 3, T3.3; D68(e)): a command whose stdout or
// stderr reader had gone (a pager closed early, a harness that drops the pipe,
// `forma docs core-api | true`) died with a raw Node stack, "Unhandled 'error'
// event ... write EPIPE", exit 1, whatever status the command had reached.
// The ruling: when the reader of stdout or stderr has gone, forma writes
// nothing more and exits with the status it reached. One place owns the
// process's streams (run(), when no streams were handed in). For `forma mcp` a
// closed stdout ends the session as a closed stdin does.
//
// These run the built bin (dist/, as `npm test` builds it) with the reader's
// end of the pipe closed before forma has started, so its write meets EPIPE.

import { spawn, spawnSync } from 'node:child_process';
import { closeSync, cpSync, mkdirSync, openSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BIN_UNDER_ROOT } from '../../src/mcp.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const PKG = fileURLToPath(new URL('../..', import.meta.url));
const BIN = path.join(PKG, 'bin', 'forma.js');
const POSIX = process.platform !== 'win32';

function env(): NodeJS.ProcessEnv {
  const out = { ...process.env };
  delete out.FORMA_CLI_REEXEC;
  return out;
}

interface Ended {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

/** Runs the bin with the reader of `gone` closed before forma writes; resolves when the process has ended. */
function withReaderGone(cwd: string, argv: string[], gone: Array<'stdout' | 'stderr'>): Promise<Ended> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...argv], { cwd, env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    for (const name of ['stdout', 'stderr'] as const) {
      if (gone.includes(name)) child[name].destroy();
      else child[name].on('data', (chunk) => (name === 'stdout' ? (stdout += chunk) : (stderr += chunk)));
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`forma ${argv.join(' ')} did not end in 20 s`));
    }, 20_000);
    child.on('error', reject);
    child.on('exit', (status, signal) => {
      clearTimeout(timer);
      // The streams that are still read end on their own; give them a turn.
      setImmediate(() => resolve({ status, signal, stdout, stderr }));
    });
  });
}

/** The status the command reaches with both readers there. */
function reached(cwd: string, argv: string[]): number | null {
  return spawnSync(process.execPath, [BIN, ...argv], { cwd, env: env(), encoding: 'utf8', timeout: 20_000 }).status;
}

function noStack(stderr: string): void {
  expect(stderr).not.toContain("Unhandled 'error' event");
  expect(stderr).not.toContain('EPIPE');
  expect(stderr).not.toContain('node:events');
  expect(stderr).not.toMatch(/^\s+at /m);
}

describe.runIf(POSIX)('BB-079: the reader of stdout has gone', () => {
  const cases: Array<[string[], number]> = [
    [['docs', 'core-api'], 0],
    [['explain', 'BUILD-610'], 0],
    [['--version'], 0],
    [['--help'], 0],
    [['--json', 'info'], 0],
    [['check', '--no-types'], 0],
    // A refusal that goes to stdout as JSON: its status is the refusal's.
    [['--json', 'explain', 'NOPE'], 2],
    [['--json', 'nope'], 2],
  ];
  for (const [argv, status] of cases) {
    it(`forma ${argv.join(' ')}: no stack, nothing on stderr, exit ${status}`, async () => {
      const app = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
      expect(reached(app, argv)).toBe(status);
      const r = await withReaderGone(app, argv, ['stdout']);
      noStack(r.stderr);
      expect(r.stderr).toBe('');
      expect(r.signal).toBeNull();
      expect(r.status).toBe(status);
    });
  }
});

describe.runIf(POSIX)('BB-079: the reader of stderr has gone, or both', () => {
  const cases: Array<[string[], number]> = [
    [['explain', 'NOPE'], 2],
    [['nope'], 2],
    [[], 2],
    [['info', '--nope'], 2],
  ];
  for (const [argv, status] of cases) {
    it(`forma ${argv.join(' ') || '(no command)'}: exit ${status}, the status of its refusal`, async () => {
      const app = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
      expect(reached(app, argv)).toBe(status);
      for (const gone of [['stderr'], ['stdout', 'stderr']] as Array<Array<'stdout' | 'stderr'>>) {
        const r = await withReaderGone(app, argv, gone);
        expect(r.signal).toBeNull();
        expect(r.status, gone.join('+')).toBe(status);
        expect(r.stdout).toBe('');
      }
    });
  }

  it('both gone on a command that succeeds: exit 0', async () => {
    const r = await withReaderGone(tempDir(), ['docs', 'core-api'], ['stdout', 'stderr']);
    expect(r.signal).toBeNull();
    expect(r.status).toBe(0);
  });
});

/** Runs the bin with `stream` a file opened for reading only, so that forma's write to it fails with EBADF. */
async function withUnwritable(cwd: string, argv: string[], stream: 'stdout' | 'stderr', nodeArgs: string[] = []): Promise<Ended> {
  const file = path.join(tempDir(), 'read-only');
  writeFileSync(file, '');
  const fd = openSync(file, 'r');
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [...nodeArgs, BIN, ...argv], { cwd, env: env(), stdio: ['ignore', stream === 'stdout' ? fd : 'pipe', stream === 'stderr' ? fd : 'pipe'], timeout: 20_000 });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk) => (stdout += chunk));
      child.stderr?.on('data', (chunk) => (stderr += chunk));
      child.on('error', reject);
      child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
    });
  } finally {
    closeSync(fd);
  }
}

// The integration review of round 3 (2026-12-11): a stream error that is no
// gone reader (a descriptor that takes no writes, a full disk) was thrown
// into BB-069's guard, which drops what arrives after the answer: forma
// printed nothing and exited 0.
describe.runIf(POSIX)('BB-079: an answer that cannot be written is never a success', () => {
  for (const argv of [['docs', 'core-api'], ['--version'], ['--help'], ['mcp', '--help'], ['--json', 'explain', 'BUILD-610']]) {
    it(`forma ${argv.join(' ')}, stdout not writable: one line on stderr, exit 1`, async () => {
      const r = await withUnwritable(tempDir(), argv, 'stdout');
      expect(r.signal).toBeNull();
      expect(r.status).toBe(1);
      expect(r.stderr).toBe('forma: the answer could not be written to stdout (EBADF)\n');
    });
  }

  // Node's stdout on a file drops what a short write did not take and raises no error: the disk fills mid-answer,
  // and the file holds the first part of it. A limit on the file's size (one block, 512 or 1,024 bytes) does the same.
  for (const argv of [['docs', 'core-api'], ['--json', 'docs', 'core-api']]) {
    it(`forma ${argv.join(' ')} > file, which takes only the start of it: one line on stderr, exit 1`, () => {
      const cwd = tempDir();
      const r = spawnSync('sh', ['-c', 'ulimit -f 1; exec "$@" > out', 'sh', process.execPath, BIN, ...argv], { cwd, env: env(), encoding: 'utf8', timeout: 20_000 });
      expect(statSync(path.join(cwd, 'out')).size).toBeLessThanOrEqual(1024);
      expect(r.stderr).toBe('forma: the answer could not be written to stdout (EFBIG)\n');
      expect(r.status).toBe(1);
    });
  }

  it('forma docs core-api > file, which takes all of it: the same bytes as through a pipe, exit 0', () => {
    const cwd = tempDir();
    const piped = spawnSync(process.execPath, [BIN, 'docs', 'core-api'], { cwd, env: env(), encoding: 'utf8', timeout: 20_000 });
    for (const to of ['>', '>>']) {
      const r = spawnSync('sh', ['-c', `exec "$@" ${to} out`, 'sh', process.execPath, BIN, 'docs', 'core-api'], { cwd, env: env(), encoding: 'utf8', timeout: 20_000 });
      expect([r.status, r.stderr]).toEqual([0, '']);
    }
    expect(readFileSync(path.join(cwd, 'out'), 'utf8')).toBe(piped.stdout + piped.stdout);
  });

  it('a warning that Node cannot print on stderr does not fail a run whose answer was written', async () => {
    const cwd = tempDir();
    write(path.join(cwd, 'late.mjs'), "process.once('beforeExit', () => process.emitWarning('late'));\n");
    const r = await withUnwritable(cwd, ['explain', 'BUILD-610'], 'stderr', ['--import', './late.mjs']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('BUILD-610');
  });

  it('a refusal keeps its status, 2: stdout not writable under --json, stderr not writable in text', async () => {
    const json = await withUnwritable(tempDir(), ['--json', 'explain', 'NOPE'], 'stdout');
    expect(json.status).toBe(2);
    expect(json.stderr).toBe('forma: the answer could not be written to stdout (EBADF)\n');
    const text = await withUnwritable(tempDir(), ['explain', 'NOPE'], 'stderr');
    expect(text.status).toBe(2);
    expect(text.stdout).toBe('');
  });
});

describe('BB-079: a reader that stays keeps its answer', () => {
  it('forma docs core-api: the document on stdout, exit 0', async () => {
    const r = await withReaderGone(tempDir(), ['docs', 'core-api'], []);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout.length).toBeGreaterThan(100);
  });
});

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

describe.runIf(POSIX)('BB-079: forma mcp and a client that stops reading', () => {
  it('a closed stdout ends the session as a closed stdin does: exit 0, no stack, no listener warning', async () => {
    const app = appWithCli();
    const child = spawn(process.execPath, [path.join(app, ...BIN_UNDER_ROOT), 'mcp'], { cwd: app, env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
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
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bb-079', version: '0.0.0' } } });
      await initialized;
      send({ method: 'notifications/initialized' });
      // The client stops reading, and keeps stdin open: only stdout tells the server.
      child.stdout.destroy();
      await new Promise((resolve) => setTimeout(resolve, 50));
      for (let id = 2; id < 16; id++) send({ id, method: 'tools/call', params: { name: 'docs', arguments: { target: 'core-api' } } });
      const code = await Promise.race([exited, new Promise<'running'>((resolve) => setTimeout(() => resolve('running'), 10_000))]);
      expect(code, `stderr: ${stderr}`).not.toBe('running');
      noStack(stderr);
      expect(stderr, stderr).not.toContain('MaxListenersExceededWarning');
      expect(stderr.split('\n').filter((l) => l !== '').length, stderr).toBeLessThanOrEqual(1);
      expect(code).toBe(0);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await exited;
      }
    }
  });

  it('a client that reads gets every reply of 14 calls sent at once, in full, and no listener warning', async () => {
    const app = appWithCli();
    const child = spawn(process.execPath, [path.join(app, ...BIN_UNDER_ROOT), 'mcp'], { cwd: app, env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.stdin.on('error', () => {});
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    // Whole frames only: what follows the last line break is a reply still on its way (a frame arrives in more than one chunk).
    const frames = () =>
      stdout
        .split('\n')
        .slice(0, -1)
        .filter((l) => l !== '');
    const until = async (count: number) => {
      for (let waited = 0; frames().length < count && waited < 15_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    };
    try {
      const send = (msg: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bb-079', version: '0.0.0' } } });
      await until(1);
      send({ method: 'notifications/initialized' });
      for (let id = 2; id < 16; id++) send({ id, method: 'tools/call', params: { name: 'docs', arguments: { target: 'core-api' } } });
      await until(15);
      const replies = frames().map((l) => JSON.parse(l) as { id: number; result?: { content: Array<{ text: string }> } });
      expect(replies.map((r) => r.id).sort((a, b) => a - b)).toEqual(Array.from({ length: 15 }, (_, k) => k + 1));
      // Each reply's frame is larger than a stream's 16 KiB mark, and all 14 are whole and equal.
      const texts = replies.filter((r) => r.id > 1).map((r) => r.result?.content[0].text ?? '');
      expect(Math.min(...frames().slice(1).map((l) => l.length))).toBeGreaterThan(16_384);
      expect(texts[0].length).toBeGreaterThan(1_000);
      expect(new Set(texts).size).toBe(1);
      child.stdin.end();
      expect(await Promise.race([exited, new Promise<'running'>((resolve) => setTimeout(() => resolve('running'), 10_000))])).toBe(0);
      expect(stderr).toBe('');
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await exited;
      }
    }
  });
});
