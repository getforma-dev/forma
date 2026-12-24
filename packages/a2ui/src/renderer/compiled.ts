// The adapter between the kernel and a compiled component. Such a component holds markup and bindings and no guard, so
// each property is handed over under its own name, resolved, and always in the type that its catalog declares. FORMA-488
// builds the definition API on this.
import { createComputed, createEffect, createSignal, on, runWithOwner } from '@getforma/core';
import type { Schema, SchemaNode } from '../../../shared/check.js';
import type { ComponentTable } from '../engine/catalog.js';
import { isObject, own } from '../engine/json.js';
import { dress } from './element.js';
import type { ComponentImplementation, RenderContext } from './types.js';

/** A compiled component and what it is drawn with. */
export interface CompiledParts {
  /** Its props are the component's properties by name. A child position is typed as text: the compiler has no type for one. */
  readonly draw: (props: never) => unknown;
  /** For each property that is a list of objects, the field that tells its rows apart. Without one it is the position. */
  readonly keys?: Readonly<Record<string, string>>;
  /** The property that holds the action of a press on the component. */
  readonly press?: string;
}

/** What a component's table says about one of its properties, or about one field of a list's rows. */
interface Setting {
  readonly name: string;
  readonly role: SchemaNode['r'];
  /** What it may literally hold. Undefined when that is more than one type, which is the component's own to tell apart. */
  readonly literal: SchemaNode | undefined;
  readonly required: boolean;
}

function settingsAt(schema: Schema, at: number): Setting[] {
  const { p = {}, q = 0 } = schema[at] ?? {};
  return Object.entries(p).flatMap(([name, place], index) => {
    const node = typeof place === 'number' ? schema[place] : undefined;
    if (node === undefined) return [];
    // A setting that may be bound is a union of its literal types and of the binding.
    const literals = node.u?.filter(member => !own(schema[member]?.m ?? {}, '@path')) ?? [place as number];
    return [{ name, role: node.r, literal: literals.length === 1 ? schema[literals[0] as number] : undefined, required: index < q }];
  });
}

/** The standard's text for any value ("Type Coercion Standards"). What is not there stays absent. */
const text = (value: unknown): string | undefined =>
  value === null || value === undefined ? undefined : typeof value === 'object' ? JSON.stringify(value) : String(value);

/** The standard's truth of any value. An object is true only as the result of a check. */
const truth = (value: unknown): boolean =>
  typeof value === 'string' ? value.toLowerCase() === 'true' : typeof value === 'number' ? value !== 0 : value === true || (isObject(value) && value.valid === true);

/** A value in the declared type. One that has no meaning there is absent, and an absent text that must be there is empty. */
function fit({ literal: { t, v, x } = {}, required }: Setting, value: unknown): unknown {
  if (v !== undefined) return v.includes(value as string) ? value : undefined;
  if (t === 'string') {
    const written = text(value) ?? (required ? '' : undefined);
    // A table may hold a choice of words as a pattern.
    return written === undefined || x === undefined || x.test(written) ? written : undefined;
  }
  if (t === 'boolean') return truth(value);
  if (t === 'number' || t === 'integer') return typeof value === 'number' ? value : undefined;
  if (t === 'array') return Array.isArray(value) ? value : [];
  return value;
}

/** The state behind the props of one instance, under a name that no property can have. */
const STATE = Symbol('state');
interface Props {
  readonly [STATE]: { readonly context: RenderContext; readonly getters: (() => unknown)[] };
}

/** A compiled component as the kernel draws it. */
export function compiled({ draw, keys = {}, press }: CompiledParts, { schema, at }: ComponentTable): ComponentImplementation {
  const props = {};
  const tables: { index: number; name: string; fields: Setting[] }[] = [];
  for (const [index, setting] of settingsAt(schema, at).entries()) {
    const { name, role, literal } = setting;
    if (role === 'action' || role === 'checks') continue;
    if (literal?.t === 'array' && schema[literal.i ?? -1]?.p) tables.push({ index, name, fields: settingsAt(schema, literal.i as number) });
    Object.defineProperty(props, name, {
      get(this: Props) {
        const { context, getters } = this[STATE];
        if (role === 'child' || role === 'children') return context[role](name);
        return (getters[index] ??= context.prop(name, value => fit(setting, value)))();
      },
    });
  }
  return {
    render(context) {
      const getters: (() => unknown)[] = [];
      for (const { index, name, fields } of tables) getters[index] = rowsOf(context, name, fields, own(keys, name));
      const element = draw(Object.assign(Object.create(props) as object, { [STATE]: { context, getters } }) as never);
      return press === undefined ? element : dress(element, { onClick: context.action(press) });
    },
  };
}

type Row = Readonly<Record<string, unknown>>;

/**
 * A list of objects, as rows for `createList`. What is not a list has no rows. An entry that is no object, has no key or
 * repeats one is left out.
 *
 * Core draws a row once for a key and never looks at the item again. So a row here is a view: each field is a getter of
 * its own, which answers with what the data holds now for that key and wakes nobody while that is the same.
 */
function rowsOf(context: RenderContext, name: string, fields: readonly Setting[], key: string | undefined): () => readonly object[] {
  const data = context.prop(name, value => {
    const rows = new Map<string, Row>();
    if (Array.isArray(value)) value.forEach((row: unknown, index) => {
      const id = !isObject(row) ? undefined : key === undefined ? String(index) : text(own(row, key));
      if (id !== undefined && !rows.has(id)) rows.set(id, row as Row);
    });
    return rows;
  });
  const view = (id: string): object => {
    const row = {};
    for (const field of fields) {
      // A child position in a row comes with the first component that has one.
      if (field.role === 'child') continue;
      let getter: (() => unknown) | undefined;
      // A row that is about to leave keeps what it shows.
      const read = (before: unknown): unknown => {
        const now = data()?.get(id);
        return now === undefined ? before : fit(field, own(now, field.name));
      };
      Object.defineProperty(row, field.name, field.name === key ? { value: id } : { get: () => (getter ??= createComputed(read))() });
    }
    return row;
  };

  let views = new Map<string, object>();
  const current = createComputed<readonly object[]>((before = []) => {
    views = new Map([...data()?.keys() ?? []].map(id => [id, views.get(id) ?? view(id)]));
    const now = [...views.values()];
    // The rows are the same: only what is in them may have changed.
    return now.length === before.length && now.every((row, index) => row === before[index]) ? before : now;
  });
  return unowned(current);
}

/**
 * The same getter, for a list to read. Core gives a row that it makes later to whoever caused the change, and that owner
 * takes it down when it runs the next time. A page may well send its messages from an effect, so here nobody owns a
 * change, and a row belongs to its list alone.
 */
function unowned<T>(source: () => T): () => T {
  const [value, setValue] = createSignal(source());
  createEffect(on(source, now => { runWithOwner(null, () => setValue(() => now)); }, { defer: true }));
  return value;
}
