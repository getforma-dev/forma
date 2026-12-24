/**
 * Checks a JSON value against a table of nodes and reports what it finds.
 * Private source, bundled into each package that uses it.
 *
 * It reports and never decides: whether an unknown property is removed, warned
 * about or refused is the caller's rule. It is safe on a hostile value: it reads
 * own properties only, never follows a prototype key, and stops at MAX_DEPTH.
 *
 * The tables are written by `node scripts/agent-ui-codegen/index.mjs`. A page
 * may also build one at run time, for a catalog of its own.
 *
 * Verified by: packages/ag-ui/tests/check.test.ts > "a hostile value"
 */

/** The JSON Schema type names a node can ask for. */
export type JsonType = 'boolean' | 'string' | 'integer' | 'number' | 'array' | 'object';

/**
 * One node of a table. Every key is optional, and a value must satisfy all that are present.
 *
 * | Key | Meaning |
 * |---|---|
 * | `t` | the JSON type |
 * | `n` | 1: any value but null |
 * | `v` | the allowed values |
 * | `l`, `h` | the lowest and the highest number |
 * | `x` | the pattern a string matches, with no `g` or `y` flag |
 * | `i`, `j` | the node of every array item, and the fewest items |
 * | `p` | the described properties of an object, the required ones first, each with its node or with the one string it must equal |
 * | `q` | how many of the first names in `p` are required |
 * | `c` | 1: a property that `p` does not describe is unknown |
 * | `d`, `m` | a union chosen by the string property `d`: `m` gives the node for each value |
 * | `u` | a union chosen by JSON type: the nodes, each with a different `t` |
 *
 * A name in `p` or `m` must not be a whole number, because those change the order of an object's keys.
 */
export interface SchemaNode {
  readonly t?: JsonType;
  readonly n?: 1;
  readonly v?: readonly (string | number | boolean)[];
  readonly l?: number;
  readonly h?: number;
  readonly x?: RegExp;
  readonly i?: number;
  readonly j?: number;
  readonly p?: Readonly<Record<string, number | string>>;
  readonly q?: number;
  readonly c?: 1;
  readonly d?: string;
  readonly m?: Readonly<Record<string, number>>;
  readonly u?: readonly number[];
}

/** A table of nodes. A node names another by its position. */
export type Schema = readonly SchemaNode[];

/**
 * What a check found.
 *
 * | Kind | Path points at | Expected |
 * |---|---|---|
 * | `unknown` | a property the object does not describe | |
 * | `missing` | a required property that is absent | |
 * | `type` | a value of the wrong JSON type | the type, or `not null` |
 * | `value` | a value that is not one of the allowed | the allowed values |
 * | `variant` | the property that chooses a union member, holding a value no member has | the values that have one |
 * | `minimum`, `maximum` | a number out of range | the bound |
 * | `minItems` | an array that is too short | the fewest items |
 * | `pattern` | a string that does not match | the pattern |
 * | `depth` | a value nested deeper than MAX_DEPTH, which is not read | MAX_DEPTH |
 */
export type IssueKind = 'unknown' | 'missing' | 'type' | 'value' | 'variant' | 'minimum' | 'maximum' | 'minItems' | 'pattern' | 'depth';

/** One finding: where (a JSON Pointer into the checked value), what, and what was expected there. */
export interface Issue {
  readonly path: string;
  readonly kind: IssueKind;
  readonly expected?: unknown;
}

/** How deep into a value the checker reads. */
export const MAX_DEPTH = 64;

/** Every way `value` differs from the node at `at`. An empty list means it conforms. */
export function check(schema: Schema, at: number, value: unknown): Issue[] {
  const issues: Issue[] = [];
  const path: (string | number)[] = [];
  const report = (kind: IssueKind, expected?: unknown, key?: string): void => {
    issues.push({
      path: (key === undefined ? path : [...path, key]).map(part => '/' + String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join(''),
      kind,
      expected,
    });
  };
  const inside = (key: string | number, at: number, value: unknown): void => {
    path.push(key);
    if (path.length > MAX_DEPTH) report('depth', MAX_DEPTH);
    else visit(at, value);
    path.pop();
  };
  const visit = (at: number, value: unknown): void => {
    const node = schema[at];
    if (node === undefined) return;
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const is = (wanted: JsonType | undefined): boolean => wanted === type || (wanted === 'integer' && Number.isInteger(value));

    if (node.u) {
      const member = node.u.find(member => is(schema[member]?.t));
      return member === undefined ? report('type', node.u.map(member => schema[member]?.t)) : visit(member, value);
    }
    if (node.d !== undefined || node.p || node.c) {
      if (type !== 'object') return report('type', 'object');
      const object = value as Record<string, unknown>;
      if (node.d !== undefined) {
        const members = node.m ?? {};
        if (!Object.hasOwn(object, node.d)) return report('missing', undefined, node.d);
        const tag = object[node.d];
        if (typeof tag !== 'string') return report('type', 'string', node.d);
        const member = Object.hasOwn(members, tag) ? members[tag] : undefined;
        return member === undefined ? report('variant', Object.keys(members), node.d) : visit(member, value);
      }
      const described = node.p ?? {};
      for (const name of Object.keys(described).slice(0, node.q ?? 0)) {
        if (!Object.hasOwn(object, name)) report('missing', undefined, name);
      }
      for (const name of Object.keys(object)) {
        const child = Object.hasOwn(described, name) ? described[name] : undefined;
        if (typeof child === 'number') inside(name, child, object[name]);
        else if (child === undefined) node.c && report('unknown', undefined, name);
        else if (child !== object[name]) report('value', [child], name);
      }
      return;
    }
    if (node.t && !is(node.t)) return report('type', node.t);
    if (node.n && value === null) return report('type', 'not null');
    if (node.v && !node.v.includes(value as string)) return report('value', node.v);
    if (typeof value === 'number') {
      if (node.l !== undefined && value < node.l) report('minimum', node.l);
      if (node.h !== undefined && value > node.h) report('maximum', node.h);
    }
    if (typeof value === 'string' && node.x && !node.x.test(value)) report('pattern', node.x.source);
    if (Array.isArray(value)) {
      if (node.j !== undefined && value.length < node.j) report('minItems', node.j);
      if (node.i !== undefined) for (let index = 0; index < value.length; index++) inside(index, node.i, value[index]);
    }
  };
  visit(at, value);
  return issues;
}
