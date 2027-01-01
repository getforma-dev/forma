// @vitest-environment node
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { emitCatalog, writeCatalog } from '../../src/build/index.ts';
import {
  action, bound, choice, date, dateTime, defineCatalog, defineComponent, inPage, keyIn, listOf, media, named, number, object, optional, rows, string, when, type DeclaredComponent,
} from '../../src/define.ts';
import { A2UI_SCHEMA, A2UI_SCHEMA_ID } from '../../src/generated/schema.js';
import { extendSchema, type CatalogParts, type ComponentParts } from '../../src/index.js';
import type { Has } from '../../src/renderer/parts.js';
import controls from '../fixtures/controls/catalog.ts';
import reports from '../fixtures/reports/catalog.ts';
import workshop from '../fixtures/workshop/catalog.ts';
import { bundlePage, GENERATED, loadPage } from './page.ts';
import { CONTROLS, declare, REPORTS, type Edit } from './support.ts';

const FILES = ['catalog.json', 'types.ts', 'page.ts', 'server.json', 'instructions.md'];
/** The catalog that models draw with in evals/agent-ui. */
const WORKSHOP = join(import.meta.dirname, '../fixtures/workshop');

it('the committed example is what the generator writes, twice the same bytes, and a refused catalog leaves it alone', () => {
  // When this fails after a change that is meant: node tests/build/declare.mjs tests/fixtures/reports tests/fixtures/controls tests/fixtures/workshop
  const files = emitCatalog(reports, REPORTS);
  expect([...files.keys()]).toEqual(FILES.map(file => `generated/${file}`));
  for (const [path, text] of files) expect(readFileSync(join(REPORTS, path), 'utf8'), path).toBe(text);
  expect([...emitCatalog(reports, REPORTS)]).toEqual([...files]);
  for (const [path, text] of emitCatalog(controls, CONTROLS)) expect(readFileSync(join(CONTROLS, path), 'utf8'), path).toBe(text);
  for (const [path, text] of emitCatalog(workshop, WORKSHOP)) expect(readFileSync(join(WORKSHOP, path), 'utf8'), path).toBe(text);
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

it('no declaration can call a setting Markdown: a server would write elements where the view of the page draws a text', () => {
  const change = (more: string): Edit[] => [['catalog.ts', "state: { search: '' }", `state: { search: '' }, ${more}`]];
  // The types have no such member. A file that nobody checked can say it all the same.
  declare([change("markdown: ['label']"), change('phrasing: true')], (folders, [markdown, phrasing]) => {
    expect([markdown?.error, markdown?.written]).toEqual([undefined, []]);
    expect(readFileSync(join(folders[0]!, 'generated/server.json'), 'utf8')).toBe(readFileSync(join(REPORTS, 'generated/server.json'), 'utf8'));
    // Its neighbour is a note that both sides keep.
    expect(phrasing?.written).toEqual(['generated/page.ts', 'generated/server.json']);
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

type Rules = Readonly<Record<string, (props: object, row?: object, has?: Has) => unknown>>;
/** What a page hands to a rule, in its plainest form. */
const has: Has = (list, value, field) => list.some(each => (field === undefined ? each : each[field]) === value);

it('the page holds each rule as an expression that gives the declared answer', async () => {
  const { parts } = await loadPage();
  const { derive: table = {} } = parts.components.SummaryTable as ComponentParts<never>;
  const { derive: picker = {}, first, state, defaults, keys, later } = parts.components.PeriodPicker as ComponentParts<never>;
  const [current, rules] = [(table as Rules)['rows.current'], picker as Rules];
  expect([current?.({ selected: 'a' }, { id: 'a' }), current?.({ selected: 'a' }, { id: 'b' }), current?.({}, { id: 'a' })]).toEqual([true, false, false]);
  expect([rules.kind?.({ mode: 'one' }), rules.kind?.({ mode: 'several' })]).toEqual(['radio', 'checkbox']);
  expect([rules['periods.picked']?.({ chosen: ['May', 'June'] }, { name: 'June' }, has), rules['periods.picked']?.({ chosen: [] }, { name: 'June' }, has)]).toEqual([true, false]);
  expect([rules['periods.mark']?.({}, { picked: true }), rules['periods.mark']?.({}, { picked: false })]).toEqual(['on', 'off']);
  expect({ first, state, defaults, keys }).toEqual({ first: { 'periods.hidden': false }, state: { search: '' }, defaults: { mode: 'one', most: 3, searchable: true }, keys: { periods: 'name' } });
  expect((later as Rules)['periods.hidden']?.({ search: 'MA' }, { name: 'May' })).toBe(false);
  expect((parts.components.SummaryTable as ComponentParts<never>).defaults).toEqual({ 'rows.tone': 'plain' });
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
  // What the adapter says to a developer is for development.
  for (const said of ['got something else', 'is not bound to a path']) expect([bundlePage("export * from '@getforma/a2ui';").includes(said), page.includes(said)], said).toEqual([true, false]);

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

/** The files and the page of a catalog with one component, Sample. */
async function sample(component: DeclaredComponent, more = ''): Promise<{ text: (file: string) => string; page: CatalogParts }> {
  const folder = mkdtempSync(join(tmpdir(), 'forma-a2ui-sample-'));
  try {
    writeFileSync(join(folder, 'Sample.ts'), `export const Sample = () => null;\n${more}`);
    writeCatalog(defineCatalog({ catalogId: 'https://example.com/v1', title: 'Sample', description: 'One.', components: { Sample: component } }), folder);
    const files = new Map(FILES.map(file => [file, readFileSync(join(folder, 'generated', file), 'utf8')]));
    return { text: file => files.get(file) ?? '', page: (await loadPage(folder)).parts };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

it("the page's table marks every address, however it is declared, and nothing else", async () => {
  const Picture = named('Picture', media, 'A picture.');
  const { page, text } = await sample(defineComponent({
    description: 'Pictures.',
    props: {
      plain: [media, 'One.'], given: [bound(media), 'One.'], shared: Picture, sharedBound: named('Given', bound(media), 'One.'), boundShared: [bound(Picture), 'One.'],
      list: [listOf(media), 'Some.'], boundList: [bound(listOf(media)), 'Some.'], sharedList: [listOf(Picture), 'Some.'],
      inside: [object({ src: [media, 'One.'], alt: [string, 'Words.'] }), 'One.'],
      cards: [rows('id', { id: [string, 'A name.'], src: [media, 'One.'], given: [bound(media), 'One.'], shared: Picture }), 'Some.'],
      boundCards: [bound(rows('id', { id: [string, 'A name.'], src: [optional(media), 'One.'], more: [optional(listOf(media)), 'Some.'] })), 'Some.'],
      words: [string, 'Words.'], boundWords: [bound(string), 'Words.'], wordList: [listOf(string), 'Words.'],
    },
  }));
  const marked = new Set<string>();
  const walk = (at: number, path: string): void => {
    const { p = {}, i, u = [], w } = page.schema[at] ?? {};
    if (w !== undefined) marked.add(`${path} ${w}`);
    for (const [name, held] of Object.entries(p)) if (typeof held === 'number' && !name.startsWith('@')) walk(held, path === '' ? name : `${path}.${name}`);
    for (const each of i === undefined ? u : [i, ...u]) walk(each, path);
  };
  walk(page.components.Sample?.at ?? -1, '');
  expect([...marked].sort()).toEqual([
    'plain', 'given', 'shared', 'sharedBound', 'boundShared', 'list', 'boundList', 'sharedList', 'inside.src', 'cards.src', 'cards.given', 'cards.shared', 'boundCards.src', 'boundCards.more',
  ].map(path => `${path} media`).sort());
  // The page may refuse an address, so a view must expect none, also where the agent must send one.
  for (const line of ['  plain?: string;', '  shared?: string;', '  list: string[];', '  inside: { src?: string; alt: string };', '  words: string;']) expect(text('types.ts')).toContain(`${line}\n`);
});

it('a default of a shared type reaches the document, the page, the types and the model', async () => {
  const Tone = named('Tone', choice('good', 'bad'), 'What it means.');
  const { page, text } = await sample(defineComponent({ description: 'One.', props: { tone: optional(Tone, 'bad'), other: Tone, open: optional(Tone) } }));
  expect((JSON.parse(text('catalog.json')) as { components: object }).components).toMatchObject({ Sample: { properties: { tone: { $ref: '#/$defs/Tone', default: 'bad' } }, required: ['component', 'other'] } });
  expect((page.components.Sample as ComponentParts<never>).defaults).toEqual({ tone: 'bad' });
  expect(text('types.ts')).toContain("  tone: 'good' | 'bad';\n");
  expect(text('types.ts')).toContain("  open?: 'good' | 'bad';\n");
  expect(text('instructions.md')).toContain('  tone?: Tone = "bad"\n  other: Tone\n  open?: Tone\n');
});

it("an action's context asks for a path exactly where the setting itself can be bound", async () => {
  const { text } = await sample(defineComponent({
    description: 'One.',
    props: {
      shared: named('Chosen', bound(string), 'One.'), day: [bound(date), 'A day.'], filter: [object({ word: [bound(string), 'A word.'] }), 'A filter.'], fixed: named('Fixed', string, 'One.'),
      go: [action('go', { shared: 'shared', day: 'day', filter: 'filter', fixed: 'fixed' }), 'Goes.'],
    },
  }));
  expect(text('instructions.md')).toContain('"context": {"shared": {"@path": <the path "shared" is bound to>}, "day": {"@path": <the path "day" is bound to>}, "filter": <the value of "filter">, "fixed": <the value of "fixed">}');
});

it('a state that names no row counts as its first value, and a rule over what can be absent can be absent', async () => {
  const { page, text } = await sample(defineComponent({
    description: 'One.',
    props: {
      steps: [rows('id', { id: [string, 'A name.'] }), 'The steps.'],
      size: [optional(choice('small', 'large')), 'How big.'], fixed: [optional(choice('small', 'large'), 'small'), 'How big.'],
    },
    state: { open: 'a' },
    derive: { 'steps.current': keyIn('open'), width: when('size', { small: 1, large: 2 }), height: when('fixed', { small: 1, large: 2 }) },
  }));
  const rules = (page.components.Sample as ComponentParts<never>).derive as Rules;
  const steps = [{ id: 'a' }, { id: 'b' }];
  const current = (open: string): unknown[] => steps.map(step => rules['steps.current']?.({ open, steps }, step, has));
  expect([current('a'), current('b'), current('gone')]).toEqual([[true, false], [false, true], [true, false]]);
  expect([rules.width?.({ size: 'small' }), rules.width?.({ size: 'large' }), rules.width?.({})]).toEqual([1, 2, undefined]);
  expect(text('types.ts')).toContain('  width?: number;\n');
  expect(text('types.ts')).toContain('  height: number;\n');
});

it('a rule may stand on the rows of a list in an object, and on a list in each of those rows', async () => {
  const sheet = (state = {}, more = {}) => defineComponent({
    description: 'One.',
    props: {
      data: [bound(object({
        rows: [rows('id', { id: [string, 'A name.'], cells: [rows('@index', { kind: [choice('text', 'number'), 'What it holds.'] }), 'Its cells.'] }), 'The rows.'],
      })), 'The table.'],
      picked: [optional(bound(listOf(string))), 'The chosen rows.'],
    },
    state,
    derive: { 'data.rows.chosen': keyIn('picked'), 'data.rows.mark': when('data.rows.chosen', { true: 'on', false: 'off' }), 'data.rows.cells.side': when('data.rows.cells.kind', { text: 'start', number: 'end' }), 'data.rows.cells.said': inPage(''), ...more },
  });
  const { page, text } = await sample(sheet(), 'export const derive = {};\n');
  const { derive, keys, first } = page.components.Sample as ComponentParts<never>;
  const rules = derive as Rules;
  expect([rules['data.rows.chosen']?.({ picked: ['b'] }, { id: 'b' }, has), rules['data.rows.chosen']?.({ picked: ['b'] }, { id: 'a' }, has)]).toEqual([true, false]);
  expect([rules['data.rows.mark']?.({}, { chosen: true }), rules['data.rows.cells.side']?.({}, { kind: 'number' }), rules['data.rows.cells.side']?.({}, {})]).toEqual(['on', 'end', undefined]);
  expect({ keys, first }).toEqual({ keys: { 'data.rows': 'id', 'data.rows.cells': '@index' }, first: { 'data.rows.cells.said': '' } });
  // A row has its own values and no other list's, and the function of a cell is given a cell.
  expect(text('types.ts')).toContain("  data: { rows: { id: string; cells: { key: string; kind?: 'text' | 'number'; side?: 'start' | 'end'; said: string }[]; chosen: boolean; mark: 'on' | 'off' }[] };\n");
  expect(text('types.ts')).toContain("  'data.rows.cells.said': (props: SampleProps, row: SampleProps['data']['rows'][number]['cells'][number], page: PageLocale) => string;\n");
  expect(text('page.ts')).toContain("'data.rows.cells.side': (props, row: SampleProps['data']['rows'][number]['cells'][number]) => row.kind === 'text' ? 'start' : row.kind === 'number' ? 'end' : undefined,");
  expect(JSON.parse(text('server.json'))).toEqual({ Sample: {
    keys: { 'data.rows': 'id', 'data.rows.cells': '@index' },
    derive: { 'data.rows.chosen': { keyIn: 'picked' }, 'data.rows.mark': { when: 'data.rows.chosen', cases: { true: 'on', false: 'off' } }, 'data.rows.cells.side': { when: 'data.rows.cells.kind', cases: { text: 'start', number: 'end' } }, 'data.rows.cells.said': { inPage: '' } },
  } });

  // A state that names no row counts as its first value: the list is found through the object.
  const stated = await sample(sheet({ open: 'a' }, { 'data.rows.current': keyIn('open') }), 'export const derive = {};\n');
  const current = ((stated.page.components.Sample as ComponentParts<never>).derive as Rules)['data.rows.current'];
  const data = { rows: [{ id: 'a' }, { id: 'b' }] };
  expect(['a', 'b', 'gone'].map(open => data.rows.map(row => current?.({ open, data }, row, has)))).toEqual([[true, false], [false, true], [true, false]]);

  await expect(sample(sheet({}, { 'data.cells.side': inPage('') }))).rejects.toThrow('Sample: derive["data.cells.side"]: "data.cells" is not a list of objects. There is data.rows, data.rows.cells');
  await expect(sample(sheet({}, { 'data.side': inPage('') }))).rejects.toThrow('Sample: derive["data.side"]: "data" is not a list of objects. There is data.rows, data.rows.cells');
  await expect(sample(sheet({}, { 'data.rows.cells.side': when('data.rows.chosen', { true: 'start', false: 'end' }) }))).rejects.toThrow('Sample: derive["data.rows.cells.side"] names "data.rows.chosen", which is not in the same list');
  await expect(sample(sheet({ open: '0' }, { 'data.rows.cells.current': keyIn('open') }))).rejects.toThrow('Sample: derive["data.rows.cells.current"]: "open" is a state, and "data.rows.cells" is a list in each row of another. A state that names no row counts as its first value, and here nobody could say of which list. Bind a setting instead');
});
