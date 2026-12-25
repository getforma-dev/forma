// BB-274 (3.2.5 round 2, E.3): the entry that forma agents prints to copy into
// a user's config named a folder that is not there when the app's path holds an
// invisible character (an emoji's U+FE0F) or two spaces in a row: the text form
// dropped the one and folded the other. The entry writes such a character as
// the format's own escape, so the copied path is the path.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { absoluteBin } from '../../src/core/agents.js';
import { readToml } from '../../src/core/cargo.js';
import { makeStack, tempDir } from '../fixtures.js';
import { forma } from '../scaffold-app.js';

/** The args of the entry, as the client reads what stands in `text`. */
const READ: Record<string, (text: string) => unknown> = {
  codex: (text) => (readToml(text) as unknown as { mcp_servers: { 'forma-stack': { args: unknown } } }).mcp_servers['forma-stack'].args,
  'claude-desktop': (text) => (JSON.parse(`{${text}}`) as { 'forma-stack': { args: unknown } })['forma-stack'].args,
};

/** The lines of the entry in the text form. */
function entryOf(out: string): string {
  const lines = out.split('\n');
  const from = lines.findIndex((l) => /^ {2}(\[mcp_servers|"forma-stack")/.test(l));
  const to = lines.findIndex((l, i) => i > from && !l.startsWith('  '));
  return lines.slice(from, to === -1 ? undefined : to).map((l) => l.slice(2)).join('\n');
}

const NAMES: Array<[string, string]> = [
  ['a variation selector', 'Meine \u2764\uFE0F Rezepte'],
  ['a joined emoji', 'app \u{1F468}\u200D\u{1F373}'],
  ['a zero-width non-joiner', 'a\u200Cb'],
  ['a no-break space', 'a\u00A0b'],
  ['an invisible character past U+FFFF', 'a\u{E0101}b'],
  ['two spaces', 'two  spaces'],
  ['a plain emoji', 'plain \u{1F373} app'],
];

describe.skipIf(process.platform === 'win32')('BB-274: the entry to copy names the app that is there', () => {
  for (const client of ['codex', 'claude-desktop']) {
    it.each(NAMES)(`${client}: %s`, async (_what, name) => {
      const root = makeStack(path.join(tempDir(), name));
      const bin = [absoluteBin(root), 'mcp'];
      const { exit, out } = await forma(root, ['agents', '--client', client]);
      expect(exit).toBe(0);
      expect(READ[client](entryOf(out))).toEqual(bin);
      // Nothing invisible is printed as it is.
      expect(out).not.toMatch(/[\p{Cf}\p{Default_Ignorable_Code_Point}\u00A0]/u);
      const json = JSON.parse((await forma(root, ['agents', '--client', client, '--json'])).out);
      expect(READ[client](json.entry.text)).toEqual(bin);
    });
  }
});
