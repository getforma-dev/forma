// BB-155 (bug bash round 6; H2.3): verify full requests the routes that
// build.ts declares, and the block, the skill, the README and the recipes said
// one GET per route: the dashboard template's main.rs has 14, and gets one.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RECIPES } from '../../scripts/docs-bundle.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\s+/g, ' ');
const recipe = (name: string) => read(`../../knowledge/3.2.0/recipes/${name}.md`);
const TEXTS: [string, string][] = [
  ['the AGENTS.md block', read('../../templates/agents-block.md')],
  ['the skill', read('../../skills/forma-stack/SKILL.md')],
  ['the README', read('../../README.md')],
  ...RECIPES.map((name: string): [string, string] => [`recipes/${name}`, recipe(name)]),
];

describe('BB-155: which routes verify full requests', () => {
  it.each(TEXTS)('%s says no more than those in build.ts', (_name, text) => {
    const claims = text.match(/(?:GET per|GETs each|requests each) (?:route|page) without a parameter.{0,12}/g) ?? [];
    expect(claims.filter((claim) => !claim.endsWith(' in build.ts'))).toEqual([]);
  });

  it.each(['testing', 'browser-page'])('recipes/%s says that an API route is the agent\'s own to try', (name) => {
    expect(recipe(name)).toMatch(/API (?:or form )?route.{0,60}yourself.{0,10}`curl`.{0,12}test/);
  });
});
