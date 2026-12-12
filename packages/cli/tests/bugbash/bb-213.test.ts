// BB-213 (bug bash round 11, E.2): a skill copy that a core.autocrlf checkout
// left with CRLF line ends was refused with CLI-009 ("differs from the
// forma-stack skill this CLI ships"), while AGENTS.md and CLAUDE.md with the
// same line ends were current. A skill copy is compared as text with line ends
// folded; any other difference stays CLI-009.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir } from '../fixtures.js';

const CLI = ownVersion();
const REL = '.claude/skills/forma-stack/SKILL.md';
const OPTS = { cliVersion: CLI, client: 'claude' as const, skill: true };

/** An app with the skill copied, then that copy's line ends turned to CRLF; returns the root and the CRLF bytes. */
function crlfCopy(): { root: string; crlf: Buffer } {
  const root = makeStack(tempDir());
  syncAgents(root, OPTS);
  const file = path.join(root, REL);
  const crlf = Buffer.from(readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, crlf);
  return { root, crlf };
}

describe('BB-213: line ends are no difference in a skill copy', () => {
  it('--check: a CRLF copy is current', () => {
    const { root } = crlfCopy();
    const r = syncAgents(root, { ...OPTS, check: true });
    expect(r.files.find((f) => f.path === REL)?.state).toBe('current');
  });

  it('the write door: a CRLF copy is not refused and not rewritten', () => {
    const { root, crlf } = crlfCopy();
    syncAgents(root, OPTS);
    expect(readFileSync(path.join(root, REL)).equals(crlf)).toBe(true);
  });

  it('control: any other difference stays CLI-009', () => {
    const { root, crlf } = crlfCopy();
    writeFileSync(path.join(root, REL), Buffer.concat([crlf, Buffer.from('mine\r\n')]));
    let code = '';
    try {
      syncAgents(root, OPTS);
    } catch (err) {
      if (err instanceof CliRefusal) code = err.code;
    }
    expect(code).toBe('CLI-009');
  });
});
