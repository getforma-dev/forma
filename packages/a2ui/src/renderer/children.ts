// Which components stand in a child position: the one a property names, a list of ids, or a template over a list in the data.
import { createComputed } from '@getforma/core';
import { readAt } from '../engine/data-model.js';
import type { Scope } from '../engine/dynamic.js';
import { spend } from '../engine/functions.js';
import { isObject, type Json } from '../engine/json.js';
import { MAX_NODES, MAX_PATH } from '../engine/limits.js';
import { formaExtension } from '../engine/metadata.js';
import { dataPath, isDeep, isLong, readable, resolvePath } from '../engine/pointer.js';
import type { Metadata } from '../generated/types.js';
import type { Held, References, View } from './kernel.js';
import { tracked } from './tracked.js';

/** One component for each row of the list at `path`. */
interface Template {
  readonly componentId: string;
  readonly path: string;
  readonly rows: number;
  /** Where each row is now, by its name, when rows move: by the key hint, or because the list is in a row that does. */
  readonly places?: ReadonlyMap<string, number>;
}

/** The scope of a row that moves. Its path and its number are read from a signal, so they follow the row. */
interface MovingScope extends Scope {
  /** What the row is called for good, written like its path: `/orders/=42` for the one that is at `/orders/0` now. */
  readonly name: string;
}
const nameOf = (scope: Scope): string | undefined => (scope as Partial<MovingScope>).name;

/** A longer key tells nothing apart. It is part of the DOM id of everything in its row. */
const MAX_KEY = 200;

/** `now` is what names the child, or the children, as the component was sent. */
export function childOf({ scope }: Held, now: () => unknown): References {
  return () => {
    const id = now();
    return typeof id === 'string' ? [{ id, scope, suffix: '' }] : [];
  };
}

export function childrenOf(view: View, instance: Held, now: () => unknown): References {
  const { scope } = instance;
  // A change inside a row does not change which rows there are.
  const list = tracked<readonly unknown[] | Template>(view, instance, (read, budget) => {
    const value = now();
    if (Array.isArray(value)) return value;
    if (!isObject(value) || typeof value.componentId !== 'string' || typeof value.path !== 'string') return [];
    if (isDeep(readable(value.path))) return [];
    const path = readable(resolvePath(value.path, scope.path));
    const data = read(path);
    const all = Array.isArray(data) ? data : [];
    const [rows, field, around] = [Math.min(all.length, MAX_NODES), keyField(view, instance), nameOf(scope)];
    // No row is at a place with a long path, so every binding in a row starts from a short one. The last row has the longest.
    if (rows > 0) readable(below(path, rows - 1));
    if (field === undefined && around === undefined) return { componentId: value.componentId, path, rows };
    // A name goes on from the name of the row around it. One that got too long is given up for the place in the data,
    // which is never long: every DOM id below repeats it.
    const base = resolvePath(value.path, around ?? scope.path);
    if (isLong(base)) return { componentId: value.componentId, path, rows };
    // Each row is looked at, in every list that reads this one. A list without rows looks at nothing.
    if (rows > 0) spend(budget, 'values', rows);
    return { componentId: value.componentId, path, rows, places: placesOf(all.slice(0, rows), field, base) };
  }, sameList);

  /** The scopes of the rows that are in the list. */
  const moving = new Map<string, MovingScope>();
  const scopeOf = (name: string): MovingScope => {
    const at = createComputed<Scope>(before => {
      // A row that has left does not follow the list any more: whoever still asks where it was would hold on to the list.
      const { path, places } = moving.get(name) === scope ? list() as Partial<Template> : {} as Partial<Template>;
      const index = places?.get(name);
      // Nor does one that is about to leave.
      if (path === undefined || index === undefined) return before ?? { path: name };
      const now = { path: below(path, index), index };
      return before?.path === now.path ? before : now;
    });
    const scope: MovingScope = { name, get path() { return at().path; }, get index() { return at().index as number; } };
    return scope;
  };

  const references = (most: number) => {
    const value = list() ?? [];
    for (const name of moving.keys()) if (!('componentId' in value && value.places?.has(name))) moving.delete(name);
    if ('componentId' in value) {
      const { componentId: id, path, rows, places } = value;
      // The row's place in the data is in its key, so a template that points at another list makes other rows.
      if (places === undefined) return Array.from({ length: Math.min(rows, most) }, (_, index) => ({ id, scope: { path: below(path, index), index }, suffix: `:${below(path, index)}` }));
      return [...places.keys()].slice(0, most).map(name => {
        const scope = moving.get(name) ?? scopeOf(name);
        moving.set(name, scope);
        return { id, scope, suffix: `:${name}` };
      });
    }
    const seen = new Map<string, number>();
    return value.filter(id => typeof id === 'string').slice(0, most).map(id => {
      const earlier = seen.get(id) ?? 0;
      seen.set(id, earlier + 1);
      return { id, scope, suffix: earlier > 0 ? `#${earlier}` : '' };
    });
  };
  // The scopes follow nothing but the list, so they end with it.
  return Object.assign(references, { release: list.release });
}

const below = (path: string, segment: string | number): string => `${path === '/' ? '' : path}/${segment}`;

/**
 * Where a row holds what tells it from the others, if the agent said so: `dev_getforma_key` with a `path` that starts at
 * the row. A path that cannot be read says nothing, and neither does one that is too long. The hint only saves work, so it
 * is no reason to refuse anything.
 */
function keyField({ surface }: View, { componentId }: Held): readonly string[] | undefined {
  const path = formaExtension(surface.component(componentId).property('@metadata') as Metadata | undefined, 'key')?.path;
  if (typeof path !== 'string') return undefined;
  try {
    const { relative, segments } = dataPath(readable(path));
    return relative ? segments : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The rows by name, in order. A row whose key is missing, or is the key of another row too, is called by its number:
 * nobody can say which of two rows with one key a person was typing in.
 */
function placesOf(rows: readonly (Json | undefined)[], field: readonly string[] | undefined, base: string): ReadonlyMap<string, number> {
  // Not `map`, which leaves out the slots of a list that were never written.
  const keys = Array.from(rows, row => (field === undefined ? undefined : keyText(readAt(row, field))));
  const [seen, repeated] = [new Set<string | undefined>(), new Set<string | undefined>()];
  for (const key of keys) (seen.has(key) ? repeated : seen).add(key);
  return new Map(keys.map((key, index) => [below(base, key === undefined || repeated.has(key) || base.length + key.length >= MAX_PATH ? index : key), index]));
}

/** A key as a part of a path that no number and no field can be. */
function keyText(value: Json | undefined): string | undefined {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  // Half of a character cannot be written in an address.
  if ((text === '' && value !== '') || text.length > MAX_KEY || /\p{Surrogate}/u.test(text)) return undefined;
  return `=${encodeURIComponent(text).replaceAll('~', '%7E')}`;
}

/** A property keeps its value while its JSON does, so a list of ids is the same only if it is that very list. */
function sameList(before: readonly unknown[] | Template | undefined, now: readonly unknown[] | Template | undefined): boolean {
  if (before === undefined || now === undefined || !('componentId' in before) || !('componentId' in now)) return before === now;
  const [was, is] = [before.places, now.places];
  return before.componentId === now.componentId && before.path === now.path && before.rows === now.rows
    && (was === is || (was !== undefined && is !== undefined && [...is].every(([name, index]) => was.get(name) === index)));
}
