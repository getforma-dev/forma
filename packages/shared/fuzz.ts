// Property tests from a seed: a source of numbers, small changes to a real input, and a run for a moment.
// Tests only. `fuzz/agent-ui/src/mutate.rs` does the same for the Rust crates.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Texts that parsers read in a way of their own. */
const TEXTS = [
  '', '/', '.', '~', '~0', '~1', '~01', '~2', '-', '0', '00', '1', '10000', '10001', '18446744073709551616', '/0', '/1/x', '/-', '//', '/a~1b',
  '__proto__', 'constructor', 'prototype', '/__proto__/x', '/constructor', '@path', '@call', '@index', '@@path', 'root', 's', 'id', 'component', '1.0', 'true', 'null',
  'é', '\u{1F600}', '\ud83d', '\0', '\u2028', '\n\n', 'data: x', '${/a}', '${', '\\${', '}', "'", 'javascript:alert(1)', '(a+)+$',
];
/** Pieces of a pattern and of a template. */
const PIECES = [
  '(', ')', '(?:', '(?=', '(?!', '|', '*', '+', '?', '*?', '{0}', '{2}', '{1,}', '{0,65}', '[', ']', '[^a]', '[a-c]', '\\d', '\\w', '\\s', '\\b', '\\B', '\\', '\\u{1F600}', '\\ud83d', '\\x61',
  '^', '$', '.', 'a', '-', ',', ':', '"', '${', '}', 'upper(', '@index()', '1e3', ' ',
];

/** Numbers from a seed, so that a run can be repeated. */
export class Random {
  #state: number;

  constructor(seed: number) {
    this.#state = (Math.imul(seed, 0x9e3779b1) | 1) >>> 0;
  }

  /** A whole number below `end`, or 0. */
  below(end: number): number {
    let next = this.#state;
    next ^= next << 13;
    next ^= next >>> 17;
    next ^= next << 5;
    this.#state = next >>> 0;
    return end > 0 ? this.#state % end : 0;
  }

  oneOf<T>(list: readonly T[]): T {
    return list[this.below(list.length)] as T;
  }
}

const isObject = (value: Json): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A copy where a member named `__proto__` is a member. */
const objectOf = (entries: [string, Json][]): Json => Object.fromEntries(entries);

function count(value: Json): number {
  return typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, item) => sum + count(item), 1) : 1;
}

const depth = (value: Json): number => (typeof value === 'object' && value !== null ? 1 + Object.values(value).reduce<number>((most, item) => Math.max(most, depth(item)), 0) : 0);

/** The value with what `edit` makes of the part at this place in a walk. Nothing of `value` is changed. */
function changeAt(value: Json, place: number, edit: (part: Json) => Json): Json {
  if (place === 0) return edit(value);
  let left = place - 1;
  const inside = (item: Json): Json => {
    const size = count(item);
    const at = left;
    left -= size;
    return at >= 0 && at < size ? changeAt(item, at, edit) : item;
  };
  if (Array.isArray(value)) return value.map(inside);
  return isObject(value) ? objectOf(Object.entries(value).map(([name, item]) => [name, inside(item)])) : value;
}

function partOf(value: Json, random: Random): Json {
  let part: Json = null;
  changeAt(value, random.below(count(value)), found => (part = found));
  return part;
}

function odd(random: Random): Json {
  switch (random.below(12)) {
    case 0: return null;
    case 1: return random.below(2) === 0;
    case 2: return {};
    case 3: return [];
    case 4: return { '@path': random.oneOf(TEXTS) };
    case 5: return { '@call': 'formatString', args: { value: random.oneOf(TEXTS) } };
    case 6: return random.oneOf([0, 1, -1, 0.5, 1e21, 1e308, 9_007_199_254_740_992]);
    // Around the two caps on depth, 50 and 64.
    case 7: return Array.from({ length: 45 + random.below(22) }).reduce<Json>(inside => [inside], 1);
    case 8: return 'x'.repeat(random.below(2_000));
    case 9: return { componentId: 'root', path: random.oneOf(TEXTS) };
    default: return random.oneOf(TEXTS);
  }
}

function changeText(text: string, random: Random): string {
  const characters = [...text];
  const from = random.below(characters.length + 1);
  const to = Math.min(from + random.below(4), characters.length);
  const put = [
    () => '', () => characters.slice(from, to).join('').repeat(2), () => String.fromCodePoint(random.below(0x300)),
    () => random.oneOf(PIECES), () => random.oneOf(PIECES), () => random.oneOf(TEXTS),
  ][random.below(6)]!();
  return characters.slice(0, from).join('') + put + characters.slice(random.below(2) === 0 ? from : to).join('');
}

function change(part: Json, whole: Json, other: Json, random: Random): Json {
  const kind = random.below(12);
  if (kind < 2) return odd(random);
  if (kind < 4) return partOf(whole, random);
  if (kind === 4) return partOf(other, random);
  if (typeof part === 'string') return changeText(part, random);
  if (typeof part === 'number') return random.oneOf([part + 1, part - 1, -part, part / 2]);
  if (typeof part === 'boolean') return !part;
  if (part === null) return odd(random);
  const how = random.below(4);
  if (Array.isArray(part)) {
    const items = [...part];
    const at = random.below(items.length);
    if (how === 0) items.splice(at, 1);
    else if (how === 1 && items.length > 0) items.splice(random.below(items.length), 0, items[at]!);
    else if (how === 2 && items.length > 0) items.push(...items.splice(at, 1));
    else items.splice(at, 0, partOf(whole, random));
    return items;
  }
  const entries = Object.entries(part);
  const at = random.below(entries.length);
  const some = partOf(whole, random);
  const name = isObject(some) && Object.keys(some).length > 0 ? random.oneOf(Object.keys(some)) : random.oneOf(TEXTS);
  if (how === 0) entries.splice(at, 1);
  else if (how === 1 && entries.length > 0) entries[at] = [name, entries[at]![1]];
  else entries.push([name, how === 2 ? odd(random) : partOf(whole, random)]);
  return objectOf(entries);
}

/** Another input that is close to `value`. `other` gives parts to put in. */
function mutate(value: Json, other: Json, random: Random): Json {
  let next = value;
  for (let changes = 1 + random.below(4); changes > 0; changes -= 1) {
    next = typeof next === 'string' ? changeText(next, random) : changeAt(next, random.below(count(next)), part => change(part, value, other, random));
  }
  return next;
}

/** What is left of `value` when something of it is taken away, the largest pieces first. */
function* smaller(value: Json): Generator<Json> {
  if (typeof value === 'string') {
    const characters = [...value];
    for (let length = characters.length >> 1; length > 0; length >>= 1) {
      for (let at = 0; at < characters.length; at += length) yield [...characters.slice(0, at), ...characters.slice(at + length)].join('');
    }
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const entries = Object.entries(value);
  const without = (rest: [string, Json][]): Json => (Array.isArray(value) ? rest.map(([, item]) => item) : objectOf(rest));
  for (const [index] of entries.entries()) yield without(entries.filter((_, at) => at !== index));
  for (const [index, [name, item]] of entries.entries()) {
    for (const less of smaller(item)) yield without(entries.map((entry, at) => (at === index ? [name, less] : entry)));
  }
}

const { env } = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process;

/**
 * The longest input, in characters of JSON, and the deepest: well past the caps of 50 and 64, and what every reader of
 * JSON takes. A part that is put into itself doubles it, and four changes do that four times.
 */
const MAX_INPUT = 65_536;
const MAX_DEPTH = 100;

const SECONDS = Number(env.FUZZ_SECONDS ?? 1);

/**
 * The timeout of a test around one campaign, in milliseconds. A slow machine may take a minute more than it was
 * given, and a finding is made small for half of one.
 */
export const TIME_LIMIT = (SECONDS + 120) * 1000;

/** Where an error was thrown: the first line of its stack that is not a library's. */
function placeOf(error: Error): string {
  const lines = (error.stack ?? '').split('\n').filter(line => /^ +at /.test(line));
  return lines.find(line => !/node_modules|node:/.test(line)) ?? '';
}

/** A run says nothing without so many inputs of each kind, those that are taken and those that are refused. */
const ENOUGH = 50;

/**
 * Holds `property` to every seed and then to changed ones, until the time is over: a moment, or `FUZZ_SECONDS`.
 * A slow machine takes longer, until it has seen enough. The property gives whether the input was taken, and throws
 * when something does not hold. Then the input is made small, as long as it fails at the same place, and the error
 * says it and what it was at first. `FUZZ_SEED` is the seed of the run. Without it every run is the same.
 */
export async function campaign<T extends Json>(seeds: readonly T[], property: (input: T, random: Random) => boolean | Promise<boolean>): Promise<void> {
  const seed = Number(env.FUZZ_SEED ?? 532);
  const random = new Random(seed);
  const end = Date.now() + SECONDS * 1000;
  const counts = { taken: 0, refused: 0 };
  const isOver = (): boolean => Date.now() >= end && (Math.min(counts.taken, counts.refused) >= ENOUGH || Date.now() >= end + 60_000);
  // What changed inputs change again. It grows, so that some are far from their seed.
  const pool: Json[] = [...seeds];
  for (let index = 0; index < seeds.length || !isOver(); index += 1) {
    const input = index < seeds.length ? seeds[index]! : mutate(random.oneOf(pool), random.oneOf(pool), random);
    if (index >= seeds.length && (depth(input) > MAX_DEPTH || JSON.stringify(input).length > MAX_INPUT)) continue;
    // The numbers that the property asks for are those of this input, so that the small one gets the same.
    const own = 1 + random.below(2 ** 31);
    const run = async (value: Json): Promise<boolean> => {
      const begin = Date.now();
      const taken = await property(value as T, new Random(own));
      if (Date.now() - begin > 10_000) throw new Error('it takes too long');
      return taken;
    };
    try {
      const taken = await run(input);
      counts[taken ? 'taken' : 'refused'] += 1;
      if (taken && index >= seeds.length) {
        if (pool.length < 4 * seeds.length + 64) pool.push(input);
        else pool[seeds.length + random.below(pool.length - seeds.length)] = input;
      }
    } catch (error) {
      let small = input;
      let says = error as Error;
      const place = placeOf(says);
      const until = Date.now() + 30_000;
      for (let isSmaller = true; isSmaller && Date.now() < until;) {
        isSmaller = false;
        for (const less of smaller(small)) {
          const failure = await run(less).then(() => undefined, (failure: unknown) => failure as Error);
          if (failure === undefined || placeOf(failure) !== place || Date.now() >= until) continue;
          [small, says, isSmaller] = [less, failure, true];
          break;
        }
      }
      const first = small === input ? '' : `\nAt first the input was ${JSON.stringify(input)}`;
      throw new Error(`with FUZZ_SEED=${seed}, for ${JSON.stringify(small)}: ${says.message}${first}`, { cause: says });
    }
  }
  if (Math.min(counts.taken, counts.refused) < ENOUGH) throw new Error(`${counts.taken} inputs were taken and ${counts.refused} refused, which says nothing`);
}
