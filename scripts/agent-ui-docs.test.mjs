// The agent UI documents trace each rule to a test. Once the tickets of a row have landed, its tests must be real.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { answerFor, suitesFor } from './agent-ui-profile.mjs';

/** Tickets that are merged. Add a ticket here in the pull request that finishes it. One per line, sorted. */
const LANDED = [
  'FORMA-454',
  'FORMA-455',
  'FORMA-456',
  'FORMA-457',
  'FORMA-458',
  'FORMA-459',
  'FORMA-460',
  'FORMA-461',
  'FORMA-465',
  'FORMA-466',
  'FORMA-467',
  'FORMA-468',
  'FORMA-469',
  'FORMA-470',
  'FORMA-471',
  'FORMA-472',
  'FORMA-473',
  'FORMA-474',
  'FORMA-475',
  'FORMA-476',
  'FORMA-477',
  'FORMA-478',
  'FORMA-479',
  'FORMA-480',
  'FORMA-481',
  'FORMA-482',
  'FORMA-483',
  'FORMA-484',
  'FORMA-485',
  'FORMA-486',
  'FORMA-488',
  'FORMA-489',
  'FORMA-490',
  'FORMA-491',
  'FORMA-492',
  'FORMA-494',
  'FORMA-495',
  'FORMA-496',
  'FORMA-497',
  'FORMA-498',
  'FORMA-499',
  'FORMA-500',
  'FORMA-501',
  'FORMA-502',
  'FORMA-503',
  'FORMA-504',
  'FORMA-508',
  'FORMA-509',
  'FORMA-510',
  'FORMA-511',
  'FORMA-512',
  'FORMA-513',
  'FORMA-514',
  'FORMA-515',
  'FORMA-516',
  'FORMA-517',
  'FORMA-518',
  'FORMA-519',
  'FORMA-520',
  'FORMA-525',
  'FORMA-526',
  'FORMA-527',
  'FORMA-529',
  'FORMA-530',
  'FORMA-532',
  'FORMA-533',
  'FORMA-534',
  'FORMA-535',
  'FORMA-536',
  'FORMA-538',
  'FORMA-554',
  'FORMA-555',
  'FORMA-556',
  'FORMA-563',
  'FORMA-564',
  'FORMA-565',
  'FORMA-570',
  'FORMA-573',
  'FORMA-577',
  'FORMA-597',
  'FORMA-598',
  'FORMA-600',
  'FORMA-601',
  'FORMA-602',
  'FORMA-603',
  'FORMA-604',
  'FORMA-605',
  'FORMA-611',
  'FORMA-615',
  'FORMA-616',
  'FORMA-617',
  'FORMA-618',
  'FORMA-620',
  'FORMA-621',
  'FORMA-622',
  'FORMA-624',
  'FORMA-626',
  'FORMA-627',
  'FORMA-628',
  'FORMA-629',
  'FORMA-630',
  'FORMA-631',
  'FORMA-632',
  'FORMA-633',
  'FORMA-634',
  'FORMA-635',
  'FORMA-636',
  'FORMA-637',
  'FORMA-639',
  'FORMA-640',
  'FORMA-643',
  'FORMA-644',
  'FORMA-645',
  'FORMA-646',
  'FORMA-647',
  'FORMA-651',
  'FORMA-652',
  'FORMA-653',
  'FORMA-654',
  'FORMA-655',
  'FORMA-656',
  'FORMA-657',
  'FORMA-661',
  'FORMA-662',
  'FORMA-664',
  'FORMA-665',
  'FORMA-666',
  'FORMA-672',
  'FORMA-673',
  'FORMA-676',
  'FORMA-678',
  'FORMA-679',
  'FORMA-681',
  'FORMA-682',
  'FORMA-683',
  'FORMA-686',
  'FORMA-687',
  'FORMA-689',
  'FORMA-690',
  'FORMA-691',
  'FORMA-692',
];

/** Rows of landed tickets that name no test we can find: row id and its tickets, then the reason. */
const EXCEPTIONS = {};

const ROOT = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const isThere = path => existsSync(new URL(path, ROOT));
const DOCUMENTS = ['acceptance-matrix.md', 'SECURITY.md'];
const STREAMS = 'spec/1.0/conformance/streams';
const ADAPTER = 'conformance/core/adapter_conformance.yaml';

/** Where each harness keeps the cases it does not pass yet: the table in CONFORMANCE.md. The renderer's has no list: all of its cases must pass. */
const PENDING = {
  engine: 'packages/a2ui/tests/conformance/pending.json',
  renderer: undefined,
  validator: 'crates/forma-a2ui/tests/conformance/pending.json',
  reader: 'packages/ag-ui/tests/conformance/pending.json',
  producer: 'crates/forma-ag-ui/tests/conformance/pending.json',
};
const pendingLists = Object.fromEntries(Object.entries(PENDING).filter(([, path]) => path === undefined || isThere(path)).map(([side, path]) => [side, path === undefined ? {} : JSON.parse(read(path))]));
const pendingCases = (lists, side, suite) => Object.values(lists[side] ?? {}).flatMap(suites => suites[suite] ?? []);

/** Every table row of a document, as an object from column heading to cell. */
function rowsOf(text) {
  const rows = [];
  let headings;
  let previous;
  for (const line of text.split('\n')) {
    const cells = line.startsWith('|') ? line.split('|').slice(1, -1).map(cell => cell.trim()) : undefined;
    if (!cells) headings = undefined;
    else if (cells.every(cell => /^-+$/.test(cell))) headings = previous;
    else if (headings) {
      assert.equal(cells.length, headings.length, `as many cells as headings: ${line}`);
      rows.push(Object.fromEntries(cells.map((cell, index) => [headings[index], cell])));
    }
    previous = cells;
  }
  return rows;
}

const ticketsOf = row => row.Ticket.match(/FORMA-\d+/g) ?? [];
const quoted = text => [...text.matchAll(/`([^`]+)`/g)].map(match => match[1]);

/** What is wrong with `file` > "name" pairs. Files named side by side share the names that follow them. */
function fileProblems(citation) {
  const problems = [];
  let files = [];
  let named = false;
  for (const [, file, name] of citation.matchAll(/`([^`]+\.(?:mjs|tsx?|rs))`|"([^"]+)"/g)) {
    if (file) {
      files = named ? [file] : [...files, file];
      named = false;
      if (!isThere(file)) problems.push(`no file ${file}`);
    } else {
      named = true;
      const there = files.filter(isThere);
      // A name written with %s is a template literal in the test, so each part around it is looked for.
      const holds = path => name.split('%s').every(part => read(path).includes(part));
      if (there.length === files.length && !there.some(holds)) problems.push(`no test "${name}" in ${files.join(' or ')}`);
    }
  }
  return problems;
}

/** What is wrong with an official case: it must run on a side whose harness exists, and not be pending there. */
function caseProblems(suiteName, name, lists) {
  const runs = Object.keys(PENDING).flatMap(side => suitesFor(side)
    .filter(({ path, cases }) => (path === suiteName || path.endsWith(`/${suiteName}`)) && cases.includes(name))
    .filter(({ path }) => answerFor(side, path, name).answer === 'run')
    .map(({ path }) => ({ side, path })));
  if (runs.length === 0) return [`no case ${name} that runs in ${suiteName}`];
  const passes = ({ side, path }) => side in lists && !pendingCases(lists, side, path).includes(name);
  return runs.some(passes) ? [] : [`${suiteName} > ${name} is pending, or its harness has no pending list yet`];
}

/** What is wrong with one citation, which is the part of a cell up to a line break. */
function citationProblems(citation, lists = pendingLists) {
  const cases = [
    ...[...citation.matchAll(/\bstreams? ((?:`[\w-]+`(?:, )?)+)/g)].flatMap(match => quoted(match[1]).map(name => [STREAMS, name])),
    ...[...citation.matchAll(/\bcases? ((?:`[\w-]+`(?:, )?)+)/g)].flatMap(match => quoted(match[1]).map(name => [ADAPTER, name])),
    ...[...citation.matchAll(/`([\w/-]+\.yaml)` > ((?:`[\w-]+`(?:, )?)+)/g)].flatMap(match => quoted(match[2]).map(name => [match[1], name])),
  ];
  const namesFile = /`[^`]+\.(?:mjs|tsx?|rs)`/.test(citation);
  if (cases.length === 0 && !namesFile) return [`names no test: ${citation}`];
  return [...fileProblems(citation), ...cases.flatMap(([suite, name]) => caseProblems(suite, name, lists))];
}

/** What is wrong with a row of the suites table: each side has a harness, and nothing of the suite is pending on it. */
function suiteProblems(row, harnesses) {
  const [suite] = quoted(row.Suite);
  const letters = row.Harness.split('<br>');
  return row.Side.split('<br>').flatMap((side, index) => {
    const harness = harnesses.get(letters[index]);
    if (!harness) return [`no harness ${letters[index]}`];
    if (!suitesFor(side).some(({ path }) => path === suite)) return [`${suite} does not run on the ${side} side`];
    return [
      ...fileProblems(`${harness.File} > ${harness['Name of a test']}`),
      ...pendingCases(pendingLists, side, suite).map(name => `${suite} > ${name} is pending on the ${side} side`),
    ];
  });
}

function problemsOf(row, harnesses) {
  if ('Harness' in row) return suiteProblems(row, harnesses);
  return (row['Proved by'] ?? row.Test).split('<br>').flatMap(citation => citationProblems(citation));
}

test('LANDED is sorted and names each ticket once', () => {
  assert.deepEqual(LANDED, [...new Set(LANDED)].sort());
});

test('every test that a row of landed tickets names is there', t => {
  const wrong = [];
  const unused = new Set(Object.keys(EXCEPTIONS));
  let checked = 0;
  let waiting = 0;
  for (const document of DOCUMENTS) {
    const all = rowsOf(read(`docs/design/agent-ui/${document}`));
    const harnesses = new Map(all.filter(row => 'Name of a test' in row).map(row => [row.Harness, row]));
    const rows = all.filter(row => 'Ticket' in row);
    assert.ok(rows.length > 0, `${document} has rows with a ticket`);
    for (const row of rows) {
      const tickets = ticketsOf(row);
      assert.ok(tickets.length > 0, `${document} ${row.Id} names a ticket`);
      if (!tickets.every(ticket => LANDED.includes(ticket))) { waiting += 1; continue; }
      checked += 1;
      const problems = problemsOf(row, harnesses);
      const key = `${row.Id} ${tickets.join(' ')}`;
      if (problems.length > 0 && key in EXCEPTIONS) unused.delete(key);
      else wrong.push(...problems.map(problem => `${document} ${key}: ${problem}`));
    }
  }
  t.diagnostic(`${checked} rows checked, ${waiting} rows still waiting for a ticket`);
  assert.deepEqual(wrong, []);
  assert.deepEqual([...unused], [], 'an exception whose row is right, or gone, is removed');
});

/** What is wrong with the numbers of the decisions: one that two have, or a range at the top that ends elsewhere. */
function decisionProblems(text) {
  const numbers = [...text.matchAll(/^\*\*D(\d+)\. /gm)].map(([, number]) => Number(number));
  const twice = numbers.filter((number, index) => numbers.indexOf(number) !== index).map(number => `two decisions are D${number}`);
  const last = Number(text.match(/Decisions are numbered D1 to D(\d+)/)?.[1]);
  const highest = Math.max(...numbers);
  return last === highest ? twice : [...twice, `the text says up to D${last}, and the last decision is D${highest}`];
}

test('each decision of the architecture has a number of its own, and the text above them names the last', () => {
  assert.deepEqual(decisionProblems(read('docs/design/agent-ui/ARCHITECTURE.md')), []);
  const top = 'Decisions are numbered D1 to D2, each with its reason.';
  assert.deepEqual(decisionProblems(`${top}\n**D1. One.** Why.\n**D2. Two.** Why.`), []);
  assert.deepEqual(decisionProblems(`${top}\n**D1. One.** Why.\n**D2. Two.** Why.\n**D2. Three.** Why.`), ['two decisions are D2']);
  assert.deepEqual(decisionProblems(`${top}\n**D1. One.** Why.\n**D3. Three.** Why.`), ['the text says up to D2, and the last decision is D3']);
});

test('red: a file that is not there, and a name its own file does not hold', () => {
  assert.deepEqual(citationProblems('`scripts/agent-ui-absent.test.mjs` > "anything"'), ['no file scripts/agent-ui-absent.test.mjs']);
  const name = ['a name', 'nobody wrote'].join(' ');
  assert.deepEqual(citationProblems(`\`scripts/agent-ui-vendor.test.mjs\` > "${name}"`), [`no test "${name}" in scripts/agent-ui-vendor.test.mjs`]);
  // The name is real, but in the file cited before it.
  const real = 'one changed byte in a vendored file is reported';
  assert.deepEqual(citationProblems(`\`scripts/agent-ui-vendor.test.mjs\` > "${real}"; \`scripts/agent-ui-size.mjs\` > "${real}"`), [`no test "${real}" in scripts/agent-ui-size.mjs`]);
  assert.deepEqual(citationProblems('to be decided'), ['names no test: to be decided']);
});

test('red: an official case that is not there, is pending, or has no harness yet', () => {
  const stream = 'unknown-event-dropped';
  assert.deepEqual(citationProblems(`stream \`${stream}\``, { reader: {} }), []);
  assert.deepEqual(citationProblems(`streams \`${stream}\`, \`no-such-stream\``, { reader: {} }), [`no case no-such-stream that runs in ${STREAMS}`]);
  assert.deepEqual(citationProblems(`stream \`${stream}\``, { reader: { 'FORMA-1': { [STREAMS]: [stream] } } }), [`${STREAMS} > ${stream} is pending, or its harness has no pending list yet`]);
  assert.deepEqual(citationProblems(`stream \`${stream}\``, {}), [`${STREAMS} > ${stream} is pending, or its harness has no pending list yet`]);
  const upstream = 'upstream `expressions.yaml` > `test_expr_error_max_depth_nested_interpolations`';
  assert.deepEqual(citationProblems(upstream, { engine: {} }), []);
});
