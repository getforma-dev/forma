// The key hint in a real browser: how much a reorder costs, and what a person was doing in a row that moves.
import type { Json } from '../src/index.js';
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
import { chromeSession, LINE_START } from './support/engine.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']>; var gone: WeakRef<Element>[] }

const dom = (counts: Partial<Counts> = {}): Counts => ({ created: 0, removed: 0, moved: 0, texts: 0, attributes: 0, ...counts });
const HINT = { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } };
const at = (path: string): object => ({ '@path': path });
const list = (extra: object): Record<string, unknown> => ({ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' }, ...extra });
const FORM = [{ id: 'row', component: 'Card', child: 'entry' }, { id: 'entry', component: 'Entry', label: at('id'), value: at('note') }];

test('with the key hint a reorder of 1,000 rows moves nodes and creates none', async ({ page }) => {
  const cost = (extra: object): Promise<{ counts: Counts[]; shown: boolean[]; same: boolean[] }> => page.evaluate(root => {
    const { describeView, draw, messages } = rig;
    let rows = Array.from({ length: 1000 }, (_, n) => ({ id: `r${n}`, name: `row ${n}`, tags: [n] }));
    const set = draw({ dataModel: { rows }, components: [root, { id: 'row', component: 'Row', children: ['name', 'tags'] }, { id: 'name', component: 'Text', text: { '@path': 'name' } },
      { id: 'tags', component: 'List', children: { path: 'tags', componentId: 'tag' } }, { id: 'tag', component: 'Text', text: { '@path': '.' } }] });
    const elementOf = new Map([...set.view.element.querySelectorAll('.a2ui-row')].map((element, n) => [rows[n]!.id, element]));
    const [counts, shown, same]: [Counts[], boolean[], boolean[]] = [[], [], []];
    const change = (next: typeof rows): void => {
      rows = next;
      set.send(messages.data('/rows', rows));
      counts.push(set.count());
      const drawn = describeView(set.view)!.children!;
      shown.push(drawn.length === rows.length && drawn.every(({ element, index }, n) => index === n && element!.textContent === `${rows[n]!.name}${rows[n]!.tags[0]}`));
      same.push(drawn.every(({ element }, n) => elementOf.get(rows[n]!.id) === element));
    };
    change([...rows].reverse());
    change([...rows.slice(1), rows[0]!]);
    change([...rows].sort((a, b) => a.name.localeCompare(b.name)));
    return { counts, shown, same };
  }, list(extra));

  const keyed = await cost(HINT);
  expect([keyed.shown, keyed.same]).toEqual([[true, true, true], [true, true, true]]);
  for (const counts of keyed.counts) {
    expect(counts).toEqual(dom({ moved: counts.moved }));
    expect(counts.moved).toBeGreaterThan(0);
  }
  // One row that goes to the end is one row that moves: two elements with a text each, the list in it, and the marks around the lists.
  expect(keyed.counts[1]!.moved).toBeLessThan(20);

  // Without it the same rows are right too, and it is the texts that are written.
  const plain = await cost({});
  expect([plain.shown, plain.same.includes(true)]).toEqual([[true, true, true], false]);
  expect(plain.counts[0]).toEqual(dom({ texts: 2000 }));
});

test('what a person types in a row, the caret and the focus move with it, while rows come and go around it', async ({ page }) => {
  await page.evaluate(components => {
    const rows = ['a', 'b', 'c'].map(id => ({ id, note: `${id} note` }));
    globalThis.stage = rig.draw({ catalogId: rig.controls.id, dataModel: { rows }, components });
  }, [list(HINT), ...FORM]);
  const send = (rows: object[]): Promise<void> => page.evaluate(rows => globalThis.stage.send(rig.messages.data('/rows', rows)), rows);
  const state = (): Promise<unknown> => page.evaluate(() => {
    const { value, selectionStart } = document.activeElement as HTMLInputElement;
    return [globalThis.stage.findAll('input').indexOf(document.activeElement as HTMLElement), value, selectionStart, globalThis.stage.findAll('label').map(({ textContent }) => textContent).join('')];
  });
  await page.getByLabel('b').click();
  await page.keyboard.press(LINE_START);
  await page.keyboard.type('my ');
  expect(await state()).toEqual([1, 'my b note', 3, 'abc']);
  // The agent knows nothing yet of what was typed, and sends its own text.
  await send([{ id: 'b', note: 'agent' }, { id: 'new', note: '' }, { id: 'c', note: '' }, { id: 'a', note: '' }]);
  expect(await state()).toEqual([0, 'my b note', 3, 'bnewca']);
  await send([{ id: 'c', note: '' }, { id: 'a', note: '' }, { id: 'b', note: 'agent' }]);
  await page.keyboard.type('own ');
  expect(await state()).toEqual([2, 'my own b note', 7, 'cab']);
  // What is typed goes to where the row is now, and to no other row.
  expect(await page.evaluate(() => globalThis.stage.surface.dataModel.get('/rows'))).toEqual([{ id: 'c', note: '' }, { id: 'a', note: '' }, { id: 'b', note: 'my own b note' }]);
  // The key is on another row too now. Nobody can say which one the person was in, so neither says that it is.
  await send([{ id: 'b', note: 'one' }, { id: 'b', note: 'two' }]);
  // The focus is on what is around the rows, and on no field.
  expect(await page.evaluate(() => [document.activeElement?.className, ...globalThis.stage.findAll('input').map(input => (input as HTMLInputElement).value)])).toEqual(['a2ui-surface', 'one', 'two']);
});

test('rows with keys that leave let go of their data and their elements, also one that was only pressed', async ({ page }) => {
  const seen = await page.evaluate(components => {
    const set = rig.draw({ dataModel: { rows: [] }, components });
    globalThis.stage = set;
    set.count.stop();
    globalThis.gone = [];
    let pressed = 0;
    for (let round = 0; round < 20; round += 1) {
      set.send(rig.messages.data('/rows', Array.from({ length: 5 }, (_, n) => ({ id: round * 5 + n }))));
      for (const button of set.findAll('button')) {
        button.click();
        globalThis.gone.push(new WeakRef(button));
      }
      pressed += set.actions.filter(({ context }) => Math.floor(context.id as number / 5) === round).length;
      set.actions.length = 0;
    }
    return [pressed, set.processor.activeSubscriptions()];
  }, [list(HINT), { id: 'row', component: 'Button', child: 'label', action: { event: { name: 'go', context: { id: at('id') } } } }, { id: 'label', component: 'Text', text: 'Go' }]);
  expect(seen).toEqual([100, 1]);
  const session = await chromeSession(page);
  await session.send('HeapProfiler.collectGarbage');
  // The last five are on the page.
  expect(await page.evaluate(() => globalThis.gone.filter(each => each.deref()).length)).toBe(5);
});

test('rows with keys are cut like the others when a surface holds ten thousand components, and come back when there is room', async ({ page }) => {
  const draw = (extra: object): Promise<unknown> => page.evaluate(async root => {
    type Instances = ReturnType<ReturnType<typeof rig.draw>['view']['instances']>;
    const held = (instances: Instances): number => instances.reduce((sum, { positions }) => [...positions.values()].reduce((sum, position) => sum + held(position()), sum + 1), 0);
    // Each row has a list of its own, whose rows go where that row goes. Its component is never sent.
    const rows = (count: number, inside: number, from = 0): Json => Array.from({ length: count }, (_, n) => ({ id: from + n, tags: Array.from({ length: inside }, (_, tag) => ({ id: tag })) }));
    const set = rig.draw({ dataModel: { rows: rows(99, 99) }, components: [root, { ...root, id: 'row', children: { path: 'tags', componentId: 'cell' } }] });
    set.count.stop();
    const steps: unknown[] = [];
    const look = async (): Promise<void> => { await null; steps.push([held(set.view.instances()), set.findAll('.a2ui-list').length, set.codes()]); };
    await look();
    // The page's own code writes past what a message may.
    for (const [count, inside] of [[250, 100], [0, 0], [25_000, 1], [99, 99]] as const) {
      set.surface.dataModel.set('/rows', rows(count, inside));
      await look();
    }
    // None of the rows is one that was there.
    for (let time = 1; time <= 5; time += 1) set.surface.dataModel.set('/rows', rows(99, 99, time * 1000));
    await look();
    set.view.dispose();
    return { steps, subscriptions: set.processor.activeSubscriptions() };
  }, list(extra));
  const both = ['RECURSION_LIMIT_EXCEEDED row', 'RECURSION_LIMIT_EXCEEDED cell'];
  const whole = 1 + 99 + 99 * 99;
  // FORMA-565: there is one count. A cell that is never sent has a place like a row that is drawn, and 10,000 have one,
  // where 20,000 were held and 10,000 of them drawn. So the second step was [20,000, 251] and the fourth [20,000, 10,000].
  // In the second step the 99 rows that were there keep their cells, and 99 of those that come find a place. In the
  // fourth one row of the ten thousand finds none, because the list around them has one.
  for (const extra of [HINT, {}]) expect(await draw(extra)).toEqual({ steps: [
    [whole, 100, []], [10_000, 199, both], [1, 1, both], [10_000, 10_000, both], [whole, 100, both], [whole, 100, both],
  ], subscriptions: 0 });
});

test('five thousand rows that each show all five thousand again are cut before every list reads every key', async ({ page }) => {
  const seen = await page.evaluate(async ([root, row]) => {
    const set = rig.draw({ dataModel: { rows: [] }, components: [root, row] });
    set.count.stop();
    const start = performance.now();
    set.surface.dataModel.set('/rows', Array.from({ length: 5000 }, (_, id) => ({ id })));
    const time = performance.now() - start;
    await null;
    return { isQuick: time < 4000, lists: set.findAll('.a2ui-list').length, codes: set.codes() };
  }, [list(HINT), { ...list(HINT), id: 'row', children: { path: '/rows', componentId: 'cell' } }] as const);
  // It takes 0.2 s, and 9 s when each of them does. FORMA-565: what stops them is the work of one drawing. A list spends
  // a value for each key that it reads, so 200 lists read theirs and the others are left out and reported as `row`.
  // It was a guard on a surface that held 20,000 components, which reported nothing.
  expect(seen).toEqual({ isQuick: true, lists: 5001, codes: ['RECURSION_LIMIT_EXCEEDED cell', 'RECURSION_LIMIT_EXCEEDED row'] });
});
