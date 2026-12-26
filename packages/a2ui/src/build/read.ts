/**
 * A declared catalog as one model: what the emitters write from. Everything a declaration can get wrong that its own
 * words could not show is refused here, at the call that was wrong. DEFINITION.md section 10 lists the messages.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CatalogError, type DeclaredCatalog, type Drawing, type JsonSchema, type Trace } from '../define.ts';
import { evaluate, isAbsent, names, ruleData, type Given, type GivenField, type RowsOf, type Source, type Worked } from './derive.ts';
import { firstSentence, readModel, SchemaError, type Literal, type Model, type ObjectType, type Property, type RawSchema, type Type } from './model.ts';
import { ANNOTATIONS, BASIC_COMPONENTS, CATALOG_FILE, COMPONENTS_SECTION, DOCUMENTS, FORMATS, NAMES, STANDS } from './standard.ts';
import { IDENTIFIER, WHOLE_NUMBER } from './typescript.ts';

export interface Setting extends GivenField {
  /** A handler may write it. */
  readonly bound: boolean;
  /** The setting whose object form holds it: an icon's `svgPath` is inside `name`. */
  readonly inside?: string;
}
export interface Derived extends Worked { readonly target: string; /** The list whose rows have it. */ readonly list?: string; readonly name: string; /** Of an `inPage` value. */ readonly first?: string | number | boolean }
export interface ReadComponent {
  readonly name: string; readonly doc: string | undefined;
  readonly settings: readonly Setting[]; readonly derived: readonly Derived[]; readonly state: NonNullable<Drawing['state']>;
  readonly checks: boolean; readonly browserOnly: boolean; readonly pending: boolean;
  /** Its children stand where HTML takes no block. */
  readonly phrasing: boolean;
  /** What the view file exports beside the view. */
  readonly exports: { readonly on: boolean; readonly derive: boolean };
  readonly keys: NonNullable<Drawing['keys']>;
  /** The notes as data, for the server. */
  readonly drawing: JsonSchema;
  readonly allowedParents?: readonly string[] | undefined; readonly allowedChildren?: readonly string[] | undefined;
}
export interface ReadCatalog { readonly id: string; readonly document: CatalogDocument; readonly model: Model; readonly components: readonly ReadComponent[] }
export type CatalogDocument = RawSchema & { readonly catalogId: string; readonly components: Readonly<Record<string, RawSchema>>; readonly functions?: Readonly<Record<string, RawSchema>> };

/** What every view is given, and what a view with checks is given too. */
export const EVERY = { domId: 'string' } as const;
export const CHECKED = { invalid: 'boolean', error: 'string', hint: 'string' } as const;
const RESERVED = ['id', 'component', ...Object.keys(EVERY)];
/** What `types.ts` writes or uses beside the shared types: some for each component, and some once. */
const WRITTEN = ['Props', 'Handlers', 'Derive'];
const USED = ['Handlers', 'PageLocale', 'Record', 'NonNullable'];

const isObject = (value: unknown): value is JsonSchema => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = <T>(record: Readonly<Record<string, T>>, name: string): T | undefined => (Object.hasOwn(record, name) ? record[name] : undefined);

/**
 * Reads one catalog. The views are looked for in `folder`. `model` is the document as a model, for a caller that has
 * read it with more of the standard's documents than a catalog needs.
 */
export function readCatalog(declared: DeclaredCatalog, folder: string, model?: Model): ReadCatalog {
  const { drawing, pending, at } = declared;
  const refuse = (message: string, component?: string): never => { throw new CatalogError(message, component === undefined ? at.catalog : own(at.components, component) ?? at.catalog); };
  const document = declared.document as CatalogDocument;
  if (typeof document.catalogId !== 'string' || document.catalogId.trim() === '' || !isObject(document.components)) refuse('the document is not a catalog: it needs a "catalogId" and "components"');

  const all = Object.keys(document.components);
  for (const name of all) {
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name) || name === 'Surface') refuse(`"${name}" cannot be the name of a component. It is also the name of a file and of a function in it: a capital letter, then letters and digits, and not "Surface"`, name);
  }
  for (const [notes, what] of [[drawing, 'the drawing notes'], [pending, 'pending']] as const) {
    for (const name of Object.keys(notes)) if (!all.includes(name)) refuse(`"${name}" in ${what} is not a component of this catalog. There is ${names(all)}`);
  }
  for (const [name, schema] of Object.entries(document.$defs ?? {})) {
    if (!IDENTIFIER.test(name) || USED.includes(name) || WRITTEN.some(suffix => name.endsWith(suffix) && all.includes(name.slice(0, -suffix.length)))) refuse(`"${name}" cannot be the name of a shared type: the generated types could not have it beside their own. Choose another`);
    if (isObject(schema) && schema.default !== undefined) refuse(`the shared type "${name}" has a default, which nobody reads there. Give it where the type is used, beside the "$ref"`);
  }
  const placeable = new Set(['Surface', ...BASIC_COMPONENTS, ...all]);
  for (const name of all) for (const limit of ['allowedParents', 'allowedChildren'] as const) {
    for (const other of limitOf(document.components[name], limit) ?? []) if (!placeable.has(other)) refuse(`${name}: ${limit} names "${other}", which is not a component of this catalog or of the Basic Catalog`, name);
  }
  const views = viewsIn(folder);
  try {
    const read = model ?? modelOf(document);
    for (const { file, section, key, type } of read.definitions) {
      if (file !== CATALOG_FILE) continue;
      const component = section === 'components' ? key : undefined;
      checkFields(read, type, message => refuse(component === undefined ? message : `${component}: ${message}`, component));
    }
    return {
      id: document.catalogId, document, model: read,
      components: all.map(name => readComponent(name, document.components[name] ?? {}, drawing[name] ?? {}, read, own(at.components, name) ?? at.catalog, views, own(pending, name))),
    };
  } catch (error) {
    if (!(error instanceof SchemaError)) throw error;
    return refuse(error.message, /#\/components\/([^/]+)/.exec(error.pointer)?.[1]);
  }
}

const limitOf = (schema: RawSchema | undefined, limit: 'allowedParents' | 'allowedChildren'): readonly string[] | undefined => schema?.[limit] as readonly string[] | undefined;

/** An application's document, read as the Basic Catalog's is. */
function modelOf(document: CatalogDocument): Model {
  const { functions = {}, $defs = {}, ...rest } = document;
  if (Object.keys(functions).length > 0) throw new SchemaError(`${CATALOG_FILE}#/functions`, 'a generated catalog has no functions of its own yet. Leave them out, and use those of the Basic Catalog');
  const { anyComponent: _, anyFunction: __, ...shared } = $defs;
  return readModel([...DOCUMENTS, { file: CATALOG_FILE, schema: { ...rest, $defs: shared }, sections: { components: COMPONENTS_SECTION }, stands: STANDS }], { composed: true, annotations: ANNOTATIONS, formats: FORMATS, names: NAMES });
}

/** Names and defaults that the files could not hold, or would tell in two ways, wherever they stand in a type. */
function checkFields(model: Model, type: Type, refuse: (message: string) => never): void {
  const nameable = (name: string): void => {
    if (name === '__proto__' || WHOLE_NUMBER.test(name)) refuse(`"${name}" cannot be the name of a setting or a field: such a key has a meaning of its own in JavaScript. Choose another`);
  };
  const visit = (each: Type): void => checkFields(model, each, refuse);
  if (type.kind === 'array') visit(type.items);
  if (type.kind === 'union') {
    for (const { tags = [], type: member } of type.variants) { tags.forEach(nameable); visit(member); }
    if (type.otherwise) visit(type.otherwise);
  }
  if (type.kind !== 'object') return;
  if (type.rest) visit(type.rest);
  for (const { name, type: held, default: fallback } of type.properties) {
    nameable(name);
    if (fallback !== undefined && formsOf(model, held).some(isBinding)) refuse(`"${name}" can be bound, and a bound setting takes no default: the data may hold nothing yet. Say in its sentence what is shown then`);
    if (fallback !== undefined && !fits(model, held, fallback)) refuse(`the default ${JSON.stringify(fallback)} of "${name}" is not a value that it takes`);
    visit(held);
  }
}

/** Can a view get this value for a setting of this type? A list may be empty, which is what a view gets without being told. */
function fits(model: Model, type: Type, value: unknown): boolean {
  if (type.kind === 'ref') return type.name !== 'Child' && fits(model, model.type(type.name) ?? model.resolve(type), value);
  switch (type.kind) {
    case 'values': return type.values.some(each => each === value);
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string' && (type.pattern === undefined || new RegExp(type.pattern, 'u').test(value));
    case 'integer': case 'number': return typeof value === 'number' && (type.kind === 'number' || Number.isInteger(value)) && value >= (type.minimum ?? -Infinity) && value <= (type.maximum ?? Infinity);
    case 'array': return Array.isArray(value) && value.length === 0 && !type.minItems;
    case 'union': return type.variants.some(variant => fits(model, variant.type, value));
    default: return false;
  }
}

type Views = (component: string) => { readonly file: string; /** Another file that an import of the view may find instead. */ readonly twin: string | undefined; exports(name: string): boolean } | undefined;
/** The files beside the declaration. Names are compared as they are written, also where the file system does not. */
function viewsIn(folder: string): Views {
  const files = readdirSync(folder);
  return component => {
    const file = [`${component}.tsx`, `${component}.ts`].find(name => files.includes(name));
    if (file === undefined) return undefined;
    const text = readFileSync(join(folder, file), 'utf8');
    // The page imports `Icon.js`. Where names are compared without their case, `icon.ts` answers to that before `Icon.tsx`.
    const twin = files.find(name => name !== file && /\.[jt]sx?$/.test(name) && name.replace(/\.\w+$/, '').toLowerCase() === component.toLowerCase());
    return { file, twin, exports: name => new RegExp(`^export (?:(?:async )?function|const|class) ${name}\\b|^export \\{[^}]*\\b${name}\\b *[,}]`, 'm').test(text) };
  };
}

function readComponent(name: string, schema: RawSchema, notes: Drawing, model: Model, declaredAt: Trace, views: Views, ticket: string | undefined): ReadComponent {
  const { keys = {}, state = {}, derive = {}, browserOnly = false, markdown = [], phrasing = false } = notes;
  const refuse = (message: string, at: Trace = declaredAt): never => { throw new CatalogError(`${name}: ${message}`, at); };

  const checks = (schema.allOf ?? []).some(part => part.$ref?.endsWith('/Checkable') === true);
  const written = Object.assign({}, ...[schema, ...(schema.allOf ?? [])].map(part => part.properties ?? {})) as Record<string, RawSchema>;
  const { component, ...described } = written;
  if (component?.const !== name) refuse('"component" is a name every component already has. Choose another');
  const used = new Set<string>();
  for (const each of [...Object.keys(described), ...Object.keys(state), ...Object.keys(derive).filter(target => !target.includes('.'))]) {
    if (RESERVED.includes(each) || each.startsWith('@') || (checks && Object.hasOwn(CHECKED, each))) refuse(`"${each}" is a name every component already has. Choose another`, own(derive, each)?.at);
    if (used.has(each)) refuse(`"${each}" is used twice among the settings, the state and the derived values. Choose another`, own(derive, each)?.at);
    if (each.includes('.')) refuse(dotted(each));
    used.add(each);
  }

  const settings: Setting[] = [];
  const keyed = new Set<string>();
  if (browserOnly && Object.keys({ ...state, ...derive }).length > 0) refuse('a browserOnly component draws itself. It takes no state and no derived value');
  if (browserOnly && markdown.length > 0) refuse('a browserOnly component draws itself, and no server writes its Markdown. Take markdown away');
  if (!browserOnly) {
    const reader = new ValueReader(model, keys, keyed, refuse);
    for (const field of model.properties({ kind: 'ref', name: `${name}Component` })) {
      if (field.name === 'id' || field.name === 'component' || field.name.startsWith('@')) continue; // the envelope's own
      const { type, bound, beside } = reader.value(field.type, field.name, false);
      settings.push({ ...given(field, type), bound });
      for (const each of beside) {
        if (used.has(each.name)) refuse(`"${each.name}" is used twice among the settings, the state and the derived values. Choose another`);
        used.add(each.name);
        settings.push({ ...each, bound: false, inside: field.name });
      }
    }
    for (const list of Object.keys(keys)) if (!keyed.has(list)) refuse(`keys names "${list}", which is not a list of objects. There is ${names([...keyed].sort())}`);
    const texts = settings.filter(({ type, inside }) => type.kind === 'string' && type.values === undefined && type.role === undefined && inside === undefined).map(each => each.name);
    for (const each of markdown) if (!texts.includes(each)) refuse(`markdown names "${each}", which is not a text setting. There is ${names(texts)}`);
  }

  const sources = new Map<string, Source>([
    ...settings.map((field): [string, Source] => [field.name, { type: field.type, absent: isAbsent(field) }]),
    ...Object.entries(state).map(([own, first]): [string, Source] => [own, { type: { kind: typeof first as 'string' | 'number' | 'boolean' }, absent: false, first }]),
  ]);
  const derived: Derived[] = [];
  for (const [target, rule] of Object.entries(derive)) {
    const dot = target.lastIndexOf('.');
    const own = target.slice(dot + 1);
    let row: RowsOf | undefined;
    if (dot !== -1) {
      const list = target.slice(0, dot);
      const { type: rows, inRows } = listAt(settings, list);
      if (rows?.kind !== 'list' || rows.key === undefined || rows.item.kind !== 'object') return refuse(`derive["${target}"]: "${list}" is not a list of objects. There is ${names([...keyed].sort())}`, rule.at);
      const fields = new Map<string, Source>([
        ...rows.item.fields.map((field): [string, Source] => [field.name, { type: field.type, absent: isAbsent(field) }]),
        ...derived.filter(each => each.list === list).map((each): [string, Source] => [each.name, each]),
      ]);
      if (fields.has(own)) refuse(`derive["${target}"] is already a field of the row. Choose another name`, rule.at);
      row = { list, key: rows.key, fields, inRows };
    }
    derived.push({ target, name: own, ...(row && { list: row.list }), ...('inPage' in rule && { first: rule.inPage }), ...evaluate(target, rule, sources, row, refuse) });
  }

  const view = views(name);
  if (ticket !== undefined && view !== undefined) refuse(`is pending (${ticket}) and has a view, ${view.file}. Take it out of pending`);
  if (ticket === undefined && view?.exports(name) !== true) refuse(`there is no ${name}.tsx beside the declaration that exports ${name}`);
  if (view?.twin !== undefined) refuse(`${view.twin} and ${view.file} differ only in case or ending, so on some computers one is taken for the other. Give ${view.twin} another name, such as ${view.twin.replace('.', '-values.')}`);
  const later = derived.filter(each => each.first !== undefined);
  if (view !== undefined && later.length > 0 && !view.exports('derive')) refuse(`${view.file} does not export "derive", which holds the function for ${names(later.map(each => `"${each.target}"`))}`, derive[later[0]?.target ?? '']?.at);

  return {
    name, doc: firstSentence(schema.description), settings, derived, state, checks, browserOnly, phrasing, pending: ticket !== undefined, keys: browserOnly ? {} : keys,
    exports: { on: view?.exports('on') === true, derive: later.length > 0 },
    drawing: browserOnly ? { browserOnly, ...(phrasing && { phrasing }) } : {
      ...(Object.keys(keys).length > 0 && { keys }), ...(Object.keys(state).length > 0 && { state }),
      ...(derived.length > 0 && { derive: Object.fromEntries(Object.entries(derive).map(([target, rule]) => [target, ruleData(rule)])) }),
      ...(markdown.length > 0 && { markdown }), ...(phrasing && { phrasing }),
    },
    allowedParents: limitOf(schema, 'allowedParents'), allowedChildren: limitOf(schema, 'allowedChildren'),
  };
}

/**
 * What stands at a dotted path below the settings: "data.rows.cells" is the list `cells` in each row of `rows` in the
 * setting `data`. `inRows` says that the way there leads through the rows of another list.
 */
export function listAt(settings: readonly Setting[], path: string): { readonly type: Given | undefined; readonly inRows: boolean } {
  const [first, ...way] = path.split('.');
  let type = settings.find(each => each.name === first && each.inside === undefined)?.type;
  let inRows = false;
  for (const name of way) {
    if (type?.kind === 'list') { inRows = true; type = type.item; }
    type = type?.kind === 'object' ? type.fields.find(field => field.name === name)?.type : undefined;
  }
  return { type, inRows };
}

/** What stands in the document for "not written here": a path or a call. */
const BINDINGS = ['DataBinding', 'FunctionCall', 'IndexSystemFunction', 'CatalogFunctionCall'];
const isBinding = (type: Type): boolean => type.kind === 'ref' && BINDINGS.includes(type.name);

/** What a union can be, with a union inside it as its own members. A name is kept, because it says what a member is for. */
function formsOf(model: Model, type: Type): Type[] {
  if (isBinding(type)) return [type];
  const resolved = model.resolve(type);
  return resolved.kind === 'union' ? [...resolved.variants.map(variant => variant.type), ...(resolved.otherwise ? [resolved.otherwise] : [])].flatMap(member => formsOf(model, member)) : [type];
}

/** "rows.tone" is a field of a list's rows, in every part of a page that has names. */
const dotted = (name: string): string => `"${name}" has a dot in it, which stands between a list and a field of its rows. Choose another name`;
const isLiteral = (value: unknown): value is Literal => ['string', 'number', 'boolean'].includes(typeof value);
const given = ({ default: fallback, ...field }: Property, type: Given): GivenField => ({ ...field, type, ...(isLiteral(fallback) && { default: fallback }) });
interface Value { readonly type: Given; readonly bound: boolean; /** The fields of a second, object form. */ readonly beside: readonly GivenField[] }

/** The document's types as a view gets their values: resolved, and brought to one declared type. */
class ValueReader {
  private readonly model: Model;
  private readonly keys: Readonly<Record<string, string>>;
  private readonly keyed: Set<string>;
  private readonly refuse: (message: string) => never;
  /** The shared types that are being read, from the outermost in. */
  private readonly reading: string[] = [];

  /** `keyed` receives each list of objects that is met. */
  constructor(model: Model, keys: Readonly<Record<string, string>>, keyed: Set<string>, refuse: (message: string) => never) {
    this.model = model;
    this.keys = keys;
    this.keyed = keyed;
    this.refuse = refuse;
  }

  value(type: Type, path: string, loose: boolean): Value {
    const plain = (given: Given): Value => ({ type: given, bound: false, beside: [] });
    if (type.kind === 'ref' && (type.name === 'Child' || type.name === 'ChildList')) return plain({ kind: 'string', role: 'child' });
    if (type.kind === 'ref' && type.name === 'Action') return plain({ kind: 'boolean', role: 'action' });
    if (type.kind === 'ref') {
      const { name, urlContext } = type;
      if (this.reading.includes(name)) return this.refuse(`"${path}" is of the shared type "${name}" and inside it, so it has no end and a view cannot draw it. Declare as many levels as are drawn, or mark the component browserOnly`);
      this.reading.push(name);
      const value = this.value(this.model.type(name) ?? this.model.resolve(type), path, loose || urlContext !== undefined);
      this.reading.pop();
      return value;
    }
    const resolved = this.model.resolve(type);
    switch (resolved.kind) {
      // An address that the page does not allow is absent, also where the document requires one.
      case 'string': return plain({ kind: 'string', loose: loose || resolved.urlContext !== undefined });
      case 'boolean': return plain({ kind: 'boolean', loose });
      case 'integer': case 'number': return plain({ kind: 'number', loose });
      case 'values': {
        const kinds = new Set(resolved.values.map(value => typeof value));
        const [kind] = kinds;
        if (kinds.size === 1 && (kind === 'string' || kind === 'number' || kind === 'boolean')) return plain({ kind, values: resolved.values, loose });
        break;
      }
      case 'object': if (resolved.properties.length > 0 || resolved.bases.length > 0) return plain({ kind: 'object', fields: this.fields(resolved, path, loose) }); break;
      case 'array': return plain(this.list(resolved.items, path, loose));
      case 'union': {
        const forms = formsOf(this.model, resolved);
        const literals = forms.filter(form => !isBinding(form));
        const objects = literals.filter(form => this.model.resolve(form).kind === 'object');
        const [first, ...more] = literals.filter(form => !objects.includes(form));
        const [group, ...groups] = objects;
        const only = first ?? group;
        if (only === undefined || more.length > 0 || groups.length > 0) break;
        const bound = literals.length < forms.length;
        const second = first === undefined || group === undefined ? undefined : this.model.resolve(group);
        return { type: this.value(only, path, loose || bound).type, bound, beside: second?.kind === 'object' ? this.fields(second, path, true) : [] };
      }
    }
    return this.refuse(`"${path}" can hold any value or one of several shapes, so a view cannot draw it. Declare its shape, or mark the component browserOnly`);
  }

  private list(items: Type, path: string, loose: boolean): Given {
    const { type: item } = this.value(items, path, loose);
    if (item.kind === 'list') return this.refuse(`"${path}" is a list of lists, which a view cannot draw`);
    // Several components are drawn as one is: the view places them, and does not go through them.
    if (item.kind === 'string' && item.role === 'child') return item;
    if (item.kind !== 'object') return { kind: 'list', item };
    this.keyed.add(path);
    const key = own(this.keys, path) ?? this.refuse(`"${path}" is a list of objects with no key. Name the field that tells its rows apart, or "@index" for their position`);
    if (key === '@index') {
      if (item.fields.some(field => field.name === 'key')) this.refuse(`"${path}" is keyed by position, which gives each row a field "key", and it has one already`);
      return { kind: 'list', key: 'key', item: { kind: 'object', fields: [{ name: 'key', required: true, type: { kind: 'string' } }, ...item.fields] } };
    }
    const named = item.fields.find(field => field.name === key)?.type;
    if (named?.kind !== 'string' || named.role !== undefined) this.refuse(`the key of "${path}" is "${key}", which is not a text field of its rows. There is ${names(item.fields.map(field => field.name))}`);
    // A row without its key is left out, so whoever sees a row sees the key.
    return { kind: 'list', key, item: { kind: 'object', fields: item.fields.map(field => (field.name === key ? { ...field, required: true, type: { ...field.type, loose: false } } : field)) } };
  }

  private fields(type: ObjectType, path: string, loose: boolean): GivenField[] {
    return this.model.properties(type).map(field => {
      if (field.name.includes('.')) this.refuse(dotted(field.name));
      return given(field, this.value(field.type, `${path}.${field.name}`, loose).type);
    });
  }
}
