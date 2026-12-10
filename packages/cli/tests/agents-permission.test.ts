// BB-006 (bug bash T2.8): forma agents on an app root it cannot write to
// refuses with CLI-019 (D61), naming AGENTS.md and never the internal temp
// file, instead of an uncoded internal error. Every safe-write maps EACCES,
// EPERM and EROFS the same way.

import { chmodSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { CliRefusal } from '../src/core/codes.js';
import { writeSafe } from '../src/core/safe-write.js';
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

describe('writes forma cannot make (BB-006)', () => {
  it.skipIf(!POSIX || ROOT)('forma agents on a read-only app root refuses CLI-019 naming AGENTS.md', async () => {
    const root = makeStack(tempDir());
    chmodSync(root, 0o555);
    try {
      const io = capture();
      const exit = await run(['agents', '--json'], { cwd: path.join(root, 'admin'), env: {}, reexec: false, stdout: io.stdout, stderr: io.stderr });
      expect(exit).toBe(3);
      const body = JSON.parse(io.out) as { code: string | null; message: string; next: string[] };
      expect(body.code).toBe('CLI-019');
      expect(body.message).toContain('AGENTS.md');
      expect(body.message).not.toContain('.forma-');
      expect(body.next.length).toBeGreaterThan(0);
    } finally {
      chmodSync(root, 0o755);
    }
  });

  it.skipIf(!POSIX || ROOT)('writeSafe into a read-only folder throws CLI-019 for the target, not the temp name', () => {
    const root = tempDir();
    chmodSync(root, 0o555);
    try {
      let caught: unknown;
      try {
        writeSafe(root, 'notes/out.md', 'x');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(CliRefusal);
      expect((caught as CliRefusal).code).toBe('CLI-019');
      expect((caught as CliRefusal).exit).toBe(3);
      expect((caught as CliRefusal).message).toContain('notes/out.md');
      expect((caught as CliRefusal).message).not.toContain('.forma-');
    } finally {
      chmodSync(root, 0o755);
    }
  });
});
