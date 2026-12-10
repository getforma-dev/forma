// BB-005 (bug bash T2.7): forma new in a folder it cannot write to refuses
// with CLI-019 (D61, reworded by D62c: 'Permission denied (cannot read or
// write here)', exit 3) and a next line, never an uncoded internal error built
// from a stray stderr line.

import { spawn } from 'node:child_process';
import { chmodSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { newSeams } from '../src/commands/new.js';
import { tempDir } from './fixtures.js';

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

async function newIn(cwd: string, json = true) {
  const io = capture();
  const env = { ...process.env };
  delete env.FORMA_CLI_NO_EXEC;
  const argv = ['new', 'good', '--template', 'minimal', ...(json ? ['--json'] : [])];
  const exit = await run(argv, { cwd, env, reexec: false, stdout: io.stdout, stderr: io.stderr });
  return { exit, out: io.out, err: io.err };
}

afterEach(() => vi.restoreAllMocks());

describe('forma new where it cannot write (BB-005)', () => {
  it.skipIf(!POSIX || ROOT)('a read-only folder refuses CLI-019, exit 3, with a next line', async () => {
    const cwd = tempDir();
    chmodSync(cwd, 0o555);
    try {
      const r = await newIn(cwd);
      expect(r.exit).toBe(3);
      const body = JSON.parse(r.out) as { code: string | null; message: string; next: string[] };
      expect(body.code).toBe('CLI-019');
      expect(body.message).toContain('good');
      expect(body.message).not.toMatch(/: \}$/);
      expect(body.next).toEqual(["Fix the file's permissions, or pick a folder you can write to"]);
    } finally {
      chmodSync(cwd, 0o755);
    }
  });

  it('a create-app that fails with EACCES maps to CLI-019, not a raw stderr fragment', async () => {
    const cwd = tempDir();
    const script = "process.stderr.write(\"Error: EACCES: permission denied, mkdir '/x/good'\\n    at Object.mkdirSync (node:fs:1:1) {\\n  errno: -13\\n}\\n\"); process.exit(1);";
    vi.spyOn(newSeams, 'spawn').mockImplementation(((_cmd: string, _args: string[], options: object) =>
      spawn(process.execPath, ['-e', script], options)) as unknown as typeof newSeams.spawn);
    const r = await newIn(cwd, false);
    expect(r.exit).toBe(3);
    expect(r.err).toContain('CLI-019');
    expect(r.err).not.toContain('internal error');
    expect(r.err).toContain("next: Fix the file's permissions, or pick a folder you can write to");
    // The line says "permission denied" once: in the code's meaning, not again in the message.
    expect(r.err.match(/permission denied/gi)).toHaveLength(1);
  });
});
