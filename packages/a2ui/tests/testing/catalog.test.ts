import { describe, expect, it } from 'vitest';
import { breakages, readCatalogs, seeds } from '../../../../scripts/agent-ui-codegen/a2ui-corpus.mjs';
import { check, type SchemaNode } from '../../../shared/check.js';
import { A2UI_BASIC_SCHEMA, BASIC_COMPONENT, BASIC_FUNCTION_CALL } from '../../src/generated/basic-schema.js';
import { catalogFromDocument } from '../../src/testing.js';
import { readUpstreamJson } from '../conformance/suites.js';

const basic = catalogFromDocument(readUpstreamJson('catalogs/basic/v1/catalog.json'));
type Tag = 'component' | '@call';

describe('the Basic Catalog, loaded from its document', () => {
  it('has the verdict of the generated table on every value, whole or broken', () => {
    const totals = { values: 0, refused: 0 };
    const compare = (definition: string, place: number, tag: Tag, entries: typeof basic.components | typeof basic.functions): void => {
      const members = A2UI_BASIC_SCHEMA[place]!.m!;
      expect(Object.keys(entries).sort()).toEqual(Object.keys(members).sort());
      const read = new Set<string>();
      for (const seed of (seeds() as Map<string, Record<string, unknown>[]>).get(definition)!) for (const value of [seed, ...breakages(seed)]) {
        const name = String((seed as Record<Tag, unknown>)[tag]);
        const { schema, at } = entries[name]!.table;
        const [generated, loaded] = [check(A2UI_BASIC_SCHEMA, members[name]!, value), check(schema, at, value)];
        read.add(name);
        totals.values += 1;
        if (generated.length > 0) totals.refused += 1;
        if ((generated.length > 0) !== (loaded.length > 0)) expect.fail(`${JSON.stringify(value)}\n  generated: ${JSON.stringify(generated)}\n  loaded: ${JSON.stringify(loaded)}`);
      }
      expect(read.size).toBeGreaterThan(12);
    };
    compare('BasicComponent', BASIC_COMPONENT, 'component', basic.components);
    compare('BasicFunctionCall', BASIC_FUNCTION_CALL, '@call', basic.functions);
    console.log(`Basic Catalog loaded from JSON Schema: ${totals.values} values, ${totals.refused} refused by both, 0 differences`);
    expect(totals.refused).toBeGreaterThan(10_000);
    expect(totals.values - totals.refused).toBeGreaterThan(1_000);
  }, 60_000);

  it('marks what each setting is, as the generated table does', () => {
    const roles = (schema: readonly SchemaNode[], at: number): unknown[] =>
      Object.entries(schema[at]!.p!).map(([name, place]) => [name, typeof place === 'number' ? schema[place]!.r : undefined]).sort();
    const members = A2UI_BASIC_SCHEMA[BASIC_COMPONENT]!.m!;
    // min and max of a date are a dynamic text with a rule on it, which both read as the dynamic text.
    for (const [name, { table }] of Object.entries(basic.components)) expect(roles(table.schema, table.at), name).toEqual(roles(A2UI_BASIC_SCHEMA, members[name]!));
  });

  it('knows what a function returns and who may call it', () => {
    const { openUrl, required } = basic.functions;
    expect([openUrl!.returnType, openUrl!.requiresUserActivation, required!.returnType, required!.execute]).toEqual(['void', true, 'validationResult', undefined]);
  });
});

it('loads every 1.0 catalog the suites are run with', () => {
  const catalogs = readCatalogs().map(document => (document.catalogId === undefined ? { ...document, catalogId: 'urn:none' } : document));
  expect(catalogs.length).toBeGreaterThan(10);
  for (const document of catalogs) {
    const { components, functions } = catalogFromDocument(document);
    expect([Object.keys(components), Object.keys(functions)]).toEqual([Object.keys(document.components ?? {}), Object.keys(document.functions ?? {})]);
  }
});

const catalogOf = (components: object, $defs: object = {}) => catalogFromDocument({ catalogId: 'urn:own', protocolVersion: '1.0', components, $defs });
/** What a component's own table says about its settings. */
const issues = (properties: object, settings: object, $defs: object = {}): string[] => {
  const { schema, at } = catalogOf({ Own: { type: 'object', properties } }, $defs).components.Own!.table;
  return check(schema, at, { id: 'a', component: 'Own', ...settings }).map(({ kind, path }) => `${kind} ${path}`);
};

describe('a catalog of its own', () => {
  it('is closed around what it declares, with the envelope', () => {
    const { table } = catalogOf({ Box: { type: 'object', allowedParents: ['Row'], allowedChildren: [], properties: { size: { type: 'number' } } } }).components.Box!;
    expect([table.allowedParents, table.allowedChildren]).toEqual([['Row'], []]);
    const kinds = (value: object): string[] => check(table.schema, table.at, value).map(({ kind, path }) => `${kind} ${path}`);
    expect(kinds({ id: 'a', component: 'Box', size: 1, '@catalogId': 'c', '@metadata': {} })).toEqual([]);
    expect(kinds({ component: 'Row', size: 'x', other: 1 })).toEqual(['missing /id', 'value /component', 'type /size', 'unknown /other']);
  });

  it('may keep a setting named like an older envelope key', () => {
    expect(issues({ catalogId: { type: 'integer' }, checks: { type: 'array', items: { type: 'string' } } }, { catalogId: 1, checks: ['x'] })).toEqual([]);
  });

  it('may join texts, and tell objects apart by a property', () => {
    const color = { anyOf: [{ $ref: '#/$defs/Token' }, { type: 'string', pattern: '^#[0-9a-f]{6}$' }, { type: 'object', required: ['light'], properties: { light: { type: 'string' } }, additionalProperties: false }] };
    const $defs = { Token: { type: 'string', enum: ['a.b', 'c'] } };
    expect(['a.b', '#00ff00', { light: 'x' }].flatMap(value => issues({ color }, { color: value }, $defs))).toEqual([]);
    expect(['axb', '#00ff0', { dark: 'x' }, 1].map(value => issues({ color }, { color: value }, $defs))).toEqual([['pattern /color'], ['pattern /color'], ['variant /color'], ['type /color']]);
  });

  it('may hold a schema that holds itself', () => {
    const $defs = { Tree: { type: 'object', properties: { label: { type: 'string' }, below: { type: 'array', items: { $ref: '#/$defs/Tree' } } }, required: ['label'], additionalProperties: false } };
    const tree = { $ref: '#/$defs/Tree' };
    expect(issues({ tree }, { tree: { label: 'a', below: [{ label: 'b', below: [] }] } }, $defs)).toEqual([]);
    expect(issues({ tree }, { tree: { label: 'a', below: [{ below: [{ label: 1 }] }] } }, $defs)).toEqual(['missing /tree/below/0/label', 'type /tree/below/0/below/0/label']);
  });

  it('marks a component id in a setting as a reference to a child', () => {
    const id = { $ref: 'common_types.json#/$defs/ComponentId' };
    const { schema, at } = catalogOf({ Own: { type: 'object', properties: { slot: id, slots: { type: 'array', items: id } } } }).components.Own!.table;
    const { slot, slots } = schema[at]!.p!;
    expect([schema[slot as number]!.r, schema[slots as number]!.r]).toEqual(['child', 'children']);
  });

  it('keeps what a member of a union is for, however the union is written', () => {
    const common = (name: string) => ({ $ref: `common_types.json#/$defs/${name}` });
    const id = common('ComponentId');
    const $defs = { Slot: { oneOf: [{ type: 'array', items: id }, id] } };
    const properties = {
      one: { oneOf: [{ type: 'array', items: id }, id] }, named: { oneOf: [{ $ref: '#/$defs/Slot' }, { type: 'number' }] }, list: { oneOf: [common('ChildList'), id] },
      bound: { oneOf: [common('ChildList'), common('DataBinding')] }, act: { oneOf: [common('Action'), { type: 'string' }] }, text: { oneOf: [common('DynamicString'), { type: 'number' }] },
    };
    const { table } = catalogOf({ Own: { type: 'object', properties } }, $defs).components.Own!;
    /** The parts that are played below the component, each with its place. */
    const roles = (settings: object): string[] => {
      const found: string[] = [];
      expect(check(table.schema, table.at, { id: 'a', component: 'Own', ...settings }, undefined, ({ r }, _value, way) => { if (r) found.push(`${way.join('.')} ${r}`); })).toEqual([]);
      return found;
    };
    const template = { componentId: 'b', path: '/rows' };
    expect([{ one: 'b' }, { one: ['b'] }, { named: 'b' }, { named: ['b'] }, { named: 1 }].map(roles)).toEqual([['one child'], ['one children', 'one.0 child'], ['named child'], ['named children', 'named.0 child'], []]);
    expect([{ list: 'b' }, { list: ['b'] }, { list: template }].map(roles)).toEqual([['list child'], ['list children'], ['list children']]);
    expect([{ bound: ['b'] }, { bound: template }, { bound: { '@path': '/ids' } }].map(roles)).toEqual([['bound value', 'bound children'], ['bound value', 'bound children'], ['bound value']]);
    expect([{ act: { event: { name: 'go' } } }, { act: { functionCall: { '@call': 'go' } } }, { act: 'go' }].map(roles)).toEqual([['act action'], ['act action'], []]);
    expect([{ text: 'b' }, { text: 1 }].map(roles)).toEqual([['text value'], ['text value']]);
  });

  it.each([
    ['a keyword it does not read', { size: { type: 'number', multipleOf: 2 } }, /Own: the catalog loader does not read "multipleOf"/],
    ['a reference that leads nowhere', { size: { $ref: '#/$defs/Nothing' } }, /cannot follow #\/\$defs\/Nothing/],
    ['a reference to another document', { size: { $ref: 'https://example.com/other.json' } }, /cannot follow/],
    ['a rule beside a reference', { size: { $ref: 'common_types.json#/$defs/DynamicNumber', minimum: 1 } }, /rules beside/],
    ['a union it cannot decide', { size: { oneOf: [{ type: 'number', maximum: 1 }, { type: 'number', minimum: 5 }] } }, /one JSON type/],
    ['a union of a child and a plain text', { slot: { oneOf: [{ $ref: 'common_types.json#/$defs/ComponentId' }, { type: 'string', enum: ['none'] }] } }, /Own: a union joins the id of a child with another text/],
  ])('is refused with %s, and never loaded without the rule', (_name, properties, message) => {
    expect(() => catalogOf({ Own: { type: 'object', properties } })).toThrow(message);
  });

  it('must have an id', () => {
    expect(() => catalogFromDocument({ components: {} })).toThrow(/catalogId/);
    expect(() => catalogFromDocument(null)).toThrow(/catalogId/);
  });
});
