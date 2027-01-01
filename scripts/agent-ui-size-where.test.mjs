import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measureEntries } from './agent-ui-size.mjs';
import { ROWS, groupOf, leftOut, pageParts, report, rowOf } from './agent-ui-size-where.mjs';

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
  // What tsup writes around the chunks is no place for code. Most of it is the list of names that the gate's page exports.
  assert(rows.find(row => row.key === 'what joins the chunks of a package').raw < raw / 50);
});

test('a row names its modules one by one, and a module that no row names has none', () => {
  assert.equal(rowOf('a2ui:src/renderer/values.ts'), rowOf('a2ui:src/renderer/compiled.ts'));
  assert.equal(rowOf('a2ui:src/renderer/kernel.ts'), 'a2ui renderer: kernel, context with binding and checks, media, child lists, mount');
  assert.equal(rowOf('ag-ui:../shared/check.ts'), 'ag-ui: enforcement, its table and the checker');
  assert.equal(rowOf('a2ui:src/basic/Tabs.tsx'), 'a2ui basic: layout set');
  for (const module of ['a2ui:src/gallery/page.ts', 'a2ui:src/renderer/new.ts', 'a2ui:src/bridge/new.ts', 'ag-ui:src/generated/capabilities-schema.ts']) assert.equal(rowOf(module), undefined, module);
  assert.equal(new Set(ROWS.map(([row]) => row)).size, ROWS.length);
});

test('the report has a line for each group, measured as a whole, with its rows below it', async () => {
  const parts = await pageParts(), lines = report(parts);
  const groups = leftOut(parts, module => groupOf(rowOf(module)));
  assert.deepEqual(groups.map(group => group.key).sort(), [...new Set(ROWS.map(([row]) => groupOf(row)))].sort());
  let checked = 0;
  for (const { key, raw, gzip } of groups) {
    const at = lines.findIndex(line => line.trim() === `${gzip} B gzip ${String(raw).padStart(7)} B minified  ${key}`);
    assert(at > 0, `no line for the group ${key}`);
    const rows = leftOut(parts, rowOf).filter(row => row.key !== key && groupOf(row.key) === key);
    assert.deepEqual(lines.slice(at + 1, at + 1 + rows.length).map(line => line.split(' B minified  ')[1]).sort(), rows.map(row => row.key).sort());
    if (rows.length < 2) continue;
    checked += 1;
    assert.equal(rows.reduce((sum, row) => sum + row.raw, 0), raw);
    // What the rows share goes only when the whole group does, so they do not add up to it.
    assert(rows.every(row => row.gzip <= gzip) && rows.reduce((sum, row) => sum + row.gzip, 0) !== gzip, `${key} is not measured as a whole`);
  }
  assert(checked >= 4, 'four groups have several rows');
});

test('where the byte plan speaks of this script it gives no size: that would be one of today, which BUDGETS.md has', () => {
  const plan = readFileSync(new URL('../docs/design/agent-ui/ARCHITECTURE.md', import.meta.url), 'utf8').split('\n## 9. ')[1].split('\n## ')[0];
  const notes = plan.split('\n').filter(line => line.startsWith('- `node scripts/agent-ui-size-where.mjs` prints'));
  assert.equal(notes.length, 1);
  assert.doesNotMatch(notes[0], /\d,\d{3}|\d+ (?:B|bytes)\b/);
});

test('a page that loads a part later does not count it, and a module without a row is shown', async () => {
  const parts = await pageParts();
  assert(!parts.some(part => part.text.includes('https://json-schema.org/')), 'the document of a catalog is loaded only when a page asks for it');
  // What reads a pattern, by the standard's word for one that it refuses (FORMA-616), and the default icons, by one of their drawings.
  assert(!parts.some(part => part.text.includes('NESTED_QUANTIFIER')), 'what reads a pattern is loaded with the first pattern');
  assert(!parts.some(part => part.text.includes('M5 12.5l4.5 4.5L19 7.5')), 'the default icons are loaded with the first icon');
  assert(!parts.some(part => part.module === 'a2ui:src/basic/regex.ts'));
  const lines = report([...parts, { module: 'a2ui:src/renderer/new.ts', text: 'export const later="a module that nobody gave a row";' }]);
  assert(lines.some(line => line.includes('NO ROW: a2ui:src/renderer/new.ts')));
});
