import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { patterns, REFUSALS } from '../../../../scripts/a2ui-regex-patterns.mjs';
import { parsePattern } from '../../src/basic/regex.js';
import { newBudget } from '../../src/engine.js';
import { call, failureOf, page } from './support.js';

const read = (path: string): unknown => JSON.parse(readFileSync(resolve(__dirname, '../../../..', path), 'utf8'));
/** Also read by crates/forma-a2ui/tests/regex.rs. */
const fixture = read('packages/a2ui/tests/fixtures/regex.json') as {
  text: { pattern: string; refused: string | null }[];
  pairs: { rule: string; rows: { inside: string; outside: string; refused: string }[] }[];
  allowed: { pattern: string; text: string }[];
};

/** Upstream's word for the reason, or null for a pattern that is matched. */
function refusal(pattern: string): string | null {
  try {
    parsePattern(pattern);
    return null;
  } catch (error) {
    return /^Function "regex" refuses its pattern: (\w+)\.$/.exec((error as Error).message)?.[1] ?? String(error);
  }
}

const REFUSED: [string, string][] = [
  ['(a+)+$', 'NESTED_QUANTIFIER'], ['(a*){2,5}', 'NESTED_QUANTIFIER'], ['((?:a+b)c)*', 'NESTED_QUANTIFIER'], ['(a{2,})+', 'NESTED_QUANTIFIER'], ['(?:(?=a*)b)+', 'NESTED_QUANTIFIER'],
  ['(a|ab)*c', 'OVERLAPPING_ALTERNATION'], ['(\\d|[0-5])+', 'OVERLAPPING_ALTERNATION'], ['((a)|(?:b|a))+', 'OVERLAPPING_ALTERNATION'], ['(?:.|\\u{1F600})*', 'OVERLAPPING_ALTERNATION'], ['([^b]|a)+', 'OVERLAPPING_ALTERNATION'],
  ['\\d+\\d+', 'ADJACENT_OVERLAP'], ['\\d+\\s*\\d+', 'ADJACENT_OVERLAP'], ['a+\\ba+', 'ADJACENT_OVERLAP'], ['(a+)a*', 'ADJACENT_OVERLAP'], ['\\w+x?[^0]*', 'ADJACENT_OVERLAP'], ['.*.*', 'ADJACENT_OVERLAP'],
  ['(a)\\1', 'UNSUPPORTED_SYNTAX'], ['(?<n>a)\\k<n>', 'UNSUPPORTED_SYNTAX'], ['(?<=a)b', 'UNSUPPORTED_SYNTAX'], ['(?<!a)b', 'UNSUPPORTED_SYNTAX'], ['(?i)a', 'UNSUPPORTED_SYNTAX'], ['(?i:a)', 'UNSUPPORTED_SYNTAX'],
  ['\\p{L}', 'UNSUPPORTED_SYNTAX'], ['[\\P{L}]', 'UNSUPPORTED_SYNTAX'], ['\\cA', 'UNSUPPORTED_SYNTAX'], ['\\01', 'UNSUPPORTED_SYNTAX'], ['[', 'UNSUPPORTED_SYNTAX'], ['a{2', 'UNSUPPORTED_SYNTAX'], ['\\', 'UNSUPPORTED_SYNTAX'], ['\\a', 'UNSUPPORTED_SYNTAX'],
  // What the check let through before it became stricter, and a browser would not come back from most of it.
  ['a?'.repeat(60) + 'a'.repeat(60) + 'b', 'ADJACENT_OVERLAP'], ['.*a.*a.*a.*a.*ab', 'ADJACENT_OVERLAP'], ['((a{0,50}){0,50}){0,50}b', 'NESTED_QUANTIFIER'], ['(?:a|a){60}b', 'OVERLAPPING_ALTERNATION'],
  ['(((a{1,9}){1,9}){1,9}){1,9}b', 'NESTED_QUANTIFIER'], ['(?=.*a)'.repeat(36), 'ADJACENT_OVERLAP'], [`${'(?:'.repeat(28)}\\b${'){2,9}'.repeat(28)}`, 'NESTED_QUANTIFIER'], ['(a{1,1000}){2}', 'NESTED_QUANTIFIER'],
  ['a'.repeat(257), 'PATTERN_TOO_LONG'], ['\u{1F600}'.repeat(257), 'PATTERN_TOO_LONG'],
];

describe('a pattern', () => {
  it.each(REFUSED)('the pattern %s is refused before any match runs', (pattern, reason) => {
    // Reading it gives no matcher at all.
    expect(failureOf(() => parsePattern(pattern))).toBe(`EXPRESSION_ERROR: Function "regex" refuses its pattern: ${reason}.`);
    // Not even a value that is too long for any pattern is an answer.
    const { evaluate } = page({ v: 'a'.repeat(5000) });
    expect(failureOf(() => evaluate(call('regex', { value: { '@path': '/v' }, pattern })))).toContain(reason);
  });

  it.each([
    '^[a-z]+@[a-z]+\\.com$', '^(?=.*\\d).{8,}$', '\\w+\\s+\\w+', '(?:ab+)?c', '(a|b)*c', '(a+)?', '(a{1,9}){2}', '(?:a|a)', 'a+b+a+', '\\\\p{2}', '[\\\\p]', '[(?<]', '(?:)', '', '\u{1F600}'.repeat(256), '\\d+(?:\\.\\d+)?',
  ])('%s is accepted', pattern => {
    expect(() => parsePattern(pattern)).not.toThrow();
  });

  it("of the standard's text gets the answer of the text", () => {
    const text = readFileSync(resolve(__dirname, '../../../../spec/vendor/a2ui/upstream/specification/v1_0/docs/a2ui_protocol.md'), 'utf8');
    const section = text.slice(text.indexOf('#### `regex` safety check'), text.indexOf('### The `@index` function'));
    for (const { pattern, refused } of fixture.text) {
      expect(section, pattern).toContain(`\`${pattern}\``);
      expect(refusal(pattern), pattern).toBe(refused);
    }
    // And every example of the text is here.
    const examples = /#### `regex` examples([^]*)/.exec(section)?.[1]?.match(/`[^`]+`/g) ?? [];
    expect(examples.length).toBeGreaterThan(12);
    for (const example of examples.slice(1).map(quoted => quoted.slice(1, -1))) expect(fixture.text.map(({ pattern }) => pattern)).toContain(example);
  });

  it.each(fixture.pairs)('just inside a rule passes, and one just outside is refused: $rule', ({ rows }) => {
    for (const { inside, outside, refused } of rows) expect([inside, refusal(inside), outside, refusal(outside)]).toEqual([inside, null, outside, refused]);
  });

  it("gets upstream's answer, unless the text decides otherwise", () => {
    for (const { pattern } of fixture.allowed) expect(refusal(pattern), pattern).toBeNull();
    const { regex } = read('spec/agent-ui/corpus/validation/upstream-verdicts.json') as { regex: string };
    const list = patterns();
    expect(list.length, 'run node scripts/a2ui-upstream-verdicts.mjs').toBe(regex.length);
    expect(list.length).toBeGreaterThan(25_000);
    // Enough of each answer, or the comparison says nothing.
    for (const letter of 'uoan.') expect(regex.split(letter).length, letter).toBeGreaterThan(200);
    let other = 0;
    list.forEach((pattern, index) => {
      const refused = refusal(pattern) as keyof typeof REFUSALS | null;
      const ours = refused === null ? '.' : REFUSALS[refused];
      const upstream = regex[index];
      if (ours === upstream) return;
      other += 1;
      const syntax = upstream === 'u' && fixture.allowed.some(row => pattern.includes(row.pattern));
      // Both refuse it. Upstream's word is about a choice that is repeated zero times.
      const never = ours === 'n' && upstream === 'o' && pattern.includes('{0}');
      if (!syntax && !never) expect.fail(`${JSON.stringify(pattern)}: ${ours} here, ${upstream} upstream`);
    });
    expect(other).toBeLessThan(1000);
  }, 60_000);

  it('may have letters after a "\\\\" that look like a character', () => {
    expect(['\\\\uzzzz', '\\\\u{99999999}'].map(refusal)).toEqual([null, null]);
  });
});

describe('a match', () => {
  it('counts characters, not halves of them, and is false for a value past the cap', () => {
    const check = (value: string, pattern: string): unknown => page({ value }).evaluate(call('regex', { value: { '@path': '/value' }, pattern }));
    expect([check('\u{1F600}'.repeat(4096), '^.+$'), check('\u{1F600}'.repeat(4097), '^.+$'), check('a'.repeat(10_000), 'a')]).toEqual([{ valid: true }, { valid: false }, { valid: false }]);
  });

  /** Patterns from a small grammar, with every construct of the dialect. */
  function randomPattern(random: (below: number) => number, depth: number): string {
    const pick = (list: readonly string[]): string => list[random(list.length)]!;
    let pattern = '';
    for (let parts = 1 + random(3); parts > 0; parts -= 1) {
      const kind = random(depth > 0 ? 14 : 9);
      const inside = (): string => randomPattern(random, depth - 1);
      if (kind < 8) pattern += pick(['a', 'b', 'c', '\u{1F600}', '.', '\\d', '\\w', '\\s', '\\W', '\\D', '\\S', '[ab]', '[^a]', '[a-c]', '[^\\w]', '[\\d\\s]', '\\u{1F600}', '\\ud83d\\ude00', '\\x61', '\\u0062', '\\n', '\\.', '[\\]a]', '\\0', 'é', 'ſ', '[-a]', '1', '_', '\\/']);
      else if (kind === 8) pattern += pick(['^', '$', '\\b', '\\B']);
      else if (kind < 12) pattern += `${pick(['(', '(?:'])}${inside()}${random(2) ? `|${inside()}` : ''}${random(6) === 0 ? '|' : ''})`;
      else pattern += `${pick(['(?=', '(?!'])}${inside()})`;
      if (kind !== 8 && kind < 12 && random(3) === 0) pattern += pick(['*', '+', '?', '{2}', '{0,2}', '{1,}', '{1,3}', '*?', '+?', '??', '{2,3}?', '{0}']);
    }
    return pattern;
  }

  it('is what the browser says, for every pattern that is accepted', () => {
    let seed = 20261224;
    const random = (below: number): number => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % below; };
    const characters = ['a', 'b', 'c', '\u{1F600}', '1', ' ', '\n', 'é', 'A', '_', '.', 'ſ', '\u2028', '\0'];
    const counts = { matched: 0, not: 0, refused: 0 };
    for (let round = 0; round < 20_000; round += 1) {
      const pattern = randomPattern(random, 3);
      let own;
      try {
        own = parsePattern(pattern);
      } catch {
        counts.refused += 1;
        continue;
      }
      // From the start, because V8 also begins a search between the two halves of a character, where "\\B" then matches.
      const browser = new RegExp(`^[^]*?(?:${pattern})`, 'u');
      for (let values = 0; values < 4; values += 1) {
        const value = Array.from({ length: random(8) }, () => characters[random(characters.length)]).join('');
        const expected = browser.test(value);
        if (own.matches(value, () => {}) !== expected) expect.fail(`${JSON.stringify(pattern)} on ${JSON.stringify(value)}: the browser says ${expected}`);
        counts[expected ? 'matched' : 'not'] += 1;
      }
    }
    // Enough of each, or the comparison says nothing.
    expect(Math.min(counts.matched, counts.not, counts.refused)).toBeGreaterThan(1000);
  }, 60_000);

  // Long values, and patterns with many ways through one.
  it.each<[string, string, unknown]>([
    ['(?:a*b|a*c|a*d)', 'a'.repeat(4096), false],
    ['^(?:\\d{3},)+\\d{3}$', '123,'.repeat(1024), false], ['^(?:ab|cd)+$', 'abcd'.repeat(1024), true], ['a{0,4095}b', 'a'.repeat(4096), false], ['^(?:(?:\\d{16}){16}){16}$', '1'.repeat(4096), true],
    // Every level runs its inside twice, so this one is stopped.
    [`^${'(?:'.repeat(16)}\\b${'){1,2}'.repeat(16)}`, 'a b'.repeat(1365), 'RECURSION_LIMIT_EXCEEDED'],
  ])('%s cannot hold the page up', (pattern, value, expected) => {
    // The time is in the work, which is counted, so the end is the same on every machine.
    let left = 128_000;
    const spend = (amount: number): void => {
      left -= amount;
      if (left < 0) throw new Error('RECURSION_LIMIT_EXCEEDED');
    };
    const parsed = parsePattern(pattern);
    const match = (): unknown => {
      try {
        return parsed.matches(value, spend);
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(match()).toBe(expected);
    // The page stops at the same place.
    const answer = failureOf(() => expect(page({ value }).evaluate(call('regex', { value: { '@path': '/value' }, pattern }))).toEqual({ valid: expected }));
    expect(answer).toMatch(typeof expected === 'boolean' ? /^it did not fail$/ : /^RECURSION_LIMIT_EXCEEDED/);
  });

  it('takes from the budget of its evaluation, which ends it', () => {
    const { evaluate } = page({ v: 'a'.repeat(4096) });
    // 128 classes, each asked about 4,096 characters.
    const classes = call('regex', { value: { '@path': '/v' }, pattern: Array.from({ length: 128 }, (_, index) => String.fromCharCode(0x100 + index)).join('|') });
    expect(failureOf(() => evaluate(classes))).toMatch(/^RECURSION_LIMIT_EXCEEDED: .*steps/);
    const budget = newBudget();
    evaluate(call('regex', { value: 'ada@example.com', pattern: '^[a-z]+@[a-z]+\\.com$' }), { budget });
    expect(newBudget().steps - budget.steps).toBeLessThan(10);
    // Many small ones in one evaluation end the same way.
    const many = call('and', { values: Array.from({ length: 900 }, (_, index) => call('regex', { value: 'abc', pattern: `^[a-z]{2,5}x?|${index}$` })) });
    expect(failureOf(() => evaluate(many))).toMatch(/^RECURSION_LIMIT_EXCEEDED/);
  });
});
