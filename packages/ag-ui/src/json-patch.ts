import type { JsonPatchOperation } from './generated/types.js';
import { LimitError, nestsDeeper, type Limits } from './limits.js';

type Container = Record<string, unknown>;
type PatchLimits = Pick<Limits, 'maxPatchOperations' | 'maxPatchedValues' | 'maxJsonDepth'>;

/** The document after the patch, or why the patch does not apply. The reason names places, never values. */
export type PatchResult = { applied: true; value: unknown } | { applied: false; reason: string };

class NotApplicable extends Error {}

/** One patch may walk through this many times `maxPatchedValues`. */
const WORK = 10;

const FORBIDDEN = ['__proto__', 'constructor', 'prototype'];

const isContainer = (value: unknown): value is Container => typeof value === 'object' && value !== null;

/** How many JSON values `value` is made of, itself included. */
const count = (value: unknown): number => (isContainer(value) ? Object.values(value).reduce<number>((sum, item) => sum + count(item), 1) : 1);

function equal(a: unknown, b: unknown): boolean {
  if (!isContainer(a) || !isContainer(b)) return a === b;
  const keys = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

/**
 * Applies an RFC 6902 patch to a copy, whole or not at all. The operations have passed enforcement, so their
 * shape is known to be right. A pointer through a prototype key does not apply. Throws `LimitError` before the
 * copy grows past a cap, because a few `copy` operations can double a document many times, and before the work
 * does, because a `copy` over the last one takes no more room but as much time.
 */
export function applyPatch(document: unknown, patch: readonly JsonPatchOperation[], limits: PatchLimits): PatchResult {
  const { maxPatchOperations, maxPatchedValues, maxJsonDepth } = limits;
  if (patch.length > maxPatchOperations) throw new LimitError('maxPatchOperations', maxPatchOperations);
  let room = maxPatchedValues;
  let work = maxPatchedValues * WORK;

  /** What a removed value took is given back to the room, never to the work. */
  const useRoom = (size: number): void => {
    if ((room -= size) < 0) throw new LimitError('maxPatchedValues', maxPatchedValues);
  };
  /** The size of a value that an operation is about to walk through. */
  const measure = (value: unknown): number => {
    const size = count(value);
    if ((work -= size) < 0) throw new LimitError('maxPatchedValues', maxPatchedValues);
    return size;
  };

  const clone = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clone);
    // Entries, so that a key such as `__proto__` stays a key and never sets a prototype.
    return isContainer(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) : value;
  };

  useRoom(measure(document));
  // The document sits under the empty key, so the empty pointer is a place like any other.
  const root: Container = { '': clone(document) };

  /** The container and the key that a pointer names. The value must exist, unless one is to be added there. */
  const locate = (pointer: string, adding = false): [Container, string] => {
    const keys = pointer.split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
    let holder: unknown = root;
    for (const [index, key] of keys.entries()) {
      const isNew = adding && index === keys.length - 1;
      let found = key;
      if (FORBIDDEN.includes(key) || !isContainer(holder)) throw new NotApplicable(`${pointer} does not resolve`);
      if (Array.isArray(holder)) {
        if (isNew && key === '-') found = String(holder.length);
        else if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= holder.length + (isNew ? 1 : 0)) throw new NotApplicable(`${pointer} is not in the list`);
      } else if (!isNew && !Object.hasOwn(holder, key)) throw new NotApplicable(`${pointer} does not resolve`);
      if (index === keys.length - 1) return [holder, found];
      holder = holder[found];
    }
    throw new NotApplicable(`${pointer} does not resolve`);
  };

  /** Puts in a value that has its room already, or a copy of one that has not. */
  const insert = (pointer: string, value: unknown, copy: boolean, replacing = false): void => {
    const [holder, key] = locate(pointer, !replacing);
    const size = measure(value);
    if (nestsDeeper(value, maxJsonDepth - pointer.split('/').length + 1)) throw new LimitError('maxJsonDepth', maxJsonDepth);
    const inserts = Array.isArray(holder) && !replacing;
    if (!inserts && Object.hasOwn(holder, key)) room += count(holder[key]);
    if (copy) useRoom(size);
    const item = copy ? clone(value) : value;
    if (inserts) holder.splice(Number(key), 0, item);
    else holder[key] = item;
  };

  const take = (pointer: string): unknown => {
    if (pointer === '') throw new NotApplicable('the whole document cannot be removed');
    const [holder, key] = locate(pointer);
    const value = holder[key];
    if (Array.isArray(holder)) holder.splice(Number(key), 1);
    else delete holder[key];
    return value;
  };

  const read = (pointer: string): unknown => {
    const [holder, key] = locate(pointer);
    return holder[key];
  };

  try {
    for (const operation of patch) {
      const { op, path } = operation;
      if (op === 'add' || op === 'replace') insert(path, operation.value, true, op === 'replace');
      else if (op === 'copy') insert(path, read(operation.from), true);
      else if (op === 'remove') room += count(take(path));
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
  return { applied: true, value: root[''] };
}
