// What the check table says of a component's values, put to work: each is brought to its declared type, and kept as a
// view sees it. DEFINITION.md section 7 is the law here.
import { createComputed } from '@getforma/core';
import type { Schema, SchemaNode } from '../../../shared/check.js';
import { toBoolean, toNumber, toText } from '../engine/coerce.js';
import { isObject, own } from '../engine/json.js';
import type { ComponentParts } from './parts.js';
import type { Count, RenderContext } from './types.js';

export type Get = () => unknown;

/** What a value is read for. */
export interface Reading {
  readonly context: RenderContext;
  readonly count: Count;
}

/** The instance that a value is shown in. */
export interface Shown {
  readonly context: RenderContext;
  readonly props: object;
}

/** A declared type. */
export interface Kind {
  /**
   * A value in this type, made anew each time its property is read. What has no meaning in it is absent. Data is changed
   * in place, so an object of the data is never handed on: it could not say that something in it changed.
   */
  fit(value: unknown, reading: Reading): unknown;
  /** What a view reads: over the getter of what `fit` gave last, one that wakes its readers only when it shows something else. `way` names the place in the component. */
  show(now: Get, shown: Shown, way: string): Get;
  /** For a child position, the member of the context that draws it. */
  readonly child?: 'child' | 'children';
  /** There are rows in it, which only `RenderContext.rows` keeps alive. */
  readonly rows?: boolean;
  /** It is a list of rows itself: each entry that the agent sent becomes one. */
  readonly list?: boolean;
}

/** A value that is worked out from the others. In a list, for each row. */
export interface Rule {
  /** "" for a value of the component. */
  readonly list: string;
  readonly name: string;
  work(shown: Shown, row?: object): unknown;
}

type Raw = Readonly<Record<string, unknown>>;
type Fields = readonly (readonly [name: string, kind: Kind])[];

/** No list, always the same one. */
const NONE: readonly never[] = /* @__PURE__ */ Object.freeze([]);

/** The list that was there, if the new one holds the same. */
const settled = <T>(before: readonly T[], now: readonly T[]): readonly T[] => (now.length === before.length && now.every((each, index) => each === before[index]) ? before : now);

/** Says in development, once for a component and a setting, that a value is there and was left out. Whoever calls it asks whether this is development too: then nothing of the question is in a page. */
export function misfit(reading: Pick<Reading, 'context'>, path: string, needs: () => string): void {
  const { context } = reading;
  context.report({ code: 'DATA_ERROR', level: 'warning', path: `/${path.replaceAll('.', '/')}`, message: `Component "${context.componentId}": "${path}" needs ${needs()}, and got something else. The component is drawn without it.` });
}
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The places of the literal types that a value may have. What may be bound is a union of them and of the binding. */
export function formsOf(schema: Schema, at: number): number[] {
  const { u, m = {}, e } = schema[at] ?? {};
  if (u !== undefined) return u.flatMap(member => formsOf(schema, member));
  if (!Object.hasOwn(m, '@path')) return [at];
  return [...Object.entries(m).flatMap(([key, member]) => (key.startsWith('@') ? [] : [member])), ...(e === undefined ? [] : [e])];
}

/**
 * Reads the types of one component out of its table. `at` is the place of a type there, or the one word that a value can
 * be. `path` is the name of a setting, with a dot before each field inside it.
 */
export function kindsOf(schema: Schema, { keys = {}, defaults = {} }: ComponentParts<never>, rules: readonly Rule[]): (at: number | string, path: string) => Kind {
  const kindOf = (at: number | string, path: string): Kind => {
    if (typeof at === 'string') return single({ v: [at] }, path);
    const node = schema[formsOf(schema, at)[0] ?? at] ?? {};
    const { i, p } = node;
    const role = schema[at]?.r;
    // A plain list of ids is a list of children too.
    if (role === 'child' || role === 'children') return childKind(role);
    if (i !== undefined) {
      if (schema[i]?.r === 'child') return childKind('children');
      const item = formsOf(schema, i)[0] ?? i;
      const { p: members } = schema[item] ?? {};
      return members === undefined ? listOf(kindOf(i, path), path) : rowsOf(fieldsOf(members, path), path);
    }
    return p === undefined ? single(node, path, schema[at]?.w) : objectOf(fieldsOf(p, path), path);
  };

  const fieldsOf = (members: Readonly<Record<string, number | string>>, path: string): Fields =>
    Object.entries(members).map(([name, at]) => [name, kindOf(at, `${path}.${name}`)]);

  /** One text, number, boolean or word. An address may be marked on it, or around it as `mark`. */
  const single = ({ t, v, x, w }: SchemaNode, path: string, mark = w): Kind => {
    const fallback = own(defaults, path) ?? (t === 'boolean' ? false : undefined);
    const read = (value: unknown, { context, count }: Reading): unknown => {
      if (v !== undefined) return v.find(each => each === value);
      if (t === 'boolean') return toBoolean(value);
      if (t === 'string') {
        // Every row of a template may show the same object, and its text is made once for all of them.
        const text = typeof value === 'object' ? context.text(value) : toText(value);
        count(text.length);
        // A table may hold a choice of words as a pattern.
        return (x?.test(text) ?? true) ? (mark === undefined ? text : context.media(text)) : undefined;
      }
      // Each row may read the same long text, to find that it is no number.
      if (typeof value === 'string') count(value.length);
      const number = toNumber(value);
      return Number.isNaN(number) || (t === 'integer' && !Number.isInteger(number)) ? undefined : number;
    };
    return {
      fit(value, reading) {
        // The fallback here, so that whoever reads a value does not run again when it is sent in so many words.
        if (value === null || value === undefined) return fallback;
        const fitted = read(value, reading);
        if (process.env.NODE_ENV !== 'production' && fitted === undefined) misfit(reading, path, () => mark !== undefined ? 'an address that this page allows' : v !== undefined ? `one of ${v.join(', ')}` : t === 'string' ? 'another text' : t === 'integer' ? 'a whole number' : 'a number');
        return fitted ?? fallback;
      },
      show: now => () => now() ?? fallback,
    };
  };

  /** Plain values, each in the type of the items. */
  const listOf = (item: Kind, path: string): Kind => ({
    fit: (value, reading) => entries(value, reading, path).flatMap(each => (each === null ? [] : item.fit(each, reading) ?? [])),
    show: now => createComputed<readonly unknown[]>((before = NONE) => settled(before, now() as unknown[] | undefined ?? NONE)),
  });

  const objectOf = (fields: Fields, path: string): Kind => ({
    fit(value, reading) {
      if (process.env.NODE_ENV !== 'production' && !isObject(value) && value !== null && value !== undefined) misfit(reading, path, () => 'an object');
      // Without an object its fields have what they have when left out. So none of them changes when only the object comes.
      return fitted(fields, isObject(value) ? value : {}, reading);
    },
    show(now, shown, way) {
      const view = {};
      showFields(view, fields, now as () => Raw | undefined, shown, way);
      return () => view;
    },
    rows: fields.some(([, { rows }]) => rows),
  });

  /**
   * A list of objects, as rows for `createList`. An entry that is no object, has no key or repeats one is left out.
   *
   * Core draws a row once for a key and never looks at the item again. So a row here is a view: each field is a getter
   * of its own, which answers with what the data holds now for that key. A change of one cell writes one text, but it
   * costs a look at every field of every row. FORMA-493 measures a large table whose cells change one message at a time.
   */
  const rowsOf = (members: Fields, path: string): Kind => {
    const key = own(keys, path);
    const named = members.find(([name]) => name === key);
    if (key !== '@index' && named === undefined) throw new Error(`The rows of "${path}" have no key.`);
    const fields = members.filter(each => each !== named);
    const worked = rules.filter(({ list }) => list === path);
    return {
      fit(value, reading) {
        const found = new Map<string, Raw>();
        entries(value, reading, path, true).forEach((row, index) => {
          const id = named === undefined ? String(index) : isObject(row) ? named[1].fit(own(row, named[0]), reading) as string | undefined : undefined;
          if (isObject(row) && id !== undefined && !found.has(id)) found.set(id, fitted(fields, row, reading));
          // A null stands where a row was taken away.
          else if (process.env.NODE_ENV !== 'production' && row !== null && row !== undefined) misfit(reading, path, () => named === undefined ? 'an object in each entry' : `an object in each entry, with a "${named[0]}" that no other one has`);
        });
        return found;
      },
      show(now, shown, way) {
        const current = now as () => ReadonlyMap<string, Raw> | undefined;
        const viewOf = (id: string): object => {
          const view = {};
          // A row that is about to leave keeps what it shows.
          const row = createComputed<Raw | undefined>(before => current()?.get(id) ?? before);
          // Without a key of its own a row has its position, which is no field of the data.
          Object.defineProperty(view, named?.[0] ?? 'key', { value: id, enumerable: named !== undefined });
          showFields(view, fields, row, shown, `${way}/${id}`);
          for (const { name, work } of worked) give(view, name, () => createComputed(() => work(shown, view)), false);
          return view;
        };
        let views = new Map<string, object>();
        return createComputed<readonly object[]>((before = NONE) => {
          views = new Map([...current()?.keys() ?? []].map(id => [id, views.get(id) ?? viewOf(id)]));
          return settled(before, [...views.values()]);
        });
      },
      rows: true,
      list: true,
    };
  };
  return kindOf;
}

/** The view names the component by a member of its own. What it holds is no value for a view. */
const childKind = (child: 'child' | 'children'): Kind => ({ child, fit: value => value, show: (now, { context }, way) => () => context[child](way, now) });

function fitted(fields: Fields, value: Raw, reading: Reading): Raw {
  // Each field is brought to its type, whether the entry has it or not.
  reading.count(0, fields.length);
  return Object.fromEntries(fields.map(([name, kind]) => [name, kind.fit(own(value, name), reading)]));
}

/**
 * The entries of a list. Each is looked at, and counts as a character at least, because every row of a template may read
 * the same long list of numbers. Where each becomes a row of a list in the view, it counts as one of those too.
 */
function entries(value: unknown, reading: Reading, path: string, rows = false): readonly unknown[] {
  if (Array.isArray(value)) {
    reading.count(value.length, value.length, rows ? value.length : 0);
    return value;
  }
  if (process.env.NODE_ENV !== 'production' && value !== null && value !== undefined) misfit(reading, path, () => 'a list');
  return NONE;
}

/** Gives an object a member that is made when it is first read, so a view pays for what it uses. */
function give(target: object, name: string, make: () => Get, enumerable = true): void {
  let get: Get | undefined;
  Object.defineProperty(target, name, { enumerable, get: () => (get ??= make())() });
}

function showFields(view: object, fields: Fields, now: () => Raw | undefined, shown: Shown, way: string): void {
  for (const [name, kind] of fields) give(view, name, () => kind.show(createComputed(() => now()?.[name]), shown, `${way}/${name}`));
}
