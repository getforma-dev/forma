// What a diff of two catalogs says (FORMA-504, src/core/catalog-diff.ts), and
// whether an older page can draw what a newer server may send. That answer is held
// against the check that a page itself runs on a message.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../scripts/bundle-knowledge.mjs';
import * as define from '../../a2ui/src/define.js';
import { catalogFromDocument } from '../../a2ui/src/testing/catalog.js';
import { check } from '../../shared/check.js';
import { catalogChanges, olderPage, sameContent, type CatalogChange, type Json } from '../src/core/catalog-diff.js';

const { action, bound, boolean, choice, date, dateTime, defineCatalog, defineComponent, integer, json, listOf, media, named, number, object, optional, rows, string } = define;
type Props = Parameters<typeof defineComponent>[0]['props'];
type About = Omit<Parameters<typeof defineComponent>[0], 'props' | 'description'>;

const document = (props: Props, about: About = {}, more: object = {}): Json =>
  defineCatalog({ catalogId: 'https://example.com/catalogs/x/v1/catalog.json', title: 'X', description: 'X.', components: { X: defineComponent({ description: 'An x.', props, ...about }) }, ...more }).document as Json;
const said = (changes: readonly CatalogChange[]): string[] => changes.map(({ where, kind, change, older_page: page }) => `${where} [${kind}] ${change} -> ${page}`);
const between = (before: Json, after: Json): string[] => said(catalogChanges(before, after));
const S = 'What it is.';

describe('what changed', () => {
  it('names components, settings, choices, required marks, formats, defaults and sentences', () => {
    const before = document({ a: [string, S], b: [optional(choice('x', 'y')), S], at: [date, S], n: [optional(integer, 1), S], gone: [optional(string), S], left: [string, S] });
    const after = document({ a: [optional(string), S], b: [choice('y', 'z'), 'Another.'], at: [dateTime, S], n: [optional(integer, 2), S], added: [optional(string), S] });
    expect(between(before, after).sort()).toEqual([
      'X.a [required] may now be left out -> refuses',
      'X.added [setting] is new and may be left out -> refuses',
      'X.at [format] the format was "date" and is "date-time" -> differently',
      'X.b [choice] can no longer be "x" -> draws',
      'X.b [choice] can now be "z" -> refuses',
      'X.b [required] is now required -> draws',
      'X.b [sentence] the sentence was "What it is." and is "Another." -> draws',
      'X.gone [setting] is gone -> draws',
      'X.left [setting] is gone -> refuses',
      'X.n [default] the default was 1 and is 2 -> differently',
    ]);
  });

  it('a default that goes where the setting is now required changes nothing for an older page', () => {
    const LOST = 'X.v [default] no longer has the default "a" -> draws';
    const REQUIRED = 'X.v [required] is now required -> draws';
    const to = (was: Props[string], is: Props[string]) => between(document({ v: was }), document({ v: is }));
    expect(to([optional(string, 'a'), S], [string, S])).toEqual([LOST, REQUIRED]);
    // The default may also stand on the fixed form of a value that may be bound.
    const written = (literal: object, more: object): Json => ({ components: { X: { properties: { v: { oneOf: [literal, { $ref: 'common_types.json#/$defs/DataBinding' }] } }, ...more } } });
    expect(between(written({ type: 'string', default: 'a' }, {}), written({ type: 'string' }, { required: ['v'] }))).toEqual([LOST, REQUIRED]);
    // Also where the type is written in another way, and in a row or an object that is compared as a whole.
    expect(olderPage(catalogChanges(document({ v: [optional(string, 'a'), S] }), document({ v: named('Tx', string, S) })))).toBe('draws');
    const inside = (field: Props[string]) => object({ id: [string, S], a: field });
    expect(olderPage(catalogChanges(document({ v: [bound(inside([optional(string, 'a'), S])), S] }), document({ v: [inside([string, S]), S] })))).toBe('draws');
    // While the setting may be left out, the page fills in its own default.
    expect(to([optional(string, 'a'), S], [optional(string), S])).toEqual(['X.v [default] no longer has the default "a" -> differently']);
    expect(olderPage(catalogChanges(document({ v: [bound(inside([optional(string, 'a'), S])), S] }), document({ v: [inside([optional(string), S]), S] })))).toBe('differently');
    // A lost address mark still counts beside it.
    expect(olderPage(catalogChanges(document({ v: [optional(media, 'a'), S] }), document({ v: [string, S] })))).toBe('differently');
  });

  it('puts what an older page may refuse first, and a sentence last', () => {
    const changes = catalogChanges(document({ a: [string, S], b: [optional(integer, 1), S], c: [optional(string), S] }), document({ a: [string, 'New.'], b: [optional(integer, 2), S], d: [string, S] }));
    expect(changes.map(({ where }) => where)).toEqual(['X.d', 'X.b', 'X.c', 'X.a']);
    expect(olderPage(changes)).toBe('refuses');
    expect(olderPage([])).toBe('draws');
  });

  it('reads the rows of a bound list, an object in a row, shared types, actions, places, checks and the catalog itself', () => {
    const list = (more: Props) => ({ rows: [bound(rows('id', { id: [string, S], cell: [object({ n: [number, S], ...more }), S] })), S] }) as Props;
    expect(between(document(list({})), document(list({ m: [optional(number), S] })))).toEqual(['X.rows.cell.m [setting] is new and may be left out -> refuses']);
    expect(between(document(list({})), document(list({ m: [number, S] })))).toEqual(['X.rows.cell.m [setting] is new and required -> refuses']);
    const tone = (...values: [string, string]) => ({ tone: named('Tone', choice(...values), S) }) as Props;
    expect(between(document(tone('a', 'b')), document(tone('a', 'c')))).toEqual(['Tone [choice] can now be "c" -> refuses', 'Tone [choice] can no longer be "b" -> draws']);
    const a = { a: [string, S] } as Props;
    expect(between(document(a, { allowedParents: ['Card'] }), document(a, { allowedParents: ['Card', 'Row'] }))).toEqual(['X [place] may now stand in Card, Row. Before: Card -> refuses']);
    expect(between(document(a), document(a, { allowedChildren: ['Card'] }))).toEqual(['X [place] may now hold Card. Before: anything -> draws']);
    expect(between(document(a, { allowedParents: ['Card'] }), document(a))).toEqual(['X [place] may now stand in anything. Before: Card -> refuses']);
    expect(between(document(a), document(a, { checks: true }))).toEqual(['X.@checks [setting] is new and may be left out -> refuses']);
    expect(between(document(a, { checks: true }), document(a))).toEqual(['X.@checks [setting] is gone -> draws']);
    expect(between(document(a), document(a, {}, { instructions: 'One.' }))).toEqual(['the catalog [sentence] the instructions is new: "One." -> draws']);
    expect(between(document(a), { ...document(a), protocolVersion: '2.0' })).toEqual(['the catalog [other] "protocolVersion" was "1.0" and is "2.0" -> refuses']);
  });

  it('says of each action what a server now hears', () => {
    const press = (event: string, context: Parameters<typeof action>[1] = {}, more: Props = {}) => document({ to: [string, S], press: [action(event, context), S], ...more } as Props);
    expect(between(press('a'), press('b'))).toEqual(['X.press [action] the event was "a" and is "b" -> draws']);
    expect(between(press('a'), press('a', { to: 'to' }))).toEqual(['X.press [action] what the event carries was {} and is {"to":{"setting":"to"}} -> draws']);
    const two = press('a', {}, { open: [action('open', { to: 'to' }), S] });
    expect(between(press('a'), two)).toContain('X.open [action] now raises the event "open" with {"to":{"setting":"to"}} -> draws');
    expect(between(two, press('a'))).toContain('X.open [action] no longer raises the event "open" with {"to":{"setting":"to"}} -> draws');
    // Whatever else the metadata says is told too, beside an action that changed.
    const metadata = (event: string, more: object): Json => ({ components: { X: { metadata: { ...more, extensions: { dev_getforma_actions: { version: 1, actions: { go: { event } } } } } } } });
    expect(between(metadata('a', {}), metadata('b', { by: 'x' })).map((line) => line.split(' ').slice(0, 4).join(' '))).toEqual(['X.go [action] the event', 'X [other] the metadata']);
  });

  it('a list that tells its rows apart by something else is drawn otherwise', () => {
    type Key = 'id' | 'label' | '@index';
    const by = (key: Key) => rows(key, { id: [string, 'The id.'], label: [string, 'The label.'] });
    const list = (key: Key): Json => document({ rows: [by(key), S] });
    const LOST = 'X.rows.id [key] rows are no longer told apart by it, and an older page leaves out a row that repeats it -> differently';
    const SENTENCE = 'X.rows.id [sentence] the sentence was "The id. No two rows share it." and is "The id." -> draws';
    expect(between(list('id'), list('@index'))).toEqual([LOST, SENTENCE]);
    expect(between(list('id'), list('label'))).toEqual([LOST, SENTENCE, 'X.rows.label [sentence] the sentence was "The label." and is "The label. No two rows share it." -> draws']);
    // An older page that counts its rows draws them all.
    expect(olderPage(catalogChanges(list('@index'), list('id')))).toBe('draws');
    // However the list is written.
    const forms: ((key: Key) => Json)[] = [list, (key) => document({ rows: [bound(by(key)), S] }), (key) => document({ rows: named('Rows', by(key), S) })];
    for (const was of forms) for (const is of forms.filter((form) => form === was || form !== forms[1])) {
      for (const key of ['label', '@index'] as const) expect(olderPage(catalogChanges(was('id'), is(key)))).toBe('differently');
      expect(olderPage(catalogChanges(was('id'), is('id')))).toBe('draws');
    }
  });

  it('an order, a layout and an id are no change, and any other difference is one', () => {
    const before = document({ a: [string, S], b: [choice('x', 'y'), S] });
    const after = { ...document({ b: [choice('y', 'x'), S], a: [string, S] }), catalogId: 'https://example.com/catalogs/x/v2/catalog.json' };
    expect(between(before, after)).toEqual([]);
    expect(sameContent(before, after)).toBe(false);

    // Upstream's own document: whatever is taken away or replaced, one change at least is told.
    const basic = readFileSync(path.join(REPO_ROOT, 'spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8');
    let tried = 0;
    const missed: string[] = [];
    const each = (node: unknown, top = false): void => {
      if (typeof node !== 'object' || node === null) return;
      for (const key of Object.keys(node)) {
        if (top && ['$id', 'catalogId'].includes(key)) continue;
        const holder = node as Record<string, unknown>;
        const was = holder[key];
        holder[key] = 'planted';
        tried++;
        if (catalogChanges(whole, copy).length === 0) missed.push(key);
        holder[key] = was;
        each(was);
      }
    };
    const [whole, copy] = [JSON.parse(basic), JSON.parse(basic)] as [Json, Json];
    expect(catalogChanges(whole, copy)).toEqual([]);
    each(copy, true);
    expect(missed).toEqual([]);
    expect(tried).toBeGreaterThan(1000);
  });

  it('a hostile document costs little and reaches no prototype', () => {
    const hostile = JSON.parse('{"catalogId":"x","components":{"__proto__":{"type":"object","properties":{"constructor":{"type":"string"},"__proto__":{"enum":["a"]}}}}}') as Json;
    const other = JSON.parse('{"catalogId":"x","components":{"__proto__":{"type":"object","properties":{"constructor":{"type":"integer"},"__proto__":{"enum":["b"]}}}}}') as Json;
    expect(between(hostile, other)).toEqual([
      '__proto__.constructor [value] the value was {"type":"string"} and is {"type":"integer"} -> refuses',
      '__proto__.__proto__ [choice] can now be "b" -> refuses',
      '__proto__.__proto__ [choice] can no longer be "a" -> draws',
    ]);
    expect(({} as Json).enum).toBeUndefined();
    // Each type is one of the type before it, twice. To compare two such chains to their ends takes 2^40 steps.
    const chain = (name: string, leaf: string) => Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`${name}${i}`, i === 0 ? { type: leaf } : { oneOf: [{ $ref: `#/$defs/${name}${i - 1}` }, { $ref: `#/$defs/${name}${i - 1}` }] }]));
    const holds = (name: string): Json => ({ $defs: { ...chain('T', 'string'), ...chain('U', 'integer') }, components: { X: { properties: { a: { $ref: `#/$defs/${name}40` } } } } });
    const started = performance.now();
    expect(olderPage(catalogChanges(holds('T'), holds('U')))).toBe('refuses');
    // One budget for the document, not one for each setting.
    const many = (name: string): Json => ({ ...holds(name), components: { X: { properties: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`a${i}`, { $ref: `#/$defs/${name}40` }])) } } });
    expect(catalogChanges(many('T'), many('U'))).toHaveLength(100);
    // Lists of 20,000 words that have none in common, as choices and as places.
    const long = (word: string): Json => {
      const list = Array.from({ length: 20_000 }, (_, i) => `${word}${i}`);
      return { components: { X: { allowedParents: list, properties: { a: { enum: list }, b: { oneOf: [{ enum: list }, { $ref: 'common_types.json#/$defs/DataBinding' }] } } } } };
    };
    expect(olderPage(catalogChanges(long('a'), long('b')))).toBe('refuses');
    // An object that cannot be made a text, where a text belongs.
    const bare = { toString: 1, valueOf: 1 };
    const odd = (value: unknown): Json => ({ components: { X: { allowedParents: [value], allOf: [{ $ref: value }], properties: { a: { $ref: value } } } } });
    expect(between(odd(bare), odd('Card'))).toContain('X [place] may now stand in Card. Before: {"toString":1,"valueOf":1} -> refuses');
    // A type that holds itself.
    const loop = (more: object): Json => ({ $defs: { Menu: { $ref: '#/$defs/Menu', ...more } }, components: { X: { properties: { m: more } } } }) as Json;
    expect(catalogChanges(loop({ $ref: '#/$defs/Menu' }), loop({ type: 'string' })).length).toBeGreaterThan(0);
    // About 0.4 seconds. Without its budget it does not end.
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('a large shared type is read once, however many settings use it', () => {
    const SETTINGS = 10_000;
    const zeros = Array.from({ length: 100_000 }, () => 0);
    const large: Record<string, Json> = {
      choices: { enum: zeros },
      members: { oneOf: zeros },
      words: Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`w${i}`, 0])),
      'a default list': { type: 'array', default: zeros },
      'a default text': { type: 'string', default: 'a'.repeat(2_000_000) },
      'a fixed form': { oneOf: [{ enum: zeros }, { $ref: 'common_types.json#/$defs/DataBinding' }] },
    };
    const uses = (T: Json, title: string): Json => ({ $defs: { T }, components: { X: { properties: Object.fromEntries(Array.from({ length: SETTINGS }, (_, i) => [`a${i}`, { $ref: '#/$defs/T', title }])) } } });
    const slow: string[] = [];
    for (const [name, T] of Object.entries(large)) {
      const [before, after] = [uses(T, 'a'), uses(structuredClone(T), 'b')];
      const started = performance.now();
      expect(catalogChanges(before, after)).toHaveLength(SETTINGS);
      const took = performance.now() - started;
      // At most 0.7 seconds on a busy machine. Read again for each setting, they take from 5 to 70.
      if (took > 4000) slow.push(`${name}: ${Math.round(took)} ms`);
    }
    expect(slow).toEqual([]);
  }, 180_000);
});

describe('another type for a value', () => {
  const Tone = named('Tone', choice('a', 'b'), S);
  const row = (fields: Props) => bound(rows('id', { id: [string, S], ...fields }));
  const PATH = { '@path': '/v' };
  /** Something of every kind that a setting of these can hold. */
  const VALUES: unknown[] = [
    undefined, null, '', 'a', 'z', 0, 1.5, 7, true, PATH, { '@call': 'f', args: {} }, {}, { other: 1 }, [], ['a'], [1], [{}], [{ id: 'a' }], [{ id: 'a', n: 1 }], [{ id: 'a', n: 1.5 }], [{ id: 'a', n: PATH }], [{ id: 1 }], { a: 'a' }, { a: 'a', b: 1 },
  ];
  /** The values that a page with this setting takes. */
  const taken = (field: Props[string]): string[] => {
    const { schema, at } = catalogFromDocument(document({ v: field })).components.X.table;
    return VALUES.filter((v) => check(schema, at, { id: 'root', component: 'X', ...(v !== undefined && { v }) }).length === 0).map((v) => JSON.stringify(v) ?? 'nothing');
  };
  const TYPES: Record<string, Props[string]> = {
    string: [string, S], boundString: [bound(string), S], optionalString: [optional(string), S], choice: [choice('a', 'b'), S], wider: [choice('a', 'b', 'z'), S], Tone,
    number: [number, S], integer: [integer, S], boundNumber: [bound(number), S], boolean: [boolean, S], boundBoolean: [bound(boolean), S],
    list: [listOf(string), S], numbers: [listOf(number), S], boundList: [bound(listOf(string)), S], json: [json, S], boundJson: [bound(json), S],
    rows: [rows('id', { id: [string, S] }), S], boundRows: [row({}), S], rowsWithNumber: [rows('id', { id: [string, S], n: [number, S] }), S], rowsWithInteger: [rows('id', { id: [string, S], n: [integer, S] }), S], boundRowsWithNumber: [row({ n: [optional(number), S] }), S],
    boundTone: [bound(Tone), S], boundNamedString: [bound(named('Tx', string, S)), S], boundNamedNumber: [bound(named('N', number, S)), S], boundNamedList: [bound(named('L', listOf(string), S)), S],
    object: [object({ a: [string, S] }), S], objectWithMore: [object({ a: [string, S], b: [optional(number), S] }), S], boundObject: [bound(object({ a: [string, S] })), S],
  };

  it('an older page takes every value that a newer server may send wherever the answer is that it draws, and no other answer is needless', () => {
    const names = Object.keys(TYPES);
    const values = new Map(names.map((name) => [name, taken(TYPES[name])]));
    const [unsafe, needless]: [string[], string[]] = [[], []];
    let draws = 0;
    for (const was of names) for (const is of names) {
      const page = olderPage(catalogChanges(document({ v: TYPES[was] }), document({ v: TYPES[is] })));
      const refused = values.get(is)!.filter((value) => !values.get(was)!.includes(value));
      if (page === 'draws') draws += 1;
      if (page === 'draws' && refused.length > 0) unsafe.push(`${was} to ${is}: ${refused.join(' ')}`);
      if (page !== 'draws' && refused.length === 0) needless.push(`${was} to ${is}`);
    }
    expect(unsafe).toEqual([]);
    expect(needless).toEqual([]);
    expect(draws).toBeGreaterThan(names.length);
    expect(draws).toBeLessThan(names.length ** 2 / 2);
  });

  const page = (was: Props[string], is: Props[string]): string => olderPage(catalogChanges(document({ v: was }), document({ v: is })));
  it('an address that is no longer marked is drawn otherwise', () => {
    expect(page([media, S], [string, S])).toBe('differently');
    expect(page([string, S], [media, S])).toBe('draws');
  });

  it('a lost address mark, format or default counts however the type is written', () => {
    const Pic = named('Pic', media, S);
    const Text = named('Tx', string, S);
    const Day = named('Day', date, S);
    const list = (field: Props[string]) => rows('id', { id: [string, S], m: field });
    const pairs: [string, Props[string], Props[string], string][] = [
      ['a shared address to a text', Pic, [string, S], 'differently'],
      ['a shared address to a shared text', Pic, Text, 'differently'],
      ['an address to a shared text', [media, S], Text, 'differently'],
      ['a bound address to a text', [bound(media), S], [string, S], 'differently'],
      ['a bound shared address to a shared text', [bound(Pic), S], Text, 'differently'],
      ['a bound shared address to a bound shared text', [bound(Pic), S], [bound(Text), S], 'differently'],
      ['a shared date to a text', Day, [string, S], 'differently'],
      ['a shared date to a date and time', Day, [dateTime, S], 'differently'],
      ['an address in bound rows to a text in fixed ones', [bound(list([media, S])), S], [list([string, S]), S], 'differently'],
      ['a shared address in bound rows to a text in fixed ones', [bound(list(Pic)), S], [list([string, S]), S], 'differently'],
      ['a list of addresses to a list of texts, through a shared type', named('Pics', listOf(media), S), [listOf(string), S], 'differently'],
      ['a default in bound rows to another in fixed ones', [bound(list([optional(string, 'a'), S])), S], [list([optional(string, 'b'), S]), S], 'differently'],
      ['a default of a shared type to another', [optional(Text, 'a'), S], [optional(string, 'b'), S], 'differently'],
      // The standard's own types for a bound value, which say in one word what the others write out.
      ['a bound date to a bound text', [bound(date), S], [bound(string), S], 'differently'],
      ['a bound address to a bound text', [bound(media), S], [bound(string), S], 'differently'],
      ['a bound shared date to a bound text', [bound(Day), S], [bound(string), S], 'differently'],
      ['a bound list of addresses to a bound list of texts', [bound(listOf(media)), S], [bound(listOf(string)), S], 'differently'],
      ['a bound choice to a bound text', [bound(choice('a')), S], [bound(string), S], 'refuses'],
      ['a bound whole number to a bound number', [bound(integer), S], [bound(number), S], 'refuses'],
      ['a bound text to a bound date', [bound(string), S], [bound(date), S], 'draws'],
      // The controls: the same meaning, written in another way.
      ['a bound shared text to a bound text', [bound(Text), S], [bound(string), S], 'draws'],
      ['a shared address to an address', Pic, [media, S], 'draws'],
      ['an address to a shared address', [media, S], Pic, 'draws'],
      ['a shared address to another shared address', Pic, named('Img', media, S), 'draws'],
      ['a bound address to an address', [bound(media), S], [media, S], 'draws'],
      ['a bound shared address to a shared address', [bound(Pic), S], Pic, 'draws'],
      ['a bound address to a bound shared address', [bound(media), S], [bound(Pic), S], 'draws'],
      ['a shared text to an address', Text, [media, S], 'draws'],
      ['a shared date to a date', Day, [date, S], 'draws'],
      ['the same address in bound rows and in fixed ones', [bound(list(Pic)), S], [list([media, S]), S], 'draws'],
      ['the same default in bound rows and in fixed ones', [bound(list([optional(string, 'a'), S])), S], [list([optional(string, 'a'), S]), S], 'draws'],
      ['a default of a shared type to the same', [optional(Text, 'a'), S], [optional(string, 'a'), S], 'draws'],
    ];
    expect(pairs.map(([name, was, is]) => `${name}: ${page(was, is)}`)).toEqual(pairs.map(([name, , , answer]) => `${name}: ${answer}`));
    // What the page does check stays refused.
    const shared = (schema: object): Json => ({ $defs: { Link: { type: 'string', format: 'uri' } }, components: { X: { properties: { v: schema } } } });
    expect(olderPage(catalogChanges(shared({ $ref: '#/$defs/Link' }), shared({ type: 'string' })))).toBe('refuses');
    // And the change is named, not only answered.
    expect(between(document({ v: Pic }), document({ v: [string, S] }))).toContain('X.v [format] no longer has the address mark "media" -> differently');
  });

  it('a word beside a shared type is read with it', () => {
    const of = (v: object): Json => ({ $defs: { T: { type: 'string' } }, components: { X: { properties: { v } } } });
    for (const $ref of ['#/$defs/T', 'common_types.json#/$defs/DynamicString']) {
      expect(olderPage(catalogChanges(of({ $ref, maxLength: 5 }), of({ $ref })))).toBe('refuses');
      expect(olderPage(catalogChanges(of({ $ref, title: 'T' }), of({ $ref })))).toBe('draws');
      expect(olderPage(catalogChanges(of({ $ref, maxLength: 5 }), of({ type: 'string' })))).toBe('refuses');
      expect(olderPage(catalogChanges(of({ $ref }), of({ type: 'string' })))).toBe('draws');
    }
    // Two of the three forms of a bound value are not all of them.
    const [binding, call] = ['DataBinding', 'FunctionCall'].map((name) => ({ $ref: `common_types.json#/$defs/${name}` }));
    const dynamic = of({ $ref: 'common_types.json#/$defs/DynamicString' });
    expect(olderPage(catalogChanges(of({ oneOf: [{ type: 'string' }, binding] }), dynamic))).toBe('refuses');
    expect(olderPage(catalogChanges(of({ oneOf: [binding, call] }), dynamic))).toBe('refuses');
    expect(olderPage(catalogChanges(of({ oneOf: [call, { type: 'string' }, binding] }), dynamic))).toBe('draws');
  });
});
