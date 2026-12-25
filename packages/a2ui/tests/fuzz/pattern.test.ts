import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT, type Json } from '../../../shared/fuzz.js';
import { parsePattern } from '../../src/basic/regex.js';
import { A2uiError } from '../../src/engine.js';
import { read, isRecord } from './support.js';

const patternsIn = (value: Json): string[] => {
  if (typeof value !== 'object' || value === null) return [];
  const own = isRecord(value) ? [value.pattern, value.inside, value.outside].filter(text => typeof text === 'string') : [];
  return [...own, ...Object.values(value).flatMap(patternsIn)];
};
/** Short ones, where one letter more or less decides. The fixture is about the safety check. */
const SHORT = ['^a{0,2}$', '^(?:ab|c){1,3}$', '^(?=.*b)a?b*$', '\\ba\\B', '^[^a]+?$', '^(a|bc)?c{2}$', '^(?!ab).{2,3}$', '^\\w*\\s\\d$', '^(?:a*|b)$'];
const CHARACTERS = ['a', 'b', 'c', '1', '0', ' ', '-', '_', '.', '@', '\n', 'é', '\u{1F600}'];

it("gets the browser's answer for a short value, or one of the reasons of the standard", async () => {
  let matched = 0;
  await campaign([...SHORT, ...patternsIn(read('packages/a2ui/tests/fixtures/regex.json'))], (pattern, random) => {
    if (typeof pattern !== 'string') return false;
    let own;
    try {
      own = parsePattern(pattern);
    } catch (error) {
      if (!(error instanceof A2uiError)) throw error;
      expect(error.message).toMatch(/: (PATTERN_TOO_LONG|UNSUPPORTED_SYNTAX|NESTED_QUANTIFIER|OVERLAPPING_ALTERNATION|ADJACENT_OVERLAP)\.$/);
      return false;
    }
    // From the start, because V8 also begins a search between the two halves of a character.
    const browser = new RegExp(`^[^]*?(?:${pattern})`, 'u');
    const letters = [...pattern];
    for (let values = 0; values < 8; values += 1) {
      // Letters of the pattern itself, or hardly any value matches.
      const value = Array.from({ length: random.below(7) }, () => random.oneOf(values % 2 === 0 && letters.length > 0 ? letters : CHARACTERS)).join('');
      let work = 0;
      const answer = own.matches(value, amount => { work += amount; });
      expect(answer, JSON.stringify(value)).toBe(browser.test(value));
      expect(work).toBeGreaterThan(0);
      if (answer) matched += 1;
    }
    return true;
  });
  expect(matched).toBeGreaterThan(20);
}, TIME_LIMIT);
