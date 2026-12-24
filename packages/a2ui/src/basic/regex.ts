// The patterns of the `regex` function: the standard's dialect, its safety check, and the match.
//
// The browser's own RegExp is asked only about single characters. It goes back and tries again, and patterns that the
// standard's check lets through can make it do so without end: "a?" sixty times and then "a" sixty times, or
// ".*a.*a.*a.*ab". Here a match is worked out for every starting place at once, as sets of places in the value. That
// says only whether the value matches, which is all `regex` asks, and nothing is ever tried twice.
import { A2uiError } from '../engine/errors.js';
import { MAX_REGEX_PATTERN, MAX_REGEX_VALUE } from '../engine/limits.js';

/** A set of whole numbers: bit n says whether n is in it. */
type Bits = bigint;

/** The value a pattern is held against. Place n is before character n, and the last place is after the last character. */
interface Value {
  readonly places: Bits;
  readonly end: Bits;
  /** The places before the characters that belong to a class, such as "[a-z]" or "x". */
  before(characters: string): Bits;
  work(amount: number): void;
}

/** The places that a part of a pattern leads to from any of `from`. With `back`, the places it leads from to any of them. */
type Move = (from: Bits, value: Value, back: boolean) => Bits;

/** A part of a pattern, with what the safety check asks about it. */
interface Part {
  readonly move: Move;
  /** The class, if the part is one character. */
  readonly one?: string;
  /** The characters it can start with, as numbers in the list of samples. */
  readonly first: Bits;
  /** It can match without taking a character. */
  readonly empty: boolean;
  /** It is a choice, and two of its branches can start with the same character. */
  readonly ambiguous?: boolean;
  /** It repeats without a bound: the same as `first`. */
  readonly endless?: Bits;
}

export interface Pattern { matches(value: string, work: (amount: number) => void): boolean }

const TOKEN = /\\u\{[\da-f]+\}|\\ud[89ab]..\\ud[c-f]..|\\u....|\\x..|\\[^]|\[(?:\\[^]|[^\]\\])*\]|\(\?[:=!]|[*+?]\??|\{\d+(?:,\d*)?\}\??|[^]/giu;
const QUANTIFIER = /^(?:([*+?])|\{(\d+)(,?)(\d*))/;
const WRITTEN = /\\u\{([\da-f]+)|\\u(....)|\\x(..)|([^])/giu;
/** Where \d \w \s and "." begin and end. */
const EDGES = [9, 10, 11, 13, 14, 32, 33, 48, 58, 65, 91, 95, 96, 97, 123, 160, 161, 0x2028, 0x202a];

/** Characters enough to tell whether two classes of the pattern share one. They begin and end at an edge, or at a character that is written. */
function samplesOf(pattern: string): string[] {
  const points = new Set(EDGES);
  for (const [, braced, four, two, character] of pattern.matchAll(WRITTEN)) {
    const point = character?.codePointAt(0) ?? parseInt(braced ?? four ?? two ?? '', 16);
    points.add(point).add(Math.min(point + 1, 0x10ffff));
  }
  return [...points].map(point => String.fromCodePoint(point));
}

/** Which of `list` belong to a class. */
function members(list: readonly string[], work?: (amount: number) => void): (one: string) => Bits {
  const known = new Map<string, Bits>();
  return one => {
    let bits = known.get(one);
    if (bits === undefined) {
      work?.(list.length / 4);
      const pattern = new RegExp(`^${one}$`, 'u');
      known.set(one, bits = BigInt(`0b0${list.map(character => (pattern.test(character) ? 1 : 0)).reverse().join('')}`));
    }
    return bits;
  };
}

/** Throws EXPRESSION_ERROR, with the standard's word for the reason, before anything is matched. */
export function parsePattern(pattern: string): Pattern {
  const refuse = (reason: string): A2uiError => new A2uiError('EXPRESSION_ERROR', `Function "regex" refuses its pattern: ${reason}.`);
  if (pattern.length > 2 * MAX_REGEX_PATTERN || [...pattern].length > MAX_REGEX_PATTERN) throw refuse('PATTERN_TOO_LONG');
  const unsupported = refuse('UNSUPPORTED_SYNTAX');
  try {
    new RegExp(pattern, 'u');
  } catch {
    throw unsupported;
  }
  // It parses, so what is left to refuse is what the dialect leaves out: \1 \k \c \p \P here, and below the groups that are named, look back or set a flag.
  if (!/^(?:[^\\]|\\[^1-9kcpP])*$/u.test(pattern)) throw unsupported;

  const tokens: readonly string[] = pattern.match(TOKEN) ?? [];
  const samples = members(samplesOf(pattern));
  let at = 0;
  /** How many parts so far repeat without a bound. */
  let endless = 0;

  const part = (facts: Omit<Part, 'move'>, move: Move): Part => ({
    ...facts,
    move(from, value, back) {
      value.work(1);
      return move(from, value, back);
    },
  });
  const zeroWidth = (move: Move): Part => part({ first: 0n, empty: true }, move);

  const choice = (): Part => {
    let all = sequence();
    while (tokens[at] === '|') {
      at += 1;
      const a = all;
      const b = sequence();
      all = part({ first: a.first | b.first, empty: a.empty || b.empty, ambiguous: a.ambiguous || b.ambiguous || (a.first & b.first) !== 0n },
        (from, value, back) => a.move(from, value, back) | b.move(from, value, back));
    }
    return all;
  };

  const sequence = (): Part => {
    let all: Part | undefined;
    /** What repeats without a bound, while nothing after it must take a character. */
    let open = 0n;
    for (let token = tokens[at]; token !== undefined && token !== '|' && token !== ')'; token = tokens[at]) {
      const b = repeated(token);
      if (((b.endless ?? 0n) & open) !== 0n) throw refuse('ADJACENT_OVERLAP');
      open = (b.endless ?? 0n) | (b.empty ? open : 0n);
      const a = all;
      all = a === undefined ? b : part({ first: a.first | (a.empty ? b.first : 0n), empty: a.empty && b.empty },
        (from, value, back) => (back ? a.move(b.move(from, value, back), value, back) : b.move(a.move(from, value, back), value, back)));
    }
    return all ?? zeroWidth(from => from);
  };

  const single = (token: string): Part => {
    at += 1;
    if (token.startsWith('(')) {
      if (token === '(' && tokens[at]?.startsWith('?')) throw unsupported;
      const inside = choice();
      // Its ")".
      at += 1;
      if (token === '(' || token === '(?:') return inside;
      return zeroWidth((from, value) => {
        const found = inside.move(value.places, value, true);
        return from & (token === '(?=' ? found : ~found);
      });
    }
    if (token === '^') return zeroWidth(from => from & 1n);
    if (token === '$') return zeroWidth((from, { end }) => from & end);
    if (token === '\\b' || token === '\\B') return zeroWidth((from, value) => {
      const words = value.before('\\w');
      const borders = words ^ (words << 1n);
      return from & (token === '\\b' ? borders : ~borders);
    });
    return part({ one: token, first: samples(token), empty: false }, (from, value, back) => (back ? from >> 1n & value.before(token) : (from & value.before(token)) << 1n));
  };

  const repeated = (token: string): Part => {
    const outside = endless;
    const item = single(token);
    const quantifier = QUANTIFIER.exec(tokens[at] ?? '');
    if (quantifier === null) return item;
    at += 1;
    const { move, one, first } = item;
    const [, sign, low, comma, high] = quantifier;
    const min = sign ? Number(sign === '+') : Number(low);
    const max = sign === '?' ? 1 : sign || (comma && !high) ? Infinity : Number(high || low);
    if (max > 1 && endless > outside) throw refuse('NESTED_QUANTIFIER');
    if (max === Infinity) {
      if (item.ambiguous) throw refuse('OVERLAPPING_ALTERNATION');
      endless += 1;
    }
    return part({ first, empty: item.empty || min === 0, ...(max === Infinity && { endless: first }) }, (from, value, back) => {
      let places = from;
      for (let count = 0; count < min; count += 1) {
        const next = move(places, value, back);
        // Once a round changes nothing, no later one does.
        if (next === places) break;
        places = next;
      }
      if (one !== undefined && max === Infinity) {
        // Any number of one character: steps of 1, 2, 4 and so on, each over characters that all belong to the class.
        for (let step = 1n, run = value.before(one); run !== 0n; run &= run >> step, step <<= 1n) places |= back ? places >> step & run : (places & run) << step;
        return places;
      }
      for (let count = min, fresh = places; count < max && fresh !== 0n; count += 1) {
        fresh = move(fresh, value, back) & ~places;
        places |= fresh;
      }
      return places;
    });
  };

  const whole = choice();
  return {
    matches(text, work) {
      if (text.length > 2 * MAX_REGEX_VALUE) return false;
      const characters = [...text];
      if (characters.length > MAX_REGEX_VALUE) return false;
      const end = 1n << BigInt(characters.length);
      const value: Value = { places: (end << 1n) - 1n, end, before: members(characters, work), work };
      return whole.move(value.places, value, false) !== 0n;
    },
  };
}
