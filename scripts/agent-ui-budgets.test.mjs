// docs/design/agent-ui/BUDGETS.md says what is so: its tables are what the script prints, each number is the one that is
// held, and each test that it names is there.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { NUMBERS, PAGE, RUNS, agUiLines, budgetOf, numberIn, routeTable, spreadOf, tableIn, tables, withTables } from './agent-ui-budgets.mjs';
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
  // The two lines of `@getforma/ag-ui` for a page without `conversation`: each row has the number that its test holds,
  // and a test that lost its line is an error and no empty cell.
  const held = read('packages/ag-ui/tests/size.test.ts');
  const lines = await agUiLines();
  assert.equal(lines.length, 2);
  for (const [what, budget, , test] of lines) {
    const [, title] = /> "(.+)"$/.exec(test);
    const [, line] = /toBeLessThanOrEqual\(([\d_]+)\)/.exec(held.split(`it('${title}'`)[1].split('\n  it(')[0]);
    assert.equal(budget, `${Number(line.replaceAll('_', '')).toLocaleString('en-US')} B`, what);
    // And it names the page that is measured: every function with which that one is made, but for what only reads them.
    const [, names] = /page\(`([^`]+)`\)/.exec(held.split(`it('${title}'`)[1]);
    const made = names.replace('${DRAWS}', /const DRAWS = '([^']+)';/.exec(held)[1]).split(', ').filter(name => !name.startsWith('select'));
    assert.deepEqual([...what.matchAll(/`(\w+)\(\)`/g)].map(([, name]) => name).sort(), made.sort(), what);
    assert.ok(tableIn(page, 'bytes').includes(`| ${what} | ${budget} |`), what);
    assert.equal(other('bytes', `| ${what} | ${budget} |`, `| ${what} | 1 B |`), 1);
  }
  await assert.rejects(agUiLines(held.replace('toBeLessThanOrEqual(9_900)', 'toBeLessThan(9_901)')), /has a line and one page, or two to compare/);
  assert.equal(other('inputs', '2,097,152 B', '2,097,153 B'), 1);
  const [, today] = /\| 68,500 B \| ([\d,]+) B \|/.exec(all.bytes), size = Number(today.replaceAll(',', ''));
  const sized = bytes => other('bytes', `| ${today} B |`, `| ${bytes.toLocaleString('en-US')} B |`);
  assert.deepEqual([sized(size - 1_000), sized(size - 3_000)], [0, 1]);
  // What all script of a route may take is given in its parts, so our own code can change by some bytes there too.
  const route = (agentUi, page = 76_800) => {
    const javascript = page + Math.min(agentUi, 68_500);
    return routeTable({ agentUi: { gzip: agentUi }, forma: { gzip: 24_352 }, javascript: { gzip: 26_651 + agentUi }, ceilings: { agentUi: 68_500, forma: 31_000, javascript },
      budget: { metrics: { agentUi: { default: { warning: 67_130 } }, javascript: { default: { warning: Math.floor(javascript * 0.9) } } } } });
  };
  assert.ok(route(65_827).includes('| 90 % of what stops it | 76,800 B and the agent UI code that the route has | 92,478 B |'), route(65_827));
  assert.deepEqual([differences('route', route(65_827), route(65_837)), differences('route', route(68_490), route(68_510))], [[], []]);
  assert.equal(differences('route', route(65_827), route(65_827, 76_801)).length, 1);
  assert.equal(differences('writes', `${all.writes}\n| one more |`, all.writes).length, 1);
  assert.equal(withTables(withTables(page, { writes: 'x' }), { writes: tableIn(page, 'writes') }), page);
});

test('every test that the page names is in the file that it names, and the one of a conversation speaks as the page does', () => {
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

  const spec = read('packages/a2ui/e2e/budgets.spec.ts');
  const counted = tableIn(page, 'conversation').split('\n').slice(2).map(line => line.split(' | ')[0].slice(2));
  assert.equal(counted.length, 3);
  assert.deepEqual(counted.filter(what => !spec.includes(`'${what}'`)), []);
});

test('a budget of memory is what ten runs measured, their spread, and a quarter on top, and never less than 1,000 B', () => {
  const { memory, counts } = JSON.parse(read(NUMBERS));
  assert.deepEqual(Object.keys(memory), ['changes', 'surfaces', 'turns']);
  for (const [name, { runs, budget }] of Object.entries(memory)) assert.deepEqual([name, runs.length, budget], [name, RUNS, budgetOf(runs)]);
  for (const [name, value] of Object.entries(counts)) assert.ok(Number.isSafeInteger(value) && value > 0, name);
  assert.deepEqual(spreadOf([4, 1, 3, 2]), { median: 3, least: 1, most: 4 });
  assert.deepEqual(spreadOf([300, 100, 200]), { median: 200, least: 100, most: 300 });
  assert.equal(budgetOf([1_000, 1_100, 1_200]), 1_700);
  assert.deepEqual([budgetOf([0, 0, 0]), budgetOf([-12, 0, 40])], [1_000, 1_000]);
});

test('a number is read from the code, and a name that is gone or has two numbers is an error', () => {
  assert.equal(numberIn('export const MAX_NODES = 10_000;', 'MAX_NODES'), 10_000);
  assert.equal(numberIn('const KEPT: usize = 200;\nlet x = KEPT;', 'KEPT'), 200);
  assert.equal(numberIn('  maxBytes: number;\n  maxBytes: 1_048_576,', 'maxBytes'), 1_048_576);
  assert.throws(() => numberIn('const MAX_NODES = 1;', 'MAX'), /MAX is not there/);
  assert.throws(() => numberIn('const A = 1; const B = { A: 2, };', 'A'), /more than one number: 1,2/);
});
