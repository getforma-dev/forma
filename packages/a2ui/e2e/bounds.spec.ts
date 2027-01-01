// What a row of a template multiplies, each with the dearest message that we could write against it: SECURITY.md section 6.
// A bound counts things or work and never time, so every test here reads counts. Each ends with one report, and the
// page answers: without its bound, most of these end the tab, or hold it for a minute.
import type { Json } from '../src/index.js';
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
import { chromeSession } from './support/engine.js';
declare const rig: Rig;

/** Rows of the outer list. With the root they nearly fill the 10,000 nodes of a surface. */
const ROWS = 9998;

// A bound is a count and no time. Firefox draws ten thousand rows in one to three seconds, and some of these draw them
// fifteen times over: more than the half minute of a test. Chromium and WebKit have the time of every other test.
test.beforeEach(({ browserName }) => { test.slow(browserName === 'firefox'); });

// A WebKit that has once shown its own message about a field takes minutes for a group of thousands of radio buttons, in
// every page after that: docs/design/agent-ui/CONFORMANCE.md, "A group of radio buttons after WebKit's own message". The
// form for a question shows that message, in a test that runs before these. So these tests have a browser of their own:
// an option of the worker that a file sets starts one.
test.use({ headless: true });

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

  test('a list in a setting that finds no room is not worked out: of 9,996 rows with 1,000 options each, ten read the data for theirs, and every row has its name from the data', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      // Each option reads the data, so a row whose options were resolved listens to it, drawn or not.
      const options = Array.from({ length: 1000 }, (_, index) => ({ label: { '@path': '/word' }, value: `${index}` }));
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { word: 'w', name: 'Pick', rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'ChoicePicker', label: { '@path': '/name' }, options, value: [] }] });
      await null;
      const choices = set.findAll('.a2ui-choice');
      return [choices.filter(choice => choice.querySelectorAll('input').length === 1000).length, choices.filter(choice => choice.querySelector('legend')!.textContent === 'Pick').length, set.processor.activeSubscriptions(), set.codes()];
    }, ROWS - 2);
    // What listens: the list, the name of each row, and the options of ten. A row that worked its options out first would
    // listen too, and after some 250 of those the drawing has looked at all that it may, so the others would have no name.
    expect(seen).toEqual([10, ROWS - 2, 1 + (ROWS - 2) + 10, ['RECURSION_LIMIT_EXCEEDED row']]);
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

  for (const catalog of ['basicCatalog', 'replaced'] as const) test(`the text of one large object: 9,998 rows that show it make it once for all, and once more when it changes (${catalog === 'replaced' ? 'plain text' : 'rich text'})`, async ({ page }) => {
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
      JSON.stringify = (...given: [unknown]): string => {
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

test('a radio button has no name while its drawing is put together outside the document, and the name of its group once that is done: in the Basic Catalog from the start, in an own catalog once its component is built', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { messages } = rig;
    // WebKit looks at every node around a radio button that has a name, each time the button, or something that holds it,
    // is put into something outside the document. So that is counted here, and no time.
    const NAMED = 'input[type=radio][name]:not([name=""])';
    /** How many such buttons were put somewhere outside the document, and how many of them in a component that was built. */
    let [moved, built] = [0, 0];
    const puts: [object, string[]][] = [[Node.prototype, ['appendChild', 'insertBefore', 'replaceChild']], [Element.prototype, ['append', 'prepend', 'before', 'after', 'replaceWith', 'replaceChildren']], [DocumentFragment.prototype, ['append', 'prepend', 'replaceChildren']]];
    for (const [owner, methods] of puts) for (const method of methods) {
      const put = Reflect.get(owner, method) as (this: Node, ...nodes: unknown[]) => unknown;
      Reflect.set(owner, method, function (this: Node, ...nodes: unknown[]) {
        if (!this.isConnected) for (const node of nodes) if (node instanceof Element || node instanceof DocumentFragment) {
          const named = [...(node instanceof Element && node.matches(NAMED) ? [node] : []), ...node.querySelectorAll(NAMED)];
          moved += named.length;
          // The renderer writes the id on the element of a component when its view has made it.
          built += named.filter(button => button.closest('[data-a2ui-id]') !== null).length;
        }
        return put.apply(this, nodes);
      });
    }
    /** For each choice: how many buttons it has, whether each has the one name of the group, and how many groups there are. */
    const groups = (set: { findAll(selector: string): HTMLElement[] }): unknown[] => {
      const all = set.findAll('fieldset').map(choice => [...choice.querySelectorAll<HTMLInputElement>('input:not([type=search])')].map(({ name }) => name));
      return [all.map(names => names.length), all.every(names => names[0] !== '' && names.every(name => name === names[0])), new Set(all.map(names => names[0])).size];
    };
    const options = (count: number): object[] => Array.from({ length: count }, (_, index) => ({ label: `${index}`, value: `${index}` }));
    const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: [0, 0, 0] }, components: [
      { id: 'root', component: 'Column', children: ['several', 'list'] }, { id: 'several', component: 'ChoicePicker', label: 'Several', variant: 'multipleSelection', options: options(5), value: [] },
      { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'ChoicePicker', label: 'One', options: options(40), value: [] }] });
    await null;
    const steps: unknown[] = [groups(set), moved];
    // More rows, and more options in those that are there.
    set.send(messages.data('/rows', [0, 0, 0, 0, 0]), messages.components([{ id: 'row', component: 'ChoicePicker', label: 'One', options: options(60), value: [] }]));
    await null;
    steps.push(groups(set), moved);
    // The browser holds the buttons of one name to one choice.
    const [first, second] = set.findAll('.a2ui-choice')[1]!.querySelectorAll('input');
    first!.checked = true;
    second!.checked = true;
    steps.push(first!.checked, set.codes());
    set.view.dispose();

    // A view of an own catalog gives its buttons their name itself, and puts them into its own list with it.
    moved = 0;
    const periods = Array.from({ length: 30 }, (_, index) => ({ name: `${index}`, from: '2026-01-01' }));
    const own = rig.show({ catalogId: rig.figures.id, dataModel: { rows: [0, 0, 0] }, components: [
      { id: 'root', component: 'Column', children: ['list'] }, { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } },
      { id: 'row', component: 'PeriodPicker', label: 'When', tone: 'plain', periods, chosen: [], apply: { event: { name: 'compare', context: {} } } }] });
    await null;
    steps.push(groups(own), moved > 0, built, own.codes());
    own.view.dispose();

    // Neither does it matter whether a component has handlers, or is written by hand.
    for (const component of ['Ballot', 'BallotByHand']) {
      const plain = rig.show({ dataModel: { rows: [0, 0, 0] }, components: [
        { id: 'root', component: 'Column', children: ['list'] }, { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component }] });
      await null;
      steps.push([plain.findAll('.ballot').map(ballot => [...ballot.querySelectorAll('input')].map(({ name }) => name)), built, plain.codes()]);
      plain.view.dispose();
    }
    return steps;
  });
  expect(seen).toEqual([[[5, 40, 40, 40], true, 4], 0, [[5, 60, 60, 60, 60, 60], true, 6], 0, false, [], [[30, 30, 30], true, 3], true, 0, [],
    ...['ballot', 'by-hand'].map(name => [Array.from({ length: 3 }, () => [name, name]), 0, []])]);
});

test('no radio button with a name leaves the document inside something else: not with a surface that is deleted or whose view ends, a root that is replaced, rows that go or move, or a dialog or a tab that closes', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { messages } = rig;
    /** How many such buttons were in what was taken off the page, or from one place on it to another. */
    let inside = 0;
    const look = (node: unknown): void => { if (node instanceof Element && node.isConnected) inside += node.querySelectorAll('input[type=radio][name]:not([name=""])').length; };
    const watch = (owner: object, methods: string[], gone: (self: Node, given: unknown[]) => unknown[]): void => {
      for (const method of methods) {
        const run = Reflect.get(owner, method) as (this: Node, ...given: unknown[]) => unknown;
        Reflect.set(owner, method, function (this: Node, ...given: unknown[]) {
          gone(this, given).forEach(look);
          return run.apply(this, given);
        });
      }
    };
    watch(Node.prototype, ['appendChild', 'insertBefore', 'removeChild'], (_, [node]) => [node]);
    watch(Node.prototype, ['replaceChild'], (_, given) => given);
    watch(Element.prototype, ['append', 'prepend'], (_, given) => given);
    // A dialog that closes takes the place of a comment.
    for (const owner of [Element.prototype, CharacterData.prototype]) {
      watch(owner, ['before', 'after'], (_, given) => given);
      watch(owner, ['remove', 'replaceWith'], (self, given) => [self, ...given]);
    }
    watch(Element.prototype, ['replaceChildren'], (self, given) => [...self.childNodes, ...given]);

    const options = Array.from({ length: 20 }, (_, index) => ({ label: `${index}`, value: `${index}` }));
    const list = [{ id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'ChoicePicker', label: 'One', options, value: { '@path': 'chosen' } }];
    const column = (...children: string[]): object => ({ id: 'root', component: 'Column', children });
    const rows = (...names: string[]): object[] => names.map(id => ({ id, chosen: ['3'] }));
    const open = (...components: object[]) => {
      const set = rig.stage();
      const views = rig.renderSurfaces(set.processor, set.host);
      set.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: rows('a', 'b', 'c') }, components: [...components, ...list, { id: 'word', component: 'Text', text: 'Word' }, { id: 'line', component: 'Text', text: 'Line' }] }));
      return { ...set, views };
    };
    const steps: Record<string, unknown> = {};
    /** What `act` left on the page: the buttons, those with a name, those that are chosen, and how many it took away inside something else. */
    const step = async (name: string, set: ReturnType<typeof open>, act: () => unknown): Promise<void> => {
      await new Promise(resolve => setTimeout(resolve));
      const before = set.host.querySelectorAll('input').length;
      inside = 0;
      await act();
      await new Promise(resolve => setTimeout(resolve));
      const radios = [...set.host.querySelectorAll('input')];
      steps[name] = [before, radios.length, radios.filter(radio => radio.name !== '').length, radios.filter(radio => radio.checked).length, inside, set.codes()];
    };

    let set = open(column('list'));
    await step('deleted', set, () => set.send(messages.remove()));
    set = open(column('list'));
    await step('view ends', set, () => set.views.dispose());
    set = open(column('list'));
    await step('root replaced', set, () => set.send(messages.components([{ id: 'root', component: 'Text', text: 'Gone' }])));
    set = open(column('list', 'word', 'line'));
    await step('rows go', set, () => set.send(messages.data('/rows', rows('a'))));
    await step('moved', set, () => set.send(messages.components([column('word', 'line', 'list')])));
    await step('left out', set, () => set.send(messages.components([column('word', 'line')])));
    const modal = [{ id: 'more', component: 'Modal', trigger: 'press', content: 'list' }, { id: 'press', component: 'Button', child: 'word', action: { event: { name: 'press' } } }];
    set = open(column('more'), ...modal);
    await step('dialog opens', set, () => set.host.querySelector('button')!.click());
    await step('dialog closes', set, () => {
      const dialog = set.host.querySelector('dialog')!;
      const closed = new Promise(resolve => dialog.addEventListener('close', resolve));
      dialog.close();
      return closed;
    });
    await step('dialog opens again', set, () => set.host.querySelector('button')!.click());
    await step('dialog goes', set, () => set.send(messages.components([column('line')])));

    const tabs = (...children: string[]): object => ({ id: 'root', component: 'Tabs', tabs: children.map(child => ({ title: child, child })) });
    const press = (at: number): void => set.host.querySelectorAll<HTMLElement>('[role=tab]')[at]!.click();
    set = open(tabs('word', 'list'));
    await step('tab opens', set, () => press(1));
    await step('other tab', set, () => press(0));
    press(1);
    await step('tab goes', set, () => set.send(messages.components([tabs('word')])));

    // And where the owner of a view ends, which calls nothing of the view.
    const alone = rig.stage();
    alone.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: rows('a', 'b', 'c') }, components: [column('list'), ...list] }));
    const end = rig.core.createRoot(end => { rig.mountSurface(alone.processor.surface('s')!, alone.host); return end; });
    await step('owner ends', { ...alone, views: set.views }, end);
    return steps;
  });
  const none = [0, 0, 0, 0, []];
  expect(seen).toEqual({
    'deleted': [60, ...none], 'view ends': [60, ...none], 'root replaced': [60, ...none],
    'rows go': [60, 20, 20, 1, 0, []], 'moved': [20, 20, 20, 1, 0, []], 'left out': [20, ...none],
    'dialog opens': [0, 60, 60, 3, 0, []], 'dialog closes': [60, ...none], 'dialog opens again': [0, 60, 60, 3, 0, []], 'dialog goes': [60, ...none],
    'tab opens': [0, 60, 60, 3, 0, []], 'other tab': [60, ...none], 'tab goes': [60, ...none],
    'owner ends': [60, ...none],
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
    const rows = (count: number, text: string): Json => Array.from({ length: count }, () => ({ t: text }));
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

test.describe('a list that was cut is whole as soon as there is room, in the same write', () => {
  // Seen with two counts of components, of which this is the one that stayed: 100 or 191 of 9,001 on the page.
  for (const [rows, cells] of [[190, 100], [250, 100]] as const) for (const byKey of [false, true]) {
    test(`${rows} rows of ${cells} cells each, then 9,000 rows without cells${byKey ? ', told apart by a key' : ''}: 9,001 components, and nothing is said to be missing`, async ({ page }) => {
      const seen = await page.evaluate(async ([rows, cells, byKey]) => {
        const hint = byKey ? { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } } : {};
        const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: [] }, components: [
          { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' }, ...hint }, { id: 'row', component: 'List', children: { path: 'cells', componentId: 'cell' } }, { id: 'cell', component: 'Text', text: 'c' }] });
        const made = (count: number, inside: number): Json => Array.from({ length: count }, (_, id) => ({ id, cells: Array.from({ length: inside }, () => 0) }));
        const look = async (): Promise<unknown[]> => {
          await new Promise(resolve => setTimeout(resolve));
          return [set.findAll('.a2ui-list').length, set.findAll('.a2ui-text').length, set.view.element.querySelector('.a2ui-surface-notice')?.textContent ?? null, set.codes()];
        };
        // The page's own code writes both. A message is refused for more than ten thousand nodes, and a list without rows is one to it.
        set.surface.dataModel.set('/rows', made(rows, cells));
        const cut = await look();
        // One write. The rows that are there keep their places while it is drawn, and their cells leave only then.
        set.surface.dataModel.set('/rows', made(9000, 0));
        return [cut, await look()];
      }, [rows, cells, byKey] as const);
      const reported = ['RECURSION_LIMIT_EXCEEDED cell'];
      // The list and its rows have a place, and as many cells as are left of ten thousand.
      expect(seen).toEqual([[1 + rows, 10_000 - 1 - rows, 'Part of this could not be shown.', reported], [9001, 0, null, reported]]);
    });
  }
});

test('a person is told while a setting is left out for room or for the work of one drawing, and no longer when it is there', async ({ page }) => {
  const seen = await page.evaluate(async rows => {
    const { messages } = rig;
    const turn = (): Promise<void> => new Promise(resolve => setTimeout(resolve));
    const steps: unknown[] = [];
    const told = (set: ReturnType<typeof rig.show>): unknown => set.view.element.querySelector('.a2ui-surface-notice')?.textContent ?? null;

    // Text: two that are more than ten million characters together.
    const text = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { a: '', b: '' }, components: [
      { id: 'root', component: 'Column', children: ['a', 'b'] }, { id: 'a', component: 'Text', text: { '@path': '/a' } }, { id: 'b', component: 'Text', text: { '@path': '/b' } }] });
    const lengths = (): number[] => text.findAll('.a2ui-text').map(({ textContent }) => textContent!.length);
    await turn();
    steps.push([lengths(), told(text)]);
    text.surface.dataModel.set('/a', 'a'.repeat(6_000_000));
    text.surface.dataModel.set('/b', 'b'.repeat(6_000_000));
    await turn();
    steps.push([lengths(), told(text), text.codes()]);
    text.send(messages.data('/a', 'short'));
    await turn();
    steps.push([lengths(), told(text)]);
    text.view.dispose();

    // Work: each row resolves a list of 40,000 literals, and one drawing looks at a million values.
    const row = (value: unknown): object => ({ id: 'row', component: 'CheckBox', label: 'l', value });
    const work = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [
      { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, row({ '@call': 'and', args: { values: Array.from({ length: 40_000 }, () => true) } })] });
    const checked = (): number => (work.findAll('input') as HTMLInputElement[]).filter(box => box.checked).length;
    await turn();
    steps.push([checked(), told(work), work.codes()]);
    work.send(messages.components([row(true)]));
    await turn();
    steps.push([checked(), told(work)]);
    return steps;
  }, ROWS);
  const said = 'Part of this could not be shown.';
  expect(seen).toEqual([
    [[0, 0], null], [[6_000_000, 0], said, ['RECURSION_LIMIT_EXCEEDED b']], [[5, 6_000_000], null],
    [24, said, ['RECURSION_LIMIT_EXCEEDED row']], [ROWS, null],
  ]);
});

test.describe('what the name, the stand-in and the voice of a row ask for again has a bound on the sum', () => {
  test('the name of a row: of 9,998 rows that take one object of five million characters as their label, one has it, and its text is made once', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      set.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: 't', '@accessibility': { label: { '@path': '/big' } } }] }));
      // Six messages bring it, each under the cap on one event.
      const part = Object.fromEntries(Array.from({ length: 17_000 }, (_, index) => [`k${index}`, 'x'.repeat(40)]));
      for (let index = 0; index < 6; index += 1) set.send(messages.data(`/big/p${index}`, part));
      const toJson = JSON.stringify;
      let made = 0;
      JSON.stringify = ((...given: Parameters<typeof toJson>) => {
        const text = toJson(...given);
        if (typeof text === 'string' && text.length > 5_000_000) made += 1;
        return text;
      }) as typeof toJson;
      const view = rig.mountSurface(set.processor.surface('s')!, set.host);
      await new Promise(resolve => setTimeout(resolve));
      JSON.stringify = toJson;
      const named = [...view.element.querySelectorAll('.a2ui-text[aria-label]')];
      return [view.element.querySelectorAll('.a2ui-text').length, named.length, named[0]!.getAttribute('aria-label')!.length > 5_000_000, made, set.codes()];
    }, ROWS);
    // Two of them would be more text than a surface holds.
    expect(seen).toEqual([ROWS, 1, true, 1, ['RECURSION_LIMIT_EXCEEDED row']]);
  });

  test('a name of blanks counts as it came: of 9,998 rows with one of a million characters, and a description of as many, four are looked at', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const both = { '@path': '/w' };
      const row = { id: 'row', component: 'Text', text: 't', '@accessibility': { label: both, description: both } };
      const set = rig.stage();
      set.count.stop();
      set.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0), w: ' '.repeat(1_000_000) }, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, row] }));
      const real = String.prototype.trim;
      let trimmed = 0;
      String.prototype.trim = function (this: string) { trimmed += this.length; return real.call(this); };
      const turn = (): Promise<void> => new Promise(resolve => setTimeout(resolve));
      const view = rig.mountSurface(set.processor.surface('s')!, set.host);
      await turn();
      const drawn = trimmed;
      trimmed = 0;
      set.send(messages.data('/w', ' '.repeat(999_999)));
      await turn();
      String.prototype.trim = real;
      return [view.element.querySelectorAll('.a2ui-text').length, view.element.querySelectorAll('.a2ui-text[aria-label]').length, Math.round(drawn / 1e6), Math.round(trimmed / 1e6), set.codes()];
    }, ROWS);
    // Beside the texts of the rows there is room for four with both: eight million characters. The other rows look at nothing.
    expect(seen).toEqual([ROWS, 0, 8, 8, ['RECURSION_LIMIT_EXCEEDED row']]);
  });

  test('a name of characters that each stand for eighteen: 9,998 rows with 990 of them are all named, and each is compared with the name of the frame up to its first letter', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      const create = { catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: 't', '@accessibility': { label: '\ufdfa'.repeat(990) } }] };
      set.send(messages.create(create));
      const real = RegExp.prototype.exec;
      let steps = 0;
      RegExp.prototype.exec = function (this: RegExp, text: string) { steps += 1; return real.call(this, text); };
      const view = rig.mountSurface(set.processor.surface('s')!, set.host, { label: 'Assistant' });
      await new Promise(resolve => setTimeout(resolve));
      RegExp.prototype.exec = real;
      return [view.element.querySelectorAll('.a2ui-text[aria-label]').length, steps < rows * 20, set.codes()];
    }, ROWS);
    // Ten for a row, whatever its length. To write each name without its spaces takes three thousand.
    expect(seen).toEqual([ROWS, true, []]);
  });

  test('a name of marks that are out of order: 900 rows with one of 10,000 are all named, and no more than thirty in a row are put in order', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      // Twenty kilobytes, and forty seconds for a drawing that puts them all in order.
      const create = { catalogId: rig.basicCatalog.id, dataModel: { w: '\u0301\u0323'.repeat(5_000), rows: Array.from({ length: 900 }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: 't', '@accessibility': { label: { '@path': '/w' } } }] };
      set.send(messages.create(create));
      const real = String.prototype.normalize;
      let longest = 0;
      String.prototype.normalize = function (this: string, form?: string) {
        longest = Math.max(longest, ...(this.match(/\p{M}+/gu) ?? []).map(run => run.length));
        return real.call(this, form);
      };
      const view = rig.mountSurface(set.processor.surface('s')!, set.host, { label: 'Assistant' });
      const turn = () => new Promise(resolve => setTimeout(resolve));
      await turn();
      const drawn = longest;
      longest = 0;
      set.send(messages.data('/w', '\u0301\u0323'.repeat(4_999)));
      await turn();
      String.prototype.normalize = real;
      return [[...view.element.querySelectorAll('.a2ui-text')].filter(row => row.getAttribute('aria-label')?.length === 9_998).length, drawn, longest, set.codes()];
    });
    expect(seen).toEqual([900, 30, 30, []]);
  });

  test('the names in a button: forty buttons around ten names of 900,000 characters each read a thousand of them', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const deep = 40;
      const buttons = Array.from({ length: deep }, (_, index) => ({ id: `b${index}`, component: 'Button', child: index + 1 < deep ? `b${index + 1}` : 'list', action: { event: { name: 'go' } } }));
      const set = rig.stage();
      set.count.stop();
      set.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { w: 'a '.repeat(450_000), rows: Array.from({ length: 10 }, () => 0) }, components: [
        { id: 'root', component: 'Column', children: ['b0'] }, ...buttons, { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: 'Pay', '@accessibility': { label: { '@path': '/w' } } }] }));
      const real = String.prototype.replace as (this: string, ...given: unknown[]) => string;
      let read = 0;
      String.prototype.replace = function (this: string, ...given: unknown[]) {
        read += this.length;
        // Without the bound this goes on for minutes.
        if (read > 1e9) throw new Error('Too much was read.');
        return real.apply(this, given);
      } as typeof String.prototype.replace;
      const view = rig.mountSurface(set.processor.surface('s')!, set.host);
      await new Promise(resolve => setTimeout(resolve));
      String.prototype.replace = real as typeof String.prototype.replace;
      return [view.element.querySelectorAll('.a2ui-text[aria-label]').length, view.element.querySelector('button')!.getAttribute('aria-description'), read < 40_000_000, set.codes()];
    });
    expect(seen).toEqual([10, Array.from({ length: 10 }, () => 'Pay').join(' '), true, []]);
  });

  test('the words on a button: forty buttons around 4,950 named texts and 4,950 fields each read their first thousand nodes and characters, and look for their control in their own markup', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const deep = 40;
      const buttons = Array.from({ length: deep }, (_, index) => ({ id: `b${index}`, component: 'Button', child: index + 1 < deep ? `b${index + 1}` : 'both', action: { event: { name: 'go' } } }));
      const list = (id: string, componentId: string): object => ({ id, component: 'Column', children: { path: '/rows', componentId } });
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: 4950 }, (_, index) => ({ t: `row ${index} ` })) }, components: [
        { id: 'root', component: 'Column', children: ['b0'] }, ...buttons, { id: 'both', component: 'Column', children: ['texts', 'fields'] }, list('texts', 'text'), list('fields', 'field'),
        { id: 'text', component: 'Text', text: { '@path': 't' }, '@accessibility': { label: 'Take it' } }, { id: 'field', component: 'CheckBox', label: 'l', value: false }] });
      await new Promise(resolve => setTimeout(resolve));
      const outer = set.findAll('button')[0]!;
      const steps: unknown[] = [set.findAll('button').length, set.findAll('.a2ui-text').length, set.findAll('input').length, outer.getAttribute('aria-description')];
      // What a button asks of the page while one row changes: every question about an element is counted.
      let asked = 0;
      const prototype = Element.prototype as unknown as Record<string, (...given: unknown[]) => unknown>;
      const real = Object.fromEntries(['matches', 'closest', 'hasAttribute', 'querySelectorAll'].map(name => [name, prototype[name]!]));
      for (const [name, ask] of Object.entries(real)) prototype[name] = function (this: Element, ...given: unknown[]) { asked += 1; return ask.apply(this, given); };
      set.send(messages.data('/rows/0/t', 'other words '));
      await new Promise(resolve => setTimeout(resolve));
      Object.assign(prototype, real);
      steps.push(outer.getAttribute('aria-description'), asked, set.codes());
      return steps;
    });
    const [buttons, texts, fields, before, after, asked, codes] = seen as [number, number, number, string, string, number, string[]];
    const words = (first: string): string => `${first}${Array.from({ length: 30 }, (_, index) => `row ${index + 1}`).join(' ')}`.slice(0, 200);
    // The name of a text is not what it says, so a person who hears the button is told the words too: the first 200 characters.
    expect([buttons, texts, fields, before, after, codes]).toEqual([40, 4950, 4950, words('row 0 '), words('other words '), []]);
    // Forty buttons, each read twice: a thousand nodes and characters, with at most two questions for a node. It is
    // 89,001. Without the bounds each reads all 4,950 texts, and asks each of the 4,950 fields whose it is.
    expect(asked).toBeLessThan(40 * 2 * 1000 * 2);
  });

  test('what stands in: 9,998 rows whose component never arrives each have one box or what the application gives, and a fallback that throws is reported once', async ({ page }) => {
    const seen = await page.evaluate(async rows => {
      const results: unknown[] = [];
      const throws = (): never => { throw new Error('no'); };
      const all = [undefined, { pending: () => document.createElement('i'), error: () => document.createElement('b') }, { pending: throws, error: throws }];
      for (const fallbacks of all) {
        const set = rig.stage();
        set.count.stop();
        set.send(rig.messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [
          { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' }, '@metadata': { extensions: { dev_getforma_placeholder: { version: 1, lines: { row: 2 } } } } }] }));
        const view = rig.mountSurface(set.processor.surface('s')!, set.host, fallbacks && { fallbacks });
        const count = (): number[] => ['.a2ui-placeholder', 'i', 'b'].map(selector => view.element.querySelectorAll(selector).length);
        await new Promise(resolve => setTimeout(resolve));
        const pending = count();
        // The run ends without the component.
        set.processor.settle();
        await new Promise(resolve => setTimeout(resolve));
        results.push([pending, count(), view.element.querySelector('.a2ui-surface-notice')?.textContent ?? null, set.codes().filter(code => code.startsWith('EXECUTION_ERROR'))]);
        view.dispose();
      }
      return results;
    }, ROWS);
    const said = 'Part of this could not be shown.';
    expect(seen).toEqual([
      [[ROWS, 0, 0], [0, 0, 0], said, []],
      [[0, ROWS, 0], [0, 0, ROWS], null, []],
      [[0, 0, 0], [0, 0, 0], said, ['EXECUTION_ERROR row']],
    ]);
  });

  test('a player that waits for its address reads it twice, and both count: of 300 rows that each read 200 places, 249 are whole', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const places = Array.from({ length: 200 }, (_, index) => `p${index}`);
      const url = { '@call': 'formatString', args: { value: places.map(name => `\${/${name}}`).join('') } };
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { ...Object.fromEntries(places.map(name => [name, ''])), rows: Array.from({ length: 300 }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Video', url }] });
      await new Promise(resolve => setTimeout(resolve));
      const steps: unknown[] = [set.findAll('video').length, set.processor.activeSubscriptions(), set.codes()];
      set.view.dispose();
      steps.push(set.processor.activeSubscriptions());
      return steps;
    });
    // The list listens to one place, so 99,999 are left: 249 rows that listen twice, and of the next one the address and a part of the wait.
    expect(seen).toEqual([300, 100_000, ['RECURSION_LIMIT_EXCEEDED row'], 0]);
  });

  test('what is said of a live region: of a long text in forty-five boxes, ten thousand nodes and characters are read, however often it comes', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const deep = 45;
      const boxes = Array.from({ length: deep }, (_, index) => ({ id: `b${index}`, component: 'Tabs', tabs: [{ title: 't', child: index + 1 < deep ? `b${index + 1}` : 'list' }] }));
      const set = rig.stage();
      set.count.stop();
      rig.renderSurfaces(set.processor, set.host);
      set.send(messages.create({ catalogId: rig.basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['b0'], '@accessibility': { live: 'polite' } }] }));
      const real = String.prototype.replace as (this: string, ...given: unknown[]) => string;
      let read = 0;
      String.prototype.replace = function (this: string, ...given: unknown[]) {
        read += this.length;
        // Without the bound this goes on for minutes.
        if (read > 1e9) throw new Error('Too much was read.');
        return real.apply(this, given);
      } as typeof String.prototype.replace;
      const steps: unknown[] = [];
      for (const [name, rows] of [['a', 1], ['b', 11]] as const) {
        read = 0;
        set.send(messages.data('/', { big: 'a '.repeat(450_000), rows: Array.from({ length: rows }, () => 0) }), messages.components([...boxes.map(box => JSON.parse(JSON.stringify(box).replaceAll('"b', `"${name}`)) as object), { id: 'root', component: 'Column', children: [`${name}0`], '@accessibility': { live: 'polite' } },
          { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: { '@path': '/big' } }]));
        await new Promise(resolve => setTimeout(resolve));
        steps.push([set.host.querySelectorAll('.a2ui-text').length, read < 5_000_000]);
      }
      // And the page says as much of it as it says of anything. How soon depends on the machine.
      const said = (): number => set.host.querySelector('.a2ui-surface-news')?.textContent.length ?? 0;
      for (let left = 200; left > 0 && said() === 0; left -= 1) await new Promise(resolve => setTimeout(resolve, 50));
      String.prototype.replace = real as typeof String.prototype.replace;
      return [steps, said(), set.codes()];
    });
    expect(seen).toEqual([[[1, true], [11, true]], 1_000, []]);
  });

  test('what waits to be said: of the rows of a live list that are other rows thirty times before it is quiet, none that has left is kept', async ({ page }) => {
    await page.evaluate(async () => {
      const { messages } = rig;
      const rows = Array.from({ length: 2000 }, (_, index) => ({ t: `row ${index}` }));
      const list = (path: string): object => ({ id: 'root', component: 'List', children: { path, componentId: 'row' }, '@accessibility': { live: 'polite' } });
      const set = rig.show({ catalogId: rig.basicCatalog.id, dataModel: { a: rows, b: rows }, components: [list('/a'), { id: 'row', component: 'Text', text: { '@path': 't' } }] });
      await new Promise(resolve => setTimeout(resolve));
      const left: WeakRef<Element>[] = [];
      for (let round = 1; round <= 30; round += 1) {
        left.push(new WeakRef(set.findAll('.a2ui-text')[0]!));
        // A row is at another place in the data, so it is another row.
        set.send(messages.components([list(round % 2 === 1 ? '/b' : '/a')]));
        await new Promise(resolve => setTimeout(resolve));
      }
      Object.assign(globalThis, { leftRows: () => [set.findAll('.a2ui-text').length, left.filter(each => each.deref()).length] });
    });
    const session = await chromeSession(page);
    await session.send('HeapProfiler.collectGarbage');
    const seen = await page.evaluate(() => (globalThis as unknown as { leftRows(): number[] }).leftRows());
    // Nothing was said yet: a second has not passed. Without the bound all thirty are held until it is quiet. The last
    // one may still be in use by the drawing that took it away.
    expect(seen[0]).toBe(2000);
    expect(seen[1]).toBeLessThan(2);
  });
});

test.describe('one message may bring as many surfaces as an engine takes, and together they hold three times what one may', () => {
  const FIELD = { id: 'row', component: 'TextField', label: 'x', value: { '@path': 'v' }, '@checks': [{ condition: { '@path': 'w' }, message: 'm' }] };

  test('of 32 surfaces with 9,998 fields each three are drawn whole, and the next when one has left', async ({ page }) => {
    const seen = await page.evaluate(async field => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      rig.renderSurfaces(set.processor, set.host);
      const sent = Array.from({ length: 32 }, (_, index) => messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: 9998 }, () => 0) }, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, field] }, `s${index}`));
      const rows = (): number[] => [...set.host.querySelectorAll('.a2ui-surface')].map(surface => surface.querySelectorAll('.a2ui-text-field').length).filter(count => count > 0);
      const told = (): number => [...set.host.querySelectorAll('.a2ui-surface-notice')].filter(({ textContent }) => textContent !== '').length;
      set.send(...sent);
      const steps: unknown[] = [JSON.stringify(sent).length < 1_048_576, set.processor.surfaceIds().length];
      for (const id of [undefined, 's0', 's1']) {
        if (id !== undefined) set.send(messages.remove(id));
        await new Promise(resolve => setTimeout(resolve));
        // Beside those that are whole, the others have a root, or not even that.
        steps.push([rows(), told(), set.processor.activeSubscriptions() <= 300_000]);
      }
      return [steps, [...new Set(set.reports.map(({ code, message }) => `${code} ${message.replace(/^Surface "s\d+" /, '')}`))]];
    }, FIELD);
    // And two fields of a fourth, for which there is room.
    const whole = [9998, 9998, 9998, 2];
    expect(seen).toEqual([
      [true, 32, [whole, 29, true], [whole, 28, true], [whole, 27, true]],
      ['RECURSION_LIMIT_EXCEEDED and those beside it have more than 30000 components. What does not fit is left out.'],
    ]);
  });

  test('a surface that is deleted in the message that made it is never drawn, and one that is there at the end is drawn once', async ({ page }) => {
    const seen = await page.evaluate(async field => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      rig.renderSurfaces(set.processor, set.host);
      let made = 0;
      const real = document.createElement.bind(document);
      document.createElement = ((name: string) => { if (name === 'section') made += 1; return real(name); }) as typeof document.createElement;
      const create = (rows: number): object => messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: rows }, () => 0) }, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, field] });
      const steps: unknown[] = [];
      const look = (): void => { steps.push([made, set.host.childElementCount, set.host.querySelectorAll('input').length]); made = 0; };
      set.send(...Array.from({ length: 45 }, () => [create(9998), messages.remove()]).flat() as never[]);
      look();
      set.send(create(3) as never, messages.data('/rows', [0, 0, 0, 0]), messages.remove(), create(2) as never);
      look();
      // A full paint of what stands there.
      for (let time = 0; time < 5; time += 1) set.send(messages.remove(), create(9998) as never, messages.remove(), create(9998) as never);
      look();
      await null;
      return [steps, set.codes()];
    }, FIELD);
    expect(seen).toEqual([[[0, 0, 0], [1, 1, 2], [5, 1, 9998]], []]);
  });

  test('the work of one drawing is that of all its surfaces, three times what one may do', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const set = rig.stage();
      set.count.stop();
      rig.renderSurfaces(set.processor, set.host);
      const value = { '@call': 'and', args: { values: Array.from({ length: 10_000 }, () => true) } };
      set.send(...Array.from({ length: 10 }, (_, index) => messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: Array.from({ length: 100 }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'CheckBox', label: 'l', value }] }, `s${index}`)));
      await new Promise(resolve => setTimeout(resolve));
      const boxes = [...set.host.querySelectorAll('input')];
      return [boxes.length, boxes.filter(box => box.checked).length, [...new Set(set.codes())]];
    });
    // The list, its 10,000 entries, the call and its arguments: 99 times in each of the first three.
    expect(seen).toEqual([1000, 297, ['RECURSION_LIMIT_EXCEEDED row']]);
  });
});
