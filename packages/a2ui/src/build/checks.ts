/**
 * The model as one table of check nodes, the data the hand-written checkers read
 * (`packages/shared/check.ts`, and `check.rs` in each crate).
 *
 * A node here is neutral: `{ type, nonNull, values, minimum, maximum, pattern,
 * items, minItems, properties: [[name, node]], required, some, closed, rest,
 * tag, variants, otherwise, role, urlContext }`.
 * `properties` lists the required names first and `required` counts them. A
 * property that must equal one string holds that string in place of a node.
 * `variants` is `[[constant, node]]` beside a `tag`, `[[key, node]]` when the
 * property that is there chooses, and `[node]` when the JSON type does.
 * Equal nodes are stored once, and the nodes used most come first so their
 * numbers are short.
 *
 * Verified by: scripts/agent-ui-codegen.test.mjs > "the table holds each shape once and only what the roots reach"
 */

import { createHash } from 'node:crypto';
import type { Role } from '../../../shared/check.ts';
import type { Literal, Model, Property, Type } from './model.ts';

/** A property's place in the table, or the one string it must equal. */
type Held = number | string;
export interface CheckNode {
  type?: string; nonNull?: true; values?: readonly Literal[]; minimum?: number; maximum?: number; pattern?: string;
  items?: number; minItems?: number; properties?: readonly (readonly [name: string, node: Held])[]; required?: number; some?: readonly string[]; closed?: true; rest?: number;
  tag?: string; variants?: readonly (number | readonly [chosen: string, node: number])[]; otherwise?: number; role?: Role; urlContext?: string;
}
/** While the table is built, a definition can be only another name for a node. */
type Slot = CheckNode & { alias?: number };

export interface Marks { readonly roles: Readonly<Record<string, Role>>; readonly bound: string; readonly role: Role }
export interface CheckTable { readonly base: number; readonly named: ReadonlySet<string>; readonly nodes: readonly CheckNode[]; readonly definitions: ReadonlyMap<string, number>; readonly apart?: number }

const CHILDREN = ['items', 'rest', 'otherwise'] as const;

function children(node: CheckNode): number[] {
  const found: (Held | undefined)[] = CHILDREN.map(key => node[key]);
  for (const [, held] of node.properties ?? []) found.push(held);
  for (const variant of node.variants ?? []) found.push(typeof variant === 'number' ? variant : variant[1]);
  return found.filter(child => typeof child === 'number');
}

function withChildren(node: Slot, map: (child: number) => number): Slot {
  const copy = { ...node };
  for (const key of CHILDREN) if (copy[key] !== undefined) copy[key] = map(copy[key]);
  if (copy.properties !== undefined) copy.properties = copy.properties.map(([name, held]) => [name, typeof held === 'number' ? map(held) : held]);
  if (copy.variants !== undefined) copy.variants = copy.variants.map(variant => (typeof variant === 'number' ? map(variant) : [variant[0], map(variant[1])]));
  return copy;
}

/** A short name for a table's rows. Two tables with one name have the same rows in the same places. */
export const tableId = (nodes: readonly CheckNode[]): string => createHash('sha256').update(JSON.stringify(nodes)).digest('hex').slice(0, 8);

/**
 * Build the table for the definitions named in `roots` and everything they reach.
 * Returns `{ nodes, definitions, base, named }`, where `definitions` maps each definition in the table to its node.
 *
 * With `extend`, the roots of another table, the result starts with exactly that
 * table's nodes, so a file can add its own to them. `base` counts those, and `named` holds
 * the definitions that table already names.
 *
 * The roots named in `apart` come last, and `apart` of the result counts them. No row names a
 * root that only chooses among the others, so a file can leave those rows to a second table,
 * which a page that checks each of the others by its own row does not carry.
 *
 * `marks` puts a role on nodes, for a reader that walks a component's settings:
 * `{ roles: { [definition]: role }, bound: definition, role }`, where a union
 * with the `bound` definition as a member gets the second. A text that is an
 * address is marked with what it is used for, wherever it stands.
 */
export function buildChecks(model: Model, roots: readonly string[], { extend = [], marks, apart = [] }: { readonly extend?: readonly string[] | undefined; readonly marks?: Marks | undefined; readonly apart?: readonly string[] | undefined } = {}): CheckTable {
  const nodes: Slot[] = [];
  const slots = new Map<string, number>();
  /** Every place below was given out by `add`, so there is a node at it. */
  const nodeAt = (at: number): Slot => nodes[at] ?? {};

  function ofDefinition(name: string): number {
    const known = slots.get(name);
    if (known !== undefined) return known;
    const type = model.type(name);
    if (type === undefined) throw new Error(`there is no definition ${name}`);
    // The slot is taken before the definition is read, so a definition that contains itself finds it.
    const slot = nodes.push({}) - 1;
    slots.set(name, slot);
    const role = marks?.roles[name];
    // A definition with a role keeps a node of its own, even when it is another name for one without.
    nodes[slot] = role === undefined ? build(type) : { ...build(model.resolve(type)), role };
    return slot;
  }

  const add = (node: Slot): number => nodes.push(node) - 1;
  const of = (type: Type): number => {
    const { alias, ...node } = build(type);
    return alias ?? add(node);
  };
  // The checkers choose a member of a union by JSON type from the member's own type, so it is said even where it shows.
  const typed = (type: Type): number => {
    const node = of(type);
    const { kind } = model.resolve(type);
    if (kind !== 'union' && kind !== 'values') return node;
    if (!model.composed) throw new Error('a union by JSON type has a member that is itself a union or a list of values, which this source does not use');
    // That a member may be bound is said by the union around it. What else it is for stays with the member.
    const { role: _, ...rest } = type.kind === 'ref' ? build(model.resolve(type)) : nodeAt(node);
    const [jsonType, role] = [model.jsonType(type), roleOf(type)];
    return add({ ...(jsonType !== undefined && { type: jsonType }), ...rest, ...(role !== undefined && { role }) });
  };
  /** The part that a type plays by its name, or by the name of what it stands for. */
  const roleOf = (type: Type | undefined): Role | undefined => (type?.kind === 'ref' ? marks?.roles[type.name] ?? roleOf(model.type(type.name)) : undefined);
  const ofProperty = (type: Type): Held => {
    const resolved = model.resolve(type);
    const [only, ...others] = resolved.kind === 'values' ? resolved.values : [];
    return typeof only === 'string' && others.length === 0 ? only : of(type);
  };

  function build(type: Type): Slot {
    switch (type.kind) {
      case 'ref': return type.urlContext === undefined || marks === undefined ? { alias: ofDefinition(type.name) } : { ...build(model.resolve(type)), urlContext: type.urlContext };
      case 'any': return type.nonNull ? { nonNull: true } : {};
      case 'values': return { values: type.values };
      case 'string': return { type: 'string', ...(type.pattern !== undefined && { pattern: type.pattern }), ...(type.urlContext !== undefined && marks !== undefined && { urlContext: type.urlContext }) };
      case 'boolean': return { type: 'boolean' };
      case 'integer':
      case 'number': {
        const node: CheckNode = { type: type.kind };
        if (type.minimum !== undefined) node.minimum = type.minimum;
        if (type.maximum !== undefined) node.maximum = type.maximum;
        return node;
      }
      case 'array': {
        const node: CheckNode = { type: 'array' };
        const items = model.resolve(type.items);
        if (items.kind !== 'any' || items.nonNull) node.items = of(type.items);
        if (type.minItems !== undefined) node.minItems = type.minItems;
        return node;
      }
      case 'object': {
        const all = model.properties(type);
        const ordered: Property[] = [...all.filter(property => property.required), ...all.filter(property => !property.required)];
        if (type.without !== undefined) throw new Error(`no check for an object without ${type.without.join(' and ')}, outside a union by key`);
        const node: CheckNode = { type: 'object' };
        if (ordered.length > 0) node.properties = ordered.map(property => [property.name, ofProperty(property.type)]);
        const required = all.filter(property => property.required).length;
        if (required > 0) node.required = required;
        if (type.some !== undefined) node.some = type.some;
        if (type.closed) node.closed = true;
        if (type.names !== undefined) node.pattern = type.names;
        if (type.rest !== undefined) node.rest = of(type.rest);
        return node;
      }
      case 'union': {
        const bound = marks !== undefined && [type, ...type.variants.map(variant => model.resolve(variant.type))]
          .some(each => each.kind === 'union' && each.variants.some(variant => variant.type.kind === 'ref' && variant.type.name === marks.bound));
        const node: CheckNode = bound ? { role: marks.role } : {};
        if (type.by === 'type') return { variants: type.variants.map(variant => typed(variant.type)), ...node };
        if (type.tag !== undefined) node.tag = type.tag;
        node.variants = type.variants.flatMap(variant => {
          const at = of(variant.type);
          return (variant.tags ?? [variant.key ?? '']).map((chosen): [string, number] => [chosen, at]);
        });
        if (type.otherwise !== undefined) node.otherwise = of(type.otherwise);
        return node;
      }
    }
  }

  const take = (root: string): void => {
    if (model.type(root) === undefined) throw new Error(`the root ${root} is not a definition`);
    ofDefinition(root);
  };
  extend.forEach(take);
  const named = new Set(slots.keys());
  roots.forEach(take);

  // A definition that is only another name for a node points at that node.
  const direct = (index: number): number => {
    for (let hops = 0; hops <= nodes.length; hops++) {
      const { alias } = nodeAt(index);
      if (alias === undefined) return index;
      index = alias;
    }
    throw new Error('a definition is only a reference to itself');
  };

  // Merge equal nodes until none are left: leaves first, then whatever holds them.
  let same = nodes.map((_, index) => direct(index));
  const sameAs = (index: number): number => same[index] ?? index;
  for (;;) {
    const first = new Map<string, number>();
    const next = same.map(index => {
      const key = JSON.stringify(withChildren(nodeAt(index), sameAs));
      const found = first.get(key) ?? index;
      first.set(key, found);
      return found;
    });
    if (next.every((index, at) => index === same[at])) break;
    same = next.map(index => next[index] ?? index);
  }

  // Keep what the roots reach, most used first.
  const reached = (from: readonly string[], without: readonly number[]): number[] => {
    const uses = new Map<number, number>();
    const visit = (index: number): void => {
      const node = sameAs(index);
      if (without.includes(node)) return;
      const before = uses.get(node) ?? 0;
      uses.set(node, before + 1);
      if (before === 0) children(nodeAt(node)).forEach(visit);
    };
    for (const root of from) visit(ofDefinition(root));
    // The map keeps the order in which the nodes were met, and the sort is stable.
    return [...uses].sort(([, a], [, b]) => b - a).map(([node]) => node);
  };
  const base = reached(extend, []);
  const own = reached(roots, base);
  const last = new Set(apart.map(root => sameAs(ofDefinition(root))));
  const ending = own.filter(node => last.has(node));
  if (ending.length !== last.size || own.some(node => children(nodeAt(node)).some(child => last.has(sameAs(child))))) throw new Error('a root that stands apart is not one of this table, or a row names it');
  const sorted = [...base, ...own.filter(node => !last.has(node)), ...ending];
  const number = new Map(sorted.map((node, at) => [node, at]));
  const placeOf = (index: number): number => {
    const at = number.get(sameAs(index));
    if (at === undefined) throw new Error('a row names a row that the roots do not reach');
    return at;
  };
  return {
    base: base.length,
    apart: last.size,
    named,
    nodes: sorted.map(node => withChildren(nodeAt(node), placeOf)),
    definitions: new Map([...slots].filter(([, slot]) => number.has(sameAs(slot))).map(([name, slot]) => [name, placeOf(slot)])),
  };
}
