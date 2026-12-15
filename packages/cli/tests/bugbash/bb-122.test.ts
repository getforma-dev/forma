// BB-122 (bug bash round 4): a forma verify stopped by a signal could print
// nothing, or half of its JSON. It stopped its children and then died of the
// signal at once, while the run was still making its answer: on a quiet
// machine the answer won by a few milliseconds.
//
// A stopped verify writes its whole answer and then dies of the signal. It has
// 3 seconds from when its children are gone; a second signal ends it at once.
//
// The race is decided here, not left to the machine's load: the build script
// leaves a process of its own group holding its stdout, so the run ends when
// that process does, well after the children verify stops.

import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, closeSync, constants, existsSync, openSync, readFileSync, readSync, writeSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pidAlive } from '../../src/core/exec.js';
import { tempDir, write } from '../fixtures.js';
import { stackApp, stubCargo, verifyEnv, WRITES_MANIFEST } from './r3-verify-app.js';

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
const POSIX = process.platform !== 'win32';

/** The build script says it runs (the file MARKER), then runs on until it is stopped. */
const RUNS = "fs.writeFileSync(process.env.MARKER, '');\nsetTimeout(() => {}, 120000);\n";
const BUILD = `const fs = require('fs');\n${RUNS}`;
/** The same, with a process beside it that keeps its stdout open until the file RELEASE is there. */
const HELD = `const fs = require('fs');
const hold = "const fs = require('fs'); setInterval(() => fs.existsSync(process.env.RELEASE) && process.exit(), 50); setTimeout(() => process.exit(), 60000);";
require('child_process').spawn(process.execPath, ['-e', hold], { detached: true, stdio: 'inherit' });
${RUNS}`;
/** The same, and 12 GB of inputs that take no room on the disk: the snapshot after the run reads every byte. */
const SLOW_INPUTS = `const fs = require('fs');
for (let i = 0; i < 200; i++) { fs.writeFileSync('input-' + i, ''); fs.truncateSync('input-' + i, 60 * 1024 * 1024); }
${RUNS}`;
/** A build script with a child of its group that ignores SIGTERM, as MARKER says by its pid. */
const STUBBORN = `const child = "process.on('SIGTERM', () => {}); setTimeout(() => {}, 60000); require('fs').writeFileSync(process.env.MARKER, String(process.pid));";
require('child_process').spawn(process.execPath, ['-e', child], { stdio: 'ignore' });
`;

async function until(cond: () => boolean, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(cond()).toBe(true);
}

interface Run {
  root: string;
  marker: string;
  kill(sig: NodeJS.Signals): void;
  /** Lets the process that holds the build script's stdout go. */
  release(): void;
  /** The first bytes of verify's answer (none come with a `stdout`). */
  answered: Promise<void>;
  /** What verify printed (nothing, with a `stdout`), and the signal it died of. */
  ended: Promise<{ out: string; signal: NodeJS.Signals | null }>;
}

/**
 * A pipe with no room for one byte more: `write` is its write end, for a
 * child's stdout. read() makes room, and gives what was written after the
 * pipe was full, once every writer is gone.
 *
 * It is a FIFO, and nothing but read() reads it. A pipe of Node's own to a
 * child would not do: Node reads a first chunk of it unasked, and when the
 * child ends it throws away what nobody has read.
 */
function fullPipe(): { write: number; read(): Promise<string> } {
  const fifo = path.join(tempDir(), 'stdout');
  execFileSync('mkfifo', [fifo]);
  const from = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
  const unlessFull = <T>(call: () => T): T | null => {
    try {
      return call();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EAGAIN') return null;
      throw e;
    }
  };
  const fill = openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
  for (let size = 65_536; size >= 1; size /= 2) while (unlessFull(() => writeSync(fill, '~'.repeat(size))) !== null);
  // Opened again, for a write end that blocks, as a shell's pipe does.
  const write = openSync(fifo, constants.O_WRONLY);
  closeSync(fill);
  const read = async () => {
    closeSync(write);
    const buffer = Buffer.alloc(65_536);
    const chunks: Buffer[] = [];
    for (;;) {
      const n = unlessFull(() => readSync(from, buffer));
      if (n === 0) break;
      if (n === null) await new Promise((r) => setTimeout(r, 10));
      else chunks.push(Buffer.from(buffer.subarray(0, n)));
    }
    closeSync(from);
    return Buffer.concat(chunks).toString().replace(/^~+/, '');
  };
  return { write, read };
}

/** Runs `body` beside a forma verify whose build script (or server, in verify full) is running. `stdout`: a file descriptor for verify's stdout. */
async function running(build: string, form: 'json' | 'text', body: (run: Run) => Promise<void>, { stdout, server }: { stdout?: number; server?: string } = {}): Promise<void> {
  const root = stackApp(build);
  let bin: string | undefined;
  if (server !== undefined) {
    const executable = path.join(root, 'target', 'debug', 'app');
    write(executable, server);
    chmodSync(executable, 0o755);
    bin = stubCargo(`printf '%s\\n' '${JSON.stringify({ reason: 'compiler-artifact', manifest_path: path.join(root, 'Cargo.toml'), target: { kind: ['bin'], name: 'app' }, executable, fresh: true })}'\nexit 0`);
  }
  const marker = path.join(tempDir(), 'started');
  const release = path.join(tempDir(), 'release');
  const env = { ...verifyEnv(bin), FORMA_CLI_REEXEC: '1', MARKER: marker, RELEASE: release };
  const argv = [BIN, 'verify', server === undefined ? 'build' : 'full', ...(form === 'json' ? ['--json'] : [])];
  const child = spawn(process.execPath, argv, { cwd: root, env, stdio: ['ignore', stdout ?? 'pipe', 'ignore'] });
  let out = '';
  child.stdout?.on('data', (chunk) => (out += chunk));
  const answered = new Promise<void>((resolve) => child.stdout?.once('data', () => resolve()));
  const ended = new Promise<{ out: string; signal: NodeJS.Signals | null }>((resolve) => child.on('close', (_code, signal) => resolve({ out, signal })));
  try {
    await until(() => existsSync(marker));
    await body({ root, marker, kill: (sig) => void child.kill(sig), release: () => write(release, ''), answered, ended });
  } finally {
    write(release, '');
    child.kill('SIGKILL');
  }
}

/** Resolves once verify has stopped its children: it lets its lock go last. */
const childrenGone = (run: Run) => until(() => !existsSync(path.join(run.root, 'target', 'forma-cli', 'verify.pid.lock')));

const answerOf = (out: string) => JSON.parse(out) as { steps: Record<string, string>; info: string[]; next: string[] };

describe.skipIf(!POSIX)('BB-122: a stopped verify writes its answer before it dies of the signal', () => {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    it(`${sig}: the whole JSON, when it is ready after the children are gone`, async () => {
      await running(HELD, 'json', async (run) => {
        run.kill(sig);
        await childrenGone(run);
        run.release();
        const end = await run.ended;
        expect(end.signal).toBe(sig);
        expect(answerOf(end.out)).toMatchObject({ steps: { build: 'stopped' }, info: [`stopped by ${sig}; nothing after it ran`], next: ['Run forma verify build again'] });
      });
    }, 60_000);
  }

  it('the whole text too', async () => {
    await running(HELD, 'text', async (run) => {
      run.kill('SIGTERM');
      await childrenGone(run);
      run.release();
      const end = await run.ended;
      expect(end.signal).toBe('SIGTERM');
      expect(end.out).toContain('\nforma verify build: stopped\n');
      expect(end.out).toContain('\nnext: Run forma verify build again\n');
    });
  }, 60_000);

  it('and dies as soon as the answer is out, in the server step too', async () => {
    await running(WRITES_MANIFEST(), 'json', async (run) => {
      run.kill('SIGTERM');
      await run.answered;
      const answered = Date.now();
      const end = await run.ended;
      expect(end.signal).toBe('SIGTERM');
      expect(answerOf(end.out).steps).toMatchObject({ cargo: 'ok', bind: 'stopped' });
      expect(Date.now() - answered).toBeLessThan(2_500);
    }, { server: '#!/bin/sh\n: > "$MARKER"\nsleep 120\n' });
  }, 60_000);

  it('a pipe whose reader is slow gets all of it', async () => {
    const pipe = fullPipe();
    await running(BUILD, 'json', async (run) => {
      run.kill('SIGTERM');
      await childrenGone(run);
      // Well inside the 3 seconds verify waits, so that a runner that stalls here still reads in time.
      await new Promise((r) => setTimeout(r, 400));
      // Not one byte of the answer is in the pipe yet, so it is there only if verify waits.
      const out = await pipe.read();
      expect((await run.ended).signal).toBe('SIGTERM');
      expect(answerOf(out).steps).toEqual({ build: 'stopped' });
    }, { stdout: pipe.write });
  }, 60_000);

  it('every process of the children is gone before the lock is, and the answer comes after', async () => {
    await running(STUBBORN, 'json', async (run) => {
      await until(() => readFileSync(run.marker, 'utf8') !== '');
      const killed = Date.now();
      run.kill('SIGTERM');
      await childrenGone(run);
      // It ignores SIGTERM, so it is there until the SIGKILL 1.5 s later.
      expect(Date.now() - killed).toBeGreaterThan(1_000);
      await until(() => !pidAlive(Number(readFileSync(run.marker, 'utf8'))));
      const end = await run.ended;
      expect(end.signal).toBe('SIGTERM');
      expect(answerOf(end.out).steps).toEqual({ build: 'stopped' });
    });
  }, 60_000);

  it('an answer that is not out 3 seconds after the children are gone is given up', async () => {
    await running(HELD, 'json', async (run) => {
      run.kill('SIGTERM');
      await childrenGone(run);
      const gone = Date.now();
      const end = await run.ended;
      expect(end).toEqual({ out: '', signal: 'SIGTERM' });
      expect(Date.now() - gone).toBeGreaterThan(2_000);
    });
  }, 60_000);

  it('so is one whose inputs take longer than that to read', async () => {
    await running(SLOW_INPUTS, 'json', async (run) => {
      run.kill('SIGTERM');
      expect(await run.ended).toEqual({ out: '', signal: 'SIGTERM' });
    });
  }, 60_000);

  it('a second signal while the answer is made ends it at once', async () => {
    await running(HELD, 'json', async (run) => {
      run.kill('SIGTERM');
      await childrenGone(run);
      // The lock goes a moment before the signal handlers do, and a SIGINT between the two is lost: so more than one.
      const again = setInterval(() => run.kill('SIGINT'), 50);
      try {
        expect(await run.ended).toEqual({ out: '', signal: 'SIGINT' });
      } finally {
        clearInterval(again);
      }
    });
  }, 60_000);
});
