import { describe, expect, it } from 'vitest';
import type { JsonPatchOperation } from '../../src/index.js';
import { applyPatch } from '../../src/json-patch.js';
import { resolveLimits } from '../../src/limits.js';
import { worked } from '../processor-time.js';

const patch = (document: unknown, ...operations: object[]) => applyPatch(document, operations as JsonPatchOperation[], resolveLimits());
const NUMBERS = Array.from({ length: 45_000 }, (_, index) => index);
const applied = (value: unknown) => ({ applied: true, value });

// The examples of RFC 6902, appendix A, by their numbers. A.11 and A.13 are about the shape, which enforcement holds.
describe('the examples of RFC 6902', () => {
  it.each<[string, unknown, object[], unknown]>([
    ['A.1 add a member', { foo: 'bar' }, [{ op: 'add', path: '/baz', value: 'qux' }], { baz: 'qux', foo: 'bar' }],
    ['A.2 add to a list', { foo: ['bar', 'baz'] }, [{ op: 'add', path: '/foo/1', value: 'qux' }], { foo: ['bar', 'qux', 'baz'] }],
    ['A.3 remove a member', { baz: 'qux', foo: 'bar' }, [{ op: 'remove', path: '/baz' }], { foo: 'bar' }],
    ['A.4 remove from a list', { foo: ['bar', 'qux', 'baz'] }, [{ op: 'remove', path: '/foo/1' }], { foo: ['bar', 'baz'] }],
    ['A.5 replace', { baz: 'qux', foo: 'bar' }, [{ op: 'replace', path: '/baz', value: 'boo' }], { baz: 'boo', foo: 'bar' }],
    ['A.6 move a value', { foo: { bar: 'baz', waldo: 'fred' }, qux: { corge: 'grault' } }, [{ op: 'move', from: '/foo/waldo', path: '/qux/thud' }], { foo: { bar: 'baz' }, qux: { corge: 'grault', thud: 'fred' } }],
    ['A.7 move in a list', { foo: ['all', 'grass', 'cows', 'eat'] }, [{ op: 'move', from: '/foo/1', path: '/foo/3' }], { foo: ['all', 'cows', 'eat', 'grass'] }],
    ['A.8 test', { baz: 'qux', foo: ['a', 2, 'c'] }, [{ op: 'test', path: '/baz', value: 'qux' }, { op: 'test', path: '/foo/1', value: 2 }], { baz: 'qux', foo: ['a', 2, 'c'] }],
    ['A.10 add a nested member', { foo: 'bar' }, [{ op: 'add', path: '/child', value: { grandchild: {} } }], { foo: 'bar', child: { grandchild: {} } }],
    ['A.14 escapes', { '/': 9, '~1': 10 }, [{ op: 'test', path: '/~01', value: 10 }], { '/': 9, '~1': 10 }],
    ['A.16 add a list', { foo: ['bar'] }, [{ op: 'add', path: '/foo/-', value: ['abc', 'def'] }], { foo: ['bar', ['abc', 'def']] }],
  ])('%s', (_name, document, operations, after) => {
    expect(patch(document, ...operations)).toEqual(applied(after));
  });

  it.each<[string, unknown, object]>([
    ['A.9 a test that fails', { baz: 'qux' }, { op: 'test', path: '/baz', value: 'bar' }],
    ['A.12 a target that is not there', { foo: 'bar' }, { op: 'add', path: '/baz/bat', value: 'qux' }],
    ['A.15 a number is not its text', { '~1': 10 }, { op: 'test', path: '/~01', value: '10' }],
  ])('%s does not apply', (_name, document, operation) => {
    expect(patch(document, operation).applied).toBe(false);
  });
});

describe('a patch', () => {
  it('never changes the document it is given, applied or not', () => {
    const document = { a: { list: [1] } };
    const add = { op: 'add', path: '/a/list/-', value: 2 };
    expect(patch(document, add)).toEqual(applied({ a: { list: [1, 2] } }));
    expect(patch(document, add, { op: 'remove', path: '/b' })).toEqual({ applied: false, reason: '/b does not resolve' });
    expect(document).toEqual({ a: { list: [1] } });
  });

  it('copies a value, so that the two are then apart, also from the patch itself', () => {
    const value = { b: [1] };
    expect(patch({}, { op: 'add', path: '/a', value }, { op: 'copy', from: '/a', path: '/c' }, { op: 'add', path: '/c/b/-', value: 2 })).toEqual(applied({ a: { b: [1] }, c: { b: [1, 2] } }));
    expect(value).toEqual({ b: [1] });
  });

  it('replaces the whole document through the empty pointer, and keeps the place of a member it replaces', () => {
    expect(patch({ a: 1 }, { op: 'replace', path: '', value: [1] })).toEqual(applied([1]));
    expect(patch({ a: 1 }, { op: 'add', path: '', value: null })).toEqual(applied(null));
    expect(patch({ a: { b: 1 } }, { op: 'copy', from: '/a', path: '' })).toEqual(applied({ b: 1 }));
    expect(JSON.stringify(patch({ a: 1, b: 2 }, { op: 'replace', path: '/a', value: 3 }))).toBe('{"applied":true,"value":{"a":3,"b":2}}');
  });

  it('moves a value onto itself without a change', () => {
    expect(patch({ a: 1 }, { op: 'move', from: '/a', path: '/a' })).toEqual(applied({ a: 1 }));
    expect(patch({ a: 1 }, { op: 'move', from: '/b', path: '/b' }).applied).toBe(false);
  });

  it.each<[unknown, object]>([
    [[1, 2], { op: 'add', path: '/3', value: 0 }], [[1, 2], { op: 'replace', path: '/2', value: 0 }], [[1, 2], { op: 'replace', path: '/01', value: 0 }],
    [[1, 2], { op: 'remove', path: '/-' }], [[1, 2], { op: 'add', path: '/length', value: 0 }], [[1, 2], { op: 'add', path: '/-1', value: 0 }], [[1, 2], { op: 'add', path: '/1e0', value: 0 }],
    [{ a: { b: 1 } }, { op: 'move', from: '/a', path: '/a/c' }], [[[1], [2]], { op: 'move', from: '/0', path: '/0/0' }], [{ a: 1 }, { op: 'remove', path: '' }], [{ a: 'text' }, { op: 'test', path: '/a/length', value: 4 }],
    [{ a: [1, 2] }, { op: 'test', path: '/a', value: { 0: 1, 1: 2 } }], [{ a: { b: 1 } }, { op: 'test', path: '/a', value: { b: 1, c: 2 } }],
  ])('on %j, %j does not apply', (document, operation) => {
    expect(patch(document, operation).applied).toBe(false);
  });

  it('refuses a pointer through a prototype key, and never reaches a prototype', () => {
    for (const path of ['/__proto__/x', '/constructor/prototype/x', '/a/prototype', '/a/__proto__', '/list/constructor']) {
      expect(patch({ a: {}, list: [] }, { op: 'add', path, value: 1 }).applied, path).toBe(false);
      expect(patch({ a: {}, list: [] }, { op: 'copy', from: path, path: '/b' }).applied, path).toBe(false);
    }
    // A key of that name inside a value stays a key.
    const result = patch({}, { op: 'add', path: '/a', value: JSON.parse('{"__proto__":{"x":1}}') });
    const held = (result as { value: { a: object } }).value.a;
    expect([Object.keys(held), Object.getPrototypeOf(held)]).toEqual([['__proto__'], Object.prototype]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('thirty copies that each double the document stop at the cap, before it has grown', () => {
    const doubling = Array.from({ length: 30 }, () => ({ op: 'copy', from: '/a', path: '/a/-' }));
    const began = worked();
    expect(() => patch({ a: [1] }, ...doubling)).toThrow('over maxPatchedValues (100000)');
    expect(worked() - began).toBeLessThan(2_000);
  });

  // Each takes no more room than the document, so only the work is over.
  it.each<[string, object[]]>([
    ['copies over the last copy', [{ op: 'copy', from: '/a', path: '/b' }]],
    ['copies and removals', [{ op: 'copy', from: '/a', path: '/list/-' }, { op: 'remove', path: '/list/0' }]],
    ['moves there and back', [{ op: 'move', from: '/a', path: '/b' }, { op: 'move', from: '/b', path: '/a' }]],
    ['tests of a large value', [{ op: 'test', path: '/a', value: NUMBERS }]],
  ])('hundreds of %s stop at the cap on the work, and a few do not', (_name, operations) => {
    const times = (count: number) => patch({ a: NUMBERS, list: [] }, ...Array.from({ length: count }, () => operations).flat());
    expect(times(5).applied).toBe(true);
    expect(() => times(500)).toThrow('over maxPatchedValues (100000)');
  });

  it('what a patch removes gives its room back', () => {
    const limits = { ...resolveLimits(), maxPatchedValues: 4 };
    const full = { a: [1, 2] };
    expect(applyPatch(full, [{ op: 'replace', path: '/a', value: [3, 4] }, { op: 'remove', path: '/a/0' }, { op: 'add', path: '/b', value: 5 }], limits)).toEqual(applied({ a: [4], b: 5 }));
    expect(() => applyPatch(full, [{ op: 'add', path: '/b', value: 5 }], limits)).toThrow('over maxPatchedValues (4)');
  });
});
