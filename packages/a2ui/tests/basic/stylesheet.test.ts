// @vitest-environment node
// What the stylesheet of the Basic Catalog is made of, read as text. How it behaves is in e2e/style.spec.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
// @ts-expect-error The gallery's files are plain modules for Node, without types.
import { policy } from '../../gallery/files.mjs';

const ROOT = resolve(import.meta.dirname, '../../../..');
const SHEET = readFileSync(resolve(ROOT, 'packages/a2ui/src/basic/basic.css'), 'utf8');
/** Without its comments, which may say any word. */
const RULES = SHEET.replace(/\/\*[\s\S]*?\*\//g, '');

/** What stands before each `{` at one depth of the sheet. */
function preludes(depth: number): string[] {
  const found: string[] = [];
  let at = 0, start = 0;
  for (const [index, sign] of [...RULES].entries()) {
    if (sign === '{') {
      if (at === depth) found.push(RULES.slice(start, index).trim());
      at += 1;
      start = index + 1;
    } else if (sign === '}') {
      at -= 1;
      start = index + 1;
    } else if (sign === ';') start = index + 1;
  }
  return found;
}

it('the gallery is served under the style policy of forma-server', () => {
  // The directives as the server writes them: crates/forma-server/src/csp.rs, strict_directives.
  const source = readFileSync(resolve(ROOT, 'crates/forma-server/src/csp.rs'), 'utf8');
  const body = source.slice(source.indexOf('fn strict_directives'), source.indexOf('/// Write a policy from its directives'));
  const directives = body.split(/\(\s*"(?=[a-z-]+",)/).slice(1).map(part => {
    const name = part.slice(0, part.indexOf('"'));
    const sources = [...part.slice(name.length + 1).matchAll(/nonce_source|"([^"]+)"/g)].map(([all, word]) => word ?? (all && "'nonce-N'"));
    return [name, ...sources].join(' ');
  });
  expect(directives).toHaveLength(14);
  expect(directives).toContain("style-src 'nonce-N' 'self'");
  expect(directives).toContain("style-src-attr 'unsafe-inline'");
  // Word for word, and then the one source that a route adds for sound and film of its own origin.
  expect(policy('N')).toBe(`${directives.join('; ')}; media-src 'self'`);
});

it('the sheet is one cascade layer, and every rule in it starts at what the package draws: a surface, or the status beside surfaces', () => {
  expect(preludes(0)).toEqual(['@layer a2ui']);
  const top = preludes(1);
  // The names for both, then each of the two, the three rules for a scheme, and the one movement.
  expect(top.slice(0, 2)).toEqual([':where(.a2ui-surface, .a2ui-status)', ':where(.a2ui-surface)']);
  expect(top).toHaveLength(7);
  const drawn = String.raw`:is\(\.a2ui-surface, \.a2ui-status\)`;
  const starts = new RegExp(String.raw`^(:where\(\.a2ui-surface(, \.a2ui-status)?\)|:where\(\.a2ui-status\)|:where\((\.a2ui-(dark|light) )+${drawn}, (\.a2ui-(dark|light) )*${drawn}\.a2ui-(dark|light)\)|@keyframes a2ui-[a-z]+)$`);
  for (const prelude of top) expect(prelude).toMatch(starts);
  // Inside them no rule climbs out again: nothing is written from the root or the body.
  expect(RULES).not.toMatch(/(^|[\s,{}>+~])(:root|html|body|:host)\b|@property|@font-face/m);
});

it('it asks for nothing from elsewhere and forces nothing on a page', () => {
  expect(RULES).not.toMatch(/url\(|@import|!important|expression\(|javascript:/i);
  // A name that a page could have for something else is only ever read, with a value to fall back on.
  for (const [, name] of RULES.matchAll(/(--[a-z0-9_-]+)\s*:/g)) expect(name).toMatch(/^--_a2ui-/);
  for (const [, name] of RULES.matchAll(/var\((--[a-z0-9_-]+)\)/g)) expect(name).toMatch(/^--_a2ui-/);
});

it('space and direction are logical, so a text that runs from right to left needs no other sheet', () => {
  const physical = [...RULES.matchAll(/(?:^|[;{\s])((?:margin|padding|border|inset)-(?:left|right|top|bottom)[a-z-]*|left|right|top|bottom|float|(?:min-|max-)?(?:width|height))\s*:/gm)].map(match => match[1]);
  expect(physical).toEqual([]);
  expect(RULES).not.toMatch(/text-align:\s*(left|right)|:\s*(?:to\s+)?(left|right)\s*;/);
  // The words it uses in their place.
  for (const word of ['inline-size', 'block-size', 'padding-inline-start', 'margin-inline', 'border-block-end', 'inset-block-start', 'text-align: start', ':dir(rtl)']) expect(RULES).toContain(word);
});
