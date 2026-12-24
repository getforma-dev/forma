import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { coerce, resolveDynamic, type Catalog } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { evaluationOf, startSurface } from '../engine/support.js';

// Upstream's catalog for `direct_data_binding_and_function_call_schemas`: properties typed as a DataBinding or a FunctionCall, with no union around them.
const direct: Catalog = catalogFromDocument(JSON.parse(readFileSync(resolve(__dirname, '../../../../spec/vendor/a2ui/upstream/conformance/test_data/catalogs/direct_dynamic_catalog_v1_0.json'), 'utf8')));

it('a property typed as a binding or a call resolves', () => {
  const { surface, reports, processor } = startSurface({
    catalogId: direct.id, dataModel: { people: [{ name: 'Ada', n: 1, on: 'no' }, { name: 'Lin', n: 2, on: 'true' }] },
    components: [
      { id: 'root', component: 'Column', children: { path: '/people', componentId: 'item' } },
      { id: 'item', component: 'DirectDynamicProbe', binding: { '@path': 'name' }, count: { '@path': 'n' }, flag: { '@path': 'on' }, computed: { '@call': '@index', args: { offset: 1 } } },
    ],
  }, { catalogs: [direct] });
  expect(reports).toEqual([]);
  const table = direct.components.DirectDynamicProbe!.table;
  const row = (index: number): unknown => {
    const item = surface.component('item');
    const sent = Object.fromEntries(['binding', 'count', 'flag', 'computed'].map(name => [name, resolveDynamic(item.property(name), evaluationOf(surface, { scope: { path: `/people/${index}`, index } }))]));
    return coerce(table, sent);
  };
  expect([row(0), row(1)]).toEqual([{ binding: 'Ada', count: 1, flag: false, computed: 1 }, { binding: 'Lin', count: 2, flag: true, computed: 2 }]);
  surface.dataModel.set('/people/0/name', 'Grace');
  expect(row(0)).toMatchObject({ binding: 'Grace' });
  processor.dispose();
});
