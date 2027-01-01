// This file comes to a page with `tool-calls.ts`, later than the page itself, and imports nothing that runs: whatever
// the two shared with the page would be one more file that every page loads at once.
import type { Schema, SchemaNode } from '../../shared/check.js';

/** Whether `value` is an object or a list. */
const isContainer = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** These allow anything. The standard counts `format` among them. */
const NOTES = ['$schema', '$id', '$comment', 'title', 'description', 'default', 'examples', 'format'];

interface Parameters {
  readonly type?: string | readonly string[];
  readonly enum?: unknown;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: unknown;
  readonly items?: unknown;
  readonly pattern?: unknown;
  readonly minItems?: unknown;
  readonly minimum?: unknown;
  readonly maximum?: unknown;
}

/**
 * Writes the `parameters` of a tool as a table for the shared checker, with the whole value at place 0. The table can
 * say a part of JSON Schema: `type`, `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`,
 * `minimum`, `maximum` and `pattern`. Throws for any other keyword, and for a use of these that the table cannot say,
 * so no schema is ever half checked. In one way it is stricter than the standard: a schema that describes properties
 * and names no type asks for an object.
 */
export function readParameters(schema: unknown): Schema {
  const table: object[] = [];
  const add = (value: unknown, path: string): number => {
    const at = table.push({}) - 1;
    // True allows anything, as an empty schema does.
    if (value === true) return at;
    const refuse = (what: string) => { throw new TypeError(`parameters${path}: ${what}`); };
    if (!isContainer(value) || Array.isArray(value)) return refuse('not a schema');
    const {
      properties = {}, required = [], additionalProperties: others, items, pattern, minItems, minimum, maximum,
      type = Object.keys(properties).length > 0 || required.length > 0 || others !== undefined ? 'object' : undefined, enum: allowed, ...rest
    } = value as Parameters;
    for (const keyword of Object.keys(rest)) if (!NOTES.includes(keyword)) refuse(`the keyword ${keyword} cannot be checked`);
    // The checker compares with ===, and an object only by its members.
    if (allowed !== undefined && (!Array.isArray(allowed) || [type].flat().includes('object') || allowed.some(isContainer))) refuse('an enum of objects or lists cannot be checked');
    if ([minItems, minimum, maximum].some(limit => limit !== undefined && typeof limit !== 'number')) refuse('a limit is not a number');

    const other = others === undefined || others === false ? undefined : add(others, `${path}/additionalProperties`);
    // The checker wants the required ones first.
    const names = [...new Set([...required, ...Object.keys(properties)])];
    // An object puts these before its other names, whatever the order they were added in.
    if (names.some(name => /^\d+$/.test(name))) refuse('a property name may not be a number');
    const place = (name: string): number => {
      if (Object.hasOwn(properties, name)) return add(properties[name], `${path}/${name}`);
      // One that is required and not described is one of the others.
      return others === false ? refuse(`${name} is required and not allowed`) : other ?? add(true, path);
    };

    // A keyword says nothing about a value of another type, and the checker would use some of them for one.
    const number = { l: minimum, h: maximum };
    const string = { x: pattern === undefined ? undefined : new RegExp(String(pattern), 'u') };
    const array = { i: items === undefined ? undefined : add(items, `${path}/items`), j: minItems };
    const object = { p: Object.fromEntries(names.map(name => [name, place(name)])), q: new Set(required).size, c: others === false ? 1 : undefined, a: other };
    const ofType: Readonly<Record<string, object>> = { null: {}, boolean: {}, integer: number, number, string, array, object };
    const nodeOf = (each: string): object => (Object.hasOwn(ofType, each) ? { t: each, v: allowed, ...ofType[each] } : refuse(`there is no type ${each}`));
    // Several types are a union of nodes that differ in their type.
    table[at] = Array.isArray(type) ? { u: type.map((each: string) => table.push(nodeOf(each)) - 1) }
      : type === undefined ? { v: allowed, ...number, ...string, ...array } : nodeOf(type as string);
    return at;
  };
  add(schema, '');
  return table as readonly SchemaNode[];
}
