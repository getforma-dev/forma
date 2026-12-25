/**
 * Checks a JSON value against a table of nodes and reports what it finds.
 * Private source, bundled into each package that uses it.
 *
 * It reports and never decides: whether an unknown property is removed, warned
 * about or refused is the caller's rule. It is safe on a hostile value: it reads
 * own properties only, never follows a prototype key, stops at MAX_DEPTH, and
 * what it reports is bounded, by MAX_ISSUES and MAX_PATHS.
 *
 * The tables are written by `node scripts/agent-ui-codegen/index.mjs`. A page
 * may also build one at run time, for a catalog of its own.
 *
 * Verified by: packages/ag-ui/tests/check.test.ts > "a hostile value"
 */

/** The JSON Schema type names a node can ask for. */
export type JsonType = 'boolean' | 'string' | 'integer' | 'number' | 'array' | 'object';

/**
 * The part a component's setting plays.
 *
 * | Role | The setting |
 * |---|---|
 * | `value` | may be bound: a literal, a `@path` or a `@call` |
 * | `child` | holds the id of one component |
 * | `children` | holds a list of ids, or a template: one component id repeated over a list in the data |
 * | `action` | is an event for the agent or a function to run |
 * | `checks` | holds the check rules |
 */
export type Role = 'value' | 'child' | 'children' | 'action' | 'checks';

/**
 * One node of a table. Every key is optional, and a value must satisfy all that are present.
 *
 * | Key | Meaning |
 * |---|---|
 * | `t` | the JSON type |
 * | `n` | 1: any value but null |
 * | `v` | the allowed values |
 * | `l`, `h` | the lowest and the highest number |
 * | `x` | the pattern a string matches, or the name of every property that `p` does not describe, with no `g` or `y` flag |
 * | `i`, `j` | the node of every array item, and the fewest items |
 * | `p` | the described properties of an object, the required ones first, each with its node or with the one string it must equal |
 * | `q` | how many of the first names in `p` are required |
 * | `o` | names of which at least one must be there |
 * | `c` | 1: a property that `p` does not describe is unknown |
 * | `a` | the node of every property that `p` does not describe |
 * | `d`, `m` | a union chosen by the string property `d`: `m` gives the node for each value |
 * | `m` | without `d`, a union chosen by which one of the properties in `m` is there |
 * | `e` | the node of a union with `m` when nothing in `m` is chosen |
 * | `u` | a union chosen by JSON type: the nodes, each with a different `t` |
 *
 * Two keys are marks the checker does not read. They tell a reader that walks a
 * component's settings what a setting is, without knowing the component.
 *
 * | Mark | Meaning |
 * |---|---|
 * | `r` | the part a setting plays, a `Role` |
 * | `w` | the string is a URL, used in this context |
 *
 * | A table must not | Because |
 * |---|---|
 * | name a property in `p` or `m` with a whole number | those change the order of an object's keys, and `q` counts on it |
 * | name one `__proto__` | an object literal takes it as its prototype |
 * | lead a node back to itself through `m`, `e` or `u` alone | the value would never be read further |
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
  readonly o?: readonly string[];
  readonly c?: 1;
  readonly a?: number;
  readonly d?: string;
  readonly m?: Readonly<Record<string, number>>;
  readonly e?: number;
  readonly u?: readonly number[];
  readonly r?: Role;
  readonly w?: string;
}

/**
 * A table of nodes. A node names another by its position. `T` is the table's name, and for one that
 * starts with another's rows the names of both. No value holds it: it is there for the compiler.
 */
export type Schema<T extends string = string> = readonly SchemaNode[] & { readonly table?: T };

/** A position in the table named `T`. Any number is one, but not a place that names another table. */
export type Place<T extends string = string> = number & { readonly table?: T };

/**
 * What a check found.
 *
 * | Kind | Path points at | Expected |
 * |---|---|---|
 * | `unknown` | a property the object does not describe | |
 * | `missing` | a required property that is absent | nothing, or the names of which one would do |
 * | `type` | a value of the wrong JSON type | the type, or `not null` |
 * | `value` | a value that is not one of the allowed | the allowed values |
 * | `variant` | the property that chooses a union member, holding a value no member has. Or the object, when a property that chooses is not there | the values, or the names, that have one |
 * | `conflict` | an object with more than one of the properties that choose | the names it has |
 * | `minimum`, `maximum` | a number out of range | the bound |
 * | `minItems` | an array that is too short | the fewest items |
 * | `pattern` | a string that does not match, or a property whose name does not | the pattern |
 * | `depth` | a value nested deeper than MAX_DEPTH, which is not read | MAX_DEPTH |
 * | `limit` | the whole value. There is more to report, and reading stopped. Always the last issue | the most issues |
 */
export type IssueKind = 'unknown' | 'missing' | 'type' | 'value' | 'variant' | 'conflict' | 'minimum' | 'maximum' | 'minItems' | 'pattern' | 'depth' | 'limit';

/** One finding: where (a JSON Pointer into the checked value), what, and what was expected there. */
export interface Issue {
  readonly path: string;
  readonly kind: IssueKind;
  readonly expected?: unknown;
}

/** How deep into a value the checker reads. */
export const MAX_DEPTH = 64;

/** How many issues are reported when the caller does not say. More than a message of ordinary size from a newer peer gives. */
export const MAX_ISSUES = 10_000;

/** How many characters the paths of all issues hold together. A path holds names the sender chose, so a count of issues is no bound. */
export const MAX_PATHS = 1_000_000;

/** Sees a value that is read, its node, and the way to it from the whole value. The list of the way changes afterwards: copy it to keep it. */
export type Look = (node: SchemaNode, value: unknown, way: readonly (string | number)[]) => void;

/**
 * Every way `value` differs from the node at `at`. An empty list means it conforms.
 *
 * With more than `most` issues, or longer paths than MAX_PATHS, one last issue of
 * the kind `limit` ends the list, so a caller that passes over some kinds never
 * takes a list that was cut for a whole one.
 *
 * `look` is shown every value that is read, the outer one first, with each node that reads it.
 *
 * Throws a RangeError when the table has no node at a place: a fault of the table, not of the value.
 */
export function check<T extends string>(schema: Schema<T>, at: Place<NoInfer<T>>, value: unknown, most = MAX_ISSUES, look?: Look): Issue[] {
  const issues: Issue[] = [];
  const path: (string | number)[] = [];
  let room = MAX_PATHS;
  let full = false;
  const report = (kind: IssueKind, expected?: unknown, key?: string): void => {
    if (full) return;
    const pointer = (key === undefined ? path : [...path, key]).map(part => '/' + String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('');
    room -= pointer.length;
    full = issues.length >= most || room < 0;
    issues.push(full ? { path: '', kind: 'limit', expected: most } : { path: pointer, kind, expected });
  };
  const inside = (key: string | number, at: number, value: unknown): void => {
    path.push(key);
    if (path.length > MAX_DEPTH) report('depth', MAX_DEPTH);
    else visit(at, value);
    path.pop();
  };
  const visit = (at: number, value: unknown): void => {
    const node = schema[at];
    if (node === undefined) throw new RangeError('no node ' + at);
    look?.(node, value, path);
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const is = (wanted: JsonType | undefined): boolean => wanted === type || (wanted === 'integer' && Number.isInteger(value));

    if (node.u) {
      const member = node.u.find(member => is(schema[member]?.t));
      return member === undefined ? report('type', node.u.map(member => schema[member]?.t)) : visit(member, value);
    }
    if (node.m || node.p || node.c || node.a !== undefined || node.t === 'object') {
      if (type !== 'object') return report('type', 'object');
      const object = value as Record<string, unknown>;
      const has = (name: string): boolean => Object.hasOwn(object, name);
      if (node.m) {
        let chosen: string | undefined;
        if (node.d === undefined) {
          const present = Object.keys(node.m).filter(has);
          if (present.length > 1) return report('conflict', present);
          chosen = present[0];
        } else {
          if (!has(node.d)) return report('missing', undefined, node.d);
          const tag = object[node.d];
          if (typeof tag !== 'string') return report('type', 'string', node.d);
          chosen = tag;
        }
        const member = chosen !== undefined && Object.hasOwn(node.m, chosen) ? node.m[chosen] : node.e;
        return member === undefined ? report('variant', Object.keys(node.m), node.d) : visit(member, value);
      }
      const described = node.p ?? {};
      for (const name of Object.keys(described).slice(0, node.q ?? 0)) {
        if (!has(name)) report('missing', undefined, name);
      }
      if (node.o && !node.o.some(has)) report('missing', node.o, node.o[0]);
      for (const name of Object.keys(object)) {
        if (full) return;
        const known = Object.hasOwn(described, name);
        const child = known ? described[name] : node.a;
        if (!known && node.c) report('unknown', undefined, name);
        else if (!known && node.x && !node.x.test(name)) report('pattern', node.x.source, name);
        else if (typeof child === 'number') inside(name, child, object[name]);
        else if (known && child !== object[name]) report('value', [child], name);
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
      if (node.i !== undefined) for (let index = 0; index < value.length && !full; index++) inside(index, node.i, value[index]);
    }
  };
  visit(at, value);
  return issues;
}
