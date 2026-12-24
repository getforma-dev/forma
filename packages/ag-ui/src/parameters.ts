import type { Schema, SchemaNode } from '../../shared/check.js';

/** The keywords that the table of the shared checker has under another name. */
const RENAMED: Readonly<Record<string, string>> = { enum: 'v', minimum: 'l', maximum: 'h', minItems: 'j' };
/** These allow anything. The standard counts `format` among them. */
const NOTES = ['$schema', '$id', '$comment', 'title', 'description', 'default', 'examples', 'format'];

interface Parameters extends Readonly<Record<string, unknown>> {
  readonly type?: string | readonly string[];
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
}

/**
 * Writes the `parameters` of a tool as a table for the shared checker, with the whole value at place 0. The table can
 * say a part of JSON Schema: `type`, `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`,
 * `minimum`, `maximum` and `pattern`. Throws for any other keyword, so no schema is ever half checked.
 */
export function readParameters(schema: unknown): Schema {
  const table: Record<string, unknown>[] = [];
  const add = (value: unknown, path: string): number => {
    const node: Record<string, unknown> = {};
    const at = table.push(node) - 1;
    // True allows anything, as an empty schema does.
    if (value === true) return at;
    const refuse = (what: string) => { throw new TypeError(`parameters${path}: ${what}`); };
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return refuse('not a schema');
    const { type, properties, required = [], ...rest } = value as Parameters;
    if (properties || required.length > 0) {
      // The checker wants the required ones first. One that is not described may hold anything.
      const names = [...new Set([...required, ...Object.keys(properties ?? {})])];
      // An object puts these before its other names, whatever the order they were added in.
      if (names.some(name => /^\d+$/.test(name))) refuse('a property name may not be a number');
      node.p = Object.fromEntries(names.map(name => [name, add(properties && Object.hasOwn(properties, name) ? properties[name] : true, `${path}/${name}`)]));
      node.q = new Set(required).size;
    }
    for (const [keyword, setting] of Object.entries(rest)) {
      const renamed = RENAMED[keyword];
      if (renamed) node[renamed] = setting;
      else if (keyword === 'pattern') node.x = new RegExp(String(setting), 'u');
      else if (keyword === 'items') node.i = add(setting, `${path}/items`);
      else if (keyword === 'additionalProperties') {
        if (setting === false) node.c = 1;
        else node.a = add(setting, `${path}/additionalProperties`);
      } else if (!NOTES.includes(keyword)) refuse(`the keyword ${keyword} cannot be checked`);
    }
    // Several types are a union of nodes that differ in their type.
    if (Array.isArray(type)) table[at] = { u: type.map((each: string) => table.push(each === 'null' ? { t: each } : { ...node, t: each }) - 1) };
    else if (type !== undefined) node.t = type;
    return at;
  };
  add(schema, '');
  return table as readonly SchemaNode[];
}
