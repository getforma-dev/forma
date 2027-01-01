// @vitest-environment node
// What the stylesheet of the Basic Catalog is made of, read as text. How it behaves is in e2e/style.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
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

it('the sheet is one cascade layer, and every rule in it starts at what the package draws: a surface, or what the package puts beside surfaces', () => {
  expect(preludes(0)).toEqual(['@layer a2ui']);
  const top = preludes(1);
  // The names for all, then each of the three, the room between them, the three rules for a scheme, and the one movement.
  const all = ['.a2ui-surface', '.a2ui-status', '.a2ui-questions'];
  expect(top.slice(0, 5)).toEqual([`:where(${all.join(', ')})`, ...all.map(each => `:where(${each})`), expect.stringMatching(/^:where\(\.a2ui-surface, \.a2ui-status:has\(.*\), \.a2ui-questions:has\(.*\)\) ~ :where\(\.a2ui-surface, \.a2ui-status, \.a2ui-questions\)$/)]);
  expect(top).toHaveLength(9);
  const drawn = String.raw`:is\(\.a2ui-surface, \.a2ui-status, \.a2ui-questions\)`;
  const starts = new RegExp(String.raw`^(:where\((\.a2ui-(dark|light) )+${drawn}, (\.a2ui-(dark|light) )*${drawn}\.a2ui-(dark|light)\)|@keyframes a2ui-[a-z]+)$`);
  for (const prelude of top.slice(5)) expect(prelude).toMatch(starts);
  // Inside them no rule climbs out again: nothing is written from the root or the body.
  expect(RULES).not.toMatch(/(^|[\s,{}>+~])(:root|html|body|:host)\b|@property|@font-face/m);
});

it('it asks for nothing from elsewhere and forces nothing on a page', () => {
  expect(RULES).not.toMatch(/url\(|@import|!important|expression\(|javascript:/i);
  // A name that a page could have for something else is only ever read, with a value to fall back on. Seven names
  // are the sheet's to set, for a component of the application that stands on a surface (FORMA-654): each is one
  // private name and nothing else, on what the package draws, and no rule of the sheet reads one.
  const SET = ['--a2ui-text', '--a2ui-text-quiet', '--a2ui-accent', '--a2ui-on-accent', '--a2ui-line', '--a2ui-surface', '--a2ui-error'];
  const set = [...RULES.matchAll(/(--[a-z0-9_-]+)\s*:\s*([^;]+);/g)].filter(([, name]) => !name!.startsWith('--_a2ui-'));
  expect([...new Set(set.map(([, name]) => name))]).toEqual(SET);
  for (const [, name, value] of set) expect([name, value]).toEqual([name, expect.stringMatching(/^var\(--_a2ui-[a-z-]+\)$/)]);
  for (const name of SET) expect(RULES).not.toMatch(new RegExp(`var\\(${name}[,)]`));
  for (const [, name] of RULES.matchAll(/var\((--[a-z0-9_-]+)\)/g)) expect(name).toMatch(/^--_a2ui-/);
});

it('space and direction are logical, so a text that runs from right to left needs no other sheet', () => {
  const physical = [...RULES.matchAll(/(?:^|[;{\s])((?:margin|padding|border|inset)-(?:left|right|top|bottom)[a-z-]*|left|right|top|bottom|float|(?:min-|max-)?(?:width|height))\s*:/gm)].map(match => match[1]);
  expect(physical).toEqual([]);
  expect(RULES).not.toMatch(/text-align:\s*(left|right)|:\s*(?:to\s+)?(left|right)\s*;/);
  // The words it uses in their place.
  for (const word of ['inline-size', 'block-size', 'padding-inline-start', 'margin-inline', 'border-block-end', 'inset-block-start', 'text-align: start', ':dir(rtl)']) expect(RULES).toContain(word);
});

it('what a field says has one shape: a box of notes with an error and hints, in every view and in the sheet', () => {
  const views = readdirSync(resolve(ROOT, 'packages/a2ui/src/basic')).filter(name => name.endsWith('.tsx')).map(name => [name, readFileSync(resolve(ROOT, 'packages/a2ui/src/basic', name), 'utf8')] as const);
  const says = views.filter(([, view]) => /props\.(?:error|hint|problem|advice|quiet)\b/.test(view));
  expect(says.map(([name]) => name)).toEqual(['Button.tsx', 'CheckBox.tsx', 'ChoicePicker.tsx', 'DateTimeInput.tsx', 'Slider.tsx', 'TextField.tsx']);
  // Each sentence in an element of one of the two classes, and those in the one box that the control names.
  for (const [name, view] of says) {
    const [, notes = ''] = /class="a2ui-notes" id=\{props\.domId\}[^>]*>\n([\s\S]*?)\n\s*<\/(?:div|span)>\n/.exec(view) ?? [];
    expect([...notes.matchAll(/<(?:p|span) class="a2ui-(error|hint)"[^>]*>\{\(\) => props\.\w+\}/g)].map(([, kind]) => kind).slice(0, 2), name).toEqual(['error', 'hint']);
    expect(view.match(/a2ui-(?:error|hint)/g), name).toHaveLength(notes.match(/a2ui-(?:error|hint)/g)!.length);
  }
  // And the sheet names no class that nothing draws.
  const drawn = [...views.map(([, view]) => view), ...['renderer', 'approvals'].flatMap(folder => readdirSync(resolve(ROOT, 'packages/a2ui/src', folder)).map(name => readFileSync(resolve(ROOT, 'packages/a2ui/src', folder, name), 'utf8')))].join('\n').replaceAll('${QUESTIONS}', 'a2ui-questions');
  const named = [...new Set([...RULES.matchAll(/\.(a2ui-[a-z-]+)/g)].map(([, name]) => name as string))].filter(name => name !== 'a2ui-dark' && name !== 'a2ui-light');
  expect(named.length).toBeGreaterThan(40);
  expect(named.filter(name => !new RegExp(`(?<!-)${name}(?![a-z-])`).test(drawn))).toEqual([]);
});
