// BB-001 (bug bash T1.1): a working directory that was deleted makes
// process.cwd() throw ENOENT. The CLI must not crash on it: commands that need
// no app (--version, docs, explain) still answer, and commands that need one
// refuse CLI-003, exit 3, with a next line.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { ownVersion } from '../src/core/versions.js';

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

function cwdGone(): void {
  vi.spyOn(process, 'cwd').mockImplementation(() => {
    throw Object.assign(new Error('ENOENT: process.cwd failed with error no such file or directory, uv_cwd'), { code: 'ENOENT' });
  });
}

async function runNoCwd(argv: string[]) {
  const io = capture();
  const exit = await run(argv, { env: {}, stdout: io.stdout, stderr: io.stderr });
  return { exit, out: io.out, err: io.err };
}

describe('a deleted working directory (BB-001)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('--version still answers', async () => {
    cwdGone();
    const r = await runNoCwd(['--version']);
    expect(r.exit).toBe(0);
    expect(r.out.trim()).toBe(ownVersion());
  });

  it('explain still answers', async () => {
    cwdGone();
    const r = await runNoCwd(['explain', 'BUILD-601', '--json']);
    expect(r.exit).toBe(0);
    expect(JSON.parse(r.out).code).toBe('BUILD-601');
  });

  it('info --json refuses CLI-003 with exit 3 and a next line', async () => {
    cwdGone();
    const r = await runNoCwd(['info', '--json']);
    expect(r.exit).toBe(3);
    const body = JSON.parse(r.out);
    expect(body.code).toBe('CLI-003');
    expect(body.message).toMatch(/working folder no longer exists/);
    expect(body.next.length).toBeGreaterThan(0);
  });

  it('docs still answers: it needs no app and no working folder', async () => {
    cwdGone();
    const r = await runNoCwd(['docs', '--json']);
    expect(r.exit).toBe(0);
    const body = JSON.parse(r.out);
    expect(body.schema).toBe('forma-docs/1');
    expect(body.kind).toBe('index');
    expect(r.err).toBe('');
  });

  it('new refuses CLI-003 in its own words: it needs a folder to create the app in, not an app', async () => {
    cwdGone();
    const r = await runNoCwd(['new', 'good', '--template', 'minimal', '--json']);
    expect(r.exit).toBe(3);
    const body = JSON.parse(r.out);
    expect(body.code).toBe('CLI-003');
    expect(body.message).toBe('forma new creates good/ in the working folder, and the working folder no longer exists');
    expect(body.message).not.toMatch(/No Forma app found/);
    expect(body.next).toEqual(['cd into a folder that exists, then re-run forma new good --template minimal']);
  });

  it('info in text mode refuses CLI-003 on stderr, no stack', async () => {
    cwdGone();
    const r = await runNoCwd(['info']);
    expect(r.exit).toBe(3);
    expect(r.err).toMatch(/CLI-003/);
    expect(r.err).not.toMatch(/internal error|uv_cwd/);
  });
});
