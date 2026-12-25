// @vitest-environment node
import Ajv from 'ajv/dist/2020.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { check, type Issue } from '../../shared/check.js';
import { emitCatalog, writeCatalog } from '../src/build/index.ts';
import {
  boolean, bound, children, choice, defineCatalog, defineComponent, fromDocument, inPage, keyIn, listOf, named, number, optional, rows, string, when, type JsonSchema,
} from '../src/define.ts';
import reports from './fixtures/reports/catalog.ts';
import { readJson, REPORTS, UPSTREAM } from './build/support.ts';
import { loadPage } from './build/page.ts';

const SCHEMAS = join(UPSTREAM, 'specification/v1_0/json');
const upstream = readJson(join(UPSTREAM, 'catalogs/basic/v1/catalog.json')) as unknown as { catalogId: string; components: Record<string, JsonSchema>; $defs: Record<string, JsonSchema> };
const files = emitCatalog(reports, REPORTS);
const textOf = (name: string): string => files.get(`generated/${name}`) ?? '';
const document = JSON.parse(textOf('catalog.json')) as { components: Record<string, JsonSchema> };

const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
ajv.addSchema(readJson(join(SCHEMAS, 'common_types.json')));

it('a component declared once is in the table, the document and the instructions', async () => {
  const { catalog } = await loadPage();
  expect(Object.keys(catalog.components)).toEqual(['SummaryTable', 'PeriodPicker', 'Trend']);
  const { table } = catalog.components.SummaryTable ?? {};
  expect(table?.schema[table.at]?.p).toMatchObject({ component: 'SummaryTable', title: expect.any(Number) as number, rows: expect.any(Number) as number });
  expect(table?.allowedParents).toEqual(['Surface', 'Column', 'Card']);
  expect(document.components.SummaryTable).toMatchObject({
    description: 'A table of figures, one row for each thing compared. A person can select one row.',
    required: ['component', 'title', 'rows'], allowedParents: ['Surface', 'Column', 'Card'],
    metadata: { extensions: { dev_getforma_actions: { version: 1, actions: { select: { event: 'select_row', context: { row: { setting: 'selected' } } } } } } },
  });
  expect(textOf('instructions.md')).toContain('\nSummaryTable {\n  title: DynamicString  // The heading above the table.\n');
});

it("the document validates against upstream's catalog_definition.json", () => {
  const isCatalog = ajv.compile(readJson(join(SCHEMAS, 'catalog_definition.json')));
  expect(isCatalog(document), JSON.stringify(isCatalog.errors)).toBe(true);
  expect(isCatalog(upstream)).toBe(true);
  expect(isCatalog({ ...document, componets: {} })).toBe(false);
  expect(isCatalog({ ...document, $defs: {} })).toBe(false);
});

/** Every value that is `value` with one thing about it changed: a member taken away, added, or of another kind. */
function* changes(value: unknown): Generator<unknown> {
  for (const other of [null, 5, 2.5, 'x', true, [], {}, ['x'], { '@path': '/a' }, { '@path': 5 }, { '@call': 'now', args: {} }, { '@call': 5 }]) yield other;
  if (Array.isArray(value)) for (const [index, item] of value.entries()) for (const other of changes(item)) yield value.map((each: unknown, at) => (at === index ? other : each));
  else if (typeof value === 'object' && value !== null) {
    yield { ...value, unknown: 1 };
    for (const [name, member] of Object.entries(value)) {
      yield Object.fromEntries(Object.entries(value).filter(([each]) => each !== name));
      for (const other of changes(member)) yield { ...value, [name]: other };
    }
  }
}

it('the table and a JSON Schema validator agree on every value of a corpus, right and wrong', async () => {
  const { catalog } = await loadPage();
  const address = 'https://a2ui.org/specification/v1_0/reports.json';
  ajv.addSchema({ ...document, $id: address }, address);
  const seeds: Record<string, unknown> = {
    SummaryTable: {
      id: 't', component: 'SummaryTable', title: 'T', asOf: '2026-01-31T09:30:00Z', selected: { '@path': '/selected' }, '@accessibility': { label: 'Totals' },
      rows: [{ id: 'a', label: 'A', total: 1, tone: 'good', change: { percent: 1, direction: 'up' } }, { id: 'b', label: 'B', total: 2.5 }],
      select: { event: { name: 'select_row', context: { row: { '@path': '/selected' } } } },
    },
    PeriodPicker: {
      id: 'p', component: 'PeriodPicker', label: 'L', mode: 'several', periods: [{ name: 'May', from: '2026-05-01', to: '2026-05-31' }], chosen: ['May'], most: 2, searchable: false, tone: 'plain',
      apply: { event: { name: 'compare' } }, '@checks': [{ condition: { '@path': '/ok' }, message: 'Choose one' }],
    },
    Trend: { id: 'l', component: 'Trend', points: { '@path': '/points' }, tone: 'bad' },
  };
  const verdicts = { right: 0, wrong: 0 };
  for (const [name, seed] of Object.entries(seeds)) {
    // What the message envelope does: it adds the common settings and closes the whole.
    const official = ajv.compile({ type: 'object', allOf: [{ $ref: 'https://a2ui.org/specification/v1_0/common_types.json#/$defs/ComponentCommon' }, { $ref: `${address}#/components/${name}` }], unevaluatedProperties: false });
    const { table } = catalog.components[name] ?? {};
    if (table === undefined) throw new Error(`no table for ${name}`);
    const issues = (value: unknown): Issue[] => check(table.schema, table.at, value);
    expect(issues(seed), name).toEqual([]);
    for (const value of [seed, ...changes(seed)]) {
      const right = official(value);
      expect(issues(value).length === 0, JSON.stringify(value)).toBe(right);
      verdicts[right ? 'right' : 'wrong']++;
    }
  }
  expect(verdicts.right).toBeGreaterThan(80);
  expect(verdicts.wrong).toBeGreaterThan(500);
});

it("a union may choose one of the package's own objects by JSON type, also where no union of the package does", async () => {
  const common = (name: string): JsonSchema => ({ $ref: `common_types.json#/$defs/${name}` });
  const component = (name: string, properties: JsonSchema): JsonSchema => ({ type: 'object', properties: { component: { const: name }, ...properties }, required: ['component'] });
  const address = 'https://a2ui.org/specification/v1_0/unions.json';
  const written = {
    catalogId: address,
    components: {
      Sample: component('Sample', { text: { oneOf: [{ type: 'string' }, common('DataBinding')] }, count: { oneOf: [{ type: 'integer' }, common('DataBinding')] } }),
      Raw: component('Raw', { any: { oneOf: [{ type: 'string' }, common('ComponentCommon')] } }),
    },
  };
  ajv.addSchema({ ...written, $id: address }, address);
  const folder = mkdtempSync(join(tmpdir(), 'forma-a2ui-unions-'));
  try {
    for (const name of ['Sample', 'Raw']) writeFileSync(join(folder, `${name}.ts`), `export const ${name} = () => null;\n`);
    writeCatalog(fromDocument(written, { Raw: { browserOnly: true } }), folder);
    const { catalog } = await loadPage(folder);
    const values = [...changes({ id: 'a' })];
    for (const [name, setting, wrong] of [['Sample', 'text', 5], ['Sample', 'count', 'x'], ['Raw', 'any', 5]] as const) {
      const official = ajv.compile({ $ref: `${address}#/components/${name}/properties/${setting}` });
      const { table } = catalog.components[name] ?? {};
      const at = table?.schema[table.at]?.p?.[setting];
      if (table === undefined || typeof at !== 'number') throw new Error(`no row for ${name}.${setting}`);
      for (const value of values) expect(check(table.schema, at, value).length === 0, `${name}.${setting} ${JSON.stringify(value)}`).toBe(official(value));
      expect(official(wrong)).toBe(false);
      expect(official(name === 'Raw' ? { id: 'a' } : { '@path': '/a' })).toBe(true);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

const Weight = named('Weight', number, String(upstream.$defs.Weight?.description));
/** The sentences are upstream's own, so only the vocabulary is compared. */
const sentences = (component: string): ((setting: string) => string) => {
  const schema = upstream.components[component] as { properties?: Record<string, JsonSchema>; allOf?: { properties?: Record<string, JsonSchema> }[] };
  const properties = Object.assign({}, schema.properties, ...(schema.allOf ?? []).map(part => part.properties)) as Record<string, JsonSchema>;
  return setting => String(properties[setting]?.description);
};

it("three components declared in the vocabulary are upstream's own entries", () => {
  const [picker, row, column] = [sentences('ChoicePicker'), sentences('Row'), sentences('Column')];
  const about = (name: string): string => String(upstream.components[name]?.description);
  const { document: declared } = defineCatalog({
    catalogId: 'https://example.com/v1', title: '', description: '',
    components: {
      ChoicePicker: defineComponent({
        description: about('ChoicePicker'), checks: true,
        props: {
          label: [optional(bound(string)), picker('label')],
          variant: [optional(choice('multipleSelection', 'mutuallyExclusive'), 'mutuallyExclusive'), picker('variant')],
          options: [rows('@index', { label: [bound(string), 'The text to display for this option.'], value: [string, 'The stable value associated with this option.'] }), picker('options')],
          value: [bound(listOf(string)), picker('value')],
          displayStyle: [optional(choice('checkbox', 'chips'), 'checkbox'), picker('displayStyle')],
          filterable: [optional(boolean, false), picker('filterable')],
          weight: optional(Weight),
        },
      }),
      Row: defineComponent({
        description: about('Row'),
        props: {
          children: [children, row('children')],
          justify: [optional(choice('center', 'end', 'spaceAround', 'spaceBetween', 'spaceEvenly', 'start', 'stretch'), 'start'), row('justify')],
          align: [optional(choice('start', 'center', 'end', 'stretch'), 'stretch'), row('align')],
          weight: optional(Weight),
        },
      }),
      Column: defineComponent({
        description: about('Column'),
        props: {
          children: [children, column('children')],
          justify: [optional(choice('start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly', 'stretch'), 'start'), column('justify')],
          align: [optional(choice('center', 'end', 'start', 'stretch'), 'stretch'), column('align')],
          weight: optional(Weight),
        },
      }),
    },
  }) as unknown as { document: { components: Record<string, JsonSchema>; $defs: Record<string, JsonSchema> } };
  const { ChoicePicker, Row, Column } = upstream.components;
  expect(declared.components).toEqual({ ChoicePicker, Row, Column });
  expect(declared.$defs.Weight).toEqual(upstream.$defs.Weight);
});

it("three components read from upstream's document give back upstream's own entries", async () => {
  const names = ['ChoicePicker', 'Tabs', 'Icon'];
  const components = Object.fromEntries(names.map(name => [name, upstream.components[name]]));
  const declared = fromDocument({ ...upstream, components, functions: {} }, {
    ChoicePicker: { keys: { options: 'value' }, derive: { type: when('variant', { multipleSelection: 'checkbox', mutuallyExclusive: 'radio' }) } },
    Tabs: { keys: { tabs: '@index' }, state: { open: '0' }, derive: { 'tabs.selected': keyIn('open') } },
    Icon: { derive: { path: inPage('') } },
  }, { pending: Object.fromEntries(names.map(name => [name, 'a test'])) });
  const read = emitCatalog(declared, REPORTS);
  expect((JSON.parse(read.get('generated/catalog.json') ?? '') as { components: unknown }).components).toEqual(components);
  // The Basic Catalog's own types are written by the same words, apart from the two inline schemas it gives a name.
  const basic = (await import('../src/generated/basic-types.ts?raw') as { default: string }).default;
  const [type] = /^export type IconComponent = \{[^]*?\n\};/m.exec(basic) ?? [];
  expect(type).toContain("component: 'Icon'");
  expect(read.get('generated/types.ts')).toContain(type);
});

it('no name that an author imports is one of the browser, which a file would then have twice', async () => {
  const { readFileSync } = await import('node:fs');
  const { Window } = await import('happy-dom');
  const taken = new Set(Object.getOwnPropertyNames(new Window()).filter(name => /^[A-Z]/.test(name)));
  expect(taken.has('Node')).toBe(true);
  const named = (file: string): string[] => {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    return [...[...text.matchAll(/^export (?:interface|type|const|function|class) (\w+)/gm)].map(([, name]) => name!), ...[...text.matchAll(/^export (?:type )?\{([^}]*)\}/gm)].flatMap(([, list]) => list!.split(',').map(each => each.trim().replace(/^type /, '')))];
  };
  const names = ['define.ts', 'index.ts', 'engine.ts', 'basic.ts', 'ag-ui.ts', 'approvals.ts', 'testing.ts'].flatMap(named);
  expect(names.length).toBeGreaterThan(80);
  expect(names.filter(name => taken.has(name))).toEqual([]);
});
