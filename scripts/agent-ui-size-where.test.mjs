import test from 'node:test';
import assert from 'node:assert/strict';
import { measureEntries } from './agent-ui-size.mjs';
import { ROWS, leftOut, pageParts, rowOf } from './agent-ui-size-where.mjs';

test('every module of the page is in a row of the byte plan, and the rows hold the whole page', async () => {
  const parts = await pageParts(), { total } = await measureEntries();
  const modules = new Set(parts.map(part => part.module));
  assert.deepEqual([...modules].filter(module => rowOf(module) === undefined), [], 'add the module to a row of ROWS, and to section 9 of ARCHITECTURE.md');
  for (const module of ['ag-ui:src/client.ts', 'ag-ui:../shared/check.ts', 'a2ui:../shared/check.ts', 'a2ui:src/engine/topology.ts', 'a2ui:src/bridge/index.ts']) assert(modules.has(module), `${module} was not cut out of the page`);

  const raw = parts.reduce((sum, part) => sum + part.text.length, 0);
  // The cuts keep a few declarations apart that the minifier joins in the gate's page.
  assert(Math.abs(raw - total.raw) <= total.raw / 500, `the parts are ${raw} B and the page is ${total.raw} B`);
  const rows = leftOut(parts, rowOf);
  assert.equal(rows.reduce((sum, row) => sum + row.raw, 0), raw);
  assert(rows.every(row => row.gzip > 0 && row.gzip < total.gzip));
  // What tsup writes around the chunks is no place for code.
  assert(rows.find(row => row.key === 'what joins the chunks of a package').raw < raw / 100);
});

test('a row names its modules one by one, and a module that no row names has none', () => {
  assert.equal(rowOf('a2ui:src/renderer/compiled.ts'), 'a2ui renderer: compiled.ts, values.ts, gestures.ts, parts.ts');
  assert.equal(rowOf('a2ui:src/renderer/kernel.ts'), 'a2ui renderer: kernel, context, child lists, mount');
  assert.equal(rowOf('ag-ui:../shared/check.ts'), 'ag-ui: enforcement, its table and the checker');
  assert.equal(rowOf('a2ui:src/basic/Tabs.tsx'), 'a2ui basic: layout set');
  for (const module of ['a2ui:src/gallery/page.ts', 'a2ui:src/renderer/new.ts', 'a2ui:src/bridge/new.ts', 'ag-ui:src/generated/capabilities-schema.ts']) assert.equal(rowOf(module), undefined, module);
  assert.equal(new Set(ROWS.map(([row]) => row)).size, ROWS.length);
});
