// The gate of FORMA-498: every case that the profile gives a renderer, on the published files in a real browser. There
// is no list of cases that may wait. CONFORMANCE.md says how the harness reads a case and what the gate must print.
import { AssertionError } from 'node:assert';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/engine.js';
import { answerFor, suitesFor, type Rules } from '../../../scripts/agent-ui-profile.mjs';
import { spoilEach } from '../tests/conformance/spoil.js';
import { isFields, parseSuite, readUpstream, type Case, type Fields } from '../tests/conformance/suites.js';
import { checksLittle, DRIVERS, ZONE } from './support/cases.js';
import { assertBuilt, staleIn } from './support/page.js';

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
  for (const { path, testCase, rules } of running) test(`${path} ${testCase.name}`, async ({ page, browserName }) => {
    const kinds = new Map([...spoilEach(testCase)].map(({ place, changed }) => [place.replaceAll(/\/(children|validationResults)\/\d+(?=\/)/g, '/$1'), changed]));
    for (const kind of kinds.keys()) if (NOT_SHOWN.test(kind)) kinds.delete(kind);
    expect(kinds.size).toBeGreaterThan(0);
    for (const [kind, changed] of kinds) {
      const failure = await run(page, changed, rules).then(() => undefined, (error: unknown) => error);
      // In Firefox and WebKit a case that asks what a screen reader is told ends where it asks (support/engine.ts), and so does this test.
      if (browserName !== 'chromium' && failure instanceof Error && !(failure instanceof AssertionError)) throw failure;
      expect(failure, `${kind} is compared`).toBeInstanceOf(AssertionError);
    }
  });
});

const conversations = running.filter(({ testCase }) => testCase.action === 'e2e_scenario');

test.describe('fails when a request says something else than the page has', () => {
  // What is laid over `forwardedProps.forma` as the request leaves the page. A null takes the member away.
  const changes: [name: string, forma: Fields, says: string][] = [
    ['no surface, though one is live', { surface: null }, 'the surface that is named'],
    ['another surface', { surface: { version: 1, surfaceId: 'other' } }, 'the surface that is named'],
    ['the surface in another version', { surface: { version: 2, surfaceId: 'login' } }, 'the surface that is named'],
    ['a member that nobody knows', { unknown: 1 }, 'the rest of the request'],
  ];
  const { testCase, rules } = conversations.find(({ testCase }) => testCase.name === 'login_form_action')!;
  for (const [name, forma, says] of changes) test(name, async ({ page }) => {
    await page.addInitScript(forma => {
      const write = JSON.stringify;
      JSON.stringify = (value: unknown, ...rest: unknown[]): string => {
        const sent = (value as { forwardedProps?: { forma?: { surface?: unknown } } } | undefined)?.forwardedProps?.forma;
        const changed = sent?.surface === undefined ? value : { ...value as object, forwardedProps: { ...(value as { forwardedProps: object }).forwardedProps, forma: Object.fromEntries(Object.entries({ ...sent, ...forma }).filter(([, member]) => member !== null)) } };
        return write(changed, ...rest as []);
      };
    }, forma);
    const failure = await run(page, testCase, rules).then(() => undefined, (error: unknown) => error);
    expect(failure).toBeInstanceOf(AssertionError);
    expect((failure as AssertionError).message).toContain(says);
  });
});

test.describe('fails when a person uses a surface that is not on the page', () => {
  for (const { path, testCase, rules } of conversations) {
    const turns = testCase.turns as Fields[];
    const changed = turns.flatMap(({ uiOps }, turn) => (Array.isArray(uiOps) ? uiOps.filter(isFields) : []).map((operation, at, all) =>
      ({ ...testCase, turns: turns.with(turn, { ...turns[turn], uiOps: all.with(at, { ...operation, surfaceId: `${String(operation.surfaceId)}~` }) }) })));
    if (changed.length > 0) test(`${path} ${testCase.name}`, async ({ page }) => {
      for (const other of changed) {
        const failure = await run(page, other, rules).then(() => undefined, (error: unknown) => error);
        expect(failure).toBeInstanceOf(AssertionError);
        expect((failure as AssertionError).message).toContain('no such surface is on the page');
      }
    });
  }
});

test('a package whose published files are older than its source is named, whichever of the two it is', ({}, info) => {
  const folder = info.outputPath('packages');
  const write = (file: string, second: number): void => {
    mkdirSync(resolve(folder, file, '..'), { recursive: true });
    writeFileSync(resolve(folder, file), '');
    utimesSync(resolve(folder, file), second, second);
  };
  const build = (): void => { for (const name of ['ag-ui', 'a2ui']) { write(`${name}/src/deep/index.ts`, 1); write(`${name}/dist/index.js`, 2); } };
  build();
  expect(staleIn(folder)).toBeUndefined();
  for (const name of ['ag-ui', 'a2ui']) {
    build();
    write(`${name}/src/deep/index.ts`, 3);
    expect(staleIn(folder)).toBe(name);
  }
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
