// Process lifecycle (plan step 2.3; `npm test -- lifecycle`): process groups, the
// pidfile and the stale-group reap, the stdin-EOF watchdog, forwarded signals
// and the timeout, on a fake long-running child (a node process that starts a
// grandchild and idles). POSIX semantics are tested here; Windows takes the
// taskkill /T /F path, whose argv is tested in verify.test.ts and which the cli
// CI job's windows-latest runner exercises.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ExecTimeout, pidAlive, ProcessSession, readPidfile, writePidfile } from '../src/core/exec.js';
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

const PARENT = `
import { ProcessSession } from ${JSON.stringify(pathToFileURL(EXEC_TS).href)};
const [mode, pidfile] = process.argv.slice(2);
const s = new ProcessSession({ pidfile, deadline: Date.now() + 120000, watchdog: mode !== 'no-watchdog', forwardSignals: mode === 'signals' });
await s.start();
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

async function startParent(mode: 'watchdog' | 'no-watchdog' | 'signals') {
  const dir = tempDir();
  const script = path.join(dir, 'parent.mjs');
  const pidfile = path.join(dir, 'target', 'forma-cli', 'verify.pid');
  write(script, PARENT);
  const parent = spawn(process.execPath, [script, mode, pidfile], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
  procs.push(parent);
  const line = await new Promise<string>((resolve, reject) => {
    let buf = '';
    parent.stdout!.on('data', (d) => {
      buf += d;
      if (buf.includes('\n')) resolve(buf.split('\n')[0]);
    });
    parent.on('exit', (code) => reject(new Error(`parent exited ${code}`)));
  });
  const ids = JSON.parse(line) as { child: number; grandchild: number };
  started.push(ids.child);
  const exited = new Promise<NodeJS.Signals | null>((resolve) => parent.on('exit', (_c, sig) => resolve(sig)));
  return { parent, pidfile, exited, ...ids };
}

describe.skipIf(!posix || !strips)('lifecycle: a killed or signalled parent leaves no child (POSIX)', () => {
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

  it('SIGTERM to the parent is forwarded: the tree stops, the pidfile goes, the parent dies of SIGTERM', async () => {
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
    await next.close();
    expect(existsSync(p.pidfile)).toBe(false);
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
});
