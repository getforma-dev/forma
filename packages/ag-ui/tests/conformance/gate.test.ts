import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { answerFor, judgeRun, suitesFor, type Outcomes, type Pending } from '../../../../scripts/agent-ui-profile.mjs';
import { selectActivities, selectInterrupts, selectPendingToolCalls, selectSteps, selectToolCalls, selectUsage, text as textFamily } from '../../src/index.js';
import { DRAFT, UNKNOWN_EVENT, decorateStream } from './decorate.js';
import { documents, nameOf, problemOf } from './documents.js';
import { STREAMS, SUITE, WEAK, attempt, judge, load, names, read, readFixture, runs, type Fixture } from './streams.js';

// Gate G1, the reader's half: `cargo test -p forma-ag-ui --test gate` is the producer's. docs/design/agent-ui/CONFORMANCE.md
// says what each must print. The gate has no pending list, so nothing unfinished can pass it.
const DOCUMENTS = 'spec/1.0/fixtures';
const text = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
/** Past the console that a test runner may hold back. Each entry is one line, whatever upstream named a case: the upstream report reads them. */
const print = (...lines: string[]): void => void process.stdout.write(`${lines.map(line => line.replace(/[\r\n]/g, ' ')).join('\n')}\n`);

/** What stands in the way of the gate. `there`: the cases that upstream's folders hold. */
function problemsOf(outcomes: Outcomes, pending: Pending, there: Record<string, readonly string[]>): string[] {
  const known = new Map(suitesFor('reader').map(({ path, cases }) => [path, new Set(cases)]));
  return [
    ...Object.entries(pending).flatMap(([ticket, suites]) => Object.entries(suites).flatMap(([suite, cases]) => cases.map(name => `${suite} > ${name}: pending for ${ticket}`))),
    ...judgeRun('reader', outcomes),
    ...Object.entries(there).flatMap(([suite, cases]) => cases.filter(name => !known.get(suite)?.has(name)).map(name => `${suite} > ${name}: upstream has it, and the profile does not say what to do with it`)),
  ];
}

async function runAll() {
  const outcomes: Outcomes = { [SUITE]: {}, [DOCUMENTS]: {} };
  const reasons: string[] = [];
  const note = (suite: string, name: string, error: string | undefined) => {
    outcomes[suite] = { ...outcomes[suite], [name]: error === undefined ? 'passed' : 'failed' };
    if (error !== undefined) reasons.push(`  FAILED ${suite} > ${name}: ${error}`);
  };
  for (const name of runs) {
    const { outcome, error } = await attempt(name);
    note(SUITE, name, outcome === 'passed' ? undefined : String(error).split('\n')[0]);
  }
  const all = [...documents('valid'), ...documents('invalid')];
  for (const each of all) note(DOCUMENTS, nameOf(each), problemOf(each));
  const there = { [SUITE]: readdirSync(STREAMS).filter(file => file.endsWith('.json')).map(file => file.slice(0, -'.json'.length)), [DOCUMENTS]: all.map(nameOf) };
  return { outcomes, reasons, there };
}

function counts(outcomes: Outcomes, suites = suitesFor('reader')) {
  const count = { passed: 0, failed: 0, later: 0, declined: 0, all: 0 };
  for (const { path, cases } of suites) for (const name of cases) {
    const { answer } = answerFor('reader', path, name);
    count[answer === 'run' ? (outcomes[path]?.[name] === 'passed' ? 'passed' : 'failed') : answer] += 1;
    count.all += 1;
  }
  return count;
}

it('G1: 0 failed, 0 unexplained, nothing pending', async () => {
  const { outcomes, reasons, there } = await runAll();
  const line = (label: string, { passed, failed, later, declined, all }: ReturnType<typeof counts>) => `${label}: ${passed} passed, ${failed} failed, ${later} later, ${declined} declined, ${all} in all`;
  const total = counts(outcomes);
  const problems = problemsOf(outcomes, JSON.parse(text('./pending.json')) as Pending, there);
  print(
    line('G1 (FORMA-474) reader', total),
    ...suitesFor('reader').map(suite => line(`  ${suite.path}`, counts(outcomes, [suite]))),
    ...reasons,
    ...problems.map(problem => `  STOPS THE GATE ${problem}`),
    '  Passes that check little:',
    ...Object.entries(WEAK).map(([name, why]) => `    ${name}: ${why}`),
    `    ${documents('valid').length} valid documents: a check that refuses nothing would accept them too. The ${documents('invalid').length} invalid ones are what tells`,
  );
  expect(problems).toEqual([]);
  // The numbers of the design document, which are made from the profile.
  const [, ...wanted] = /^\| G1 \(FORMA-474\) \| reader \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/m.exec(text('../../../../docs/design/agent-ui/CONFORMANCE.md')) ?? [];
  expect([total.passed, total.later, total.declined, total.all]).toEqual(wanted.map(Number));
  expect(total.passed).toBeGreaterThan(0);
});

it('red: a failed, a skipped, a pending and an unknown case each stop the gate', async () => {
  const { outcomes, there } = await runAll();
  const name = 'triad-assembles-message';
  const planted = (outcome: 'failed' | 'skipped'): Outcomes => ({ ...outcomes, [SUITE]: { ...outcomes[SUITE], [name]: outcome } });
  expect(problemsOf(outcomes, {}, there)).toEqual([]);
  expect(problemsOf(planted('failed'), {}, there)).toEqual([`${SUITE} > ${name}: failed`]);
  expect(problemsOf(planted('skipped'), {}, there)).toEqual([`${SUITE} > ${name}: skipped, and neither the profile nor the pending list says why`]);
  expect(problemsOf(planted('failed'), { 'FORMA-470': { [SUITE]: [name] } }, there)).toEqual([`${SUITE} > ${name}: pending for FORMA-470`, `${SUITE} > ${name}: failed`]);
  expect(problemsOf(outcomes, {}, { [SUITE]: [...names, 'a-new-stream'] })).toEqual([`${SUITE} > a-new-stream: upstream has it, and the profile does not say what to do with it`]);
});

it('names every stream that passes without the family it is about', async () => {
  // The features that every page has, with text() alone.
  const always = ['agui-text', 'agui-lifecycle', 'agui-version', 'agui-raw-custom'];
  const passes: string[] = [];
  for (const name of runs) {
    const answer = answerFor('reader', SUITE, name);
    const fixture = readFixture(name);
    // What is refused is refused on every page.
    if (always.includes(answer.feature) || fixture.expect.outcome === 'failed') continue;
    const reading = await read(fixture, fixture.stream, [textFamily()]);
    const warnings = reading.warnings.filter(warning => !warning.startsWith('unreduced-event:'));
    try { judge(fixture, { ...reading, warnings }); passes.push(name); } catch { /* It needs its family. */ }
  }
  expect(passes.filter(name => !(name in WEAK))).toEqual([]);
  expect(passes.length).toBeGreaterThan(0);
});

/** The corpus restates no tool call and no reasoning, and the draft adds to both. */
const RESTATED: Fixture = {
  name: 'our own: a conversation restated with every kind of message', expect: {},
  stream: [
    { type: 'RUN_STARTED', threadId: 't', runId: 'r' },
    { type: 'MESSAGES_SNAPSHOT', messages: [
      { id: '1', role: 'system', content: 'Be brief.' }, { id: '2', role: 'user', content: [{ type: 'text', text: 'Which seat?' }] }, { id: '3', role: 'reasoning', content: 'It says two.' },
      { id: '4', role: 'assistant', toolCalls: [{ id: 'c', type: 'function', function: { name: 'book', arguments: '{"seats":2}' } }] }, { id: '5', role: 'tool', toolCallId: 'c', content: '12A' },
      { id: '6', role: 'activity', activityType: 'search', content: { found: 1 } },
    ] },
    { type: 'RUN_FINISHED', threadId: 't', runId: 'r' },
  ],
};

/** All that an application can see of a run but the warnings. */
const seen = ({ store, warnings, request, ...reading }: Awaited<ReturnType<typeof read>>) => ({
  ...reading, status: store.status(), outcome: store.outcome(), steps: selectSteps(store), activities: selectActivities(store), usage: selectUsage(store),
  calls: selectToolCalls(store), pending: selectPendingToolCalls(store).map(({ id }) => id), interrupts: selectInterrupts(store).map(({ expired, ...interrupt }) => interrupt),
});

it('a stream decorated with unknown events and properties gives the same result', async () => {
  const planted = new Map<string, number>();
  // All of them, also those the profile leaves out: what is new must never change how a stream is read.
  expect(names).toHaveLength(68);
  for (const fixture of [...names.map(load), RESTATED]) {
    const { name } = fixture;
    const plain = seen(await read(fixture, fixture.stream));
    const decorated = await read(fixture, decorateStream(fixture.stream, planted));
    const asSent = plain.events.map(event => (event.type === 'RUN_STARTED' ? { ...event, protocolVersion: '1.1' } : event));
    expect(seen(decorated), name).toEqual({ ...plain, events: asSent });
    expect(decorated.warnings, name).toContain(`dropped-event:${UNKNOWN_EVENT.type}`);
    if (plain.events.length > 0) expect(decorated.warnings, name).toContainEqual(expect.stringMatching(/^stripped:.*\/futureMember$/));
    if (plain.events.some(({ type }) => type === 'RUN_STARTED')) expect(decorated.warnings, name).toContain('newer-version:1.1');
  }
  print(`G1: ${names.length} official streams read the same with unknown events and members, and with ${[...planted.values()].reduce((sum, count) => sum + count, 0)} members of the 1.1 draft`);
  // Each place where the draft adds something was there to be decorated.
  expect([...planted.keys()].sort()).toEqual(Object.keys(DRAFT).sort());
});
