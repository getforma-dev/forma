// The part of JSON Schema that a form can ask for. docs/design/agent-ui/ARCHITECTURE.md, D38, has the table. A schema is
// the agent's data: it is read to a fixed depth, and one with anything else in it gives no form.
//
// Nothing is imported here but types: what this file uses of the page is handed over (renderer/forms-kit.ts).
import type { Json } from '../engine/json.js';
import type { Kit } from '../renderer/forms-kit.js';
import type { MessageKey, Messages, Values } from '../renderer/messages.js';

/** Properties of a schema, and options of one property. */
const MAX_ENTRIES = 50;
/** Characters of a name, a title, a description or an option. A longer one would push out of sight what is asked. */
const MAX_LENGTH = 1_000;

type Schema = Readonly<Record<string, unknown>>;
/** What came of an entry: a value for the answer, no value, or a sentence for the person. */
export interface Entry { readonly value?: Json; readonly problem?: string }

/** One property as an input of the Basic Catalog. */
export interface Field {
  readonly name: string;
  readonly title: string;
  readonly description: string | undefined;
  /** The component, and its settings beside the value. */
  readonly control: Readonly<Record<string, Json>>;
  /** What the input holds at first. */
  readonly start: Json;
  read(entered: Json | undefined): Entry;
}
export interface Form {
  readonly notes: readonly string[];
  readonly fields: readonly Field[];
  /** Whether the agent wrote a title or a description, of the whole or of a property. The name of a property is a code, also when a title repeats it. */
  readonly isNamed: boolean;
}

const NOTES = ['type', 'title', 'description', 'default'];
const KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  // The first and the last change nothing about what this form sends.
  object: ['$schema', 'properties', 'required', 'additionalProperties'],
  string: ['minLength', 'maxLength', 'format'],
  number: ['minimum', 'maximum'],
  integer: ['minimum', 'maximum'],
  boolean: [],
  array: ['items', 'uniqueItems'],
};
const FORMATS = [undefined, 'email', 'date', 'date-time'];
const EMAIL = /^[^\s@.]+(?:\.[^\s@.]+)*@(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}$/u;
/** From the year 1000: a browser's control for a date may show an earlier one in another way, or not at all. */
const DATE = /^([1-9]\d{3}-\d\d-\d\d)(T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;

class Outside extends Error {}
function need(isInside: unknown): asserts isInside {
  if (!isInside) throw new Outside();
}

/**
 * What a person can tell two texts apart by: without what shows nothing, and without the ways to write one letter. The
 * empty pattern of Braille is a sign to Unicode. Letters of two scripts that look alike, as the Latin and the Cyrillic a,
 * are still two. Of a longer text only the start counts: to normalize a run of marks takes the square of its length, and a
 * message may have a million of them.
 */
export const seen = (text: string): string => text.slice(0, MAX_LENGTH).normalize('NFKC').toLowerCase().replace(/[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu, '');

/** Whether two texts have the same letters and digits, as `delete_it` and "Delete It" have. */
const isAgain = (text: string, name: string): boolean => {
  const [one, other] = [text, name].map(each => seen(each).replace(/[^\p{L}\p{M}\p{N}]/gu, ''));
  return one === other;
};

function textOf(value: unknown): string {
  need(typeof value === 'string' && value.length <= MAX_LENGTH && seen(value) !== '');
  return value;
}
const noteOf = (value: unknown): string | undefined => (value === undefined ? undefined : textOf(value));

function limitOf(value: unknown, isLength = false): number | undefined {
  need(value === undefined || (typeof value === 'number' && Number.isFinite(value) && (!isLength || (Number.isInteger(value) && value >= 0))));
  return value;
}

const fits = (value: unknown, type: unknown): value is string | number | boolean =>
  (type === 'integer' ? Number.isInteger(value) : /^(?:string|number|boolean)$/.test(typeof value) && (type === undefined || typeof value === type));

type Option = readonly [label: string, value: Json | undefined];

/** Whether the calendar has the day. A browser reads 30 February as one in March. */
const isDay = (day: string): boolean => {
  const at = Date.parse(`${day}T00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day);
};

type Say = (key: MessageKey, values?: Values) => string;

const areDistinct = (items: readonly unknown[]): boolean => new Set(items).size === items.length;

/**
 * The reader of a response schema: gives `formOf`, which makes the form for a schema, or undefined when something in it
 * is outside of the subset. The first four of the list are what it uses of the page.
 */
export function schemaReader([isObject, isPrototypeKey, jsonEquals, questionWords]: Kit): (schema: unknown, messages: Messages | undefined) => Form | undefined {
  function keep(schema: unknown, type: string, more: readonly string[] = KEYWORDS[type] ?? []): asserts schema is Schema {
    need(isObject(schema) && Object.keys(schema).every(key => NOTES.includes(key) || more.includes(key)));
  }

  /** The options that `enum` or `oneOf` lists. No two look alike, or a person could not know which one they pick. */
  function optionsOf(schema: unknown): Option[] {
    keep(schema, '', ['enum', 'oneOf']);
    const { type, enum: values, oneOf } = schema;
    const list = oneOf ?? values;
    need(Array.isArray(list) && list.length > 0 && list.length <= MAX_ENTRIES && (oneOf === undefined || values === undefined));
    return list.map((each: unknown): Option => {
      if (oneOf === undefined) {
        need(fits(each, type));
        return [textOf(String(each)), each];
      }
      need(isObject(each) && Object.keys(each).every(key => key === 'const' || key === 'title') && fits(each.const, type));
      return [textOf(each.title), each.const];
    });
  }

  /** One type or null, as many generators write what may be left out. Where the property has to be there, what is left empty goes out as null. */
  function nullable(name: string, { anyOf, ...notes }: Schema, isRequired: boolean, say: Say): Field {
    need(Array.isArray(anyOf) && !Object.hasOwn(notes, 'type'));
    const [one, ...others] = anyOf.filter(each => !jsonEquals(each, { type: 'null' })) as unknown[];
    need(isObject(one) && others.length === 0 && anyOf.length === 2 && !Object.hasOwn(one, 'anyOf'));
    const field = fieldOf(name, { ...one, ...notes }, false, say);
    return { ...field, read: entered => ({ ...(isRequired && { value: null }), ...field.read(entered) }) };
  }

  function fieldOf(name: string, schema: unknown, isRequired: boolean, say: Say): Field {
    need(isObject(schema) && !isPrototypeKey(textOf(name)));
    if (Object.hasOwn(schema, 'anyOf')) return nullable(name, schema, isRequired, say);
    const { type, title = name, default: given } = schema;
    const words = textOf(title);
    const about = { name, title: words, description: noteOf(schema.description) };
    const label = isRequired ? words : say('optional', { label: words });

    const isList = type === 'array';
    const isListed = Object.hasOwn(schema, 'enum') || Object.hasOwn(schema, 'oneOf');
    if (isList || isListed || type === 'boolean') {
      if (!isListed) keep(schema, type as string);
      need(!isList || schema.uniqueItems === undefined || typeof schema.uniqueItems === 'boolean');
      // Yes and no, and not one box to tick: a box that nobody touched looks like an answer.
      const options: Option[] = isList ? optionsOf(schema.items) : isListed ? optionsOf(schema) : [[say('yes'), true], [say('no'), false]];
      if (!isList && !isRequired) options.push([say('none'), undefined]);
      need(areDistinct(options.map(([label]) => seen(label))) && areDistinct(options.map(([, value]) => value)));
      const keysOf = (values: readonly unknown[]): string[] => options.flatMap(([, value], index) => (values.includes(value) ? [String(index)] : []));
      const wanted = isList && Array.isArray(given) ? given : [given];
      return {
        // No option is called "". A field that holds something is marked by itself as soon as its rule fails, also when nobody was in it.
        ...about, start: [...keysOf(keysOf(wanted).length === wanted.length ? wanted : isList ? [] : [undefined]), ''],
        control: { component: 'ChoicePicker', label, variant: isList ? 'multipleSelection' : 'mutuallyExclusive', options: options.map(([label], index) => ({ label, value: String(index) })) },
        read(entered) {
          const picked = options.filter((_, index) => [entered].flat().includes(String(index))).map(([, value]) => value);
          if (isList) return picked.length > 0 || isRequired ? { value: picked as Json[] } : {};
          if (picked.length === 0) return { problem: say('needed') };
          return picked[0] === undefined ? {} : { value: picked[0] };
        },
      };
    }

    need(type === 'string' || type === 'number' || type === 'integer');
    keep(schema, type);
    const { format } = schema;
    need(FORMATS.includes(format as string));
    const isText = type === 'string';
    const isDate = format === 'date' || format === 'date-time';
    const least = limitOf(isText ? schema.minLength : schema.minimum, isText);
    const most = limitOf(isText ? schema.maxLength : schema.maximum, isText);
    need(!(Number(least) > Number(most)));
    const read = (entered: Json | undefined): Entry => {
      const text = typeof entered === 'string' ? entered : '';
      if (text === '') return isRequired ? { problem: say('needed') } : {};
      let size: number;
      let value: Json = text;
      if (isText) {
        if (format === 'email' && !EMAIL.test(text)) return { problem: say('email') };
        if (isDate) {
          const [, day = '', time] = DATE.exec(text) ?? [];
          if (!isDay(day) || (format === 'date') !== (time === undefined)) return { problem: say('needed') };
        }
        size = [...text].length;
      } else {
        size = value = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*$/.test(text) ? Number(text) : NaN;
        if (!Number.isFinite(size)) return { problem: say('number') };
        if (type === 'integer' && !Number.isSafeInteger(size)) return { problem: say('whole') };
      }
      if (least !== undefined && size < least) return { problem: say(isText ? 'shortest' : 'least', { limit: least }) };
      if (most !== undefined && size > most) return { problem: say(isText ? 'longest' : 'most', { limit: most }) };
      return { value };
    };
    // One that does not fit would be sent without a word if the input cannot show it, such as 30 February.
    const start = typeof given === (isText ? 'string' : 'number') && read(String(given)).value === given ? String(given) : '';
    return {
      ...about, start, read,
      control: isDate
        // The zone in the limit is why a time that a person picks gets one: that of their clock. No earliest time, because
        // a browser counts the minutes from it, and in the year 1000 clocks were some seconds beside today's.
        ? { component: 'DateTimeInput', label, enableDate: true, ...(format === 'date' ? { min: '1000-01-01' } : { enableTime: true, max: '9998-12-31T00:00:00Z' }) }
        : { component: 'TextField', label, variant: !isText ? 'number' : (most ?? 0) > 200 || start.includes('\n') ? 'longText' : 'shortText' },
    };
  }

  /** The form for a response schema, or undefined when something in it is outside of the subset. */
  return function formOf(schema: unknown, messages: Messages | undefined): Form | undefined {
    try {
      keep(schema, 'object');
      const { type, title, description, properties = {}, required = [], additionalProperties = true } = schema;
      need(type === 'object' && isObject(properties) && typeof additionalProperties === 'boolean' && Array.isArray(required));
      const names = Object.keys(properties);
      const needed = new Set<unknown>(required);
      need(names.length <= MAX_ENTRIES && [...needed].every(name => typeof name === 'string' && Object.hasOwn(properties, name)));
      const fields = names.map(name => fieldOf(name, properties[name], needed.has(name), (key, values) => questionWords(key, messages, values).text));
      need(areDistinct(fields.map(field => seen(field.title))));
      const notes = [noteOf(title), noteOf(description)].filter(note => note !== undefined);
      return { fields, notes, isNamed: notes.length > 0 || fields.some(({ name, title, description = name }) => !isAgain(title, name) || !isAgain(description, name)) };
    } catch (error) {
      if (error instanceof Outside) return undefined;
      throw error;
    }
  }
}
