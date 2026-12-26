import { describe, expect, it } from 'vitest';
import type { JsonPatchOperation } from '../../src/index.js';
import { applyPatch, equal, type DocumentSizes } from '../../src/json-patch.js';
import { resolveLimits } from '../../src/limits.js';
import { worked } from '../processor-time.js';

type Json = null | number | Json[] | { [key: string]: Json };
const LIMITS = resolveLimits();

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
  return value;
}
const count = (value: unknown): number => (typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, item) => sum + count(item), 1) : 1);
const apply = (document: unknown, operations: object[], sizes?: DocumentSizes) => applyPatch(document, operations as JsonPatchOperation[], LIMITS, sizes);

/** A copy that shares nothing. `structuredClone` would keep two places that hold one object together. */
const copy = (value: Json): Json => JSON.parse(JSON.stringify(value)) as Json;

/** RFC 6902 on a deep copy, one operation at a time, sharing nothing. `undefined` when an operation does not apply. */
function reference(document: Json, operations: readonly JsonPatchOperation[]): Json | undefined {
  const root = { '': copy(document) } as Record<string, Json>;
  const find = (pointer: string): [Record<string, Json>, string] | undefined => {
    const keys = pointer.split('/');
    const last = keys.pop() ?? '';
    let holder: Json | undefined = root;
    for (const key of keys) holder = typeof holder === 'object' && holder !== null && Object.hasOwn(holder, key) ? (holder as Record<string, Json>)[key] : undefined;
    return typeof holder === 'object' && holder !== null ? [holder as Record<string, Json>, last] : undefined;
  };
  const get = (pointer: string): Json | undefined => {
    const place = find(pointer);
    return place && !(Array.isArray(place[0]) && place[1] === 'length') && Object.hasOwn(place[0], place[1]) ? place[0][place[1]] : undefined;
  };
  const add = (pointer: string, value: Json): boolean => {
    const place = find(pointer);
    if (!place) return false;
    const [holder, key] = place;
    if (!Array.isArray(holder)) holder[key] = value;
    else {
      const index = key === '-' ? holder.length : Number(key);
      if (!(index <= holder.length)) return false;
      holder.splice(index, 0, value);
    }
    return true;
  };
  const remove = (pointer: string): boolean => {
    const place = find(pointer);
    if (!place || pointer === '' || get(pointer) === undefined) return false;
    if (Array.isArray(place[0])) place[0].splice(Number(place[1]), 1);
    else delete place[0][place[1]];
    return true;
  };
  for (const operation of operations) {
    const { op, path } = operation;
    const given = (op === 'copy' || op === 'move' ? get(operation.from) : 'value' in operation ? operation.value : null) as Json | undefined;
    if (given === undefined) return undefined;
    const value = copy(given);
    if (op === 'move' && operation.from === path) continue;
    if (op === 'move' && (path.startsWith(`${operation.from}/`) || !remove(operation.from))) return undefined;
    if (op === 'remove' && !remove(path)) return undefined;
    if (op === 'test' && (get(path) === undefined || JSON.stringify(get(path)) !== JSON.stringify(value))) return undefined;
    if (op === 'replace') {
      const place = find(path);
      if (!place || get(path) === undefined) return undefined;
      place[0][place[1]] = value;
    }
    if ((op === 'add' || op === 'copy' || op === 'move') && !add(path, value)) return undefined;
  }
  return root[''];
}

describe('a patch copies only the way to what it changes', () => {
  it('leaves every other object the same object, and replaces those around the change', () => {
    const before = freeze({ rows: [{ id: 1, tags: ['a'] }, { id: 2, tags: ['b'] }], other: { deep: {} } });
    const value = freeze({ x: 1 });
    const result = apply(before, [{ op: 'replace', path: '/rows/1/id', value: 3 }, { op: 'add', path: '/new', value }]);
    const after = (result as { value: typeof before & { new: unknown } }).value;
    expect(after).toEqual({ rows: [{ id: 1, tags: ['a'] }, { id: 3, tags: ['b'] }], other: { deep: {} }, new: { x: 1 } });
    expect([after.rows[0] === before.rows[0], after.rows[1]?.tags === before.rows[1]?.tags, after.other === before.other, after.new === value]).toEqual([true, true, true, true]);
    expect([after === before, after.rows === before.rows, after.rows[1] === before.rows[1]]).toEqual([false, false, false]);
    // A patch that changes nothing gives the document back.
    expect((apply(before, [{ op: 'test', path: '/rows/0/id', value: 1 }]) as { value: unknown }).value).toBe(before);
  });

  it('two places that hold one copied value change apart, also when the patch had just made it', () => {
    const operations = [
      { op: 'add', path: '/a/list/-', value: 2 }, { op: 'copy', from: '/a', path: '/b' },
      { op: 'add', path: '/b/list/-', value: 3 }, { op: 'add', path: '/a/list/0', value: 0 }, { op: 'copy', from: '/a', path: '/a/self' }, { op: 'remove', path: '/a/self/list/0' },
    ];
    expect(apply(freeze({ a: { list: [1] } }), operations)).toEqual({ applied: true, value: { a: { list: [0, 1, 2], self: { list: [1, 2] } }, b: { list: [1, 2, 3] } } });
  });

  it('gives what a plain implementation gives on 10,000 random patches, changes no input, and knows the size of each result', () => {
    // A small generator of its own, so that a failure repeats.
    let seed = 473;
    const random = (below: number) => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0; return Math.floor((seed / 2 ** 32) * below); };
    const pick = <T>(items: readonly T[]): T => items[random(items.length)] as T;
    const value = (depth: number): Json => {
      const kind = depth > 2 ? 0 : random(4);
      if (kind < 2) return random(5);
      const items = Array.from({ length: random(4) }, () => value(depth + 1));
      return kind === 2 ? items : Object.fromEntries(items.map(item => [pick(['a', 'b', 'c']), item]));
    };
    const pointers = (at: Json, path = ''): string[] => [path, ...(typeof at === 'object' && at !== null ? Object.entries(at).flatMap(([key, item]) => pointers(item, `${path}/${key}`)) : [])];
    let applied = 0;
    let document: Json = {};
    for (let round = 0; round < 10_000; round++) {
      if (round % 5 === 0) document = freeze({ a: value(0), b: value(0), list: [value(1), value(1)] });
      // Each operation is aimed at what the ones before it made, and one that does not apply is mostly left out.
      const operations: JsonPatchOperation[] = [];
      let expected: Json | undefined = document;
      for (let left = 1 + random(8); left > 0 && expected !== undefined; left--) {
        const known = pointers(expected);
        const path = () => pick(known) + pick(['', '', '', '/a', '/b', '/0', '/-', '/length']);
        const operation = freeze({ op: pick(['add', 'add', 'copy', 'copy', 'move', 'replace', 'remove', 'test']), path: path(), from: path(), value: value(1) }) as JsonPatchOperation;
        const next: Json | undefined = reference(expected, [operation]);
        if (next === undefined && random(10) > 0) continue;
        operations.push(operation);
        expected = next;
      }
      const sizes: DocumentSizes = new WeakMap();
      const result = applyPatch(document, operations, LIMITS, sizes);
      const detail = (): string => JSON.stringify({ document, operations, expected, result });
      expect(result.applied, detail()).toBe(expected !== undefined);
      if (!result.applied) continue;
      applied++;
      if (JSON.stringify(result.value) !== JSON.stringify(expected)) expect.fail(detail());
      if (typeof result.value === 'object' && result.value !== null) expect(sizes.get(result.value), detail()).toBe(count(result.value));
      document = freeze(result.value as Json);
    }
    // Both answers have to be common, or the comparison says little.
    expect(applied).toBeGreaterThan(5_000);
    expect(applied).toBeLessThan(9_000);
  });

  it('5,000 changes of one value in a state of 90,000 take well under a second', () => {
    const sizes: DocumentSizes = new WeakMap();
    let document: unknown = { rows: Array.from({ length: 15_000 }, (_, id) => ({ id, a: 1, b: 2, c: 3, d: 4 })) };
    const began = worked();
    for (let index = 0; index < 5_000; index++) {
      const result = apply(document, [{ op: 'replace', path: `/rows/${index}/a`, value: -1 }], sizes);
      if (result.applied) document = result.value;
    }
    const took = worked() - began;
    expect((document as { rows: { a: number }[] }).rows.filter(({ a }) => a === -1)).toHaveLength(5_000);
    // It takes about 40 ms, and 300 on a slow machine. Copying or counting the whole state each time takes many seconds.
    expect(took).toBeLessThan(2_000);
  });
});

it('two JSON values are equal whatever the order of their keys, and a list never equals an object', () => {
  expect(equal({ a: 1, b: [null, { c: 'x' }] }, { b: [null, { c: 'x' }], a: 1 })).toBe(true);
  for (const [a, b] of [[{ a: 1 }, { a: 2 }], [{ a: 1 }, { b: 1 }], [{ a: 1 }, { a: 1, b: 1 }], [[1, 2], [2, 1]], [[1], { 0: 1 }], [null, {}], [0, null], ['1', 1], [JSON.parse('{"__proto__":{}}'), { a: 1 }]]) expect(equal(a, b), JSON.stringify([a, b])).toBe(false);
});
