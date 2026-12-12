// BB-003 (bug bash T1.4): verify writes target/forma-cli/verify.pid and
// verify.pid.lock. A symlinked target/ or target/forma-cli that leaves the app
// root is refused with CLI-017 (plan §10 Controls, safe-write) before anything
// is written through it.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { makeStack, tempDir } from './fixtures.js';

const POSIX = process.platform !== 'win32';

function capture() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: (s: string) => (err += s) },
    get out() {
      return out;
    },
    get err() {
      return err;
    },
  };
}

async function verifyBuild(root: string) {
  const io = capture();
  const env = { ...process.env };
  delete env.FORMA_CLI_NO_EXEC;
  delete env.FORMA_CLI_REEXEC;
  const exit = await run(['verify', 'build', '--json'], { cwd: root, env, reexec: false, stdout: io.stdout, stderr: io.stderr });
  return { exit, body: JSON.parse(io.out) as { code?: string; message?: string; next?: string[]; pid?: number } };
}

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

describe('verify never writes its pidfile through a link (BB-003)', () => {
  it.skipIf(!POSIX)('a symlinked target/ out of the root refuses CLI-017 and writes nothing there', async () => {
    const root = makeStack(tempDir());
    const outside = tempDir();
    symlinkSync(outside, path.join(root, 'target'));
    const r = await verifyBuild(root);
    expect(r.exit).toBe(2);
    expect(r.body.code).toBe('CLI-017');
    expect(r.body.message).toContain('target');
    expect(existsSync(path.join(outside, 'forma-cli'))).toBe(false);
  });

  it.skipIf(!POSIX)('a symlinked target/forma-cli out of the root refuses CLI-017 and writes nothing there', async () => {
    const root = makeStack(tempDir());
    const outside = tempDir();
    mkdirSync(path.join(root, 'target'));
    symlinkSync(outside, path.join(root, 'target', 'forma-cli'));
    const r = await verifyBuild(root);
    expect(r.exit).toBe(2);
    expect(r.body.code).toBe('CLI-017');
    expect(r.body.message).toContain('target/forma-cli');
    expect(existsSync(path.join(outside, 'verify.pid'))).toBe(false);
    expect(existsSync(path.join(outside, 'verify.pid.lock'))).toBe(false);
  });
});

// BB-025 (the fix review of #256): claimPidfile creates verify.pid by link()
// from a claim file and then removes the claim file, so for a moment the
// pidfile has two hard links. A verify that starts in that window must answer
// CLI-013 (another run holds the app; D46, D54, D62d), never CLI-017.
describe('a pidfile that is mid-claim is busy, not unsafe (BB-025)', () => {
  it.skipIf(!POSIX)('verify.pid with two hard links and a live owner refuses CLI-013, exit 3', async () => {
    const root = makeStack(tempDir());
    const owner = await liveOwner();
    const dir = path.join(root, 'target', 'forma-cli');
    mkdirSync(dir, { recursive: true });
    const claim = path.join(dir, `verify.pid.${owner}.1.x.claim`);
    const text = `${JSON.stringify({ schema: 'forma-cli-pids/1', owner, ownerCommand: process.execPath, groups: [] })}\n`;
    writeFileSync(claim, text);
    linkSync(claim, path.join(dir, 'verify.pid'));
    const r = await verifyBuild(root);
    expect(r.body.code).toBe('CLI-013');
    expect(r.exit).toBe(3);
    expect(r.body.pid).toBe(owner);
    // The other run's pidfile stays as it is.
    expect(readFileSync(path.join(dir, 'verify.pid'), 'utf8')).toBe(text);
  });
});
