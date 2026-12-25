/**
 * The patterns that `scripts/a2ui-upstream-verdicts.mjs` asks upstream about, and that the page
 * and the server must answer in the same way (FORMA-573).
 *
 * First those of the fixture, then random ones from its grammar. `crates/forma-a2ui/tests/regex.rs`
 * makes the same ones, step by step, so a change here is a change there.
 *
 * Verified by: packages/a2ui/tests/functions/regex-safety.test.ts, crates/forma-a2ui/tests/regex.rs
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const FILE = join(resolve(import.meta.dirname, '..'), 'packages/a2ui/tests/fixtures/regex.json');
const GENERATED = 25_000;

/** One letter for each reason to refuse a pattern. */
export const REFUSALS = { PATTERN_TOO_LONG: 'l', UNSUPPORTED_SYNTAX: 'u', NESTED_QUANTIFIER: 'n', OVERLAPPING_ALTERNATION: 'o', ADJACENT_OVERLAP: 'a' };

export function patterns() {
  const { text, pairs, grammar } = JSON.parse(readFileSync(FILE, 'utf8'));
  let state = 20261224;
  // Xorshift, on 32 bits.
  const random = below => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % below;
  };
  const pick = list => list[random(list.length)];

  const sequence = (depth, odd) => {
    let pattern = '';
    for (let parts = 1 + random(3); parts > 0; parts -= 1) {
      if (odd && random(12) === 0) {
        pattern += pick(grammar.odd);
        continue;
      }
      const kind = random(depth > 0 ? 14 : 9);
      if (kind === 8) {
        pattern += pick(grammar.anchors);
        continue;
      }
      if (kind < 8) pattern += pick(grammar.characters);
      else {
        pattern += `${pick(kind < 13 ? grammar.groups : grammar.lookaheads)}${sequence(depth - 1, odd)}`;
        while (random(3) === 0) pattern += `|${random(8) === 0 ? '' : sequence(depth - 1, odd)}`;
        pattern += ')';
        if (kind === 13) continue;
      }
      if (random(2) === 0) pattern += pick(grammar.quantifiers);
    }
    return pattern;
  };

  const list = [...text.map(({ pattern }) => pattern), ...pairs.flatMap(({ rows }) => rows.flatMap(({ inside, outside }) => [inside, outside]))];
  const seen = new Set(list);
  for (const end = list.length + GENERATED; list.length < end;) {
    const pattern = `${pick(['', '^'])}${sequence(random(4), random(4) === 0)}`;
    if (seen.has(pattern)) continue;
    seen.add(pattern);
    list.push(pattern);
  }
  return list;
}
