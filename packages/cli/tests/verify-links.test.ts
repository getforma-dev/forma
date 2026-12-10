// BB-003 (bug bash T1.4): verify writes target/forma-cli/verify.pid and
// verify.pid.lock. A symlinked target/ or target/forma-cli that leaves the app
// root is refused with CLI-017 (plan §10 Controls, safe-write) before anything
// is written through it.

import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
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
  return { exit, body: JSON.parse(io.out) as { code?: string; message?: string; next?: string[] } };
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
