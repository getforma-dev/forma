// BB-218 (bug bash round 13, D.1): with an installed @getforma/cli older than
// the one admin/package-lock.json gives (a git pull with no npm ci), forma
// agents --check called the newer AGENTS.md stale, and forma agents rewrote
// its block down to the older stamp. A CLI older than the lock's, or than the
// block's cli= stamp, is a stale install: CLI-003, next line npm ci in admin/
// (npm install with no lock), and no file is judged or written.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderBlock, syncAgents, type AgentsOptions } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { makeStack, tempDir, write } from '../fixtures.js';

/** A package-lock.json (lockfile 3) that gives @getforma/cli at `version`. */
function lockCli(root: string, version: string): void {
  const packages = { '': { name: 'admin' }, 'node_modules/@getforma/cli': { version } };
  write(path.join(root, 'admin', 'package-lock.json'), JSON.stringify({ name: 'admin', lockfileVersion: 3, requires: true, packages }));
}

function refusal(root: string, opts: Partial<AgentsOptions> = {}): CliRefusal {
  try {
    syncAgents(root, { cliVersion: '3.2.1', check: false, skill: false, ...opts });
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('no refusal');
}

describe('BB-218: a CLI older than the install the app records is a stale install', () => {
  it('older than the @getforma/cli the package-lock.json gives: CLI-003 naming it, next npm ci, nothing written', () => {
    const root = makeStack(tempDir());
    lockCli(root, '3.2.2');
    const agents = path.join(root, 'AGENTS.md');
    write(agents, `${renderBlock('3.2.2')}\n`);
    for (const check of [true, false]) {
      const r = refusal(root, { check });
      expect(r.code).toBe('CLI-003');
      expect(r.message).toContain('3.2.2');
      expect(r.next).toEqual(['npm ci']);
    }
    expect(readFileSync(agents, 'utf8')).toContain('cli=3.2.2');
  });

  it("older than AGENTS.md's cli= stamp, with no package-lock.json: CLI-003, next npm install", () => {
    const root = makeStack(tempDir());
    write(path.join(root, 'AGENTS.md'), `${renderBlock('3.2.2')}\n`);
    const r = refusal(root, { check: true });
    expect(r.code).toBe('CLI-003');
    expect(r.message).toContain('cli=3.2.2');
    expect(r.next).toEqual(['npm install']);
  });

  it("echoes the project's versions, so its message is marked untrusted, as CLI-001's is", () => {
    const root = makeStack(tempDir());
    lockCli(root, '3.2.2');
    const r = refusal(root, { check: true });
    expect(r.code).toBe('CLI-003');
    expect(r.detail?.untrusted_fields).toContain('message');
  });

  it('guard: a block stamped by an older CLI is still stale, and the lock at this version is no fault', () => {
    const root = makeStack(tempDir());
    lockCli(root, '3.2.1');
    write(path.join(root, 'AGENTS.md'), `${renderBlock('3.2.0')}\n`);
    const outcome = syncAgents(root, { cliVersion: '3.2.1', check: true, skill: false });
    expect(outcome.files[0].state).toBe('stale');
  });
});
