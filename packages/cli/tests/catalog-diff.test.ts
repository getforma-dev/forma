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
      'X.added [setting] is new -> refuses',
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

  it('puts what an older page may refuse first, and a sentence last', () => {
    const changes = catalogChanges(document({ a: [string, S], b: [optional(integer, 1), S], c: [optional(string), S] }), document({ a: [string, 'New.'], b: [optional(integer, 2), S], d: [string, S] }));
    expect(changes.map(({ where }) => where)).toEqual(['X.d', 'X.b', 'X.c', 'X.a']);
    expect(olderPage(changes)).toBe('refuses');
    expect(olderPage([])).toBe('draws');
  });

  it('reads the rows of a bound list, an object in a row, shared types, actions, places, checks and the catalog itself', () => {
    const list = (more: Props) => ({ rows: [bound(rows('id', { id: [string, S], cell: [object({ n: [number, S], ...more }), S] })), S] }) as Props;
    expect(between(document(list({})), document(list({ m: [optional(number), S] })))).toEqual(['X.rows.cell.m [setting] is new -> refuses']);
    const tone = (...values: [string, string]) => ({ tone: named('Tone', choice(...values), S) }) as Props;
    expect(between(document(tone('a', 'b')), document(tone('a', 'c')))).toEqual(['Tone [choice] can now be "c" -> refuses', 'Tone [choice] can no longer be "b" -> draws']);
    const press = (event: string) => ({ press: [action(event), S] }) as Props;
    expect(between(document(press('a')), document(press('b')))).toEqual(['X [action] what its actions carry is another -> draws']);
    const a = { a: [string, S] } as Props;
    expect(between(document(a, { allowedParents: ['Card'] }), document(a, { allowedParents: ['Card', 'Row'] }))).toEqual(['X [place] may stand in Card, Row, and before Card -> refuses']);
    expect(between(document(a), document(a, { allowedChildren: ['Card'] }))).toEqual(['X [place] may hold Card, and before anything -> draws']);
    expect(between(document(a), document(a, { checks: true }))).toEqual(['X.@checks [setting] is new -> refuses']);
    expect(between(document(a, { checks: true }), document(a))).toEqual(['X.@checks [setting] is gone -> draws']);
    expect(between(document(a), document(a, {}, { instructions: 'One.' }))).toEqual(['the catalog [sentence] the instructions is new: "One." -> draws']);
    expect(between(document(a), { ...document(a), protocolVersion: '2.0' })).toEqual(['the catalog [other] "protocolVersion" was "1.0" and is "2.0" -> refuses']);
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
    // A type that holds itself.
    const loop = (more: object): Json => ({ $defs: { Menu: { $ref: '#/$defs/Menu', ...more } }, components: { X: { properties: { m: more } } } }) as Json;
    expect(catalogChanges(loop({ $ref: '#/$defs/Menu' }), loop({ type: 'string' })).length).toBeGreaterThan(0);
    expect(performance.now() - started).toBeLessThan(5000);
  });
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

  it('an address that is no longer marked is drawn otherwise', () => {
    const page = (was: Props[string], is: Props[string]): string => olderPage(catalogChanges(document({ v: was }), document({ v: is })));
    expect(page([media, S], [string, S])).toBe('differently');
    expect(page([string, S], [media, S])).toBe('draws');
  });
});
