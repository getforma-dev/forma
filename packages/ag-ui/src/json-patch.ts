import type { JsonPatchOperation } from './generated/types.js';
import { LimitError, nestsDeeper, type Limits } from './limits.js';

type Container = Record<string, unknown>;
type PatchLimits = Pick<Limits, 'maxPatchOperations' | 'maxPatchedValues' | 'maxJsonDepth'>;

/** The document after the patch, or why the patch does not apply. The reason names places, never values. */
export type PatchResult = { applied: true; value: unknown } | { applied: false; reason: string };

/** How many JSON values each document is made of. Its caller keeps it, so that a small change to a large document does not count it again. */
export type DocumentSizes = WeakMap<object, number>;

class NotApplicable extends Error {}

/** One patch may walk through this many times `maxPatchedValues`. */
const WORK = 10;

const FORBIDDEN = ['__proto__', 'constructor', 'prototype'];

const isContainer = (value: unknown): value is Container => typeof value === 'object' && value !== null;

/** How many JSON values `value` is made of, itself included. */
const count = (value: unknown): number => (isContainer(value) ? Object.values(value).reduce<number>((sum, item) => sum + count(item), 1) : 1);

/** Whether two JSON values are the same, whatever the order of their keys. */
export function equal(a: unknown, b: unknown): boolean {
  if (a === b || !isContainer(a) || !isContainer(b)) return a === b;
  const keys = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

/**
 * Applies an RFC 6902 patch, whole or not at all. The operations have passed enforcement, so their shape is known
 * to be right. A pointer through a prototype key does not apply.
 *
 * The document is never changed. The result shares with it, and with the values of the patch, all that the patch did
 * not touch, so what is the same object is the same value. Only the containers on the way to a change are copied.
 *
 * Throws `LimitError` before the document grows past a cap, because a few `copy` operations can double it many times,
 * and before the work does, because a `copy` over the last one takes no more room but as much time.
 */
export function applyPatch(document: unknown, patch: readonly JsonPatchOperation[], limits: PatchLimits, sizes: DocumentSizes = new WeakMap()): PatchResult {
  const { maxPatchOperations, maxPatchedValues, maxJsonDepth } = limits;
  if (patch.length > maxPatchOperations) throw new LimitError('maxPatchOperations', maxPatchOperations);
  let room = maxPatchedValues;
  let work = maxPatchedValues * WORK;

  /** What a removed value took is given back to the room, never to the work. */
  const useRoom = (size: number): void => {
    if ((room -= size) < 0) throw new LimitError('maxPatchedValues', maxPatchedValues);
  };
  const spend = (size: number): number => {
    if ((work -= size) < 0) throw new LimitError('maxPatchedValues', maxPatchedValues);
    return size;
  };
  /** The size of a value that an operation is about to walk through. */
  const measure = (value: unknown): number => spend(count(value));

  useRoom(sizes.get(document as object) ?? measure(document));
  // The document sits under the empty key, so the empty pointer is a place like any other.
  const root: Container = { '': document };
  /** The containers this patch made, which it may change. What holds one is one itself. */
  const own = new Set<unknown>([root]);

  /** Lets go of a value that is about to be in two places: whoever changes it at one of them copies it first. */
  const share = (value: unknown): void => {
    if (own.delete(value)) for (const item of Object.values(value as Container)) share(item);
  };

  /** The container and the key that a pointer names. The value must exist, unless one is to be added there. */
  const locate = (pointer: string, use: 'read' | 'change' | 'add'): [Container, string] => {
    const keys = pointer.split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
    let holder = root;
    for (const [index, key] of keys.entries()) {
      const isLast = index === keys.length - 1;
      const isNew = isLast && use === 'add';
      let found = key;
      if (FORBIDDEN.includes(key)) throw new NotApplicable(`${pointer} does not resolve`);
      if (Array.isArray(holder)) {
        if (isNew && key === '-') found = String(holder.length);
        else if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= holder.length + (isNew ? 1 : 0)) throw new NotApplicable(`${pointer} is not in the list`);
      } else if (!isNew && !Object.hasOwn(holder, key)) throw new NotApplicable(`${pointer} does not resolve`);
      if (isLast) return [holder, found];
      let next = holder[found];
      if (!isContainer(next)) break;
      if (use !== 'read' && !own.has(next)) {
        spend(Array.isArray(next) ? next.length : Object.keys(next).length);
        // A spread keeps a key such as `__proto__` a key. It never sets a prototype.
        next = holder[found] = (Array.isArray(next) ? next.slice() : { ...next }) as Container;
        own.add(next);
      }
      holder = next as Container;
    }
    throw new NotApplicable(`${pointer} does not resolve`);
  };

  /** Puts in a value, which needs room unless it was in the document before. */
  const insert = (pointer: string, value: unknown, needsRoom: boolean, replacing = false): void => {
    const [holder, key] = locate(pointer, replacing ? 'change' : 'add');
    const size = measure(value);
    if (nestsDeeper(value, maxJsonDepth - pointer.split('/').length + 1)) throw new LimitError('maxJsonDepth', maxJsonDepth);
    const inserts = Array.isArray(holder) && !replacing;
    if (!inserts && Object.hasOwn(holder, key)) room += count(holder[key]);
    if (needsRoom) useRoom(size);
    if (inserts) holder.splice(Number(key), 0, value);
    else holder[key] = value;
  };

  const take = (pointer: string): unknown => {
    if (pointer === '') throw new NotApplicable('the whole document cannot be removed');
    const [holder, key] = locate(pointer, 'change');
    const value = holder[key];
    if (Array.isArray(holder)) holder.splice(Number(key), 1);
    else delete holder[key];
    return value;
  };

  const read = (pointer: string): unknown => {
    const [holder, key] = locate(pointer, 'read');
    return holder[key];
  };

  try {
    for (const operation of patch) {
      const { op, path } = operation;
      if (op === 'add' || op === 'replace') insert(path, operation.value, true, op === 'replace');
      else if (op === 'copy') {
        const value = read(operation.from);
        share(value);
        insert(path, value, true);
      } else if (op === 'remove') room += count(take(path));
      else if (op === 'test') {
        const value = read(path);
        measure(value);
        if (!equal(value, operation.value)) throw new NotApplicable(`the test at ${path} failed`);
      } else if (operation.from === path) read(path);
      else if (path.startsWith(`${operation.from}/`)) throw new NotApplicable(`${operation.from} cannot move into itself`);
      else insert(path, take(operation.from), false);
    }
  } catch (error) {
    if (error instanceof NotApplicable) return { applied: false, reason: error.message };
    throw error;
  }
  const value = root[''];
  if (isContainer(value)) sizes.set(value, maxPatchedValues - room);
  return { applied: true, value };
}
