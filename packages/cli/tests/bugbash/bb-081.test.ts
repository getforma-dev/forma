// BB-081 (bug bash round 3, T3.7 and RS.2): CLI-017 names the fault it found.
// A directory where forma writes a file, or a file where it needs a folder,
// is not a link: neither its sentence nor its next line says "link". A real
// symlink or a second hard link keeps the sentence main pins.

import { linkSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { explainOwnCode } from '../../src/commands/explain.js';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal, CODES } from '../../src/core/codes.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { readSafeBytes, safeTarget, writeAllSafe } from '../../src/core/safe-write.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const POSIX = process.platform !== 'win32';

function refusalOf(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

const said = (err: CliRefusal) => `${err.message}\n${err.next.join('\n')}`;

describe('BB-081: CLI-017 for a target that is not a link', () => {
  it.each(['AGENTS.md', 'CLAUDE.md'])('a directory at %s: agents and agents --check say a plain file is needed, and never "link"', (name) => {
    for (const check of [false, true]) {
      const root = makeStack(tempDir());
      mkdirSync(path.join(root, name));
      const err = refusalOf(() => syncAgents(root, { cliVersion: CLI, check, skill: false }));
      expect(err.code).toBe('CLI-017');
      expect(err.message).toBe(`${name} is a directory, not a regular file; forma writes only a plain file there`);
      expect(err.next).toEqual([`Move or remove the ${name} directory, then re-run`]);
      expect(said(err)).not.toMatch(/link/i);
      // Nothing was written: the directory is still empty, and no other agent file appeared.
      expect(readdirSync(path.join(root, name))).toEqual([]);
      expect(readdirSync(root).sort()).toEqual([name, 'Cargo.lock', 'Cargo.toml', 'admin'].sort());
    }
  });

  it('a file at .claude, where --client claude --skill needs a folder: a folder is needed, and never "link"', () => {
    for (const check of [false, true]) {
      const root = makeStack(tempDir());
      writeFileSync(path.join(root, '.claude'), '');
      const err = refusalOf(() => syncAgents(root, { cliVersion: CLI, client: 'claude', check, skill: true }));
      expect(err.code).toBe('CLI-017');
      expect(err.message).toBe('.claude is not a directory; forma needs a folder there');
      expect(err.next).toEqual(['Move or remove the file at .claude (a folder is needed there), then re-run']);
      expect(said(err)).not.toMatch(/link/i);
      expect(readdirSync(root).sort()).toEqual(['.claude', 'Cargo.lock', 'Cargo.toml', 'admin']);
    }
  });

  it("a plain file at target/, where verify's pidfile folder goes: the same words", () => {
    const root = tempDir();
    writeFileSync(path.join(root, 'target'), '');
    const err = refusalOf(() => safeTarget(root, 'target/forma-cli/verify.pid', { allowHardLinks: true }));
    expect(err).toMatchObject({ code: 'CLI-017', message: 'target is not a directory; forma needs a folder there' });
    expect(said(err)).not.toMatch(/link/i);
    // The staged write meets the same check.
    const staged = refusalOf(() => writeAllSafe(root, [{ rel: 'target/forma-cli/x', text: 'x' }]));
    expect(said(staged)).toBe(said(err));
  });

  it.skipIf(!POSIX)('a FIFO where the file should be: not a regular file, and never "link"', () => {
    const root = tempDir();
    expect(spawnSync('mkfifo', [path.join(root, 'AGENTS.md')]).status).toBe(0);
    for (const fn of [() => safeTarget(root, 'AGENTS.md'), () => readSafeBytes(root, 'AGENTS.md')]) {
      const err = refusalOf(fn);
      expect(err.code).toBe('CLI-017');
      expect(err.message).toBe('AGENTS.md is not a regular file; forma writes only a plain file there');
      expect(err.next).toEqual(['Move or remove what is at AGENTS.md, then re-run']);
    }
  });
});

describe('BB-081: a link keeps its sentence', () => {
  it.skipIf(!POSIX)('a symlink at AGENTS.md: the sentence main pins, and a next line for a file', () => {
    const root = makeStack(tempDir());
    write(path.join(root, 'real.md'), 'x\n');
    symlinkSync('real.md', path.join(root, 'AGENTS.md'));
    const err = refusalOf(() => syncAgents(root, { cliVersion: CLI, check: false, skill: false }));
    expect(err).toMatchObject({ code: 'CLI-017', message: 'AGENTS.md is a symlink; forma writes no file through a link' });
    expect(err.next).toEqual(['Check AGENTS.md: replace the link with a plain file, then re-run']);
  });

  it.skipIf(!POSIX)('a symlinked folder on the way: the same sentence, and a next line for a folder', () => {
    const root = tempDir();
    mkdirSync(path.join(root, 'elsewhere'));
    symlinkSync('elsewhere', path.join(root, '.claude'));
    const err = refusalOf(() => safeTarget(root, '.claude/skills/x.md'));
    expect(err).toMatchObject({ code: 'CLI-017', message: '.claude is a symlink; forma writes no file through a link' });
    expect(err.next).toEqual(['Check .claude: replace the link with a plain folder, then re-run']);
  });

  it('a second hard link: the sentence as before, and a next line for a file', () => {
    const root = tempDir();
    write(path.join(root, 'CLAUDE.md'), 'x\n');
    linkSync(path.join(root, 'CLAUDE.md'), path.join(root, 'twin.md'));
    const err = refusalOf(() => safeTarget(root, 'CLAUDE.md'));
    expect(err).toMatchObject({ code: 'CLI-017', message: 'CLAUDE.md has 2 hard links; forma writes no file through a link' });
    expect(err.next).toEqual(['Check CLAUDE.md: replace the link with a plain file, then re-run']);
  });
});

describe('BB-081: explain CLI-017 covers every fault the code is used for', () => {
  it('names the link faults and the two that are not links, and keeps the catalogue next line', () => {
    const data = explainOwnCode(loadBundle('3.2.0'), 'CLI-017')!;
    expect(data.title).toBe('Unsafe write target (symlink or hard link)');
    for (const part of ['symlink', 'hard link', 'directory', 'folder is needed', 'exit 2']) expect(data.why, part).toContain(part);
    expect(data.fix).toContain(`The refusal's next line: ${CODES['CLI-017'].next}`);
  });
});
