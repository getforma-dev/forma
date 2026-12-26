// Which schemas become a form, and that what the form sends always fits: another validator, Ajv, is the judge.
import Ajv from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { worked } from '../../../ag-ui/tests/processor-time.js';
import { seen } from '../../src/approvals/forms.js';
import { formOf, type Form, type Page } from '../../src/approvals/response-schema.js';
import { isPrototypeKey, type Json } from '../../src/engine/json.js';
import { questionWords } from '../../src/renderer/messages.js';
import { DONE, object, openPage } from './support.js';

afterEach(() => { document.body.replaceChildren(); });
/** What forms.ts hands over. */
const PAGE: Page = { say: (key, values) => questionWords(key, undefined, values).text, seen, isPrototypeKey };
const ajv = new Ajv({ strict: false });
formats.default(ajv);

/** What the form sends for these entries, or the sentences that stand at its fields. */
function answered(form: Form, entered: readonly (Json | undefined)[] = form.fields.map(({ start }) => start)): { payload: Record<string, Json> } | { problems: string[] } {
  const read = form.fields.map((field, index) => field.read(entered[index]));
  const problems = read.flatMap(({ problem }) => problem ?? []);
  return problems.length > 0 ? { problems } : { payload: Object.fromEntries(form.fields.flatMap(({ name }, index) => (read[index]!.value === undefined ? [] : [[name, read[index]!.value!]]))) };
}
const formFor = (schema: unknown): Form => {
  const form = formOf(schema, PAGE);
  if (!form) throw new Error(`no form for ${JSON.stringify(schema).slice(0, 200)}`);
  return form;
};
const one = (property: object, required = true): Record<string, unknown> => object({ a: property }, required ? ['a'] : []);

describe('inside of the subset', () => {
  // Each property, then what a person enters and what goes out. A sentence stands for an entry that does not go.
  const needed = 'Please answer this.';
  it.each<[string, object, [Json, Json | { says: string }][]]>([
    ['a text', { type: 'string' }, [['Ada', 'Ada'], [' ', ' '], ['', { says: needed }]]],
    ['a text with limits, by characters as a person counts them', { type: 'string', minLength: 2, maxLength: 3 }, [['a', { says: 'Please enter at least 2 characters.' }], ['😀😀😀', '😀😀😀'], ['abcd', { says: 'Please enter at most 3 characters.' }]]],
    ['an email address', { type: 'string', format: 'email' }, [['ada@example.com', 'ada@example.com'], ['ada', { says: 'Please enter a valid email address (e.g. user@example.com).' }], ['a..b@example.com', { says: 'Please enter a valid email address (e.g. user@example.com).' }]]],
    ['a date', { type: 'string', format: 'date' }, [['2028-02-29', '2028-02-29'], ['2027-02-29', { says: needed }], ['2027-01-01T10:00:00Z', { says: needed }]]],
    ['a moment', { type: 'string', format: 'date-time' }, [['2027-01-01T10:00:00+02:00', '2027-01-01T10:00:00+02:00'], ['2027-01-01T10:00:00', { says: needed }], ['2027-01-01', { says: needed }]]],
    ['a number', { type: 'number', minimum: 0.5, maximum: 10 }, [['2.5', 2.5], [' 3 ', 3], ['.5', 0.5], ['0.4', { says: 'Please enter 0.5 or more.' }], ['11', { says: 'Please enter 10 or less.' }], ['1,234', { says: 'Please enter a number.' }], ['0x10', { says: 'Please enter a number.' }], ['1e3', { says: 'Please enter a number.' }], ['Infinity', { says: 'Please enter a number.' }]]],
    ['a whole number', { type: 'integer' }, [['-4', -4], ['4.0', 4], ['4.5', { says: 'Please enter a whole number.' }], ['9007199254740993', { says: 'Please enter a whole number.' }]]],
    ['a yes or no', { type: 'boolean' }, [[['0'], true], [['1'], false], [[], { says: needed }]]],
    ['one of a list', { type: 'string', enum: ['small', 'large'] }, [[['1'], 'large'], [[], { says: needed }], [['7'], { says: needed }]]],
    ['one of a list of values of any kind', { enum: ['1', 1.5, true] }, [[['1'], 1.5], [['2'], true]]],
    ['one of a list with titles', { type: 'integer', oneOf: [{ const: 1, title: 'Low' }, { const: 2, title: 'High' }] }, [[['1'], 2]]],
    ['several of a list', { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c'] }, uniqueItems: true }, [[['2', '0'], ['a', 'c']], [[], []], [['0', '0'], ['a']]]],
    ['several of a list with titles', { type: 'array', items: { oneOf: [{ const: 'a', title: 'One' }, { const: 'b', title: 'Two' }] } }, [[['1'], ['b']]]],
  ])('%s', (_name, property, entries) => {
    const schema = one({ ...property, title: 'Words', description: 'More words' });
    const form = formFor(schema);
    expect(form.fields.map(({ title, description, control }) => [title, description, control.label])).toEqual([['Words', 'More words', 'Words']]);
    for (const [entered, wanted] of entries) {
      const says = (wanted as { says?: string } | null)?.says;
      const now = answered(form, [entered]);
      expect(now, JSON.stringify(entered)).toEqual(says === undefined ? { payload: { a: wanted } } : { problems: [says] });
      if ('payload' in now) expect(ajv.validate(schema, now.payload), JSON.stringify(now.payload)).toBe(true);
    }
  });

  it('what need not be answered may be left out, and says so', () => {
    const schema = object({ a: { type: 'string', title: 'Name', minLength: 2 }, b: { type: 'number' }, c: { type: 'boolean' }, d: { enum: ['x'] }, e: { type: 'string', format: 'date' }, f: { type: 'array', items: { enum: ['x'] } } });
    const form = formFor(schema);
    expect(answered(form)).toEqual({ payload: {} });
    expect(form.fields[0]!.control.label).toBe('Name (optional)');
    expect((form.fields[2]!.control.options as { label: string }[]).map(({ label }) => label)).toEqual(['Yes', 'No', 'No answer']);
    expect(ajv.validate(schema, {})).toBe(true);
    // A default that the person took out again is left out too. A list that has to be there is empty.
    const list = { type: 'array', items: { enum: ['x', 'y'] }, default: ['x'] };
    expect([answered(formFor(one(list, false))), answered(formFor(one(list, false)), [[]]), answered(formFor(one(list)), [[]])]).toEqual([{ payload: { a: ['x'] } }, { payload: {} }, { payload: { a: [] } }]);
  });

  it('one type or null is that type, and may be left out: absent if it can be, and else null', () => {
    const withNull = (type: object, more: object = {}): object => ({ anyOf: [type, { type: 'null' }], title: 'Words', ...more });
    for (const [type, entered, value] of [[{ type: 'string', maxLength: 5 }, 'Ada', 'Ada'], [{ type: 'integer' }, '4', 4], [{ type: 'boolean' }, ['1'], false], [{ enum: ['a', 'b'] }, ['1'], 'b'], [{ type: 'string', format: 'date' }, '2028-02-29', '2028-02-29'], [{ type: 'array', items: { enum: ['a', 'b'] } }, ['0'], ['a']]] as [object, Json, Json][]) {
      for (const [isRequired, empty] of [[false, {}], [true, { a: null }]] as const) {
        const schema = one(withNull(type, { default: null }), isRequired);
        const form = formFor(schema);
        expect([form.fields[0]!.title, form.fields[0]!.control.label]).toEqual(['Words', 'Words (optional)']);
        expect([answered(form), answered(form, [entered])], JSON.stringify(schema)).toEqual([{ payload: empty }, { payload: { a: value } }]);
        for (const payload of [empty, { a: value }]) expect(ajv.validate(schema, payload), JSON.stringify(payload)).toBe(true);
      }
    }
    // Null may stand first, and a default and what is wrong are as without it.
    const form = formFor(one({ anyOf: [{ type: 'null' }, { type: 'string', maxLength: 3, default: 'Ada' }] }));
    expect([answered(form), answered(form, ['Grace'])]).toEqual([{ payload: { a: 'Ada' } }, { problems: ['Please enter at most 3 characters.'] }]);
  });

  it('an object that asks for nothing is answered with an empty one', () => {
    for (const schema of [{ type: 'object' }, object({}), { type: 'object', additionalProperties: false, $schema: 'https://json-schema.org/draft/2020-12/schema' }]) expect(answered(formFor(schema))).toEqual({ payload: {} });
  });

  it('a default that fits is there from the start, and one that does not is left out', () => {
    const fits: [object, Json][] = [
      [{ type: 'string', default: 'Ada' }, 'Ada'], [{ type: 'string', default: 'two\nlines' }, 'two\nlines'], [{ type: 'number', default: 1.5 }, 1.5], [{ type: 'integer', default: 0 }, 0], [{ type: 'boolean', default: false }, false],
      [{ enum: ['a', 'b'], default: 'b' }, 'b'], [{ type: 'array', items: { enum: ['a', 'b'] }, default: ['b'] }, ['b']], [{ type: 'string', format: 'date', default: '2028-02-29' }, '2028-02-29'], [{ type: 'string', format: 'date-time', default: '2027-01-01T10:00:00Z' }, '2027-01-01T10:00:00Z'],
    ];
    for (const [property, value] of fits) expect(answered(formFor(one(property))), JSON.stringify(property)).toEqual({ payload: { a: value } });
    const not: object[] = [
      { type: 'string', default: 5 }, { type: 'string', maxLength: 1, default: 'Ada' }, { type: 'string', format: 'email', default: 'Ada' }, { type: 'number', default: '5' }, { type: 'number', maximum: 1, default: 2 }, { type: 'number', default: 1e21 }, { type: 'integer', default: 1.5 },
      { type: 'boolean', default: 'true' }, { enum: ['a', 'b'], default: 'c' }, { type: 'string', format: 'date', default: '2027-02-30' }, { type: 'string', format: 'date-time', default: '2027-02-30T10:00:00Z' }, { type: 'string', default: { __proto__: null } }, { type: 'boolean', default: null },
    ];
    for (const property of not) {
      expect(answered(formFor(one(property))), JSON.stringify(property)).toEqual({ problems: ['Please answer this.'] });
      expect(answered(formFor(one(property, false))), JSON.stringify(property)).toEqual({ payload: {} });
    }
    expect(answered(formFor(one({ type: 'array', items: { enum: ['a', 'b'] }, default: ['a', 'c'] })))).toEqual({ payload: { a: [] } });
  });

  it('a text of more than 200 characters, or with lines, has a field with lines', () => {
    const variant = (property: object): unknown => formFor(one(property)).fields[0]!.control.variant;
    expect([{ type: 'string' }, { type: 'string', maxLength: 200 }, { type: 'string', maxLength: 201 }, { type: 'string', default: 'a\nb' }, { type: 'integer' }].map(variant)).toEqual(['shortText', 'shortText', 'longText', 'longText', 'number']);
  });

  it('whatever is entered in whatever form, what goes out fits the schema', () => {
    let state = 517;
    const next = (limit: number): number => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((state / 2_147_483_648) * limit); };
    const pick = <T>(list: readonly T[]): T => list[next(list.length)]!;
    const property = (): object => (next(4) === 0 ? { anyOf: [single(), { type: 'null' }] } : single());
    const single = (): object => pick([
      () => ({ type: 'string', ...(next(2) && { minLength: next(3) }), ...(next(2) && { maxLength: 3 + next(4) }) }), () => ({ type: 'string', format: pick(['email', 'date', 'date-time']) }),
      () => ({ type: pick(['number', 'integer']), ...(next(2) && { minimum: next(5) - 2 }), ...(next(2) && { maximum: 3 + next(5) }) }), () => ({ type: 'boolean' }),
      () => ({ enum: pick([['a', 'b'], [1, 'b', false]]) }), () => ({ oneOf: [{ const: 1, title: 'x' }, { const: 'b', title: 'y' }] }), () => ({ type: 'array', items: { enum: ['a', 'b', 3] } }),
    ])();
    const words = ['', 'a', 'abc', 'abcdefgh', '1', '-1', '2.5', '1e9', '007', '+3', '5.', 'a@b.co', 'a@b', '2027-01-31', '2027-02-31', '2027-01-31T10:00:00Z', '2027-01-31T10:00:00.5-03:00', '2027-01-31T25:00:00Z', '😀'];
    const counts = { sent: 0, held: 0 };
    for (let turn = 0; turn < 4_000; turn += 1) {
      const names = Array.from({ length: 1 + next(3) }, (_, index) => `p${index}`);
      const schema = object(Object.fromEntries(names.map(name => [name, { ...property(), ...(next(3) === 0 && { default: pick([...words, 1, 2.5, true, null, ['a']]) }) }])), names.filter(() => next(2)), { additionalProperties: false });
      const form = formFor(schema);
      const now = answered(form, form.fields.map(({ control, start }) => (next(4) === 0 ? start : control.component === 'ChoicePicker' ? [String(next(4))] : pick(words))));
      if ('problems' in now) counts.held += 1;
      else {
        counts.sent += 1;
        expect(ajv.validate(schema, now.payload), `${JSON.stringify(schema)} ${JSON.stringify(now.payload)}`).toBe(true);
      }
      ajv.removeSchema();
    }
    expect(Math.min(counts.sent, counts.held)).toBeGreaterThan(500);
  });
});

const NESTED = Array.from({ length: 5_000 }).reduce<object>(inner => ({ type: 'object', properties: { a: inner } }), { type: 'string' });
const OUTSIDE: [string, unknown][] = [
  ['no object', { type: 'boolean' }], ['no type', { properties: { a: { type: 'string' } } }], ['several types', { type: ['object', 'null'] }], ['a list', [{ type: 'object' }]], ['any answer', {}],
  ['a keyword that is not known', { ...one({ type: 'string' }), minProperties: 1 }], ['a keyword in a property', one({ type: 'string', pattern: '^(a+)+$' })], ['one of our own', one({ type: 'string', 'x-label': 'a' })], ['a keyword of another type', one({ type: 'string', minimum: 1 })],
  ['a reference', { ...one({ $ref: '#/$defs/a' }), $defs: { a: { type: 'string' } } }], ['a choice of schemas', one({ anyOf: [{ type: 'string' }, { type: 'number' }] })], ['a choice of three', one({ anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }] })], ['nothing but null', one({ anyOf: [{ type: 'null' }, { type: 'null' }] })], ['a choice in a choice', one({ anyOf: [{ anyOf: [{ type: 'string' }, { type: 'null' }] }, { type: 'null' }] })],
  ['a null with more to it', one({ anyOf: [{ type: 'string' }, { type: 'null', const: null }] })], ['a type beside a choice', one({ type: 'string', anyOf: [{ type: 'string' }, { type: 'null' }] })], ['null alone', one({ type: 'null' })], ['a choice at the top', { type: 'object', oneOf: [{ required: ['a'] }] }],
  ['an object in the object', one({ type: 'object', properties: {} })], ['a list of any text', one({ type: 'array', items: { type: 'string' } })], ['a list without items', one({ type: 'array' })], ['a list of lists', one({ type: 'array', items: { type: 'array', items: { enum: ['a'] } } })],
  ['how many of a list', one({ type: 'array', items: { enum: ['a'] }, minItems: 1 })], ['another format', one({ type: 'string', format: 'uri' })], ['a format of a prototype', one({ type: 'string', format: 'constructor' })], ['a type of a prototype', one({ type: 'constructor' })],
  ['a property that nobody described', object({ a: { type: 'string' } }, ['b'])], ['one that every object has', object({ a: { type: 'string' } }, ['toString'])], ['a required list that is none', { ...one({ type: 'string' }), required: 'a' }],
  ['other properties of one kind', { ...one({ type: 'string' }), additionalProperties: { type: 'string' } }], ['a schema that is true', object({ a: true })], ['limits that nothing fits', one({ type: 'number', minimum: 2, maximum: 1 })], ['a length that is none', one({ type: 'string', minLength: -1 })], ['a limit that is a text', one({ type: 'number', minimum: '1' })],
  ['an empty list to pick from', one({ enum: [] })], ['an option of another type', one({ type: 'string', enum: ['a', 1] })], ['an option that is an object', one({ enum: [{ a: 1 }] })], ['an option that is null', one({ enum: ['a', null] })], ['an option without a title', one({ oneOf: [{ const: 1 }] })], ['an option with more in it', one({ oneOf: [{ const: 1, title: 'a', description: 'b' }] })], ['two lists', one({ enum: ['a'], oneOf: [{ const: 'a', title: 'a' }] })],
  // A person sees the two as one.
  ['a name that hides another', object({ a: { type: 'boolean', title: 'Delete the draft' }, b: { type: 'boolean', title: 'Delete the\u200b draft' } })], ['the same word, needed or not', object({ a: { type: 'string', title: 'Name' }, b: { type: 'string', title: 'Ｎame' } }, ['a'])], ['two options with one name', one({ oneOf: [{ const: 1, title: 'Keep' }, { const: 2, title: 'keep ' }] })], ['two options that a sign without a look tells apart', one({ oneOf: [{ const: false, title: 'Yes' }, { const: true, title: 'Yes\ufe0f' }] })], ['two names for one option', one({ oneOf: [{ const: 1, title: 'a' }, { const: 1, title: 'b' }] })],
  ['an option called as ours', one({ enum: ['a', 'No answer'] }, false)], ['a name that nobody sees', one({ type: 'string', title: ' \u200b\u202e' })], ...['\u2800', '\u3164', '\uffa0', '\u115f', '\u034f', '\ufe0f', '\u{e0100}', '\u00ad'].map((sign): [string, unknown] => [`a name of U+${sign.codePointAt(0)!.toString(16)}`, one({ type: 'string', title: sign })]), ['an empty name', object({ '': { type: 'string' } })], ['a title that is a number', one({ type: 'string', title: 5 })],
  ['51 properties', object(Object.fromEntries(Array.from({ length: 51 }, (_, index) => [`p${index}`, { type: 'string' }])))], ['10,000 properties', object(Object.fromEntries(Array.from({ length: 10_000 }, (_, index) => [`p${index}`, { type: 'string' }])))], ['51 options', one({ enum: Array.from({ length: 51 }, (_, index) => index) })],
  ['a title of 1 MB', one({ type: 'string', title: 'a'.repeat(1_048_576) })], ['a description of 1,001 characters', { ...one({ type: 'string' }), description: 'a'.repeat(1_001) }], ['5,000 levels', NESTED],
  ['__proto__ as a property', JSON.parse('{"type":"object","properties":{"__proto__":{"type":"boolean"},"a":{"type":"string"}},"required":["__proto__"]}')], ['constructor as a property', object({ constructor: { type: 'boolean' } })], ['__proto__ as a keyword', JSON.parse('{"type":"object","properties":{"a":{"type":"string","__proto__":{"title":"b"}}}}')],
];

describe('outside of the subset', () => {
  it.each(OUTSIDE)('%s gives no form', (_name, schema) => {
    const begun = worked();
    expect(formOf(schema, PAGE)).toBeUndefined();
    expect(worked() - begun).toBeLessThan(500);
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });

  it('50 properties, 50 options and 1,000 characters are inside', () => {
    expect(formFor(object(Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`p${index}`, { type: 'string' }])))).fields).toHaveLength(50);
    expect(formFor(one({ enum: Array.from({ length: 50 }, (_, index) => index), title: 'a'.repeat(1_000) })).fields).toHaveLength(1);
  });

  it('an unsupported schema falls back to the plain confirmation', async () => {
    for (const responseSchema of [one({ type: 'object', properties: {} }), one({ type: 'string', title: 'a'.repeat(1_000_000) }), JSON.parse('{"type":"object","properties":{"__proto__":{"type":"boolean"}}}') as Record<string, unknown>]) {
      const page = openPage();
      await page.asks({ id: 'i', message: 'Delete the spring report?', responseSchema });
      expect(page.host.querySelectorAll('input, textarea')).toHaveLength(0);
      expect(page.host.textContent).toContain('Delete the spring report?');
      expect(page.host.textContent).toContain('More was asked for than can be shown here. Your answer goes without it.');
      expect(page.presses()).toEqual(['Approve', 'Decline']);
      page.answer([DONE]);
      page.press('Approve');
      // No payload: it would claim to be what the schema asks for.
      await vi.waitFor(() => expect(page.sent()).toEqual([{ interruptId: 'i', status: 'resolved' }]));
      document.body.replaceChildren();
    }
  });
});

it('a schema that is inside is drawn whole, and what it sends fits', async () => {
  const schema = object({
    name: { type: 'string', title: 'Name', description: 'As in your passport' }, mail: { type: 'string', format: 'email' }, about: { type: 'string', maxLength: 500 }, day: { type: 'string', format: 'date' }, at: { type: 'string', format: 'date-time', default: '2027-01-31T10:00:00Z' },
    seats: { type: 'integer', default: 2 }, price: { type: 'number' }, window: { type: 'boolean', default: true }, meal: { enum: ['meat', 'fish'] }, days: { type: 'array', items: { enum: ['Mon', 'Tue'] }, default: ['Tue'] },
  }, ['name', 'window'], { title: 'Your booking', description: 'For the train' });
  const page = openPage();
  await page.asks({ id: 'i', message: 'Book it?', responseSchema: schema });
  expect([...page.host.querySelectorAll('.a2ui-text')].map(({ textContent }) => textContent).slice(0, 4)).toEqual(['Book it?', 'Your booking', 'For the train', 'As in your passport']);
  const kinds = Object.keys(schema.properties as object).map((_, index) => page.field(index).querySelector<HTMLInputElement>('input, textarea')!).map(({ localName, type }) => `${localName} ${type}`);
  expect(kinds).toEqual(['input text', 'input text', 'textarea textarea', 'input date', 'input datetime-local', 'input text', 'input text', 'input radio', 'input radio', 'input checkbox']);
  page.type(0, 'Ada');
  page.answer([DONE]);
  page.press('Send');
  await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
  const { payload } = page.sent()![0]!;
  expect(payload).toEqual({ name: 'Ada', at: '2027-01-31T10:00:00Z', seats: 2, window: true, days: ['Tue'] });
  expect(ajv.validate(schema, payload)).toBe(true);
});
