// What changed between two documents of an A2UI catalog (FORMA-504), in the
// words of its declaration, and whether a page built with the first can draw
// what a server with the second may send. It reads the two documents and
// nothing else, so it needs neither the app's packages nor its code.
//
// A page checks each message with the table of the catalog it was built with:
// it refuses a component, a setting or a word it does not know, and a required
// setting that is left out. So a change is safe for it only where everything
// that the new catalog allows was allowed before (`fits`). What cannot be shown
// to be so counts as refused.

export type Json = { readonly [key: string]: unknown };

/** What an older page does with what a new server may send. */
export type OlderPage = 'draws' | 'differently' | 'refuses';

export interface CatalogChange {
  /** The component, setting, function or shared type: `SummaryTable.rows.total`. */
  where: string;
  kind: 'component' | 'function' | 'type' | 'setting' | 'choice' | 'required' | 'format' | 'default' | 'value' | 'place' | 'action' | 'sentence' | 'other';
  /** What happened to it, as a clause: `is new`. */
  change: string;
  older_page: OlderPage;
}

/** Lists whose order says nothing, in JSON Schema's words and the standard's. */
const UNORDERED = new Set(['required', 'enum', 'oneOf', 'anyOf', 'allOf', 'allowedParents', 'allowedChildren']);
/** Definitions that only list what the catalog has. */
const LISTS = new Set(['anyComponent', 'anyFunction']);
/** What an id says, which is no change of the catalog. */
const IDS = new Set(['$id', 'catalogId']);
/** Words that a page's table does not check a value by. */
const SILENT = new Set(['description', 'title', 'default', 'format', 'x-a2ui-url-context', '$comment', 'examples', 'discriminator', 'metadata']);
/** How many comparisons one question may take before the answer is "it cannot be shown". */
const EFFORT = 20_000;
const SHOWN = 160;

export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const objectAt = (value: Json, key: string): Json => (Object.hasOwn(value, key) && isObject(value[key]) ? value[key] : {});
const listAt = (value: Json, key: string): readonly unknown[] => (Object.hasOwn(value, key) && Array.isArray(value[key]) ? value[key] : []);
const text = (value: unknown): string => {
  const whole = JSON.stringify(value) ?? 'nothing';
  return whole.length > SHOWN ? `${whole.slice(0, SHOWN)}...` : whole;
};
const words = (values: readonly unknown[]): string => values.map(text).join(', ');

/** A value with its members in one order, and the lists whose order says nothing sorted. */
function ordered(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => ordered(item));
    return key !== undefined && UNORDERED.has(key) ? items.map((item) => JSON.stringify(item)).sort() : items;
  }
  if (!isObject(value)) return value;
  // Pairs, since a member can have any name, `__proto__` too.
  return Object.keys(value).sort().map((name) => [name, ordered(value[name], name)]);
}

/** Whether two documents, or parts of them, say the same. Layout and order are no difference. */
export function sameContent(a: unknown, b: unknown, key?: string): boolean {
  return JSON.stringify(ordered(a, key)) === JSON.stringify(ordered(b, key));
}

/** An object's fields, with those of the parts it is put together from. */
interface Fields {
  properties: Map<string, unknown>;
  required: Set<unknown>;
  /** Every other word of the schema. */
  rest: Json;
}

const CHECKS = '@checks';
function fieldsOf(schema: Json): Fields {
  const { properties: _properties, required: _required, allOf: _allOf, ...rest } = schema;
  const fields: Fields = { properties: new Map(Object.entries(objectAt(schema, 'properties'))), required: new Set(listAt(schema, 'required')), rest };
  const others: unknown[] = [];
  for (const part of listAt(schema, 'allOf')) {
    if (isObject(part) && String(part.$ref).endsWith('/Checkable')) fields.properties.set(CHECKS, part);
    else if (isObject(part) && isObject(part.properties)) {
      const inner = fieldsOf(part);
      for (const [name, field] of inner.properties) fields.properties.set(name, field);
      for (const name of inner.required) fields.required.add(name);
      // That a part is an object is known from its properties.
      const more = Object.entries(inner.rest).filter(([key, value]) => key !== 'type' || value !== 'object');
      if (more.length > 0) others.push(Object.fromEntries(more));
    } else others.push(part);
  }
  if (others.length > 0) fields.rest = { ...rest, allOf: others };
  return fields;
}

/** The one member of a union that is written out, beside those the standard gives a value that may be bound. */
function writtenOut(schema: Json): { literal: Json; others: unknown[] } | null {
  const members = listAt(schema, 'oneOf');
  const literals = members.filter((member) => isObject(member) && member.$ref === undefined);
  return literals.length === 1 ? { literal: literals[0] as Json, others: members.filter((member) => member !== literals[0]) } : null;
}

/** The changes from `before` to `after`, those that an older page may not draw first. */
export function catalogChanges(before: Json, after: Json): CatalogChange[] {
  const changes: CatalogChange[] = [];
  const [oldTypes, newTypes] = [objectAt(before, '$defs'), objectAt(after, '$defs')];
  const add = (where: string, kind: CatalogChange['kind'], change: string, older_page: OlderPage = 'draws'): void => void changes.push({ where, kind, change, older_page });
  const fitsNow = (was: Json, is: Json): OlderPage => (fits(is, was, { newTypes, oldTypes, left: EFFORT }) ? 'draws' : 'refuses');

  const sentence = (was: Json, is: Json, key: string, where: string): void => {
    if (sameContent(was[key], is[key])) return;
    const name = key === 'description' ? 'the sentence' : `the ${key}`;
    add(where, 'sentence', was[key] === undefined ? `${name} is new: ${text(is[key])}` : is[key] === undefined ? `${name} is gone` : `${name} was ${text(was[key])} and is ${text(is[key])}`);
  };

  /** Names of one kind that came or went; `both` gets those that stayed. */
  const names = (was: Map<string, unknown>, is: Map<string, unknown>, at: string, kind: CatalogChange['kind'], page: (name: string, isNew: boolean) => OlderPage, both: (was: Json, is: Json, where: string) => void): void => {
    for (const name of new Set([...was.keys(), ...is.keys()])) {
      const where = at === '' ? name : `${at}.${name}`;
      const [a, b] = [was.get(name), is.get(name)];
      if (!is.has(name)) add(where, kind, 'is gone', page(name, false));
      else if (!was.has(name)) add(where, kind, 'is new', page(name, true));
      else if (isObject(a) && isObject(b)) both(a, b, where);
      else if (!sameContent(a, b)) add(where, 'value', `was ${text(a)} and is ${text(b)}`, 'refuses');
    }
  };

  const schema = (was: Json, is: Json, where: string): void => {
    if (sameContent(was, is)) return;
    const seen = new Set<string>(['description', 'default', 'format', 'x-a2ui-url-context', 'allowedParents', 'allowedChildren', 'metadata']);
    sentence(was, is, 'description', where);
    if (!sameContent(was.default, is.default)) {
      // The page fills in its own default where the message leaves the setting out.
      add(where, 'default', was.default === undefined ? `now has the default ${text(is.default)}` : is.default === undefined ? `no longer has the default ${text(was.default)}` : `the default was ${text(was.default)} and is ${text(is.default)}`, 'differently');
    }
    for (const [key, name] of [['format', 'format'], ['x-a2ui-url-context', 'address mark']] as const) {
      if (sameContent(was[key], is[key])) continue;
      // Only an address is checked in the page. A view may still expect the text of a date.
      const page = was[key] === undefined ? 'draws' : was[key] === 'uri' ? 'refuses' : 'differently';
      add(where, 'format', was[key] === undefined ? `now has the ${name} ${text(is[key])}` : is[key] === undefined ? `no longer has the ${name} ${text(was[key])}` : `the ${name} was ${text(was[key])} and is ${text(is[key])}`, page);
    }
    for (const [key, words_] of [['allowedParents', 'may stand in'], ['allowedChildren', 'may hold']] as const) {
      if (sameContent(was[key], is[key], key)) continue;
      const shown = (value: unknown): string => (Array.isArray(value) ? value.join(', ') : 'anything');
      const [allowed, now] = [was[key], is[key]];
      const narrower = allowed === undefined || (Array.isArray(allowed) && Array.isArray(now) && now.every((name) => allowed.includes(name)));
      add(where, 'place', `${words_} ${shown(now)}, and before ${shown(allowed)}`, narrower ? 'draws' : 'refuses');
    }
    // The page raises what the agent wrote, whatever that is.
    if (!sameContent(was.metadata, is.metadata)) add(where, 'action', 'what its actions carry is another');

    if (Array.isArray(was.enum) && Array.isArray(is.enum)) {
      seen.add('enum');
      const [old, now] = [was.enum as unknown[], is.enum as unknown[]];
      const came = now.filter((value) => !old.some((one) => sameContent(one, value)));
      const went = old.filter((value) => !now.some((one) => sameContent(one, value)));
      if (came.length > 0) add(where, 'choice', `can now be ${words(came)}`, 'refuses');
      if (went.length > 0) add(where, 'choice', `can no longer be ${words(went)}`);
    }
    if (isObject(was.items) && isObject(is.items)) {
      seen.add('items');
      schema(was.items, is.items, where);
    }
    const [wasUnion, isUnion] = [writtenOut(was), writtenOut(is)];
    if (wasUnion && isUnion && sameContent(wasUnion.others, isUnion.others, 'oneOf')) {
      seen.add('oneOf');
      schema(wasUnion.literal, isUnion.literal, where);
    }
    let [a, b] = [was, is];
    const [old, now] = [fieldsOf(was), fieldsOf(is)];
    if (old.properties.size > 0 && now.properties.size > 0) {
      [a, b] = [old.rest, now.rest];
      names(old.properties, now.properties, where, 'setting', (name, isNew) => (isNew || old.required.has(name) ? 'refuses' : 'draws'), schema);
      for (const name of old.properties.keys()) {
        if (!now.properties.has(name) || old.required.has(name) === now.required.has(name)) continue;
        add(`${where}.${name}`, 'required', now.required.has(name) ? 'is now required' : 'may now be left out', now.required.has(name) ? 'draws' : 'refuses');
      }
    }
    const rest = (value: Json): Json => Object.fromEntries(Object.entries(value).filter(([key]) => !seen.has(key)));
    const [left, right] = [rest(a), rest(b)];
    if (!sameContent(left, right)) add(where, 'value', `the value was ${text(left)} and is ${text(right)}`, fitsNow(left, right));
  };

  const mapAt = (value: Json, key: string): Map<string, unknown> => new Map(Object.entries(objectAt(value, key)));
  const known = (value: Json): Map<string, unknown> => new Map([...mapAt(value, '$defs')].filter(([name]) => !LISTS.has(name)));
  const newOnly = (_name: string, isNew: boolean): OlderPage => (isNew ? 'refuses' : 'draws');
  names(mapAt(before, 'components'), mapAt(after, 'components'), '', 'component', newOnly, schema);
  names(mapAt(before, 'functions'), mapAt(after, 'functions'), '', 'function', newOnly, schema);
  // A setting that goes by another type says so itself.
  names(known(before), known(after), '', 'type', () => 'draws', schema);
  for (const key of ['title', 'description', 'instructions']) sentence(before, after, key, 'the catalog');
  const done = new Set(['components', 'functions', '$defs', 'title', 'description', 'instructions', ...IDS]);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!done.has(key) && !sameContent(before[key], after[key], key)) add('the catalog', 'other', `${text(key)} was ${text(before[key])} and is ${text(after[key])}`, 'refuses');
  }
  // The two lists repeat a component that came or went, and a rule may stand where no catalog has one. Alone, that is the change.
  if (changes.length === 0 && !sameContent(withoutIds(before), withoutIds(after))) add('the catalog', 'other', 'differs in what lists or requires its parts', 'refuses');
  return changes.sort((a, b) => RANK[b.older_page] - RANK[a.older_page] || Number(a.kind === 'sentence') - Number(b.kind === 'sentence'));
}

const withoutIds = (document: Json): Json => Object.fromEntries(Object.entries(document).filter(([key]) => !IDS.has(key)));

const RANK: Readonly<Record<OlderPage, number>> = { draws: 0, differently: 1, refuses: 2 };

/** What an older page does with all of it: the worst that it does with one change. */
export function olderPage(changes: readonly CatalogChange[]): OlderPage {
  return changes.reduce<OlderPage>((worst, { older_page }) => (RANK[older_page] > RANK[worst] ? older_page : worst), 'draws');
}

interface Sides {
  newTypes: Json;
  oldTypes: Json;
  left: number;
}

const refName = (schema: Json): string => String(schema.$ref).split('/').at(-1) ?? '';
/** The words of a schema that a value is checked by, through the shared types of its document. */
function checked(schema: Json, types: Json): Json {
  let found = schema;
  for (let hops = 0; hops < 32 && typeof found.$ref === 'string' && found.$ref.startsWith('#/$defs/'); hops++) found = objectAt(types, refName(found));
  return Object.fromEntries(Object.entries(found).filter(([key]) => !SILENT.has(key)));
}

/** What the standard's types for a value that may be bound accept as a fixed value. */
const BOUND: Readonly<Record<string, Json>> = {
  DynamicString: { type: 'string' },
  DynamicNumber: { type: 'number' },
  DynamicBoolean: { type: 'boolean' },
  DynamicStringList: { type: 'array', items: { type: 'string' } },
  // Not null, which a setting of any type takes.
  DynamicValue: { oneOf: ['string', 'number', 'boolean', 'array', 'object'].map((type) => ({ type })) },
};
const literalOf = (schema: Json): Json | undefined => (Object.hasOwn(BOUND, refName(schema)) ? BOUND[refName(schema)] : undefined);

/** Whether every value that `is` allows was allowed by `was`. False also where that cannot be shown. */
function fits(is: Json, was: Json, sides: Sides): boolean {
  if (sides.left-- <= 0) return false;
  const [now, old] = [checked(is, sides.newTypes), checked(was, sides.oldTypes)];
  if (Object.keys(old).length === 0) return true;
  const union = [now.oneOf, now.anyOf].find(Array.isArray) as unknown[] | undefined;
  if (union) return union.every((member) => isObject(member) && fits(member, was, sides));
  if (typeof now.$ref === 'string' && now.$ref === old.$ref) return true;
  const either = [old.oneOf, old.anyOf].find(Array.isArray) as unknown[] | undefined;
  if (either) return either.some((member) => isObject(member) && fits(is, member, sides));
  if (typeof old.$ref === 'string') {
    const [literal, given] = [literalOf(old), now.$ref === undefined ? now : literalOf(now)];
    if (literal === undefined) return false;
    return given === undefined ? ['DataBinding', 'FunctionCall'].includes(refName(now)) : fits(given, literal, sides);
  }
  if (now.$ref !== undefined || now.allOf !== undefined || old.allOf !== undefined) return false;

  const values = now.const !== undefined ? [now.const] : Array.isArray(now.enum) ? (now.enum as unknown[]) : null;
  const accepted = old.const !== undefined ? [old.const] : Array.isArray(old.enum) ? (old.enum as unknown[]) : null;
  if (accepted) return values !== null && values.every((value) => accepted.some((one) => sameContent(one, value)));
  const typeNow = now.type ?? (values?.every((value) => typeof value === 'string') ? 'string' : undefined);
  if (old.type !== undefined && typeNow !== old.type && !(typeNow === 'integer' && old.type === 'number')) return false;

  const atLeast = (key: string, sign: 1 | -1): boolean => old[key] === undefined || (typeof now[key] === 'number' && typeof old[key] === 'number' && sign * (now[key] - old[key]) >= 0);
  if (!['minimum', 'minItems', 'minLength'].every((key) => atLeast(key, 1)) || !['maximum', 'maxItems', 'maxLength'].every((key) => atLeast(key, -1))) return false;
  if (old.items !== undefined && !(isObject(old.items) && isObject(now.items) && fits(now.items, old.items, sides))) return false;
  const closed = (schema: Json): boolean => schema.additionalProperties === false || schema.unevaluatedProperties === false;
  if (closed(old) && !closed(now)) return false;
  const [a, b] = [fieldsOf(now), fieldsOf(old)];
  for (const name of b.required) if (!a.required.has(name)) return false;
  for (const [name, field] of a.properties) {
    const before = b.properties.get(name);
    if (before === undefined ? closed(old) : !(isObject(field) && isObject(before) && fits(field, before, sides))) return false;
  }
  const read = new Set(['const', 'enum', 'type', 'items', 'properties', 'required', 'minimum', 'minItems', 'minLength', 'maximum', 'maxItems', 'maxLength', ...(closed(old) ? ['additionalProperties', 'unevaluatedProperties'] : [])]);
  return Object.keys(old).every((key) => read.has(key) || sameContent(old[key], now[key], key));
}
