// The forma-stack skill for 3.2.1 (plan §6, §7, step 3.4): valid under
// scripts/check-skill.mjs, and naming the CLI loop, the recipes, the done
// command and the install lines exactly as plan §7 states them.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_DIR } from '../scripts/bundle-knowledge.mjs';
import { RECIPES } from '../scripts/docs-bundle.mjs';
import { checkSkill } from '../scripts/check-skill.mjs';

const skill = readFileSync(path.join(PACKAGE_DIR, 'skills', 'forma-stack', 'SKILL.md'), 'utf8');
const slugs = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'templates', 'docs-slugs.json'), 'utf8')).site;
const version = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8')).version;

describe('the forma-stack skill', () => {
  it('passes check-skill', () => {
    expect(checkSkill(skill, { slugs }).problems).toEqual([]);
  });

  it('names the CLI loop, every recipe and the done command', () => {
    for (const step of ['forma info', 'forma check', 'forma explain <CODE>', 'forma docs <slug>', 'forma docs recipes', 'forma docs recipes/<name>', 'npx --offline --no-install @getforma/cli verify full']) {
      expect(skill, step).toContain(step);
    }
    for (const name of RECIPES) expect(skill, name).toContain(name);
    expect(skill).toMatch(/forma add page <name>/);
    expect(skill).toMatch(/forma add island <Name>/);
  });

  it('carries the install and launch lines of plan §7 for this version', () => {
    for (const line of [
      `cd admin && npm i -D -E @getforma/cli@${version} && npx --offline --no-install @getforma/cli agents --client claude`,
      'npx --offline --no-install @getforma/cli <cmd>',
      'node admin/node_modules/@getforma/cli/bin/forma.js <cmd>',
      `npx -y @getforma/cli@${version} new <name> --template minimal --agents claude`,
      '"args":["admin/node_modules/@getforma/cli/bin/forma.js","mcp"]',
    ]) {
      expect(skill, line).toContain(line);
    }
    expect(skill).not.toMatch(/@getforma\/cli@(latest|\^|~)/);
  });

  it('gives MCP as here, with its clients, and no release it arrives in (D56)', () => {
    expect(skill).toContain('MCP clients: `forma agents --client claude` (or `cursor`, `vscode`)');
    expect(skill.replace(/\s+/g, ' ')).toContain('A clean `forma check`, or MCP `check`, is not done.');
    expect(skill).not.toMatch(/\bfrom @getforma\/cli 3\.2\.2/);
  });
});
