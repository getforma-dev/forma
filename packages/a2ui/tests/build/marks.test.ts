// @vitest-environment node
// What a setting is for, in the table that the generator writes and in the one of the test loader. The engine follows a
// child only where the table marks one, so a mark that is lost lets a cycle or a missing child through.
import { expect, it } from 'vitest';
import { check, type Schema } from '../../../shared/check.js';
import { readCatalog } from '../../src/build/read.ts';
import { buildChecks } from '../../src/build/checks.ts';
import { MARKS, ROOTS } from '../../src/build/standard.ts';
import { tableRows } from '../../src/build/typescript.ts';
import { fromDocument } from '../../src/define.ts';
import { references } from '../../src/engine/check.js';
import { A2UI_SCHEMA } from '../../src/generated/schema.js';
import { catalogFromDocument } from '../../src/testing.js';
import { REPORTS } from './support.ts';

const common = (name: string): object => ({ $ref: `common_types.json#/$defs/${name}` });
const list = (items: object): object => ({ type: 'array', items });
const id = common('ComponentId');

/** One setting for each way to write a child or an action, and what a component may hold there. */
const SETTINGS: Readonly<Record<string, readonly [schema: object, values: readonly unknown[], children: number]>> = {
  child: [common('Child'), ['b'], 1], one: [id, ['b'], 1], ids: [list(id), [['b', 'c']], 2], children: [list(common('Child')), [['b', 'c']], 2],
  either: [{ oneOf: [list(id), id] }, ['b', ['b']], 1], shared: [{ $ref: '#/$defs/Slot' }, ['b', ['b']], 1],
  many: [common('ChildList'), [['b'], { componentId: 'b', path: '/rows' }], 1],
  rows: [list({ type: 'object', properties: { name: { type: 'string' }, body: id }, required: ['name'], additionalProperties: false }), [[{ name: 'x', body: 'b' }, { name: 'y' }]], 1],
  act: [common('Action'), [{ event: { name: 'go' } }, { functionCall: { '@call': 'go' } }], 0], actOrText: [{ oneOf: [common('Action'), { type: 'string' }] }, [{ event: { name: 'go' } }, { functionCall: { '@call': 'go' } }, 'go'], 0],
  words: [common('DynamicString'), ['b', { '@path': '/b' }], 0],
};
const document = {
  catalogId: 'https://example.com/catalogs/marks/v1/catalog.json', protocolVersion: '1.0', $defs: { Slot: { oneOf: [list(id), id] } },
  components: { Own: { type: 'object', properties: { component: { const: 'Own' }, ...Object.fromEntries(Object.entries(SETTINGS).map(([name, [schema]]) => [name, schema])) }, required: ['component'] } },
};

/** The table that the generator writes for the document, as a page has it. */
function generated(): { schema: Schema; at: number } {
  // A view could not draw a setting of several shapes, so the component draws itself.
  const { model } = readCatalog(fromDocument(document, { Own: { browserOnly: true } }, { pending: { Own: 'a test' } }), REPORTS);
  const table = buildChecks(model, ['OwnComponent'], { extend: ROOTS, marks: MARKS });
  expect(table.base).toBe(A2UI_SCHEMA.length);
  const rows = new Function(`return [${tableRows(table).join('')}]`)() as Schema;
  return { schema: [...A2UI_SCHEMA, ...rows], at: table.definitions.get('OwnComponent')! };
}

it('the generator and the test loader mark the same settings, and the engine finds the same children', () => {
  const [ours, loader] = [generated(), catalogFromDocument(document).components.Own!.table];
  const marks = ({ schema, at }: { schema: Schema; at: number }, component: object): string[] => {
    const found: string[] = [];
    expect(check(schema, at, component, undefined, ({ r }, _, way) => { if (r === 'child' || r === 'children' || r === 'action') found.push(`${way.join('/')} ${r}`); }), JSON.stringify(component)).toEqual([]);
    return found;
  };
  for (const [name, [, values, children]] of Object.entries(SETTINGS)) for (const value of values) {
    const component = { id: 'a', component: 'Own', [name]: value };
    const found = references(ours, component);
    expect(found, `${name}: ${JSON.stringify(value)}`).toEqual(references(loader, component));
    expect(found).toHaveLength(children);
    expect(marks(ours, component).some(mark => mark.endsWith(' action')), name).toBe(name.startsWith('act') && value !== 'go');
    expect(marks(ours, component), name).toEqual(expect.arrayContaining(marks(loader, component).filter(mark => !mark.endsWith(' children'))));
  }
});

it("a component's own id is no child", () => {
  for (const table of [generated(), catalogFromDocument(document).components.Own!.table]) expect(references(table, { id: 'a', component: 'Own' })).toEqual([]);
});
