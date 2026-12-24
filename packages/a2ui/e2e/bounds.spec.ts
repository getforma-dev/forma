// What a row of a template multiplies, each with the dearest message that we could write against it: SECURITY.md section 6.
// A bound counts things or work and never time, so every test here reads counts. Each ends with one report, and the
// page answers: without its bound, most of these end the tab, or hold it for a minute.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;

/** Rows of the outer list. With the root they nearly fill the 10,000 nodes of a surface. */
const ROWS = 9998;

test.describe('what every row of a template asks for again has a bound on the sum', () => {
  test('the rows of a list in a setting: beside a choice of 9,000 options, one of 9,996 with 1,000 each is drawn whole, and nine more when the large one has left', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const options = (count: number): object[] => Array.from({ length: count }, (_, index) => ({ label: '', value: `${index}` }));
      const large = (count: number): object => ({ id: 'large', component: 'ChoicePicker', label: 'Large', options: options(count), value: [] });
      const create = { catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'Column', children: ['large', 'list'] }, large(9000),
        { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'ChoicePicker', label: 'Pick', options: options(1000), value: [] }] };
      const set = rig.show(create);
      await null;
      /** How many choices show how many options. */
      const sizes = (): Record<number, number> => Object.fromEntries(Object.entries(Object.groupBy(set.findAll('.a2ui-choice'), choice => choice.querySelectorAll('input').length)).map(([size, all]) => [size, all!.length]));
      /** Whether each choice that shows options shows its label too. */
      const whole = (): boolean => set.findAll('.a2ui-choice').every(choice => choice.querySelector('input') === null || choice.querySelector('legend')!.textContent !== '');
      const steps: unknown[] = [JSON.stringify(messages.create(create)).length < 1_048_576, sizes(), whole(), set.codes()];
      // The rows themselves do not change. What makes room is that another component holds fewer.
      set.send(messages.components([large(0)]));
      await null;
      steps.push(sizes(), whole(), set.codes());
      return steps;
    }, ROWS - 2);
    // A choice has all of its options or none of them: 9,000 and 1,000 are the 10,000 rows of a surface.
    expect(seen).toEqual([true, { 0: ROWS - 3, 1000: 1, 9000: 1 }, true, ['RECURSION_LIMIT_EXCEEDED row'], { 0: ROWS - 11, 1000: 10 }, true, ['RECURSION_LIMIT_EXCEEDED row']]);
  });

  test('check rules: of 600 rows with 1,000 rules each, one drawing judges those of some 250, and as many again when something has left', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const rule = { condition: { '@call': 'required', args: { value: { '@path': 'v' } } }, message: 'm' };
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { other: Array.from({ length: 9000 }, () => 0), rows: Array.from({ length: 600 }, () => ({})) }, components: [
        { id: 'root', component: 'Column', children: ['others', 'list'] }, { id: 'others', component: 'List', children: { path: '/other', componentId: 'text' } }, { id: 'text', component: 'Text', text: 't' },
        { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'CheckBox', label: 'l', value: false, '@checks': Array.from({ length: 1000 }, () => rule) }] });
      await null;
      const all = (): HTMLElement[] => set.findAll('.a2ui-checkbox');
      /** The rows whose rules were judged say what the first one found. The others are invalid, and say nothing. */
      const judged = (): number => all().filter(row => row.querySelector('.a2ui-error')!.textContent === 'm').length;
      const invalid = (): number => all().filter(row => row.querySelector('input')!.getAttribute('aria-invalid') === 'true').length;
      const steps: unknown[] = [all().length, judged(), invalid(), set.codes()];
      // Nothing changes for the rows. Other components leave, and what waited is tried in a drawing of its own.
      set.send(messages.data('/other', []));
      await null;
      steps.push(judged(), invalid());
      return steps;
    });
    const [drawn, judged, invalid, codes, later, still] = seen as [number, number, number, string[], number, number];
    // A rule with its call is four values, and a drawing looks at a million. A row that was not judged lets nobody go on.
    expect([drawn, invalid, still, codes]).toEqual([600, 600, 600, ['RECURSION_LIMIT_EXCEEDED row']]);
    expect(judged).toBeGreaterThan(200);
    expect(judged).toBeLessThanOrEqual(250);
    expect(later - judged).toBeGreaterThan(200);
    expect(later - judged).toBeLessThanOrEqual(250);
  });

  test('work on patterns: of 9,998 rows that each hold one long text against a broad pattern, one drawing judges about a hundred', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      // A hundred classes, each asked about 4,096 characters: four fifths of what one rule may spend on a pattern.
      const pattern = Array.from({ length: 100 }, (_, index) => String.fromCharCode(0x100 + index)).join('|');
      const rule = { condition: { '@call': 'regex', args: { value: { '@path': '/long' }, pattern } }, message: 'm' };
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { long: 'a'.repeat(4096), rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'CheckBox', label: 'l', value: false, '@checks': [rule] }] });
      await null;
      const all = set.findAll('.a2ui-checkbox');
      return [all.length, all.filter(row => row.querySelector('.a2ui-error')!.textContent === 'm').length, set.codes()];
    }, ROWS);
    const [drawn, judged, codes] = seen as [number, number, string[]];
    expect([drawn, codes]).toEqual([ROWS, ['RECURSION_LIMIT_EXCEEDED row']]);
    expect(judged).toBeGreaterThan(50);
    expect(judged).toBeLessThan(200);
  });

  test('values that a setting resolves: of 9,998 rows that each read a list of 40,000 literals, one drawing resolves 24, each whole', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const value = { '@call': 'and', args: { values: Array.from({ length: 40_000 }, () => true) } };
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'CheckBox', label: 'l', value }] });
      await null;
      const boxes = set.findAll('input') as HTMLInputElement[];
      return [boxes.length, boxes.filter(box => box.checked).length, set.codes()];
    }, ROWS);
    // The list, its 40,000 entries, the call and its arguments: 24 times and a part of the 25th, which is left out.
    expect(seen).toEqual([ROWS, 24, ['RECURSION_LIMIT_EXCEEDED row']]);
  });

  test('places in the data: of 9,998 rows that each listen to a thousand, 99 do, and the 100,000 subscriptions are not passed', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const places = Array.from({ length: 1000 }, (_, index) => [`p${index}`, true]);
      const value = { '@call': 'and', args: { values: places.map(([name]) => ({ '@path': `/${name}` })) } };
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { ...Object.fromEntries(places), rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'CheckBox', label: 'l', value }] });
      await null;
      const checked = (): number => (set.findAll('input') as HTMLInputElement[]).filter(box => box.checked).length;
      const steps: unknown[] = [set.findAll('input').length, checked(), set.processor.activeSubscriptions(), set.codes()];
      // One write reaches every row that listens, and no other.
      set.send(messages.data('/p7', false));
      steps.push(checked());
      set.send(messages.data('/p7', true), messages.data('/rows', Array.from({ length: 50 }, () => 0)));
      await null;
      steps.push(checked(), set.processor.activeSubscriptions());
      set.view.dispose();
      steps.push(set.processor.activeSubscriptions());
      return steps;
    }, ROWS);
    // The list itself listens to one place. A row that found no room keeps the few it got, so that the next one asks once.
    expect(seen).toEqual([ROWS, 99, 100_000, ['RECURSION_LIMIT_EXCEEDED row'], 0, 50, 50_001, 0]);
  });

  test('the text of one large object: 9,998 rows that show it make it once for all, and once more when it changes', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      set.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0), big: {} }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: { '@path': '/big' } }] }));
      // More than half of what a surface may draw, so that only one row has room for it. It comes in six messages.
      for (let part = 0; part < 6; part += 1) set.send(messages.data(`/big/p${part}`, 'x'.repeat(850_000)));
      let made = 0;
      const { stringify } = JSON;
      JSON.stringify = (...given: Parameters<typeof stringify>): string => {
        const text = stringify(...given);
        if (text.length > 1_000_000) made += 1;
        return text;
      };
      rig.mountSurface(set.processor.surface('s')!, set.host);
      await null;
      const shown = (): number => [...set.host.querySelectorAll('.a2ui-text')].filter(text => text.textContent!.length > 5_000_000).length;
      const steps: unknown[] = [set.host.querySelectorAll('.a2ui-text').length, shown(), made, set.codes()];
      set.send(messages.data('/big/p0', 'y'.repeat(850_000)));
      await null;
      steps.push(shown(), made);
      JSON.stringify = stringify;
      return steps;
    }, ROWS);
    expect(seen).toEqual([ROWS, 1, 1, ['RECURSION_LIMIT_EXCEEDED row'], 1, 2]);
  });

  test('rows that fail alike are one report, which names their component', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } },
        { id: 'row', component: 'Text', text: { '@call': 'formatNumber', args: { value: 1, decimals: 99 } } }] });
      await null;
      return [set.findAll('.a2ui-text').length, set.reports.map(({ code, componentId, level, origin }) => [code, componentId, level, origin])];
    }, ROWS);
    expect(seen).toEqual([ROWS, [['EXPRESSION_ERROR', 'row', 'error', 'message']]]);
  });
});

test.describe('a path and an id are repeated by every row, and one of more than 1,024 characters is not drawn', () => {
  test('a binding whose path fills a message reads nothing in 3,333 rows, and what stands beside it is drawn', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const long = 'a'.repeat(900_000);
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { t: 'short', rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Row', children: ['long', 'short'] },
        { id: 'long', component: 'Text', text: { '@path': long } }, { id: 'short', component: 'Text', text: { '@path': '/t' } }] });
      await null;
      const texts = set.findAll('.a2ui-text').map(({ textContent }) => textContent);
      return [texts.length, texts.filter(text => text === 'short').length, texts.filter(text => text === '').length, set.codes(), set.processor.activeSubscriptions()];
    }, 3333);
    expect(seen).toEqual([6666, 3333, 3333, ['DATA_ERROR long'], 3334]);
  });

  test('the limit is 1,024 characters, for the path as it is written and for the place it leads to in a row', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      // Each has three bytes, and counts as one: a JavaScript string is measured, which is never more than its bytes.
      const name = (length: number): string => '\u6f22'.repeat(length);
      const [fits, over] = [name(1023), name(1024)];
      // The rows of the list are at "/r/0" and "/r/1", which are four characters more.
      const [inRow, pastRow] = [name(1019), name(1020)];
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { [fits]: 'fits', [over]: 'over', r: [{ [inRow]: 'in a row', [pastRow]: 'past a row', l: ['x'] }], [name(1021)]: [{}], [name(1022)]: [{}] }, components: [
        { id: 'root', component: 'Column', children: ['a', 'b', 'rows', 'c', 'd'] },
        { id: 'a', component: 'Text', text: { '@path': `/${fits}` } }, { id: 'b', component: 'Text', text: { '@path': `/${over}` } },
        { id: 'rows', component: 'List', children: { path: '/r', componentId: 'row' } }, { id: 'row', component: 'Row', children: ['e', 'f'] },
        { id: 'e', component: 'Text', text: { '@path': inRow } }, { id: 'f', component: 'Text', text: { '@path': pastRow } },
        // A list whose rows would be at a place with a longer path has none. "/0" is two characters.
        { id: 'c', component: 'List', children: { path: `/${name(1021)}`, componentId: 'leaf' } }, { id: 'd', component: 'List', children: { path: `/${name(1022)}`, componentId: 'leaf' } },
        { id: 'leaf', component: 'Text', text: 'row' }] });
      await null;
      return [set.findAll('.a2ui-text').map(({ textContent }) => textContent), set.codes()];
    });
    expect(seen).toEqual([['fits', '', 'in a row', '', 'row'], ['DATA_ERROR b', 'DATA_ERROR f', 'DATA_ERROR d']]);
  });

  test('a component whose id fills a message is not drawn in any of 9,994 rows, and one of 1,024 characters is', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const [long, fits] = ['r'.repeat(400_000), 'i'.repeat(1024)];
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0), few: [0, 0] }, components: [
        { id: 'root', component: 'Column', children: ['many', 'some'] },
        { id: 'many', component: 'List', children: { path: '/rows', componentId: long } }, { id: long, component: 'CheckBox', label: 'long', value: false },
        { id: 'some', component: 'List', children: { path: '/few', componentId: fits } }, { id: fits, component: 'CheckBox', label: 'fits', value: false }] });
      await null;
      return [set.findAll('.a2ui-checkbox').map(box => box.textContent), set.reports.map(({ code, componentId }) => [code, componentId === long]), set.findAll('.a2ui-list').length];
    }, ROWS - 4);
    expect(seen).toEqual([['fits', 'fits'], [['RECURSION_LIMIT_EXCEEDED', true]], 2]);
  });

  test('DOM ids repeat the way from the root: 21 lists inside each other, with ids of a thousand characters, draw the fields whose ids fit', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const id = (level: number): string => `${level}`.padStart(1000, 'c');
      const levels = 20;
      const data = (fields: number): object => Array.from({ length: levels }).reduce<object>(inner => ({ k: [inner] }), { k: Array.from({ length: fields }, () => 0) });
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: data(9000), components: [
        ...Array.from({ length: levels + 1 }, (_, level) => ({ id: level === 0 ? 'root' : id(level), component: 'List', children: { path: level === 0 ? '/k' : 'k', componentId: id(level + 1) } })),
        { id: id(levels + 1), component: 'CheckBox', label: 'l', value: false }] });
      await null;
      const fields = (): HTMLElement[] => set.findAll('.a2ui-checkbox');
      const characters = (): number => fields().reduce((sum, field) => sum + field.querySelector('.a2ui-notes')!.id.length, 0);
      /** A field is whole: its notes have the id that its box names. */
      const whole = (): boolean => fields().every(field => field.querySelector('.a2ui-notes')!.id === field.querySelector('input')!.getAttribute('aria-describedby') && field.querySelector('.a2ui-notes')!.id.length > 20_000);
      const steps: unknown[] = [fields().length > 100, fields().length < 500, characters() <= 10_000_000, whole(), set.reports.map(({ code, componentId }) => [code, componentId === id(levels + 1)])];
      // With fewer rows there is room for the ids of all.
      set.send(messages.data('/k', (data(50) as { k: unknown }).k));
      await null;
      steps.push(fields().length, whole());
      return steps;
    });
    expect(seen).toEqual([true, true, true, true, [['RECURSION_LIMIT_EXCEEDED', true]], 50, true]);
  });

  test('the names of rows that move go on from each other, and one that got too long is given up for the place in the data', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const key = (level: number): string => `${level}`.padStart(200, 'k');
      const hint = { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } };
      const levels = 12;
      const data = Array.from({ length: levels }).reduce<object>((inner, _, level) => ({ k: [{ id: key(level), ...inner }] }), { k: [{ id: 'last' }] });
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: data, components: [
        ...Array.from({ length: levels + 1 }, (_, level) => ({ id: level === 0 ? 'root' : `l${level}`, component: 'List', children: { path: level === 0 ? '/k' : 'k', componentId: `l${level + 1}` }, ...hint })),
        { id: `l${levels + 1}`, component: 'Text', text: { '@path': 'id' } }] });
      await null;
      const keys: string[] = [];
      for (let all = set.view.instances(); all.length > 0; all = [...all[0]!.positions.values()].flatMap(position => position())) keys.push(all[0]!.key);
      return [set.findAll('.a2ui-text').map(({ textContent }) => textContent), keys.length, Math.max(...keys.map(({ length }) => length)) < 1100, keys.some(text => text.includes('=')), set.codes()];
    });
    expect(seen).toEqual([['last'], 14, true, true, []]);
  });
});

test.describe('what the page writes itself has the same bounds as what a message brings', () => {
  test('one character typed into a field can fill 4,990 lists with 10,000 rows each: ten thousand components have a place, and the others come when there is room', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const lists = Array.from({ length: 4990 }, (_, index) => `l${index}`);
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { list: [] }, components: [
        { id: 'root', component: 'Column', children: ['field', ...lists] }, { id: 'field', component: 'TextField', label: 'Name', value: { '@path': '/list/9999/name' } },
        ...lists.map(id => ({ id, component: 'List', children: { path: '/list', componentId: 'row' } })), { id: 'row', component: 'Text', text: 'r' }] });
      await null;
      const field = set.findAll('input')[0] as HTMLInputElement;
      field.focus();
      field.value = 'a';
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await null;
      const nodes = (): number => document.createNodeIterator(set.host, NodeFilter.SHOW_ALL, () => NodeFilter.FILTER_ACCEPT) && set.host.querySelectorAll('*').length;
      const steps: unknown[] = [(set.surface.dataModel.get('/list') as unknown[]).length, set.findAll('[data-a2ui-id]').length, set.findAll('.a2ui-text').length, nodes() < 12_000, set.codes(), field.value];
      set.send(messages.data('/list', [0]));
      await null;
      steps.push(set.findAll('.a2ui-text').length, set.findAll('[data-a2ui-id]').length);
      return steps;
    });
    // The root, the field and the lists are 4,992 of the ten thousand. When the long list is short again, each list draws its row.
    expect(seen).toEqual([10_000, 10_000, 5008, true, ['RECURSION_LIMIT_EXCEEDED row'], 'a', 4990, 4992 + 4990]);
  });
});

test('rows that found no place are drawn when others leave, though nothing changed for them', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const list = (id: string, path: string): object => ({ id, component: 'List', children: { path, componentId: 'row' } });
    const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { a: [], b: [] }, components: [
      { id: 'root', component: 'Column', children: ['a', 'b'] }, list('a', '/a'), list('b', '/b'), { id: 'row', component: 'Text', text: { '@path': 't' } }] });
    const rows = (count: number, text: string): object[] => Array.from({ length: count }, () => ({ t: text }));
    const texts = (): Record<string, number> => Object.fromEntries(Object.entries(Object.groupBy(set.findAll('.a2ui-text'), text => text.textContent!)).map(([text, all]) => [text, all!.length]));
    // The page writes these itself. A message that brings as many is refused before it is stored.
    set.surface.dataModel.set('/a', rows(9997, 'a'));
    set.surface.dataModel.set('/b', rows(50, 'b'));
    await null;
    const steps: unknown[] = [texts(), set.codes()];
    set.surface.dataModel.set('/a', rows(9960, 'a'));
    await null;
    steps.push(texts());
    set.surface.dataModel.set('/a', rows(100, 'a'));
    await null;
    steps.push(texts());
    return steps;
  });
  // The root and the two lists are three of the ten thousand. Of the rows that wait, the last ones come first.
  expect(seen).toEqual([{ a: 9997 }, ['RECURSION_LIMIT_EXCEEDED row'], { a: 9960, b: 37 }, { a: 100, b: 50 }]);
});

test.describe('the largest honest surfaces draw whole, and nothing is reported', () => {
  test('ten thousand rows of a table of figures, with each cell in its type', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const rows = Array.from({ length: 10_000 }, (_, index) => ({ id: `r${index}`, label: `Row ${index}`, total: index % 3 === 0 ? `${index}.5` : index + 0.5, tone: index % 2 === 0 ? 'good' : 'bad', change: { percent: index % 50, direction: index % 2 === 0 ? 'up' : 'down' } }));
      const set = rig.show({ catalogId: rig.figures.id, dataModel: { rows, chosen: 'r9999' }, components: [
        { id: 'root', component: 'Column', children: ['table'] }, { id: 'table', component: 'SummaryTable', title: 'Sales', rows: { '@path': '/rows' }, selected: { '@path': '/chosen' } }] });
      await null;
      const cells = (row: number): string => [...set.findAll('tbody tr')[row]!.children].map(cell => cell.textContent).join('|');
      const steps: unknown[] = [set.findAll('tbody tr').length, cells(0), cells(9999), set.findAll('[aria-current=true]').length, set.findAll('tr[data-tone=bad]').length];
      set.send(messages.data('/rows/5000/total', 7), messages.data('/rows/10000', { id: 'more', label: 'More', total: 1 }));
      await null;
      // One row more than the rows of a surface: the table is left out whole, and comes back whole.
      steps.push(set.findAll('tbody tr').length, set.codes());
      // To take a row away leaves its place in the list, so the whole list is written.
      set.send(messages.data('/rows', [...rows.slice(0, 5000), { ...rows[5000], total: 7 }, ...rows.slice(5001, 9999), { ...rows[9999], label: 'Last' }]));
      await null;
      steps.push(set.findAll('tbody tr').length, cells(5000), cells(9999));
      return steps;
    });
    expect(seen).toEqual([10_000, 'Row 0|0.5|0', 'Row 9999|9999.5|49', 1, 5000, 0, ['RECURSION_LIMIT_EXCEEDED table'], 10_000, 'Row 5000|7|0', 'Last|9999.5|49']);
  });

  test('500 rows with a field, a choice of 5,000 options, 1,000 rows with three rules each, and 9,998 rows that read one value', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const catalogId = rig.basicCatalog.id;
      const list = { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } };
      const steps: unknown[] = [];

      const fields = rig.show({ catalogId, dataModel: { rows: Array.from({ length: 500 }, (_, index) => ({ name: `n${index}` })) }, components: [list, { id: 'row', component: 'TextField', label: 'Name', value: { '@path': 'name' } }] });
      await null;
      steps.push([fields.findAll('input').length, (fields.findAll('input')[499] as HTMLInputElement).value, fields.codes()]);

      const options = Array.from({ length: 5000 }, (_, index) => ({ label: `Option ${index}`, value: `${index}` }));
      const choice = rig.show({ catalogId, dataModel: { v: ['7'] }, components: [{ id: 'root', component: 'ChoicePicker', label: 'Pick', variant: 'mutuallyExclusive', options, value: { '@path': '/v' } }] });
      await null;
      (choice.findAll('input')[4999] as HTMLInputElement).click();
      steps.push([choice.findAll('input').length, choice.surface.dataModel.get('/v'), choice.findAll('label')[4999]!.textContent, choice.codes()]);

      const call = (name: string, args: object): object => ({ '@call': name, args: { value: { '@path': 'name' }, ...args } });
      const rules = [{ condition: call('required', {}), message: 'Needed' }, { condition: call('length', { max: 4 }), message: 'Too long' }, { condition: call('regex', { pattern: '^[a-z0-9]+$' }), message: 'Small letters' }];
      const checked = rig.show({ catalogId, dataModel: { rows: Array.from({ length: 1000 }, (_, index) => ({ name: index === 0 ? '' : index === 1 ? 'N' : `n${index}` })) }, components: [list, { id: 'row', component: 'CheckBox', label: 'l', value: { '@path': 'ok' }, '@checks': rules }] });
      await null;
      const errors = (): (string | null)[] => checked.findAll('.a2ui-error').map(({ textContent }) => textContent);
      steps.push([errors().length, errors().slice(0, 3), errors()[999], checked.codes()]);

      const readers = rig.show({ catalogId, dataModel: { shared: 'a', rows: Array.from({ length: rows }, () => 0) }, components: [list, { id: 'row', component: 'Text', text: { '@path': '/shared' } }] });
      await null;
      readers.send(messages.data('/shared', 'b'));
      steps.push([readers.findAll('.a2ui-text').filter(({ textContent }) => textContent === 'b').length, readers.codes()]);
      return steps;
    }, ROWS);
    expect(seen).toEqual([[500, 'n499', []], [5000, ['4999'], 'Option 4999', []], [1000, ['Needed', 'Small letters', ''], '', []], [ROWS, []]]);
  });
});
