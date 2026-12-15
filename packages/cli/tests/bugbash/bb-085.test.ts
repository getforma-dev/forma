// BB-085 (bug bash round 3, T4.7): the testing recipe says which frontend
// build `forma verify` runs. verify runs `npm run build:ssr` where
// admin/package.json has that script, else `npm run build`; the recipe said
// "build:ssr on minimal, build on the others", which is false for
// native-router. The sentence is checked against the scripts of the three
// templates this CLI scaffolds (the pinned @getforma/create-app).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppBin, TEMPLATES } from '../../src/commands/new.js';
import { recipeText } from '../recipe-code.js';

/** package.json's folder of the pinned create-app: its bin is <package>/dist/<file>. */
function createAppDir(): string {
  let dir = path.dirname(createAppBin());
  while (!readableJson(path.join(dir, 'package.json'))) dir = path.dirname(dir);
  return dir;
}

function readableJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** True when the template's admin/package.json has a build:ssr script: verify then runs it. */
function hasSsrScript(template: string): boolean {
  const pkg = readableJson(path.join(createAppDir(), 'templates', template, 'admin', 'package.json'));
  const scripts = (pkg?.scripts ?? {}) as Record<string, unknown>;
  expect(typeof scripts.build, template).toBe('string');
  return typeof scripts['build:ssr'] === 'string';
}

/** The recipe's sentence about verify's frontend build, as its two halves: what it says of build:ssr, and of build. */
function buildSentence(): { ssr: string; plain: string } {
  const text = recipeText('testing');
  const said = /runs the frontend build \(([^)]*)\)/.exec(text)?.[1];
  expect(said, 'the sentence "It runs the frontend build (...)"').toBeDefined();
  const at = said!.indexOf('`npm run build`');
  expect(said!.startsWith('`npm run build:ssr`')).toBe(true);
  expect(at).toBeGreaterThan(0);
  return { ssr: said!.slice(0, at), plain: said!.slice(at) };
}

describe('BB-085: the testing recipe names the build verify runs on each template', () => {
  it('does not say `npm run build` for "the others"', () => {
    expect(recipeText('testing')).not.toContain('on the others');
  });

  it('gives the rule: build:ssr where the app has that script', () => {
    expect(buildSentence().ssr).toMatch(/has that script/);
  });

  it.each([...TEMPLATES])('%s: named beside the script verify runs there, and not beside the other', (template) => {
    const { ssr, plain } = buildSentence();
    const names = (half: string) => new RegExp(`(?<![\\w-])${template}(?![\\w-])`).test(half);
    expect([names(ssr), names(plain)], `${template}: ${ssr}| ${plain}`).toEqual(hasSsrScript(template) ? [true, false] : [false, true]);
  });
});
