// BB-176 (bug bash round 7, coordinator): `forma agents --client codex --skill`
// said that Codex has no project skill folder and copied nothing. Codex reads
// a repository's skills from .agents/skills/, so the skill goes there.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { ownPackageDir } from '../../src/core/versions.js';
import { makeStack, tempDir } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

const agents = (cwd: string, args: { client: 'codex' | 'claude-desktop'; skill: true; check?: boolean }) =>
  agentsCommand.run(args, { cwd, cliVersion: CLI }) as { exit: number; data: AgentsData };

describe('BB-176: --skill for codex', () => {
  it('copies the skill to .agents/skills/forma-stack/, and a second run finds it current', () => {
    const root = makeStack(tempDir());
    const { exit, data } = agents(root, { client: 'codex', skill: true });
    expect(exit).toBe(0);
    expect(data.files.map((f) => f.path)).toContain('.agents/skills/forma-stack/SKILL.md');
    const shipped = readFileSync(path.join(ownPackageDir(), 'skills', 'forma-stack', 'SKILL.md'), 'utf8');
    expect(readFileSync(path.join(root, '.agents', 'skills', 'forma-stack', 'SKILL.md'), 'utf8')).toBe(shipped);
    expect(agents(root, { client: 'codex', skill: true, check: true }).exit).toBe(0);
  });

  it('guard: claude-desktop still has no project skill folder', () => {
    const root = makeStack(tempDir());
    const { data } = agents(root, { client: 'claude-desktop', skill: true });
    expect(data.files.map((f) => f.path).some((p) => p.includes('skills'))).toBe(false);
  });
});
