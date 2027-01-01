// What a page may cost that bytes do not say: the writes of one change, and the memory of many. The numbers are in
// budgets.json. docs/design/agent-ui/BUDGETS.md says how each was chosen, and what to do when a change is over one.
// `node scripts/agent-ui-budgets.mjs --measure` runs this file ten times and writes the numbers anew.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CDPSession, Page } from '@playwright/test';
import type { Budgets, ChangeName } from './pages/budgets.js';
import { chromeSession, expect, test } from './support/engine.js';
import { assertBuilt, open, staleIn } from './support/page.js';
declare const budgets: Budgets;
type Talk = ReturnType<Budgets['work']['talk']>;
/** The work that a page is at. */
declare global { var work: Pick<Talk, 'until'> & Partial<Talk> }

const { counts, memory } = JSON.parse(readFileSync(resolve(import.meta.dirname, 'budgets.json'), 'utf8')) as { counts: Record<string, number>; memory: Record<string, { budget: number }> };

// Without compiled code and what the engine notes for it, which come in steps for as long as a page runs, the heap has
// what the page keeps and nothing else.
test.use({ launchOptions: { args: ['--js-flags=--jitless'] } });
test.skip(({ browserName }) => browserName !== 'chromium', 'counts what Chromium holds, by its own protocol');
test.beforeAll(() => {
  assertBuilt();
  if (staleIn(resolve(import.meta.dirname, '../..'), ['a2ui-data'])) throw new Error('packages/a2ui-data/dist is older than its source: run `npm run build -w packages/a2ui-data` first');
});

let problems: string[];
test.beforeEach(async ({ page, browser }) => {
  test.info().annotations.push({ type: 'browser', description: `Chromium ${browser.version()}` });
  problems = [];
  await open(page, 'budgets.ts', problems);
});
test.afterEach(async ({ page }) => {
  expect([...problems, ...await page.evaluate(() => budgets.reports)], 'what the page reported').toEqual([]);
});

const WHAT_TO_DO = '\ndocs/design/agent-ui/BUDGETS.md says what to do';
/** Tells `--measure` what this run saw, before it is held to anything. */
const measured = (name: string, value: number): void => void test.info().annotations.push({ type: 'measured', description: JSON.stringify([name, value]) });
/** A count is the same on every machine, so it is held exactly: one that got smaller is a smaller budget from then on. */
function holdCount(name: string, what: string, value: number, seen = ''): void {
  measured(name, value);
  expect(value, `${what}: the budget is ${counts[name]}, and this is ${value}.${seen}${WHAT_TO_DO}`).toBe(counts[name]);
}

const WRITES: [name: ChangeName, what: string, before: string, after: string][] = [
  ['text', 'a text that is bound', 'Said 000000', 'New words'],
  ['row', 'the text of a row, in a list of a hundred', 'Row k50', 'New words'],
  ['cell', 'a cell, in a table of three hundred rows', '100,150', '7,654'],
  ['added', 'a new row in the middle of a list of a hundred that names its key', 'Row k49, Row k50, Row k51', 'Row k49, Row new, Row k50'],
  ['addedWithoutKey', 'a new row in the middle of a list of a hundred without a key', 'Row k49, Row k50, Row k51', 'Row k49, Row new, Row k50'],
  ['check', 'a button that a check turns off', 'null ', 'true The depot is closed.'],
  ['painted', 'a surface that is painted again with one difference', 'Depots', 'Depots today'],
];
for (const [name, what, before, after] of WRITES) test(`writes no more than it has to: ${what}`, async ({ page }) => {
  const { records, shown } = await page.evaluate(name => budgets.written(name), name);
  expect(shown).toEqual([before, after]);
  const lines = [...new Set(records)].map(record => `${records.filter(each => each === record).length} x ${record}`);
  holdCount(name, `Records that are written for ${what}`, records.length, ` It wrote:\n  ${lines.join('\n  ')}`);
});

/** What the page holds once all that can go has gone: bytes of the heap, nodes, and listeners. */
async function held(page: Page, session: CDPSession): Promise<{ bytes: number; nodes: number; listeners: number }> {
  await page.evaluate(() => budgets.rest());
  for (let count = 0; count < 3; count += 1) await session.send('HeapProfiler.collectGarbage');
  const { usedSize: bytes } = await session.send('Runtime.getHeapUsage');
  const { nodes, jsEventListeners: listeners } = await session.send('Memory.getDOMCounters');
  return { bytes, nodes, listeners };
}

/**
 * The trees that are off the page and still held. Core keeps one element of each name, empty, to copy from, and a list
 * keeps one empty fragment to put rows together in. Those are left out, and a second one of a name is not.
 */
async function offPage(session: CDPSession): Promise<string[]> {
  const { result: { objectId = '' } } = await session.send('Runtime.evaluate', { expression: 'Node.prototype' });
  const { objects } = await session.send('Runtime.queryObjects', { prototypeObjectId: objectId });
  const { result, exceptionDetails } = await session.send('Runtime.callFunctionOn', { objectId: objects.objectId, returnByValue: true, functionDeclaration: String(function (this: Node[]) {
    // The prototypes of the classes are among them, and are no nodes.
    const nodes = this.filter(each => !Object.hasOwn(each, 'constructor'));
    const roots = new Set(nodes.filter(each => !each.isConnected).map(each => each.getRootNode()));
    const copied = new Set<string>();
    return [...roots].filter(root => {
      const isPattern = !root.hasChildNodes() && !(root instanceof Element && root.attributes.length > 0) && root.nodeType !== Node.TEXT_NODE && !copied.has(root.nodeName);
      if (isPattern) copied.add(root.nodeName);
      return !isPattern;
    }).map(root => (root instanceof Element ? root.outerHTML : `${root.nodeName} ${root.textContent}`).slice(0, 200));
  }) });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value as string[];
}

/** Holds what grows between two points of the same work, and that nothing of the DOM does. */
async function holdMemory(page: Page, name: string, what: string, from: number, to: number): Promise<void> {
  // Most of it is waiting, but a machine of CI may need three times as long as a laptop.
  test.slow();
  const session = await chromeSession(page);
  await page.evaluate(count => globalThis.work.until(count), from);
  const first = await held(page, session);
  await page.evaluate(count => globalThis.work.until(count), to);
  const last = await held(page, session);
  const grown = last.bytes - first.bytes;
  measured(name, grown);
  const off = await offPage(session);
  expect(off.slice(0, 5), `${off.length} trees are held that are not on the page, after ${to} ${what}.${WHAT_TO_DO}`).toEqual([]);
  expect({ nodes: last.nodes, listeners: last.listeners }, `nodes and listeners of the page after ${to} ${what}, which are to be as many as after ${from}.${WHAT_TO_DO}`).toEqual({ nodes: first.nodes, listeners: first.listeners });
  const { budget } = memory[name]!;
  expect(grown, `From ${from} to ${to} ${what} the heap may grow by ${budget} bytes, and it grew by ${grown}, ${(grown / (to - from)).toFixed(1)} for each one.${WHAT_TO_DO}`).toBeLessThanOrEqual(budget);
}

test('holds no more after 10,000 changes of one surface than after 1,000', async ({ page }) => {
  await page.evaluate(() => { globalThis.work = budgets.work.changes(); });
  await holdMemory(page, 'changes', 'changes of one surface', 1_000, 10_000);
  // The last of each change is there, so all of them were drawn.
  await expect(page.locator('main')).toContainText('Said 009990');
  await expect(page.locator('main')).toContainText('Depots 009998');
});

// The engine has a table that gets larger once, between the 100th and the 150th surface. This begins after that, so that
// the 64 KB of it do not hide what a surface leaves.
test('holds no more after 1,000 surfaces that came and went than after 250', async ({ page }) => {
  await page.evaluate(() => { globalThis.work = budgets.work.surfaces(); });
  await holdMemory(page, 'surfaces', 'surfaces that came and went', 250, 1_000);
  await expect(page.locator('.a2ui-surface')).toHaveCount(0);
});

test('keeps of a conversation of 200 turns what was said, and of its screen no more than the last paint and 200 changes', async ({ page }) => {
  await page.evaluate(() => { globalThis.work = budgets.work.talk(); });
  await holdMemory(page, 'turns', 'turns of a conversation', 1, 200);
  const { messages, log, characters, paints, warnings } = await page.evaluate(() => globalThis.work.kept!());
  await expect(page.locator('main')).toContainText('Said 000200');
  expect(warnings).toEqual([]);
  expect(paints, 'the page asked for a whole screen when its log was full').toBeGreaterThan(1);
  holdCount('messages', 'Messages in the store', messages);
  holdCount('log', 'The longest log of the screen, in messages', log);
  holdCount('characters', 'Characters of all messages, as JSON', characters);
});
