// Upstream's suites for a renderer, on the published files in a real browser. Every case that the profile gives the
// renderer runs, also one that is not built yet: `tests/conformance/pending-renderer.json` names it with its ticket, and
// it must fail until that ticket is done. FORMA-498 closes the gate.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { answerFor, judgeRun, suitesFor, type Outcomes, type Pending } from '../../../scripts/agent-ui-profile.mjs';
import { parseSuite, readUpstream } from '../tests/conformance/suites.js';
import { DRIVERS } from './support/cases.js';
import { assertBuilt } from './support/page.js';

/** Long for any case that works: a case that is not built yet may never end. */
const TIME_LIMIT_MS = 10_000;
const pending = JSON.parse(readFileSync(resolve(import.meta.dirname, '../tests/conformance/pending-renderer.json'), 'utf8')) as Pending;
const suites = suitesFor('renderer');

test.beforeAll(assertBuilt);

/** The ticket that a case waits for. */
const ticketOf = (path: string, name: string): string | undefined => Object.keys(pending).find(ticket => pending[ticket]?.[path]?.includes(name));

for (const { path, cases } of suites) test.describe(path, () => {
  const running = cases.filter(name => answerFor('renderer', path, name).answer === 'run');
  if (running.length === 0) return;
  const written = new Map(parseSuite(path, readUpstream(path)).cases.map(testCase => [testCase.name, testCase]));
  for (const name of running) test(name, async ({ page }) => {
    const testCase = written.get(name);
    const answer = answerFor('renderer', path, name);
    const attempt = async (): Promise<void> => {
      if (testCase === undefined || answer.answer !== 'run') throw new Error('no such case in the suite');
      const driver = DRIVERS[testCase.action];
      if (driver === undefined) throw new Error(`no driver for ${testCase.action}`);
      await driver(page, testCase, answer.rules);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const failure = await Promise.race([attempt(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer after ${TIME_LIMIT_MS} ms`)), TIME_LIMIT_MS); })])
      .then(() => undefined, (error: Error) => error).finally(() => clearTimeout(timer));
    const ticket = ticketOf(path, name);
    if (ticket === undefined) {
      if (failure !== undefined) throw failure;
      return;
    }
    // A2UI_CONFORMANCE_DETAILS=1 prints why each pending case fails, as for the engine.
    if (process.env.A2UI_CONFORMANCE_DETAILS) console.log(`${ticket} ${name}: ${failure?.message.split('\n')[0] ?? 'passes'}`);
    expect(failure, `it passes, so take it off the pending list of ${ticket}`).toBeDefined();
  });
});

test('the pending list names only cases that run here, each once and with its ticket', () => {
  // Each case above fails if it does not do what the list says, so here the list itself is what is judged.
  const outcomes: Outcomes = {};
  const count = { run: 0, pending: 0, later: 0, declined: 0 };
  for (const { path, cases } of suites) for (const name of cases) {
    const { answer } = answerFor('renderer', path, name);
    if (answer !== 'run') { count[answer] += 1; continue; }
    const waits = ticketOf(path, name) !== undefined;
    count[waits ? 'pending' : 'run'] += 1;
    (outcomes[path] ??= {})[name] = waits ? 'failed' : 'passed';
  }
  expect(judgeRun('renderer', outcomes, pending)).toEqual([]);
  const waiting = Object.entries(pending).map(([ticket, bySuite]) => `${Object.values(bySuite).flat().length} for ${ticket}`);
  console.log(`A2UI renderer conformance: ${count.run} pass, ${count.pending} pending (${waiting.join(', ') || 'none'}), ${count.later} later, ${count.declined} declined`);
});
