// BB-119 (bug bash round 4, D.4): the AGENTS.md block said the app pins Forma
// at exactly =3.2.0 in npm and in Cargo. The apps create-app 3.2.0 makes
// declare ^3.2.0, and the lockfiles pin it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\s+/g, ' ');

describe('BB-119: what pins Forma', () => {
  it.each([
    ['the AGENTS.md block', '../../templates/agents-block.md'],
    ['the skill', '../../skills/forma-stack/SKILL.md'],
  ])('%s says the lockfiles do', (_name, file) => {
    const text = read(file);
    expect(text).toMatch(/app is on Forma 3\.2\.0 \(the lockfiles pin it\)/);
    expect(text).toContain('Never change Forma versions');
    expect(text).not.toContain('=3.2.0');
  });

  // The agents page holds the block of the release it is for, so the skill names no version of it.
  it("the skill's block is the rules block", () => {
    const skill = read('../../skills/forma-stack/SKILL.md');
    expect(skill).toContain('copy the rules block from `https://getforma.dev/docs/3.2/agents/`');
    expect(skill).not.toContain('v0');
  });
});
