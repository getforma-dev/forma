// Values over time: random data and components against a plain reading of DEFINITION.md section 7.
import { createEffect, createRoot, h } from '@getforma/core';
import { afterEach, expect, it } from 'vitest';
import { createCatalog, MessageProcessor, mountSurface, type ComponentImplementation, type ComponentParts } from '../../src/index.js';
import { parts } from '../fixtures/controls/generated/page.js';
import type { SheetProps } from '../fixtures/controls/generated/types.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

/** The same numbers for the same seed. */
function randomOf(seed: number) {
  let state = seed;
  const next = (below: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
  return { next, one: <T>(all: readonly T[]): T => all[next(all.length)]! };
}
type Random = ReturnType<typeof randomOf>;

const WORDS = ['a', 'b', 'c', 'small', 'large', 'good', 'bad', 'plain', 'sealed', 'true', 'FALSE', '', '7', ' 2.5 ', '1e3', 'x y'];
const scalar = ({ one, next }: Random): unknown => one<() => unknown>([() => one(WORDS), () => next(4), () => next(9) / 2, () => next(2) === 0, () => null, () => ({ valid: next(2) === 0 }), () => [1], () => one(WORDS), () => one(WORDS)])();
const list = (random: Random, item: () => unknown): unknown => (random.next(8) === 0 ? scalar(random) : Array.from({ length: random.next(5) }, item));
function line(random: Random): unknown {
  if (random.next(10) === 0) return scalar(random);
  const row: Record<string, unknown> = { id: random.one(['a', 'b', 'c', 'd', 3, null]) };
  const fields: Record<string, () => unknown> = {
    text: () => scalar(random), amount: () => scalar(random), tone: () => scalar(random), sent: () => scalar(random), seal: () => scalar(random), marks: () => list(random, () => scalar(random)),
    by: () => (random.next(4) === 0 ? scalar(random) : { name: scalar(random), tone: scalar(random) }), steps: () => list(random, () => (random.next(4) === 0 ? scalar(random) : { text: scalar(random) })),
  };
  for (const [name, make] of Object.entries(fields)) if (random.next(3) > 0) row[name] = make();
  return row;
}
const DATA: Record<string, (random: Random) => unknown> = {
  title: scalar, count: scalar, price: scalar, size: scalar, paid: scalar, tags: random => list(random, () => scalar(random)),
  buyer: random => (random.next(4) === 0 ? scalar(random) : { name: scalar(random), age: scalar(random) }), lines: random => list(random, () => line(random)),
};

// ---- section 7, read plainly

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const there = (value: unknown): boolean => value !== null && value !== undefined;
const text = (value: unknown): string | undefined => (!there(value) ? undefined : typeof value === 'object' ? JSON.stringify(value) : String(value));
const number = (value: unknown): number | undefined => (typeof value === 'number' ? value : typeof value === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(value) ? Number(value) : undefined);
const whole = (value: unknown): number | undefined => { const found = number(value); return found !== undefined && Number.isInteger(found) ? found : undefined; };
const word = (value: unknown, words: readonly string[], fallback?: string): string | undefined => (words.includes(value as string) ? value as string : fallback);
const truth = (value: unknown): boolean => (isRecord(value) ? value.valid === true : typeof value === 'string' ? value.toLowerCase() === 'true' : value === true || (typeof value === 'number' && value !== 0));
const all = <T>(value: unknown, item: (each: unknown) => T | undefined): T[] => (Array.isArray(value) ? value.map(item).filter((each): each is NonNullable<typeof each> => each !== undefined) : []);
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const TONES = ['good', 'bad', 'plain'];
function expected(data: Record<string, unknown>): unknown {
  const tags = all(data.tags, text);
  const seen = new Set<string>();
  return {
    title: text(data.title), count: whole(data.count), price: number(data.price), size: word(data.size, ['small', 'large']), tone: 'plain', paid: truth(data.paid), open: true, kind: 'order', unit: 'kg', tags,
    buyer: { name: text(record(data.buyer).name), age: whole(record(data.buyer).age) },
    lines: all(data.lines, each => {
      const id = isRecord(each) ? text(each.id) : undefined;
      if (!isRecord(each) || id === undefined || seen.has(id)) return undefined;
      seen.add(id);
      const tone = word(each.tone, TONES, 'plain')!;
      return {
        id, text: text(each.text), amount: number(each.amount), tone, sent: truth(each.sent), seal: word(each.seal, ['sealed']), by: { name: text(record(each.by).name), tone: word(record(each.by).tone, ['good', 'bad'], 'good') },
        marks: all(each.marks, number), steps: Array.isArray(each.steps) ? each.steps.flatMap((step, index) => (isRecord(step) ? [{ key: String(index), text: text(step.text) }] : [])) : [],
        tagged: tags.includes(id), shade: { good: 1, bad: 2, plain: 0 }[tone], long: (text(each.text) ?? '').length > 80,
      };
    }),
  };
}
const read = ({ title, count, price, size, tone, paid, open, kind, unit, tags, buyer, lines }: SheetProps): unknown => ({
  title, count, price, size, tone, paid, open, kind, unit, tags, buyer: { name: buyer.name, age: buyer.age },
  lines: lines.map(({ id, text, amount, tone, sent, seal, by, marks, steps, tagged, shade, long }) => ({ id, text, amount, tone, sent, seal, by: { name: by.name, tone: by.tone }, marks, steps: steps.map(({ key, text }) => ({ key, text })), tagged, shade, long })),
});

// ---- the walk

it('whatever the data becomes, a view has what section 7 says, and only the readers of what changed run', () => {
  for (let seed = 1; seed <= 60; seed += 1) createRoot(dispose => {
    const random = randomOf(seed);
    let props!: SheetProps;
    const Sheet = { ...parts.components.Sheet as ComponentParts<never>, draw: (given: SheetProps) => { props = given; return h('div', null); } } as ComponentParts<never>;
    const catalog = createCatalog({ ...parts, components: { Sheet } });
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
    const settings = Object.fromEntries(Object.keys(DATA).map(name => [name, { '@path': `/${name}` }]));
    processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: {}, components: [{ id: 'root', component: 'Sheet', kind: 'order', ...settings }] } });
    const surface = processor.surface('s')!;
    mountSurface(surface, document.body);

    /** Every value that a view could read alone, with how often its reader ran and what it saw. */
    const readers = new Map<string, { runs: number; value: unknown }>();
    const watch = (name: string, get: () => unknown): void => {
      if (readers.has(name)) return;
      const reader = { runs: -1, value: undefined as unknown };
      readers.set(name, reader);
      createEffect(() => { reader.value = get(); reader.runs += 1; });
    };
    const lines = new WeakMap<object, string>();
    let views = 0;
    const watchAll = (): void => {
      for (const name of ['title', 'count', 'price', 'size', 'paid', 'tags', 'lines'] as const) watch(name, () => props[name]);
      watch('buyer.name', () => props.buyer.name);
      watch('buyer.age', () => props.buyer.age);
      for (const row of props.lines) {
        if (!lines.has(row)) lines.set(row, `line ${row.id} ${views++}`);
        for (const name of ['text', 'amount', 'tone', 'sent', 'seal', 'marks', 'steps', 'tagged', 'shade'] as const) watch(`${lines.get(row)}.${name}`, () => row[name]);
        watch(`${lines.get(row)}.by.name`, () => row.by.name);
        watch(`${lines.get(row)}.by.tone`, () => row.by.tone);
      }
    };
    watchAll();
    for (let step = 0; step < 40; step += 1) {
      const name = random.one(Object.keys(DATA));
      const now = surface.dataModel.get('/lines');
      const [path, value]: [string, unknown] = name === 'lines' && Array.isArray(now) && now.length > 0 && random.next(3) > 0
        ? random.one<() => [string, unknown]>([
          () => [`/lines/${random.next(now.length)}`, line(random)], () => ['/lines', [...now].reverse()], () => ['/lines', now.filter(() => random.next(2) === 0)],
          () => { const at = random.next(now.length); return isRecord(now[at]) ? [`/lines/${at}/${random.one(['text', 'amount', 'tone', 'id', 'marks'])}`, scalar(random)] : ['/other', 1]; },
        ])()
        : [`/${name}`, DATA[name]!(random)];
      const before = new Map([...readers].map(([key, { runs, value }]) => [key, { runs, value }]));
      surface.dataModel.set(path, value as never);
      const where = `seed ${seed}, step ${step}: ${path} = ${JSON.stringify(value)}`;
      expect(read(props), where).toEqual(expected(surface.dataModel.get('/') as Record<string, unknown>));
      for (const [key, { runs, value }] of before) {
        const after = readers.get(key)!;
        expect([key, after.runs - runs], where).toEqual([key, Object.is(after.value, value) ? 0 : 1]);
        // Another list only for other entries.
        if (after.runs !== runs && Array.isArray(value) && !key.endsWith('s.steps') && key !== 'lines' && !key.endsWith('.steps')) expect(after.value, `${where}: ${key}`).not.toEqual(value);
      }
      watchAll();
    }
    processor.dispose();
    dispose();
  });
}, 60_000);
