/**
 * How a component and a catalog are declared. A build runs this in Node and a page never loads it: a page imports what
 * `writeCatalog` of `@getforma/a2ui/build` makes from the declaration.
 *
 * A setting is a pair: what it holds, and the sentence a model reads about it. What it holds carries its own JSON
 * Schema, so `defineCatalog` only puts the parts of the document together. Here an error is thrown for what the
 * vocabulary cannot write down. Everything that needs the whole catalog is refused by the generator, which also reads
 * documents that someone else wrote.
 */
export type JsonSchema = { readonly [name: string]: unknown };

/** Where a call stands in the author's file. Each call whose words can be wrong keeps its own. */
export interface Trace { readonly stack?: string }

/** The place the author made `call` from. */
function here(call: (...given: never[]) => unknown): Trace {
  const trace: Trace = {};
  Error.captureStackTrace(trace, call);
  return trace;
}

/** What is wrong with a declaration, in words that say what to do. The message starts with the place, where it is known. */
export class CatalogError extends Error {
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
  /** The documented code of a refusal that has one of its own. A tool tells it apart by this and not by its words. */
  readonly code?: string;

  constructor(message: string, at?: Trace, code?: string) {
    const frame = /^ +at (?:async |.*\()?((?:file:\/\/)?(?:[A-Za-z]:)?[\\/].*):(\d+):(\d+)\)?$/.exec(at?.stack?.split('\n').find(line => /^ +at /.test(line)) ?? '');
    const [, address = '', line, column] = frame ?? [];
    const file = address.startsWith('file://') ? decodeURIComponent(new URL(address).pathname).replace(/^\/(?=[A-Za-z]:)/, '') : address;
    super(frame ? `${file.split(/[\\/]/).at(-1)}:${line}:${column}: ${message}` : message);
    this.name = 'CatalogError';
    if (frame) Object.assign(this, { file, line: Number(line), column: Number(column) });
    if (code !== undefined) this.code = code;
  }
}

/** What a setting holds. `T` is the type of a fixed value and is there for the editor only. */
export interface SettingType<T = unknown> {
  readonly schema: JsonSchema;
  /** The standard's own type for the value when it may be bound. */
  readonly dynamic?: string;
  /** The field that tells the rows apart, for each list of objects inside, by dotted path. "" is the node itself. */
  readonly keys?: { readonly [path: string]: string };
  readonly optional?: true;
  readonly bound?: true;
  /** The shared definitions it refers to. */
  readonly defs?: { readonly [name: string]: JsonSchema };
  readonly raises?: { readonly event: string; readonly context: ActionContext; readonly at: Trace };
  readonly '~'?: T;
}
/** A shared definition has a sentence of its own, so it can stand alone. */
export interface Named<T = unknown> extends SettingType<T> { readonly name: string }
export type Field = readonly [holds: SettingType, sentence: string] | Named;
export type Fields = { readonly [name: string]: Field };
/** What an action tells the agent, by name: the setting whose value it carries, or a value the agent fills in. */
export type ActionContext = { readonly [name: string]: string | Field };

const common = (name: string): JsonSchema => ({ $ref: `common_types.json#/$defs/${name}` });
const list = (names: readonly unknown[]): string => names.join(', ');

export const string: SettingType<string> = { schema: { type: 'string' }, dynamic: 'DynamicString' };
export const number: SettingType<number> = { schema: { type: 'number' }, dynamic: 'DynamicNumber' };
export const integer: SettingType<number> = { schema: { type: 'integer' } };
export const boolean: SettingType<boolean> = { schema: { type: 'boolean' }, dynamic: 'DynamicBoolean' };
export const date: SettingType<string> = { schema: { type: 'string', format: 'date' } };
export const time: SettingType<string> = { schema: { type: 'string', format: 'time' } };
export const dateTime: SettingType<string> = { schema: { type: 'string', format: 'date-time' } };
/** The address of a picture, a sound or a film. The renderer checks it before a view sees it, wherever it stands. */
export const media: SettingType<string> = { schema: { type: 'string', 'x-a2ui-url-context': 'media' }, dynamic: 'DynamicString' };
/** Any value. Only for a `browserOnly` component: nobody can check it, and a model cannot be told its shape. */
export const json: SettingType = { schema: {}, dynamic: 'DynamicValue' };
/** One other component. */
export const child: SettingType<string> = { schema: common('Child') };
/** Other components, listed or made from a list in the data. */
export const children: SettingType<readonly string[]> = { schema: common('ChildList') };

/** One of these words. */
export function choice<const V extends string>(...values: readonly V[]): SettingType<V> {
  if (values.length === 0 || new Set(values).size !== values.length) throw new CatalogError(`choice(${list(values)}): give each value once`, here(choice));
  return { schema: { type: 'string', enum: values } };
}

type Definitions = Readonly<Record<string, JsonSchema>>;
/** The definitions of all parts together. One name has one meaning in a document. */
function together(parts: readonly (Definitions | undefined)[], at: Trace): Definitions {
  const all: Record<string, JsonSchema> = {};
  for (const [name, schema] of parts.flatMap(part => Object.entries(part ?? {}))) {
    if (Object.hasOwn(all, name) && JSON.stringify(all[name]) !== JSON.stringify(schema)) throw new CatalogError(`named("${name}") is used for two different things. Give one of them another name`, at);
    all[name] = schema;
  }
  return all;
}

const nodeOf = (field: Field): SettingType => ('name' in field ? field : field[0]);
/** The schema of a node, through the shared names it goes by. */
function meant({ schema, defs = {} }: SettingType): JsonSchema {
  let found = schema;
  while (typeof found.$ref === 'string' && found.$ref.startsWith('#/$defs/')) found = defs[found.$ref.slice('#/$defs/'.length)] ?? {};
  return found;
}
/** Whoever raises an action names a setting of the component, so an action that stands deeper could never be raised. */
function noAction({ raises }: SettingType, at: Trace): void {
  if (raises) throw new CatalogError('an action is a setting of the component, not of a row, an object or a list. Declare it beside them, and let the pressed row write a bound setting first', at);
}
/** A default is read from the setting or the field that has it. */
function noDefault({ schema }: SettingType, at: Trace): void {
  if (schema.default !== undefined) throw new CatalogError('a default belongs to a setting or a field, not to a shared type or to the items of a list. Give it where the type is used, as in optional(Tone, "plain")', at);
}
interface Recorded { readonly schema: JsonSchema & { readonly properties: Readonly<Record<string, JsonSchema>> }; readonly keys: Readonly<Record<string, string>>; readonly defs: Definitions }
/** The object schema of some fields, and what the nodes inside it know beside their schemas. */
function record(fields: Fields, at: Trace): Recorded {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  const keys: Record<string, string> = {};
  for (const [name, field] of Object.entries(fields)) {
    const holds = nodeOf(field);
    const sentence = 'name' in field ? undefined : field[1] as string | undefined;
    if (!('name' in field) && !sentence?.trim()) throw new CatalogError(`"${name}" has no sentence for the model`, at);
    properties[name] = { ...holds.schema, ...(sentence !== undefined && { description: sentence }) };
    if (!holds.optional) required.push(name);
    for (const [path, key] of Object.entries(holds.keys ?? {})) keys[path === '' ? name : `${name}.${path}`] = key;
  }
  return { schema: { type: 'object', properties, ...(required.length > 0 && { required }) }, keys, defs: together(Object.values(fields).map(field => nodeOf(field).defs), at) };
}

/** An object with these fields and no other. */
export function object(fields: Fields): SettingType<object> {
  return closed(fields, here(object));
}
function closed(fields: Fields, at: Trace): SettingType<object> {
  for (const field of Object.values(fields)) noAction(nodeOf(field), at);
  const { schema, ...inside } = record(fields, at);
  return { schema: { ...schema, additionalProperties: false }, ...inside };
}

/** A list of single values. For a list of objects there is `rows`. */
export function listOf<T>(items: SettingType<T>): SettingType<readonly T[]> {
  const at = here(listOf);
  noAction(items, at);
  noDefault(items, at);
  return { schema: { type: 'array', items: items.schema }, ...(items === string && { dynamic: 'DynamicStringList' }), ...(items.defs && { defs: items.defs }) };
}

type TextFieldOf<F> = { [K in keyof F]: F[K] extends readonly [SettingType<string>, string] ? K : never }[keyof F] & string;
/** A list of objects. `key` is the text field that tells one row from another, or "@index" when rows have none. */
export function rows<const F extends Fields>(key: TextFieldOf<F> | '@index', fields: F): SettingType<readonly object[]> {
  const at = here(rows);
  let described: Fields = fields;
  if (key !== '@index') {
    const own = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (own === undefined || 'name' in own || own[0].schema.type !== 'string' || own[0].optional) throw new CatalogError(`rows: the key "${key}" is not a required text field. There is ${list(Object.keys(fields))}`, at);
    described = { ...fields, [key]: [own[0], own[1] && `${own[1]} No two rows share it.`] };
  }
  const { schema, keys, defs = {} } = closed(described, at);
  return { schema: { type: 'array', items: schema }, keys: { '': key, ...keys }, defs };
}

/** One meaning for several settings: `$defs/<name>` of the document. */
export function named<T>(name: string, holds: SettingType<T>, sentence: string): Named<T> {
  const at = here(named);
  if (!/^[A-Z]\w*$/.test(name)) throw new CatalogError(`named("${name}"): a name is a capital letter, then letters, digits and "_"`, at);
  if (!sentence?.trim()) throw new CatalogError(`"${name}" has no sentence for the model`, at);
  noDefault(holds, at);
  const { dynamic: _, ...rest } = holds;
  return { ...rest, name, schema: { $ref: `#/$defs/${name}` }, defs: together([holds.defs, { [name]: { ...holds.schema, description: sentence } }], at) };
}

const NO_DEFAULT = 'a bound setting takes no default: the data may hold nothing yet. Say in its sentence what is shown then';

/** The agent may write the value, `{"@path"}` for a place in the data, or `{"@call"}` for a function that makes it. */
export function bound<T>(holds: SettingType<T>): SettingType<T> {
  const at = here(bound);
  const { dynamic, schema: literal, ...rest } = holds;
  if (/#\/\$defs\/(Child|ChildList|Action)"/.test(JSON.stringify([literal, holds.defs]))) throw new CatalogError('bound: a child or an action is written in the component, never in the data', at);
  if (literal.default !== undefined) throw new CatalogError(NO_DEFAULT, at);
  const { type, required } = meant(holds);
  if (type === 'object' && required === undefined) throw new CatalogError('bound: an object needs one required field, which tells it from a path or a call', at);
  if (holds.bound) return holds;
  const context = literal['x-a2ui-url-context'];
  const schema = dynamic ? { ...common(dynamic), ...(context !== undefined && { 'x-a2ui-url-context': context }) } : { oneOf: [literal, common('DataBinding'), common('FunctionCall')] };
  return { ...rest, bound: true, schema };
}

/** The agent may leave it out. `fallback` is then what the view gets. */
export function optional<T, const N extends SettingType<T>>(holds: N & SettingType<T>, fallback?: NoInfer<T>): N {
  if (fallback === undefined) return { ...holds, optional: true };
  const at = here(optional);
  if (holds.bound) throw new CatalogError(NO_DEFAULT, at);
  const { enum: values, type } = meant(holds);
  const fits = Array.isArray(values) ? values.includes(fallback) : type === 'integer' ? Number.isInteger(fallback) : typeof fallback === type;
  if (!fits || typeof fallback === 'object') {
    const wanted = Array.isArray(values) ? `not one of ${list(values)}` : typeof type === 'string' && !['object', 'array'].includes(type) ? `not of type ${type}` : 'for a setting that takes none. Only a text, a number, a boolean and a choice do';
    throw new CatalogError(`optional: the default ${JSON.stringify(fallback)} is ${wanted}`, at);
  }
  return { ...holds, optional: true, schema: { ...holds.schema, default: fallback } };
}

/** What a person's gesture tells the agent, under the name `event`. */
export function action(event: string, context: ActionContext = {}): SettingType<never> {
  return { schema: common('Action'), raises: { event, context, at: here(action) } };
}

export type Value = string | number | boolean;
export interface KeyIn<N extends string = string> { readonly keyIn: N; readonly at: Trace }
export interface When<N extends string = string> { readonly when: N; readonly cases: { readonly [value: string]: Value | When<N> }; readonly at: Trace }
export interface Missing<N extends string = string> { readonly missing: N }
export interface InPage<N extends string = string> { readonly inPage: Value | Missing<N>; readonly at: Trace }
/** How a value that is not a setting is worked out from the settings. */
export type Rule<N extends string = string> = KeyIn<N> | When<N | `${string}.${string}`> | InPage<N>;

/** For the rows of a list: is this row's key what the setting holds, or in the list that it holds? */
export function keyIn<const N extends string>(setting: N): KeyIn<N> {
  return { keyIn: setting, at: here(keyIn) };
}
/** One value for each value that the setting can have. */
export function when<const N extends string>(setting: N, cases: { readonly [value: string]: Value | When<N> }): When<N> {
  return { when: setting, cases, at: here(when) };
}
/** A function beside the view works it out. In the server's HTML, and until the page runs, it is `first`. */
export function inPage(first: Value): InPage<never>;
export function inPage<const N extends string>(first: Missing<N>): InPage<N>;
export function inPage(first: Value | Missing): InPage {
  return { inPage: first, at: here(inPage) };
}
/**
 * For `inPage`, in a component with `checks`: while the setting holds nothing, the sentence of the check that asks for it,
 * if that is the one that a page says. It is the function `required`, or the setting's own path, as for a box that must be
 * ticked. Otherwise nothing: what else a check can say is left to the page.
 */
export function missing<const N extends string>(setting: N): Missing<N> {
  return { missing: setting };
}

/** What a component's drawing needs beside the document. Private to the page and its server. */
export interface Drawing {
  /** For each list of objects, the field that tells its rows apart, or "@index". */
  readonly keys?: { readonly [list: string]: string };
  /** What a person changes that is not data, such as the open tab, with its first value. */
  readonly state?: { readonly [name: string]: Value };
  /** `name` for the component, `list.name` for each row of a list. */
  readonly derive?: { readonly [name: string]: Rule };
  /** The file exports a `ComponentImplementation` and not a view. The server leaves its place empty. */
  readonly browserOnly?: true;
  /** Its children stand where HTML takes no block, as in a `button`. A text in them is drawn without headings, lists and paragraphs. */
  readonly phrasing?: true;
}
export interface DeclaredComponent { readonly schema: JsonSchema; readonly drawing: Drawing; readonly defs: Definitions; readonly at: Trace }

/** One component. Its name is its key in `defineCatalog`, and the name of the file that draws it. */
export function defineComponent<const F extends Fields, const S extends { readonly [name: string]: Value } = {}>(declared: {
  /** The sentence a model reads about the component. */
  readonly description: string;
  readonly props: F;
  /** The agent may give it rules to check, and the view then gets `invalid`, `error` and `hint`. */
  readonly checks?: true;
  /** The components it may stand in. `Surface` is the top of the screen. */
  readonly allowedParents?: readonly string[];
  readonly allowedChildren?: readonly string[];
  readonly state?: S;
  readonly derive?: { readonly [name: string]: Rule<NoInfer<(keyof F | keyof S) & string>> };
  readonly browserOnly?: true;
  readonly phrasing?: true;
}): DeclaredComponent {
  const at = here(defineComponent);
  const { description, props, checks, allowedParents, allowedChildren, state, derive, browserOnly, phrasing } = declared;
  const { schema, keys, defs } = record(props, at);
  const contexts: Definitions[] = [];
  const actions = Object.entries(props).flatMap(([name, field]) => {
    const { raises } = nodeOf(field);
    if (raises === undefined) return [];
    const context = Object.entries(raises.context).map(([part, from]) => {
      if (typeof from === 'string') {
        const named = Object.hasOwn(props, from) ? props[from] : undefined;
        if (named === undefined || nodeOf(named).raises) throw new CatalogError(`the context of "${name}" names "${from}", which is not a setting. There is ${list(Object.keys(props))}`, raises.at);
        return [part, { setting: from }];
      }
      noAction(nodeOf(from), raises.at);
      const filled = record({ [part]: from }, raises.at);
      contexts.push(filled.defs);
      return [part, filled.schema.properties[part]];
    });
    return [[name, { event: raises.event, context: Object.fromEntries(context) }]];
  });
  return {
    at,
    defs: together([defs, ...contexts], at),
    drawing: { ...(Object.keys(keys).length > 0 && { keys }), ...(state && { state }), ...(derive && { derive: derive as Drawing['derive'] & {} }), ...(browserOnly && { browserOnly }), ...(phrasing && { phrasing }) },
    schema: {
      type: 'object', description, ...(allowedParents && { allowedParents }), ...(allowedChildren && { allowedChildren }),
      ...(actions.length > 0 && { metadata: { extensions: { dev_getforma_actions: { version: 1, actions: Object.fromEntries(actions) } } } }),
      ...(checks ? { allOf: [common('Checkable'), schema] } : schema),
    },
  };
}

/** A catalog, however it was declared: its document, and what drawing it needs beside that. `writeCatalog` reads it. */
export interface DeclaredCatalog {
  readonly document: JsonSchema;
  readonly drawing: { readonly [component: string]: Drawing };
  /** The components that have no view yet, each with the ticket that brings it. They are checked, and drawn as the fallback. */
  readonly pending: { readonly [component: string]: string };
  /** Where the catalog was declared, and each component. */
  readonly at: { readonly catalog: Trace; readonly components: { readonly [component: string]: Trace } };
}

export function defineCatalog(declared: {
  /** An address that carries the catalog's version. */
  readonly catalogId: string;
  readonly title: string;
  readonly description: string;
  /** What a model should know about this catalog as a whole. */
  readonly instructions?: string;
  readonly components: { readonly [name: string]: DeclaredComponent };
}): DeclaredCatalog {
  const at = here(defineCatalog);
  const { components, ...about } = declared;
  const each = <T>(part: (component: DeclaredComponent, name: string) => T): Record<string, T> => Object.fromEntries(Object.entries(components).map(([name, component]) => [name, part(component, name)]));
  const every = { anyComponent: { oneOf: Object.keys(components).map(name => ({ $ref: `#/components/${name}` })), discriminator: { propertyName: 'component' } }, anyFunction: { not: {} } };
  return {
    at: { catalog: at, components: each(component => component.at) },
    drawing: each(({ drawing }) => drawing),
    pending: {},
    document: {
      $schema: 'https://json-schema.org/draft/2020-12/schema', $id: about.catalogId, protocolVersion: '1.0', ...about,
      components: each(({ schema }, name) => ofType(schema, name)),
      $defs: together([...Object.values(components).map(({ defs }) => defs), every], at),
    },
  };
}
/** Adds the setting `component`, first and required, beside the component's own settings, as in upstream's document. */
function ofType(schema: JsonSchema, name: string): JsonSchema {
  if (Array.isArray(schema.allOf)) return { ...schema, allOf: schema.allOf.map((part: JsonSchema) => (part.properties ? ofType(part, name) : part)) };
  const { properties, required = [] } = schema as { properties?: JsonSchema; required?: readonly string[] };
  return { ...schema, properties: { component: { const: name }, ...properties }, required: ['component', ...required] };
}

/** A catalog whose document someone else wrote. The document is used as it is. `drawing` says what it has no place for. */
export function fromDocument(document: object, drawing: { readonly [component: string]: Drawing }, { pending = {} }: { readonly pending?: { readonly [component: string]: string } } = {}): DeclaredCatalog {
  return { document: document as JsonSchema, drawing, pending, at: { catalog: here(fromDocument), components: {} } };
}
