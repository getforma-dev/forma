// What the agent UI is held to, in one place: bytes, the limits of a route, the writes of a change, memory, and what may
// come in. docs/design/agent-ui/BUDGETS.md is the page that says why, and its tables are what this prints.
//
//   npm run build && node scripts/agent-ui-budgets.mjs    print the tables
//   node scripts/agent-ui-budgets.mjs --write             put them into the page
//   node scripts/agent-ui-budgets.mjs --measure           first count the writes and measure the memory again, ten runs
//                                                         in Chromium, and set their budgets from that
//
// Nothing here is a limit of its own. Each number is read from where it is held: a constant of the code, a ratchet, or
// packages/a2ui/e2e/budgets.json, which only --measure writes.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APART, CEILING_GZIP, RATCHETS, ROOT, bundle, measure, measureEntries } from './agent-ui-size.mjs';

export const PAGE = 'docs/design/agent-ui/BUDGETS.md';
export const NUMBERS = 'packages/a2ui/e2e/budgets.json';
export const RUNS = 10;
const SPEC = 'packages/a2ui/e2e/budgets.spec.ts';

const read = path => readFileSync(resolve(ROOT, path), 'utf8');
const count = value => value.toLocaleString('en-US');
const bytes = value => `${count(value)} B`;
/** A test, as the page names one: its file and its title. */
const test = (file, title) => `\`${file}\` > "${title}"`;
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map(cells => `| ${cells.join(' | ')} |`).join('\n');

/** The least budget of memory: where nothing is kept, a quarter of it would leave no room for another build of the browser. */
const LEAST = 1_000;
/** What memory may grow by: what it grows by today and the spread of the runs, a quarter on top, in full hundreds of bytes. */
export function budgetOf(runs) {
  const { median, least, most } = spreadOf(runs);
  return Math.max(LEAST, Math.ceil((median + most - least) * 1.25 / 100) * 100);
}
export function spreadOf(runs) {
  const sorted = runs.toSorted((a, b) => a - b), half = sorted.length / 2;
  return { median: Math.round((sorted[Math.ceil(half) - 1] + sorted[Math.floor(half)]) / 2), least: sorted[0], most: sorted.at(-1) };
}

/** The number that a constant or a default of the code has. */
export function numberIn(text, name) {
  const found = [...text.matchAll(new RegExp(`\\b${name}(?:: \\w+)?(?: =|:) ([\\d_]+)[;,]`, 'g'))].map(([, digits]) => Number(digits.replaceAll('_', '')));
  assert.equal(new Set(found).size, 1, `${name} is ${found.length ? `more than one number: ${found}` : 'not there'}`);
  return found[0];
}

/** What counts of the DOM are of, with the title that the browser test has for each. */
const WRITES = {
  text: 'a text that is bound',
  row: 'the text of a row, in a list of a hundred',
  cell: 'a cell, in a table of three hundred rows',
  added: 'a new row in the middle of a list of a hundred that names its key',
  addedWithoutKey: 'a new row in the middle of a list of a hundred without a key',
  check: 'a button that a check turns off',
  painted: 'a surface that is painted again with one difference',
};
const CONVERSATION = 'keeps of a conversation of 200 turns what was said, and of its screen no more than the last paint and 200 changes';
const MEMORY = {
  changes: { what: 'From 1,000 to 10,000 changes of one surface', each: 9_000, title: 'holds no more after 10,000 changes of one surface than after 1,000' },
  surfaces: { what: 'From 250 to 1,000 surfaces that came and went', each: 750, title: 'holds no more after 1,000 surfaces that came and went than after 250' },
  turns: { what: 'From 1 to 200 turns of a conversation', each: 199, title: CONVERSATION },
};
const KEPT = { messages: 'Messages in the store', log: 'The longest log of the screen, in messages', characters: 'Characters of all messages, as JSON' };

/** What comes in from outside: what it is, the file and the constant that hold it, the unit, and the test on it. */
const INPUTS = [
  ['One event, as the page reads it', 'packages/ag-ui/src/limits.ts', 'maxEventBytes', 'B', 'packages/ag-ui/tests/reader/caps.test.ts', 'cap %s: one over ends the run with %s, and exactly at the cap passes'],
  ['One event with a surface, as the server writes it', 'crates/forma-a2ui/src/surface.rs', 'MAX_EVENT', 'B', 'crates/forma-a2ui/tests/agui.rs', 'a_surface_that_does_not_fit_into_one_event_is_refused_and_changes_nothing'],
  ['One response', 'packages/ag-ui/src/limits.ts', 'maxResponseBytes', 'B', 'packages/ag-ui/tests/reader/caps.test.ts', 'cap %s: one over ends the run with %s, and exactly at the cap passes'],
  ['Events in one response', 'packages/ag-ui/src/limits.ts', 'maxResponseEvents', '', 'packages/ag-ui/tests/reader/caps.test.ts', 'cap %s: one over ends the run with %s, and exactly at the cap passes'],
  ['The log of a surface on the page, in messages. After that the page asks for a whole paint', 'packages/a2ui/src/bridge/index.ts', 'MAX_MESSAGES', '', 'packages/a2ui/tests/bridge/activities.test.ts', 'names a surface with up to 200 messages in its activity, and after that asks for a new start'],
  ['The same log, in JSON values', 'packages/a2ui/src/bridge/index.ts', 'MAX_VALUES', '', 'packages/a2ui/tests/bridge/activities.test.ts', 'names a surface with up to 50,000 values in its activity, so that a change of as many still fits'],
  ['The log of a surface on the server, in messages with changes', 'crates/forma-a2ui/src/agui.rs', 'MAX_CHANGES', '', 'crates/forma-a2ui/tests/agui.rs', 'the_log_of_a_surface_stays_under_its_bound_after_10_000_changes'],
  ['The same log, as the one event that gives it to a page that is loaded again', 'crates/forma-a2ui/src/agui.rs', 'MAX_KEPT', 'B', 'crates/forma-a2ui/tests/agui.rs', 'a_change_goes_out_only_while_the_thread_can_keep_the_activity_with_it'],
  ['A thread: messages that the server keeps', 'crates/forma-ag-ui/src/store.rs', 'KEPT_MESSAGES', '', 'crates/forma-ag-ui/tests/thread_store.rs', 'a_thread_keeps_a_bounded_history'],
  ['A thread: what these messages take', 'crates/forma-ag-ui/src/store.rs', 'KEPT_BYTES', 'B', 'crates/forma-ag-ui/tests/thread_store.rs', 'a_thread_keeps_a_bounded_history'],
  ['A request', 'crates/forma-ag-ui/src/limits.rs', 'body_bytes', 'B', 'crates/forma-ag-ui/tests/limits.rs', 'a_body_one_byte_over_the_cap_gets_413_and_no_stream'],
  ['The data of all surfaces that a request brings back', 'crates/forma-a2ui/src/returned_data.rs', 'MAX_RETURNED', 'B', 'crates/forma-a2ui/tests/returned_data_model.rs', 'a_returned_data_model_over_the_cap_or_for_an_unknown_surface_is_refused'],
  ['A dataset: the rows that are placed, unless the application names another number', 'crates/forma-a2ui/src/dataset.rs', 'ROWS', '', 'crates/forma-a2ui/tests/dataset.rs', 'a_table_is_cut_when_it_is_placed_and_says_how_many_rows_there_are'],
  ['Components in one surface', 'packages/a2ui/src/engine/limits.ts', 'MAX_COMPONENTS', '', 'packages/a2ui/tests/validation/caps.test.ts', 'the 10,001st component and the 33rd surface are refused'],
  ['Live surfaces', 'packages/a2ui/src/engine/limits.ts', 'MAX_SURFACES', '', 'packages/a2ui/tests/validation/caps.test.ts', 'the 10,001st component and the 33rd surface are refused'],
  ['Nodes of one drawing, each row of a template counted', 'packages/a2ui/src/engine/limits.ts', 'MAX_NODES', '', 'packages/a2ui/tests/validation/caps.test.ts', 'nested templates past 10,000 expanded nodes are refused before any node is built'],
  ['Places in the data that one drawing listens to', 'packages/a2ui/src/engine/limits.ts', 'MAX_SUBSCRIPTIONS', '', 'packages/a2ui/e2e/bounds.spec.ts', 'places in the data: of 9,998 rows that each listen to a thousand, 99 do, and the 100,000 subscriptions are not passed'],
  ['The HTML of one surface that a server draws', 'crates/forma-a2ui/src/ssr/mod.rs', 'MAX_HTML', 'B', 'crates/forma-a2ui/tests/ssr/caps.rs', 'a_surface_past_the_html_cap_is_refused_and_one_at_the_cap_is_written'],
  ['Events that the inspector keeps, in development only', 'packages/a2ui/src/inspector/log.ts', 'MAX_EVENTS', '', 'packages/a2ui/tests/inspector/recording.test.ts', 'keeps the last ten thousand of each, and still begins where the first kept one found the page'],
];

/**
 * The two lines of `@getforma/ag-ui` for a page that goes without `conversation`. Each is read from its test: the number,
 * and the names that the test has a page export, which are measured here as the test measures them.
 */
const AG_UI = 'packages/ag-ui/tests/size.test.ts';
const AG_UI_LINES = [
  ['A page of `@getforma/ag-ui` alone that names `text()`, `steps()` and `activities()`', 'text(), steps() and activities() together stay under the line of the byte plan'],
  ['What the tools and a registry add to a page with `text()`, `activities()`, `snapshots()` and `interrupts()`, before the first call of a tool', 'what a page with tools and a registry carries from the start stays under its line'],
];
export async function agUiLines(text = read(AG_UI)) {
  const [, draws] = /const DRAWS = '([^']+)';/.exec(text) ?? [];
  assert(draws, `${AG_UI} has no DRAWS`);
  const size = async names => measure((await bundle(`export { createAgUiClient, ${names} } from ${JSON.stringify(resolve(ROOT, 'packages/ag-ui/src/index.ts'))};`)).loaded).gzip;
  return Promise.all(AG_UI_LINES.map(async ([what, title]) => {
    const [body] = text.split(`it('${title}'`)[1]?.split('\n  it(') ?? [];
    const line = /toBeLessThanOrEqual\(([\d_]+)\)/.exec(body ?? '')?.[1];
    const pages = [...(body ?? '').matchAll(/page\(`([^`]+)`\)/g)].map(([, names]) => names.replace('${DRAWS}', draws));
    assert(line && [1, 2].includes(pages.length), `${AG_UI} > "${title}" has a line and one page, or two to compare`);
    const sizes = await Promise.all(pages.map(size));
    // One page is its size. Of two, the line is for what the second has more than the first.
    return [what, bytes(Number(line.replaceAll('_', ''))), bytes(sizes.at(-1) - (sizes.length > 1 ? sizes[0] : 0)), test(AG_UI, title)];
  }));
}

/** The line of `showTalk`, read from its test and measured as that does. */
const TALK = 'packages/a2ui/tests/conversation/size.test.ts';
const TALK_TITLE = 'a page that does not name showTalk has nothing of it, and one that does stays under its line';
export async function talkLine(text = read(TALK)) {
  const [body] = text.split(`it('${TALK_TITLE}'`)[1]?.split('\nit(') ?? [];
  const line = /toBeLessThan\(([\d_]+)\)/.exec(body ?? '')?.[1];
  assert(line, `${TALK} > "${TALK_TITLE}" has a line`);
  const size = async names => measure((await bundle(`export { ${names} } from ${JSON.stringify(resolve(ROOT, 'packages/a2ui/src/conversation.ts'))};`)).loaded).gzip;
  const [without, named] = await Promise.all(['conversation, tellPerson', 'conversation, tellPerson, showTalk'].map(size));
  return ['What `showTalk` adds to a page with `conversation` and `tellPerson`', `under ${bytes(Number(line.replaceAll('_', '')))}`, bytes(named - without), test(TALK, TALK_TITLE)];
}

/** The size report of the route of `e2e/agent-ui/served-page`, a list with an assistant, from its own build. */
function routeToday() {
  const folder = resolve(ROOT, 'e2e/agent-ui/served-page'), out = `out/budgets-${process.pid}`;
  try {
    execFileSync(process.execPath, [resolve(folder, 'build.mjs'), `${out}/dist`], { stdio: ['ignore', 'ignore', 'pipe'] });
    return JSON.parse(readFileSync(resolve(folder, out, 'dist/size-report.json'), 'utf8')).routes[0];
  } finally {
    rmSync(resolve(folder, out), { recursive: true, force: true });
  }
}

/**
 * The table of a route. What all script may take follows the agent UI code that the route has, and so changes with every
 * change of ours. The page has the two parts of it, which do not.
 */
export function routeTable({ agentUi, forma, javascript, ceilings, budget: { metrics } }) {
  const title = title => test('packages/build/tests/route-size.test.ts', title);
  const fixed = ceilings.javascript - Math.min(agentUi.gzip, ceilings.agentUi);
  return table(['A route with an assistant, gzip', 'Warning above', 'The build stops above', 'Today', 'Held by'], [
    ['Code of the agent UI', bytes(metrics.agentUi.default.warning), bytes(ceilings.agentUi), bytes(agentUi.gzip), title('fails a build whose agent UI code is over the allowance')],
    ["Forma's own code", 'No warning', bytes(ceilings.forma), bytes(forma.gzip), title('passes at both ceilings and fails one byte over either, naming the figure')],
    ['All script of the route', `${Math.round(metrics.javascript.default.warning / ceilings.javascript * 100)} % of what stops it`, `${bytes(fixed)} and the agent UI code that the route has`, bytes(javascript.gzip), title('adds the measured agent UI bytes, up to 68,500 B, to the JavaScript ceiling of every class that may ship any')],
  ]);
}

/** The tables of the page by their names. */
export async function tables() {
  const { entries, total, added } = await measureEntries();
  const { measured, counts, memory } = JSON.parse(read(NUMBERS));
  const sizes = '`node scripts/agent-ui-size.mjs`, in `npm run check`';
  return {
    bytes: table(['What a page loads, gzip', 'Budget', 'Today', 'Held by'], [
      ['Both packages with every component', bytes(CEILING_GZIP), bytes(total.gzip), sizes],
      ...Object.entries(added).map(([entry, { gzip, allowance }]) => [`What \`${entry}\` adds to that${APART[entry] ? `, without ${APART[entry].map(name => `\`${name}\``).join(', ')}` : ''}`, bytes(allowance), bytes(gzip), sizes]),
      await talkLine(),
      ...await agUiLines(),
      [`Each of the ${Object.keys(entries).length} entries by itself, raw, gzip and brotli`, `Its line in \`${RATCHETS}\``, 'The same line', sizes],
    ]),
    route: routeTable(routeToday()),
    writes: table(['One change of', 'Budget and today, in records', 'Held by'], Object.entries(WRITES).map(([name, what]) => [what, count(counts[name]), test(SPEC, `writes no more than it has to: ${what}`)])),
    memory: table(['What the heap grows by', 'Budget', 'Today, the median', 'Least and most', 'Today, for each one', 'Room, for each one', 'Held by'], Object.entries(MEMORY).map(([name, { what, each, title }]) => {
      const { runs, budget } = memory[name], { median, least, most } = spreadOf(runs);
      return [what, bytes(budget), bytes(median), `${count(least)} and ${bytes(most)}`, `${(median / each).toFixed(1)} B`, `${((budget - median) / each).toFixed(1)} B`, test(SPEC, title)];
    })) + `\n\nMeasured on ${measured.on} with ${measured.with}.`,
    conversation: table(['What the store of the page has after 200 turns', 'Budget and today', 'Held by'], Object.entries(KEPT).map(([name, what]) => [what, count(counts[name]), test(SPEC, CONVERSATION)])),
    inputs: table(['What may come in', 'Limit', 'Where the number is', 'Held by'], INPUTS.map(([what, file, name, unit, held, title]) => [what, `${count(numberIn(read(file), name))}${unit && ` ${unit}`}`, `\`${file}\`, \`${name}\``, test(held, title)])),
  };
}

const START = name => `<!-- ${name}: node scripts/agent-ui-budgets.mjs --write -->\n`, END = '\n<!-- end -->';
/** The table that the page has under this name. */
export function tableIn(page, name) {
  const [, after] = page.split(START(name));
  assert(after?.includes(END), `${PAGE} has no place for the table "${name}"`);
  return after.split(END)[0];
}
export const withTables = (page, all) => Object.entries(all).reduce((text, [name, rows]) => text.replace(START(name) + tableIn(text, name) + END, () => START(name) + rows + END), page);

/** Runs the browser test ten times, takes what it measured, and sets the budgets from that. */
function measureAgain() {
  const { stdout } = spawnSync('npx', ['playwright', 'test', 'budgets.spec.ts', '--project=chromium', `--repeat-each=${RUNS}`, '--reporter=json'], { cwd: resolve(ROOT, 'packages/a2ui'), encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'inherit'] });
  const seen = {}, versions = new Set();
  const visit = ({ suites = [], specs = [] }) => {
    suites.forEach(visit);
    for (const { annotations = [] } of specs.flatMap(({ tests }) => tests.flatMap(({ results }) => results))) for (const { type, description } of annotations) {
      if (type === 'browser') versions.add(description);
      if (type !== 'measured') continue;
      const [name, value] = JSON.parse(description);
      (seen[name] ??= []).push(value);
    }
  };
  visit(JSON.parse(stdout));
  // A budget that is passed is why this runs. Anything else that fails leaves a number out.
  const runsOf = name => { assert.equal(seen[name]?.length, RUNS, `"${name}" was measured ${seen[name]?.length ?? 0} times, not ${RUNS}: look at the browser test`); return seen[name]; };
  const same = name => { const all = new Set(runsOf(name)); assert.equal(all.size, 1, `"${name}" is another number each time: ${[...all]}`); return [...all][0]; };
  return {
    measured: { on: new Date().toISOString().slice(0, 10), with: `${[...versions].join(', ')}, ${process.platform} ${release()} ${process.arch}` },
    counts: Object.fromEntries([...Object.keys(WRITES), ...Object.keys(KEPT)].map(name => [name, same(name)])),
    memory: Object.fromEntries(Object.keys(MEMORY).map(name => [name, { budget: budgetOf(runsOf(name)), runs: runsOf(name) }])),
  };
}
/** Lists of numbers on one line, so that the file can be read. */
const serialize = numbers => `${JSON.stringify(numbers, null, 2).replace(/\[\s+([-\d,\s]+?)\s+\]/g, (_, list) => `[${list.replace(/\s+/g, ' ')}]`)}\n`;

async function main(args) {
  assert(args.length === 0 || (args.length === 1 && ['--write', '--measure'].includes(args[0])), 'usage: agent-ui-budgets.mjs [--write | --measure]');
  if (args[0] === '--measure') writeFileSync(resolve(ROOT, NUMBERS), serialize(measureAgain()));
  const all = await tables();
  console.log(Object.values(all).join('\n\n'));
  if (args.length) writeFileSync(resolve(ROOT, PAGE), withTables(read(PAGE), all));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
