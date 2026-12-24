// The adapter between the kernel and a compiled component. Such a component holds markup and bindings and no guard, so
// each property is handed over under its own name, resolved, and always in the type that its catalog declares. FORMA-488
// builds the definition API on this.
import { createComputed } from '@getforma/core';
import type { Schema, SchemaNode } from '../../../shared/check.js';
import type { ComponentTable } from '../engine/catalog.js';
import { toBoolean, toText } from '../engine/coerce.js';
import { newBudget } from '../engine/dynamic.js';
import { spend } from '../engine/functions.js';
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

/** Hears the length of each text that is handed on, and throws when it has been too much. */
type Count = (characters: number) => void;

/** What one reading of a property may make: as much as the functions of one evaluation. A list may name one large object in each of its rows. */
function newCount(): Count {
  const budget = newBudget();
  return characters => spend(budget, 'input', characters);
}

/** The text of a value. What is not there stays absent. */
function textOf(value: unknown, count: Count): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = toText(value);
  count(text.length);
  return text;
}

/** A value in the declared type. One that has no meaning there is absent, and an absent text that must be there is empty. */
function fit({ literal: { t, v, x } = {}, required }: Setting, value: unknown, count: Count): unknown {
  if (v !== undefined) return v.includes(value as string) ? value : undefined;
  if (t === 'string') {
    const text = textOf(value, count) ?? (required ? '' : undefined);
    // A table may hold a choice of words as a pattern.
    return text === undefined || x === undefined || x.test(text) ? text : undefined;
  }
  if (t === 'boolean') return toBoolean(value);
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
        return (getters[index] ??= context.prop(name, value => fit(setting, value, newCount())))();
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
 *
 * A change of one cell writes one text, but it costs a look at every field of every row. FORMA-493
 * measures a large table whose cells change one message at a time.
 */
function rowsOf(context: RenderContext, name: string, fields: readonly Setting[], key: string | undefined): () => readonly object[] {
  // A child position in a row comes with the first component that has one.
  const shown = fields.filter(({ role }) => role !== 'child');
  const data = context.prop(name, value => {
    const rows = new Map<string, Row>();
    const count = newCount();
    if (Array.isArray(value)) value.forEach((row: unknown, index) => {
      const id = !isObject(row) ? undefined : key === undefined ? String(index) : textOf(own(row, key), count);
      if (id !== undefined && !rows.has(id)) rows.set(id, Object.fromEntries(shown.map(field => [field.name, fit(field, own(row as Row, field.name), count)])));
    });
    return rows;
  });
  const view = (id: string): object => {
    const row = {};
    for (const { name } of shown) {
      let getter: (() => unknown) | undefined;
      // A row that is about to leave keeps what it shows.
      const read = (before: unknown): unknown => {
        const now = data()?.get(id);
        return now === undefined ? before : now[name];
      };
      Object.defineProperty(row, name, name === key ? { value: id } : { get: () => (getter ??= createComputed(read))() });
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
  return context.rows(current);
}
