// BB-124's sentences (bug bash round 5; B.4, D.1): verify full requests no
// route with a parameter (/blog/:slug), and the block, the skill, the README
// and the recipes said it GETs every route.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RECIPES } from '../../scripts/docs-bundle.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\s+/g, ' ');
const TEXTS: [string, string][] = [
  ['the AGENTS.md block', read('../../templates/agents-block.md')],
  ['the skill', read('../../skills/forma-stack/SKILL.md')],
  ['the README', read('../../README.md')],
  ...RECIPES.map((name: string): [string, string] => [`recipes/${name}`, read(`../../knowledge/3.2.0/recipes/${name}.md`)]),
];

describe('BB-124: which routes verify full requests', () => {
  it.each(TEXTS)('%s says no more than those without a parameter', (_name, text) => {
    const claims = text.match(/(?:GET per route|GETs each \w+|GET of every \w+|requests each \w+).{0,21}/g) ?? [];
    expect(claims.filter((claim) => !/(?:route|page) without a parameter/.test(claim))).toEqual([]);
  });

  it.each(TEXTS.slice(0, 3))('%s names the limit', (_name, text) => {
    expect(text).toContain('one GET per route without a parameter');
  });
});
