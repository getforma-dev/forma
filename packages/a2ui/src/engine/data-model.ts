// A surface's data: a plain JSON tree with subscriptions by path.
import { batch } from '@getforma/core';
import { A2uiError } from './errors.js';
import { copyJson, hasPrototypeKey, isObject, jsonEquals, nestsDeeper, own, type Json } from './json.js';
import { MAX_LIST_INDEX, MAX_NESTING, type Work } from './limits.js';
import { Listeners } from './listeners.js';
import { formatPointer, parsePointer } from './pointer.js';

export interface Subscription {
  /** The value at the path now. It is the model's own value: read it, never change it. */
  readonly value: Json | undefined;
  unsubscribe(): void;
}

type Container = Json[] | { [key: string]: Json };

/** The subscriptions at one path, and the watched paths below it. A write walks only the part of this tree it can touch. */
interface Watch {
  readonly path: readonly string[];
  readonly parent: Watch | undefined;
  readonly children: Map<string, Watch>;
  readonly listeners: Listeners<[value: Json | undefined]>;
}

const watchAt = (path: readonly string[], parent?: Watch): Watch => ({ path, parent, children: new Map(), listeners: new Listeners() });

/** A list index is "0" or digits without a leading zero (RFC 6901 section 4). */
const isIndex = (segment: string): boolean => /^(0|[1-9]\d*)$/.test(segment);

/** The index that a segment is in a list, or -1. No list has one of 16 digits, so a long segment is not read again for every row. */
export const indexOf = (segment: string): number => (segment.length < 16 && isIndex(segment) ? Number(segment) : -1);

/** The member of an object, or the item of a list. */
export function memberOf(node: Json | undefined, segment: string): Json | undefined {
  if (Array.isArray(node)) return node[indexOf(segment)];
  return isObject(node) ? own(node as Record<string, Json>, segment) : undefined;
}

/** What `write` changes in the data of a surface, as one change: who reads it hears of it once, at the end. */
export const atOnce = (write: () => void): void => batch(write);

/** What is at these segments. */
export const readAt = (root: Json | undefined, segments: readonly string[]): Json | undefined => segments.reduce(memberOf, root);

function listIndex(segment: string, path: string): number {
  if (!isIndex(segment)) throw new A2uiError('DATA_ERROR', `Cannot address a list with the non-numeric segment "${segment}" in "${path}".`, { path });
  return Number(segment);
}

function store(container: Container, segment: string, value: Json): void {
  // The segments of a path are never prototype keys, so this only ever makes an ordinary property.
  if (Array.isArray(container)) container[Number(segment)] = value;
  else container[segment] = value;
}

export class DataModel {
  #root: Json;
  private readonly watches = watchAt([]);
  readonly #listenerFailed: (error: unknown) => void;
  readonly #work: Work;
  #live = 0;
  #version = 0;
  #disposed = false;

  /**
   * The model keeps a copy of `initial`. Throws like set. `listenerFailed` gets what a subscriber throws, after every
   * other subscriber was told; by default it is thrown again. `work` is where the subscribers that a write reaches are counted.
   */
  constructor(initial: Json = {}, listenerFailed: (error: unknown) => void = error => { throw error; }, work: Work = { done: 0 }) {
    this.#check(initial, [], '/');
    this.#root = copyJson(initial);
    this.#listenerFailed = listenerFailed;
    this.#work = work;
  }

  /**
   * The value at `path`, or undefined when the path leads nowhere. It is the model's own value: read it, never
   * change it. Throws DATA_ERROR for a malformed pointer or a prototype key.
   */
  get(path: string): Json | undefined {
    return readAt(this.#root, parsePointer(path));
  }

  /**
   * Writes a copy of `value` at `path` and makes the containers on the way: a list where the next segment is a list
   * index, else an object. A null on the way counts as missing. Slots skipped at the end of a list stay empty.
   *
   * `null` and `undefined` delete: an object loses the key, a list keeps its length, and the root becomes {}.
   * Deleting what is not there does nothing.
   *
   * It tells the subscribers of the path, of its ancestors, and of each descendant whose value changed, once each.
   * Writing what is already there tells nobody.
   *
   * It throws before it changes anything: DATA_ERROR for a bad pointer, a prototype key in the path or in the value,
   * a write through a primitive, or a list addressed by anything but an index up to MAX_LIST_INDEX;
   * RECURSION_LIMIT_EXCEEDED for data that would nest deeper than MAX_NESTING.
   */
  set(path: string, value: Json | undefined): void {
    const segments = parsePointer(path);
    const before = readAt(this.#root, segments);
    if (value === undefined || value === null) {
      if (!this.#remove(segments, before)) return;
    } else {
      this.#check(value, segments, path);
      if (jsonEquals(before, value)) return;
      this.#write(segments, copyJson(value), path);
    }
    this.#version += 1;
    if (this.#live > 0) this.#notify(segments, before, readAt(this.#root, segments));
  }

  /** Another number after each write that changed something. Data is changed in place, so this is what tells that a value read before may hold something else now. */
  get version(): number {
    return this.#version;
  }

  /** Calls `onChange` with the new value whenever a write changes what `path` holds or anything inside it. Throws like get. */
  subscribe(path: string, onChange: (value: Json | undefined) => void): Subscription {
    const segments = parsePointer(path);
    const read = (): Json | undefined => readAt(this.#root, segments);
    // Data never nests deeper than the cap, so there is nothing to wait for below it, however long the path is.
    if (this.#disposed || segments.length > MAX_NESTING) return { get value() { return read(); }, unsubscribe() {} };

    let watch = this.watches;
    for (const segment of segments) {
      let child = watch.children.get(segment);
      if (child === undefined) watch.children.set(segment, child = watchAt([...watch.path, segment], watch));
      watch = child;
    }
    // One write may have a subscriber that ends the model and others after it.
    const stop = watch.listeners.add(value => { if (!this.#disposed) onChange(value); });
    this.#live += 1;
    let active = true;
    return {
      get value() { return read(); },
      unsubscribe: () => {
        if (!active || this.#disposed) return;
        active = false;
        this.#live -= 1;
        stop();
        for (let empty = watch; empty.parent && empty.listeners.size === 0 && empty.children.size === 0; empty = empty.parent) {
          empty.parent.children.delete(empty.path.at(-1) as string);
        }
      },
    };
  }

  /** How many subscriptions are live. */
  get activeSubscriptions(): number {
    return this.#live;
  }

  /** Detaches every subscriber, for good. The data stays readable. */
  dispose(): void {
    this.#disposed = true;
    this.#live = 0;
    this.watches.listeners.close();
    this.watches.children.clear();
  }

  /** Refuses a value that may not be stored at `segments`. */
  #check(value: Json, segments: readonly string[], path: string): void {
    if (nestsDeeper(value, MAX_NESTING - segments.length)) {
      throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `Global recursion limit exceeded: data at "${path}" nests deeper than ${MAX_NESTING} levels.`, { path });
    }
    if (hasPrototypeKey(value)) throw new A2uiError('DATA_ERROR', `Forbidden key in the value at "${path}".`, { path });
  }

  #write(segments: readonly string[], value: Json, path: string): void {
    // First pass: check the whole path against what is there, so that a write that fails changes nothing.
    let existing: Json | undefined = this.#root;
    for (const [depth, segment] of segments.entries()) {
      if (existing !== undefined && existing !== null && typeof existing !== 'object') {
        throw new A2uiError('DATA_ERROR', `Cannot set path "${path}": the value at "${formatPointer(segments.slice(0, depth))}" is not an object or a list.`, { path });
      }
      const intoList = Array.isArray(existing) || ((existing === undefined || existing === null) && isIndex(segment));
      if (intoList && listIndex(segment, path) > MAX_LIST_INDEX) {
        throw new A2uiError('DATA_ERROR', `List index ${segment} in "${path}" is past the largest supported index, ${MAX_LIST_INDEX}.`, { path });
      }
      existing = memberOf(existing ?? undefined, segment);
    }

    // Second pass: wrap the value in the containers that are missing, up to the deepest one that is there.
    for (let depth = segments.length; depth > 0; ) {
      const parent = readAt(this.#root, segments.slice(0, depth - 1));
      depth -= 1;
      const segment = segments[depth] as string;
      if (parent !== undefined && parent !== null) return store(parent as Container, segment, value);
      const container: Container = isIndex(segment) ? [] : {};
      store(container, segment, value);
      value = container;
    }
    this.#root = value;
  }

  /** Whether there was anything to remove. */
  #remove(segments: readonly string[], before: Json | undefined): boolean {
    // The test is on the value at the whole path. Why nothing is there, or whether anything could be, does not matter.
    if (before === undefined) return false;
    const last = segments.at(-1);
    if (last === undefined) {
      this.#root = {};
      return !jsonEquals(before, {});
    }
    const parent = readAt(this.#root, segments.slice(0, -1)) as Container;
    if (!Array.isArray(parent)) return delete parent[last];
    parent[Number(last)] = null;
    return before !== null;
  }

  /** Tells who watches a place that changed from `before` to `after`. */
  #notify(segments: readonly string[], before: Json | undefined, after: Json | undefined): void {
    const changed: Watch[] = [];
    const below = (watch: Watch, before: Json | undefined, after: Json | undefined): void => {
      changed.push(watch);
      this.#work.done += watch.children.size;
      for (const [segment, child] of watch.children) {
        const [was, is] = [memberOf(before, segment), memberOf(after, segment)];
        if (!jsonEquals(was, is)) below(child, was, is);
      }
    };
    let watch: Watch | undefined = this.watches;
    for (const segment of segments) {
      changed.push(watch);
      watch = watch.children.get(segment);
      if (watch === undefined) break;
    }
    if (watch !== undefined) below(watch, before, after);

    const failures: unknown[] = [];
    // One write is one change: what reads many of the places in it computes once, and not for each of them.
    batch(() => {
      for (const { path, listeners } of changed) {
        this.#work.done += listeners.size;
        if (listeners.size > 0) listeners.emit(error => failures.push(error), readAt(this.#root, path));
      }
    });
    failures.forEach(this.#listenerFailed);
  }
}
