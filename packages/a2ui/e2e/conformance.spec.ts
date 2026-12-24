// The gate of FORMA-498: every case that the profile gives a renderer, on the published files in a real browser. There
// is no list of cases that may wait. CONFORMANCE.md says how the harness reads a case and what the gate must print.
import { AssertionError } from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { answerFor, suitesFor, type Rules } from '../../../scripts/agent-ui-profile.mjs';
import { spoilEach } from '../tests/conformance/spoil.js';
import { parseSuite, readUpstream, type Case } from '../tests/conformance/suites.js';
import { checksLittle, DRIVERS, ZONE } from './support/cases.js';
import { assertBuilt } from './support/page.js';

const suites = suitesFor('renderer').map(({ path, cases }) => ({ path, listed: cases, written: parseSuite(path, readUpstream(path)).cases }));
const running = suites.flatMap(({ path, written }) => written.flatMap(testCase => {
  const answer = answerFor('renderer', path, testCase.name);
  return answer.answer === 'run' ? [{ path, testCase, rules: answer.rules }] : [];
}));

async function run(page: Page, testCase: Case, rules: Rules | undefined): Promise<void> {
  const driver = DRIVERS[testCase.action];
  if (driver === undefined) throw new Error(`no driver for ${testCase.action}`);
  await driver(page, testCase, rules);
}

test.beforeAll(assertBuilt);
test.use({ timezoneId: ZONE });

for (const { path, testCase, rules } of running) test.describe(path, () => {
  test(testCase.name, ({ page }) => run(page, testCase, rules));
});

/**
 * What is no expectation of the page. It does not say the code of a rule that failed, nor which kind of advice one is,
 * and the engine's cases judge both. `axeCore` names the rules to run, and axe-core stops at one that it does not have.
 */
const NOT_SHOWN = /\/validationResults\/(?:code|severity)$|\/axeCore\//;

test.describe('fails when one value that it expects is another', () => {
  // One value of each kind in a case, such as the text of a component after its second step.
  for (const { path, testCase, rules } of running) test(`${path} ${testCase.name}`, async ({ page }) => {
    const kinds = new Map([...spoilEach(testCase)].map(({ place, changed }) => [place.replaceAll(/\/(children|validationResults)\/\d+(?=\/)/g, '/$1'), changed]));
    for (const kind of kinds.keys()) if (NOT_SHOWN.test(kind)) kinds.delete(kind);
    expect(kinds.size).toBeGreaterThan(0);
    for (const [kind, changed] of kinds) {
      const failure = await run(page, changed, rules).then(() => undefined, (error: unknown) => error);
      expect(failure, `${kind} is compared`).toBeInstanceOf(AssertionError);
    }
  });
});

test('the gate: every case of upstream has an answer, none is pending, and the passes that check little are known', () => {
  const count = { run: 0, later: 0, declined: 0, all: 0 };
  for (const { path, listed, written } of suites) {
    expect(written.map(({ name }) => name).sort(), `${path}: the cases in the file, and those in the profile`).toEqual([...listed].sort());
    for (const name of listed) {
      count[answerFor('renderer', path, name).answer] += 1;
      count.all += 1;
    }
  }
  const little = running.filter(({ testCase }) => checksLittle(testCase)).map(({ path, testCase }) => `${path} > ${testCase.name}`);
  console.log([
    `A2UI renderer conformance (FORMA-498): ${count.run} run, each a test of its own, 0 pending, ${count.later} later, ${count.declined} declined, ${count.all} in all`,
    `  ${little.length} of them check little, because all the case expects is that what was sent is there:`, ...little.map(name => `    ${name}`),
  ].join('\n'));
  const text = (path: string): string => readFileSync(resolve(import.meta.dirname, path), 'utf8');
  expect(little).toEqual(Object.entries(JSON.parse(text('../tests/conformance/weak-renderer.json')) as Record<string, string[]>).flatMap(([path, names]) => names.map(name => `${path} > ${name}`)));
  expect(text('../../../docs/design/agent-ui/CONFORMANCE.md')).toContain(`| adapter (FORMA-498) | renderer | ${count.run} | ${count.later} | ${count.declined} | ${count.all} |\n`);
});
