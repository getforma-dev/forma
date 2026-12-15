// BB-035 (bug bash stage 1 round 2, T2.9): `forma agents --client claude
// --skill` refused with CLI-019 (the skill folder could not be created under
// a read-only .claude/) AFTER it had written AGENTS.md and CLAUDE.md. The
// command's own contract (core/agents.ts) is that every target is checked
// before the first write, so a refusal leaves every file as it was, and
// `forma explain CLI-019` says 'Nothing was half-written'. The files were
// written one after another, and nothing before the first write tried the
// folders of the later ones.

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir } from '../fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = typeof process.getuid === 'function' && process.getuid() === 0;
const CLI = ownVersion();

/** Every file under `dir`, root-relative, node_modules left out. */
function filesUnder(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      try {
        out.push(...filesUnder(dir, next));
      } catch {
        // Not readable: nothing of ours can be in it.
      }
    } else out.push(next);
  }
  return out.sort();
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

describe.skipIf(!POSIX || ROOT_USER)('agents writes nothing when one of its targets cannot be written (BB-035)', () => {
  it('no agent files, .claude/ read-only: CLI-019, and AGENTS.md and CLAUDE.md do not exist afterwards', () => {
    const root = makeStack(tempDir());
    mkdirSync(path.join(root, '.claude'));
    chmodSync(path.join(root, '.claude'), 0o555);
    const before = filesUnder(root);
    try {
      const err = refusalOf(() => syncAgents(root, { client: 'claude', skill: true, check: false, cliVersion: CLI }));
      expect(err).toMatchObject({ code: 'CLI-019', exit: 3 });
      expect(err.message).toContain('.claude/skills/forma-stack');
      expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
      expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
      // Nothing new at all: no file, no temp file, no folder's content.
      expect(filesUnder(root)).toEqual(before);
      expect(filesUnder(root).filter((f) => /\.forma-.*\.tmp$/.test(f))).toEqual([]);
    } finally {
      chmodSync(path.join(root, '.claude'), 0o755);
    }
  });

  it('a stale AGENTS.md, .claude/ read-only: after the refusal AGENTS.md is byte for byte what it was', () => {
    const root = makeStack(tempDir());
    syncAgents(root, { skill: false, check: false, cliVersion: CLI });
    const file = path.join(root, 'AGENTS.md');
    const stale = readFileSync(file, 'utf8').replace('## 3. Loop', '## 3. Loop (edited by hand)');
    expect(stale).toContain('(edited by hand)');
    writeFileSync(file, stale);
    mkdirSync(path.join(root, '.claude'));
    chmodSync(path.join(root, '.claude'), 0o555);
    try {
      expect(refusalOf(() => syncAgents(root, { client: 'claude', skill: true, check: false, cliVersion: CLI }))).toMatchObject({ code: 'CLI-019' });
      expect(readFileSync(file, 'utf8')).toBe(stale);
      expect(filesUnder(root).filter((f) => /\.forma-.*\.tmp$/.test(f))).toEqual([]);
    } finally {
      chmodSync(path.join(root, '.claude'), 0o755);
    }
  });

  it('the shell door: the refusal is CLI-019 and explain CLI-019 is true of it', async () => {
    const root = makeStack(tempDir());
    mkdirSync(path.join(root, '.claude'));
    chmodSync(path.join(root, '.claude'), 0o555);
    try {
      let out = '';
      const io = { write: (s: string) => (out += s) };
      const exit = await run(['agents', '--client', 'claude', '--skill', '--json'], { cwd: root, env: {}, reexec: false, stdout: io, stderr: io });
      expect(exit).toBe(3);
      expect((JSON.parse(out) as { code: string }).code).toBe('CLI-019');
      expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
      expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
      out = '';
      await run(['explain', 'CLI-019'], { cwd: root, env: {}, reexec: false, stdout: io, stderr: io });
      expect(out).toContain('Nothing was half-written');
    } finally {
      chmodSync(path.join(root, '.claude'), 0o755);
    }
  });
});
