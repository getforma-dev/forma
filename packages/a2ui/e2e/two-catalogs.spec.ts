// A screen that a model drew with two catalogs, from its first HTML to a press: the answer of a model as it was recorded
// (evals/agent-ui/recording/data-held.jsonl), written into messages by the model kit of `forma-a2ui`, drawn by the
// server, taken over by the page, and sorted when a person presses a heading. The fixture is that screen:
// crates/forma-a2ui/tests/agent_evals_data.rs holds it to the recording.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
import { SETTINGS, answer, go } from './support/parity/run.js';
import { BASIC, DATA, startServer } from './support/parity/server.js';
import { start } from './support/served.js';
declare const rig: Rig;

type Body = Record<string, unknown>;
interface Cell { readonly value?: number }
interface Row { readonly key: string; readonly name: string; readonly cells: readonly Cell[] }
interface Dataset { readonly columns: readonly Record<string, string>[]; readonly rows: readonly Row[] }

const { run, messages } = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/recorded-two-catalogs.json'), 'utf8')) as { run: string; messages: [{ createSurface: { surfaceId: string; catalogId: string; components: Body[]; dataModel: { app: { stock: Dataset } } } }] };
const { surfaceId, catalogId, components, dataModel } = messages[0].createSurface;

let server: ReturnType<typeof startServer>;
test.beforeAll(() => {
  // It may have to build the crate first.
  test.setTimeout(600_000);
  server = startServer();
});
test.afterAll(() => { server?.stop(); });
test.beforeEach(async ({ page }) => { await answer(page); });

/** The first column of each row, and the text of each other cell as a person sees it. */
const rowsOf = (page: import('@playwright/test').Page): Promise<string[][]> => page.locator('tbody tr').evaluateAll(rows => rows.map(row => [...row.children].map(cell => (cell as HTMLElement).innerText.replace(/\s+/g, ' ').trim())));
const sortOf = (page: import('@playwright/test').Page): Promise<(string | null)[]> => page.locator('thead th').evaluateAll(headings => headings.map(heading => heading.getAttribute('aria-sort')));

test('a screen that a model drew with two catalogs is in the first HTML, is taken over by the page, and is sorted by a press', async ({ page }) => {
  // The answer named no catalog. The kit wrote the surface's, and the other one beside the table.
  expect(run).toMatch(/^d08\./);
  expect(catalogId).toBe(BASIC);
  expect(components.map(component => [component.component, component['@catalogId']])).toEqual([['Column', undefined], ['Text', undefined], ['Table', DATA]]);

  // The server draws both: the heading of the Basic Catalog, and under it the table of Forma Data with every cell.
  const { html, refused } = server.draw([{ id: surfaceId, messages }]).get(surfaceId) ?? {};
  expect(refused).toBeUndefined();
  await go(page, html ?? '', false);
  const frame = page.locator(`[data-a2ui-surface="${surfaceId}"]`);
  await expect(frame.locator('.a2ui-text')).toContainText('In the shop today');
  await expect(frame.locator('caption')).toContainText('Stock by product');
  const names = dataModel.app.stock.rows.map(({ name }) => name);
  expect(names).toHaveLength(8);
  // Before the page runs: numbers as the data holds them, and the unit in the heading.
  expect((await rowsOf(page)).map(([name]) => name)).toEqual(names);
  expect((await rowsOf(page))[0]).toEqual(['Baguette', '31', '1.9']);
  await expect(frame.locator('thead th').nth(2)).toHaveText('Price EUR');
  expect(await sortOf(page)).toEqual(['ascending', 'none', 'none']);
  await page.evaluate(() => { (globalThis as { before?: Element | null }).before = document.querySelector('table'); });

  // The page takes it over: the same table, not a new one, and now it writes each number for the person.
  await start(page);
  expect(await page.evaluate(settings => rig.g5.adopt(settings), SETTINGS)).toEqual([undefined]);
  expect(await page.evaluate(() => document.querySelector('table') === (globalThis as { before?: Element | null }).before)).toBe(true);
  await expect(frame.locator('tbody tr').first().locator('td').last().locator('.a2ui-said')).toHaveText('€1.90');
  expect(await page.evaluate(() => rig.g5.raised())).toEqual([]);

  // A press on a heading asks the application for the order, with what the model bound, and changes no row.
  await frame.getByRole('button', { name: 'Price' }).click();
  expect(await page.evaluate(() => rig.g5.raised())).toEqual([{ name: 'sort_rows', context: { by: 'price', descending: true } }]);
  expect((await rowsOf(page)).map(([name]) => name)).toEqual(names);

  // The application answers with the rows in that order, and says how they stand now.
  const { columns, rows } = dataModel.app.stock;
  const at = columns.findIndex(({ key }) => key === 'price') - 1;
  const sorted: Dataset = {
    columns: columns.map(({ sorted: _, ...column }) => ({ ...column, ...(column.key === 'price' && { sorted: 'descending' }) })),
    rows: [...rows].sort((one, other) => (other.cells[at]?.value ?? 0) - (one.cells[at]?.value ?? 0)),
  };
  await page.evaluate(([surfaceId, value]) => rig.g5.answer({ version: '1.0', updateDataModel: { surfaceId, path: '/app/stock', value } }), [surfaceId, sorted] as const);
  await expect(frame.locator('tbody tr').first().locator('th')).toHaveText('Walnut bread');
  expect((await rowsOf(page)).map(([name]) => name)).toEqual(['Walnut bread', 'Sourdough', 'Rye loaf', 'Cinnamon bun', 'Baguette', 'Croissant', 'Oat cookie', 'Seed roll']);
  expect(await sortOf(page)).toEqual(['none', 'none', 'descending']);
  // The heading of the other catalog stands where it stood.
  await expect(frame.locator('.a2ui-text')).toContainText('In the shop today');
});
