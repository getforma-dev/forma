// The start lock under every interleaving (FX-242 round 3): deterministic,
// with the real exec.ts code. node:fs is wrapped so a hook runs before and
// after each operation on the lock, the break mutex or the pidfile; at chosen
// points a hook starts another run in the middle of the first. acquireLock is
// synchronous, so a run started inside a hook takes its whole lock step there;
// its reap and claim continue after an await, interleaved with the others.
//
// Every schedule starts from a stale lock and a stale pidfile (their owner is
// dead), with 3 and with 4 runs. Exactly one run may hold the lock and the
// pidfile at the end; every other run is refused (SessionBusy); nothing but
// the stale lock, the stale pidfile and a run's own break mutex is ever
// unlinked.

import { spawn, type ChildProcess } from 'node:child_process';
import * as realFs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

type Phase = 'before' | 'after';
const hook: { fn: ((op: string, files: string[], phase: Phase) => void) | null } = { fn: null };

vi.mock('node:fs', async (orig) => {
  const real = (await orig()) as typeof import('node:fs');
  const wrap =
    (name: 'readFileSync' | 'linkSync' | 'unlinkSync' | 'statSync') =>
    (...args: unknown[]) => {
      const files = args.filter((a): a is string => typeof a === 'string');
      hook.fn?.(name, files, 'before');
      try {
        return (real[name] as (...a: unknown[]) => unknown)(...args);
      } finally {
        hook.fn?.(name, files, 'after');
      }
    };
  const mocked = {
    ...real,
    readFileSync: wrap('readFileSync'),
    linkSync: wrap('linkSync'),
    unlinkSync: wrap('unlinkSync'),
    statSync: wrap('statSync'),
  };
  return { ...mocked, default: mocked };
});

const { acquireLock, BREAK_STALE_MS, breakMutexFor, claimSession, lockFor, readPidfile, SessionBusy } = await import('../src/core/exec.js');
type Owner = import('../src/core/exec.js').Owner;

/** A pid that is not alive. */
const DEAD = 2 ** 22 + 4321;
const DEAD_GROUP = 2 ** 22 + 4322;

/** Live processes whose pids stand for the other runs (each run needs a live pid that is not this process). */
const idlers: ChildProcess[] = [];
let owners: Owner[] = [];

beforeAll(async () => {
  for (let i = 0; i < 4; i++) idlers.push(spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }));
  await Promise.all(idlers.map((p) => new Promise((r) => p.once('spawn', r))));
  owners = idlers.map((p, i) => ({ owner: p.pid!, ownerCommand: 'node', ownerStarted: 1_000_000 + i * 10_000 }));
});

afterAll(() => {
  for (const p of idlers) p.kill('SIGKILL');
});

/** Every run's identity reads as it was recorded; the dead pids are not alive anyway. */
const read = (pid: number) => {
  const o = owners.find((x) => x.owner === pid);
  return o ? { command: 'node', started: o.ownerStarted! } : { command: null, started: null };
};
const noWait = { wait: () => {} };

const STALE_LOCK = `${JSON.stringify({ schema: 'forma-cli-lock/1', owner: DEAD, ownerCommand: 'node', ownerStarted: 5 })}\n`;
const STALE_PIDS = `${JSON.stringify({ schema: 'forma-cli-pids/1', owner: DEAD, ownerCommand: 'node', ownerStarted: 5, groups: [{ pgid: DEAD_GROUP, command: 'node', started: 5 }] })}\n`;

function staleApp(): { pidfile: string; lock: string; mutex: string } {
  const dir = realFs.mkdtempSync(path.join(realFs.realpathSync.native(tmpdir()), 'forma-lock-race-'));
  const pidfile = path.join(dir, 'target', 'forma-cli', 'verify.pid');
  realFs.mkdirSync(path.dirname(pidfile), { recursive: true });
  realFs.writeFileSync(lockFor(pidfile), STALE_LOCK);
  realFs.writeFileSync(pidfile, STALE_PIDS);
  return { pidfile, lock: lockFor(pidfile), mutex: breakMutexFor(lockFor(pidfile)) };
}

interface Outcome {
  held: number[];
  refused: number[];
  /** What was unlinked from the lock, the pidfile and the mutex, in order. */
  unlinked: Array<{ file: 'lock' | 'pidfile' | 'mutex'; text: string | null }>;
  lock: string | null;
  pidfile: string | null;
  mutexLeft: boolean;
  ops: number;
}

/**
 * Runs `n` starters on a stale app. Starter 0 starts at once; starter k (k >= 1)
 * starts inside the hook at global operation point launchAt[k - 1] (points
 * are the moments before each lock, mutex or pidfile operation, over all
 * starters, in time order). A starter whose point never comes starts after
 * the others settle.
 */
async function schedule(n: number, launchAt: number[]): Promise<Outcome> {
  const app = staleApp();
  const kinds = new Map<string, 'lock' | 'pidfile' | 'mutex'>([
    [app.lock, 'lock'],
    [app.pidfile, 'pidfile'],
    [app.mutex, 'mutex'],
  ]);
  const out: Outcome = { held: [], refused: [], unlinked: [], lock: null, pidfile: null, mutexLeft: false, ops: 0 };
  const running: Promise<void>[] = [];
  let next = 0;
  const starter = (k: number) =>
    claimSession(app.pidfile, owners[k], process.platform, read, noWait).then(
      () => void out.held.push(k),
      (err: unknown) => {
        if (!(err instanceof SessionBusy)) throw err;
        out.refused.push(k);
      },
    );
  const launch = () => {
    next++;
    running.push(starter(next));
  };
  hook.fn = (op, files, phase) => {
    const kind = files.map((f) => kinds.get(f)).find(Boolean);
    if (!kind) return;
    if (op === 'unlinkSync' && phase === 'before') {
      let text: string | null = null;
      try {
        text = realFs.readFileSync(files[0], 'utf8');
      } catch {
        // already gone
      }
      out.unlinked.push({ file: kind, text });
    }
    // Points are the moments before each operation (the moment after one is the moment before the next).
    if (phase !== 'before') return;
    out.ops++;
    while (next < n - 1 && launchAt[next] === out.ops) launch();
  };
  try {
    running.push(starter(0));
    for (let settled = 0; settled < running.length; ) {
      const len = running.length;
      await Promise.all(running.slice(settled));
      settled = len;
      if (settled === running.length && next < n - 1) launch();
    }
  } finally {
    hook.fn = null;
  }
  const text = (f: string) => (realFs.existsSync(f) ? realFs.readFileSync(f, 'utf8') : null);
  out.lock = text(app.lock);
  out.pidfile = text(app.pidfile);
  out.mutexLeft = realFs.existsSync(app.mutex);
  realFs.rmSync(path.dirname(path.dirname(path.dirname(app.pidfile))), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return out;
}

/** The invariants of one schedule. */
function check(n: number, o: Outcome, label: string): void {
  const ctx = `${label}: ${JSON.stringify(o)}`;
  expect(o.held, ctx).toHaveLength(1);
  expect([...o.held, ...o.refused].sort(), ctx).toEqual([...Array(n).keys()]);
  const holder = owners[o.held[0]];
  // The holder's lock and pidfile are on disk, untouched.
  expect(JSON.parse(o.lock!), ctx).toMatchObject({ schema: 'forma-cli-lock/1', owner: holder.owner });
  expect(readPidfile('', o.pidfile!), ctx).toMatchObject({ owner: holder.owner, groups: [] });
  // Only the stale lock and the stale pidfile were ever unlinked (and break mutexes).
  for (const u of o.unlinked) {
    if (u.file === 'lock') expect(u.text, ctx).toBe(STALE_LOCK);
    if (u.file === 'pidfile') expect(u.text, ctx).toBe(STALE_PIDS);
  }
  expect(o.unlinked.filter((u) => u.file === 'lock'), ctx).toHaveLength(1);
  expect(o.mutexLeft, ctx).toBe(false);
}

describe('the start lock: deterministic interleavings from a stale lock and a stale pidfile', () => {
  it('one starter alone breaks the stale lock, reaps the stale pidfile and holds both', async () => {
    const o = await schedule(1, []);
    check(1, o, 'solo');
    expect(o.unlinked.map((u) => u.file)).toEqual(['lock', 'mutex', 'pidfile']);
  });

  it('3 starters, every pair of start points: exactly one holds, and no live file is deleted', async () => {
    const solo = (await schedule(1, [])).ops;
    // Past solo + 8 points every later starter only finds the lock held.
    const max = solo + 8;
    let schedules = 0;
    for (let a = 1; a <= max; a++) {
      for (let b = a; b <= max; b++) {
        check(3, await schedule(3, [a, b]), `3 starters at ${a},${b}`);
        schedules++;
      }
    }
    expect(schedules).toBeGreaterThan(200);
  }, 120_000);

  it('4 starters, every triple of distinct start points: exactly one holds, and no live file is deleted', async () => {
    const solo = (await schedule(1, [])).ops;
    // Distinct points (two starters at one point are in the 3-starter sweep), over the solo run and one point past it.
    const max = solo + 1;
    let schedules = 0;
    for (let a = 1; a <= max; a++) {
      for (let b = a + 1; b <= max; b++) {
        for (let c = b + 1; c <= max; c++) {
          check(4, await schedule(4, [a, b, c]), `4 starters at ${a},${b},${c}`);
          schedules++;
        }
      }
    }
    expect(schedules).toBeGreaterThan(300);
  }, 300_000);
});

describe('the review probe (re-review 2, B2), adapted to the exclusive lock', () => {
  /** Runs `action` once, at the first operation that matches. */
  const at = (match: (op: string, files: string[], phase: Phase) => boolean, action: () => void) => {
    let done = false;
    hook.fn = (op, files, phase) => {
      if (done || !match(op, files, phase)) return;
      done = true;
      action();
    };
  };
  const tag = (k: number) => ({ schema: 'forma-cli-lock/1' as const, ...owners[k] });

  it('stale lock and three starters: B has read the stale lock; A breaks and takes it, then C arrives inside B\'s break: only A holds', () => {
    const { lock, mutex } = staleApp();
    let releaseA: (() => void) | null = null;
    let cErr: unknown = null;
    let bErr: unknown = null;
    // B's first read of the stale lock is done: A runs whole (breaks it under the mutex and takes the lock).
    at(
      (op, files, phase) => op === 'readFileSync' && files[0] === lock && phase === 'after',
      () => {
        hook.fn = null;
        releaseA = acquireLock(lock, tag(0), process.platform, read, noWait);
        // C arrives when B takes the break mutex (B still thinks the lock is stale).
        at(
          (op, files, phase) => op === 'linkSync' && files[1] === mutex && phase === 'after',
          () => {
            hook.fn = null;
            try {
              acquireLock(lock, tag(2), process.platform, read, noWait);
            } catch (e) {
              cErr = e;
            }
          },
        );
      },
    );
    try {
      acquireLock(lock, tag(1), process.platform, read, noWait);
    } catch (e) {
      bErr = e;
    }
    hook.fn = null;
    expect(releaseA).not.toBeNull();
    expect(bErr).toBeInstanceOf(SessionBusy);
    expect(cErr).toBeInstanceOf(SessionBusy);
    expect(bErr).toMatchObject({ owner: owners[0].owner, file: lock });
    expect(cErr).toMatchObject({ owner: owners[0].owner, file: lock });
    // A's lock is still there: B's re-read under the mutex saw A's bytes and left them.
    expect(JSON.parse(realFs.readFileSync(lock, 'utf8'))).toMatchObject({ owner: owners[0].owner });
    expect(realFs.existsSync(mutex)).toBe(false);
  });

  it('stale lock and stale pidfile: starters arriving inside the holder\'s reap and claim are refused, and the holder\'s pidfile stands', async () => {
    const { pidfile, lock } = staleApp();
    const refused: Array<Promise<unknown>> = [];
    const late = (k: number) => {
      refused.push(claimSession(pidfile, owners[k], process.platform, read, noWait).then(() => null, (e: unknown) => e));
    };
    // B arrives when A reads the stale pidfile; C when A unlinks it; D when A links its claim.
    const points: Array<[(op: string, files: string[], phase: Phase) => boolean, number]> = [
      [(op, f, ph) => op === 'readFileSync' && f[0] === pidfile && ph === 'after', 1],
      [(op, f, ph) => op === 'unlinkSync' && f[0] === pidfile && ph === 'after', 2],
      [(op, f, ph) => op === 'linkSync' && f[1] === pidfile && ph === 'before', 3],
    ];
    hook.fn = (op, files, phase) => {
      const i = points.findIndex(([m]) => m(op, files, phase));
      if (i < 0) return;
      const [, k] = points.splice(i, 1)[0];
      late(k);
    };
    const a = await claimSession(pidfile, owners[0], process.platform, read, noWait);
    const errs = await Promise.all(refused);
    hook.fn = null;
    expect(points).toEqual([]);
    expect(errs).toHaveLength(3);
    for (const e of errs) expect(e).toMatchObject({ name: 'SessionBusy', owner: owners[0].owner, file: lock });
    expect(readPidfile(pidfile)).toMatchObject({ owner: owners[0].owner, groups: [] });
    expect(a.reap.previous).toMatchObject({ owner: DEAD });
    // The lock is held for the whole run, not only for the start.
    expect(JSON.parse(realFs.readFileSync(lock, 'utf8'))).toMatchObject({ schema: 'forma-cli-lock/1', owner: owners[0].owner });
    expect(await claimSession(pidfile, owners[1], process.platform, read, noWait).then(() => null, (e: unknown) => e)).toMatchObject({ name: 'SessionBusy', file: lock });
    a.release();
    expect(realFs.existsSync(lock)).toBe(false);
  });
});

describe('the break mutex', () => {
  it('a break mutex older than 10 s is stale and is broken; a fresh one is left to its holder', () => {
    expect(BREAK_STALE_MS).toBe(10_000);
    const { lock, mutex } = staleApp();
    realFs.writeFileSync(mutex, 'a breaker that died holding it\n');
    // Fresh (5 s old): another breaker holds it; this run never takes the lock and leaves the mutex alone.
    const now = Date.now();
    realFs.utimesSync(mutex, new Date(now - 5_000), new Date(now - 5_000));
    let err: unknown = null;
    try {
      acquireLock(lock, { schema: 'forma-cli-lock/1', ...owners[0] }, process.platform, read, { ...noWait, now: () => now });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SessionBusy);
    expect(realFs.readFileSync(mutex, 'utf8')).toBe('a breaker that died holding it\n');
    expect(realFs.readFileSync(lock, 'utf8')).toBe(STALE_LOCK);
    // 11 s old: stale; it is unlinked, the stale lock is broken under a new mutex, and the lock is taken.
    realFs.utimesSync(mutex, new Date(now - 11_000), new Date(now - 11_000));
    const release = acquireLock(lock, { schema: 'forma-cli-lock/1', ...owners[0] }, process.platform, read, { ...noWait, now: () => now });
    expect(JSON.parse(realFs.readFileSync(lock, 'utf8'))).toMatchObject({ owner: owners[0].owner });
    expect(realFs.existsSync(mutex)).toBe(false);
    release();
    expect(realFs.existsSync(lock)).toBe(false);
  });
});
