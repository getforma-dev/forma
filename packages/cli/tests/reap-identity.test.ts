// BB-004 (bug bash T2.1): verify reaps only the process groups it recorded
// with a full identity. A pidfile group without a start time (or with half a
// Linux identity) is never this CLI's record and is never reaped: fail closed.

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readPidfile, reapStale } from '../src/core/exec.js';
import { tempDir } from './fixtures.js';

const POSIX = process.platform !== 'win32';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('a pidfile record without a full identity is never reaped (BB-004)', () => {
  it('readPidfile drops a group with no start time', () => {
    const parsed = readPidfile('', JSON.stringify({ schema: 'forma-cli-pids/1', owner: 999999, ownerCommand: 'node', groups: [{ pgid: 5, command: 'sleep' }] }));
    expect(parsed!.groups).toEqual([]);
  });

  it('readPidfile drops a group with a non-finite start time', () => {
    const parsed = readPidfile('', JSON.stringify({ schema: 'forma-cli-pids/1', owner: 999999, ownerCommand: 'node', groups: [{ pgid: 5, command: 'sleep', started: 'soon' }] }));
    expect(parsed!.groups).toEqual([]);
  });

  it('readPidfile drops half a Linux identity (ticks without boot)', () => {
    const parsed = readPidfile('', JSON.stringify({ schema: 'forma-cli-pids/1', owner: 999999, ownerCommand: 'node', groups: [{ pgid: 5, command: 'sleep', started: 1000, ticks: 77 }] }));
    expect(parsed!.groups).toEqual([]);
  });

  it('readPidfile keeps a full record', () => {
    const g = { pgid: 5, command: 'sleep', started: 1000 };
    const parsed = readPidfile('', JSON.stringify({ schema: 'forma-cli-pids/1', owner: 999999, ownerCommand: 'node', groups: [g] }));
    expect(parsed!.groups).toEqual([g]);
  });

  it.skipIf(!POSIX)('reapStale leaves an unrelated group named without a start time alive', async () => {
    const child = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
    try {
      const pid = child.pid!;
      const file = path.join(tempDir(), 'verify.pid');
      writeFileSync(file, JSON.stringify({ schema: 'forma-cli-pids/1', owner: 999999, ownerCommand: 'node', groups: [{ pgid: pid, command: 'sleep' }] }));
      const result = await reapStale(file);
      expect(result.reaped).toEqual([]);
      expect(alive(pid)).toBe(true);
    } finally {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  });
});
