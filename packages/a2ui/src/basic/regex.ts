// The patterns of the `regex` function: the standard's dialect, its safety check, and the match.
//
// The browser's own RegExp is asked only about single characters. A match is worked out for every starting place at once,
// as sets of places in the value, in one pass over it. That says only whether the value matches, which is all `regex` asks.
//
// A page loads this file with its first pattern (functions.ts). So it imports nothing: what it shared with the page
// would be a second file that every page loads. The engine's error and its two caps are handed in.
import type { A2uiError as EngineError } from '../engine/errors.js';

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

/** The worst that a part can cost an engine that goes back and tries again, by the standard's estimate. */
interface Cost {
  readonly work: number;
  /** The ways to go on from one place. */
  readonly ways: number;
  /** The same, but a repeat without a bound counts as ENDLESS_CHOICES. */
  readonly choices: number;
  /** How many steps, if each leads to one place only. Otherwise NaN. */
  readonly plain: number;
}

/** One end of a part: the characters that can stand there, and those of a repeat there that has no bound, or a wide one. */
type End = readonly [characters: Bits, endless: Bits, wide: Bits];

/** What the safety check asks about a part. Its sets of characters are numbers in the list of samples, and LOOK is none of them. */
interface Facts {
  /** Where it starts, with LOOK if it can look ahead before it takes a character. */
  readonly start: End;
  readonly end: End;
  /** Every character it can take. */
  readonly all: Bits;
  /** It can match without taking a character. */
  readonly empty: boolean;
  /** It begins with "^". */
  readonly anchored: boolean;
  /** It holds a repeat without a bound. */
  readonly endless: boolean;
  /** The branches of a choice where two can start with the same character, to the power of the repeats around it. Otherwise 1. */
  readonly branches: number;
  /** How many repeats stand beside each other in it, and the reason to give if the only one costs too much. */
  readonly repeats: number;
  readonly reason: string;
  /** `follow` is what can come after it, with LOOK for a lookahead. */
  cost(follow: Bits): Cost;
}

/** A part of a pattern. */
interface Part extends Facts {
  readonly move: Move;
  /** The class, if the part is one character. */
  readonly one?: string;
}

export interface Pattern { matches(value: string, work: (amount: number) => void): boolean }

const TOKEN = /\\u\{[\da-f]+\}|\\ud[89ab]..\\ud[c-f]..|\\u....|\\x..|\\[^]|\[(?:\\[^]|[^\]\\])*\]|\(\?[:=!]|[*+?]\??|\{\d+(?:,\d*)?\}\??|[^]/giu;
const QUANTIFIER = /^(?:([*+?])|\{(\d+)(,?)(\d*))/;
/** Where \d \w \s "." and what they leave out begin, and the characters of \0 \b \t \n \v \f \r with the ones after them. */
const EDGES = [0, 1, 8, 9, 10, 11, 12, 13, 14, 32, 33, 48, 58, 65, 91, 95, 96, 97, 123, 160, 161, 0x1680, 0x1681, 0x2000, 0x200b, 0x2028, 0x202a, 0x202f, 0x2030, 0x205f, 0x2060, 0x3000, 0x3001, 0xfeff, 0xff00];

const LAST = 0x10ffff;

const MAX_CHOICES = 4096;
const MAX_EMPTY_ROUNDS = 16;
const MAX_SPAN = 64;
const ENDLESS_CHOICES = 16;
/** Plain steps are counted in runs of this length. */
const PLAIN_RUN = 16;

const NESTED = 'NESTED_QUANTIFIER';
const OVERLAPPING = 'OVERLAPPING_ALTERNATION';
const ADJACENT = 'ADJACENT_OVERLAP';

const LOOK = 1n;
const NO_END: End = [0n, 0n, 0n];
const STEP: Cost = { work: 1, ways: 1, choices: 1, plain: 1 };
const NOTHING: Facts = { start: NO_END, end: NO_END, all: 0n, empty: true, anchored: false, endless: false, branches: 1, repeats: 0, reason: ADJACENT, cost: () => STEP };

const either = (a: End, b: End): End => [a[0] | b[0], a[1] | b[1], a[2] | b[2]];

/** What holds for two parts whether they stand after each other or are branches of a choice. */
const together = (a: Facts, b: Facts) => ({ all: a.all | b.all, endless: a.endless || b.endless, branches: Math.max(a.branches, b.branches) });

/** Characters enough to tell whether two classes of the pattern share one: where two sets meet first, one of them begins. */
function samplesOf(pattern: string): string[] {
  /** Every escape by itself. In `written`, two halves beside each other become one character, and only \uHHHH\uHHHH means that one. */
  const escapes: string[] = [];
  // After a "\\" these may be only letters, and then the number may be too large for a character.
  const written = pattern.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2}))/gi, (_, braced?: string, four?: string, two?: string) => {
    const character = String.fromCodePoint(Math.min(parseInt(braced ?? four ?? two ?? '', 16), LAST));
    escapes.push(character);
    return character;
  });
  const points = new Set(EDGES);
  for (const character of [...pattern, ...written, ...escapes]) {
    const point = character.codePointAt(0) ?? 0;
    points.add(point).add(Math.min(point + 1, LAST));
  }
  // The first is no character, so its bit is free for LOOK.
  return ['', ...[...points].map(point => String.fromCodePoint(point))];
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

/**
 * Throws EXPRESSION_ERROR, with the standard's word for the reason, before anything is matched. What follows the
 * pattern is the engine's own: its error, and MAX_REGEX_PATTERN and MAX_REGEX_VALUE of engine/limits.ts.
 */
export function parsePattern(pattern: string, A2uiError: typeof EngineError, MAX_REGEX_PATTERN: number, MAX_REGEX_VALUE: number): Pattern {
  const MAX_WORK = 4 * MAX_REGEX_VALUE ** 2;
  const refuse = (reason: string): EngineError => new A2uiError('EXPRESSION_ERROR', `Function "regex" refuses its pattern: ${reason}.`);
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
  let looking = false;
  /** What the check found, in the order in which its rules are asked. */
  const refused: string[] = [];

  const part = (facts: Partial<Facts> & { one?: string }, move: Move): Part => ({
    ...NOTHING,
    ...facts,
    move(from, value, back) {
      value.work(1);
      return move(from, value, back);
    },
  });

  const choice = (): Part => {
    const only = sequence();
    if (tokens[at] !== '|') return only;
    const branches = [only];
    let all: Facts = only;
    let overlap = false;
    while (tokens[at] === '|') {
      at += 1;
      const a = all;
      const b = sequence();
      branches.push(b);
      overlap ||= (a.start[0] & b.start[0]) > LOOK;
      const { repeats, reason } = b.repeats > a.repeats ? b : a;
      all = {
        ...NOTHING,
        ...together(a, b),
        repeats,
        reason,
        start: either(a.start, b.start),
        end: either(a.end, b.end),
        empty: a.empty || b.empty,
        anchored: a.anchored && b.anchored,
      };
    }
    const empties = branches.filter(({ empty }) => empty).length;
    const [first] = all.start;
    return part({
      ...all,
      branches: Math.max(all.branches, overlap ? branches.length : 1),
      cost(follow) {
        const every = overlap || empties > 1 || (empties > 0 && ((first | LOOK) & follow) !== 0n);
        const join = every ? (a: number, b: number) => a + b : Math.max;
        return branches.map(branch => branch.cost(follow)).reduce((a, b) => ({
          work: join(a.work, b.work), ways: join(a.ways, b.ways), choices: join(a.choices, b.choices), plain: every ? NaN : a.plain + b.plain,
        }));
      },
    }, (from, value, back) => branches.reduce((places, branch) => places | branch.move(from, value, back), 0n));
  };

  const sequence = (): Part => {
    const items: Part[] = [];
    let all: Facts = NOTHING;
    for (let token = tokens[at]; token !== undefined && token !== '|' && token !== ')'; token = tokens[at]) {
      const a = all;
      const b = repeated(token);
      if (((a.end[1] & (b.start[1] | b.start[2])) | (a.end[2] & b.start[1])) !== 0n) refused[4] = ADJACENT;
      all = {
        ...NOTHING,
        ...together(a, b),
        repeats: a.repeats + b.repeats,
        reason: (a.repeats > 0 ? a : b).reason,
        start: a.empty ? either(a.start, b.start) : a.start,
        end: b.empty ? either(a.end, b.end) : b.end,
        empty: a.empty && b.empty,
        anchored: (items[0] ?? b).anchored,
      };
      items.push(b);
    }
    if (items.length < 2) return items[0] ?? part({}, from => from);
    const reversed = [...items].reverse();
    return part({
      ...all,
      cost(follow) {
        /** What comes after each item, from the last one on. */
        const after: Bits[] = [];
        for (const { start, empty } of reversed) {
          after.push(follow);
          follow = start[0] | (empty ? follow : 0n);
        }
        let [work, ways, choices, run, plain] = [0, 1, 1, 0, 0];
        const endRun = (): void => {
          if (run > 0) work += run < PLAIN_RUN ? 1 : ways * Math.floor(run / PLAIN_RUN);
          run = 0;
        };
        for (const item of items) {
          const cost = item.cost(after.pop() ?? 0n);
          plain += cost.plain;
          if (cost.plain >= 0) run += cost.plain;
          else {
            endRun();
            work += ways * cost.work;
            ways *= cost.ways;
            choices *= cost.choices;
          }
        }
        endRun();
        return { work: Math.max(1, work), ways, choices, plain };
      },
    }, (from, value, back) => (back ? reversed : items).reduce((places, item) => item.move(places, value, back), from));
  };

  const single = (token: string): Part => {
    at += 1;
    if (token.startsWith('(')) {
      const looks = token === '(?=' || token === '(?!';
      if ((token === '(' && tokens[at]?.startsWith('?')) || (looks && looking)) throw unsupported;
      looking ||= looks;
      const inside = choice();
      // Its ")".
      at += 1;
      if (!looks) return inside;
      looking = false;
      const { endless, branches, repeats, reason } = inside;
      return part({
        endless, branches, repeats, reason, start: [LOOK, 0n, 0n],
        // It is left for good, so what is inside multiplies nothing after it.
        cost() {
          const { work, choices } = inside.cost(0n);
          return { work, ways: 1, choices: choices > MAX_CHOICES ? choices : 1, plain: NaN };
        },
      }, (from, value) => {
        const found = inside.move(value.places, value, true);
        return from & (token === '(?=' ? found : ~found);
      });
    }
    if (token === '^') return part({ anchored: true }, from => from & 1n);
    if (token === '$') return part({}, (from, { end }) => from & end);
    if (token === '\\b' || token === '\\B') return part({}, (from, value) => {
      const words = value.before('\\w');
      const borders = words ^ (words << 1n);
      return from & (token === '\\b' ? borders : ~borders);
    });
    const set: End = [samples(token), 0n, 0n];
    return part({ one: token, start: set, end: set, all: set[0], empty: false }, (from, value, back) => (back ? from >> 1n & value.before(token) : (from & value.before(token)) << 1n));
  };

  const repeated = (token: string): Part => {
    const item = single(token);
    const quantifier = QUANTIFIER.exec(tokens[at] ?? '');
    if (quantifier === null) return item;
    at += 1;
    const { move, one } = item;
    const [, sign, low, comma, high] = quantifier;
    const min = sign ? Number(sign === '+') : Number(low);
    const max = sign === '?' ? 1 : sign || (comma && !high) ? Infinity : Number(high || low);
    if (max > 1 && (item.endless || (item.start[0] > LOOK ? item.empty : max > MAX_EMPTY_ROUNDS))) refused[0] = NESTED;
    const once = min === 1 && max === 1;
    const repeatedEnd = ([characters, endless, wide]: End): End => (max === Infinity ? [characters, item.all, 0n] : max - min > MAX_SPAN ? [characters, 0n, characters] : [characters, endless, wide]);
    return part({
      endless: item.endless || max === Infinity,
      empty: item.empty || min === 0,
      // What is repeated zero times never runs.
      ...(max > 0 && {
        start: repeatedEnd(item.start),
        end: repeatedEnd(item.end),
        all: item.all,
        anchored: item.anchored && min > 0,
        branches: item.branches > 1 ? item.branches ** max : 1,
        repeats: once ? item.repeats : 1,
        reason: once ? item.reason : item.branches > 1 ? OVERLAPPING : item.repeats > 0 ? NESTED : ADJACENT,
      }),
      cost(follow) {
        if (max === 0) return { ...STEP, plain: 0 };
        const inside = item.cost(max > 1 ? item.start[0] | follow : follow);
        /** It can give back what it took to what follows. */
        const gives = ((item.all | LOOK) & follow) !== 0n;
        if (max === Infinity) {
          if (inside.ways > 1 || inside.choices > 1) refused[2] = NESTED;
          return { work: MAX_REGEX_VALUE * inside.work, ways: gives ? MAX_REGEX_VALUE : 1, choices: gives ? ENDLESS_CHOICES : 1, plain: NaN };
        }
        const span = gives ? Math.min(max - min + 1, MAX_REGEX_VALUE) : 1;
        const rounds = inside.ways ** max;
        const chosen = inside.choices ** max;
        const ways = rounds * span;
        const choices = chosen * span;
        const work = Math.max(inside.work * (inside.ways > 1 ? rounds : Math.min(max, MAX_REGEX_VALUE)), ways);
        if (max > 1) {
          if (chosen > MAX_CHOICES) refused[2] = NESTED;
          // Its inside was not too much, so it is this repeat that is.
          if (inside.choices <= MAX_CHOICES && inside.work <= MAX_WORK && (choices > MAX_CHOICES || work > MAX_WORK)) refused[3] ??= item.branches > 1 ? OVERLAPPING : NESTED;
        }
        return { work, ways, choices, plain: once ? inside.plain : NaN };
      },
    }, (from, value, back) => {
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
  if (whole.branches > MAX_CHOICES) refused[1] = OVERLAPPING;
  const { work, choices } = whole.cost(0n);
  // Without "^" it is tried again from every place.
  if (choices > MAX_CHOICES || work * (whole.anchored ? 1 : MAX_REGEX_VALUE) > MAX_WORK) refused[5] = whole.repeats === 1 ? whole.reason : ADJACENT;
  const reason = refused.find(Boolean);
  if (reason !== undefined) throw refuse(reason);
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
