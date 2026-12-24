import { createList, h } from '@getforma/core';
import { afterEach, expect, it } from 'vitest';
import { coerce, MessageProcessor, renderSurfaces, type A2uiReport, type Catalog, type ComponentImplementation } from '../../src/index.js';
import { functions } from '../../src/basic/functions.js';
import { compiled } from '../../src/renderer/compiled.js';
import { catalogFromDocument } from '../../src/testing.js';
import { optionsFor } from './options.js';

const shared = (name: string): object => ({ $ref: `common_types.json#/$defs/${name}` });
const cells = { type: 'object', properties: { id: { type: 'string' }, on: shared('DynamicBoolean'), text: shared('DynamicString') }, required: ['id', 'text'] };
const { id, components: { Table } } = catalogFromDocument({
  catalogId: 'https://example.com/catalogs/table/v1/catalog.json', protocolVersion: '1.0',
  components: { Table: { type: 'object', properties: { component: { const: 'Table' }, on: shared('DynamicBoolean'), text: shared('DynamicString'), rows: { type: 'array', items: cells } }, required: ['component', 'text'] } },
});

interface Cells { id: string; on: boolean; text: string }
const show = (props: Omit<Cells, 'id'>): unknown[] => [() => JSON.stringify([props.on, props.text])];
const draw = (props: Omit<Cells, 'id'> & { rows: Cells[] }): unknown =>
  h('div', null, h('b', null, ...show(props) as Node[]), h('ul', null, createList(() => props.rows, row => row.id, row => h('li', null, ...show(row) as Node[]) as HTMLElement)));
const { formatString } = functions;
let written = 0;
const counted: typeof formatString = { ...formatString!, execute: (...args) => { written += 1; return formatString!.execute!(...args); } };
const catalog: Catalog<ComponentImplementation> = { id, protocolVersion: '1.0', functions: { formatString: counted }, components: { Table: { ...Table!, impl: compiled({ draw, keys: { rows: 'id' } }, Table!.table) } } };

function page(properties: object, dataModel: object) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const host = document.body.appendChild(document.createElement('main'));
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  renderSurfaces(processor, host);
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: id, dataModel, components: [{ id: 'root', component: 'Table', ...properties }] } });
  const texts = (selector: string): string[] => [...host.querySelectorAll(selector)].map(({ textContent }) => textContent ?? '');
  return { processor, texts, reports: async () => { await null; return reports.map(({ code, componentId }) => [code, componentId]); } };
}
afterEach(() => document.body.replaceChildren());

// The same words as an argument of a function gets, for a property and for a cell of a list alike.
it.each([[true], ['TRUE'], ['yes'], [2], [0], [-0], [1e21], [{ valid: true }], [{ valid: false }], [[1, { b: null }]], [[]]])('%j is drawn in the type and the words that coerce gives', async value => {
  const { texts, reports } = page({ on: { '@path': '/v' }, text: { '@path': '/v' }, rows: [{ id: 'a', on: { '@path': '/v' }, text: { '@path': '/v' } }] }, { v: value });
  const { on, text } = coerce(Table!.table, { on: value, text: value });
  expect(typeof on + typeof text).toBe('booleanstring');
  expect(texts('b, li')).toEqual([JSON.stringify([on, text]), JSON.stringify([on, text])]);
  expect(await reports()).toEqual([]);
});

it('a list that names one large object in each of its rows stops at the text that one surface may draw', async () => {
  const rows = (count: number): object[] => Array.from({ length: count }, (_, index) => ({ id: `r${index}`, on: true, text: { '@path': '/large' } }));
  const large = { of: 'x'.repeat(1_000_000) };
  // What nine rows make is under ten million characters, and what a hundred make is not.
  const small = page({ on: true, text: 'title', rows: rows(9) }, { large });
  expect([small.texts('li').length, await small.reports()]).toEqual([9, []]);
  const refused = page({ on: true, text: 'title', rows: rows(100) }, { large });
  expect([refused.texts('li').length, refused.texts('b')]).toEqual([0, ['[true,"title"]']]);
  expect(await refused.reports()).toEqual([['RECURSION_LIMIT_EXCEEDED', 'root']]);
  // What was refused took no room, and the next reading may be drawn.
  refused.processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/large', value: 'short' } });
  expect(new Set(refused.texts('li'))).toEqual(new Set(['[true,"short"]']));
  expect(refused.texts('li')).toHaveLength(100);
});

it('a list with a call in each of its cells stops at the first text over the cap, before the others are written', async () => {
  const text = { '@call': 'formatString', args: { value: 'x${/large}' } };
  const rows = Array.from({ length: 3000 }, (_, index) => ({ id: `r${index}`, on: true, text }));
  const { processor, texts, reports } = page({ on: true, text: 'title', rows }, { large: 'y'.repeat(99_999) });
  expect([texts('li').length, texts('b')]).toEqual([0, ['[true,"title"]']]);
  expect(await reports()).toEqual([['RECURSION_LIMIT_EXCEEDED', 'root']]);
  // A hundred texts of 100,000 characters fit.
  expect(written).toBeLessThanOrEqual(101);
  processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/large', value: 'short' } });
  expect(texts('li')).toEqual(rows.map(() => '[true,"xshort"]'));
});
