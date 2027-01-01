// docs/design/agent-ui/BUDGETS.md says what is so: its tables are what the script prints, each number is the one that is
// held, and each test that it names is there.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { NUMBERS, PAGE, RUNS, budgetOf, numberIn, spreadOf, tableIn, tables, withTables } from './agent-ui-budgets.mjs';
import { ROOT } from './agent-ui-size.mjs';

const read = path => readFileSync(resolve(ROOT, path), 'utf8').replaceAll('\r\n', '\n');
const page = read(PAGE);

/** Where two tables differ. In those of sizes the bytes of today may be off by a fortieth, as in the guides: the ratchets hold them exactly. */
function differences(name, written, printed) {
  const [before, now] = [written, printed].map(text => text.split('\n'));
  if (before.length !== now.length) return [`${name}: ${before.length} lines, and the script prints ${now.length}`];
  const today = ['bytes', 'route'].includes(name) ? now[0].split(' | ').indexOf('Today') : -1;
  return now.flatMap((line, row) => {
    const cells = before[row].split(' | ');
    const isSame = line.split(' | ').every((cell, at) => {
      const [stands, is] = [cells[at], cell].map(text => Number(/^([\d,]+) B$/.exec(text ?? '')?.[1].replaceAll(',', '')));
      return cell === cells[at] || (at === today && Math.abs(stands - is) <= is / 40);
    });
    return isSame ? [] : [`${name}: the page says\n  ${before[row]}\nand it is\n  ${line}`];
  });
}

test('the tables of the page are what the script prints', async () => {
  const all = await tables();
  assert.deepEqual(Object.keys(all), ['bytes', 'route', 'writes', 'memory', 'conversation', 'inputs']);
  const wrong = Object.entries(all).flatMap(([name, printed]) => differences(name, tableIn(page, name), printed));
  assert.deepEqual(wrong, [], 'run: node scripts/agent-ui-budgets.mjs --write');

  // And a page that says something else is told apart.
  const other = (name, from, to) => { assert.ok(all[name].includes(from), from); return differences(name, all[name].replace(from, to), all[name]).length; };
  assert.equal(other('bytes', '68,500 B', '68,501 B'), 1);
  assert.equal(other('writes', '| 51 |', '| 50 |'), 1);
  assert.equal(other('inputs', '2,097,152 B', '2,097,153 B'), 1);
  const [, today] = /\| 68,500 B \| ([\d,]+) B \|/.exec(all.bytes), size = Number(today.replaceAll(',', ''));
  const sized = bytes => other('bytes', `| ${today} B |`, `| ${bytes.toLocaleString('en-US')} B |`);
  assert.deepEqual([sized(size - 1_000), sized(size - 3_000)], [0, 1]);
  assert.equal(differences('writes', `${all.writes}\n| one more |`, all.writes).length, 1);
  assert.equal(withTables(withTables(page, { writes: 'x' }), { writes: tableIn(page, 'writes') }), page);
});

test('every test that the page names is in the file that it names', () => {
  const named = [...page.matchAll(/`([\w./-]+\.(?:test\.ts|spec\.ts|rs))` > "([^"]+)"/g)];
  assert.ok(named.length > 30, `${named.length} tests`);
  const isThere = (file, title) => {
    const text = read(file);
    if (file.endsWith('.rs')) return text.includes(`fn ${title}(`);
    const [, prefix, what] = /^(writes no more than it has to: )(.+)$/.exec(title) ?? [];
    return prefix ? text.includes(`\`${prefix}\${what}\``) && text.includes(`'${what}'`) : text.includes(title) || text.includes(title.replaceAll("'", "\\'"));
  };
  assert.deepEqual(named.filter(([, file, title]) => !isThere(file, title)).map(([all]) => all), []);
  assert.equal(isThere('packages/a2ui/e2e/budgets.spec.ts', 'writes no more than it has to: a text that is not bound'), false);
});

test('a budget of memory is what ten runs measured, their spread, and a quarter on top', () => {
  const { memory, counts } = JSON.parse(read(NUMBERS));
  assert.deepEqual(Object.keys(memory), ['changes', 'surfaces', 'turns']);
  for (const [name, { runs, budget }] of Object.entries(memory)) assert.deepEqual([name, runs.length, budget], [name, RUNS, budgetOf(runs)]);
  for (const [name, value] of Object.entries(counts)) assert.ok(Number.isSafeInteger(value) && value > 0, name);
  assert.deepEqual(spreadOf([4, 1, 3, 2]), { median: 3, least: 1, most: 4 });
  assert.deepEqual(spreadOf([300, 100, 200]), { median: 200, least: 100, most: 300 });
  assert.equal(budgetOf([1_000, 1_100, 1_200]), 1_700);
});

test('a number is read from the code, and a name that is gone or has two numbers is an error', () => {
  assert.equal(numberIn('export const MAX_NODES = 10_000;', 'MAX_NODES'), 10_000);
  assert.equal(numberIn('const KEPT: usize = 200;\nlet x = KEPT;', 'KEPT'), 200);
  assert.equal(numberIn('  maxBytes: number;\n  maxBytes: 1_048_576,', 'maxBytes'), 1_048_576);
  assert.throws(() => numberIn('const MAX_NODES = 1;', 'MAX'), /MAX is not there/);
  assert.throws(() => numberIn('const A = 1; const B = { A: 2, };', 'A'), /more than one number: 1,2/);
});
