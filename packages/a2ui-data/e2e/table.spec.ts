// The Table and the Figure of "Forma Data" in a browser: what a person sees before and after the page runs, at 320
// pixels and with large text, and what a press sends. The same DOM from the server and from the page is gate G5:
// packages/a2ui/e2e/server-parity.spec.ts, the group "every entry of the gallery of Forma Data".
import { startServer } from '../../a2ui/e2e/support/parity/server.js';
import { ENTRIES, expect, openGallery, openServed, rowsOf, test } from './support.js';

const DEFAULT = [
  ['Depot', 'Share', 'Parcels', 'Revenue', 'Late', 'Opened'],
  ['Northgate', '28.4%', '12,840', '€51,360.50', '0.4%', 'Nov 15, 2021'],
  ['Harbour', '21.8%', '9,870', '€39,480.00', '1.5%', 'Mar 1, 2019'],
  ['Quayside', '20.6%', '9,310', '-€1,250.75', '2.25%', 'Jun 12, 2023'],
  ['Eastfield', '16.6%', '7,490', '–no value', '–no value', 'Sep 2, 2024'],
  ['Hillcrest', '12.6%', '5,690', '€22,760.00', '0%', '–no value'],
];

let server: ReturnType<typeof startServer>;
let served: ReturnType<ReturnType<typeof startServer>['draw']>;
test.beforeAll(() => {
  // It may have to build the crate first.
  test.setTimeout(600_000);
  server = startServer();
  served = server.draw(ENTRIES.map(({ id, messages }) => ({ id, messages })));
});
test.afterAll(() => { server?.stop(); });
const htmlOf = (id: string): string => {
  const { html, refused } = served.get(id) ?? {};
  if (html === undefined) throw new Error(`the server drew no ${id}: ${refused}`);
  return html;
};

test.describe('with scripts off', () => {
  test.use({ javaScriptEnabled: false });

  test('every number of a table is text that can be read and found, each kind of cell is there, and a unit is in sight', async ({ page }) => {
    await openServed(page, htmlOf('table-default'));
    // Numbers as the data holds them, each unit in its heading, a day as it is written, and a dash for nothing.
    expect(await rowsOf(page, 'table-default')).toEqual([
      ['Depot', 'Share percent', 'Parcels', 'Revenue EUR', 'Late percent', 'Opened'],
      ['Northgate', '28.4', '12840', '51360.5', '0.4', '2021-11-15'],
      ['Harbour', '21.8', '9870', '39480', '1.5', '2019-03-01'],
      ['Quayside', '20.6', '9310', '-1250.75', '2.25', '2023-06-12'],
      ['Eastfield', '16.6', '7490', '–', '–', '2024-09-02'],
      ['Hillcrest', '12.6', '5690', '22760', '0', '–'],
    ]);
    await expect(page.getByText('12840', { exact: true })).toBeVisible();
    await expect(page.locator('caption')).toHaveText('Parcels by depot, week 50');
    await expect(page.locator('thead th').nth(2)).toHaveAttribute('aria-sort', 'descending');
    await expect(page.locator('.a2ui-about')).toHaveText('2026-12-14T06:00:00Z dispatch log');
    // Numbers stand at the end of their column and words at its start.
    const sides = await page.locator('tbody tr').first().locator('th, td').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).textAlign));
    expect(sides).toEqual(['start', 'end', 'end', 'end', 'end', 'start']);
  });

  test('a number that the application wrote itself stands as it wrote it, and a table that is cut names its source', async ({ page }) => {
    await openServed(page, htmlOf('table-own-text') + htmlOf('table-cut') + htmlOf('table-empty'));
    expect((await rowsOf(page, 'table-own-text')).slice(1)).toEqual([['Northgate to Harbour', '45 min', '18.50 EUR'], ['Harbour to Hillcrest', '1 h 24 min', '31.00 EUR']]);
    // The sentence about the rows and the button for more need the page. What the application wrote into the source is there.
    const cut = page.locator('[data-a2ui-surface="table-cut"]');
    await expect(cut.locator('.a2ui-table-count')).toBeHidden();
    await expect(cut.locator('.a2ui-table-more')).toBeHidden();
    await expect(cut.locator('.a2ui-source')).toHaveText('dispatch log, the first 5 of 12,400');
    // The headings are buttons that do nothing yet, and say how the rows stand.
    await expect(cut.locator('thead button')).toHaveCount(6);
    await expect(page.locator('[data-a2ui-surface="table-empty"] thead th')).toHaveCount(2);
  });

  test('a figure has its name, its number and its unit', async ({ page }) => {
    await openServed(page, ['figure-up', 'figure-down', 'figure-own-text', 'figure-absent'].map(htmlOf).join(''));
    const numbers = page.locator('.a2ui-figure-number');
    expect(await numbers.evaluateAll(all => all.map(each => (getComputedStyle(each, '::before').content === 'none' ? '' : '–') + (each as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))).toEqual(['48210', '181440.5 EUR', '7 h 24 min', '–']);
    await expect(page.locator('.a2ui-figure-label').first()).toHaveText('Parcels delivered');
    // The change is worked out by the page, so there is none yet.
    await expect(page.locator('.a2ui-figure-change').first()).toBeHidden();
  });
});

test('when the page runs, each number and day is written for the person, each number has its unit, and the headings give theirs up', async ({ page, problems }) => {
  await openGallery(page, problems, 'page=Table');
  expect(await rowsOf(page, 'table-default')).toEqual(DEFAULT);
  // A screen reader hears "no value" where the eye sees a dash.
  const empty = page.locator('#table-default tbody tr').nth(3).locator('td').nth(2);
  await expect(empty.locator('.a2ui-said')).toHaveText('no value');
  expect(await empty.locator('.a2ui-said').evaluate(said => said.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
  expect((await rowsOf(page, 'table-days')).map(([day]) => day)).toEqual(['Week of', 'Nov 9, 2026', 'Nov 16, 2026', 'Nov 23, 2026', 'Nov 30, 2026', 'Dec 7, 2026']);
});

test('a press on a heading asks for the order and changes nothing, and the button for more asks for more', async ({ page, problems }) => {
  await openGallery(page, problems, 'page=Table states');
  const cut = page.locator('#table-cut');
  const marks = (): Promise<(string | null)[]> => cut.locator('thead th').evaluateAll(headings => headings.map(heading => heading.getAttribute('aria-sort')));
  const before = [await marks(), await rowsOf(page, 'table-cut')];
  await cut.getByRole('button', { name: 'Parcels' }).click();
  await expect(cut.locator('pre')).toHaveText('sort_rows {"by":"parcels","descending":false}');
  await cut.getByRole('button', { name: 'Depot' }).click();
  await expect(cut.locator('pre')).toHaveText('sort_rows {"by":"depot","descending":false}');
  expect([await marks(), await rowsOf(page, 'table-cut')]).toEqual(before);
  await expect(cut.locator('.a2ui-table-count')).toHaveText('5 of 12,400 rows');
  await cut.getByRole('button', { name: 'Show more rows' }).click();
  await expect(cut.locator('pre')).toHaveText('more_rows {}');
  // The mark of a column is no part of the name of its button.
  await expect(cut.locator('thead th[aria-sort="descending"] button')).toHaveAccessibleName('Parcels');
  await expect(page.locator('#table-empty .a2ui-table-count')).toHaveText('No rows.');
  // A table that has not come is no table of no rows.
  await expect(page.locator('#table-absent .a2ui-table-count')).toBeHidden();
});

for (const [name, viewport, settings] of [['at 320 pixels', { width: 320, height: 640 }, ''], ['with text at 200 %', { width: 768, height: 800 }, '&text=200'], ['at 320 pixels from right to left', { width: 320, height: 640 }, '&dir=rtl']] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    test('the page does not scroll sideways, a table does, its first column stays, and no cell is cut', async ({ page, problems }) => {
      await openGallery(page, problems, `page=Table states${settings}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      const box = page.locator('#table-long .a2ui-table-box');
      const measured = await box.evaluate(async box => {
        const rtl = getComputedStyle(box).direction === 'rtl';
        const start = (element: Element): number => (rtl ? box.getBoundingClientRect().right - element.getBoundingClientRect().right : element.getBoundingClientRect().left - box.getBoundingClientRect().left);
        box.scrollLeft = rtl ? -box.scrollWidth : box.scrollWidth;
        await new Promise(requestAnimationFrame);
        const [first, second] = box.querySelector('tbody tr')!.children as unknown as [HTMLElement, HTMLElement];
        return {
          scrolls: box.scrollWidth > box.clientWidth, moved: Math.abs(box.scrollLeft) > 0,
          // The cell that names the row is at the start of the box, and the next one has gone behind it.
          first: Math.round(start(first)), second: start(second) < first.getBoundingClientRect().width,
          cut: [...box.querySelectorAll('th, td')].filter(cell => cell.scrollWidth > cell.clientWidth + 1).length,
          // A box that scrolls is a stop for the keyboard, with the name of its table.
          stop: [box.getAttribute('tabindex'), box.getAttribute('role'), box.getAttribute('aria-labelledby') === box.querySelector('caption')!.id],
          narrow: first.getBoundingClientRect().width <= box.clientWidth * 0.6,
        };
      });
      expect(measured).toEqual({ scrolls: true, moved: true, first: expect.closeTo(1, 0), second: true, cut: 0, stop: ['0', 'region', true], narrow: true });
      // A table that fits is no stop.
      expect(await page.locator('#table-empty .a2ui-table-box').evaluate(box => [box.getAttribute('tabindex'), box.getAttribute('role')])).toEqual([null, null]);
    });

    test('a figure wraps, and a heading that sorts is large enough to touch', async ({ page, problems }) => {
      await openGallery(page, problems, `page=Figure${settings}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      await page.goto(`https://gallery.test/?page=Table${settings}`);
      await page.waitForSelector('html[data-ready]');
      const sizes = await page.locator('#table-sortable thead button').evaluateAll(buttons => buttons.map(button => { const { width, height } = button.getBoundingClientRect(); return Math.min(width, height); }));
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
    });
  });
}
