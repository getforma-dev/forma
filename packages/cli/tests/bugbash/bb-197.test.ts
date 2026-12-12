// BB-197 (bug bash round 8, A.1): every TS2322 "Property 'x' does not exist on
// type '...HTMLAttributes'" got the line that says Forma 3.2's JSX types lack
// some standard attributes and to declare x in jsx.d.ts, for React's key and
// defaultValue and for a misspelt name too. That line is for a standard
// attribute of HTML or SVG only; any other name is to be corrected or removed.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { typesCatalogue } from '../../src/core/types.js';

const lacking = (name: string, type: string) =>
  `Type '{ ${name}: string; }' is not assignable to type '${type}'. Property '${name}' does not exist on type '${type}'.`;

describe('BB-197: the jsx.d.ts line is for a standard attribute only', () => {
  it.each([
    ['key', 'HTMLAttributes<HTMLHeadingElement>', 'createList'],
    ['defaultValue', 'InputHTMLAttributes', 'value='],
    ['alternate', 'ImgHTMLAttributes', 'remove'],
  ])('%s gets the line to correct or remove it', (name, type, word) => {
    const fix = typesCatalogue('TS2322', lacking(name, type)).fix;
    expect(fix).not.toContain('jsx.d.ts');
    expect(fix).toContain('remove');
    expect(fix).toContain(word);
  });

  it.each([
    ['inputmode', 'InputHTMLAttributes'],
    ['datetime', 'HTMLAttributes<HTMLTimeElement>'],
  ])('%s keeps the jsx.d.ts line', (name, type) => {
    expect(typesCatalogue('TS2322', lacking(name, type)).fix).toContain('jsx.d.ts');
  });

  it('capture (HTML Media Capture) keeps the jsx.d.ts line', () => {
    expect(typesCatalogue('TS2322', lacking('capture', 'InputHTMLAttributes')).fix).toContain('jsx.d.ts');
  });

  it("an SVG name in camelCase gets the line with SVG's hyphenated spelling", () => {
    const fix = typesCatalogue('TS2322', lacking('vectorEffect', 'SVGAttributes<SVGPathElement>')).fix;
    expect(fix).toContain('jsx.d.ts');
    expect(fix).toContain('vector-effect');
  });

  it.each([
    ['fontSize', 'HTMLAttributes<HTMLDivElement>', 'font-size'],
    ['clipPath', 'HTMLAttributes<HTMLDivElement>', 'clip-path'],
  ])('%s on an HTML element is no attribute of HTML: no SVG spelling, no jsx.d.ts', (name, type, svg) => {
    const fix = typesCatalogue('TS2322', lacking(name, type)).fix;
    expect(fix).not.toContain(svg);
    expect(fix).not.toContain('jsx.d.ts');
    expect(fix).toContain('remove');
  });

  it("recipes/form-post's 'Do not drop the attribute' is about a standard attribute", () => {
    const recipe = readFileSync(path.join(import.meta.dirname, '..', '..', 'knowledge', '3.2.0', 'recipes', 'form-post.md'), 'utf8');
    const paragraph = recipe.split('\n').find((l) => l.includes('Do not drop')) ?? '';
    expect(paragraph).toContain('standard');
  });
});
