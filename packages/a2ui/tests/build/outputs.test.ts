// @vitest-environment node
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { emitCatalog, writeCatalog } from '../../src/build/index.ts';
import { date, dateTime, defineCatalog, defineComponent, listOf, named, number, object, optional, rows, string } from '../../src/define.ts';
import { A2UI_SCHEMA, A2UI_SCHEMA_ID } from '../../src/generated/schema.js';
import { extendSchema, type Parts } from '../../src/index.js';
import reports from '../fixtures/reports/catalog.ts';
import { bundlePage, GENERATED, loadPage } from './page.ts';
import { declare, REPORTS, type Edit } from './support.ts';

const FILES = ['catalog.json', 'types.ts', 'page.ts', 'server.json', 'instructions.md'];

it('the committed example is what the generator writes, twice the same bytes, and a refused catalog leaves it alone', () => {
  // When this fails after a change that is meant: node tests/build/declare.mjs tests/fixtures/reports
  const files = emitCatalog(reports, REPORTS);
  expect([...files.keys()]).toEqual(FILES.map(file => `generated/${file}`));
  for (const [path, text] of files) expect(readFileSync(join(REPORTS, path), 'utf8'), path).toBe(text);
  expect([...emitCatalog(reports, REPORTS)]).toEqual([...files]);
});

it('one change to the declaration changes exactly the files it should', () => {
  const change = (from: string, to: string): Edit[] => [['catalog.ts', from, to]];
  const cases: Record<string, readonly [edits: readonly Edit[], changed: readonly string[]]> = {
    'the first sentence of a setting': [change("'The heading above the table.'", "'The heading over the table.'"), ['catalog.json', 'types.ts', 'instructions.md']],
    'the sentence of the catalog': [change('What the reports page can draw.', 'All that the reports page can draw.'), ['catalog.json', 'instructions.md']],
    "the catalog's own instructions": [change('Put at most one', 'Put only one'), ['catalog.json', 'instructions.md']],
    'a setting more': [change("title: [bound(string)", "note: [optional(string), 'A note under the table.'],\n    title: [bound(string)"), ['catalog.json', 'types.ts', 'page.ts', 'instructions.md']],
    'a value more in a choice that no rule reads': [change("'down', 'flat'", "'down', 'flat', 'new'"), ['catalog.json', 'types.ts', 'page.ts', 'instructions.md']],
    'a setting that can be left out': [change("title: [bound(string)", 'title: [optional(bound(string))'), ['catalog.json', 'types.ts', 'page.ts', 'instructions.md']],
    'a default': [change('optional(integer, 3)', 'optional(integer, 4)'), ['catalog.json', 'page.ts', 'instructions.md']],
    'a format': [change("from: [date,", 'from: [dateTime,'), ['catalog.json', 'instructions.md']],
    "an action's event": [change("action('compare'", "action('compare_periods'"), ['catalog.json', 'instructions.md']],
    'an allowed parent': [change("'Column', 'Card'", "'Column'"), ['catalog.json', 'page.ts', 'instructions.md']],
    // What only the drawing needs is not in the published document, and a model never hears of it.
    'the first value of a state': [change("search: ''", "search: 'a'"), ['page.ts', 'server.json']],
    'the result of a rule': [change("one: 'radio'", "one: 'button'"), ['types.ts', 'page.ts', 'server.json']],
    'the first value of an inPage rule': [change('inPage(false)', 'inPage(true)'), ['page.ts', 'server.json']],
    'a view that listens no more': [[['SummaryTable.tsx', 'export const on:', 'const on:']], ['page.ts']],
  };
  declare(Object.values(cases).map(([edits]) => edits), (_, results) => {
    for (const [index, [name, [, changed]]] of Object.entries(cases).entries()) {
      const { error, written, again } = results[index] ?? {};
      expect(error, name).toBeUndefined();
      expect(written, name).toEqual(changed.map(file => `generated/${file}`));
      expect(again, `${name}: written, and checked again`).toEqual([]);
    }
  });
}, 60_000);

it('a check names what is out of date and writes nothing', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'forma-a2ui-write-'));
  try {
    for (const file of ['SummaryTable.tsx', 'PeriodPicker.tsx', 'Trend.ts']) cpSync(join(REPORTS, file), join(scratch, file));
    expect(writeCatalog(reports, scratch, { check: true })).toEqual(FILES.map(file => `generated/${file}`));
    expect(existsSync(join(scratch, 'generated'))).toBe(false);
    expect(writeCatalog(reports, scratch)).toEqual(FILES.map(file => `generated/${file}`));
    expect(writeCatalog(reports, scratch, { check: true })).toEqual([]);
    const types = join(scratch, 'generated/types.ts');
    writeFileSync(types, 'edited by hand');
    const before = statSync(join(scratch, 'generated/page.ts')).mtimeMs;
    expect(writeCatalog(reports, scratch, { check: true })).toEqual(['generated/types.ts']);
    expect(readFileSync(types, 'utf8')).toBe('edited by hand');
    expect(writeCatalog(reports, scratch)).toEqual(['generated/types.ts']);
    expect(statSync(join(scratch, 'generated/page.ts')).mtimeMs, 'a file that is right is not written again').toBe(before);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

type Rules = Readonly<Record<string, (props: object, row?: object) => unknown>>;

it('the page holds each rule as an expression that gives the declared answer', async () => {
  const { parts } = await loadPage();
  const { derive: table = {} } = parts.components.SummaryTable as Parts<never>;
  const { derive: picker = {}, first, state, defaults, keys, later } = parts.components.PeriodPicker as Parts<never>;
  const [current, rules] = [(table as Rules)['rows.current'], picker as Rules];
  expect([current?.({ selected: 'a' }, { id: 'a' }), current?.({ selected: 'a' }, { id: 'b' }), current?.({}, { id: 'a' })]).toEqual([true, false, false]);
  expect([rules.kind?.({ mode: 'one' }), rules.kind?.({ mode: 'several' })]).toEqual(['radio', 'checkbox']);
  expect([rules['periods.picked']?.({ chosen: ['May', 'June'] }, { name: 'June' }), rules['periods.picked']?.({ chosen: [] }, { name: 'June' })]).toEqual([true, false]);
  expect([rules['periods.mark']?.({}, { picked: true }), rules['periods.mark']?.({}, { picked: false })]).toEqual(['on', 'off']);
  expect({ first, state, defaults, keys }).toEqual({ first: { 'periods.hidden': false }, state: { search: '' }, defaults: { mode: 'one', most: 3, searchable: true }, keys: { periods: 'name' } });
  expect((later as Rules)['periods.hidden']?.({ search: 'MA' }, { name: 'May' })).toBe(false);
  expect((parts.components.SummaryTable as Parts<never>).defaults).toEqual({ 'rows.tone': 'plain' });
});

it("the page's table starts with the package's own rows, and one generated over others is refused", async () => {
  const { parts } = await loadPage();
  expect(parts.schema.slice(0, A2UI_SCHEMA.length)).toEqual(A2UI_SCHEMA);
  expect(parts.schema.length).toBeGreaterThan(A2UI_SCHEMA.length);
  expect(readFileSync(join(GENERATED, 'page.ts'), 'utf8')).toContain(`extendSchema('${A2UI_SCHEMA_ID}', [`);
  expect(extendSchema(A2UI_SCHEMA_ID, [{ t: 'string' }]).at(-1)).toEqual({ t: 'string' });
  expect(() => extendSchema('00000000', [{ t: 'string' }])).toThrow('This catalog was generated for another version of @getforma/a2ui. Generate it again.');
});

it('a page that draws the catalog has none of its sentences, types and event names, and one that only imports it pays nothing', () => {
  const page = bundlePage("import { catalog } from './generated/page'; globalThis.used = catalog;", { minify: true });
  expect(page).toContain('period-picker');
  expect(page).toContain('SummaryTable');
  for (const absent of ['The heading above', 'No two rows', 'select_row', 'dev_getforma', 'DynamicString', 'has no sentence', 'at most one SummaryTable', 'date-time']) expect(page, absent).not.toContain(absent);
  expect(page).toMatch(/import\("\.\/catalog\.json"/);

  // Outside this package, whose manifest says that none of its files has a side effect: an application's may not.
  const application = mkdtempSync(join(tmpdir(), 'forma-a2ui-page-'));
  try {
    cpSync(REPORTS, application, { recursive: true });
    const unused = bundlePage("import { catalog } from './generated/page'; globalThis.used = 1;", { minify: true, external: ['@getforma/core', '*.json', '@getforma/a2ui'], alias: {} }, application);
    expect(unused.replace(/import(\{[^}]*\}from)?"@getforma\/[^"]*";/g, '').trim()).toBe('globalThis.used=1;');
  } finally {
    rmSync(application, { recursive: true, force: true });
  }
});

it('what a model gets wrong when it is not told is told, however deep it stands', () => {
  const Day = named('Day', date, 'A day.');
  const Place = defineComponent({
    description: 'A place.',
    props: {
      day: Day,
      visits: [rows('id', { id: [string, 'A name.'], at: [dateTime, 'When.'], days: [listOf(date), 'Each day.'], size: [optional(object({ wide: [number, 'Metres.'] })), 'How big.'] }), 'The visits.'],
    },
  });
  const { document, ...rest } = defineCatalog({ catalogId: 'https://example.com/v1', title: 'Places', description: 'Places.', components: { Place } });
  const text = emitCatalog({ ...rest, document, pending: { Place: 'a test' } }, REPORTS).get('generated/instructions.md');
  expect(text).toContain('type Day = string  // A day. A fixed value is written as date "2026-01-31".\n');
  expect(text).toContain(`  visits: {
    id: string  // A name. No two rows share it.
    at: string  // When. A fixed value is written as date-time "2026-01-31T09:30:00Z".
    days: string[]  // Each day. A fixed value is written as date "2026-01-31".
    size?: {
      wide: number  // Metres.
    }  // How big.
  }[]  // The visits.
`);
});
