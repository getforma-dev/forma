// DOC-25 (bug bash round 9, H2.2): the rules block's native-router row did not
// say that a navigation owner cannot hold a browserOnly island (BUILD-827),
// while another row offers browserOnly islands for widgets. DOC-26 (H1.2):
// where forma tells the agent to request a navigation route itself, no recipe
// said what verify full sends it: a plain GET and one with the navigation
// media type, both answering 200.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('DOC-25: the native-router row names BUILD-827', () => {
  it('no browserOnly island in its pages; a widget goes outside the group', () => {
    const row = read('../../templates/agents-block.md').split('\n').find((line) => line.includes('| native-router |')) ?? '';
    expect(row).toMatch(/browserOnly.{0,20}BUILD-827.{0,40}outside the group/);
  });

  // The review of round 9: the trim that made room kept every other sentence's words, and this one too.
  it('the Done rule still says a clean MCP check is not done', () => {
    const done = read('../../templates/agents-block.md').split('## 4. Done rule')[1]?.split('## 5.')[0] ?? '';
    expect(done).toMatch(/MCP `check`[^.]*is not done/);
  });

  // #319: verify full exits 0 on a page with a type error.
  it.each(['../../templates/agents-block.md', '../../skills/forma-stack/SKILL.md'])('%s: done needs a clean check too', (rel) => {
    expect(read(rel).replace(/\s+/g, ' ')).toContain('A clean `forma check`, or MCP `check`, is not done. Done needs one too: verify does not run TypeScript.');
  });
});

describe('DOC-26: what verify full sends a navigation route', () => {
  it('recipes/testing gives both requests', () => {
    const text = read('../../knowledge/3.2.0/recipes/testing.md');
    expect(text).toMatch(/curl[^\n]*Accept: application\/vnd\.forma\.navigation\+json/);
    expect(text).toMatch(/both answer 200/);
  });

  it('recipes/add-layout points to it where it says to open a route yourself', () => {
    expect(read('../../knowledge/3.2.0/recipes/add-layout.md')).toMatch(/open one yourself[^\n]{0,60}recipes\/testing/);
  });
});
