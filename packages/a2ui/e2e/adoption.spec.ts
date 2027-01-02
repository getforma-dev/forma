// The kernel's tree can take over what a server drew. The first three tests guard the tree itself, with core's
// `hydrateIsland` on a copy of what was mounted. The others are about the entry, `hydrateSurfaces` (FORMA-511).
import type { Page } from '@playwright/test';
import type { Counts, Rig } from './pages/rig.js';
import { CDN, HERE, POLICY, expect, test } from './support/page.js';
import { arrive, start, write } from './support/served.js';
import { chromeSession, pressGivesFocus } from './support/engine.js';
declare const rig: Rig;
declare global { var taken: ReturnType<Rig['take']>; var served: Element }

const dom = (counts: Partial<Counts> = {}): Counts => ({ created: 0, removed: 0, moved: 0, texts: 0, attributes: 0, ...counts });

test('the same tree adopts server HTML without making or writing a node, and then keeps it in step', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { adopt, counter, messages, serve } = rig;
    const row = (id: string): object => ({ id, label: id, value: '1', delta: '2' });
    const set = rig.draw({ dataModel: { t: 'Title', list: [{ n: 'a' }, { n: 'b' }], rows: [row('x'), row('y')] }, components: [
      { id: 'root', component: 'Card', child: 'main' }, { id: 'main', component: 'Column', children: ['title', 'list', 'late', 'table', 'button', 'title', 'odd'] },
      { id: 'title', component: 'Text', text: { '@path': '/t' } }, { id: 'list', component: 'List', children: { path: '/list', componentId: 'item' } }, { id: 'item', component: 'Row', children: ['name'] }, { id: 'name', component: 'Text', text: { '@path': 'n' } },
      { id: 'table', component: 'SummaryTable', title: 'T', rows: { '@path': '/rows' } }, { id: 'button', component: 'Button', child: 'label', action: { event: { name: 'go' } } }, { id: 'label', component: 'Text', text: 'Press' }, { id: 'odd', component: 'NotOfThisCatalog' }] });
    const served = serve(set.view, tr => (tr.localName === 'tr' ? tr.firstElementChild!.textContent : undefined));
    set.view.dispose();
    await null;
    set.host.append(served);
    const count = counter(set.host);
    const adopted = adopt(set.surface, served);
    const steps: unknown[] = [count(), [...rig.errors]];
    const step = (message: Record<string, unknown>): void => { set.send(message); steps.push(count()); };
    step(messages.data('/t', 'New'));
    step(messages.data('/list/2', { n: 'c' }));
    step(messages.data('/list/2/n', 'd'));
    step(messages.data('/rows/1/value', '9'));
    step(messages.components([{ id: 'late', component: 'Text', text: 'late' }]));
    served.querySelector('button')!.click();
    step(messages.components([{ id: 'main', component: 'Column', children: ['title', 'late', 'table'] }]));
    const text = served.textContent;
    adopted.dispose();
    return { steps, text, actions: set.actions.map(({ name }) => name), errors: rig.errors, subscriptions: set.processor.activeSubscriptions() };
  });
  expect(seen.steps.slice(0, 2)).toEqual([dom(), []]);
  expect(seen.steps.slice(2)).toMatchObject([dom({ texts: 2 }), { created: 5, removed: 0, texts: 0 }, dom({ texts: 1 }), dom({ texts: 1 }), dom({ created: 2 }), { created: 0, texts: 0 }]);
  expect(seen).toMatchObject({ text: 'NewlateTx12y92', actions: ['go'], errors: [], subscriptions: 0 });
});

test('the settings of @accessibility that a server wrote are not written again, and go when the agent takes them back', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { adopt, counter, messages, serve } = rig;
    const say = (label: string): object => ({ '@accessibility': { label, description: 'From the agent.', live: 'polite' } });
    const all = (said: boolean): Record<string, unknown>[] => [
      { id: 'root', component: 'Card', child: 'go', ...(said && say('Your trip')) }, { id: 'go', component: 'Button', child: 'word', action: { event: { name: 'go' } }, ...(said && say('Go there')) }, { id: 'word', component: 'Text', text: 'Go' }];
    const set = rig.draw({ catalogId: rig.basicCatalog.id, components: all(true) });
    const served = serve(set.view, () => undefined);
    const [card, button] = ['.a2ui-card', 'button'].map(selector => served.querySelector(selector)!) as [Element, Element];
    // A server adds attributes to those of the view, and takes none away.
    button.setAttribute('aria-describedby', button.querySelector('.a2ui-notes')!.id);
    set.view.dispose();
    set.host.append(served);
    const count = counter(set.host);
    const adopted = adopt(set.surface, served);
    adopted.done();
    const spoken = (): unknown[] => [card, button].map(each => ['role', 'aria-label', 'aria-description', 'aria-live', 'aria-describedby'].map(name => each.getAttribute(name)?.replace(/^adopted.*/, 'its notes') ?? null));
    const steps: unknown[] = [count(), spoken()];
    set.send(messages.components(all(false)));
    steps.push(spoken(), [served.querySelector('.a2ui-card') === card, served.querySelector('button') === button]);
    adopted.dispose();
    return { steps, errors: rig.errors };
  });
  expect(seen).toEqual({
    steps: [
      dom({ attributes: 1 }), [['group', 'Your trip', 'From the agent.', 'polite', null], [null, 'Go there', 'From the agent.', 'polite', null]],
      [[null, null, null, null, null], [null, null, null, null, 'its notes']], [true, true],
    ], errors: [],
  });
});

test('no fallback is asked for while the page takes over what the server drew, which has none', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { adopt, counter, messages, serve } = rig;
    const column = (...children: string[]): Record<string, unknown> => messages.components([{ id: 'root', component: 'Column', children }]);
    const set = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['a', 'late', 'odd'] }, { id: 'a', component: 'Text', text: 'A' }, { id: 'odd', component: 'NotOfThisCatalog' }] });
    const served = serve(set.view, () => undefined);
    set.view.dispose();
    set.host.append(served);
    const count = counter(set.host);
    const asked: string[] = [];
    const stand = ({ componentId }: { componentId: string }): Element => { asked.push(componentId); return document.createElement('i'); };
    const adopted = adopt(set.surface, served, { fallbacks: { pending: stand, error: stand } });
    const before = [[...asked], count(), served.textContent];
    adopted.done();
    set.send(column('late', 'a', 'odd'));
    const after = [[...asked], served.querySelectorAll('i').length, served.textContent];
    adopted.dispose();
    return { before, after, errors: rig.errors };
  });
  expect(seen).toEqual({ before: [[], dom(), 'A'], after: [['late', 'odd'], 2, 'A'], errors: [] });
});

// From here on the entry itself: `hydrateSurfaces` of `@getforma/a2ui/adopt`, on a document that arrives with its
// surfaces drawn. The HTML is what the kernel draws while a page takes over (e2e/pages/served.ts). What `forma-a2ui`
// writes is held against the same tree in e2e/server-parity.spec.ts.
const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const OWN = 'https://example.com/catalogs/own/v1/catalog.json';
const REPORTS = 'https://example.com/catalogs/reports/v1/catalog.json';
const paint = (body: object, surfaceId = 's', catalogId = BASIC): Record<string, unknown> => ({ version: '1.0', createSurface: { surfaceId, catalogId, ...body } });
const at = (path: string): object => ({ '@path': path });

/** A card with a title, a list from a template, a field and a button. */
const ORDERS = paint({
  dataModel: { title: 'Orders', orders: [{ name: 'Milk', count: '2' }, { name: 'Eggs <large> & "free"', count: '' }], note: '' },
  components: [
    { id: 'root', component: 'Card', child: 'main' },
    { id: 'main', component: 'Column', children: ['title', 'orders', 'note', 'go'] },
    { id: 'title', component: 'Text', text: at('/title'), weight: 2 },
    { id: 'orders', component: 'List', children: { path: '/orders', componentId: 'order' } },
    { id: 'order', component: 'Row', children: ['name', 'count'] },
    { id: 'name', component: 'Text', text: at('name') },
    { id: 'count', component: 'Text', text: at('count'), variant: 'caption' },
    { id: 'note', component: 'TextField', label: 'Note', value: at('/note') },
    { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go', context: { note: at('/note') } } } },
    { id: 'label', component: 'Text', text: 'Send' },
  ],
});

interface Taken { first: Counts; served: { surfaceId: string; refusal?: string; shows?: unknown; paint?: string }[]; nodes: number; kept: number; errors: string[] }

/** Takes over the surfaces that the document arrived with, and keeps what came of it as `taken`. */
const takeOver = (page: Page, options: object = {}, more: object = {}, strict = false): Promise<Taken> => page.evaluate(([options, more, strict]) => {
  globalThis.taken = rig.take(undefined, options, { ...more, ...(strict && { validation: rig.STRICT_VALIDATION }) });
  const { first, served, nodes } = taken;
  return { first, nodes, kept: taken.kept(), errors: [...rig.errors], served: served.map(({ paint, ...rest }) => ({ ...rest, ...(paint && { paint: paint.messageId }) })) };
}, [options, more, strict] as const);

/** What the page shows of a surface, without the marks of a server. */
const shown = (page: Page, surfaceId = 's'): Promise<string> =>
  page.evaluate(id => [...document.querySelectorAll('section')].find(frame => frame.dataset.a2uiSurface === id)?.querySelector('.a2ui-surface-content')?.textContent?.replaceAll('\u200b', '') ?? 'no such surface', surfaceId);

test('every server node is the same object after adoption', async ({ page }) => {
  await arrive(page, await write(page, [[ORDERS], [paint({ components: [{ id: 'root', component: 'Text', text: 'Second' }] }, 'other')]]));
  const over = await takeOver(page);
  expect(over).toEqual({ first: dom(), served: [{ surfaceId: 's' }, { surfaceId: 'other' }], nodes: over.kept, kept: over.kept, errors: [] });
  expect(over.nodes).toBeGreaterThan(90);
  const after = await page.evaluate(() => {
    const [frame, other] = document.querySelectorAll('section');
    const steps: unknown[] = [];
    const step = (message: Record<string, unknown>): void => { taken.send(message); steps.push(taken.count()); };
    step(rig.messages.data('/title', 'Orders today'));
    step(rig.messages.data('/orders/2', { name: 'Bread', count: '1' }));
    step(rig.messages.components([{ id: 'root', component: 'Text', text: 'Third' }], 'other'));
    frame!.querySelector('button')!.click();
    const { describeView, outline } = rig;
    return {
      steps, kept: taken.kept(), actions: taken.actions.map(({ name, surfaceId, context }) => [name, surfaceId, context]), reports: taken.codes(),
      same: [taken.view('s')?.element === frame, taken.view('other')?.element === other],
      tree: JSON.stringify(outline(describeView(taken.view('s')!))).match(/"id":"\w+"/g)?.length,
      weight: frame!.querySelector<HTMLElement>('[data-a2ui-id=title]')!.style.flexGrow,
    };
  });
  expect(after.steps).toMatchObject([dom({ texts: 1 }), { removed: 0, moved: 0, texts: 0 }, dom({ texts: 1 })]);
  expect(after).toMatchObject({ kept: over.nodes, actions: [['go', 's', { note: '' }]], reports: [], same: [true, true], tree: 16, weight: '2' });
  expect(await shown(page)).toBe('Orders todayMilk2Eggs <large> & "free"Bread1NoteSend');
  expect(await shown(page, 'other')).toBe('Third');
});

test('a component that an update left behind is not drawn, and the next update finds it as on a page that was never loaded again', async ({ page }) => {
  const root = (...children: string[]): object => ({ id: 'root', component: 'Column', children });
  const rest = [
    { id: 'name', component: 'Text', text: 'Ines' },
    { id: 'line', component: 'Row', children: ['phone'] }, { id: 'phone', component: 'Text', text: '+1 555 0177' },
    { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: at('n') },
  ];
  const dataModel = { rows: [{ n: 'one' }, { n: 'two' }] };
  // What the server has after the update that took the line and the list off.
  await arrive(page, await write(page, [[paint({ dataModel, components: [root('name'), ...rest] })]]));
  await page.evaluate(() => {
    // As an application has it, where the end of a run reports what is missing.
    globalThis.taken = rig.take(undefined, {}, { validation: { ...rig.STRICT_VALIDATION, allowMissingRoot: true, allowDanglingReferences: true, allowOrphanComponents: true } });
  });
  expect(await page.evaluate(() => [taken.served, taken.kept() === taken.nodes, rig.errors])).toEqual([[{ surfaceId: 's' }], true, []]);
  expect(await shown(page)).toBe('Ines');
  const seen = await page.evaluate(([before, less, more]) => {
    const { components } = rig.messages;
    const never = rig.draw(before);
    never.send(components([less]));
    const texts = (): (string | null | undefined)[] => [taken.view('s')?.element.querySelector('.a2ui-surface-content')?.textContent, never.view.element.querySelector('.a2ui-surface-content')?.textContent].map(text => text?.replaceAll('\u200b', ''));
    const steps = [texts()];
    // The end of a run says nothing of what was left behind. The next update names it again.
    for (const processor of [taken.processor, never.processor]) processor.complete();
    taken.send(components([more]));
    never.send(components([more]));
    for (const processor of [taken.processor, never.processor]) processor.complete();
    steps.push(texts());
    return { steps, reports: [taken.codes(), never.codes()] };
  }, [{ dataModel, components: [root('name', 'line', 'list'), ...rest] }, root('name'), root('list', 'line', 'name')] as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]);
  expect(seen).toEqual({ steps: [['Ines', 'Ines'], ['onetwo+1 555 0177Ines', 'onetwo+1 555 0177Ines']], reports: [[], []] });
});

test('text typed before the scripts load is kept, with the focus and the caret', async ({ page }) => {
  await arrive(page, await write(page, [[ORDERS]]), { script: false });
  await page.getByLabel('Note').click();
  await page.keyboard.type('two loaves');
  for (let times = 0; times < 3; times += 1) await page.keyboard.press('ArrowLeft');
  await start(page);
  const over = await takeOver(page);
  // No node is made or removed for it. One attribute is written, as after any key: the field's own `value`.
  expect(over).toMatchObject({ first: dom({ attributes: 1 }), served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  const field = (): Promise<unknown> => page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('input')!;
    return [input.value, document.activeElement === input, input.selectionStart, input.selectionEnd, taken.processor.surface('s')!.dataModel.get('/note')];
  });
  expect(await field()).toEqual(['two loaves', true, 7, 7, 'two loaves']);
  // The person goes on where they were, and what the agent sends meanwhile does not take the field from them.
  await page.keyboard.type('X');
  await page.evaluate(() => taken.send(rig.messages.data('/title', 'Orders today')));
  expect(await field()).toEqual(['two loaXves', true, 8, 8, 'two loaXves']);
  await page.getByRole('button', { name: 'Send' }).click();
  expect(await page.evaluate(() => taken.actions.map(({ context }) => context))).toEqual([{ note: 'two loaXves' }]);
});

for (const [name, press] of Object.entries({
  mouse: (page: Page) => page.getByRole('button', { name: 'Send' }).click(),
  keyboard: async (page: Page) => { await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); },
})) test(`on a served page, words typed after the last press win over an answer that waited, and those that were sent do not: ${name}`, async ({ page }) => {
  await arrive(page, await write(page, [[ORDERS]]), { script: false });
  const note = page.getByLabel('Note');
  await note.click();
  await page.keyboard.type('tea');
  await start(page);
  await takeOver(page);
  const answer = (value: string): Promise<void> => page.evaluate(value => taken.send(rig.messages.data('/note', value)), value);
  const known = (): Promise<unknown> => page.evaluate(() => [taken.actions.map(({ context }) => context.note), taken.processor.surface('s')!.dataModel.get('/note')]);
  // Typed before the scripts load, and the agent writes before they have pressed anything.
  await answer('');
  await expect(note).toHaveValue('tea');
  await press(page);
  expect(await known()).toEqual([['tea'], 'tea']);
  await answer('');
  await expect(note).toHaveValue('');
  // Typed while the next answer is on its way.
  await note.click();
  await page.keyboard.type('bread');
  await answer('');
  await press(page);
  expect(await known()).toEqual([['tea', 'bread'], 'bread']);
  // Sent without leaving the field, and nothing typed since.
  await note.fill('jam');
  await page.getByRole('button', { name: 'Send' }).evaluate(button => { (button as HTMLElement).click(); });
  await answer('');
  await page.keyboard.press('Tab');
  await expect(note).toHaveValue('');
  expect(await known()).toEqual([['tea', 'bread', 'jam'], '']);
  // In the field, and not a key.
  await note.click();
  await answer('from the agent');
  await page.keyboard.press('Tab');
  await expect(note).toHaveValue('from the agent');
});

test('what a person chose before the scripts load is chosen again: a check box, a slider, a text area, check boxes of a group, a select and a date', async ({ page, browserName }) => {
  const form = paint({
    dataModel: { agree: false, level: 3, story: 'Once', many: ['x'], drink: 'tea', day: '' },
    components: [
      { id: 'root', component: 'Column', children: ['agree', 'level', 'story', 'many', 'drink', 'day'] },
      { id: 'agree', component: 'CheckBox', label: 'Agree', value: at('/agree') },
      { id: 'level', component: 'Slider', label: 'Level', min: 0, max: 10, value: at('/level') },
      { id: 'story', component: 'TextField', label: 'Story', variant: 'longText', value: at('/story') },
      { id: 'many', component: 'ChoicePicker', label: 'Many', variant: 'multipleSelection', options: [{ label: 'X', value: 'x' }, { label: 'Y', value: 'y' }], value: at('/many') },
      { id: 'drink', component: 'Choice', label: 'Drink', value: at('/drink') },
      { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: at('/day') },
    ],
  }, 's', OWN);
  await arrive(page, await write(page, [[form]]), { script: false });
  await page.locator('[data-a2ui-id=day] input').fill('2026-03-05');
  await page.getByLabel('Agree').check();
  await page.getByLabel('Level').focus();
  for (let times = 0; times < 2; times += 1) await page.keyboard.press('ArrowRight');
  await page.getByLabel('Story').fill('Once upon a time');
  await page.getByLabel('Y', { exact: true }).check();
  await page.getByLabel('X', { exact: true }).uncheck();
  await page.locator('select').selectOption('cake');
  await start(page);
  const over = await takeOver(page);
  expect(over).toMatchObject({ served: [{ surfaceId: 's' }], errors: [] });
  const seen = await page.evaluate(() => ({
    data: taken.processor.surface('s')!.dataModel.get('/'), left: taken.left(),
    fields: [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, textarea, select')].map(field => ((field as HTMLInputElement).type === 'checkbox' ? (field as HTMLInputElement).checked : field.value)),
  }));
  // The date is written in the form that the page works out for it, which it knows only when it has taken over.
  // Two presses of an arrow key before the page ran: a hundredth of the range each, and in Firefox a whole number each,
  // which is its own way with a slider without steps until the page moves it (Slider.tsx).
  const level = browserName === 'firefox' ? 5 : 3.2;
  expect(seen.data).toEqual({ agree: true, level, story: 'Once upon a time', many: ['y'], drink: 'cake', day: '2026-03-05' });
  expect(seen.fields).toEqual([true, String(level), 'Once upon a time', false, true, 'cake', '2026-03-05']);
  // Each field is the one that the person used. Only the text of the text area is another node: core writes that anew.
  expect(seen.left).toEqual(['#text Once']);
  expect(over.first).toMatchObject({ created: 1, removed: 1, moved: 0 });
});

test('the radio button that a person chose before the scripts load is the one that is checked', async ({ page, browserName }) => {
  const pick = paint({
    dataModel: { pick: ['a'] },
    components: [{ id: 'root', component: 'ChoicePicker', label: 'Pick', variant: 'mutuallyExclusive', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }, { label: 'C', value: 'c' }], value: at('/pick') }],
  });
  await arrive(page, await write(page, [[pick]]), { script: false });
  await page.getByLabel('B', { exact: true }).check();
  await start(page);
  const written = await page.evaluate(() => {
    const written: unknown[] = [];
    globalThis.taken = rig.take(undefined, undefined, undefined, processor => processor.onSurfaceCreated(surface => surface.dataModel.subscribe('/pick', value => written.push(JSON.stringify(value)))));
    return { written, first: taken.first, kept: taken.kept() === taken.nodes, served: taken.served, errors: [...rig.errors] };
  });
  // Only the button that the person chose is chosen again. The one that they left would write an empty choice first.
  expect(written).toMatchObject({ written: ['["b"]'], first: { created: 0, removed: 0, moved: 0, texts: 0 }, kept: true, served: [{ surfaceId: 's' }], errors: [] });
  const seen = (): Promise<unknown> => page.evaluate(() => [[...document.querySelectorAll<HTMLInputElement>('input')].map(({ checked }) => checked), taken.processor.surface('s')!.dataModel.get('/pick'), document.activeElement?.getAttribute('data-key')]);
  // Where the person is: on the button that they pressed, but in Safari on macOS, where a press gives a button no focus.
  const on = (key: string): string | null => (pressGivesFocus(browserName) ? key : null);
  expect(await seen()).toEqual([[false, true, false], ['b'], on('b')]);
  await page.getByLabel('C', { exact: true }).check();
  expect(await seen()).toEqual([[false, false, true], ['c'], on('c')]);
});

test('a field that nobody touched is no answer, also where the browser shows another value than the agent sent', async ({ page }) => {
  const dataModel = { high: 30, between: 4, lines: 'one\ntwo', drink: 'coffee', both: ['a', 'b'], note: '' };
  const option = (value: string): object => ({ label: value, value });
  const form = paint({
    dataModel,
    components: [
      { id: 'root', component: 'Column', children: ['none', 'high', 'between', 'lines', 'drink', 'both', 'note'] },
      { id: 'none', component: 'Slider', label: 'None', min: 0, max: 100, value: at('/none') },
      { id: 'high', component: 'Slider', label: 'High', min: 0, max: 10, value: at('/high') },
      { id: 'between', component: 'Slider', label: 'Between', min: 0, max: 9, steps: 3, value: at('/between') },
      { id: 'lines', component: 'TextField', label: 'Lines', value: at('/lines') },
      { id: 'drink', component: 'Choice', label: 'Drink', value: at('/drink') },
      { id: 'both', component: 'ChoicePicker', label: 'Both', variant: 'mutuallyExclusive', options: [option('a'), option('b')], value: at('/both') },
      { id: 'note', component: 'TextField', label: 'Note', value: at('/note') },
    ],
  }, 's', OWN);
  const html = await write(page, [[form]]);
  const fields = (): Promise<string[]> => page.locator('input:not([type=radio]), select').evaluateAll(all => all.map(field => (field as HTMLInputElement).value));
  const checked = (): Promise<boolean[]> => page.locator('input[type=radio]').evaluateAll(all => all.map(field => (field as HTMLInputElement).checked));
  await arrive(page, html);
  // What the browser makes of each, and once the page knows its steps, of the third. Only the last is what the data holds.
  expect(await fields()).toEqual(['50', '10', '4', 'onetwo', 'tea', '']);
  // Of two that the server marked where one can be chosen it checks the last. The page takes the first, as in any surface.
  expect(await checked()).toEqual([false, true]);
  const over = await takeOver(page);
  expect(over).toMatchObject({ served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  const data = (): Promise<unknown> => page.evaluate(() => taken.processor.surface('s')!.dataModel.get('/'));
  expect(await data()).toEqual(dataModel);
  expect(await fields()).toEqual(['50', '10', '3', 'onetwo', 'tea', '']);
  expect(await checked()).toEqual([true, false]);
  // What a person did to such a field is an answer, and still the only one.
  await arrive(page, html, { script: false });
  await page.getByLabel('None').press('ArrowRight');
  await page.getByLabel('Lines').fill('three');
  await page.getByLabel('a', { exact: true }).check();
  await start(page);
  expect(await takeOver(page)).toMatchObject({ served: [{ surfaceId: 's' }], errors: [] });
  expect(await data()).toEqual({ ...dataModel, none: expect.closeTo(51, 0), lines: 'three', both: ['a'] });
  expect(await checked()).toEqual([true, false]);
});

test('an edit is entered again when the page has taken over: the component knows it, and what had to wait is there', async ({ page }) => {
  const form = paint({ dataModel: { name: '', amount: 7 }, components: [
    { id: 'root', component: 'Column', children: ['name', 'sum', 'late'] }, { id: 'name', component: 'Field', label: 'Name', value: at('/name') },
    { id: 'sum', component: 'Text', text: { '@call': 'formatNumber', args: { value: at('/amount'), decimals: 2 } } }, { id: 'late', component: 'Probe', text: 'made by the page' },
  ] }, 's', OWN);
  await arrive(page, await write(page, [[form]]), { script: false });
  await page.getByLabel('Name').fill('Ada');
  await start(page);
  const seen = await page.evaluate(() => {
    const there: unknown[] = [];
    document.addEventListener('input', () => there.push([document.querySelector('.a2ui-text')!.textContent, document.querySelector('output')?.title]));
    rig.runs.clear();
    globalThis.taken = rig.take();
    return { there, adopting: rig.runs.get('input while adopting'), served: taken.served, errors: [...rig.errors], value: document.querySelector('input')!.value };
  });
  expect(seen).toEqual({ there: [['7.00', 'made by the page']], adopting: 0, served: [{ surfaceId: 's' }], errors: [], value: 'Ada' });
});

test('an input method that is under way is cut when the page takes over: what it had composed stays as text, and the next key starts anew', async ({ page }) => {
  await arrive(page, await write(page, [[ORDERS]]), { script: false });
  const keys = await chromeSession(page);
  await page.getByLabel('Note').click();
  await page.keyboard.type('ab');
  await keys.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
  expect(await page.locator('input').inputValue()).toBe('abにほ');
  await start(page);
  const over = await takeOver(page);
  expect(over).toMatchObject({ first: dom({ attributes: 1 }), served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  const field = (): Promise<unknown> => page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('input')!;
    return [input.value, document.activeElement === input, input.selectionStart, taken.processor.surface('s')!.dataModel.get('/note')];
  });
  // Lost: the composition itself. The letters are in the field and in the data as they stood, and are no longer a
  // word that the input method can still change.
  expect(await field()).toEqual(['abにほ', true, 4, 'abにほ']);
  // A composition that was still open would be replaced by the next one, and the field would say "abご".
  await keys.send('Input.imeSetComposition', { text: 'ご', selectionStart: 1, selectionEnd: 1 });
  await keys.send('Input.insertText', { text: 'ご' });
  expect(await field()).toEqual(['abにほご', true, 5, 'abにほご']);
});

/** A document with something above and below its surfaces, so that a test can tell where a drawing stands. */
const BETWEEN = '<main><p id="above">Above</p>{surfaces}<p id="below">Below</p></main>';
/** What stands in `<main>`, in order: each surface by its id, and whether it can be used. */
const standing = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...document.querySelector('main')!.children].filter(child => child.localName !== 'script').map(child => (child instanceof HTMLElement && child.dataset.a2uiSurface !== undefined ? `${child.dataset.a2uiSurface}${child.inert ? ' inert' : ''}` : child.id || child.className)));
/** The page that is one change behind its block: the server drew another word than the data holds. */
const behind = (html: string): string => html.replace('Milk<!--', 'Mint<!--');
/** Core says why it refused, on the console and to the page's `onError`, and the test takes that from the problems. */
function refusedBy(problems: string[]): string[] {
  const codes = problems.splice(0).map(problem => /FORMA_E_HYDRATE_\w+/.exec(problem)?.[0] ?? problem);
  return codes;
}

test("a mismatch mounts the surface in the frame's place, and later messages work", async ({ page, problems }) => {
  const html = await write(page, [[ORDERS]], { block: { messageId: 'a2ui-surface-s', shows: { step: 1 } } });
  await arrive(page, behind(html), { body: BETWEEN });
  expect(await shown(page)).toBe('OrdersMint2Eggs <large> & "free"NoteSend');
  const over = await takeOver(page);
  // The whole surface, and the block names no component. The paint and the state are the server's all the same.
  expect(over.served).toEqual([{ surfaceId: 's', refusal: 'html', shows: { step: 1 }, paint: 'a2ui-surface-s' }]);
  expect(refusedBy(problems)).toEqual(['FORMA_E_HYDRATE_VALUE']);
  expect(over.errors).toEqual(['hydration: [forma] FORMA_E_HYDRATE_VALUE']);
  // In the same turn, in the same place, and nothing of the server's frame is left.
  expect(await standing(page)).toEqual(['above', 's', 'below']);
  expect(await shown(page)).toBe('OrdersMilk2Eggs <large> & "free"NoteSend');
  expect(over.first).toMatchObject({ moved: 0, texts: 0, attributes: 0 });
  expect(over.kept).toBeLessThan(over.nodes - 80);
  const after = await page.evaluate(() => {
    const steps: unknown[] = [taken.count()];
    taken.send(rig.messages.data('/orders/0/name', 'Oat milk'));
    steps.push(taken.count());
    document.querySelector('button')!.click();
    return { steps, actions: taken.actions.map(({ name }) => name), same: taken.view('s')?.element === document.querySelector('section'), blocks: document.querySelectorAll('script[type="application/json"]').length };
  });
  expect(after).toEqual({ steps: [dom(), dom({ texts: 1 })], actions: ['go'], same: true, blocks: 0 });
});

test.describe('a block that the page cannot read leaves the served surface as it is, and inert', () => {
  const VERSION_2 = '<script type="application/json">{"v":2,"messages":[],"shows":{"step":1}}</script>';
  const cases: [name: string, edit: (html: string) => string, refusal: string][] = [
    ['a block of another version leaves the served surface inert', html => html.replace(/<script.*<\/script>/, VERSION_2), 'version'],
    ['a block without a version', html => html.replace('{"v":1,', '{'), 'version'],
    ["a block whose version is its prototype's", html => html.replace('{"v":1,', '{"__proto__":{"v":1},'), 'version'],
    ['a block that is no JSON', html => html.replace('{"v":1,', '{"v":1,,'), 'block'],
    ['a block that is a list', html => html.replace(/<script.*<\/script>/, '<script type="application/json">[{"v":1,"messages":[]}]</script>'), 'block'],
    ['a block whose messages are no list', html => html.replace('"messages":[', '"messages":{"0":').replace(/\],"computed"/, '},"computed"'), 'block'],
    ['a frame without a block', html => html.replace(/<script.*<\/script>/, ''), 'block'],
    ['a block of another type', html => html.replace('<script type="application/json">', '<script type="text/plain">'), 'block'],
    ['a block that is not a child of the frame', html => html.replace(/(<script.*<\/script>)(<\/section>)/, '$2$1'), 'block'],
  ];
  for (const [name, edit, refusal] of cases) test(name, async ({ page }) => {
    await arrive(page, edit(await write(page, [[ORDERS]], { block: { shows: { step: 1 } } })), { body: BETWEEN });
    const over = await takeOver(page);
    // Nothing but the one attribute is written, nothing of the block is read, and the engine has no surface.
    expect(over).toEqual({ first: dom({ attributes: 1 }), served: [{ surfaceId: 's', refusal }], nodes: over.kept, kept: over.kept, errors: [] });
    expect(await standing(page)).toEqual(['above', 's inert', 'below']);
    await page.getByRole('button', { name: 'Send' }).click({ force: true });
    expect(await page.evaluate(() => [taken.view('s') === undefined, taken.processor.surfaceIds(), taken.actions.length, taken.codes()])).toEqual([true, [], 0, []]);
  });

  test('an inert surface is drawn in its place when the paint that was asked for arrives', async ({ page }) => {
    await arrive(page, (await write(page, [[ORDERS]])).replace(/<script.*<\/script>/, VERSION_2), { body: BETWEEN });
    await takeOver(page);
    const seen = await page.evaluate(paint => {
      const served = document.querySelector('section')!;
      taken.send(paint);
      const frame = document.querySelector('section')!;
      frame.querySelector('button')!.click();
      return { same: frame === served, gone: !served.isConnected, drawn: taken.view('s')?.element === frame, inert: frame.inert, actions: taken.actions.map(({ name }) => name), sections: document.querySelectorAll('section').length };
    }, ORDERS);
    expect(seen).toEqual({ same: false, gone: true, drawn: true, inert: false, actions: ['go'], sections: 1 });
    expect(await standing(page)).toEqual(['above', 's', 'below']);
  });
});

test('a block of more than 1,048,576 bytes is not read', async ({ page }) => {
  const html = await write(page, [[ORDERS]]);
  const block = /<script type="application\/json">(.*)<\/script>/.exec(html)![1]!;
  const padded = (bytes: number, fill = ' '): string => {
    const room = bytes - Buffer.byteLength(block) - '"pad":"",'.length;
    return html.replace('{"v":1,', () => `{"v":1,"pad":"${fill.repeat(Math.floor(room / Buffer.byteLength(fill)))}${' '.repeat(room % Buffer.byteLength(fill))}",`);
  };
  const size = (text: string): number => Buffer.byteLength(/<script type="application\/json">(.*)<\/script>/.exec(text)![1]!);
  // At the cap it is read, and the surface is taken over.
  expect(size(padded(1_048_576))).toBe(1_048_576);
  await arrive(page, padded(1_048_576));
  expect(await takeOver(page)).toMatchObject({ first: dom(), served: [{ surfaceId: 's' }] });
  // One byte more: in letters of one byte, and in letters of two, which are half as many characters.
  for (const fill of [' ', 'é']) {
    const html = padded(1_048_577, fill);
    expect([size(html), fill === ' ' || /<script type="application\/json">(.*)<\/script>/.exec(html)![1]!.length < 600_000]).toEqual([1_048_577, true]);
    await arrive(page, html);
    const over = await takeOver(page);
    expect(over).toMatchObject({ first: dom({ attributes: 1 }), served: [{ surfaceId: 's', refusal: 'block' }], kept: over.nodes });
    expect(await page.evaluate(() => [document.querySelector('section')!.inert, taken.processor.surfaceIds()])).toEqual([true, []]);
  }
});

test.describe('a paint that the engine does not take', () => {
  test('a paint that the engine refused still names the state it was drawn from', async ({ page }) => {
    // A catalog that the page was not built with.
    const messages = [{ version: '1.0', createSurface: { ...(ORDERS.createSurface as object), catalogId: 'https://example.com/catalogs/newer/v2/catalog.json' } }];
    await arrive(page, await write(page, [[ORDERS]], { block: { messages, messageId: 'a2ui-surface-s', shows: { step: 1 } } }), { body: BETWEEN });
    const over = await takeOver(page, {}, {}, true);
    // No paint for the bridge: the next request asks for a full one.
    expect(over).toEqual({ first: dom({ attributes: 1 }), served: [{ surfaceId: 's', refusal: 'messages', shows: { step: 1 } }], nodes: over.kept, kept: over.kept, errors: [] });
    expect(await standing(page)).toEqual(['above', 's inert', 'below']);
    expect(await page.evaluate(() => [taken.view('s') === undefined, taken.processor.surfaceIds(), taken.reports.map(({ code }) => code)])).toEqual([true, [], ['CATALOG_NOT_FOUND']]);
  });

  test("events that arrived before the page took over win: the live surface stands in the frame's place", async ({ page }) => {
    await arrive(page, await write(page, [[ORDERS]], { block: { messageId: 'a2ui-surface-s', shows: { step: 1 } } }), { body: BETWEEN });
    const seen = await page.evaluate(live => {
      const served = document.querySelector('section')!;
      globalThis.taken = rig.take(undefined, undefined, undefined, processor => processor.processMessages([live]));
      return { served: taken.served.map(({ paint, ...rest }) => ({ ...rest, paint: paint?.messageId })), gone: !served.isConnected, drawn: taken.view('s')?.element === document.querySelector('section') };
    }, paint({ components: [{ id: 'root', component: 'Text', text: 'From the stream' }] }));
    expect(seen).toEqual({ served: [{ surfaceId: 's', refusal: 'messages', shows: { step: 1 }, paint: undefined }], gone: true, drawn: true });
    expect(await standing(page)).toEqual(['above', 's', 'below']);
    expect(await shown(page)).toBe('From the stream');
  });

  test('a block that brings a second surface draws it as a stream does, and takes over its own', async ({ page }) => {
    const messages = [ORDERS, paint({ components: [{ id: 'root', component: 'Text', text: 'Uninvited' }] }, 'other')];
    await arrive(page, await write(page, [[ORDERS]], { block: { messages } }), { body: BETWEEN });
    const over = await takeOver(page);
    expect(over.served).toEqual([{ surfaceId: 's' }]);
    expect(over.kept).toBe(over.nodes);
    // At the end, where a surface from a stream goes.
    expect(await standing(page)).toEqual(['above', 's', 'below', 'other']);
  });

  test('a paint with a key of the prototype in its data pollutes nothing', async ({ page }) => {
    const html = (await write(page, [[ORDERS]])).replace('"dataModel":{', '"dataModel":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},');
    await arrive(page, html);
    const over = await takeOver(page);
    expect(await page.evaluate(() => [({} as { polluted?: boolean }).polluted, Object.keys(Object.prototype)])).toEqual([undefined, []]);
    // The engine judges it as it judges a stream.
    expect(over.served).toEqual([{ surfaceId: 's', refusal: 'messages' }]);
    expect(await page.evaluate(() => [taken.processor.surfaceIds(), document.querySelector('section')!.inert])).toEqual([[], true]);
  });
});

test('an empty text takes no room before the page takes over and after it, and is written like any other', async ({ page }) => {
  const components = [
    { id: 'root', component: 'Column', children: ['nothing', 'late', 'field'] }, { id: 'nothing', component: 'Text', text: at('/nothing') },
    { id: 'late', component: 'Text', text: { '@call': 'formatNumber', args: { value: 1234 } } }, { id: 'field', component: 'TextField', label: 'Name', value: at('/name') },
  ];
  // As `forma-a2ui` writes it: nothing stands between the two marks.
  await arrive(page, (await write(page, [[paint({ components, dataModel: { name: '' } })]])).replaceAll('\u200b', ''));
  const empty = (): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.a2ui-surface-content :is(span, p):empty')].map(each => each.dataset.a2uiId ?? each.className));
  const notes = ['a2ui-error', 'a2ui-hint', 'a2ui-hint'];
  expect(await empty()).toEqual(['nothing', 'late', ...notes]);
  const over = await takeOver(page);
  // One is written: the late one.
  expect(over).toMatchObject({ first: { removed: 0, moved: 0, texts: 1 }, served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  expect(await empty()).toEqual(['nothing', ...notes]);
  const words = async (text: string): Promise<unknown> => page.evaluate(([text, message]) => {
    taken.send(message);
    return [document.querySelector('[data-a2ui-id=nothing]')!.textContent === text, taken.kept(), rig.errors.length];
  }, [text, { version: '1.0', updateDataModel: { surfaceId: 's', path: '/nothing', value: text } }] as const);
  for (const text of ['Something', '', '\u200b', 'Again', '']) expect(await words(text), JSON.stringify(text)).toEqual([true, over.nodes, 0]);
  expect(await empty()).toEqual(['nothing', ...notes]);
});

test('an address that a server left out is written when the page has taken over, and one that the page does not allow never is', async ({ page, problems }) => {
  const address = { dots: '/shop/../hills.png', dot: './hills.png', encoded: `${HERE}/%2e/hills.png`, letters: '/h\u00fcgel.png', signs: '/hills[1].png', host: 'https://page.test./hills.png', plain: '/hills.png?a=[1]#top', away: 'https://elsewhere.example/hills.png', script: 'javascript:alert(1)' };
  const ids = Object.keys(address);
  const components = [{ id: 'root', component: 'Column', children: ids }, ...ids.map(id => ({ id, component: 'Image', url: at(`/${id}`) }))];
  const html = await write(page, [[paint({ components, dataModel: address })]]);
  const sources = (): Promise<Record<string, string | null>> => page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('main img')].map(image => [image.dataset.a2uiId!, image.getAttribute('src')])));
  await arrive(page, html);
  const none = Object.fromEntries(ids.map(id => [id, null]));
  expect(await sources()).toEqual({ ...none, plain: address.plain });
  const over = await takeOver(page);
  expect(over).toMatchObject({ served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  // Another host than the page's own, with the dot at its end.
  expect(await sources()).toEqual({ ...address, host: null, away: null, script: null });
  // The policy of this page lets no picture in, so each that was asked for is said.
  expect(problems.splice(0).filter(problem => !/hills|h%C3%BCgel/.test(problem))).toEqual([]);
});

test.describe('the page draws with other settings than the server', () => {
  test('the same media origins in another order are no refusal', async ({ page }) => {
    await arrive(page, await write(page, [[ORDERS]], { mediaOrigins: [CDN, HERE], timeZone: 'UTC' }));
    const over = await takeOver(page, { mediaOrigins: [HERE, CDN, HERE] }, { timeZone: 'UTC' });
    expect(over).toMatchObject({ first: dom(), served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  });

  // A page that names no time zone takes the server's, and one that only the page names is no difference (FORMA-639).
  for (const [name, drawing, more] of [['a time zone where the page has none', { timeZone: 'UTC' }, {}], ['no time zone where the page has one', {}, { timeZone: 'UTC' }]] as const) test(`${name} is no refusal: every node is kept`, async ({ page }) => {
    await arrive(page, await write(page, [[ORDERS]], drawing));
    const over = await takeOver(page, {}, more);
    expect(over).toMatchObject({ first: dom(), served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  });

  const others: [name: string, drawing: object, more: object, options: object][] = [
    ['another language', { locale: 'de' }, {}, {}],
    ['another time zone', { timeZone: 'Europe/Vienna' }, { timeZone: 'UTC' }, {}],
    ['another list of media origins', { mediaOrigins: [HERE, CDN] }, {}, { mediaOrigins: [HERE] }],
    ['a media origin where the page has only its own', { mediaOrigins: [CDN] }, {}, {}],
    ['settings that are no texts', { block: { locale: 7, mediaOrigins: 'https://page.test' } }, {}, {}],
  ];
  for (const [name, drawing, more, options] of others) test(`${name}: the page's own drawing stands in the frame's place at once`, async ({ page }) => {
    await arrive(page, await write(page, [[ORDERS]], { ...drawing, block: { messageId: 'a2ui-surface-s', shows: { step: 1 }, ...(drawing as { block?: object }).block } }), { body: BETWEEN });
    const seen = await page.evaluate(([options, more]) => {
      const served = document.querySelector('section')!;
      globalThis.taken = rig.take(undefined, options, more);
      // In the same task: nothing is painted in between.
      const frame = document.querySelector('section')!;
      return { served: taken.served.map(({ paint, ...rest }) => ({ ...rest, paint: paint?.messageId })), gone: !served.isConnected, drawn: taken.view('s')?.element === frame, sections: document.querySelectorAll('section').length, errors: [...rig.errors] };
    }, [options, more] as const);
    expect(seen).toEqual({ served: [{ surfaceId: 's', refusal: 'settings', shows: { step: 1 }, paint: 'a2ui-surface-s' }], gone: true, drawn: true, sections: 1, errors: [] });
    expect(await standing(page)).toEqual(['above', 's', 'below']);
    expect(await shown(page)).toBe('OrdersMilk2Eggs <large> & "free"NoteSend');
  });

  test('another label is written, and nothing else: one text and one attribute', async ({ page }) => {
    await arrive(page, await write(page, [[ORDERS]], { label: 'Server\'s word' }));
    const over = await takeOver(page, { label: 'Orders desk' });
    expect(over).toMatchObject({ first: dom({ attributes: 1, created: 1, removed: 1 }), served: [{ surfaceId: 's' }], kept: over.nodes - 1 });
    expect(await page.evaluate(() => [document.querySelector('section')!.getAttribute('aria-label'), document.querySelector('.a2ui-surface-label')!.textContent, taken.left()])).toEqual(['Orders desk', 'Orders desk', ['#text Server\'s word']]);
  });

  test('two surfaces have the labels that both sides say for each, and where the server had one for all the page writes its own', async ({ page }) => {
    const screen = (id: string): object => paint({ components: [{ id: 'root', component: 'Text', text: `Surface ${id}` }] }, id);
    const take = (): Promise<unknown> => page.evaluate(() => {
      globalThis.taken = rig.take(undefined, { label: 'Assistant', labelOf: id => (id === 'plan' ? 'Your plan' : undefined) });
      return { first: taken.first, served: taken.served, errors: rig.errors };
    });
    const served = [{ surfaceId: 'orders' }, { surfaceId: 'plan' }];
    const areTwoRegions = async (): Promise<void> => {
      await expect(page.getByRole('region')).toHaveCount(2);
      for (const [name, text] of [['Assistant', 'Surface orders'], ['Your plan', 'Surface plan']]) await expect(page.getByRole('region', { name, exact: true })).toHaveText(new RegExp(`^${name}${text}`));
    };
    const [orders, plan, same] = [await write(page, [[screen('orders')]]), await write(page, [[screen('plan')]], { label: 'Your plan' }), await write(page, [[screen('plan')]])];
    await arrive(page, orders + plan);
    await areTwoRegions();
    expect(await take()).toEqual({ first: dom(), served, errors: [] });
    await areTwoRegions();
    // The nodes of a server that does not know the label are taken over all the same.
    await arrive(page, orders + same);
    await expect(page.getByRole('region', { name: 'Assistant', exact: true })).toHaveCount(2);
    expect(await take()).toEqual({ first: dom({ attributes: 1, created: 1, removed: 1 }), served, errors: [] });
    await areTwoRegions();
  });
});

test('a late function is computed when the page has taken over', async ({ page }) => {
  const number = (value: unknown): object => ({ '@call': 'formatNumber', args: { value, decimals: 1 } });
  const figures = (catalogId: string, surfaceId: string): object => paint({
    dataModel: { amount: 1234.5, name: 'Ada', age: '' },
    components: [
      { id: 'root', component: 'Column', children: ['plain', 'hello', 'sum', 'both', 'age'] },
      { id: 'plain', component: 'Text', text: at('/name') },
      { id: 'hello', component: 'Text', text: { '@call': 'formatString', args: { value: 'Hello, ${/name}' } } },
      { id: 'sum', component: 'Text', text: number(at('/amount')) },
      // A call and its arguments are one binding: the whole of it waits.
      { id: 'both', component: 'Text', text: { '@call': 'formatString', args: { value: 'Total ${formatNumber(value: ${/amount}, decimals: 1)}' } } },
      { id: 'age', component: 'TextField', label: 'Age', value: at('/age'), '@checks': [
        { condition: { '@call': 'required', args: { value: at('/age') } }, message: 'Needed' },
        { condition: { '@call': 'regex', args: { value: number(at('/amount')), pattern: '^0' } }, message: 'Not nothing' },
      ] },
    ],
  }, surfaceId, catalogId);
  // Under an application's own catalog id every function is the application's, and waits.
  await arrive(page, await write(page, [[figures(BASIC, 's')], [figures(OWN, 'own')]]));
  const texts = (): Promise<unknown> => page.evaluate(() => [...document.querySelectorAll('section')].map(frame => [...frame.querySelectorAll('.a2ui-text, .a2ui-notes > p')].map(({ textContent }) => textContent!.replaceAll('\u200b', ''))));
  // What the rule of the empty field says is there where the server has its function (DEFINITION.md section 8).
  expect(await texts()).toEqual([['Ada', 'Hello, Ada', '', '', '', '', 'Needed'], ['Ada', '', '', '', '', '', '']]);
  const over = await takeOver(page);
  expect(over).toMatchObject({ served: [{ surfaceId: 's' }, { surfaceId: 'own' }], kept: over.nodes, errors: [] });
  // One write for each binding that waited, and no other: the two figures, and under the other id the greeting too.
  // There the sentence of the field waits as well, and under the first it is the one that stands there.
  expect(over.first).toEqual(dom({ texts: 2 + 3 + 1 }));
  const full = ['Ada', 'Hello, Ada', '1,234.5', 'Total 1,234.5', '', '', 'Needed'];
  expect(await texts()).toEqual([full, full]);
  expect(await page.evaluate(() => taken.codes())).toEqual([]);
  // From here on nothing waits.
  expect(await page.evaluate(() => { taken.send(rig.messages.data('/amount', 2)); return taken.count(); })).toEqual(dom({ texts: 2 }));
});

for (const from of ['ref', 'effect'] as const) test(`a call from the ${from} of an island elsewhere draws a refused surface as elements`, async ({ page, problems }) => {
  await arrive(page, behind(await write(page, [[ORDERS]])), { body: '<main>{surfaces}</main><aside><p>An island</p></aside>' });
  const seen = await page.evaluate(from => {
    const { core } = rig;
    core.createRoot(() => core.hydrateIsland(() => {
      const call = (): void => { globalThis.taken = rig.take(); };
      if (from === 'effect') core.createEffect(call);
      return core.h('p', from === 'ref' ? { ref: call } : null, 'An island');
    }, document.querySelector('aside')!));
    taken.send(rig.messages.data('/title', 'Orders today'));
    document.querySelector('button')!.click();
    return { refusals: taken.served.map(({ refusal }) => refusal), elements: document.querySelectorAll('main [data-a2ui-id]').length, actions: taken.actions.map(({ name }) => name), island: document.querySelector('aside')!.textContent };
  }, from);
  expect(refusedBy(problems)).toEqual(['FORMA_E_HYDRATE_VALUE']);
  expect(seen).toEqual({ refusals: ['html'], elements: 13, actions: ['go'], island: 'An island' });
  expect(await shown(page)).toBe('Orders todayMilk2Eggs <large> & "free"NoteSend');
});

test('an island on the host element is refused and the served surface is still there to take over', async ({ page, problems }) => {
  await arrive(page, await write(page, [[ORDERS]]), { body: '<div id="around"><main>{surfaces}</main></div>' });
  const called = await page.evaluate(() => {
    const { core } = rig;
    let called = false;
    // Its component would have to describe the frame, which it cannot.
    core.createRoot(() => core.hydrateIsland(() => core.h('main', { ref: () => { called = true; } }), document.querySelector('#around')!));
    return called;
  });
  expect(called).toBe(false);
  expect(refusedBy(problems)).toEqual(['FORMA_E_HYDRATE_STRUCTURE']);
  // Core wrote nothing, so the page's entry can still take the surface over.
  const over = await takeOver(page);
  expect(over).toMatchObject({ first: dom(), served: [{ surfaceId: 's' }], kept: over.nodes });
});

test('of two frames with one surface id the first is kept and the second is removed', async ({ page }) => {
  const second = paint({ components: [{ id: 'root', component: 'Text', text: 'A second one' }] });
  await arrive(page, await write(page, [[ORDERS], [second]]), { body: BETWEEN });
  const over = await takeOver(page);
  expect(over.served).toEqual([{ surfaceId: 's' }, { surfaceId: 's', refusal: 'repeated' }]);
  expect(await standing(page)).toEqual(['above', 's', 'below']);
  expect(await shown(page)).toBe('OrdersMilk2Eggs <large> & "free"NoteSend');
  expect(over.first).toMatchObject({ created: 0, moved: 0, texts: 0, attributes: 0 });
  expect(await page.evaluate(() => [taken.view('s')?.element === document.querySelector('section'), taken.processor.surfaceIds(), taken.codes()])).toEqual([true, ['s'], []]);
  // Also when the first one was refused: the ids and `view` can stand for one only.
  await arrive(page, await write(page, [[ORDERS], [second]], { block: { v: 2 } }), { body: BETWEEN });
  expect((await takeOver(page)).served).toEqual([{ surfaceId: 's', refusal: 'version' }, { surfaceId: 's', refusal: 'repeated' }]);
  expect(await standing(page)).toEqual(['above', 's inert', 'below']);
});

test('a host function finds each frame under the element it gives', async ({ page }) => {
  const [a, b, c] = await Promise.all(['a', 'b', 'c'].map(id => write(page, [[paint({ components: [{ id: 'root', component: 'Text', text: `Surface ${id}` }] }, id)]])));
  // The frame of `c` stands under the element of another surface, and nested frames are nobody's.
  await arrive(page, '', { body: `<main><div id="left">${a}</div><div id="right">${b}${c}<div>${a}</div></div></main>` });
  const seen = await page.evaluate(paint => {
    const [left, right] = [document.querySelector('#left')!, document.querySelector('#right')!];
    const misplaced = right.querySelectorAll('section')[1]!;
    const count = rig.counter(document.body);
    globalThis.taken = rig.take(id => ({ a: left, b: right, c: left })[id]);
    const first = count();
    const steps: unknown[] = [taken.served, first, [taken.view('a')?.element === left.firstElementChild, taken.view('b')?.element === right.firstElementChild, taken.view('c') === undefined], [misplaced.isConnected, misplaced.inert]];
    // The surface of the misplaced frame arrives: it is drawn where the application says, and the frame is not its place.
    taken.send(paint);
    steps.push([...left.children].map(child => (child as HTMLElement).dataset.a2uiSurface), [...right.querySelectorAll('section')].map(frame => frame.dataset.a2uiSurface), misplaced.isConnected);
    return steps;
  }, paint({ components: [{ id: 'root', component: 'Text', text: 'Surface c' }] }, 'c'));
  expect(seen).toEqual([[{ surfaceId: 'a' }, { surfaceId: 'b' }], dom(), [true, true, true], [true, false], ['a', 'c'], ['b', 'c', 'a'], true]);
});

test('a page under a policy that lets no element have a style attribute, with Trusted Types: the nodes are taken over, and the page sets the styles itself', async ({ page, problems }) => {
  await arrive(page, await write(page, [[ORDERS]]), { policy: POLICY });
  // The browser refused the two style attributes of the server: on the content box, and for the weight of the title.
  expect(problems.splice(0).map(problem => /style-src|Applying inline style/.test(problem))).toEqual([true, true]);
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[style]')].map(({ style }) => style.length))).toEqual([0, 0]);
  const over = await takeOver(page);
  expect(over).toMatchObject({ served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  expect(over.first).toMatchObject({ created: 0, removed: 0, moved: 0, texts: 0 });
  expect(await page.evaluate(() => {
    const { contain, overflow } = getComputedStyle(document.querySelector('.a2ui-surface-content')!);
    return [contain, overflow, getComputedStyle(document.querySelector('[data-a2ui-id=title]')!).flexGrow, rig.violations];
  })).toEqual(['layout', 'clip', '2', []]);
  expect(problems).toEqual([]);
});

test('names in the block that are no names, or name nothing, make no difference: the surface is taken over, and so is the one after it', async ({ page }) => {
  const sum = { '@call': 'formatString', args: { value: 'Total ${/amount}' } };
  const figures = (surfaceId: string): object => paint({ dataModel: { amount: 7, note: '' }, components: [
    { id: 'root', component: 'Column', children: ['sum', 'note'] }, { id: 'sum', component: 'Text', text: sum }, { id: 'note', component: 'TextField', label: `Note ${surfaceId}`, value: at('/note') },
  ] }, surfaceId);
  const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`;
  const names = `[{"toString":1,"valueOf":1},${deep},null,7,["formatNumber"],"noSuchFunction","__proto__","formatString"]`;
  const [first, second] = [await write(page, [[figures('s')]], { block: { computed: ['HERE'] } }), await write(page, [[figures('other')]])];
  // The server worked the sentence out, so its name in the list has to be read among the rest.
  const html = first.replace('["HERE"]', () => names).replace(/(data-a2ui-id="sum"[^>]*><!--f:t0-->)\u200b/, '$1Total 7');
  expect(html).toContain('Total 7<!--');
  await arrive(page, html + second, { script: false });
  await page.getByLabel('Note s').fill('typed');
  await start(page);
  const over = await takeOver(page);
  expect(over).toMatchObject({ first: { created: 0, removed: 0, texts: 0 }, served: [{ surfaceId: 's' }, { surfaceId: 'other' }], kept: over.nodes, errors: [] });
  expect(await page.evaluate(() => [document.querySelector('input')!.value, taken.processor.surface('s')!.dataModel.get('/note')])).toEqual(['typed', 'typed']);
  // One that is no list is as an empty one: the page works everything out itself.
  await arrive(page, await write(page, [[figures('s')]], { block: { computed: { length: 1, 0: 'formatString' } } }));
  expect(await takeOver(page)).toMatchObject({ first: dom({ texts: 1 }), served: [{ surfaceId: 's' }], errors: [] });
});

test('a component without a view is an empty box in the first HTML, and one element is put in its place when the page has taken over', async ({ page }) => {
  const report = paint({ components: [{ id: 'root', component: 'Card', child: 'trend' }, { id: 'trend', component: 'Trend', points: [1, 2, 3], tone: 'good' }] }, 's', REPORTS);
  const html = await write(page, [[report]]);
  expect(html).toContain('<div class="a2ui-card" data-a2ui-id="root" data-forma-key="Card:root"><!--f:l0--><div hidden="" data-a2ui-id="trend" data-forma-key="~Trend:trend"></div><!--/f:l0--></div>');
  await arrive(page, html);
  const over = await takeOver(page);
  expect(over).toMatchObject({ first: dom({ created: 1, removed: 1 }), served: [{ surfaceId: 's' }], kept: over.nodes - 1, errors: [] });
  expect(await page.evaluate(() => [taken.left(), document.querySelector('.a2ui-card')!.innerHTML.replace(/<!--.*?-->/g, ''), taken.codes()])).toEqual([['<div hidden data-a2ui-id data-forma-key>'], '<canvas data-a2ui-id="trend"></canvas>', []]);
});

test('what stands in for a component that is not there is asked for when the page has taken over, and not before', async ({ page }) => {
  const column = paint({ components: [
    { id: 'root', component: 'Column', children: ['a', 'late', 'odd'], '@metadata': { extensions: { dev_getforma_placeholder: { version: 1, lines: { late: 3 } } } } },
    { id: 'a', component: 'Text', text: 'A' }, { id: 'odd', component: 'NotOfThisCatalog' },
  ] }, 's', OWN);
  const html = await write(page, [[column]]);
  // A server draws neither: only what is there.
  expect(html.match(/data-a2ui-id="\w+"/g)).toEqual(['data-a2ui-id="root"', 'data-a2ui-id="a"']);
  for (const own of [false, true]) {
    await arrive(page, html);
    const seen = await page.evaluate(own => {
      const asked: string[] = [];
      const stand = ({ componentId }: { componentId: string }): Element => { asked.push(componentId); return document.createElement('i'); };
      globalThis.taken = rig.take(undefined, own ? { fallbacks: { pending: stand, error: stand } } : {});
      const column = document.querySelector('.a2ui-column')!;
      return { first: taken.first, kept: taken.kept() === taken.nodes, asked, stands: [...column.children].map(({ localName, className }) => localName + (className && `.${className}`)), served: taken.served, errors: [...rig.errors] };
    }, own);
    expect(seen).toEqual(own
      ? { first: dom({ created: 2 }), kept: true, asked: ['late', 'odd'], stands: ['span.a2ui-text', 'i', 'i'], served: [{ surfaceId: 's' }], errors: [] }
      // The room that the agent asked to be kept for what has not arrived.
      : { first: dom({ created: 1 }), kept: true, asked: [], stands: ['span.a2ui-text', 'div.a2ui-placeholder'], served: [{ surfaceId: 's' }], errors: [] });
  }
});

test('a page that takes over tells a screen reader nothing of what stood there, and of what comes later as of anything new', async ({ page }) => {
  const live = { '@accessibility': { live: 'polite' } };
  const news = paint({
    dataModel: { amount: 7 },
    components: [
      { id: 'root', component: 'Column', children: ['said', 'sum', 'when'] },
      { id: 'said', component: 'Text', text: 'It is done.', ...live },
      // What waits for the page is written when it takes over, into a region that is live.
      { id: 'sum', component: 'Text', text: { '@call': 'formatNumber', args: { value: at('/amount'), decimals: 2 } }, ...live },
      { id: 'when', component: 'DateTimeInput', label: 'When', value: '2026-03-01', enableDate: true },
    ],
  });
  // And a component that the page makes when it takes over, because a server has no view of it.
  const chart = paint({ components: [{ id: 'root', component: 'Card', child: 'trend' }, { id: 'trend', component: 'Trend', points: [1, 2, 3], tone: 'good' }] }, 'chart', REPORTS);
  await arrive(page, await write(page, [[news], [chart]]));
  const over = await takeOver(page);
  expect(over).toMatchObject({ served: [{ surfaceId: 's' }, { surfaceId: 'chart' }], kept: over.nodes - 1, errors: [] });
  expect(over.first).toMatchObject({ created: 1, removed: 1 });
  expect(over.first.texts + over.first.attributes).toBeGreaterThan(1);
  const heard = (): Promise<unknown> => page.evaluate(() => [document.querySelector('.a2ui-surface-news')?.textContent ?? null, [...document.querySelectorAll('[aria-live]')].map(region => region.getAttribute('aria-live')).filter(how => how === 'off').length]);
  // No region is held back for what the takeover wrote, and when the page would speak of something new, it says nothing.
  await page.waitForTimeout(300);
  expect(await heard()).toEqual([null, 0]);
  await page.waitForTimeout(1_100);
  expect(await heard()).toEqual([null, 0]);
  expect(await shown(page)).toContain('7.00');
  await page.evaluate(() => taken.send(rig.messages.components([{ id: 'root', component: 'Column', children: ['said', 'sum', 'when', 'more'] }, { id: 'more', component: 'Button', child: 'word', action: { event: { name: 'more' } } }, { id: 'word', component: 'Text', text: 'More' }])));
  await expect(page.locator('.a2ui-surface-news')).toHaveText('Assistant: new content');
});

test('a dialog of a page that took over opens over the frame that the server wrote, with its label in sight, and closes again', async ({ page }) => {
  const modal = paint({ components: [
    { id: 'root', component: 'Column', children: ['before', 'modal'] }, { id: 'before', component: 'Text', text: 'Before' },
    { id: 'modal', component: 'Modal', trigger: 'open', content: 'body' },
    { id: 'open', component: 'Button', child: 'label', action: { event: { name: 'open' } } }, { id: 'label', component: 'Text', text: 'Open' }, { id: 'body', component: 'Text', text: 'All of it' },
  ] });
  await arrive(page, await write(page, [[modal]]));
  const over = await takeOver(page);
  expect(over).toMatchObject({ first: dom(), served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  const steps = await page.evaluate(async () => {
    const content = document.querySelector<HTMLElement>('.a2ui-surface-content')!;
    const label = document.querySelector<HTMLElement>('.a2ui-surface-label')!;
    const steps: unknown[] = [];
    for (let round = 0; round < 2; round += 1) {
      content.querySelector<HTMLElement>('[data-a2ui-id=open]')!.click();
      const dialog = content.querySelector('dialog')!;
      steps.push([content.lastElementChild!.className, content.lastElementChild!.contains(dialog), dialog.open, dialog.textContent, content.querySelectorAll(':scope > [inert]').length, document.activeElement === dialog, label.style.position]);
      dialog.querySelector('button')!.click();
      await new Promise(done => dialog.addEventListener('close', () => setTimeout(done)));
      steps.push([content.querySelector('.a2ui-surface-layer'), dialog.isConnected, dialog.open, content.querySelectorAll('[inert]').length, label.style.position, document.activeElement?.getAttribute('data-a2ui-id')]);
    }
    return { steps, kept: taken.kept() === taken.nodes, actions: taken.actions.length, errors: [...rig.errors] };
  });
  // Closed, nothing of it is left and nothing is inert. Each press on the trigger also ran its action.
  const [open, closed] = [['a2ui-surface-layer', true, true, 'CloseAll of it', 1, true, 'sticky'], [null, false, false, 0, '', 'open']];
  expect(steps).toEqual({ steps: [open, closed, open, closed], kept: true, actions: 2, errors: [] });
});

test('a full paint of a surface that was taken over stands where the frame stood, and the person is in the same field', async ({ page }) => {
  await arrive(page, await write(page, [[ORDERS]]), { body: BETWEEN, script: false });
  // Already there when the script arrives, and nothing that they do later says so again.
  await page.getByLabel('Note').click();
  await page.keyboard.type('bread');
  await page.keyboard.press('ArrowLeft');
  await start(page);
  await takeOver(page);
  const seen = await page.evaluate(paint => {
    const served = document.querySelector('section')!;
    // As the bridge paints what it does not keep: the surface is deleted and made again in one message.
    taken.send(rig.messages.remove(), { ...paint, createSurface: { ...(paint.createSurface as object), dataModel: { title: 'Orders', orders: [], note: 'bread' } } });
    return new Promise(resolve => queueMicrotask(() => {
      const input = document.querySelector<HTMLInputElement>('input')!;
      resolve({ gone: !served.isConnected, drawn: taken.view('s')?.element === document.querySelector('section'), focused: document.activeElement === input, caret: input.selectionStart, value: input.value });
    }));
  }, ORDERS);
  expect(seen).toEqual({ gone: true, drawn: true, focused: true, caret: 4, value: 'bread' });
  expect(await standing(page)).toEqual(['above', 's', 'below']);
  // Deleted for good, and made again in a later turn: it is drawn as any new surface is, and the server's frame is not asked again.
  const again = await page.evaluate(async paint => {
    taken.send(rig.messages.remove());
    await new Promise(resolve => setTimeout(resolve));
    const none = document.querySelectorAll('section').length;
    taken.send(paint);
    return { none, drawn: taken.view('s')?.element === document.querySelector('section'), errors: [...rig.errors] };
  }, ORDERS);
  expect(again).toEqual({ none: 0, drawn: true, errors: [] });
  expect(await standing(page)).toEqual(['above', 'below', 's']);
});

test('where a person was before the scripts load is known afterwards: the field that they are in and how far each box is scrolled', async ({ page }) => {
  const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`).join('\n');
  const rows = Array.from({ length: 60 }, (_, index) => ({ name: `Row ${index}` }));
  const form = (dataModel: object): Record<string, unknown> => paint({ dataModel: { rows, ...dataModel }, components: [
    { id: 'root', component: 'Column', children: ['list', 'story', 'other', 'calls'] }, { id: 'calls', component: 'Calls' }, { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: at('name') },
    { id: 'story', component: 'TextField', label: 'Story', variant: 'longText', value: at('/story') }, { id: 'other', component: 'TextField', label: 'Other', variant: 'longText', value: at('/other') },
  ] }, 's', OWN);
  await arrive(page, await write(page, [[form({ story: 'Once', other: lines })]]), { script: false });
  const style = (): Promise<void> => page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.a2ui-list, textarea { display: block; height: 100px; overflow: auto } .a2ui-text { display: block }');
    document.adoptedStyleSheets = [sheet];
  });
  await style();
  await page.getByLabel('Story').fill(lines);
  await page.evaluate(async () => {
    const frames = (): Promise<unknown> => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    document.querySelector('textarea')!.setSelectionRange(3, 5);
    // Firefox brings the selection into view with the next frame. The person scrolls away from it after that.
    await frames();
    for (const [index, box] of document.querySelectorAll('.a2ui-list, textarea').entries()) box.scrollTop = 150 + index;
    await frames();
  });
  await start(page);
  // A component that the page makes may measure what is around it, while the field has the server's text.
  await page.evaluate(() => { rig.hook.call = () => void document.querySelector('textarea')!.scrollTop; });
  const over = await takeOver(page);
  expect(over).toMatchObject({ served: [{ surfaceId: 's' }], errors: [] });
  const where = (): Promise<unknown> => page.evaluate(async () => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const [story] = document.querySelectorAll('textarea');
    return [document.activeElement === story, story!.selectionStart, story!.selectionEnd, ...[...document.querySelectorAll('.a2ui-list, textarea')].map(({ scrollTop }) => scrollTop)];
  });
  // When a selection is set again, Firefox brings it into view a moment later. Here the caret is far from where the
  // person scrolled to, and they stay there.
  const there = [true, 3, 5, 150, 151, 152];
  expect(await where()).toEqual(there);
  await page.evaluate(paint => {
    globalThis.served = document.querySelector('section')!;
    taken.send(rig.messages.remove(), paint);
  }, form({ story: lines, other: lines }));
  expect(await where()).toEqual(there);
  expect(await page.evaluate(() => served.isConnected)).toBe(false);
  // The agent takes the field away, and brings it back a little later.
  const children = (...children: string[]): Promise<void> => page.evaluate(children => taken.send(rig.messages.components([{ id: 'root', component: 'Column', children }])), children);
  await children('list', 'other');
  await children('list', 'story', 'other');
  expect((await where() as unknown[]).slice(0, 3)).toEqual([true, 3, 5]);
});

test('a surface that asks for an approval is not answered by being taken over, and the question below it stays to be answered', async ({ page }) => {
  const approval = paint({
    dataModel: { reason: '' },
    components: [
      { id: 'root', component: 'Column', children: ['what', 'reason', 'yes', 'no'] }, { id: 'what', component: 'Text', text: 'Send 40 invoices?' },
      { id: 'reason', component: 'TextField', label: 'Reason', value: at('/reason') },
      { id: 'yes', component: 'Button', child: 'yes_word', action: { event: { name: 'approve', context: { reason: at('/reason') } } } }, { id: 'yes_word', component: 'Text', text: 'Approve' },
      { id: 'no', component: 'Button', child: 'no_word', action: { event: { name: 'decline' } } }, { id: 'no_word', component: 'Text', text: 'Decline' },
    ],
  });
  await arrive(page, await write(page, [[approval]]), { script: false });
  // Pressed and typed before the page can hear: the press is lost, and what was typed is kept.
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByLabel('Reason').fill('Checked by Ada');
  await start(page);
  const seen = await page.evaluate(() => {
    const answered: unknown[] = [];
    globalThis.taken = rig.take();
    // What the agent asks is drawn by the page, at the end of the same element.
    const end = rig.renderInterrupts(() => [{ id: 'q1', reason: 'confirmation', message: 'Really all 40?', expired: false }], document.querySelector('main')!, { catalog: rig.basicCatalog, answer: async entries => { answered.push(entries); return undefined; } });
    Object.assign(globalThis, { answered, end });
    return { served: taken.served, actions: taken.actions.length, below: [...document.querySelector('main')!.children].map(({ className }) => className), kept: taken.kept() === taken.nodes };
  });
  expect(seen).toEqual({ served: [{ surfaceId: 's' }], actions: 0, below: ['a2ui-surface', 'a2ui-questions'], kept: true });
  await page.getByRole('button', { name: 'Approve' }).first().click();
  expect(await page.evaluate(() => [taken.actions.map(({ name, context }) => [name, context]), (globalThis as unknown as { answered: unknown[] }).answered.length])).toEqual([[['approve', { reason: 'Checked by Ada' }]], 0]);
});

test('a surface that was taken over counts with those that come later, for what all of them may hold together', async ({ page }) => {
  test.setTimeout(120_000);
  const rows = (surfaceId: string): Record<string, unknown> => paint({ dataModel: { rows: Array.from({ length: 9_998 }, () => 0) }, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Text', text: 'x' }] }, surfaceId);
  await arrive(page, await write(page, [[rows('s')]]));
  const over = await takeOver(page);
  expect(over).toMatchObject({ first: dom(), served: [{ surfaceId: 's' }], kept: over.nodes, errors: [] });
  const seen = await page.evaluate(async sent => {
    taken.send(...sent);
    await new Promise(resolve => setTimeout(resolve));
    const frames = [...document.querySelectorAll('.a2ui-surface')];
    return [frames.map(frame => frame.querySelectorAll('.a2ui-text').length), frames.map(frame => frame.querySelector('.a2ui-surface-notice')?.textContent ?? ''), [...new Set(taken.reports.map(({ code, message }) => `${code} ${message.replace(/^Surface "\w+" /, '')}`))]];
  }, ['one', 'two', 'three'].map(rows));
  // Three are whole, the one that arrived drawn among them, and of the fourth there is room for two rows.
  expect(seen).toEqual([
    [9_998, 9_998, 9_998, 2], ['', '', '', 'Part of this could not be shown.'],
    ['RECURSION_LIMIT_EXCEEDED and those beside it have more than 30000 components. What does not fit is left out.'],
  ]);
});

test('when something in a tree that was taken over fails later, core lets go of the whole tree, and the surface is mounted again in its place', async ({ page, problems }) => {
  await arrive(page, await write(page, [[ORDERS]]), { body: BETWEEN });
  const over = await takeOver(page);
  expect(over).toMatchObject({ first: dom(), served: [{ surfaceId: 's' }] });
  const seen = await page.evaluate(async () => {
    const served = document.querySelector('section')!;
    const { core } = rig;
    // A marker that a script of the page took away: the next write through it is refused, and core ends the tree.
    served.querySelector('[data-a2ui-id=title]')!.firstChild!.remove();
    taken.send(rig.messages.data('/title', 'Orders today'));
    const dead = [served.isConnected, taken.view('s')?.element === served];
    await null;
    const frame = document.querySelector('section')!;
    taken.send(rig.messages.data('/note', 'kept'));
    frame.querySelector('button')!.click();
    void core;
    return { dead, gone: !served.isConnected, drawn: taken.view('s')?.element === frame, actions: taken.actions.map(({ context }) => context), sections: document.querySelectorAll('section').length };
  });
  expect(refusedBy(problems)).toEqual(['FORMA_E_HYDRATE_STRUCTURE']);
  expect(seen).toEqual({ dead: [true, true], gone: true, drawn: true, actions: [{ note: 'kept' }], sections: 1 });
  expect(await standing(page)).toEqual(['above', 's', 'below']);
  expect(await shown(page)).toBe('Orders todayMilk2Eggs <large> & "free"NoteSend');
});

test('dispose takes away what was taken over, what was mounted since and what was left inert, and the processor keeps its surfaces', async ({ page }) => {
  const other = paint({ components: [{ id: 'root', component: 'Text', text: 'Later' }] }, 'later');
  const html = await write(page, [[ORDERS], [paint({ components: [{ id: 'root', component: 'Text', text: 'Unread' }] }, 'unread')]]);
  await arrive(page, html.replace(/"v":1,(?=[^<]*"surfaceId":"unread")/, '"v":3,'), { body: BETWEEN });
  expect((await takeOver(page)).served).toEqual([{ surfaceId: 's' }, { surfaceId: 'unread', refusal: 'version' }]);
  const seen = await page.evaluate(other => {
    taken.send(other);
    const before = [...document.querySelector('main')!.children].map(child => (child as HTMLElement).dataset.a2uiSurface ?? child.id);
    taken.dispose();
    taken.dispose();
    taken.send(rig.messages.data('/title', 'After'));
    return { before, after: [...document.querySelector('main')!.children].map(child => child.id), surfaces: taken.processor.surfaceIds(), subscriptions: taken.processor.activeSubscriptions(), errors: [...rig.errors] };
  }, other);
  expect(seen).toEqual({ before: ['above', 's', 'unread', 'below', 'later'], after: ['above', 'below'], surfaces: ['s', 'later'], subscriptions: 0, errors: [] });
});
