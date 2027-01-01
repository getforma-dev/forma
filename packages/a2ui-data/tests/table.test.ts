// The Table of the catalog "Forma Data", as a page draws it (docs/design/agent-ui/DATA-CATALOG.md, sections 2, 4 and 5).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDataCatalog } from '../src/index.js';
import { at, DEPOTS, draw } from './support.js';

afterEach(() => document.body.replaceChildren());

const table = (more: object = {}) => ({ component: 'Table', title: 'Parcels by depot', data: at('/app/depots'), ...more });
const sortable = { sortBy: at('/sort/by'), descending: at('/sort/descending'), sort: { event: { name: 'sort_rows', context: { by: at('/sort/by'), descending: at('/sort/descending') } } } };

describe('a table', () => {
  it('is a table with a caption, a heading for each column and one for each row', () => {
    const { find, all } = draw(table(), { app: { depots: DEPOTS } });
    expect(find('caption').textContent?.trim()).toBe('Parcels by depot');
    expect(all('thead th').map(heading => [heading.getAttribute('scope'), heading.getAttribute('aria-sort'), heading.getAttribute('data-kind'), heading.textContent?.trim().replace(/\s+/g, ' ')])).toEqual([
      ['col', 'none', 'text', 'Depot'], ['col', 'none', 'number', 'Share percent'], ['col', 'descending', 'number', 'Parcels'], ['col', 'none', 'number', 'Revenue EUR'],
      ['col', 'none', 'number', 'Load kg'], ['col', 'none', 'text', 'Note'], ['col', 'none', 'date', 'Opened'],
    ]);
    expect(all('tbody th').map(heading => [heading.getAttribute('scope'), heading.textContent])).toEqual([['row', 'Northgate'], ['row', 'Harbour'], ['row', 'Hillcrest']]);
    expect(all('tbody tr').map(row => row.querySelectorAll('td').length)).toEqual([6, 6, 6]);
    // Without the action a heading is no button, and nothing can be pressed.
    expect(all('button')).toEqual([]);
    expect(find('.a2ui-table-box').getAttribute('aria-labelledby')).toBeNull();
  });

  it('each kind of cell has what the data holds, and what the page says of it in the language of the page', () => {
    const { cells, find } = draw(table(), { app: { depots: DEPOTS } });
    // Words | number | said. A number has its unit, a number with words of its own keeps them, and a day is written out.
    expect(cells()).toEqual([
      ['Northgate|', '|45.2|45.2%', '|12840|12,840', '|51360.5|€51,360.50', '|1840|1,840\u00a0kg', 'New ramp||', '2021-11-15||Nov 15, 2021'],
      // A negative number has its sign. What is missing is said in words and is never a 0.
      ['Harbour|', '|34.8|34.8%', '|9870|9,870', '|-120|-€120.00', '||no value', '||no value', '2019-03-01||Mar 1, 2019'],
      ['Hillcrest|', '|20|20.0%', '|5690|5,690', 'nothing yet|0|', '|0|0\u00a0kg', '||no value', '||no value'],
    ]);
    // Newer language data puts a narrow space before "AM".
    expect(find('.a2ui-about').textContent?.replace('\u202f', ' ')).toBe('2026-12-14T06:00:00ZDec 14, 2026, 6:00 AM dispatch log');

    document.body.replaceChildren();
    const german = draw(table(), { app: { depots: DEPOTS } }, { locale: 'de-DE', timeZone: 'Europe/Berlin' });
    expect(german.cells()[0]).toEqual(['Northgate|', '|45.2|45,2\u00a0%', '|12840|12.840', '|51360.5|51.360,50\u00a0€', '|1840|1.840\u00a0kg', 'New ramp||', '2021-11-15||15.11.2021']);
    // A day is that day in every time zone, and a moment is in the page's.
    expect(german.find('.a2ui-when > .a2ui-said').textContent).toBe('14.12.2026, 07:00');
  });

  it('a number has every decimal that it was given, and a column as many as the number with the most, so that digits stand under digits', () => {
    const column = (values: readonly unknown[], unit?: string): string[] => {
      document.body.replaceChildren();
      const data = { columns: [{ key: 'n', label: 'Name' }, { key: 'v', label: 'Value', kind: 'number', ...(unit && { unit }) }], rows: values.map((value, index) => ({ key: `r${index}`, name: `r${index}`, cells: [typeof value === 'object' ? value : { value }] })) };
      return draw(table(), { app: { depots: data } }).all('td > .a2ui-said').map(said => said.textContent?.replace('\u00a0', ' ') ?? '');
    };
    expect(column([0.0004], 'kg')).toEqual(['0.0004 kg']);
    expect(column([0.004, 28.456], 'percent')).toEqual(['0.004%', '28.456%']);
    // What a computer adds after the fifteenth digit is no part of the number, and a whole number has all of its digits.
    expect(column([0.1 + 0.2, 13.299999999999999])).toEqual(['0.3', '13.3']);
    expect(column([12.34567, 9_007_199_254_740_991])).toEqual(['12.34567', '9,007,199,254,740,991.00000']);
    expect(column([12.5, 1.25, -7.125, 3, {}, { value: 0.00001, text: 'a trace' }])).toEqual(['12.500', '1.250', '-7.125', '3.000', 'no value', '']);
    expect(column([7.9, 7, 6.1], 'percent')).toEqual(['7.9%', '7.0%', '6.1%']);
    // One number with very many decimals does not fill up the others with as many.
    expect(column([1 / 3, 2])).toEqual(['0.333333333333333', '2.000000']);
    expect(column([5e-324])).toEqual(['5e-324']);
    // A currency is rounded to its own decimals, and an amount that is not 0 is never 0.
    expect(column([19.987, 0.0042, -0.001, 0, 5], 'EUR')).toEqual(['€19.99', '€0.0042', '-€0.001', '€0.00', '€5.00']);
    expect(column([1200.4, 0.3], 'JPY')).toEqual(['¥1,200', '¥0.3']);
    // Three capitals that are no currency are a unit as any other.
    expect(column([1200], 'TEU')).toEqual(['1,200 TEU']);
    expect(column([900], 'KWH')).toEqual(['900 KWH']);
    // A 0 has no sign.
    expect([column([-0]), column([-0], 'EUR')]).toEqual([['0'], ['€0.00']]);

    // Each column has its own, past the tenth too, and to find it costs a cell nothing for the others.
    document.body.replaceChildren();
    const wide = Array.from({ length: 300 }, (_, index) => (index % 7) + 1);
    const split = vi.spyOn(String.prototype, 'split');
    const drawn = draw(table(), { app: { depots: { columns: [{ key: 'n', label: 'Name' }, ...wide.map((_, index) => ({ key: `c${index}`, label: `C${index}`, kind: 'number' }))], rows: [{ key: 'a', name: 'a', cells: wide.map(places => ({ value: Number(`0.${'1'.repeat(places)}`) })) }, { key: 'b', name: 'b', cells: wide.map(() => ({ value: 2 })) }] } } });
    const whole = split.mock.contexts.filter(text => String(text).length >= wide.length).length;
    split.mockRestore();
    expect(whole).toBeLessThan(10);
    expect(drawn.cells()[1]!.slice(1).map(cell => cell.split('|')[2]!.split('.')[1]!.length)).toEqual(wide.map(places => Math.min(places, 6)));

    // A cell that changes takes its column along.
    document.body.replaceChildren();
    const { surface, all } = draw(table(), { app: { depots: { columns: [{ key: 'n', label: 'Name' }, { key: 'v', label: 'Value', kind: 'number' }], rows: [{ key: 'a', name: 'a', cells: [{ value: 3 }] }, { key: 'b', name: 'b', cells: [{ value: 4 }] }] } } });
    surface.dataModel.set('/app/depots/rows/1/cells/0/value', 4.25 as never);
    expect(all('td > .a2ui-said').map(said => said.textContent)).toEqual(['3.00', '4.25']);
  });

  it('a day of the first centuries is that day, and a time without a zone is written as it stands', () => {
    const shownAs = (name: string, asOf: string, options: Parameters<typeof draw>[2] = {}): (string | undefined)[] => {
      document.body.replaceChildren();
      const { cells, find } = draw(table(), { app: { depots: { asOf, columns: [{ key: 'day', label: 'Day', kind: 'date' }], rows: [{ key: 'r', name }] } } }, options);
      return [cells()[0]?.[0], find('.a2ui-when > .a2ui-said').textContent?.replace('\u202f', ' ')];
    };
    // The year 50 is not 1950. The year 0 has no number of its own in any calendar here, so its text stays.
    expect(shownAs('0050-01-01', '0050-01-01T06:00:00Z')).toEqual(['0050-01-01|Jan 1, 50', 'Jan 1, 50, 6:00 AM']);
    expect(shownAs('0000-01-01', '0000-01-01T06:00:00Z')).toEqual(['0000-01-01|', '']);
    const there = { timeZone: 'America/Los_Angeles' };
    // The machine is in another zone than the page (vitest.config.ts), and neither moves it.
    expect(new Date('2026-12-14T06:00:00').getTimezoneOffset()).toBe(-540);
    expect(shownAs('2026-12-14', '2026-12-14T06:00:00', there)).toEqual(['2026-12-14|Dec 14, 2026', 'Dec 14, 2026, 6:00 AM']);
    expect(shownAs('2026-12-14', '2026-12-14T06:00:00Z', there)[1]).toBe('Dec 13, 2026, 10:00 PM');
    expect(shownAs('2026-12-14', '2026-12-14T06:00:00-05:00', there)[1]).toBe('Dec 14, 2026, 3:00 AM');
  });

  it('the first column of days is written out, and a text that is no day stays as it is', () => {
    const weeks = { columns: [{ key: 'week', label: 'Week of', kind: 'date', sorted: 'ascending' }, { key: 'parcels', label: 'Parcels', kind: 'number' }], rows: [{ key: 'w49', name: '2026-11-30', cells: [{ value: 45310 }] }, { key: 'w50', name: '2026-02-30', cells: [{ text: 'soon' }] }, { key: 'w51', cells: [{ value: 'many' }] }] };
    const { cells } = draw(table(), { app: { depots: weeks } });
    expect(cells()).toEqual([['2026-11-30|Nov 30, 2026', '|45310|45,310'], ['2026-02-30|', 'soon||'], ['|', '||no value']]);
  });

  it('every string of the data is text, whatever it holds', () => {
    const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script>&amp;';
    const data = { asOf: hostile, source: hostile, columns: [{ key: hostile, label: hostile, unit: hostile }, { key: 'b', label: hostile, kind: 'number', unit: hostile }], rows: [{ key: hostile, name: hostile, cells: [{ text: hostile }] }, { key: 'r2', name: 'x', cells: [{ value: 1 }] }] };
    const { element, find, cells } = draw(table({ title: hostile }), { app: { depots: data } });
    expect(element.querySelectorAll('img, script')).toHaveLength(0);
    expect(find('caption').textContent?.trim()).toBe(hostile);
    expect(find('thead th').textContent).toBe(`${hostile} ${hostile}`);
    expect(cells()).toEqual([[`${hostile}|`, `${hostile}||`], ['x|', `|1|1\u00a0${hostile}`]]);
    expect(find('.a2ui-source').textContent).toBe(hostile);
    expect(find('.a2ui-when').textContent).toBe(hostile);
  });

  it('says how many rows it shows of how many, and offers more only while there are more and somebody would hear', () => {
    const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ key: `r${index}`, name: `Row ${index}`, cells: [{ value: index }] }));
    const data = (count: number, total?: number) => ({ app: { depots: { columns: [{ key: 'n', label: 'Name' }, { key: 'v', label: 'Value', kind: 'number' }], rows: rows(count), ...(total !== undefined && { total }) } } });
    const more = { more: { event: { name: 'more_rows' } } };
    const drawn = (count: number, total?: number, settings: object = more) => {
      document.body.replaceChildren();
      const { find, all, surface, actions } = draw(table(settings), data(count, total));
      return { count: find('.a2ui-table-count').textContent, rows: all('tbody tr').length, button: all('.a2ui-table-more').map(button => [button.hidden, button.textContent]), find, surface, actions };
    };
    expect(drawn(0)).toMatchObject({ count: 'No rows.', rows: 0, button: [[true, 'Show more rows']] });
    // None of many is no table of no rows, and the button for more stands under it.
    expect(drawn(0, 12_400)).toMatchObject({ count: '0 of 12,400 rows', rows: 0, button: [[false, 'Show more rows']] });
    expect(drawn(1)).toMatchObject({ count: '', rows: 1, button: [[true, 'Show more rows']] });
    expect(drawn(200, 200)).toMatchObject({ count: '', rows: 200, button: [[true, 'Show more rows']] });
    expect(drawn(200, 12_400)).toMatchObject({ count: '200 of 12,400 rows', rows: 200, button: [[false, 'Show more rows']] });
    // Without the action nobody would hear a press, so there is no button. The sentence stays.
    expect(drawn(200, 12_400, {})).toMatchObject({ count: '200 of 12,400 rows', button: [] });

    const { find, surface, actions } = drawn(2, 5);
    find('.a2ui-table-more').click();
    expect(actions.map(({ name, sourceComponentId }) => [name, sourceComponentId])).toEqual([['more_rows', 'root']]);
    // The application sends the rows, and the sentence and the button follow the data.
    surface.dataModel.set('/app/depots/rows', rows(5) as never);
    expect([find('.a2ui-table-count').textContent, find('.a2ui-table-more').hidden]).toEqual(['', true]);
  });

  it('a press on a heading writes what is asked for and raises the action, and the mark stays how the rows stand', () => {
    const { find, all, surface, actions } = draw(table(sortable), { app: { depots: DEPOTS } });
    const marks = (): (string | null)[] => all('thead th').map(heading => heading.getAttribute('aria-sort'));
    const before = marks();
    const press = (label: string): void => all('thead button').find(button => button.textContent?.startsWith(label))?.click();
    expect(all('thead button')).toHaveLength(7);
    expect(find('caption').textContent).toBe('Parcels by depot A press on a column heading sorts by it.');

    // The rows stand by this column with the largest first: the other way round.
    press('Parcels');
    expect(surface.dataModel.get('/sort')).toEqual({ by: 'parcels', descending: false });
    // A column of numbers that they do not stand by: the largest first. A column of words: the first word first.
    press('Revenue');
    expect(surface.dataModel.get('/sort')).toEqual({ by: 'revenue', descending: true });
    press('Depot');
    expect(surface.dataModel.get('/sort')).toEqual({ by: 'depot', descending: false });
    expect(actions.map(({ name, context }) => [name, context])).toEqual([
      ['sort_rows', { by: 'parcels', descending: false }], ['sort_rows', { by: 'revenue', descending: true }], ['sort_rows', { by: 'depot', descending: false }],
    ]);
    // While the answer is on its way, and when none comes: the rows and the mark are as they were, and the same press asks the same again.
    expect(marks()).toEqual(before);
    expect(all('tbody th').map(heading => heading.textContent)).toEqual(['Northgate', 'Harbour', 'Hillcrest']);
    press('Depot');
    expect(actions.at(-1)?.context).toEqual({ by: 'depot', descending: false });

    // The application sends the rows in the new order, with their mark.
    surface.dataModel.set('/app/depots', { ...DEPOTS, columns: DEPOTS.columns.map(column => ({ ...column, sorted: column.key === 'depot' ? 'ascending' : 'none' })), rows: [...DEPOTS.rows].reverse() } as never);
    expect(marks()).toEqual(['ascending', 'none', 'none', 'none', 'none', 'none', 'none']);
    expect(all('tbody th').map(heading => heading.textContent)).toEqual(['Hillcrest', 'Harbour', 'Northgate']);
    press('Depot');
    expect(surface.dataModel.get('/sort')).toEqual({ by: 'depot', descending: true });
    // A press on a cell is no press on a heading.
    const sent = actions.length;
    find('tbody td').click();
    find('caption').click();
    expect(actions).toHaveLength(sent);
  });

  it('with nothing at its path yet it has its caption, says nothing of rows, and reports nothing', async () => {
    const { find, all, reports, surface } = draw(table(), {});
    // A table that has not come is no table of no rows.
    expect([find('caption').textContent?.trim(), all('thead th').length, all('tbody tr').length, find('.a2ui-table-count').textContent]).toEqual(['Parcels by depot', 0, 0, '']);
    await null;
    expect(reports).toEqual([]);
    surface.dataModel.set('/app', { depots: DEPOTS } as never);
    expect([all('thead th').length, all('tbody tr').length, find('.a2ui-table-count').textContent]).toEqual([7, 3, '']);
  });

  it('a table past the rows that a surface holds is not drawn, and the page says why', async () => {
    const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ key: `r${index}`, name: `Row ${index}`, cells: [{ value: index }] }));
    const drawn = async (count: number) => {
      document.body.replaceChildren();
      const { all, find, reports, element } = draw(table(), { app: { depots: { columns: [{ key: 'n', label: 'Name' }, { key: 'v', label: 'Value', kind: 'number' }], rows: rows(count) } } });
      await null;
      return { rows: all('tbody tr').length, headings: all('thead th').length, count: find('.a2ui-table-count').textContent, reports: reports.map(({ code }) => code), notice: element.textContent?.includes('Part of this could not be shown.') };
    };
    // A surface holds 10,000 rows of lists: 2 columns, and a row and a cell for each of 4,999 records. `Dataset::first` of `forma-a2ui` places no more.
    expect(await drawn(4_999)).toEqual({ rows: 4_999, headings: 2, count: '', reports: [], notice: false });
    // One more, and the table has neither rows nor headings. It does not say "No rows.": the frame says that a part is missing.
    expect(await drawn(5_000)).toEqual({ rows: 0, headings: 0, count: '', reports: ['RECURSION_LIMIT_EXCEEDED'], notice: true });
  }, 60_000);

  it('says its own words in those of the application, and marks the language of each', () => {
    const words = { lang: 'de', none: 'Keine Zeilen.', count: '{shown} von {total} Zeilen', more: 'Mehr Zeilen zeigen', empty: 'kein Wert', sortable: 'Ein Druck auf eine Spaltenüberschrift sortiert danach.' };
    const data = { app: { depots: { ...DEPOTS, total: 40 } } };
    const german = draw(table({ ...sortable, more: { event: { name: 'more_rows' } } }), data, { catalog: createDataCatalog({ words }), locale: 'de-CH' });
    expect([german.find('.a2ui-table-count').textContent, german.find('.a2ui-table-more').textContent, german.find('.a2ui-table-hint').textContent?.trim(), german.cells()[1]?.[4]]).toEqual(['3 von 40 Zeilen', 'Mehr Zeilen zeigen', words.sortable, '||kein Wert']);
    expect(german.all('.a2ui-table [lang]').map(element => [element.className, element.lang])).toEqual([['a2ui-table-hint', 'de'], ['a2ui-table-count', 'de'], ['a2ui-table-more', 'de']]);
    document.body.replaceChildren();
    // Without a language of their own they are in the one that the page writes its numbers in. English words are English.
    expect(draw(table(), data, { catalog: createDataCatalog({ words: { none: 'Rien.' } }), locale: 'fr-FR' }).find('.a2ui-table-count').lang).toBe('fr-FR');
    document.body.replaceChildren();
    expect(draw(table(), data, { locale: 'fr-FR' }).find('.a2ui-table-count').lang).toBe('en');
  });
});
