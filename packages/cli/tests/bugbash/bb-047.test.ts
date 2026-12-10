// BB-047 (bug bash stage 1 round 2, T3.7): the renderer strips the whole
// Unicode Default_Ignorable_Code_Point set, with the bidi controls and the
// tag block, in one pattern (render.ts INVISIBLE). The hand-listed ranges
// missed U+180B to U+180D and U+180F (Mongolian variation selectors), U+17B4
// and U+17B5, U+2065, U+FFF0 to U+FFF8 and the unassigned part of plane 14.

import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { renderMessage, stripUnsafe, stripUnsafeLine } from '../../src/core/render.js';
import { makeStack, tempDir } from '../fixtures.js';
import { call, connect, textOf } from '../mcp-client.js';

/** Every code point (surrogates aside) that matches `property`. */
function codePoints(property: RegExp): number[] {
  const out: number[] = [];
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    if (property.test(String.fromCodePoint(cp))) out.push(cp);
  }
  return out;
}

const hex = (cps: number[]) => cps.map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);

/** The code points of `set` that `strip` leaves between two letters. */
function left(set: number[], strip: (text: string) => string): string[] {
  return hex(set.filter((cp) => strip(`a${String.fromCodePoint(cp)}b`) !== 'ab'));
}

/** The triage's list: default-ignorable, neither Cc nor Cf, and two unassigned plane-14 points. */
const REPORTED = [0x180b, 0x180c, 0x180d, 0x180f, 0x17b4, 0x17b5, 0x2065, 0xfff0, 0xe0080, 0xe01f0];

describe('BB-047: one pattern strips every invisible code point', () => {
  const sets: Array<[string, number[]]> = [
    ['Default_Ignorable_Code_Point', codePoints(/\p{Default_Ignorable_Code_Point}/u)],
    ['Bidi_Control', codePoints(/\p{Bidi_Control}/u)],
    ['the tag block U+E0000 to U+E007F', Array.from({ length: 0x80 }, (_, i) => 0xe0000 + i)],
    ['format characters (Cf)', codePoints(/\p{Cf}/u)],
    ["the triage's list", REPORTED],
  ];
  for (const [name, set] of sets) {
    it(`stripUnsafe and stripUnsafeLine leave none of ${name} (${set.length} code points)`, () => {
      expect(set.length).toBeGreaterThan(0);
      expect(left(set, stripUnsafe)).toEqual([]);
      expect(left(set, stripUnsafeLine)).toEqual([]);
    });
  }

  it('control characters (Cc) never survive: a line break or tab becomes a space, the rest go', () => {
    const cc = codePoints(/\p{Cc}/u);
    expect(hex(cc.filter((cp) => /\p{Cc}/u.test(stripUnsafe(`a${String.fromCodePoint(cp)}b`))))).toEqual([]);
    expect(hex(cc.filter((cp) => /\p{Cc}/u.test(stripUnsafeLine(`a${String.fromCodePoint(cp)}b`))))).toEqual([]);
  });

  it('visible text is kept: letters with marks, CJK, emoji, a no-break space', () => {
    for (const text of ['né é', '漢字 かな 한글', 'a b', '👍 ok', 'ᠮᠣᠩᠭᠣᠯ']) expect(stripUnsafe(text)).toBe(text);
  });
});

describe('BB-047: no door prints the reported code points', () => {
  const HIDDEN = REPORTED.map((cp) => String.fromCodePoint(cp)).join('');
  const RAW = /[᠋-᠏឴឵⁥￰-￸\u{e0080}\u{e01f0}]/u;

  it('a finding message', () => {
    expect(renderMessage(`BUILD-610 bad${HIDDEN} props`, { root: '/t/app' })).toBe('BUILD-610 bad props');
  });

  it('the shell door, text and JSON', async () => {
    for (const json of [false, true]) {
      let out = '';
      const io = { stdout: { write: (s: string) => ((out += s), true) }, stderr: { write: (s: string) => ((out += s), true) } };
      const exit = await run(['explain', `AB${HIDDEN}CD`, ...(json ? ['--json'] : [])], { cwd: makeStack(tempDir()), env: {}, reexec: false, ...io });
      expect(exit).toBe(2);
      expect(out).not.toMatch(RAW);
      // The echo names each one (BB-049): never raw, and never the plain ABCD the caller did not pass.
      expect(out).not.toMatch(/unknown code \\?"ABCD\\?"/);
      expect(out).toMatch(/unknown code \\?"AB<U\+180B><U\+180C>/);
    }
  });

  it('the MCP door, text and structured content', async () => {
    const client = await connect(makeStack(tempDir()));
    const result = await call(client, 'explain', { code: `AB${HIDDEN}CD` });
    expect(textOf(result)).not.toMatch(RAW);
    expect(JSON.stringify(result.structuredContent)).not.toMatch(RAW);
  });
});
