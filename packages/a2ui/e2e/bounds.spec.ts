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

  test('the members of a check result: of 9,998 rows that each copy one of 5,000, one drawing makes 200, and what is kept counts as text', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const result = (members: number): object => ({ valid: false, ...Object.fromEntries(Array.from({ length: members - 1 }, (_, index) => [`k${index}`, 0])) });
      const row = { id: 'row', component: 'CheckBox', label: 'l', value: false, '@checks': [{ condition: { '@path': '/result' }, message: 'm' }] };
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { result: result(5000), rows: Array.from({ length: rows }, () => 0) }, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, row] });
      await null;
      const judged = (): number => set.findAll('.a2ui-error').filter(({ textContent }) => textContent === 'm').length;
      const steps: unknown[] = [set.findAll('input').length, judged(), set.codes()];
      set.view.dispose();

      // One drawing is not the end: what is kept takes room from the texts of the surface, for as long as it is kept.
      const full = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { result: result(5000), long: 'x'.repeat(9_996_000) }, components: [{ id: 'root', component: 'Column', children: ['text', 'row'] }, { id: 'text', component: 'Text', text: { '@path': '/long' } }, row] });
      await null;
      const said = (): string => full.findAll('.a2ui-error')[0]!.textContent!;
      steps.push([said(), full.findAll('input')[0]!.getAttribute('aria-invalid'), full.codes()]);
      full.send(messages.data('/result', result(3000)));
      await null;
      steps.push(said());
      return steps;
    }, ROWS);
    // The rule, its binding, and 5,000 members less the four that the standard names.
    expect(seen).toEqual([ROWS, Math.floor(1_000_000 / 4998), ['RECURSION_LIMIT_EXCEEDED row'], ['', 'true', ['RECURSION_LIMIT_EXCEEDED row']], 'm']);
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

  test('deep and long places in the data: what each row keeps for its own path counts, so 21 KB do not fill two gigabytes', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const steps: unknown[] = [];
      for (const path of [(index: number) => `${index}/a`, (index: number) => `${index}${'/a'.repeat(46)}`, (index: number) => `${index}`.padStart(1000, 'a')]) {
        const rows = (count: number): number[] => Array.from({ length: count }, () => 0);
        const row = (value: unknown): object => ({ id: 'row', component: 'CheckBox', label: 'l', value });
        const heavy = row({ '@call': 'and', args: { values: Array.from({ length: 10 }, (_, index) => ({ '@path': path(index) })) } });
        const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: rows(9990) }, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, heavy] });
        await null;
        steps.push([set.findAll('input').length, set.processor.activeSubscriptions(), set.codes()]);
        // What a row had is given back whole, so as many have room again.
        set.send(messages.data('/rows', rows(5)));
        await null;
        steps.push(set.processor.activeSubscriptions());
        set.send(messages.data('/rows', rows(9990)));
        await null;
        steps.push(set.processor.activeSubscriptions());
        // So is what a row had that stays and reads another place now.
        for (const component of [row({ '@path': 'v' }), heavy]) {
          set.send(messages.components([component]));
          await null;
          steps.push(set.processor.activeSubscriptions());
        }
        set.view.dispose();
      }
      return steps;
    });
    // The list listens to one place. A path of four parts counts as one, so ten in every row fit. One of 49 parts counts
    // as 24, and one of more than 1,000 characters as eight.
    const [deep, long] = [1 + Math.floor(99_999 / 24), 1 + Math.floor(99_999 / 8)];
    expect(seen).toEqual([[99_901, []], [deep, ['RECURSION_LIMIT_EXCEEDED row']], [long, ['RECURSION_LIMIT_EXCEEDED row']]].flatMap(([most, codes]) => [[9990, most, codes], 51, most, 9991, most]));
  });

  test('a choice of 10,000 options whose value is a list of 200,000 texts, and 9,000 tabs of which the last one opens', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const options = Array.from({ length: 10_000 }, (_, index) => ({ label: '', value: `o${index}` }));
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { v: Array.from({ length: 200_000 }, () => '') }, components: [{ id: 'root', component: 'ChoicePicker', label: 'Pick', variant: 'multipleSelection', options, value: { '@path': '/v' } }] });
      await null;
      const checked = (): string[] => (set.findAll('input') as HTMLInputElement[]).filter(box => box.checked).map(box => box.dataset.key!);
      const steps: unknown[] = [set.findAll('input').length, checked()];
      set.send(messages.data('/v/3', 'o9999'));
      steps.push(checked(), set.codes());
      set.view.dispose();

      const tabs = rig.show({ catalogId: rig.basicCatalog.id, components: [{ id: 'root', component: 'Tabs', tabs: Array.from({ length: 9000 }, (_, index) => ({ title: `${index}`, child: 't' })) }, { id: 't', component: 'Text', text: 't' }] });
      await null;
      tabs.findAll('[role=tab]')[8999]!.click();
      steps.push(tabs.findAll('[aria-selected=true]').map(({ textContent }) => textContent), tabs.findAll('[role=tabpanel]').length);
      return steps;
    });
    // To hold each option against each value would be two billion comparisons, for each of the two drawings.
    expect(seen).toEqual([10_000, [], ['o9999'], [], ['8999'], 1]);
  });

  for (const catalog of ['basicCatalog', 'replaced'] as const) test(`the text of one large object: 9,998 rows that show it make it once for all, and once more when it changes (${catalog === 'replaced' ? 'rich text' : 'plain text'})`, async ({ page }) => {
    const seen = await page.evaluate(async ({ rows, catalog }) => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      set.send(messages.create({ catalogId: rig[catalog].id, dataModel: { rows: Array.from({ length: rows }, () => 0), big: {} }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: { '@path': '/big' } }] }));
      // More than half of what a surface may draw, so that only one row has room for it. It comes in six messages.
      for (let part = 0; part < 6; part += 1) set.send(messages.data(`/big/p${part}`, 'x'.repeat(850_000)));
      let made = 0;
      const { stringify } = JSON;
      JSON.stringify = (...given: Parameters<typeof stringify>): string => {
        const text = stringify(...given);
        // Not the text itself, which the rich one compares with the text before.
        if (typeof given[0] === 'object' && text.length > 1_000_000) made += 1;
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
    }, { rows: ROWS, catalog });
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

  test('a path with more parts than data has levels is not listened to, for a value or for a list, and what stands beside it is drawn', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const deep = `/${'a/'.repeat(510)}`;
      const set = rig.stage();
      set.send(rig.messages.create({ catalogId: rig.basicCatalog.id, dataModel: { t: 'short', rows: Array.from({ length: 100 }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Row', children: ['deep', 'list', 'short'] },
        { id: 'deep', component: 'Text', text: { '@path': deep } }, { id: 'list', component: 'List', children: { path: deep, componentId: 'short' } }, { id: 'short', component: 'Text', text: { '@path': '/t' } }] }));
      const { dataModel } = set.processor.surface('s')!;
      const asked: string[] = [];
      const subscribe = dataModel.subscribe.bind(dataModel);
      dataModel.subscribe = (path, ...rest) => { asked.push(path); return subscribe(path, ...rest); };
      rig.mountSurface(set.processor.surface('s')!, set.host);
      await null;
      return [[...set.host.querySelectorAll('.a2ui-text')].filter(({ textContent }) => textContent === 'short').length, asked.length, [...new Set(asked)].toSorted(), set.codes()];
    });
    expect(seen).toEqual([100, 101, ['/rows', '/t'], []]);
  });

  test('DOM ids repeat the way from the root, and one that would get long is a number: 21 lists inside each other, with ids of a thousand characters, draw all of 9,000 fields', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const id = (level: number): string => `${level}`.padStart(1000, '\u6f22');
      const levels = 20;
      const data = (fields: number): object => Array.from({ length: levels }).reduce<object>(inner => ({ k: [inner] }), { k: Array.from({ length: fields }, () => 0) });
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: data(9000), components: [
        ...Array.from({ length: levels + 1 }, (_, level) => ({ id: level === 0 ? 'root' : id(level), component: 'List', children: { path: level === 0 ? '/k' : 'k', componentId: id(level + 1) } })),
        { id: id(levels + 1), component: 'CheckBox', label: 'l', value: false }] });
      await null;
      const fields = (): HTMLElement[] => set.findAll('.a2ui-checkbox');
      const ids = (): string[] => fields().map(field => field.querySelector('.a2ui-notes')!.id);
      /** A field is whole: its notes have the id that its box names. */
      const whole = (): boolean => fields().every(field => field.querySelector('.a2ui-notes')!.id === field.querySelector('input')!.getAttribute('aria-describedby'));
      const before = ids();
      const steps: unknown[] = [before.length, new Set(before).size, Math.max(...before.map(({ length }) => length)) <= 1024, whole(), set.codes()];
      // A row that stays keeps its id.
      const place = `/k${'/0/k'.repeat(levels)}`;
      set.send(messages.data(place, Array.from({ length: 50 }, () => 0)));
      await null;
      steps.push(ids().length, ids().every((each, index) => each === before[index]), whole());
      return steps;
    });
    expect(seen).toEqual([9000, 9000, true, true, [], 50, true, true]);
  });

  test('DOM ids of tabs: 9,000 tabs below 45 components with ids of a thousand characters each have their own two, and a panel names its tab', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const id = (level: number): string => (level === 0 ? 'root' : `${level}`.padStart(1000, '\u6f22'));
      const levels = 45;
      const set = rig.show({ catalogId: rig.basicCatalog.id, components: [
        ...Array.from({ length: levels }, (_, level) => ({ id: id(level), component: 'Column', children: [id(level + 1)] })),
        { id: id(levels), component: 'Tabs', tabs: Array.from({ length: 9000 }, () => ({ title: '', child: 't' })) }, { id: 't', component: 'Text', text: 'x' }] });
      await null;
      const tabs = set.findAll('[role=tab]');
      const ids = tabs.flatMap(tab => [tab.id, tab.getAttribute('aria-controls')!]);
      const [panel] = set.findAll('[role=tabpanel]');
      return [tabs.length, new Set(ids).size, ids.join('').length < 10_000_000, panel!.id === ids[1], panel!.getAttribute('aria-labelledby') === ids[0], set.codes()];
    });
    expect(seen).toEqual([9000, 18_000, true, true, true, []]);
  });

  test('a DOM id is the way from the root up to 1,024 characters, as a server writes it, and a number from there on', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      // "a2ui-s::root:children:" and the last ":" are 23 characters. A character of three bytes is written as nine.
      const [fits, over, wide] = ['f'.repeat(1001), 'o'.repeat(1002), '\u6f22'.repeat(112)];
      const box = { component: 'CheckBox', label: 'l', value: false };
      const set = rig.show({ catalogId: rig.basicCatalog.id, components: [{ id: 'root', component: 'Column', children: [fits, over, wide, 'row'] }, { id: fits, ...box }, { id: over, ...box }, { id: wide, ...box }, { id: 'row', component: 'Row', children: ['in'] }, { id: 'in', ...box }] });
      await null;
      const ids = set.findAll('.a2ui-notes').map(notes => notes.id);
      const steps: unknown[] = [ids[0] === `a2ui-s::root:children:${fits}:`, ids.slice(1).map(id => (id.length < 60 ? id : id.length)).toSorted()];

      // A surface with a long id has a short start of its own, and no two surfaces have the same.
      const starts = ['a', 'b'].map(name => {
        const surfaceId = name.repeat(900_000);
        const long = rig.stage();
        long.count.stop();
        long.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: 5000 }, () => 0) }, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', ...box }] }, surfaceId));
        rig.mountSurface(long.processor.surface(surfaceId)!, long.host);
        const all = [...long.host.querySelectorAll('.a2ui-notes')].map(({ id }) => id);
        steps.push([new Set(all).size, Math.max(...all.map(({ length }) => length)) < 200]);
        return all[0]!.split(':')[0];
      });
      steps.push(starts[0] !== starts[1]);
      return steps;
    });
    expect(seen).toEqual([true, ['a2ui-s:1:', 'a2ui-s:2:', 'a2ui-s::root:children:row:children:in:'], [5000, true], [5000, true], true]);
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

test('lists with a key hint over one long list: each looks at every row, so of 200 lists of 10,000 rows one drawing does 100, and all are drawn when the list is short', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { messages } = rig;
    const lists = Array.from({ length: 200 }, (_, index) => `l${index}`);
    const hint = { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } };
    const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { list: [] }, components: [
      { id: 'root', component: 'Column', children: ['field', ...lists] }, { id: 'field', component: 'TextField', label: 'Name', value: { '@path': '/list/9999/id' } },
      ...lists.map(id => ({ id, component: 'List', children: { path: '/list', componentId: 'row' }, ...hint })), { id: 'row', component: 'Text', text: 'r' }] });
    await null;
    const field = set.findAll('input')[0] as HTMLInputElement;
    field.focus();
    field.value = 'a';
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await null;
    const left = set.reports.filter(({ componentId }) => lists.includes(componentId!)).length;
    const steps: unknown[] = [left, set.findAll('[data-a2ui-id]').length];
    set.send(messages.data('/list', [{ id: 'a' }]));
    await null;
    steps.push(set.findAll('.a2ui-text').length);
    return steps;
  });
  // A hundred of them look at the million. What the person typed is still written, and no handler throws.
  expect(seen).toEqual([100, 10_000, 200]);
});

test('what moves from one place to another in one write is drawn, and nothing is reported: components, long texts and the rows of a table', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { messages } = rig;
    const catalogId = rig.basicCatalog.id;
    const steps: unknown[] = [];
    // What grows is drawn before what shrinks, and after it.
    for (const order of [['a', 'b'], ['b', 'a']]) {
      const root = { id: 'root', component: 'Column', children: order };
      const moved = async (components: (id: string) => object, full: unknown, empty: unknown, selector: string): Promise<void> => {
        const set = rig.show({ catalogId, dataModel: { a: full, b: empty }, components: [root, components('a'), components('b'), { id: 'row', component: 'Text', text: 'r' }] } as never);
        await null;
        set.surface.dataModel.set('/', { a: empty, b: full } as never);
        await null;
        const now = set.findAll(selector).filter(({ textContent, tagName }) => tagName === 'INPUT' || textContent !== '').length;
        const codes = set.codes();
        // Both at once are too much, and that is reported.
        set.surface.dataModel.set('/a', full as never);
        await null;
        steps.push([now, codes, set.codes().length]);
        set.view.dispose();
      };
      await moved(id => ({ id, component: 'List', children: { path: `/${id}`, componentId: 'row' } }), Array.from({ length: 9000 }, () => 0), [], '.a2ui-text');
      await moved(id => ({ id, component: 'Text', text: { '@path': `/${id}` } }), 'x'.repeat(6_000_000), '', '.a2ui-text');
    }
    // The rows of a list in a setting.
    const table = (id: string): object => ({ id, component: 'SummaryTable', title: 'T', rows: { '@path': `/${id}` } });
    const full = Array.from({ length: 6000 }, (_, index) => ({ id: `r${index}`, label: 'l', total: 1 }));
    for (const order of [['a', 'b'], ['b', 'a']]) {
      const set = rig.show({ catalogId: rig.figures.id, dataModel: { a: full, b: [] }, components: [{ id: 'root', component: 'Column', children: order }, table('a'), table('b')] });
      await null;
      set.send(messages.data('/', { a: [], b: full }));
      await null;
      steps.push([set.findAll('tbody tr').length, set.codes()]);
    }
    return steps;
  });
  const both = [[9000, [], 1], [1, [], 1]];
  expect(seen).toEqual([...both, ...both, [6000, []], [6000, []]]);
});

test('a table of 1,000 rows takes 200 single writes in one turn, and a long text is read by a function as often: the elements stay, and nothing is reported', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { messages } = rig;
    const rows = Array.from({ length: 1000 }, (_, index) => ({ id: `r${index}`, label: `Row ${index}`, total: index, tone: 'good', change: { percent: 1, direction: 'up' } }));
    const steps: unknown[] = [];
    // Each write is a drawing's worth of work by itself, whether an agent sends it or the page writes it.
    for (const byMessage of [true, false]) {
      const value = { '@call': 'and', args: { values: [{ '@call': 'required', args: { value: { '@call': 'formatString', args: { value: '${/long}' } } } }, { '@path': '/on' }] } };
      const set = rig.show({ catalogId: rig.figures.id, dataModel: { rows, long: 'x'.repeat(90_000), on: false }, components: [{ id: 'root', component: 'Column', children: ['table', 'box'] }, { id: 'table', component: 'SummaryTable', title: 'Sales', rows: { '@path': '/rows' } }, { id: 'box', component: 'CheckBox', label: 'l', value }] });
      await null;
      const before = set.findAll('tbody tr');
      let shown = 0;
      for (let index = 0; index < 200; index += 1) {
        for (const [path, next] of [[`/rows/${index}/total`, 5000 + index], ['/on', index % 2 === 0]] as const) {
          if (byMessage) set.send(messages.data(path, next));
          else set.surface.dataModel.set(path, next);
        }
        if (set.findAll('tbody tr').length === 1000 && (set.findAll('input')[0] as HTMLInputElement).checked === (index % 2 === 0)) shown += 1;
      }
      await null;
      const after = set.findAll('tbody tr');
      steps.push([shown, before.length === after.length && after.every((row, index) => row === before[index]), after[199]!.children[1]!.textContent, set.codes()]);
    }
    return steps;
  });
  expect(seen).toEqual([[200, true, '5199', []], [200, true, '5199', []]]);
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
