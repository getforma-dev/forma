// BB-203 (bug bash round 9, B.1): two checkouts of one app that share a cargo
// target folder (CARGO_TARGET_DIR) ran verify full at once. verify's lock was
// the app's own (target/forma-cli/verify.pid.lock), so one run cleaned and
// rebuilt the shared binary while the other was starting it, and the other
// gave a healthy app a false VERIFY-003. verify now also locks the cargo
// target folder it builds into, when that is not the app's own target/: a
// second run refuses CLI-013 (exit 3), naming the folder and the other pid.

import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { CliRefusal } from '../../src/core/codes.js';
import { tempDir, write } from '../fixtures.js';
import { CLI, stackApp, stubCargo, verifyEnv, WRITES_MANIFEST } from './r3-verify-app.js';

const POSIX = process.platform !== 'win32';
const ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of children.splice(0)) c.kill('SIGKILL');
});

/** A live node process that stands in for another forma verify. */
async function liveOwner(): Promise<number> {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("up"); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(child);
  await new Promise<void>((resolve) => child.stdout!.once('data', () => resolve()));
  return child.pid!;
}

/** verify full in `root` with CARGO_TARGET_DIR set to `shared`: the answer, or the refusal. */
async function verifyFull(root: string, bin: string, shared: string) {
  try {
    return await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env: { ...verifyEnv(bin), CARGO_TARGET_DIR: shared } });
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
}

describe.skipIf(!POSIX)('BB-203: one verify per cargo target folder', () => {
  it('a run that shares the target folder of a live run refuses CLI-013, naming the folder and the pid, and runs no cargo', async () => {
    const shared = path.join(tempDir(), 'shared-target');
    const owner = await liveOwner();
    write(path.join(shared, 'forma-cli', 'verify.pid.lock'), `${JSON.stringify({ schema: 'forma-cli-lock/1', owner, ownerCommand: process.execPath })}\n`);
    const marker = path.join(tempDir(), 'cargo-ran');
    const root = stackApp(WRITES_MANIFEST());
    const r = await verifyFull(root, stubCargo(`touch '${marker}'\nexit 101`), shared);
    expect(r).toBeInstanceOf(CliRefusal);
    const refusal = r as CliRefusal;
    expect(refusal.code).toBe('CLI-013');
    expect(refusal.exit).toBe(3);
    expect(refusal.message).toContain('shared-target');
    expect(refusal.message).toContain(String(owner));
    // The next line says where the folder came from: projectPath hides a folder outside the app.
    expect(refusal.next.join('\n')).toContain('CARGO_TARGET_DIR');
    expect(existsSync(marker)).toBe(false);
    // Nor does it hold the app's lock.
    expect(existsSync(path.join(root, 'target', 'forma-cli', 'verify.pid.lock'))).toBe(false);
  }, 60_000);

  it('the run holds the lock while cargo runs, and releases it at the end', async () => {
    const shared = path.join(tempDir(), 'shared-target');
    const marker = path.join(tempDir(), 'lock-held');
    const root = stackApp(WRITES_MANIFEST());
    const bin = stubCargo(`[ -f '${path.join(shared, 'forma-cli', 'verify.pid.lock')}' ] && touch '${marker}'\nexit 101`);
    await verifyFull(root, bin, shared);
    expect(existsSync(marker)).toBe(true);
    expect(existsSync(path.join(shared, 'forma-cli', 'verify.pid.lock'))).toBe(false);
  }, 60_000);

  it("a target folder that is the app's own target/ is the app's lock alone", async () => {
    const root = stackApp(WRITES_MANIFEST());
    const marker = path.join(tempDir(), 'cargo-ran');
    const r = await verifyFull(root, stubCargo(`touch '${marker}'\nexit 101`), path.join(root, 'target'));
    expect(r).not.toBeInstanceOf(CliRefusal);
    expect(existsSync(marker)).toBe(true);
  }, 60_000);

  // The review of round 9: a target folder this run cannot write (a sandbox that
  // allows the workspace alone) is that folder's fault, not target/forma-cli's.
  it.skipIf(ROOT)('a target folder it cannot write refuses CLI-019 naming that folder, not target/forma-cli', async () => {
    const shared = path.join(tempDir(), 'readonly-target');
    mkdirSync(shared, { recursive: true });
    chmodSync(shared, 0o555);
    try {
      const r = await verifyFull(stackApp(WRITES_MANIFEST()), stubCargo('exit 101'), shared);
      expect(r).toBeInstanceOf(CliRefusal);
      const refusal = r as CliRefusal;
      expect(refusal.code).toBe('CLI-019');
      expect(refusal.exit).toBe(3);
      expect(refusal.message).toContain('readonly-target');
      expect(refusal.message).not.toContain('target/forma-cli');
    } finally {
      chmodSync(shared, 0o755);
    }
  }, 60_000);

  // The review of round 9's fix: a target folder that cannot be made for a reason
  // other than permissions (a file, a folder under a file, a missing root) is
  // the app's lock alone; cargo meets the folder and says what it says.
  it('a target folder that is a file, or under one, is the app\'s lock alone: cargo runs, no internal error', async () => {
    const file = path.join(tempDir(), 'afile');
    writeFileSync(file, 'not a folder\n');
    for (const shared of [file, path.join(file, 'sub')]) {
      const marker = path.join(tempDir(), 'cargo-ran');
      const r = await verifyFull(stackApp(WRITES_MANIFEST()), stubCargo(`touch '${marker}'\nexit 101`), shared);
      expect(r).not.toBeInstanceOf(CliRefusal);
      expect(existsSync(marker)).toBe(true);
    }
  }, 120_000);

  it.skipIf(ROOT)('a target folder under a missing root gives no internal error', async () => {
    const shared = path.join(path.parse(tempDir()).root, `forma-bb203-missing-${process.pid}`, 't');
    // A refusal (CLI-019 where the root refuses) or cargo's own answer; never a thrown internal error.
    await expect(verifyFull(stackApp(WRITES_MANIFEST()), stubCargo('exit 101'), shared)).resolves.toBeDefined();
  }, 60_000);
});
