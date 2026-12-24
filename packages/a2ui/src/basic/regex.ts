// The patterns of the `regex` function: the standard's dialect, its safety check, and the match.
//
// The browser's own RegExp is asked only about single characters. It goes back and tries again, and the patterns that
// the standard's check lets through can still make it do so without end: "a?" fifty times and then "a" fifty times, or
// ".*a.*a.*a.*ab". Here a match is worked out for every starting place at once, as sets of places in the value. That
// says only whether the value matches, which is all `regex` asks, and nothing is ever tried twice.
import { A2uiError } from '../engine/errors.js';
import { MAX_REGEX_PATTERN, MAX_REGEX_VALUE } from '../engine/limits.js';

/** A set of numbers from 0 on: bit n says whether n is in it. */
type Bits = bigint;

/** The value a pattern is held against. Place n is before character n, and the last place is after the last character. */
interface Value {
  readonly places: Bits;
  readonly end: Bits;
  /** The characters that belong to a class, such as "[a-z]" or "x". */
  characters(source: string): Bits;
  work(amount: number): void;
}

/** The places that a part of a pattern leads to from any of `from`. With `back`, the places it leads from to any of them. */
type Move = (from: Bits, value: Value, back: boolean) => Bits;

/** A part of a pattern, with what the safety check asks about it. */
interface Part {
  readonly move: Move;
  /** Set only for one character: its class. */
  readonly source?: string;
  /** The characters it can start with, as places in the list of samples. */
  readonly first: Bits;
  /** It can match without taking a character. */
  readonly empty: boolean;
  /** Somewhere in it, something repeats without a bound. */
  readonly unbounded: boolean;
  /** It is a choice, and two of its branches can start with the same character. */
  readonly overlapping: boolean;
  /** `first`, if the part itself repeats without a bound. */
  readonly repeats: Bits;
}

export interface Pattern { matches(value: string, work: (amount: number) => void): boolean }

const TOKEN = /\\u\{[\da-f]+\}|\\ud[89ab]..\\ud[c-f]..|\\u....|\\x..|\\[^]|\[(?:\\[^]|[^\]\\])*\]|\(\?[:=!]|[*+?]\??|\{\d+(?:,\d*)?\}\??|[^]/giu;
/** Every character where one of the classes \d \w \s and "." begins, and the first after each. */
const EDGES = [0, 9, 10, 11, 13, 14, 32, 33, 48, 58, 65, 91, 95, 96, 97, 123, 160, 161, 0x1680, 0x1681, 0x2000, 0x200b, 0x2028, 0x202a, 0x202f, 0x2030, 0x205f, 0x2060, 0x3000, 0x3001, 0xfeff, 0xff00];
const WRITTEN = /\\u\{([\da-f]+)\}|\\u(d[89ab]..)\\u(d[c-f]..)|\\u(....)|\\x(..)|([^])/giu;

/** Characters enough to tell whether two classes of this pattern share one: a class begins only at an edge or at a character that is written. */
function samplesOf(pattern: string): string[] {
  const points = new Set(EDGES);
  for (const [, braced, high, low, four, two, character = ''] of pattern.matchAll(WRITTEN)) {
    const hex = braced ?? four ?? two;
    const point = high !== undefined ? String.fromCharCode(parseInt(high, 16), parseInt(low ?? '', 16)).codePointAt(0) : hex === undefined ? character.codePointAt(0) : parseInt(hex, 16);
    if (point !== undefined) points.add(point).add(Math.min(point + 1, 0x10ffff));
  }
  return [...points].map(point => String.fromCodePoint(point));
}

/** Which of `characters` belong to each class that is asked for. */
function classes(characters: readonly string[], work?: (amount: number) => void): (source: string) => Bits {
  const known = new Map<string, Bits>();
  return source => {
    let bits = known.get(source);
    if (bits === undefined) {
      work?.(characters.length / 4);
      const member = new RegExp(`^${source}$`, 'u');
      known.set(source, bits = BigInt(`0b0${characters.map(character => (member.test(character) ? 1 : 0)).reverse().join('')}`));
    }
    return bits;
  };
}

/** Throws EXPRESSION_ERROR, with the standard's word for the reason, before anything is matched. */
export function parsePattern(pattern: string): Pattern {
  const refuse = (reason: string): A2uiError => new A2uiError('EXPRESSION_ERROR', `Function "regex" refuses its pattern: ${reason}.`);
  if (pattern.length > 2 * MAX_REGEX_PATTERN || [...pattern].length > MAX_REGEX_PATTERN) throw refuse('PATTERN_TOO_LONG');
  try {
    new RegExp(pattern, 'u');
  } catch {
    throw refuse('UNSUPPORTED_SYNTAX');
  }
  // It parses, so what is left to refuse is what the dialect leaves out: \1 \k \c \p \P, and groups that are named, look back or set a flag.
  if (!/^(?:[^\\]|\\[^1-9kcpP])*$/u.test(pattern)) throw refuse('UNSUPPORTED_SYNTAX');

  const tokens: readonly string[] = pattern.match(TOKEN) ?? [];
  const firstOf = classes(samplesOf(pattern));
  let at = 0;

  const part = (move: Move, facts: Partial<Part>): Part => ({
    first: 0n, empty: false, unbounded: false, overlapping: false, repeats: 0n, ...facts,
    move(from, value, back) {
      value.work(1);
      return move(from, value, back);
    },
  });

  const choice = (): Part => {
    const branches = [sequence()];
    while (tokens[at] === '|') {
      at += 1;
      branches.push(sequence());
    }
    const [only, second] = branches;
    if (only !== undefined && second === undefined) return only;
    let first = 0n;
    let overlapping = false;
    for (const branch of branches) {
      overlapping ||= branch.overlapping || (branch.first & first) !== 0n;
      first |= branch.first;
    }
    return part((from, value, back) => branches.reduce((places, { move }) => places | move(from, value, back), 0n), {
      first, overlapping, empty: branches.some(({ empty }) => empty), unbounded: branches.some(({ unbounded }) => unbounded),
    });
  };

  const sequence = (): Part => {
    const items: Part[] = [];
    let first = 0n;
    let empty = true;
    /** What repeats without a bound, with nothing after it so far that must take a character. */
    let open = 0n;
    for (let token = tokens[at]; token !== undefined && token !== '|' && token !== ')'; token = tokens[at]) {
      const item = repeated(single(token));
      if ((item.repeats & open) !== 0n) throw refuse('ADJACENT_OVERLAP');
      open = item.repeats | (item.empty ? open : 0n);
      if (empty) first |= item.first;
      empty &&= item.empty;
      items.push(item);
    }
    const [only, second] = items;
    if (only !== undefined && second === undefined) return only;
    const reversed = [...items].reverse();
    return part((from, value, back) => (back ? reversed : items).reduce((places, { move }) => move(places, value, back), from), {
      first, empty, unbounded: items.some(({ unbounded }) => unbounded),
    });
  };

  const single = (token: string): Part => {
    at += 1;
    if (token.startsWith('(')) {
      if (token === '(' && tokens[at]?.startsWith('?')) throw refuse('UNSUPPORTED_SYNTAX');
      const inside = choice();
      // Its ")".
      at += 1;
      if (token === '(' || token === '(?:') return inside;
      return part((from, value) => {
        const found = inside.move(value.places, value, true);
        return from & (token === '(?=' ? found : ~found);
      }, { empty: true, unbounded: inside.unbounded });
    }
    if (token === '^') return part(from => from & 1n, { empty: true });
    if (token === '$') return part((from, { end }) => from & end, { empty: true });
    if (token === '\\b' || token === '\\B') return part((from, value) => {
      const words = value.characters('\\w');
      const borders = words ^ (words << 1n);
      return from & (token === '\\b' ? borders : ~borders);
    }, { empty: true });
    return part((from, value, back) => (back ? from >> 1n & value.characters(token) : (from & value.characters(token)) << 1n), { source: token, first: firstOf(token) });
  };

  const repeated = (item: Part): Part => {
    const quantifier = /^(?:([*+?])|\{(\d+)(,?)(\d*)\})/.exec(tokens[at] ?? '');
    if (quantifier === null) return item;
    at += 1;
    const [, sign, low, comma, high] = quantifier;
    const min = sign === undefined ? Number(low) : sign === '+' ? 1 : 0;
    const max = sign === '?' ? 1 : sign !== undefined || (comma && !high) ? Infinity : Number(high || low);
    if (max > 1 && item.unbounded) throw refuse('NESTED_QUANTIFIER');
    if (max === Infinity && item.overlapping) throw refuse('OVERLAPPING_ALTERNATION');
    const { move, source } = item;
    return part((from, value, back) => {
      let places = from;
      for (let count = 0; count < min; count += 1) {
        const next = move(places, value, back);
        // Once a round changes nothing, no later one does.
        if (next === places) break;
        places = next;
      }
      if (max === Infinity && source !== undefined) {
        // Any number of one character: steps of 1, 2, 4 and so on, each over characters that all belong to it.
        for (let step = 1n, run = value.characters(source); run !== 0n; run &= run >> step, step <<= 1n) places |= back ? places >> step & run : (places & run) << step;
        return places;
      }
      for (let count = min, fresh = places; count < max && fresh !== 0n; count += 1) {
        fresh = move(fresh, value, back) & ~places;
        places |= fresh;
      }
      return places;
    }, { first: item.first, empty: min === 0 || item.empty, unbounded: item.unbounded || max === Infinity, repeats: max === Infinity ? item.first : 0n });
  };

  const whole = choice();
  return {
    matches(text, work) {
      if (text.length > 2 * MAX_REGEX_VALUE) return false;
      const characters = [...text];
      if (characters.length > MAX_REGEX_VALUE) return false;
      const end = 1n << BigInt(characters.length);
      const value: Value = { end, places: (end << 1n) - 1n, characters: classes(characters, work), work };
      return whole.move(value.places, value, false) !== 0n;
    },
  };
}
