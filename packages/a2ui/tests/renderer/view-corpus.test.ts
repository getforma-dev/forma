// What a view is given for values of any type, and what the rules of its declaration make of them: recorded, so that
// `forma-a2ui` is held to it (crates/forma-a2ui/tests/eval/view.rs). The settings, the values and the rules are random.
// The expressions are those that the generator writes.
import { resolve } from 'node:path';
import { h } from '@getforma/core';
import { expect, it } from 'vitest';
import { keyIn, when, inPage, type Rule } from '../../src/define.js';
import { toText } from '../../src/engine/coerce.js';
import { resolveDynamic } from '../../src/engine.js';
import { kindsOf } from '../../src/renderer/values.js';
import { evaluationOf } from '../functions/corpus.js';
import { evaluate, ruleData, type Given, type RowsOf, type Source } from '../../src/build/derive.js';
import { A2UI_SCHEMA, DATA_BINDING } from '../../src/generated/schema.js';
import { createCatalog, MessageProcessor, mountSurface, type ComponentImplementation, type Parts, type RenderContext } from '../../src/index.js';
import type { SchemaNode } from '../../../shared/check.js';
import { optionsFor } from './options.js';

const FILE = resolve(import.meta.dirname, '../../../../spec/agent-ui/corpus/expressions/views.json');
type Value = string | number | boolean;
/** A type as the recorded file writes it. */
type Declared = 'text' | 'number' | 'integer' | 'boolean' | { choice: string[] } | { list: Declared } | { rows: Field[]; key: string | null } | { object: Field[] };
interface Field { readonly name: string; readonly type: Declared; readonly default?: Value }

const tone: Declared = { choice: ['good', 'bad', 'plain'] };
const SETTINGS: Field[] = [
  { name: 'text', type: 'text' }, { name: 'named', type: 'text', default: 'unnamed' }, { name: 'number', type: 'number' }, { name: 'whole', type: 'integer', default: 3 },
  { name: 'on', type: 'boolean' }, { name: 'open', type: 'boolean', default: true }, { name: 'tone', type: tone }, { name: 'size', type: { choice: ['small', 'large'] }, default: 'small' },
  { name: 'keys', type: { list: 'text' } }, { name: 'numbers', type: { list: 'integer' } }, { name: 'tones', type: { list: tone } },
  { name: 'buyer', type: { object: [{ name: 'name', type: 'text' }, { name: 'tone', type: tone, default: 'plain' }, { name: 'paid', type: 'boolean' }] } },
  { name: 'lines', type: { key: 'id', rows: [
    { name: 'id', type: 'text' }, { name: 'title', type: 'text' }, { name: 'amount', type: 'number' }, { name: 'sent', type: 'boolean' }, { name: 'tone', type: tone, default: 'plain' }, { name: 'shade', type: tone },
    { name: 'steps', type: { key: null, rows: [{ name: 'text', type: 'text' }, { name: 'done', type: 'boolean' }] } },
  ] } },
  { name: 'tabs', type: { key: null, rows: [{ name: 'title', type: 'text' }, { name: 'tone', type: tone }] } },
  // Written in the component and not bound as a whole, so that an entry may be bound to a place where nothing is.
  { name: 'marks', type: { list: 'boolean' } }, { name: 'words', type: { list: 'text' } },
];
const STATE = { current: 'a', chosen: '0', wide: false };

let seed = 20261226;
const random = (below: number): number => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % below; };
const pick = <T>(list: readonly T[]): T => list[random(list.length)] as T;

/** The rows of the page's table, and the notes beside them. */
const schema: SchemaNode[] = [...A2UI_SCHEMA];
const add = (node: SchemaNode): number => schema.push(node) - 1;
const binding = add({ t: 'object', m: { '@path': DATA_BINDING } });
const keys: Record<string, string> = {};
const defaults: Record<string, Value> = {};
function place(type: Declared, path: string): number {
  if (typeof type === 'string') return add({ t: type === 'text' ? 'string' : type });
  if ('choice' in type) return add({ t: 'string', v: type.choice });
  if ('list' in type) return add({ t: 'array', i: add({ u: [place(type.list, path), binding], r: 'value' }) });
  if ('object' in type) return add({ t: 'object', p: members(type.object, path) });
  keys[path] = type.key ?? '@index';
  return add({ t: 'array', i: add({ t: 'object', p: members(type.rows, path) }) });
}
function members(fields: readonly Field[], path: string): Record<string, number> {
  return Object.fromEntries(fields.map(({ name, type, default: fallback }) => {
    if (fallback !== undefined) defaults[`${path}.${name}`] = fallback;
    return [name, place(type, `${path}.${name}`)];
  }));
}
const settings = Object.fromEntries(SETTINGS.map(({ name, type, default: fallback }) => {
  if (fallback !== undefined) defaults[name] = fallback;
  return [name, add({ u: [place(type, name), binding], r: 'value' })];
}));
const at = add({ p: { id: 1, component: 'Any', ...settings }, q: 2 });

const given = (type: Declared): Given => {
  if (typeof type === 'string') return { kind: type === 'text' ? 'string' : type === 'boolean' ? 'boolean' : 'number' };
  if ('choice' in type) return { kind: 'string', values: type.choice };
  if ('list' in type) return { kind: 'list', item: given(type.list) };
  return { kind: 'object', fields: [] };
};
const isAbsent = ({ type, default: fallback }: Field): boolean => fallback === undefined && (type === 'text' || type === 'number' || type === 'integer' || (typeof type === 'object' && 'choice' in type));
const sourcesOf = (fields: readonly Field[]): Map<string, Source> => new Map(fields.map(field => [field.name, { type: given(field.type), absent: isAbsent(field) }]));

/** Rules that the generator takes, each with its expression, in the order in which later ones may read earlier ones. */
function rulesOf(): { derive: Record<string, Rule>; expressions: Record<string, string>; first: Record<string, Value> } {
  const props = new Map([...sourcesOf(SETTINGS), ...Object.entries(STATE).map(([name, first]): [string, Source] => [name, { type: { kind: typeof first === 'boolean' ? 'boolean' : 'string' }, absent: false, first }])]);
  const derive: Record<string, Rule> = {};
  const expressions: Record<string, string> = {};
  const first: Record<string, Value> = {};
  const refuse = (message: string): never => { throw new Error(message); };
  const lists: [string, string | undefined, Field[], string[]][] = [
    ['', undefined, [], []],
    ['lines', 'id', (SETTINGS.find(({ name }) => name === 'lines')?.type as { rows: Field[] }).rows, ['text', 'named', 'keys', 'current', 'chosen']],
    ['tabs', 'key', (SETTINGS.find(({ name }) => name === 'tabs')?.type as { rows: Field[] }).rows, ['text', 'keys', 'chosen', 'current']],
    ['lines.steps', 'key', [{ name: 'text', type: 'text' }, { name: 'done', type: 'boolean' }], ['text', 'keys']],
  ];
  for (const [list, key, fields, chosen] of lists) {
    const row: RowsOf | undefined = key === undefined ? undefined : { list, key, fields: sourcesOf(fields) };
    for (let count = random(4); count > 0; count -= 1) {
      const target = `${list}${list && '.'}rule${count}`;
      const result = pick<() => Value>([() => pick(['p', 'q', '']), () => random(3), () => random(2) === 0]);
      const cases = (level: number): Rule => {
        const all: [string, Source][] = [...[...props].map(([name, source]): [string, Source] => [name, source]), ...[...row?.fields ?? []].flatMap(([name, source]): [string, Source][] => [[`${list}.${name}`, source], [`${list}.${name}`, source], [`${list}.${name}`, source]])];
        // A true or false that may be absent is left out: the generator's expression has no case for its `false`.
        const [name, { type }] = pick(all.filter(([, { type, absent }]) => (type.kind === 'boolean' && !absent) || (type.kind === 'string' && type.values !== undefined)));
        const values = type.kind === 'boolean' ? ['true', 'false'] : ((type as { values: readonly Value[] }).values).map(String);
        return when(name, Object.fromEntries(values.map(value => [value, level > 0 && random(3) === 0 ? cases(level - 1) as never : result()])));
      };
      const kind = random(6);
      const rule = kind === 0 ? inPage(result()) : kind < 3 && row !== undefined ? keyIn(pick(chosen)) : cases(2);
      const { type, absent, expression } = evaluate(target, rule, props, row, refuse);
      derive[target] = rule;
      if ('inPage' in rule) first[target] = rule.inPage;
      else expressions[target] = expression as string;
      (row?.fields as Map<string, Source> | undefined)?.set(`rule${count}`, { type, absent });
    }
  }
  return { derive, expressions, first };
}

const WORDS = ['a', 'b', '0', '1', 'good', 'bad', 'small', 'large', '', 'unnamed', '12', ' 1.5e1 ', '12 pieces', 'true', 'TRUE', '\u{1F600}'];
const scalar = (): unknown => pick<() => unknown>([() => pick(WORDS), () => pick(WORDS), () => pick([0, 1, 3, 2.5, -1, 1e21, 12, 0.1]), () => random(2) === 0, () => null, () => ({ valid: true }), () => ({ a: 'x', b: [1] }), () => [1, 'a']])();
const list = (item: () => unknown, most = 5): unknown => (random(8) === 0 ? scalar() : Array.from({ length: random(most) }, item));
const object = (fields: Record<string, () => unknown>): unknown => (random(12) === 0 ? scalar() : Object.fromEntries(Object.keys(fields).sort().flatMap(name => (random(5) === 0 ? [] : [[name, fields[name]!()]]))));
const shade = (): unknown => (random(4) === 0 ? scalar() : pick(['good', 'bad', 'plain']));
const VALUES: Record<string, () => unknown> = {
  text: scalar, named: scalar, number: scalar, whole: scalar, on: scalar, open: scalar, tone: shade, size: () => pick(['small', 'large', 'huge', null]),
  keys: () => list(scalar), numbers: () => list(scalar), tones: () => list(shade), buyer: () => object({ name: scalar, tone: shade, paid: scalar }),
  lines: () => list(() => object({ id: () => pick(['a', 'b', 'c', '0', 1, null]), title: scalar, amount: scalar, sent: scalar, tone: shade, shade, steps: () => list(() => object({ text: scalar, done: scalar }), 3) })),
  tabs: () => list(() => object({ title: scalar, tone: shade })),
};

const bound = (paths: readonly string[]) => (): unknown => ({ '@path': pick(paths) });
const written = (...entry: (() => unknown)[]): unknown[] => Array.from({ length: random(5) }, () => pick(entry)());
const PLACES = ['/text', '/named', '/on', '/number', '/gone', '/gone/further'];
const WRITTEN: Record<string, () => unknown> = {
  marks: () => written(() => random(2) === 0, bound(PLACES)),
  words: () => written(() => pick(WORDS), bound(PLACES)),
};

/** What a view reads, as JSON. */
function read(view: Record<string, unknown>, fields: readonly Field[], path: string, rules: readonly string[]): Record<string, unknown> {
  const names = rules.filter(target => target.slice(0, Math.max(0, target.lastIndexOf('.'))) === path).map(target => target.slice(target.lastIndexOf('.') + 1));
  const inside = (type: Declared, value: unknown, name: string): unknown => {
    if (typeof type === 'string' || !('rows' in type || 'object' in type)) return value;
    const at = path === '' ? name : `${path}.${name}`;
    if ('object' in type) return read(value as Record<string, unknown>, type.object, at, []);
    return (value as Record<string, unknown>[]).map(row => ({ ...(type.key === null && { key: row.key }), ...read(row, type.rows, at, rules) }));
  };
  return { ...Object.fromEntries(fields.map(({ name, type }) => [name, inside(type, view[name], name)])), ...Object.fromEntries(names.map(name => [name, view[name]])) };
}

// Written anew by `npx vitest run tests/renderer/view-corpus.test.ts -u` in packages/a2ui.
it('the recorded values and rules are those that a view is given', async () => {
  const made = Array.from({ length: 250 }, () => ({ ...rulesOf(), values: Object.fromEntries(Object.entries(VALUES).flatMap(([name, make]) => (random(8) === 0 ? [] : [[name, make()]]))) }));
  // After the others, so that these stay as they were.
  const literals = made.map(() => Object.fromEntries(Object.entries(WRITTEN).map(([name, make]) => [name, make()])));
  // The expressions as the page has them: in a module, and never evaluated as text.
  const source = `export default [${made.map(({ expressions }) => `{${Object.entries(expressions).map(([target, expression]) => `${JSON.stringify(target)}: (props, row, has) => ${expression}`).join()}}`).join()}];`;
  const { default: derived } = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`) as { default: Record<string, (props: never, row: never, has: never) => Value>[] };

  const cases = made.map(({ derive, first, values }, index) => {
    let props: Record<string, unknown> = {};
    const parts: Parts<never> = {
      at, keys, defaults, state: STATE, derive: derived[index]!, first,
      later: Object.fromEntries(Object.entries(first).map(([target, value]) => [target, () => value])),
      draw: view => { props = view; return h('div', null); },
    };
    const catalog = createCatalog({ id: 'https://example.com/catalogs/any/v1/catalog.json', schema, components: { Any: parts }, document: async () => ({}) });
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
    const settingsOf = { ...Object.fromEntries(SETTINGS.map(({ name }) => [name, { '@path': `/${name}` }])), ...literals[index] };
    processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: values, components: [{ id: 'root', component: 'Any', ...settingsOf }] } });
    const surface = processor.surface('s')!;
    const view = mountSurface(surface, document.body);
    const seen = { ...read(props, SETTINGS, '', Object.keys(derive)), ...Object.fromEntries(Object.keys(STATE).map(name => [name, props[name]])) };
    view.dispose();
    // What bringing them to their types counted: characters, values and rows.
    const cost = [0, 0, 0] as [number, number, number];
    const reading = { context: { report: () => {}, text: toText } as unknown as RenderContext, count: (...more: number[]) => { more.forEach((amount, which) => { cost[which]! += amount; }); } };
    for (const [name, value] of Object.entries(settingsOf)) kindsOf(schema, parts, [])(settings[name]!, name).fit(resolveDynamic(value, evaluationOf(surface, {})), reading);
    return { derive: Object.fromEntries(Object.entries(derive).map(([target, rule]) => [target, ruleData(rule)])), values, written: literals[index], props: seen, cost };
  });
  const lines = cases.map(each => `  ${JSON.stringify(each)}`).join(',\n');
  const head = { about: 'What a view is given for random values and rules, recorded from the page by packages/a2ui/tests/renderer/view-corpus.test.ts. README.md beside it has the rest.', settings: SETTINGS, keys, state: STATE };
  await expect(`${JSON.stringify(head).slice(0, -1)},\n "cases": [\n${lines}\n]}\n`).toMatchFileSnapshot(FILE);
}, 120_000);
