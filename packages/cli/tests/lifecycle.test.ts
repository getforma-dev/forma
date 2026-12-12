// Process lifecycle (plan step 2.3; `npm test -- lifecycle`): process groups, the
// pidfile and the stale-group reap, the stdin-EOF watchdog, forwarded signals
// and the timeout, on a fake long-running child (a node process that starts a
// grandchild and idles). The tests run on Windows too (the cli CI job's
// windows-latest runner), where a tree is stopped with taskkill /T /F; only a
// test that needs POSIX signal delivery is skipped there, with its reason.
// The fake parents run exec.ts under node's type stripping, so those tests need
// a Node that strips types (24; 22 skips them).

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acquireLock,
  ExecTimeout,
  lockFor,
  ownerAlive,
  pidAlive,
  processStartTime,
  ProcessSession,
  readIdentity,
  readPidfile,
  SessionBusy,
  writePidfile,
} from '../src/core/exec.js';
import { write } from './fixtures.js';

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

/** The file, in the parent's directory, whose creation lets the 'finish' job end. */
const FINISH_GATE = 'finish.go';

/**
 * A child that prints its pid and exits 0 once the file named by its argument
 * exists. The test creates that file, so the first run stays alive for as long
 * as the second start takes: on Windows each identity read is a synchronous
 * tasklist plus PowerShell, and a fixed 2.5 s job could end first.
 */
const GATED_JOB = [
  "const fs = require('node:fs');",
  'console.log(String(process.pid));',
  'setInterval(() => {',
  '  if (fs.existsSync(process.argv[1])) process.exit(0);',
  '}, 50);',
].join('\n');

// The first line a parent prints carries the watchdog's pid, so the cleanup can
// wait for it: on Windows a live process whose cwd is a temp dir keeps that
// dir from being removed (EBUSY).
const PARENT = `
import { ProcessSession } from ${JSON.stringify(pathToFileURL(EXEC_TS).href)};
const [mode, pidfile] = process.argv.slice(2);
const s = new ProcessSession({ pidfile, deadline: Date.now() + 120000, watchdog: mode !== 'no-watchdog', forwardSignals: mode === 'signals' });
await s.start();
if (mode === 'finish') {
  const r = await s.run('the short job', process.execPath, ['-e', ${JSON.stringify(GATED_JOB)}, ${JSON.stringify(FINISH_GATE)}], {
    cwd: process.cwd(),
    env: process.env,
    onStdoutLine: (line) => console.log(JSON.stringify({ child: Number(line), grandchild: 0, watchdog: s.watchdogPid })),
  });
  console.log(JSON.stringify({ finished: r.code, signal: r.signal }));
  await s.close();
  process.exit(0);
}
const c = s.spawn(process.execPath, ['-e', ${JSON.stringify(IDLE_TREE)}], {
  cwd: process.cwd(),
  env: process.env,
  onStdoutLine: (line) => console.log(JSON.stringify({ child: c.pid, grandchild: Number(line), watchdog: s.watchdogPid })),
});
setInterval(() => {}, 1000);
`;

/** A second run in its own process: tries to start a session on the pidfile, prints what happened and the owner's identity as it read it. */
const SECOND = `
import { ProcessSession, readIdentity } from ${JSON.stringify(pathToFileURL(EXEC_TS).href)};
const [pidfile, owner, holdMs] = process.argv.slice(2);
const id = readIdentity(Number(owner));
const s = new ProcessSession({ pidfile, deadline: Date.now() + 60000, watchdog: false, forwardSignals: false });
try {
  const r = await s.start();
  console.log(JSON.stringify({ claimed: true, reaped: r.reaped.map((g) => g.pgid), id }));
  await new Promise((r) => setTimeout(r, Number(holdMs || 0)));
  await s.close();
} catch (e) {
  console.log(JSON.stringify({ claimed: false, name: e.name, owner: e.owner, id }));
}
`;

/** Several runs starting together: each spins until the shared start time, then tries to claim. */
const RACER = `
import { ProcessSession } from ${JSON.stringify(pathToFileURL(EXEC_TS).href)};
const [pidfile, goAt] = process.argv.slice(2);
while (Date.now() < Number(goAt)) {}
const s = new ProcessSession({ pidfile, deadline: Date.now() + 60000, watchdog: false, forwardSignals: false });
try {
  await s.start();
  console.log('CLAIMED');
  await new Promise((r) => setTimeout(r, 1000));
  await s.close();
} catch (e) {
  console.log('REFUSED ' + e.name);
}
`;

async function runScript(source: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const dir = tempDir();
  const script = path.join(dir, 'script.mjs');
  write(script, source);
  const p = spawn(process.execPath, [script, ...args], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  procs.push(p);
  let out = '';
  p.stdout!.on('data', (d) => (out += d));
  await new Promise((resolve) => p.on('exit', resolve));
  return out.trim();
}

const started: number[] = [];
const procs: ChildProcess[] = [];
/** Watchdogs and other single processes to stop and wait for. */
const pids: number[] = [];
const dirs: string[] = [];

/**
 * A new empty directory (real path), removed after the test once every process
 * the test started has exited; the removal retries, because on Windows a
 * process that just exited can hold its cwd for a moment (EPERM, EBUSY).
 */
function tempDir(): string {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-')));
  dirs.push(dir);
  return dir;
}

/** Pids cleanup only waits for (killed with their tree), such as a parent's grandchild. */
const waitOnly: number[] = [];

afterEach(async () => {
  const waitOn: number[] = [];
  for (const pid of started.splice(0)) {
    waitOn.push(pid);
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
  for (const p of procs.splice(0)) {
    if (p.pid) waitOn.push(p.pid);
    p.kill('SIGKILL');
  }
  for (const pid of pids.splice(0)) {
    waitOn.push(pid);
    if (!posix) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // gone
      }
    }
  }
  waitOn.push(...waitOnly.splice(0));
  await waitFor(() => waitOn.every((pid) => !pidAlive(pid)), 10_000);
  for (const dir of dirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (err) {
      // Best-effort on Windows only: a dying process can hold the dir past the retries.
      if (posix) throw err;
      console.warn(`lifecycle cleanup: could not remove ${dir}: ${(err as Error).message}`);
    }
  }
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
  const ids = JSON.parse(line) as { child: number; grandchild: number; watchdog: number };
  started.push(ids.child);
  if (ids.watchdog > 0) pids.push(ids.watchdog);
  // The grandchild's cwd is the temp dir: cleanup waits for it too (Windows keeps
  // the dir busy while taskkill /T is still tearing the tree down).
  if (ids.grandchild > 0) waitOnly.push(ids.grandchild);
  const exited = new Promise<NodeJS.Signals | null>((resolve) => parent.on('exit', (_c, sig) => resolve(sig)));
  return { parent, dir, pidfile, exited, lines, ...ids };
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
    expect(p.lines.length).toBe(1);
    // Only now may the first run's job end.
    writeFileSync(path.join(p.dir, FINISH_GATE), '');
    expect(await waitFor(() => p.lines.length > 1, 15_000)).toBe(true);
    expect(JSON.parse(p.lines[1])).toEqual({ finished: 0, signal: null });
    await p.exited;
    expect(p.parent.exitCode).toBe(0);
    expect(existsSync(p.pidfile)).toBe(false);
    expect(existsSync(lockFor(p.pidfile))).toBe(false);
  });

  it('the owner check compares the start time: a live pid that started at another time is not the owner', async () => {
    const p = await startParent('watchdog');
    const record = readPidfile(p.pidfile)!;
    expect(record.ownerStarted).toBeTypeOf('number');
    expect(ownerAlive(record)).toBe(true);
    // On Linux the record also carries the raw start ticks and boot id, which are what is compared there.
    const earlier = record.ownerTicks !== undefined ? { ownerTicks: record.ownerTicks - 360_000 } : {};
    expect(ownerAlive({ ...record, ownerStarted: record.ownerStarted! - 3_600_000, ...earlier })).toBe(false);
  });

  it('never kills a recorded group whose leader started at another time (PID reuse)', async () => {
    const p = await startParent('no-watchdog');
    p.parent.kill('SIGKILL');
    await p.exited;
    const record = readPidfile(p.pidfile)!;
    const actual = processStartTime(p.child);
    expect(actual).not.toBeNull();
    expect(Math.abs(record.groups[0].started - actual!)).toBeLessThanOrEqual(2_000);
    const g = record.groups[0];
    writePidfile(p.pidfile, { ...record, groups: [{ ...g, started: g.started - 3_600_000, ...(g.ticks !== undefined ? { ticks: g.ticks - 360_000 } : {}) }] });
    const next = new ProcessSession({ pidfile: p.pidfile, deadline: Date.now() + 10_000, watchdog: false, forwardSignals: false });
    expect((await next.start()).reaped).toEqual([]);
    expect(pidAlive(p.child)).toBe(true);
    await next.close();
  });

  it('fails closed: an owner whose identity cannot be read is alive, so the second run is refused and the live group stays', async () => {
    const p = await startParent('watchdog');
    const before = readFileSync(p.pidfile, 'utf8');
    // An identity reader that fails for the owner's pid only (ps or PowerShell failing for it).
    const failing = (pid: number) => (pid === p.parent.pid ? { command: null, started: null } : readIdentity(pid));
    const second = new ProcessSession({ pidfile: p.pidfile, deadline: Date.now() + 10_000, watchdog: false, forwardSignals: false, identity: failing });
    const refused = await second.start().then(
      () => null,
      (err: unknown) => err,
    );
    expect(refused).toBeInstanceOf(SessionBusy);
    expect((refused as SessionBusy).owner).toBe(p.parent.pid);
    // The first run holds the start lock for its whole run: the refusal names it, and it stays the first run's.
    expect((refused as SessionBusy).file).toBe(lockFor(p.pidfile));
    await second.close();
    expect(pidAlive(p.child) && pidAlive(p.grandchild)).toBe(true);
    expect(readFileSync(p.pidfile, 'utf8')).toBe(before);
    expect(JSON.parse(readFileSync(lockFor(p.pidfile), 'utf8'))).toMatchObject({ schema: 'forma-cli-lock/1', owner: p.parent.pid });
  });

  it.skipIf(!posix)('a ps that fails for the owner pid, first on PATH, gives SessionBusy in another process, and the live group stays', async () => {
    const p = await startParent('watchdog');
    const bin = tempDir();
    const ps = path.join(bin, 'ps');
    writeFileSync(ps, '#!/bin/sh\nfor a in "$@"; do [ "$a" = "$FAIL_PID" ] && exit 1; done\nPATH="$REAL_PATH" exec ps "$@"\n');
    chmodSync(ps, 0o755);
    const out = await runScript(SECOND, [p.pidfile, String(p.parent.pid)], {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      REAL_PATH: process.env.PATH,
      FAIL_PID: String(p.parent.pid),
    });
    expect(JSON.parse(out)).toMatchObject({ claimed: false, name: 'SessionBusy', owner: p.parent.pid });
    expect(pidAlive(p.child) && pidAlive(p.grandchild)).toBe(true);
    expect(readPidfile(p.pidfile)?.owner).toBe(p.parent.pid);
  });

  it.skipIf(!posix)('without ps on PATH the second run is still refused (Linux reads /proc), and the live group stays', async () => {
    const p = await startParent('watchdog');
    const out = await runScript(SECOND, [p.pidfile, String(p.parent.pid)], { ...process.env, PATH: path.join(tempDir(), 'no-bin') });
    const r = JSON.parse(out) as { claimed: boolean; name: string; owner: number; id: { command: string | null; started: number | null } };
    expect(r).toMatchObject({ claimed: false, name: 'SessionBusy', owner: p.parent.pid });
    if (process.platform === 'linux') {
      // The identity came from /proc: there was no ps to ask.
      expect(r.id.command).toContain(path.basename(process.execPath));
      expect(r.id.started).toBeTypeOf('number');
    }
    expect(pidAlive(p.child) && pidAlive(p.grandchild)).toBe(true);
    expect(readPidfile(p.pidfile)?.owner).toBe(p.parent.pid);
  });

  it.skipIf(!posix)('reap and claim are atomic: a stale group that ignores SIGTERM and three starters give exactly one claim, 20 trials of 20', async () => {
    const IGNORES_TERM = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";
    const trial = async () => {
      const dir = tempDir();
      const pidfile = path.join(dir, 'target', 'forma-cli', 'verify.pid');
      const g = spawn(process.execPath, ['-e', IGNORES_TERM], { detached: true, stdio: 'ignore' });
      started.push(g.pid!);
      await new Promise((r) => setTimeout(r, 300));
      writePidfile(pidfile, {
        schema: 'forma-cli-pids/1',
        owner: 2 ** 22 + 4321,
        ownerCommand: process.execPath,
        groups: [{ pgid: g.pid!, command: process.execPath, started: processStartTime(g.pid!)! }],
      });
      const goAt = String(Date.now() + 800);
      const outs = await Promise.all([0, 1, 2].map(() => runScript(RACER, [pidfile, goAt])));
      return { claims: outs.filter((o) => o === 'CLAIMED').length, outs, staleGone: !pidAlive(g.pid!) };
    };
    const results = [];
    for (let batch = 0; batch < 4; batch++) results.push(...(await Promise.all([0, 1, 2, 3, 4].map(trial))));
    expect(results).toHaveLength(20);
    expect(results.map((r) => r.claims)).toEqual(Array(20).fill(1));
    expect(results.every((r) => r.staleGone)).toBe(true);
  }, 120_000);

  it('the start lock: a live holder refuses with SessionBusy naming the lock; a dead holder\'s lock is removed and taken', async () => {
    const p = await startParent('watchdog');
    const dir = tempDir();
    const lock = lockFor(path.join(dir, 'verify.pid'));
    const holder = readPidfile(p.pidfile)!;
    write(lock, JSON.stringify({ schema: 'forma-cli-lock/1', owner: holder.owner, ownerCommand: holder.ownerCommand, ownerStarted: holder.ownerStarted }));
    const mine = { schema: 'forma-cli-lock/1' as const, owner: process.pid, ownerCommand: process.execPath };
    let err: unknown = null;
    try {
      acquireLock(lock, mine, process.platform, (pid) => readIdentity(pid));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SessionBusy);
    expect(err).toMatchObject({ owner: p.parent.pid, file: lock });
    // A lock whose owner died during its start: stale, removed, then taken.
    write(lock, JSON.stringify({ schema: 'forma-cli-lock/1', owner: 2 ** 22 + 4321, ownerCommand: process.execPath }));
    const release = acquireLock(lock, mine, process.platform, (pid) => readIdentity(pid));
    expect(JSON.parse(readFileSync(lock, 'utf8'))).toMatchObject({ owner: process.pid });
    release();
    expect(existsSync(lock)).toBe(false);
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
    // An injected identity reader: no ps or PowerShell read eats the budget
    // (PowerShell takes 0.3-1 s a read on Windows). The child idles forever, so
    // any budget ends in ExecTimeout; 2 s lets it print its grandchild's pid first.
    const s = new ProcessSession({
      pidfile: path.join(dir, 'verify.pid'),
      deadline: Date.now() + 2_000,
      forwardSignals: false,
      identity: () => ({ command: null, started: null }),
    });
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
    // die: false, so the test process is not the one that dies of it. A spawn
    // while abort() is still stopping the groups is refused at once (before
    // the fix it ran, missed close()'s snapshot and was left running).
    const aborting = s.abort('SIGTERM', false);
    let late: number | null = null;
    try {
      late = s.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: dir, env: process.env }).pid;
      started.push(late);
    } catch (err) {
      expect(String(err)).toMatch(/stopped by SIGTERM/);
    }
    expect(late).toBeNull();
    await aborting;
    expect(s.abortedBy).toBe('SIGTERM');
    expect(await waitFor(() => !pidAlive(c.pid) && !pidAlive(grandchild), 4000)).toBe(true);
    expect(() => s.spawn(process.execPath, ['-e', ''], { cwd: dir, env: process.env })).toThrow(/stopped by SIGTERM/);
    expect(existsSync(pidfile)).toBe(false);
  });
});
