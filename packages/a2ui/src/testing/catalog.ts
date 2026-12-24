// A catalog from its JSON Schema document, for tests. A page never does this: its tables are made when it is built.
import type { Role, Schema, SchemaNode } from '../../../shared/check.js';
import type { Catalog, ComponentEntry, FunctionEntry } from '../engine/catalog.js';
import { isObject, own } from '../engine/json.js';
import {
  A2UI_SCHEMA, ACCESSIBILITY_ATTRIBUTES, ACTION, CALL_ID, CHECK_RULE, CHECKS, CHILD, CHILD_LIST, COMPONENT_COMMON, DATA_BINDING, DYNAMIC_BOOLEAN,
  DYNAMIC_NUMBER, DYNAMIC_STRING, DYNAMIC_STRING_LIST, DYNAMIC_VALUE, EXTENSIONS, FUNCTION_CALL, INDEX_SYSTEM_FUNCTION,
} from '../generated/schema.js';

/**
 * The common types a catalog may refer to. A component id that a setting holds is a reference to a child.
 * Written out, because importing the module as a whole would put every name of it in the page's bundle too.
 */
const COMMON: Readonly<Record<string, number>> = {
  AccessibilityAttributes: ACCESSIBILITY_ATTRIBUTES, Action: ACTION, CallId: CALL_ID, CheckRule: CHECK_RULE, Child: CHILD, ChildList: CHILD_LIST,
  ComponentCommon: COMPONENT_COMMON, ComponentId: CHILD, DataBinding: DATA_BINDING, DynamicBoolean: DYNAMIC_BOOLEAN, DynamicNumber: DYNAMIC_NUMBER,
  DynamicString: DYNAMIC_STRING, DynamicStringList: DYNAMIC_STRING_LIST, DynamicValue: DYNAMIC_VALUE, Extensions: EXTENSIONS,
  FunctionCall: FUNCTION_CALL, IndexSystemFunction: INDEX_SYSTEM_FUNCTION,
};

/** The one `format` that is a rule, as in the generated tables. */
const URI = /^[A-Za-z][A-Za-z0-9+.\-]*:\S*$/u;

type JsonSchema = Record<string, unknown>;

/** What the parts of an object schema say together. */
interface Shape {
  properties: Record<string, number | string>;
  required: Set<string>;
  closed: boolean;
  rest?: number;
  oneAtLeast?: readonly string[];
}

/** Keywords that say something to a reader or to the engine, and nothing about whether a value conforms. */
const ANNOTATIONS = new Set(['$comment', 'title', 'description', 'default', 'examples', 'deprecated', 'format', 'discriminator', 'metadata',
  'returnType', 'allowedCallers', 'requiresUserActivation', 'allowedParents', 'allowedChildren', 'x-a2ui-url-context', 'x-deprecated-reason']);
const KEYWORDS = new Set(['$ref', 'type', 'const', 'enum', 'pattern', 'minimum', 'maximum', 'items', 'minItems', 'properties', 'required',
  'additionalProperties', 'unevaluatedProperties', 'allOf', 'anyOf', 'oneOf', 'if', 'then', 'else']);

const objects = (value: unknown): JsonSchema[] => (Array.isArray(value) ? value.filter(isObject) : []);
const names = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const isOnly = (schema: JsonSchema, ...keywords: string[]): boolean => Object.keys(schema).every(key => keywords.includes(key) || ANNOTATIONS.has(key));
/** `anyOf: [{required: ["min"]}, {required: ["max"]}]`: at least one of the names. */
const asksForOne = (schema: JsonSchema): boolean => objects(schema.anyOf).length > 0 && objects(schema.anyOf).every(part => isOnly(part, 'required'));
const literal = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');

/**
 * A component without the standard's `catalogId` and `metadata` that early 1.0 catalogs wrote out beside `id`: they are
 * not settings of its own. With another type, or without `id`, they are.
 */
function ownSettings(schema: JsonSchema): JsonSchema {
  const { properties, allOf } = schema;
  const isCommon = (name: string, value: unknown): boolean => isObject(value) && (name === 'catalogId'
    ? value.type === 'string'
    : name === 'metadata' && value.type === 'object' && isObject(value.properties) && Object.keys(value.properties).join() === 'extensions');
  return {
    ...schema,
    ...(isObject(properties) && Object.hasOwn(properties, 'id') && { properties: Object.fromEntries(Object.entries(properties).filter(([name, value]) => !isCommon(name, value))) }),
    ...(Array.isArray(allOf) && { allOf: allOf.map(part => (isObject(part) ? ownSettings(part) : part)) }),
  };
}

/** Compiles the schemas of one document into one table, which starts with the rows of the common types. */
class Tables {
  readonly schema: SchemaNode[] = [...A2UI_SCHEMA];
  private readonly places = new Map<unknown, number>();
  private readonly document: JsonSchema;

  constructor(document: JsonSchema) {
    this.document = document;
  }

  add(node: SchemaNode): number {
    return this.schema.push(node) - 1;
  }

  /** The whole component or call: what the envelope describes, then what the catalog does. The result is closed. */
  envelope(schema: JsonSchema, described: Record<string, number | string>, required: string[]): number {
    const shape: Shape = { properties: {}, required: new Set(required), closed: true };
    this.collect(schema, shape);
    return this.object({ ...shape, properties: { ...shape.properties, ...described } });
  }

  private object({ properties, required, closed, rest, oneAtLeast }: Shape): number {
    const numeric = Object.keys(properties).find(name => /^\d+$/.test(name));
    if (numeric !== undefined) throw new Error(`a property may not be named ${numeric}`);
    const order = [...required, ...Object.keys(properties).filter(name => !required.has(name))];
    return this.add({
      p: Object.fromEntries(order.map(name => [name, own(properties, name) ?? this.add({})])),
      q: required.size,
      ...(oneAtLeast && { o: oneAtLeast }),
      ...(closed && { c: 1 }),
      ...(rest !== undefined && { a: rest }),
    });
  }

  /** The place of a common type, or the schema in this document. A document may name a common type as if it were its own. */
  private target(ref: string): number | JsonSchema {
    const [file, pointer = ''] = ref.split('#');
    const [section, name] = pointer.split('/').slice(1);
    if (section === undefined || name === undefined) throw new Error(`cannot follow ${ref}`);
    const local = file === '' && isObject(this.document[section]) ? own(this.document[section], name) : undefined;
    if (isObject(local)) return local;
    if (name === 'Checkable') return this.add({ p: { '@checks': CHECKS } });
    const place = own(COMMON, name);
    if (section !== '$defs' || place === undefined) throw new Error(`cannot follow ${ref}`);
    return place;
  }

  private collect(schema: JsonSchema, shape: Shape): void {
    this.refuseUnread(schema);
    if (typeof schema.$ref === 'string') {
      const target = this.target(schema.$ref);
      if (typeof target === 'number') this.merge(target, shape);
      else this.collect(target, shape);
    }
    for (const part of objects(schema.allOf)) this.collect(part, shape);
    for (const [name, property] of Object.entries(isObject(schema.properties) ? schema.properties : {})) {
      const value = isObject(property) ? property.const : undefined;
      shape.properties = { ...shape.properties, [name]: typeof value === 'string' ? value : this.place(property) };
    }
    names(schema.required).forEach(name => shape.required.add(name));
    if (schema.additionalProperties === false || schema.unevaluatedProperties === false) shape.closed = true;
    if (isObject(schema.additionalProperties)) shape.rest = this.place(schema.additionalProperties);
    if (asksForOne(schema)) shape.oneAtLeast = objects(schema.anyOf).flatMap(part => names(part.required));
  }

  private merge(place: number, shape: Shape): void {
    const { p, q = 0, c } = this.schema[place] ?? {};
    if (p === undefined) throw new Error('only an object can be a part of an object');
    shape.properties = { ...shape.properties, ...p };
    Object.keys(p).slice(0, q).forEach(name => shape.required.add(name));
    if (c) shape.closed = true;
  }

  /** A rule that this loader passed over would let a wrong value through, so an unknown keyword is an error. */
  private refuseUnread(schema: JsonSchema): void {
    const unread = Object.keys(schema).find(key => !KEYWORDS.has(key) && !ANNOTATIONS.has(key));
    if (unread !== undefined) throw new Error(`the catalog loader does not read "${unread}"`);
  }

  private place(value: unknown): number {
    if (value === true) return this.add({});
    if (!isObject(value)) throw new Error('a schema must be an object or true');
    let place = this.places.get(value);
    if (place === undefined) {
      this.refuseUnread(value);
      // The row is taken first, so that a schema may hold itself.
      this.places.set(value, place = this.add({}));
      const node = this.node(value);
      this.schema[place] = typeof node === 'number' ? this.schema[node] ?? {} : node;
      // An alias keeps the place it stands for, which is how a reference to a common type is recognised.
      if (typeof node === 'number') this.places.set(value, place = node);
    }
    return place;
  }

  private node(schema: JsonSchema): SchemaNode | number {
    const { type, items } = schema;
    if (typeof schema.$ref === 'string') {
      if (!isOnly(schema, '$ref')) throw new Error(`rules beside ${schema.$ref} are not read`);
      const target = this.target(schema.$ref);
      return typeof target === 'number' ? target : this.place(target);
    }
    // A rule on the text of a date is the component's to read, as in the generated tables.
    const parts = objects(schema.allOf).filter(part => !isOnly(part, 'if', 'then', 'else'));
    if (parts.length === 1 && isOnly(schema, 'allOf')) return this.place(parts[0]);
    if ('const' in schema) return { v: [schema.const as string] };
    if (Array.isArray(schema.enum)) return { ...(typeof type === 'string' && { t: type as 'string' }), v: schema.enum as string[] };
    const union = objects(schema.oneOf ?? (asksForOne(schema) ? undefined : schema.anyOf));
    if (union.length > 0) return this.union(union.map(member => this.place(member)));
    if (type === 'object' || parts.length > 0) {
      if (isOnly(schema, 'type')) return { t: 'object' };
      const shape: Shape = { properties: {}, required: new Set(), closed: false };
      this.collect(schema, shape);
      return this.object(shape);
    }
    if (type === 'array') {
      const item = items === undefined ? undefined : this.place(items);
      const min = schema.minItems;
      return { t: 'array', ...(item !== undefined && { i: item }), ...(typeof min === 'number' && { j: min }), ...(item === CHILD && { r: 'children' as const }) };
    }
    if (type === undefined && isOnly(schema)) return {};
    if (type !== 'string' && type !== 'number' && type !== 'integer' && type !== 'boolean') throw new Error(`the catalog loader does not read the type ${JSON.stringify(type)}`);
    return {
      t: type,
      ...(typeof schema.minimum === 'number' && { l: schema.minimum }),
      ...(typeof schema.maximum === 'number' && { h: schema.maximum }),
      ...(schema.format === 'uri' && { x: URI }),
      ...(typeof schema.pattern === 'string' && { x: new RegExp(schema.pattern, 'u') }),
    };
  }

  /**
   * One member for each JSON type. Strings become one pattern, and objects are told apart by a property each must have.
   * A member keeps the part it plays, and the members of a union inside this one play the part of that union. Only
   * `value` belongs to the whole: it says that a binding may stand here.
   */
  private union(members: number[]): SchemaNode {
    const texts: (string | undefined)[] = [];
    const textRoles = new Set<Role | undefined>();
    const byName: Record<string, number> = {};
    const others: number[] = [];
    let rest: number | undefined;
    const add = (member: number, outer?: Role): void => {
      const node = this.schema[member] ?? {};
      const role = node.r === undefined || node.r === 'value' ? outer : node.r;
      if (node.u) return node.u.forEach(place => add(place, role));
      const marked = (place: number): number => (role === undefined || this.schema[place]?.r === role ? place : this.add({ ...this.schema[place], r: role }));
      const type = node.t ?? (node.v ? typeof node.v[0] : 'object');
      if (type === 'string') {
        texts.push(node.v ? `^(?:${node.v.map(value => literal(String(value))).join('|')})$` : node.x?.source);
        textRoles.add(role);
      } else if (type !== 'object') others.push(marked(member));
      else if (node.m && node.d === undefined) {
        for (const [name, place] of Object.entries(node.m)) byName[name] = marked(place);
        if (node.e !== undefined) rest = marked(node.e);
      } else {
        const name = node.d ?? (node.q ? Object.keys(node.p ?? {})[0] : undefined);
        if (name === undefined) rest = marked(member);
        else if (Object.hasOwn(byName, name)) throw new Error(`two members of a union ask for "${name}"`);
        else byName[name] = marked(member);
      }
    };
    members.forEach(member => add(member));
    if (textRoles.size > 1) throw new Error('a union joins the id of a child with another text, and nothing tells the two apart');
    const [textRole] = textRoles;
    if (texts.length > 0) others.unshift(this.add({ t: 'string', ...(textRole !== undefined && { r: textRole }), ...(!texts.includes(undefined) && { x: new RegExp(texts.map(text => `(?:${text})`).join('|'), 'u') }) }));
    if (Object.keys(byName).length > 0) others.push(this.add({ t: 'object', m: byName, ...(rest !== undefined && { e: rest }) }));
    else if (rest !== undefined) others.push(this.add({ ...this.schema[rest], t: 'object' }));
    if (new Set(others.map(place => this.schema[place]?.t)).size !== others.length) throw new Error('two members of a union have one JSON type');
    return { u: others, ...(Object.hasOwn(byName, '@path') && { r: 'value' as const }) };
  }
}

/**
 * The catalog that a JSON Schema document describes: its tables, and no way to draw a component or to run a function.
 * Throws on a rule it cannot turn into a table.
 */
export function catalogFromDocument(document: unknown): Catalog {
  if (!isObject(document) || typeof document.catalogId !== 'string') throw new Error('a catalog document must have a catalogId');
  const { catalogId: id, protocolVersion = '1.0', metadata } = document;
  const tables = new Tables(document);
  const schema: Schema = tables.schema;
  const entries = <T>(section: unknown, entry: (name: string, definition: JsonSchema) => T): Record<string, T> =>
    Object.fromEntries(Object.entries(isObject(section) ? section : {}).map(([name, definition]) => {
      if (!isObject(definition)) throw new Error(`${name} must be a schema`);
      try {
        return [name, entry(name, definition)];
      } catch (error) {
        throw new Error(`${id}, ${name}: ${(error as Error).message}`);
      }
    }));

  const envelope = A2UI_SCHEMA[COMPONENT_COMMON]?.p ?? {};
  return {
    id,
    // Kept as the document gives it: a catalog for another version must be refused by the engine, not here.
    protocolVersion: String(protocolVersion).replace(/^v/, '') as '1.0',
    ...(isObject(metadata) && { metadata }),
    document: () => Promise.resolve(document),
    components: entries(document.components, (name, definition): ComponentEntry => ({
      table: {
        schema,
        at: tables.envelope(ownSettings(definition), { ...envelope, component: name }, ['id', 'component']),
        ...(Array.isArray(definition.allowedParents) && { allowedParents: names(definition.allowedParents) }),
        ...(Array.isArray(definition.allowedChildren) && { allowedChildren: names(definition.allowedChildren) }),
      },
      ...(isObject(definition.metadata) && { metadata: definition.metadata }),
    })),
    functions: entries(document.functions, (name, definition): FunctionEntry => ({
      returnType: (definition.returnType ?? 'any') as FunctionEntry['returnType'],
      table: { schema, at: tables.envelope(definition, { '@call': name, catalogId: CALL_ID }, ['@call']) },
      ...(definition.allowedCallers !== undefined && { allowedCallers: definition.allowedCallers as FunctionEntry['allowedCallers'] }),
      ...(definition.requiresUserActivation === true && { requiresUserActivation: true }),
    })),
  };
}
