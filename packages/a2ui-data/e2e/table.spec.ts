// The Table and the Figure of "Forma Data" in a browser: what a person sees before and after the page runs, at 320
// pixels and with large text, and what a press sends. The same DOM from the server and from the page is gate G5:
// packages/a2ui/e2e/server-parity.spec.ts, the group "every entry of the gallery of Forma Data".
import type { Page } from '@playwright/test';
import { startServer } from '../../a2ui/e2e/support/parity/server.js';
import { ENTRIES, expect, openGallery, openServed, rowsOf, test } from './support.js';

const DEFAULT = [
  ['Depot', 'Share', 'Parcels', 'Revenue', 'Late', 'Opened'],
  ['Northgate', '28.4%', '12,840', '€51,360.50', '0.40%', 'Nov 15, 2021'],
  ['Harbour', '21.8%', '9,870', '€39,480.00', '1.50%', 'Mar 1, 2019'],
  ['Quayside', '20.6%', '9,310', '-€1,250.75', '2.25%', 'Jun 12, 2023'],
  ['Eastfield', '16.6%', '7,490', '–no value', '–no value', 'Sep 2, 2024'],
  ['Hillcrest', '12.6%', '5,690', '€22,760.00', '0.00%', '–no value'],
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
    // Numbers stand at the right of their column and words at its start.
    const sides = await page.locator('tbody tr').first().locator('th, td').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).textAlign));
    expect(sides).toEqual(['start', 'right', 'right', 'right', 'right', 'start']);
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

test("numbers of one column share their right edge and their heading's, also from right to left, and a mark for the order takes nothing of it", async ({ page, problems }) => {
  for (const settings of ['page=Table', 'page=Table&dir=rtl']) {
    await openGallery(page, problems, settings);
    for (const [entry, column] of [['table-default', 3], ['table-decimals', 2], ['table-sortable', 3]] as const) {
      const edges = await page.locator(`#${entry} table`).evaluate((table, column) => {
        const right = (element: Element): number => { const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect().right; };
        return [table.querySelector(`thead th:nth-child(${column}) :is(button, span) > span`)!, ...table.querySelectorAll(`tbody td:nth-child(${column}) > .a2ui-said`)].map(right);
      }, column);
      expect(edges.length, `${settings} ${entry}`).toBeGreaterThan(3);
      expect(Math.max(...edges) - Math.min(...edges), `${settings} ${entry}: ${edges}`).toBeLessThan(1);
    }
    // The mark stands beside the word, on the side where no digit is.
    const mark = (nth: number): Promise<string[]> => page.locator('#table-sortable thead button').nth(nth).evaluate(button => ['::before', '::after'].map(each => /^"(.)"/.exec(getComputedStyle(button, each).content)?.[1] ?? ''));
    expect([await mark(0), await mark(2)], settings).toEqual(settings.endsWith('rtl') ? [['', '\u2195'], ['', '\u25bc']] : [['', '\u2195'], ['\u25bc', '']]);
  }
});

test('the period of a figure keeps its place in the sentence, also in another script', async ({ page, problems }) => {
  await openGallery(page, problems, 'page=Figure');
  const [period, before] = await page.locator('#figure-rtl .a2ui-figure-change').evaluate(change => {
    const [text, said] = [change.firstChild!, change.textContent!];
    return [['\u2068', '\u2069'], ['(', ')']].map(([from, to]) => {
      const range = document.createRange();
      range.setStart(text, said.indexOf(from!) + 1);
      range.setEnd(text, said.indexOf(to!));
      const { left, right } = range.getBoundingClientRect();
      return { left, right };
    });
  });
  // "up 6.4% from" the period, and then the number in brackets.
  expect(period!.right - period!.left).toBeGreaterThan(20);
  expect(before!.left).toBeGreaterThanOrEqual(period!.right);
});

/** What stands on each line of these elements as the browser breaks it, in the order of the text. Marks of direction are left out, because nobody sees them. */
const linesOf = (page: Page, selector: string): Promise<string[][]> => page.locator(selector).evaluateAll(all => all.map(element => {
  const lines: [top: number, text: string][] = [];
  const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    for (const [at, letter] of [...node.nodeValue!].entries()) {
      if (/[\u061c\u200b\u200e\u200f\u2066-\u2069]/.test(letter)) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const box = [...range.getClientRects()].find(({ width }) => width > 0);
      if (!box) continue;
      const last = lines.at(-1);
      if (last && Math.abs(last[0] - box.bottom) < box.height / 2) last[1] += letter;
      else lines.push([box.bottom, letter]);
    }
  }
  return lines.map(([, text]) => text.trim());
}));
const figureOf = (id: string, figure: object): (typeof ENTRIES)[number] => ({ id, page: 'Below 0', state: 'below', messages: [{ version: '1.0', createSurface: { surfaceId: id, catalogId: 'https://getforma.dev/a2ui/catalogs/data/v1/catalog.json', components: [{ id: 'root', component: 'Figure', label: 'Profit', figure: { '@path': '/app/figure' } }], dataModel: { app: { figure } } } }] });
/** Amounts below 0: in a short sentence and in a long one, with a unit before the number and behind it, with a period in another script, with a unit of several words, and one that is longer than a line of a telephone. */
const BELOW = [
  ...['week 49', 'the week before last', 'the twelve months before that', 'November'].map((period, at) => figureOf(`euro-${at}`, { value: -11484.5, unit: 'EUR', previous: -10920, period })),
  figureOf('dollar', { value: -11484.5, unit: 'USD', previous: -10920.25, period: 'week 49' }),
  figureOf('kilos', { value: -12, unit: 'kg', previous: -10920.5, period: 'week 49' }),
  figureOf('alone', { value: 5, previous: -4 }),
  figureOf('script', { value: -11484.5, unit: 'EUR', previous: -10920, period: 'الأسبوع 49' }),
  figureOf('words', { value: -48210, unit: 'runs per working day', previous: -45310, period: 'week 49' }),
  figureOf('longest', { value: -1, unit: 'EUR', previous: -123456789012345.67, period: 'week 49' }),
];

for (const [language, sign] of [['en-US', '-'], ['de-DE', '-'], ['ar-EG', '-'], ['de-CH', '-'], ['fa', '\u2212']] as const) {
  test(`no line of a figure ends with the sign of an amount, on a telephone in ${language}, and nothing pushes the page wider`, async ({ page, problems }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const isRtl = /^(?:ar|fa)/.test(language);
    let broken = 0;
    for (const text of ['100', '200']) for (const entries of [undefined, BELOW]) {
      await page.unrouteAll();
      await openGallery(page, problems, `lang=${language}&text=${text}${isRtl ? '&dir=rtl' : ''}`, entries ?? ENTRIES.filter(({ page }) => /figure|shares/i.test(page)));
      for (const font of ['', 'Verdana, "DejaVu Sans", sans-serif']) for (const width of [360, 340, 320]) {
        await page.setViewportSize({ width, height: 740 });
        await page.evaluate(font => { document.body.style.fontFamily = font; }, font);
        const sentences = await linesOf(page, '.a2ui-figure-change');
        const numbers = await linesOf(page, '.a2ui-figure-number > .a2ui-said');
        const at = `${text} % ${font} ${width}`;
        expect([...sentences, ...numbers].flat().filter(line => /[-\u2212]\P{Nd}*$|\($/u.test(line)), at).toEqual([]);
        // The amounts are there, each with its sign on its own line, and only the one that is longer than a line goes on.
        const signed = sentences.filter(lines => lines.join('').includes(sign));
        expect(signed.length, at).toBeGreaterThanOrEqual(entries ? BELOW.length : 2);
        broken += sentences.filter(lines => lines.length > 1).length;
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
        // An amount is in two pieces only where a whole line does not hold it.
        const torn = await page.locator('.a2ui-amount').evaluateAll(all => all.flatMap(amount => {
          const { top, bottom } = amount.getBoundingClientRect();
          const line = Number.parseFloat(getComputedStyle(amount).lineHeight);
          if (!amount.textContent || bottom - top < 1.5 * line) return [];
          const room = amount.parentElement!.parentElement!.getBoundingClientRect().width;
          (amount as HTMLElement).style.whiteSpace = 'nowrap';
          (amount as HTMLElement).style.maxInlineSize = 'none';
          const { width } = amount.getBoundingClientRect();
          amount.removeAttribute('style');
          return [{ text: amount.textContent, isLonger: width > room - 17 }];
        }));
        expect(torn.filter(({ isLonger }) => !isLonger), at).toEqual([]);
        if (width === 360) expect(torn.filter(({ text }) => !/\p{Nd}{3}(?:.\p{Nd}{3}){3}|runs per working day/u.test(text)), `${at}: every amount but the longest and the one with a unit of several words is whole`).toEqual([]);
      }
    }
    expect(broken, 'some sentence has to break, or this shows nothing').toBeGreaterThan(10);
  });
}

test('a figure breaks its lines between words, in its unit and in the words of the application, on a telephone', async ({ page, problems, browserName }) => {
  const figures = [
    figureOf('above', { value: 48210, unit: 'runs per working day', previous: 45310, period: 'week 49' }),
    figureOf('below', { value: -4821, unit: 'runs per working day', previous: -4531, period: 'week 49' }),
    figureOf('hyphen', { value: -4, unit: 'van-hours', previous: -5, period: 'week 49' }),
    // The other two do not end a line with a slash, and take the word apart where the line is full.
    ...(browserName === 'firefox' ? [figureOf('slash', { value: -4, unit: 'parcels/day', previous: -5, period: 'week 49' })] : []),
    figureOf('own', { value: -12840, text: 'twelve thousand below the plan', previous: -5, period: 'week 49' }),
  ];
  const wordsOf = (text: string): string[] => text.split(/\s+|(?<=[-/])/);
  let broken = 0;
  for (const text of ['100', '200']) for (const width of [360, 320]) for (const font of ['', 'Verdana, "DejaVu Sans", sans-serif']) {
    // The number and the first word of its unit are one piece, and with text at 200 % only 360 pixels hold it in every font.
    if (text === '200' && width === 320) continue;
    await page.unrouteAll();
    await page.setViewportSize({ width, height: 740 });
    await openGallery(page, problems, `text=${text}`, figures);
    await page.evaluate(font => { document.body.style.fontFamily = font; }, font);
    const selector = '.a2ui-figure-number > :is(.a2ui-plain, .a2ui-said), .a2ui-figure-change';
    const texts = (await page.locator(selector).allTextContents()).map(text => wordsOf(text.replace(/[\u2068\u2069]/g, '')));
    const lines = await linesOf(page, selector);
    expect(lines).toHaveLength(3 * figures.length);
    expect(lines.flatMap((lines, at) => lines.flatMap(wordsOf).filter(word => !texts[at]!.includes(word))), `${text} % ${font} ${width}`).toEqual([]);
    broken += lines.filter(lines => lines.length > 1).length;
  }
  expect(broken, 'some of them have to break, or this shows nothing').toBeGreaterThan(10);
});

test('an amount below 0 is copied as it was written, and each of its signs stands where it does in a sentence of one piece', async ({ page, problems }) => {
  for (const settings of ['lang=en-US', 'lang=en-US&dir=rtl', 'lang=de-DE&dir=rtl', 'lang=ar-EG', 'lang=ar-EG&dir=rtl', 'lang=fa&dir=rtl', 'lang=he&dir=rtl', 'lang=tr', 'lang=tr&dir=rtl']) {
    await page.unrouteAll();
    await openGallery(page, problems, settings, BELOW.slice(0, 8));
    const all = await page.locator('.a2ui-figure-change').evaluateAll(all => all.map(change => {
      /** From left to right, as the eye has them. */
      const seen = (element: Element): string => {
        const letters: [left: number, letter: string][] = [];
        const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = texts.nextNode(); node; node = texts.nextNode()) for (const [at, letter] of [...node.nodeValue!].entries()) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          const { left, width } = range.getBoundingClientRect();
          if (width > 0 && letter.trim()) letters.push([left, letter]);
        }
        return letters.sort(([one], [other]) => one - other).map(([, letter]) => letter).join('');
      };
      const selection = getSelection()!;
      selection.selectAllChildren(change);
      const copied = String(selection);
      selection.removeAllRanges();
      const text = change.textContent!;
      const split = seen(change);
      const parts = change.childElementCount;
      const kept = [...change.childNodes];
      change.replaceChildren(text);
      const whole = seen(change);
      change.replaceChildren(...kept);
      return { text, copied, split, whole, parts, direction: getComputedStyle(change).direction };
    }));
    expect(all).toHaveLength(8);
    for (const { text, copied, split, whole, parts, direction } of all) {
      // It is that of the words. One period is in Arabic, and in Turkish the period is what the sentence begins with.
      expect(direction, `${settings}: ${text}`).toBe(settings.startsWith('lang=ar') ? 'rtl' : 'ltr');
      expect(parts).toBe(1);
      // Firefox copies a space that does not break as an ordinary one, wherever it stands.
      expect(copied.trim().replace(/\u00a0/g, ' '), settings).toBe(text.trim().replace(/\u00a0/g, ' '));
      expect(split, `${settings}: ${text}`).toBe(whole);
    }
    const written = await page.evaluate(lang => new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR' }).format(-10920), settings.slice(5).split('&')[0]!);
    expect(all[0]!.text, settings).toContain(`(${written})`);
    if (settings.startsWith('lang=tr')) for (const at of [0, 7]) expect(all[at]!.split, settings).toContain(`(${written})`);
  }
});

test('a table without rows, and one without headings, ends in one line', async ({ page, problems }) => {
  await openGallery(page, problems, 'page=Table states');
  const lines = (selector: string): Promise<string[]> => page.locator(selector).evaluateAll(all => all.map(each => getComputedStyle(each).borderBlockEndWidth));
  expect(await lines('#table-empty thead th')).toEqual(['0px', '0px']);
  expect(await lines('#table-absent caption')).toEqual(['0px']);
  expect([await lines('#table-empty caption'), await lines('#table-one thead th')]).toEqual([['1px'], ['1px', '1px']]);
});

test('nothing below a figure or a table that is cut moves down when the page runs', async ({ page, problems }) => {
  const [figure, table] = ['figure-up', 'table-cut'];
  const heights = async (): Promise<number[]> => Promise.all([['.a2ui-figure', figure], ['.a2ui-table', table]].map(([root, id]) => page.locator(`:is(#${id}, [data-a2ui-surface="${id}"]) ${root}`).evaluate(element => Math.round(element.getBoundingClientRect().height))));
  await openServed(page, htmlOf('figure-up') + htmlOf('table-cut') + htmlOf('figure-alone') + htmlOf('table-one'));
  const served = await heights();
  // The room is empty, and nothing in it can be pressed or read. Without a change to come, or more rows, there is none.
  await expect(page.locator('[data-a2ui-surface="table-cut"] .a2ui-table-more')).toBeHidden();
  const roomOf = (selector: string): Promise<number> => page.locator(selector).evaluate(element => element.getBoundingClientRect().height);
  expect(await roomOf('[data-a2ui-surface="figure-up"] .a2ui-figure-change')).toBeGreaterThan(10);
  expect([await roomOf('[data-a2ui-surface="figure-alone"] .a2ui-figure-change'), await roomOf('[data-a2ui-surface="table-one"] .a2ui-table-count')]).toEqual([0, 0]);
  await page.unrouteAll();
  await openGallery(page, problems);
  expect(served).toEqual(await heights());
  expect(await roomOf('#table-one .a2ui-table-count')).toBe(0);
});

test('on paper every table is as wide as the sheet, and no number is cut', async ({ page, problems }) => {
  // An A4 sheet with no margin, in the pixels of CSS.
  await page.setViewportSize({ width: 794, height: 1123 });
  await openGallery(page, problems);
  await page.emulateMedia({ media: 'print' });
  const measured = await page.locator('.a2ui-table table').evaluateAll(tables => tables.map(table => ({
    table: table.closest('main > section')!.id, out: Math.round(table.getBoundingClientRect().right - document.documentElement.clientWidth),
    cut: [...table.querySelectorAll('th, td')].filter(cell => cell.scrollWidth > cell.clientWidth + 1).length,
  })));
  expect(measured.length).toBeGreaterThan(8);
  expect(measured.filter(({ out, cut }) => out > 0 || cut > 0)).toEqual([]);
  // On a screen the long one is wider than that.
  await page.emulateMedia({ media: 'screen' });
  expect(await page.locator('#table-long table').evaluate(table => table.getBoundingClientRect().width)).toBeGreaterThan(794);
});

test('on paper a dark page prints dark on white, with the headings of a table at the top of each sheet and no row cut in two', async ({ page, problems }) => {
  await openGallery(page, problems, 'theme=dark');
  /** How light a colour is as a browser paints it, from 0 to 1, and how much of it is there. */
  const colours = (): Promise<{ words: number; fills: number; cells: number }> => page.evaluate(() => {
    const ink = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
    const painted = (colour: string): [number, number] => {
      ink.clearRect(0, 0, 1, 1);
      ink.fillStyle = colour;
      ink.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 0] = ink.getImageData(0, 0, 1, 1).data;
      const [red, green, blue] = [r, g, b].map(part => (a ? part / a : 0)).map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
      return [0.2126 * red! + 0.7152 * green! + 0.0722 * blue!, a / 255];
    };
    const cells = [...document.querySelectorAll<HTMLElement>('.a2ui-table :is(th, td, caption), .a2ui-figure > *')].filter(cell => cell.getClientRects().length > 0);
    return {
      cells: cells.length,
      // Words that are light, and fills that are dark.
      words: cells.filter(cell => painted(getComputedStyle(cell).color)[0] > 0.2).length,
      fills: cells.filter(cell => { const [light, there] = painted(getComputedStyle(cell).backgroundColor); return there > 0.5 && light < 0.5; }).length,
    };
  });
  const onScreen = await colours();
  expect(onScreen.cells).toBeGreaterThan(50);
  expect(onScreen.words).toBe(onScreen.cells);
  await page.emulateMedia({ media: 'print' });
  expect(await colours()).toEqual({ cells: onScreen.cells, words: 0, fills: 0 });
  // The headings are a group that a browser repeats on each sheet, and no row is divided between two of them.
  const table = page.locator('#table-long table');
  expect(await table.evaluate(table => [getComputedStyle((table as HTMLTableElement).tHead!).display, ...new Set([...(table as HTMLTableElement).rows].map(row => getComputedStyle(row).breakInside))])).toEqual(['table-header-group', 'avoid']);
  // Nothing that can only be pressed, and nothing that stays in sight while the rest moves.
  expect(await page.locator('.a2ui-table').evaluateAll(tables => tables.flatMap(each => [...each.querySelectorAll<HTMLElement>('*')]).filter(part => part.matches('.a2ui-table-more') ? part.getClientRects().length > 0 : getComputedStyle(part).position === 'sticky').length)).toBe(0);
});

test.describe('at 320 pixels with text at 200 %', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('a name is no wider than the box that it stands in, and the box shows that there is more to the side', async ({ page, problems, browserName }) => {
    for (const direction of ['ltr', 'rtl']) {
      await openGallery(page, problems, `page=Table states&text=200&dir=${direction}`);
      for (const entry of ['table-one', 'table-own-text', 'table-long']) {
        const box = page.locator(`#${entry} .a2ui-table-box`);
        // Every name is whole in the box before anybody moves the table.
        const out = await box.evaluate((box, rtl) => {
          const { left, right } = box.getBoundingClientRect();
          return Math.max(...[...box.querySelectorAll('tbody th > span')].map(name => name.getBoundingClientRect()).map(name => (rtl ? left - name.left : name.right - right)));
        }, direction === 'rtl');
        expect(out, `${entry} ${direction}`).toBeLessThanOrEqual(0);
        // A pixel of the last row at the end of the box: darker than the fill while there is more, and the fill at the end.
        const shade = async (): Promise<number> => page.evaluate(async ([bytes, rtl]) => {
          const picture = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
          const canvas = new OffscreenCanvas(picture.width, picture.height).getContext('2d')!;
          canvas.drawImage(picture, 0, 0);
          return canvas.getImageData(rtl ? 3 : picture.width - 4, picture.height - 16, 1, 1).data[0]!;
        }, [[...await box.screenshot()], direction === 'rtl'] as const);
        const more = await shade();
        await box.evaluate((box, rtl) => { box.scrollLeft = rtl ? -box.scrollWidth : box.scrollWidth; }, direction === 'rtl');
        expect([more < 245, await shade()], `${entry} ${direction}: ${more}`).toEqual([true, 255]);
        // For a picture the test's tool adds a style to the page. The policy refuses it, and WebKit says so on the console.
        if (browserName === 'webkit') problems.splice(0, Infinity, ...problems.filter(problem => !/Refused to apply a stylesheet/.test(problem)));
      }
    }
  });
});

// The second font is wide, as the one that a machine with Linux has by itself.
for (const [name, width, settings, font] of [
  ['a wide screen', 1280, '', ''], ['a telephone', 360, '', ''], ['a telephone with text at 200 %', 360, '&text=200', ''], ['a telephone with text at 200 % in a wide font', 360, '&text=200', 'Verdana, "DejaVu Sans", sans-serif'],
] as const) {
  for (const [kind, entry] of [['three figures side by side', 'Figures in a row'], ['figures in cards and in a column side by side', 'Figures in cards']] as const) test(`${kind} keep each number in one piece and in sight on ${name}, and what does not fit is on the next line`, async ({ page, problems }) => {
    await page.setViewportSize({ width, height: 740 });
    await openGallery(page, problems, `page=${entry}${settings}`);
    await page.evaluate(font => { document.body.style.fontFamily = font; }, font);
    const row = page.locator('main .a2ui-row');
    const { rows, ...seen } = await row.evaluate(row => {
      const linesOf = (element: Element): number => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
      };
      const figures = [...row.querySelectorAll('.a2ui-figure')];
      const numbers = figures.map(figure => figure.querySelector('.a2ui-figure-number > .a2ui-said')!);
      const names = figures.map(figure => figure.querySelector('.a2ui-figure-label')!);
      const box = row.getBoundingClientRect();
      const isIn = (element: Element): boolean => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const { left, right } = range.getBoundingClientRect();
        return left >= box.left - 1 && right <= box.right + 1;
      };
      return {
        lines: numbers.map(linesOf),
        // No word of a name is broken either: it has at most a line for each word.
        words: names.every(label => linesOf(label) <= label.textContent!.split(' ').length),
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hidden: [...numbers, ...names].filter(element => !isIn(element)).map(element => element.textContent),
        // At most a part of a card's empty edge.
        out: Math.floor((row.scrollWidth - row.clientWidth) / 8),
        rows: new Set([...row.children].map(child => Math.round(child.getBoundingClientRect().top))).size,
      };
    });
    expect(seen).toEqual({ lines: [1, 1, 1], wide: 0, words: true, hidden: [], out: 0 });
    expect(rows > 1).toBe(width === 360);
    await expect(row.locator('.a2ui-figure-number > .a2ui-said').first()).toHaveText('-€11,484.50');
  });
}

test('cards with a figure and a sentence stand side by side where they fit, and below each other on a telephone', async ({ page, problems }) => {
  await openGallery(page, problems, 'page=Figures in cards');
  const row = page.locator('main .a2ui-row');
  await row.evaluate(row => {
    for (const child of row.children) {
      const sentence = Object.assign(document.createElement('span'), { className: 'a2ui-text', textContent: 'Compared with the same week of the last year, without the holidays' });
      child.append(sentence);
    }
  });
  const lines = (): Promise<number> => row.evaluate(row => new Set([...row.children].map(child => Math.round(child.getBoundingClientRect().top))).size);
  for (const [width, expected] of [[1280, 1], [768, 1], [360, 3]] as const) {
    await page.setViewportSize({ width, height: 740 });
    expect(await lines(), `${width}`).toBe(expected);
    expect(await row.evaluate(row => row.scrollWidth - row.clientWidth), `${width}`).toBe(0);
  }
});

/** Of the first row of an entry: what each child holds beside its padding, on which line it starts, and how far the row scrolls. */
const sharesOf = (page: Page, entry: string): Promise<{ widths: number[]; lines: number; out: number }> => page.locator(`#${entry} .a2ui-row, [data-a2ui-surface="${entry}"] .a2ui-row`).evaluate(row => {
  const children = [...row.children];
  return {
    widths: children.map(child => { const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(child); return child.getBoundingClientRect().width - parseFloat(paddingInlineStart) - parseFloat(paddingInlineEnd); }),
    lines: new Set(children.map(child => Math.round(child.getBoundingClientRect().top))).size,
    out: row.scrollWidth - row.clientWidth,
  };
});

test('a figure and a table take their share of a row, as the page draws them and as the server wrote them, and go below each other on a telephone', async ({ page, problems }) => {
  const entries = ['weighted-figures', 'weighted-table'] as const;
  const check = async (width: number): Promise<void> => {
    await page.setViewportSize({ width, height: 740 });
    for (const entry of entries) {
      const { widths, lines, out } = await sharesOf(page, entry);
      expect({ lines, out }, `${entry} at ${width}`).toEqual({ lines: 1, out: 0 });
      expect(widths[1]! / widths[0]!, `${entry} at ${width}`).toBeCloseTo(2, 1);
    }
    // Without a weight a table takes the room that the figure leaves.
    const { widths, lines } = await sharesOf(page, 'table-in-a-row');
    expect(lines).toBe(1);
    expect(widths[1]).toBeGreaterThan(300);
  };
  const checkNarrow = async (): Promise<void> => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const entry of ['weighted-table', 'table-in-a-row']) {
      const { widths, lines, out } = await sharesOf(page, entry);
      expect({ lines, out }, entry).toEqual({ lines: 2, out: 0 });
      expect(widths[1], entry).toBeGreaterThan(280);
    }
  };
  // A style attribute of the server needs a policy that lets one in. Without it the page sets the share when it runs.
  await openServed(page, ['weighted-figures', 'weighted-table', 'table-in-a-row'].map(htmlOf).join(''), "default-src 'none'; style-src 'self'; style-src-attr 'unsafe-inline'");
  await check(768);
  await checkNarrow();
  await page.unrouteAll();
  await openGallery(page, problems, 'page=Shares of a row');
  await check(1280);
  await check(768);
  await checkNarrow();
  // With large text two figures do not fit beside each other either, and no number is cut.
  await openGallery(page, problems, 'page=Shares of a row&text=200');
  for (const entry of entries) expect(await sharesOf(page, entry), entry).toMatchObject({ lines: 2, out: 0 });
});

test('a table is as wide as the column that it stands in, however that aligns its children, also in a card and in a list, and in a sideways list as wide as the list lets it be', async ({ page, problems }) => {
  /** How much room is left beside each of the four tables, and the width of the last one beside the most that its list lets it have. */
  const check = async (width: number): Promise<void> => {
    await page.setViewportSize({ width, height: 900 });
    const measured = await page.locator(':is(#table-in-a-column, [data-a2ui-surface="table-in-a-column"]) .a2ui-table').evaluateAll(tables => tables.map(table => {
      const { paddingInlineStart, paddingInlineEnd, borderInlineStartWidth, borderInlineEndWidth } = getComputedStyle(table.parentElement!);
      const edges = [paddingInlineStart, paddingInlineEnd, borderInlineStartWidth, borderInlineEndWidth].map(parseFloat);
      return { table: table.getBoundingClientRect().width, room: table.parentElement!.getBoundingClientRect().width - edges.reduce((sum, edge) => sum + edge), cut: table.querySelector('.a2ui-table-box')!.scrollWidth - table.querySelector('.a2ui-table-box')!.clientWidth };
    }));
    expect(measured.length).toBe(4);
    const [alone, carded, listed, sideways] = measured;
    for (const { table, room } of [alone!, carded!, listed!]) expect(Math.abs(table - room), `${width}: ${table} of ${room}`).toBeLessThan(1);
    // Each of what holds one is as wide as the column too, and not only as wide as its table.
    const surface = await page.locator(':is(#table-in-a-column, [data-a2ui-surface="table-in-a-column"]) .a2ui-column').first().evaluate(column => [...column.children].map(child => child.getBoundingClientRect().width - column.getBoundingClientRect().width));
    // A list has room for the ring of what has the focus outside of its edges.
    for (const less of surface) expect(less, `${width}: ${surface}`).toBeGreaterThan(-1);
    expect(Math.abs(sideways!.table - Math.min(320, sideways!.room * 0.85)), `${width}: ${sideways!.table} of ${sideways!.room}`).toBeLessThan(1);
    if (width > 700) expect([alone!.cut, carded!.cut, listed!.cut]).toEqual([0, 0, 0]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  };
  await openServed(page, htmlOf('table-in-a-column'));
  for (const width of [1280, 768, 360]) await check(width);
  await page.unrouteAll();
  await openGallery(page, problems, 'page=Tables in a column');
  for (const width of [1280, 768, 360]) await check(width);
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
