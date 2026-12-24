// What changed between two documents of an A2UI catalog (FORMA-504), in the
// words of its declaration, and whether a page built with the first can draw
// what a server with the second may send. It reads the two documents and
// nothing else, so it needs neither the app's packages nor its code.
//
// A page checks each message with the table of the catalog it was built with:
// it refuses a component, a setting or a word it does not know, and a required
// setting that is left out. So a change is safe for it only where everything
// that the new catalog allows was allowed before (`fits`). What cannot be shown
// to be so counts as refused. A document does not say everything that a page
// draws by: the keys, state and rules of a catalog are in its declaration. The
// key of a list shows only in the sentence that `rows` adds to the key's own.

export type Json = { readonly [key: string]: unknown };

/** What an older page does with what a new server may send. */
export type OlderPage = 'draws' | 'differently' | 'refuses';

export interface CatalogChange {
  /** The component, setting, function or shared type: `SummaryTable.rows.total`. */
  where: string;
  kind: 'component' | 'function' | 'type' | 'setting' | 'choice' | 'required' | 'format' | 'default' | 'key' | 'value' | 'place' | 'action' | 'sentence' | 'other';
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
/** Words that a page's table does not refuse a value by. Some of them are marks. */
const SILENT = new Set(['description', 'title', 'default', 'format', 'x-a2ui-url-context', '$comment', 'examples', 'discriminator', 'metadata']);
/** What `rows` of @getforma/a2ui adds to the sentence of the field that tells rows apart. */
const KEY_SENTENCE = 'No two rows share it.';
/** How much of the two documents all questions together may read before the answer is "it cannot be shown". */
const EFFORT = 1_000_000;
const SHOWN = 160;

export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const objectAt = (value: Json, key: string): Json => (Object.hasOwn(value, key) && isObject(value[key]) ? value[key] : {});
const listAt = (value: Json, key: string): readonly unknown[] => (Object.hasOwn(value, key) && Array.isArray(value[key]) ? value[key] : []);
const text = (value: unknown): string => {
  const whole = JSON.stringify(value) ?? 'nothing';
  return whole.length > SHOWN ? `${whole.slice(0, SHOWN)}...` : whole;
};
const words = (values: readonly unknown[]): string => values.map(text).join(', ');
/** Names in a list. Only a hostile document has anything else there. */
const nameList = (values: readonly unknown[]): string => (values.length === 0 ? 'nothing' : values.map((value) => (typeof value === 'string' ? value : text(value))).join(', '));

type SameContent = (a: unknown, b: unknown, key?: string) => boolean;
type ContentNumber = (value: unknown, key?: string) => number;

/**
 * Gives equal content one number, whatever its layout and order. Each object is
 * read once, however often it is asked about, and must not change meanwhile.
 */
function contentNumbers(): ContentNumber {
  const numbers = new Map<string, number>();
  const [known, knownUnordered] = [new WeakMap<object, number>(), new WeakMap<object, number>()];
  const numberOf = (content: string): number => {
    const number = numbers.get(content) ?? numbers.size;
    numbers.set(content, number);
    return number;
  };
  const read: ContentNumber = (value, key) => {
    if (typeof value !== 'object' || value === null) return numberOf(JSON.stringify(value) ?? 'nothing');
    const unordered = Array.isArray(value) && key !== undefined && UNORDERED.has(key);
    const memo = unordered ? knownUnordered : known;
    const before = memo.get(value);
    if (before !== undefined) return before;
    let parts: (string | number)[];
    if (Array.isArray(value)) {
      parts = value.map((item) => read(item));
      if (unordered) parts.sort();
    } else parts = Object.keys(value).sort().flatMap((name) => [JSON.stringify(name), read((value as Json)[name], name)]);
    const number = numberOf(`${Array.isArray(value) ? '[' : '{'}${parts.join()}`);
    memo.set(value, number);
    return number;
  };
  return read;
}

/** Whether two documents, or parts of them, say the same. Layout and order are no difference. */
export const sameContent: SameContent = (a, b, key) => {
  const content = contentNumbers();
  return content(a, key) === content(b, key);
};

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
    if (isObject(part) && refName(part) === 'Checkable') fields.properties.set(CHECKS, part);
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

/** Where the name stands in the address of a type. */
const nameAt = (ref: string): number => ref.lastIndexOf('/') + 1;
const refName = (schema: Json): string => (typeof schema.$ref === 'string' ? schema.$ref.slice(nameAt(schema.$ref)) : '');
/** A path or a call: where a value comes from, and nothing about the value. */
const isBinding = (schema: unknown): boolean => isObject(schema) && ['DataBinding', 'FunctionCall'].includes(refName(schema));
const unionOf = (schema: Json): readonly unknown[] | undefined => [schema.oneOf, schema.anyOf].find((list) => Array.isArray(list)) as readonly unknown[] | undefined;

/** What a page draws a value by, beside its type: these words, and `key` where rows are told apart by it. */
const MARKS = ['default', 'format', 'x-a2ui-url-context'] as const;
/** A mark, with what is asked of it wherever a setting has it: its content's number, and how it is shown. */
interface Mark {
  value: unknown;
  content: number;
  shown: string;
}
type Marks = Readonly<Partial<Record<(typeof MARKS)[number] | 'key', Mark>>>;

/** What an older page does where one mark changed. `always` says that a newer server never leaves the setting out. */
function markPage(mark: string, was: unknown, is: unknown, always: boolean): OlderPage {
  // The page fills in its own default where the message leaves the setting out.
  if (mark === 'default') return always ? 'draws' : 'differently';
  // Only an address is checked in the page. A view may still expect the text of a date.
  return was === undefined ? 'draws' : was === 'uri' ? 'refuses' : 'differently';
}

/** How much there is to read in a schema, without what stands deeper. */
function sizeOf(schema: Json): number {
  const one = (value: unknown): number => 1 + (typeof value === 'string' ? value.length >> 6 : 0);
  return Object.values(schema).reduce<number>((sum, value) => sum + (Array.isArray(value) ? value.reduce<number>((all, item) => all + one(item), 1) : isObject(value) ? Object.keys(value).length : one(value)), 1);
}

/** What one schema says itself. */
interface Reading {
  /** The words that a value is checked by. */
  checked: Json;
  marks: Marks;
  size: number;
  /** The shared type of its document that it is, where it says nothing else. */
  type: string | undefined;
  /** The one form of a union that is no path and no call. */
  fixed: Json | undefined;
}
type Read = (schema: Json) => Reading;

/** Reads each schema once, so a large type costs its size and not its size for each setting that uses it. */
function readings(content: ContentNumber): Read {
  const known = new WeakMap<Json, Reading>();
  return (schema) => {
    const before = known.get(schema);
    if (before) return before;
    const checked: Json = Object.fromEntries(Object.entries(schema).filter(([key]) => !SILENT.has(key)));
    const mark = (value: unknown): Mark => ({ value, content: content(value), shown: text(value) });
    const marks: { -readonly [name in keyof Marks]: Mark } = {};
    for (const word of MARKS) if (schema[word] !== undefined) marks[word] = mark(schema[word]);
    if (typeof schema.description === 'string' && schema.description.endsWith(KEY_SENTENCE)) marks.key = mark(true);
    // A type with another word beside it is not that type alone.
    const alone = typeof schema.$ref === 'string' && schema.$ref.startsWith('#/$defs/') && Object.keys(checked).length === 1;
    const forms = (unionOf(schema) ?? []).filter((member) => !isBinding(member));
    const reading: Reading = { checked, marks, size: sizeOf(schema), type: alone ? refName(schema) : undefined, fixed: forms.length === 1 && isObject(forms[0]) ? forms[0] : undefined };
    known.set(schema, reading);
    return reading;
  };
}

/** A schema through the shared types of its document: the words a value is checked by, its marks, and how much there was to read. */
function meaning(schema: Json, types: Json, read: Read, inUnion = false): { checked: Json; marks: Marks; size: number } {
  let found = read(schema);
  let { marks, size } = found;
  for (let hops = 0; hops < 32 && found.type !== undefined; hops++) {
    found = read(objectAt(types, found.type));
    [marks, size] = [{ ...found.marks, ...marks }, size + found.size];
  }
  // The marks of a value that may be bound stand on its fixed form, or beside the union.
  if (!inUnion && found.fixed) {
    const inner = meaning(found.fixed, types, read, true);
    [marks, size] = [{ ...inner.marks, ...marks }, size + inner.size];
  }
  return { checked: found.checked, marks, size };
}

/** The changes from `before` to `after`, those that an older page may not draw first. */
export function catalogChanges(before: Json, after: Json): CatalogChange[] {
  const changes: CatalogChange[] = [];
  const [oldTypes, newTypes] = [objectAt(before, '$defs'), objectAt(after, '$defs')];
  const add = (where: string, kind: CatalogChange['kind'], change: string, older_page: OlderPage = 'draws'): void => void changes.push({ where, kind, change, older_page });
  const content = contentNumbers();
  const same: SameContent = (a, b, key) => content(a, key) === content(b, key);
  const sides: Sides = { newTypes, oldTypes, content, read: readings(content), left: EFFORT };

  const sentence = (was: Json, is: Json, key: string, where: string): void => {
    if (same(was[key], is[key])) return;
    const name = key === 'description' ? 'the sentence' : `the ${key}`;
    add(where, 'sentence', was[key] === undefined ? `${name} is new: ${text(is[key])}` : is[key] === undefined ? `${name} is gone` : `${name} was ${text(was[key])} and is ${text(is[key])}`);
  };

  /** Names of one kind that came or went; `both` gets those that stayed. */
  const names = (was: Map<string, unknown>, is: Map<string, unknown>, at: string, kind: CatalogChange['kind'], page: (name: string, isNew: boolean) => OlderPage, both: (was: Json, is: Json, where: string, name: string) => void, news: (name: string) => string = () => 'is new'): void => {
    for (const name of new Set([...was.keys(), ...is.keys()])) {
      const where = at === '' ? name : `${at}.${name}`;
      const [a, b] = [was.get(name), is.get(name)];
      if (!is.has(name)) add(where, kind, 'is gone', page(name, false));
      else if (!was.has(name)) add(where, kind, news(name), page(name, true));
      else if (isObject(a) && isObject(b)) both(a, b, where, name);
      else if (!same(a, b)) add(where, 'value', `was ${text(a)} and is ${text(b)}`, 'refuses');
    }
  };

  /** What a server hears: the event of each action, and what it carries. */
  const actions = (was: Json, is: Json, where: string): void => {
    if (same(was.metadata, is.metadata)) return;
    const [old, now] = [actionsOf(was), actionsOf(is)];
    const carries = (action: Json): Json => objectAt(action, 'context');
    const event = (action: Json): string => `the event ${text(action.event)}${Object.keys(carries(action)).length > 0 ? ` with ${text(carries(action))}` : ''}`;
    const told = changes.length;
    // The page raises what the agent wrote, whatever that is.
    for (const name of new Set([...Object.keys(old.actions), ...Object.keys(now.actions)])) {
      const [a, b] = [objectAt(old.actions, name), objectAt(now.actions, name)];
      const tell = (change: string): void => add(`${where}.${name}`, 'action', change);
      if (!Object.hasOwn(old.actions, name)) tell(`now raises ${event(b)}`);
      else if (!Object.hasOwn(now.actions, name)) tell(`no longer raises ${event(a)}`);
      else {
        if (!same(a.event, b.event)) tell(`the event was ${text(a.event)} and is ${text(b.event)}`);
        if (!same(carries(a), carries(b))) tell(`what the event carries was ${text(carries(a))} and is ${text(carries(b))}`);
      }
    }
    if (!same(old.others, now.others) || changes.length === told) add(where, 'other', `the metadata was ${text(was.metadata)} and is ${text(is.metadata)}`);
  };

  /** `always`: a newer server never leaves this setting out. */
  const schema = (was: Json, is: Json, where: string, always = false): void => {
    if (same(was, is)) return;
    const seen = new Set<string>(['description', ...MARKS, 'allowedParents', 'allowedChildren', 'metadata']);
    sentence(was, is, 'description', where);
    const [wasUnion, isUnion] = [writtenOut(was), writtenOut(is)];
    const alike = wasUnion !== null && isUnion !== null && same(wasUnion.others, isUnion.others, 'oneOf');
    // The marks of two fixed forms are told where those are compared.
    const [oldMarks, newMarks] = [meaning(was, oldTypes, sides.read, alike).marks, meaning(is, newTypes, sides.read, alike).marks];
    for (const [mark, name] of [['default', 'default'], ['format', 'format'], ['x-a2ui-url-context', 'address mark']] as const) {
      const [a, b] = [oldMarks[mark], newMarks[mark]];
      if (a?.content === b?.content) continue;
      add(where, mark === 'default' ? 'default' : 'format', a === undefined ? `now has the ${name} ${b?.shown}` : b === undefined ? `no longer has the ${name} ${a.shown}` : `the ${name} was ${a.shown} and is ${b.shown}`, markPage(mark, a?.value, b?.value, always));
    }
    if (oldMarks.key !== undefined && newMarks.key === undefined) add(where, 'key', 'rows are no longer told apart by it, and an older page leaves out a row that repeats it', markPage('key', true, undefined, always));
    for (const [key, words_] of [['allowedParents', 'stand in'], ['allowedChildren', 'hold']] as const) {
      const [allowed, now] = [was[key], is[key]];
      if (same(allowed, now, key)) continue;
      const shown = (value: unknown): string => (Array.isArray(value) ? nameList(value) : 'anything');
      const before = new Set(Array.isArray(allowed) ? allowed : []);
      const narrower = allowed === undefined || (Array.isArray(allowed) && Array.isArray(now) && now.every((name) => before.has(name)));
      add(where, 'place', `may now ${words_} ${shown(now)}. Before: ${shown(allowed)}`, narrower ? 'draws' : 'refuses');
    }
    actions(was, is, where);

    if (Array.isArray(was.enum) && Array.isArray(is.enum)) {
      seen.add('enum');
      const [old, now] = [was.enum as unknown[], is.enum as unknown[]];
      const missing = (from: unknown[], values: unknown[]): unknown[] => {
        const there = new Set(from.map((value) => content(value)));
        return values.filter((value) => !there.has(content(value)));
      };
      const [came, went] = [missing(old, now), missing(now, old)];
      if (came.length > 0) add(where, 'choice', `can now be ${words(came)}`, 'refuses');
      if (went.length > 0) add(where, 'choice', `can no longer be ${words(went)}`);
    }
    if (isObject(was.items) && isObject(is.items)) {
      seen.add('items');
      schema(was.items, is.items, where);
    }
    if (alike) {
      seen.add('oneOf');
      schema(wasUnion.literal, isUnion.literal, where, always);
    }
    let [a, b] = [was, is];
    const [old, now] = [fieldsOf(was), fieldsOf(is)];
    if (old.properties.size > 0 && now.properties.size > 0) {
      [a, b] = [old.rest, now.rest];
      names(old.properties, now.properties, where, 'setting', (name, isNew) => (isNew || old.required.has(name) ? 'refuses' : 'draws'), (a, b, at, name) => schema(a, b, at, now.required.has(name)), (name) => (now.required.has(name) ? 'is new and required' : 'is new and may be left out'));
      for (const name of old.properties.keys()) {
        if (!now.properties.has(name) || old.required.has(name) === now.required.has(name)) continue;
        add(`${where}.${name}`, 'required', now.required.has(name) ? 'is now required' : 'may now be left out', now.required.has(name) ? 'draws' : 'refuses');
      }
    }
    const rest = (value: Json): Json => Object.fromEntries(Object.entries(value).filter(([key]) => !seen.has(key)));
    const [left, right] = [rest(a), rest(b)];
    if (!same(left, right)) add(where, 'value', `the value was ${text(left)} and is ${text(right)}`, fits(right, left, sides, { is: sides.read(is).marks, was: sides.read(was).marks, always }));
  };

  const whole = (was: Json, is: Json, where: string): void => schema(was, is, where);
  const mapAt = (value: Json, key: string): Map<string, unknown> => new Map(Object.entries(objectAt(value, key)));
  const known = (value: Json): Map<string, unknown> => new Map([...mapAt(value, '$defs')].filter(([name]) => !LISTS.has(name)));
  const newOnly = (_name: string, isNew: boolean): OlderPage => (isNew ? 'refuses' : 'draws');
  names(mapAt(before, 'components'), mapAt(after, 'components'), '', 'component', newOnly, whole);
  names(mapAt(before, 'functions'), mapAt(after, 'functions'), '', 'function', newOnly, whole);
  // A setting that goes by another type says so itself.
  names(known(before), known(after), '', 'type', () => 'draws', whole);
  for (const key of ['title', 'description', 'instructions']) sentence(before, after, key, 'the catalog');
  const done = new Set(['components', 'functions', '$defs', 'title', 'description', 'instructions', ...IDS]);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!done.has(key) && !same(before[key], after[key], key)) add('the catalog', 'other', `${text(key)} was ${text(before[key])} and is ${text(after[key])}`, 'refuses');
  }
  // The two lists repeat a component that came or went, and a rule may stand where no catalog has one. Alone, that is the change.
  if (changes.length === 0 && !same(withoutIds(before), withoutIds(after))) add('the catalog', 'other', 'differs in what lists or requires its parts', 'refuses');
  return changes.sort((a, b) => RANK[b.older_page] - RANK[a.older_page] || Number(a.kind === 'sentence') - Number(b.kind === 'sentence'));
}

const withoutIds = (document: Json): Json => Object.fromEntries(Object.entries(document).filter(([key]) => !IDS.has(key)));

const RANK: Readonly<Record<OlderPage, number>> = { draws: 0, differently: 1, refuses: 2 };

/** What an older page does with all of it: the worst that it does with one change. */
export function olderPage(changes: readonly CatalogChange[]): OlderPage {
  return changes.reduce<OlderPage>((worst, { older_page }) => (RANK[older_page] > RANK[worst] ? older_page : worst), 'draws');
}

const ACTIONS = 'dev_getforma_actions';
/** The actions that a component declares, by setting, and the rest of its metadata. */
function actionsOf(schema: Json): { actions: Json; others: unknown } {
  const metadata = objectAt(schema, 'metadata');
  const extensions = objectAt(metadata, 'extensions');
  const { actions: _, version = 1, ...declared } = objectAt(extensions, ACTIONS);
  return { actions: objectAt(objectAt(extensions, ACTIONS), 'actions'), others: [{ ...metadata, extensions: null }, { ...extensions, [ACTIONS]: null }, { ...declared, version }] };
}

interface Sides {
  newTypes: Json;
  oldTypes: Json;
  content: ContentNumber;
  read: Read;
  /** What is left of EFFORT. */
  left: number;
}

const worse = (a: OlderPage, b: OlderPage): OlderPage => (RANK[b] > RANK[a] ? b : a);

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
/** Such a type written out: its fixed value, a path and a call, which stand beside it in the standard's document. */
function formsOf(schema: Json): Json[] {
  const literal = literalOf(schema);
  if (literal === undefined || typeof schema.$ref !== 'string') return [];
  const beside = schema.$ref.slice(0, nameAt(schema.$ref));
  return [literal, { $ref: `${beside}DataBinding` }, { $ref: `${beside}FunctionCall` }];
}

/**
 * What a page with `was` does with the values that `is` allows. It refuses where
 * it cannot be shown that `was` allowed each of them. `above` has the marks of the
 * unions that the two stand in, and whether a newer server always sends the value.
 */
function fits(is: Json, was: Json, sides: Sides, above: { is: Marks; was: Marks; always: boolean } = { is: {}, was: {}, always: false }): OlderPage {
  if (sides.left <= 0) return 'refuses';
  const [isMeant, wasMeant] = [meaning(is, sides.newTypes, sides.read), meaning(was, sides.oldTypes, sides.read)];
  const [now, old] = [isMeant.checked, wasMeant.checked];
  const marks = { is: { ...above.is, ...isMeant.marks }, was: { ...above.was, ...wasMeant.marks }, always: above.always };
  const same = (a: unknown, b: unknown, key?: string): boolean => sides.content(a, key) === sides.content(b, key);
  sides.left -= isMeant.size + wasMeant.size;

  const each = (forms: readonly unknown[]): OlderPage => {
    let worst: OlderPage = 'draws';
    for (const form of forms) {
      worst = worse(worst, isObject(form) ? fits(form, was, sides, { ...marks, was: above.was }) : 'refuses');
      if (worst === 'refuses') break;
    }
    return worst;
  };
  const union = unionOf(now);
  if (union) return each(union);

  let page: OlderPage = 'draws';
  for (const mark of [...MARKS, 'key'] as const) {
    const [a, b] = [marks.was[mark], marks.is[mark]];
    if (a?.content !== b?.content) page = worse(page, markPage(mark, a?.value, b?.value, marks.always));
  }
  if (page === 'refuses' || Object.keys(old).length === 0) return page;
  if (typeof now.$ref === 'string' && now.$ref === old.$ref) return Object.keys(old).every((key) => same(old[key], now[key], key)) ? page : 'refuses';
  const either = unionOf(old);
  if (either) {
    let best: OlderPage = 'refuses';
    for (const member of either) {
      const one = isObject(member) ? fits(is, member, sides, { ...marks, is: above.is }) : 'refuses';
      if (RANK[one] < RANK[best]) best = one;
      if (best === 'draws') break;
    }
    // No one form takes all of a type that is a union itself. Its own forms may each be taken by another.
    const forms = best === 'refuses' ? formsOf(now) : [];
    return forms.length > 0 ? each(forms) : best;
  }
  if (old.$ref !== undefined) {
    const [literal, given] = [literalOf(old), now.$ref === undefined ? now : literalOf(now)];
    if (literal === undefined || Object.keys(old).length > 1) return 'refuses';
    return given === undefined ? (isBinding(now) ? page : 'refuses') : fits(given, literal, sides, marks);
  }
  if (now.$ref !== undefined || now.allOf !== undefined || old.allOf !== undefined) return 'refuses';

  const values = now.const !== undefined ? [now.const] : Array.isArray(now.enum) ? (now.enum as unknown[]) : null;
  const accepted = old.const !== undefined ? [old.const] : Array.isArray(old.enum) ? (old.enum as unknown[]) : null;
  if (accepted) {
    const taken = new Set(accepted.map((value) => sides.content(value)));
    return values?.every((value) => taken.has(sides.content(value))) ? page : 'refuses';
  }
  const typeNow = now.type ?? (values?.every((value) => typeof value === 'string') ? 'string' : undefined);
  if (old.type !== undefined && typeNow !== old.type && !(typeNow === 'integer' && old.type === 'number')) return 'refuses';

  const atLeast = (key: string, sign: 1 | -1): boolean => old[key] === undefined || (typeof now[key] === 'number' && typeof old[key] === 'number' && sign * (now[key] - old[key]) >= 0);
  if (!['minimum', 'minItems', 'minLength'].every((key) => atLeast(key, 1)) || !['maximum', 'maxItems', 'maxLength'].every((key) => atLeast(key, -1))) return 'refuses';
  const closed = (schema: Json): boolean => schema.additionalProperties === false || schema.unevaluatedProperties === false;
  if (closed(old) && !closed(now)) return 'refuses';
  const read = new Set(['const', 'enum', 'type', 'items', 'properties', 'required', 'minimum', 'minItems', 'minLength', 'maximum', 'maxItems', 'maxLength', ...(closed(old) ? ['additionalProperties', 'unevaluatedProperties'] : [])]);
  if (!Object.keys(old).every((key) => read.has(key) || same(old[key], now[key], key))) return 'refuses';
  if (old.items !== undefined) page = worse(page, isObject(old.items) && isObject(now.items) ? fits(now.items, old.items, sides) : 'refuses');
  const [a, b] = [fieldsOf(now), fieldsOf(old)];
  for (const name of b.required) if (!a.required.has(name)) return 'refuses';
  for (const [name, field] of a.properties) {
    if (page === 'refuses') break;
    const before = b.properties.get(name);
    if (before === undefined) page = closed(old) ? 'refuses' : page;
    else page = worse(page, isObject(field) && isObject(before) ? fits(field, before, sides, { is: {}, was: {}, always: a.required.has(name) }) : 'refuses');
  }
  return page;
}
