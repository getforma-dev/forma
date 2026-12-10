// Process lifecycle (plan step 2.3; `npm test -- lifecycle`): process groups, the
// pidfile and the stale-group reap, the stdin-EOF watchdog, forwarded signals
// and the timeout, on a fake long-running child (a node process that starts a
// grandchild and idles). The tests run on Windows too (the cli CI job's
// windows-latest runner), where a tree is stopped with taskkill /T /F; only a
// test that needs POSIX signal delivery is skipped there, with its reason.
// The fake parents run exec.ts under node's type stripping, so those tests need
// a Node that strips types (24; 22 skips them).

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ExecTimeout,
  ownerAlive,
  pidAlive,
  processStartTime,
  ProcessSession,
  readPidfile,
  SessionBusy,
  writePidfile,
} from '../src/core/exec.js';
import { tempDir, write } from './fixtures.js';

const EXEC_TS = fileURLToPath(new URL('../src/core/exec.ts', import.meta.url));
const posix = process.platform !== 'win32';
const strips = Boolean((process as { features?: { typescript?: unknown } }).features?.typescript);

/** A child that starts a grandchild in its own group (not detached), prints its pid and idles. */
const IDLE_TREE = [
  "const { spawn } = require('node:child_process');",
  "const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
  'console.log(String(g.pid));',
  'setInterval(() => {}, 1000);',
].join('\n');

/** A child that prints its pid and exits 0 after 2.5 s. */
const SHORT_JOB = "console.log(String(process.pid)); setTimeout(() => process.exit(0), 2500);";

const PARENT = `
import { ProcessSession } from ${JSON.stringify(pathToFileURL(EXEC_TS).href)};
const [mode, pidfile] = process.argv.slice(2);
const s = new ProcessSession({ pidfile, deadline: Date.now() + 120000, watchdog: mode !== 'no-watchdog', forwardSignals: mode === 'signals' });
await s.start();
if (mode === 'finish') {
  const r = await s.run('the short job', process.execPath, ['-e', ${JSON.stringify(SHORT_JOB)}], {
    cwd: process.cwd(),
    env: process.env,
    onStdoutLine: (line) => console.log(JSON.stringify({ child: Number(line), grandchild: 0 })),
  });
  console.log(JSON.stringify({ finished: r.code, signal: r.signal }));
  await s.close();
  process.exit(0);
}
const c = s.spawn(process.execPath, ['-e', ${JSON.stringify(IDLE_TREE)}], {
  cwd: process.cwd(),
  env: process.env,
  onStdoutLine: (line) => console.log(JSON.stringify({ child: c.pid, grandchild: Number(line) })),
});
setInterval(() => {}, 1000);
`;

const started: number[] = [];
const procs: ChildProcess[] = [];

afterEach(() => {
  for (const pid of started.splice(0)) {
    if (!posix) {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      continue;
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // gone
    }
  }
  for (const p of procs.splice(0)) p.kill('SIGKILL');
});

async function waitFor(cond: () => boolean, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return cond();
}

async function startParent(mode: 'watchdog' | 'no-watchdog' | 'signals' | 'finish') {
  const dir = tempDir();
  const script = path.join(dir, 'parent.mjs');
  const pidfile = path.join(dir, 'target', 'forma-cli', 'verify.pid');
  write(script, PARENT);
  const parent = spawn(process.execPath, [script, mode, pidfile], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
  procs.push(parent);
  const lines: string[] = [];
  const line = await new Promise<string>((resolve, reject) => {
    let buf = '';
    parent.stdout!.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        lines.push(buf.slice(0, i).replace(/\r$/, ''));
        buf = buf.slice(i + 1);
      }
      if (lines.length) resolve(lines[0]);
    });
    parent.on('exit', (code) => reject(new Error(`parent exited ${code}`)));
  });
  const ids = JSON.parse(line) as { child: number; grandchild: number };
  started.push(ids.child);
  const exited = new Promise<NodeJS.Signals | null>((resolve) => parent.on('exit', (_c, sig) => resolve(sig)));
  return { parent, pidfile, exited, lines, ...ids };
}

describe.skipIf(!strips)('lifecycle: a killed or signalled parent leaves no child', () => {
  it('records each child group in the pidfile', async () => {
    const p = await startParent('watchdog');
    const data = readPidfile(p.pidfile)!;
    expect(data.owner).toBe(p.parent.pid);
    expect(data.groups.map((g) => g.pgid)).toEqual([p.child]);
    expect(path.basename(data.groups[0].command)).toMatch(/^node/);
  });

  it('kill -9 of the parent: the stdin-EOF watchdog stops the whole tree', async () => {
    const p = await startParent('watchdog');
    expect(pidAlive(p.child) && pidAlive(p.grandchild)).toBe(true);
    p.parent.kill('SIGKILL');
    expect(await waitFor(() => !pidAlive(p.child) && !pidAlive(p.grandchild), 6000)).toBe(true);
  });

  // Windows has no POSIX signal delivery: ChildProcess.kill('SIGTERM') there is
  // TerminateProcess, which no handler sees, so there is nothing to forward.
  it.skipIf(!posix)('SIGTERM to the parent is forwarded: the tree stops, the pidfile goes, the parent dies of SIGTERM', async () => {
    const p = await startParent('signals');
    p.parent.kill('SIGTERM');
    expect(await p.exited).toBe('SIGTERM');
    expect(await waitFor(() => !pidAlive(p.child) && !pidAlive(p.grandchild), 4000)).toBe(true);
    expect(existsSync(p.pidfile)).toBe(false);
  });

  it('without a watchdog an orphan survives, and the next run reaps its group from the pidfile', async () => {
    const p = await startParent('no-watchdog');
    p.parent.kill('SIGKILL');
    await p.exited;
    await new Promise((r) => setTimeout(r, 300));
    expect(pidAlive(p.child) && pidAlive(p.grandchild)).toBe(true);
    const next = new ProcessSession({ pidfile: p.pidfile, deadline: Date.now() + 10_000, watchdog: false, forwardSignals: false });
    const reaped = await next.start();
    expect(reaped.reaped.map((g) => g.pgid)).toEqual([p.child]);
    expect(await waitFor(() => !pidAlive(p.child) && !pidAlive(p.grandchild), 4000)).toBe(true);
    // The stale pidfile of the dead owner is replaced by this run's claim.
    expect(readPidfile(p.pidfile)).toMatchObject({ owner: process.pid, groups: [] });
    await next.close();
    expect(existsSync(p.pidfile)).toBe(false);
  });

  it('a second run while the first is alive is refused (SessionBusy), and the first finishes untouched', async () => {
    const p = await startParent('finish');
    const before = readFileSync(p.pidfile, 'utf8');
    expect(JSON.parse(before)).toMatchObject({ owner: p.parent.pid, groups: [{ pgid: p.child }] });
    const second = new ProcessSession({ pidfile: p.pidfile, deadline: Date.now() + 10_000, watchdog: false, forwardSignals: false });
    const refused = await second.start().then(
      () => null,
      (err: unknown) => err,
    );
    expect(refused).toBeInstanceOf(SessionBusy);
    expect((refused as SessionBusy).owner).toBe(p.parent.pid);
    await second.close();
    // Nothing of the first run was stopped or rewritten.
    expect(pidAlive(p.child)).toBe(true);
    expect(readFileSync(p.pidfile, 'utf8')).toBe(before);
    expect(await waitFor(() => p.lines.length > 1, 15_000)).toBe(true);
    expect(JSON.parse(p.lines[1])).toEqual({ finished: 0, signal: null });
    await p.exited;
    expect(p.parent.exitCode).toBe(0);
    expect(existsSync(p.pidfile)).toBe(false);
  });

  it('the owner check compares the start time: a live pid that started at another time is not the owner', async () => {
    const p = await startParent('watchdog');
    const record = readPidfile(p.pidfile)!;
    expect(record.ownerStarted).toBeTypeOf('number');
    expect(ownerAlive(record)).toBe(true);
    expect(ownerAlive({ ...record, ownerStarted: record.ownerStarted! - 3_600_000 })).toBe(false);
  });

  it('never kills a recorded group whose leader started at another time (PID reuse)', async () => {
    const p = await startParent('no-watchdog');
    p.parent.kill('SIGKILL');
    await p.exited;
    const record = readPidfile(p.pidfile)!;
    const actual = processStartTime(p.child);
    expect(actual).not.toBeNull();
    expect(Math.abs(record.groups[0].started - actual!)).toBeLessThanOrEqual(2_000);
    writePidfile(p.pidfile, { ...record, groups: [{ ...record.groups[0], started: record.groups[0].started - 3_600_000 }] });
    const next = new ProcessSession({ pidfile: p.pidfile, deadline: Date.now() + 10_000, watchdog: false, forwardSignals: false });
    expect((await next.start()).reaped).toEqual([]);
    expect(pidAlive(p.child)).toBe(true);
    await next.close();
  });

  it('never kills a recorded group whose leader runs another command (PID reuse)', async () => {
    const p = await startParent('no-watchdog');
    p.parent.kill('SIGKILL');
    await p.exited;
    const record = readPidfile(p.pidfile)!;
    writePidfile(p.pidfile, { ...record, groups: [{ ...record.groups[0], command: 'cargo' }] });
    const next = new ProcessSession({ pidfile: p.pidfile, deadline: Date.now() + 10_000, watchdog: false, forwardSignals: false });
    expect((await next.start()).reaped).toEqual([]);
    expect(pidAlive(p.child)).toBe(true);
    await next.close();
  });

});

describe('lifecycle: one session in this process', () => {
  it('a run past the deadline throws ExecTimeout and stops the group', async () => {
    const dir = tempDir();
    const s = new ProcessSession({ pidfile: path.join(dir, 'verify.pid'), deadline: Date.now() + 400, forwardSignals: false });
    await s.start();
    let pid = 0;
    const run = s.run('the idle tree', process.execPath, ['-e', IDLE_TREE], {
      cwd: dir,
      env: process.env,
      onStdoutLine: (line) => (pid = Number(line)),
    });
    await expect(run).rejects.toBeInstanceOf(ExecTimeout);
    await s.close();
    expect(pid).toBeGreaterThan(0);
    expect(await waitFor(() => !pidAlive(pid), 3000)).toBe(true);
    expect(existsSync(path.join(dir, 'verify.pid'))).toBe(false);
  });

  it('close() stops every live group and removes the pidfile', async () => {
    const dir = tempDir();
    const pidfile = path.join(dir, 'verify.pid');
    const s = new ProcessSession({ pidfile, deadline: Date.now() + 30_000, forwardSignals: false });
    await s.start();
    const c = s.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: dir, env: process.env });
    started.push(c.pid);
    expect(JSON.parse(readFileSync(pidfile, 'utf8')).groups.map((g: { pgid: number }) => g.pgid)).toEqual([c.pid]);
    await s.close();
    expect(await waitFor(() => !pidAlive(c.pid), 3000)).toBe(true);
    expect(existsSync(pidfile)).toBe(false);
  });

  it('a forwarded signal stops every group, and the session spawns nothing more', async () => {
    const dir = tempDir();
    const pidfile = path.join(dir, 'verify.pid');
    const s = new ProcessSession({ pidfile, deadline: Date.now() + 30_000, forwardSignals: false });
    await s.start();
    let grandchild = 0;
    const c = s.spawn(process.execPath, ['-e', IDLE_TREE], { cwd: dir, env: process.env, onStdoutLine: (line) => (grandchild = Number(line)) });
    started.push(c.pid);
    expect(await waitFor(() => grandchild > 0, 5000)).toBe(true);
    // die: false, so the test process is not the one that dies of it.
    await s.abort('SIGTERM', false);
    expect(s.abortedBy).toBe('SIGTERM');
    expect(await waitFor(() => !pidAlive(c.pid) && !pidAlive(grandchild), 4000)).toBe(true);
    expect(() => s.spawn(process.execPath, ['-e', ''], { cwd: dir, env: process.env })).toThrow(/stopped by SIGTERM/);
    expect(existsSync(pidfile)).toBe(false);
  });
});
