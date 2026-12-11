// BB-032, the members of its class (the fix commit's tests): every read the
// read-only commands make of a file of the app's, bounded and through one
// descriptor, and every failure of such a read coded.

import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, ftruncateSync, mkdirSync, openSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { RUST_FILE_CAP, scanRust } from '../../src/core/rust-scan.js';
import { readSafe, SAFE_READ_CAP, TOO_LARGE } from '../../src/core/safe-write.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = typeof process.getuid === 'function' && process.getuid() === 0;
const CLI = ownVersion();

function growTo(file: string, size: number): void {
  const fd = openSync(file, 'r+');
  try {
    ftruncateSync(fd, size);
  } finally {
    closeSync(fd);
  }
}

function refusalOf(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('readSafe (BB-032)', () => {
  it('a file at the cap is read; one byte over is TOO_LARGE and not read; a missing one is null', () => {
    const root = tempDir();
    writeFileSync(path.join(root, 'a.md'), 'x'.repeat(64));
    expect(readSafe(root, 'a.md', 64)).toBe('x'.repeat(64));
    expect(readSafe(root, 'a.md', 63)).toBe(TOO_LARGE);
    expect(readSafe(root, 'none.md')).toBeNull();
    expect(SAFE_READ_CAP).toBe(4 * 1024 * 1024);
  });

  it.skipIf(!POSIX)('a FIFO where the file should be: CLI-017, at once', () => {
    const root = tempDir();
    expect(spawnSync('mkfifo', [path.join(root, 'AGENTS.md')]).status).toBe(0);
    expect(refusalOf(() => readSafe(root, 'AGENTS.md'))).toMatchObject({ code: 'CLI-017' });
  });

  it.skipIf(!POSIX || ROOT_USER)('a folder on the way that cannot be searched: CLI-019 naming the root-relative path', () => {
    const root = tempDir();
    write(path.join(root, 'a', 'b', 'c.md'), 'x');
    chmodSync(path.join(root, 'a'), 0o000);
    try {
      const err = refusalOf(() => readSafe(root, 'a/b/c.md'));
      expect(err).toMatchObject({ code: 'CLI-019', exit: 3, message: 'forma cannot read a/b' });
    } finally {
      chmodSync(path.join(root, 'a'), 0o755);
    }
  });

  it.skipIf(!POSIX)('a link loop on the way: coded, with the errno, never an uncoded throw', () => {
    const root = tempDir();
    symlinkSync('loop', path.join(root, 'loop'));
    // The link itself is refused first (CLI-017): forma follows no link.
    expect(refusalOf(() => readSafe(root, 'loop/x.md'))).toMatchObject({ code: 'CLI-017' });
  });
});

describe('agents over the cap, the other files (BB-032)', () => {
  it('a skill copy over the cap is a differing copy: CLI-009 under --check and under the write door, nothing written', () => {
    for (const check of [true, false]) {
      const root = makeStack(tempDir());
      syncAgents(root, { client: 'claude', skill: true, check: false, cliVersion: CLI });
      const skill = path.join(root, '.claude', 'skills', 'forma-stack', 'SKILL.md');
      growTo(skill, SAFE_READ_CAP + 1);
      const err = refusalOf(() => syncAgents(root, { client: 'claude', skill: true, check, cliVersion: CLI }));
      expect(err).toMatchObject({ code: 'CLI-009' });
      expect(err.message).toContain('.claude/skills/forma-stack/SKILL.md');
    }
  });

  it.skipIf(!POSIX || ROOT_USER)('the write door with .claude/ at mode 000: CLI-019 before anything is written', () => {
    const root = makeStack(tempDir());
    mkdirSync(path.join(root, '.claude'));
    chmodSync(path.join(root, '.claude'), 0o000);
    try {
      const err = refusalOf(() => syncAgents(root, { client: 'claude', skill: true, check: false, cliVersion: CLI }));
      expect(err).toMatchObject({ code: 'CLI-019', message: 'forma cannot read .claude/skills' });
      expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
      expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
    } finally {
      chmodSync(path.join(root, '.claude'), 0o755);
    }
  });
});

describe('the stat-then-read sites, now one descriptor (BB-032)', () => {
  it('rust-scan: a src/main.rs over its cap is named unread, not read', () => {
    const root = tempDir();
    write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
    growTo(path.join(root, 'src', 'main.rs'), RUST_FILE_CAP + 1);
    const scan = scanRust(root);
    expect(scan.read).toBe(false);
    expect(scan.unknown.some((u) => u.endsWith('could not be read'))).toBe(true);
  });

  it.skipIf(!POSIX)('rust-scan: a FIFO at a module main.rs names is unread, at once', () => {
    const root = tempDir();
    write(path.join(root, 'src', 'main.rs'), 'mod pages;\nfn main() {}\n');
    expect(spawnSync('mkfifo', [path.join(root, 'src', 'pages.rs')]).status).toBe(0);
    const t0 = performance.now();
    const scan = scanRust(root);
    expect(performance.now() - t0).toBeLessThan(2_000);
    expect(scan.read).toBe(true);
  });
});
