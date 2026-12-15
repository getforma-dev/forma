// BB-135 (bug bash round 5, C.1): the AGENTS.md block headed its contracts
// "the compiler refuses the rest". A component with handlers that is left out
// of activateIslands is refused by nothing (check clean, verify full done) and
// its buttons are dead, so the block says that, and claims no refusal.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\s+/g, ' ');

describe('BB-135: a component left out of activateIslands', () => {
  it.each([
    ['the AGENTS.md block', '../../templates/agents-block.md'],
    ['the skill', '../../skills/forma-stack/SKILL.md'],
  ])('%s says it is dead HTML that nothing reports, and not that the compiler refuses it', (_name, file) => {
    const text = read(file);
    expect(text).not.toMatch(/compiler refuses/);
    expect(text).toMatch(/activateIslands\(\{ Counter \}\)`[^`]*component with handlers[^`]*dead HTML[^`]*nothing reports it/);
  });
});
