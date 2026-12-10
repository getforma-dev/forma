// BB-023 (the fix review of #256): forma verify on an app root it cannot write
// to (mode 0555) failed with an uncoded 'EACCES: permission denied, mkdir
// target/forma-cli', exit 1. D62(c) widens D61: it refuses CLI-019, exit 3,
// naming target/forma-cli, before anything is built or run.

import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { makeStack, tempDir } from './fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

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
  return { exit, body: JSON.parse(io.out) as { code: string | null; message: string; next: string[] } };
}

describe('verify where it cannot write its own files (BB-023)', () => {
  it.skipIf(!POSIX || ROOT)('a read-only app root refuses CLI-019, exit 3, naming target/forma-cli', async () => {
    const root = makeStack(tempDir());
    chmodSync(root, 0o555);
    try {
      const r = await verifyBuild(root);
      expect(r.body.code).toBe('CLI-019');
      expect(r.exit).toBe(3);
      expect(r.body.message).toContain('target/forma-cli');
      expect(r.body.message).not.toContain('EACCES');
      expect(r.body.next.length).toBeGreaterThan(0);
      expect(existsSync(path.join(root, 'target'))).toBe(false);
    } finally {
      chmodSync(root, 0o755);
    }
  });

  it.skipIf(!POSIX || ROOT)('a read-only target/forma-cli refuses CLI-019 too, and no claim file is left', async () => {
    const root = makeStack(tempDir());
    const dir = path.join(root, 'target', 'forma-cli');
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o555);
    try {
      const r = await verifyBuild(root);
      expect(r.body.code).toBe('CLI-019');
      expect(r.exit).toBe(3);
      expect(r.body.message).toContain('target/forma-cli');
    } finally {
      chmodSync(dir, 0o755);
    }
  });
});
