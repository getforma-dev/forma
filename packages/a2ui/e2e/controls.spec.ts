// What a person does to a control, and what an agent sends meanwhile. The controls are declared, generated and drawn as
// an application's are (tests/fixtures/controls).
import type { Page } from '@playwright/test';
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
import { chromeSession, pressAndStay } from './support/engine.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']>; var gone: WeakRef<Element>[] }

type Body = Record<string, unknown>;
const at = (path: string): Body => ({ '@path': path });
const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });
const dom = (counts: Partial<Counts> = {}): Counts => ({ created: 0, removed: 0, moved: 0, texts: 0, attributes: 0, ...counts });

/** Draws the controls, and leaves the stage for the steps of the test. */
const draw = (page: Page, components: Body[], dataModel: Body = {}, options: { mediaOrigins?: string[] } = {}): Promise<void> =>
  page.evaluate(([body, options]) => { globalThis.stage = rig.draw({ catalogId: rig.controls.id, ...body }, options); }, [{ components, dataModel }, options] as const);
const data = (page: Page, path: string, value: unknown): Promise<void> => page.evaluate(([path, value]) => globalThis.stage.send(rig.messages.data(path, value)), [path, value] as const);
const send = (page: Page, ...components: Body[]): Promise<void> => page.evaluate(components => globalThis.stage.send(rig.messages.components(components)), components);
/** The data, and that the page shows what the renderer holds. */
const model = (page: Page): Promise<unknown> => page.evaluate(() => { rig.describeView(globalThis.stage.view); return globalThis.stage.surface.dataModel.get('/'); });
/** Something to press. By a script, the press leaves the focus where it is, as one on a touch screen does. */
const GO = { id: 'go', component: 'Button', child: 'word', action: { event: { name: 'go' } } };
const press = (page: Page): Promise<void> => page.evaluate(() => globalThis.stage.find('[data-a2ui-id=go]').click());
const reports = (page: Page): Promise<string[]> => page.evaluate(() => globalThis.stage.codes());
const field = (page: Page): Promise<unknown> => page.evaluate(() => { const { value, selectionStart } = document.activeElement as HTMLInputElement; return [value, selectionStart]; });

test('a progress and a meter of a view show a value that changes: core writes the attribute, and the browser draws by it', async ({ page }) => {
  const read = await page.evaluate(() => {
    const { h, createSignal, createRoot } = rig.core;
    const [raised, setRaised] = createSignal(25);
    const [bar, gauge] = createRoot(() => [
      h('progress', { max: '100', value: () => raised() }) as HTMLProgressElement,
      h('meter', { min: 0, max: 200, low: 50, high: 150, optimum: 100, value: () => raised() }) as HTMLMeterElement,
    ]);
    document.body.append(bar!, gauge!);
    const now = (): unknown[] => [bar!.value, bar!.position, bar!.getAttribute('value'), gauge!.value, gauge!.getAttribute('value')];
    const first = now();
    setRaised(80);
    return [first, now(), [gauge!.min, gauge!.max, gauge!.low, gauge!.high, gauge!.optimum]];
  });
  // The element has no value of its own beside the attribute, as a field has: what a server wrote and what the page writes are one.
  expect(read).toEqual([[25, 0.25, '25', 25, '25'], [80, 0.8, '80', 80, '80'], [0, 200, 50, 150, 100]]);
});

test.describe('two-way binding', () => {
  const FORM = [
    { id: 'root', component: 'Column', children: ['name', 'shown', 'list'] }, { id: 'name', component: 'Entry', label: 'Name', value: at('/form/name') }, text('shown', at('/form/name')),
    { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Entry', label: 'Row', value: at('n') },
  ];

  test('typing writes the path at once, also one that is not there and one in a row, and whoever reads it follows', async ({ page }) => {
    await draw(page, FORM, { rows: [{ n: 'a' }, { n: 'b' }] });
    expect(await model(page)).toEqual({ rows: [{ n: 'a' }, { n: 'b' }] });
    await page.getByLabel('Name').pressSequentially('Ada');
    await expect(page.locator('.a2ui-text')).toHaveText('Ada');
    await expect(page.locator('output').first()).toHaveText('3');
    await page.getByLabel('Row').nth(1).fill('two');
    expect(await model(page)).toEqual({ form: { name: 'Ada' }, rows: [{ n: 'a' }, { n: 'two' }] });
    expect(await reports(page)).toEqual([]);
  });

  test('nothing but a person writes: not the first drawing, not a value that comes in, and not a component that has left', async ({ page }) => {
    const sent = { form: { name: 7 }, rows: [{ n: ['x'] }, { n: null }] };
    await draw(page, FORM, sent);
    await data(page, '/form/name', { a: 1 });
    await data(page, '/rows/1/n', true);
    expect(await model(page)).toEqual({ form: { name: { a: 1 } }, rows: [{ n: ['x'] }, { n: true }] });
    const gone = await page.evaluate(() => {
      const { stage } = globalThis;
      const input = stage.findAll('input')[2] as HTMLInputElement;
      stage.send(rig.messages.data('/rows', [{ n: 'left' }]));
      input.value = 'late';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return stage.surface.dataModel.get('/rows');
    });
    expect(gone).toEqual([{ n: 'left' }]);
  });

  test('a setting with a fixed value, with a call or left out is not written, and the text stays with the person', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Column', children: ['fixed', 'call'] }, { id: 'fixed', component: 'Entry', label: 'Fixed', value: 'as sent' }, { id: 'call', component: 'Entry', label: 'Call', value: { '@call': 'formatString', args: { value: '${/a}!' } } }], { a: 'x' });
    await page.getByLabel('Fixed').fill('typed');
    await page.getByLabel('Call').fill('typed too');
    expect(await model(page)).toEqual({ a: 'x' });
    // The one who types is not told otherwise, and what is sent later is shown when they have left.
    await expect(page.getByLabel('Fixed')).toHaveValue('typed');
    await data(page, '/a', 'y');
    await expect(page.getByLabel('Call')).toHaveValue('typed too');
    await page.getByLabel('Fixed').focus();
    await expect(page.getByLabel('Call')).toHaveValue('y!');
    expect(await reports(page)).toEqual([]);
  });

  test('a path that cannot be written is reported once, and what was typed stays', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Entry', label: 'L', value: at('/word/inside') }], { word: 'text' });
    await page.getByLabel('L').pressSequentially('abc');
    await expect(page.getByLabel('L')).toHaveValue('abc');
    expect([await model(page), await reports(page)]).toEqual([{ word: 'text' }, ['DATA_ERROR root']]);
  });
});

test.describe('a field that a person is typing in', () => {
  const FIELDS = [{ id: 'root', component: 'Column', children: ['one', 'two', 'copy'] }, { id: 'one', component: 'Entry', label: 'One', value: at('/one') }, { id: 'two', component: 'Entry', label: 'Two', value: at('/two') }, text('copy', at('/one'))];
  const start = async (page: Page): Promise<void> => {
    await draw(page, FIELDS, { one: 'word', two: 'other' });
    await page.getByLabel('One').click();
    await page.evaluate(() => (document.activeElement as HTMLInputElement).setSelectionRange(2, 2));
    await page.keyboard.type('X');
  };

  test('keeps its text and its caret while updates arrive, and what they typed is in the data when they leave', async ({ page }) => {
    await start(page);
    await data(page, '/one', 'from the agent');
    expect(await field(page)).toEqual(['woXrd', 3]);
    // Everything else follows at once, also in the same component.
    await expect(page.locator('.a2ui-text')).toHaveText('from the agent');
    await send(page, { ...FIELDS[1]!, label: 'First' });
    await expect(page.locator('label').first()).toHaveText('First');
    await page.keyboard.type('Y');
    expect([await field(page), await model(page)]).toEqual([['woXYrd', 4], { one: 'woXYrd', two: 'other' }]);
    await data(page, '/one', 'later');
    await data(page, '/one', 'last');
    expect(await field(page)).toEqual(['woXYrd', 4]);
    await page.getByLabel('Two').click();
    await expect(page.getByLabel('First')).toHaveValue('woXYrd');
    await expect(page.locator('.a2ui-text')).toHaveText('woXYrd');
    expect(await model(page)).toEqual({ one: 'woXYrd', two: 'other' });
    // And it listens again, also after a second round.
    await data(page, '/one', 'again');
    await expect(page.getByLabel('First')).toHaveValue('again');
    await page.getByLabel('First').fill('mine');
    await data(page, '/one', 'theirs');
    await expect(page.getByLabel('First')).toHaveValue('mine');
    await page.getByLabel('Two').click();
    await expect(page.getByLabel('First')).toHaveValue('mine');
    // They have left with it, so it is data like any other.
    await data(page, '/one', 'theirs');
    await expect(page.getByLabel('First')).toHaveValue('theirs');
    expect(await model(page)).toEqual({ one: 'theirs', two: 'other' });
  });

  test('shows an update at once before the first key, and when a script writes and nobody types', async ({ page }) => {
    await draw(page, FIELDS, { one: 'word', two: 'other' });
    await page.getByLabel('One').click();
    await data(page, '/one', 'before the first key');
    await expect(page.getByLabel('One')).toHaveValue('before the first key');
    await page.evaluate(() => {
      const other = globalThis.stage.findAll('input')[1] as HTMLInputElement;
      other.value = 'filled in';
      other.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await model(page)).toEqual({ one: 'before the first key', two: 'filled in' });
    await data(page, '/two', 'and changed');
    await expect(page.getByLabel('Two')).toHaveValue('and changed');
  });

  test('is still theirs when its row moves and when the window loses the focus, and no longer when it is gone', async ({ page }) => {
    await start(page);
    for (const children of [['two', 'one', 'copy'], ['copy', 'two', 'one'], ['one', 'two', 'copy']]) {
      await data(page, '/one', children.join());
      await send(page, { id: 'root', component: 'Column', children });
      expect(await field(page)).toEqual(['woXrd', 3]);
    }
    // The value and the move in one message.
    await page.evaluate(() => globalThis.stage.send(rig.messages.data('/one', 'with a move'), rig.messages.components([{ id: 'root', component: 'Column', children: ['copy', 'one', 'two'] }]), rig.messages.data('/one', 'one,two,copy')));
    expect(await field(page)).toEqual(['woXrd', 3]);
    await page.evaluate(() => { document.activeElement!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(await field(page)).toEqual(['woXrd', 3]);
    // The same instance shows it in another element, and the one that was typed in is gone.
    await page.evaluate(() => globalThis.stage.find('input').remove());
    await page.getByLabel('Two').focus();
    expect(await page.evaluate(() => globalThis.stage.findAll('output')[0]!.textContent)).toBe(String('woXrd'.length));
    expect(await model(page)).toEqual({ one: 'woXrd', two: 'other' });
  });

  test('keeps a word that an input method is still composing', async ({ page }) => {
    await start(page);
    const session = await chromeSession(page);
    await session.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
    await data(page, '/one', 'from the agent');
    await session.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
    await data(page, '/one', 'and again');
    await session.send('Input.insertText', { text: '日本' });
    expect([await field(page), await model(page)]).toEqual([['woX日本rd', 5], { one: 'woX日本rd', two: 'other' }]);
  });

  test('takes a number as it is typed, one character after the other', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Column', children: ['n', 'out'] }, { id: 'n', component: 'Amount', label: 'N', value: at('/n') }, text('out', at('/n'))], { n: 2 });
    const input = page.getByRole('textbox', { name: 'N' });
    await input.fill('');
    expect(await model(page)).toEqual({});
    for (const [key, shows, value] of [['-', '-', undefined], ['0', '-0', -0], ['1', '-01', -1], ['.', '-01.', -1], ['0', '-01.0', -1], ['5', '-01.05', -1.05], ['e', '-01.05e', -1.05], ['2', '-01.05e2', -105]] as const) {
      await page.keyboard.type(key);
      await expect(input).toHaveValue(shows);
      expect(await model(page)).toEqual(value === undefined ? {} : { n: value });
    }
    await expect(page.locator('.a2ui-text')).toHaveText('-105');
    await data(page, '/n', 3);
    await expect(input).toHaveValue('-01.05e2');
    await input.blur();
    await expect(input).toHaveValue('-105');
    expect(await model(page)).toEqual({ n: -105 });
  });

  for (const type of ['text', 'number']) test(`shows what the data holds once they leave, also when that is the number from before they typed: type="${type}"`, async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Column', children: ['n', 'other', 'go'] }, { id: 'n', component: 'Amount', label: 'N', value: at('/n') }, { id: 'other', component: 'Entry', label: 'Other', value: at('/other') }, GO, text('word', 'Go')], { n: 2 });
    const input = page.locator('.amount input');
    await input.evaluate((element, type) => { (element as HTMLInputElement).type = type; }, type);
    const shown = async (): Promise<unknown> => [await input.inputValue(), await page.locator('.amount output').textContent(), await model(page)];
    // The person clears it and presses, and the agent puts the same number back.
    await input.fill('');
    await press(page);
    await data(page, '/n', 2);
    expect(await input.inputValue()).toBe('');
    await page.getByLabel('Other').click();
    expect(await shown()).toEqual(['2', '2', { n: 2 }]);
    // 1 on the way to 1e3, which the agent answers with 1.
    await input.fill('1');
    await input.press('End');
    await page.keyboard.type('e3');
    expect(await model(page)).toEqual({ n: 1000 });
    await press(page);
    await data(page, '/n', 1);
    expect(await input.inputValue()).toBe('1e3');
    await page.getByLabel('Other').click();
    expect(await shown()).toEqual(['1', '1', { n: 1 }]);
    // What is no number is not in the data, so it does not stay in the field either.
    await data(page, '/n', null);
    await input.click();
    await page.keyboard.type('-');
    await page.getByLabel('Other').click();
    expect([await shown(), await input.evaluate(element => (element as HTMLInputElement).validity.badInput)]).toEqual([['', '', {}], false]);
    expect(await reports(page)).toEqual([]);
  });

  for (const mediaOrigins of [undefined, ['https://cdn.example']]) test(`keeps the text that a handler or the page makes less of, and shows what was written when they leave: media from ${mediaOrigins ?? 'the page itself'}`, async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Reference', name: at('/name'), link: at('/link'), named: at('/named') }], { name: 'ab' }, { ...(mediaOrigins && { mediaOrigins }) });
    const [name, link] = [page.getByLabel('Name'), page.getByLabel('Link')];
    await name.click();
    await page.evaluate(() => (document.activeElement as HTMLInputElement).setSelectionRange(0, 0));
    const session = await chromeSession(page);
    await session.send('Input.imeSetComposition', { text: ' に', selectionStart: 2, selectionEnd: 2 });
    await session.send('Input.imeSetComposition', { text: ' にほ', selectionStart: 3, selectionEnd: 3 });
    await session.send('Input.insertText', { text: ' 日本' });
    expect([await field(page), await model(page)]).toEqual([[' 日本ab', 3], { name: '日本ab', named: true }]);
    await link.click();
    await expect(name).toHaveValue('日本ab');
    // Only blanks more, so what is written is what was there.
    await name.fill(' 日本ab ');
    await expect(name).toHaveValue(' 日本ab ');
    await link.click();
    await expect(name).toHaveValue('日本ab');
    // Each step on the way to an address that the page allows: some are none, and those are absent for the view.
    await page.keyboard.type('https://page.test/a');
    await expect(link).toHaveValue('https://page.test/a');
    await link.fill('https://evil.example/');
    await expect(link).toHaveValue('https://evil.example/');
    await name.click();
    await expect(link).toHaveValue('');
    // A yes or no is never the text of a field, and follows at once.
    await name.fill(' ');
    await expect(name).toHaveValue(' ');
    await expect(page.locator('.reference')).not.toHaveAttribute('data-named');
    expect(await model(page)).toEqual({ name: '', named: false, link: 'https://evil.example/' });
  });

  for (const typed of ['1.5', '1.50']) test(`leaves the rest of the view alone when they leave, so what they press or go to next is still there: ${typed}`, async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Amount', label: 'N', value: at('/n') }], { n: 1 });
    const [input, clear] = [page.getByRole('textbox', { name: 'N' }), page.getByRole('button', { name: 'Clear' })];
    const button = await clear.elementHandle();
    await input.fill(typed);
    await page.keyboard.press('Tab');
    expect(await button!.evaluate(element => element === document.activeElement)).toBe(true);
    await expect(input).toHaveValue('1.5');
    await input.fill(typed);
    await clear.click();
    expect(await model(page)).toEqual({});
    await expect(input).toHaveValue('');
    await expect(clear).toHaveCount(0);
  });

  test('shows at once what the component itself writes while they are in it, also when the data held that before', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Amount', label: 'N', value: at('/n') }]);
    const input = page.getByRole('textbox', { name: 'N' });
    await input.click();
    for (const typed of ['7', '-', '1.50']) {
      await page.keyboard.type(typed);
      await expect(input).toHaveValue(typed);
      await page.keyboard.press('Enter');
      expect([await field(page), await model(page)]).toEqual([['', 0], {}]);
    }
    // From a part of the component that does not take the focus, where the view had nothing before either.
    await page.keyboard.type('-');
    await page.evaluate(() => {
      const output = globalThis.stage.find('output');
      output.dataset.key = 'clear';
      output.click();
    });
    expect([await field(page), await model(page)]).toEqual([['', 0], {}]);
    // They are still typing, so what an agent sends waits.
    await page.keyboard.type('2.');
    await data(page, '/n', 9);
    await expect(input).toHaveValue('2.');
    await input.blur();
    await expect(input).toHaveValue('2');
    expect(await model(page)).toEqual({ n: 2 });
    // What the component wrote itself is no words of theirs, so there the agent has the last one.
    await input.fill('3');
    await input.press('Enter');
    await data(page, '/n', 9);
    await input.blur();
    await expect(input).toHaveValue('9');
  });

  test('keeps what is typed when the component itself writes another setting that the same field wrote', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Reference', name: at('/name'), named: at('/named') }], { name: 'old' });
    const name = page.getByLabel('Name');
    await name.fill('');
    await page.keyboard.insertText('a pasted line\n');
    await page.keyboard.press('Escape');
    expect([await name.inputValue(), await model(page)]).toEqual(['a pasted line\n', { name: 'a pasted line', named: false }]);
    await expect(page.locator('.reference')).not.toHaveAttribute('data-named');
    await page.keyboard.type('!');
    expect([await name.inputValue(), await model(page)]).toEqual(['a pasted line\n!', { name: 'a pasted line\n!', named: true }]);
    // And key by key, also when nothing of it is in the data yet.
    await name.fill('');
    for (const typed of [' ', 'hello ', 'world']) {
      await page.keyboard.type(typed);
      await page.keyboard.press('Escape');
    }
    expect([await name.inputValue(), await model(page)]).toEqual([' hello world', { name: 'hello world', named: false }]);
  });

  test('keeps what is typed when the other setting is a text and the view had nothing for either', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Reference', name: at('/name'), copy: at('/copy') }], {});
    const name = page.getByLabel('Name');
    await name.click();
    await page.keyboard.insertText('a pasted line ');
    await page.keyboard.press('Escape');
    expect([await name.inputValue(), await model(page)]).toEqual(['a pasted line ', { name: 'a pasted line', copy: '' }]);
    await page.keyboard.type('!');
    expect([await name.inputValue(), await model(page)]).toEqual(['a pasted line !', { name: 'a pasted line !', copy: 'a pasted line !' }]);
  });

  test('holds only its own cell in a list, so the agent can change the others meanwhile', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'cell' } }, { id: 'cell', component: 'Entry', label: 'Cell', value: at('text') }], { rows: [{ text: 'one', note: 'kept' }, { text: 'two' }] });
    await page.getByLabel('Cell').first().click();
    await page.keyboard.type('X');
    await data(page, '/rows/1/text', 'from the agent');
    await page.keyboard.type('Y');
    await expect(page.getByLabel('Cell').nth(1)).toHaveValue('from the agent');
    expect(await model(page)).toEqual({ rows: [{ text: 'oneXY', note: 'kept' }, { text: 'from the agent' }] });
  });

  test('has the later of two things that a person did to the same data without leaving it', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Column', children: ['n', 'level'] }, { id: 'n', component: 'Amount', label: 'N', value: at('/n') }, { id: 'level', component: 'Level', label: 'L', value: at('/n') }], { n: 1 });
    const input = page.getByRole('textbox', { name: 'N' });
    await input.fill('20');
    // On a touch screen a slider moves and the focus stays in the field.
    await page.evaluate(() => {
      const slider = globalThis.stage.find('.level input') as HTMLInputElement;
      slider.value = '70';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await model(page)).toEqual({ n: 70 });
    await input.blur();
    await expect(input).toHaveValue('70');
    expect(await model(page)).toEqual({ n: 70 });
  });

  test('gives way to what a function of the page writes in its place, and keeps its words where one writes elsewhere', async ({ page }) => {
    const put = (path: string, value: unknown): Body => ({ ...GO, action: { functionCall: { '@call': 'put', args: { path, value } } } });
    for (const [path, value, one, two] of [['/one', '', '', 'other'], ['/one', 'filled in', 'filled in', 'other'], ['/two', 'filled in', 'mine', 'filled in']] as const) {
      await draw(page, [{ id: 'root', component: 'Column', children: ['one', 'two', 'go'] }, FIELDS[1]!, FIELDS[2]!, put(path, value), text('word', 'Go')], { one: 'word', two: 'other' });
      await page.getByLabel('One').fill('mine');
      await data(page, '/one', 'theirs');
      await press(page);
      await page.getByLabel('Two').click();
      await expect(page.getByLabel('One'), `${path} = ${value}`).toHaveValue(one);
      expect(await model(page)).toEqual({ one, two });
      await page.evaluate(() => { globalThis.stage.view.dispose(); globalThis.stage.host.remove(); });
    }
  });

  test('takes its words along when its row moves, and leaves them where they were when the agent binds it to something else', async ({ page }) => {
    const LIST = [{ id: 'root', component: 'Column', children: { path: '/rows', componentId: 'cell' }, '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } }, { id: 'cell', component: 'Entry', label: at('id'), value: at('text') }];
    await draw(page, LIST, { rows: [{ id: 'a', text: '' }, { id: 'b', text: '' }] });
    await page.getByLabel('b').click();
    await page.keyboard.type('mine');
    await data(page, '/rows', [{ id: 'b', text: 'theirs' }, { id: 'new', text: '' }, { id: 'a', text: '' }]);
    await page.getByLabel('new').click();
    await expect(page.getByLabel('b')).toHaveValue('mine');
    expect(await model(page)).toEqual({ rows: [{ id: 'b', text: 'mine' }, { id: 'new', text: '' }, { id: 'a', text: '' }] });

    await start(page);
    await send(page, { ...FIELDS[1]!, value: at('/other') });
    await data(page, '/other', 'something else');
    await page.getByLabel('Two').click();
    await expect(page.getByLabel('One')).toHaveValue('something else');
    expect(await model(page)).toEqual({ one: 'woXrd', two: 'other', other: 'something else' });
  });

  test('says once that its words have no place any more', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Column', children: ['in', 'two', 'go'] }, { id: 'in', component: 'Entry', label: 'In', value: at('/form/name') }, FIELDS[2]!, GO, text('word', 'Go')], { form: {} });
    await page.getByLabel('In').fill('mine');
    await data(page, '/form', 'closed');
    await press(page);
    await page.getByLabel('Two').click();
    expect([await model(page), await reports(page)]).toEqual([{ form: 'closed' }, ['DATA_ERROR in']]);
  });

  test('leaves nothing behind when its component goes while it is typed in', async ({ page }) => {
    await start(page);
    await data(page, '/one', 'waits');
    await send(page, { id: 'root', component: 'Column', children: ['two'] });
    expect(await page.evaluate(() => globalThis.stage.processor.activeSubscriptions())).toBe(1);
    await page.getByLabel('Two').fill('x');
    expect(await model(page)).toEqual({ one: 'waits', two: 'x' });
    await page.evaluate(() => globalThis.stage.view.dispose());
    expect(await page.evaluate(() => globalThis.stage.processor.activeSubscriptions())).toBe(0);
  });
});

test.describe('a slider', () => {
  const level = (more: Body = {}): Body => ({ id: 'root', component: 'Level', label: 'L', value: at('/v'), ...more });
  const shown = async (page: Page): Promise<unknown> => [await page.getByLabel('L').inputValue(), await page.locator('output').textContent()];

  test('follows the data also while it has the focus, because nobody types in it', async ({ page }) => {
    await draw(page, [level({ steps: 100 })], { v: 40 });
    await pressAndStay(page.getByLabel('L'));
    // Where a press in the middle puts it hangs on how wide the browser draws the handle: on a wide one it moves nothing.
    const pressed = Number(await page.getByLabel('L').inputValue());
    expect([40, 49, 50]).toContain(pressed);
    await page.keyboard.press('ArrowRight');
    expect([await shown(page), await model(page)]).toEqual([[String(pressed + 1), String(pressed + 1)], { v: pressed + 1 }]);
    await data(page, '/v', 90);
    expect(await shown(page)).toEqual(['90', '90']);
    await page.keyboard.press('ArrowLeft');
    expect(await model(page)).toEqual({ v: 89 });
  });

  test('is where the data says when its range or its steps change after the value', async ({ page }) => {
    await draw(page, [level({ steps: 100 })], { v: 150 });
    expect(await shown(page)).toEqual(['100', '150']);
    await send(page, level({ max: 200, steps: 200 }));
    expect(await shown(page)).toEqual(['150', '150']);
    // The value and the range in one turn, the value first.
    await page.evaluate(root => globalThis.stage.send(rig.messages.data('/v', 350), rig.messages.components([root])), level({ max: 400, steps: 400 }));
    expect(await shown(page)).toEqual(['350', '350']);
    await page.getByLabel('L').focus();
    await page.keyboard.press('ArrowRight');
    expect(await model(page)).toEqual({ v: 351 });
    await send(page, level({ min: 390, max: 400 }));
    expect(await shown(page)).toEqual(['390', '351']);
    await send(page, level({ max: 400 }));
    expect(await shown(page)).toEqual(['351', '351']);
    // Steps of 100 have no 351, and then there are none.
    await send(page, level({ max: 400, steps: 4 }));
    expect(await shown(page)).toEqual(['400', '351']);
    await send(page, level({ max: 400 }));
    expect([await shown(page), await model(page)]).toEqual([['351', '351'], { v: 351 }]);
  });
});

test('checks follow what is typed, and an error is shown beside the field', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Entry', label: 'Mail', value: at('/mail'), '@checks': [
    { condition: { '@call': 'required', args: { value: at('/mail') } }, message: 'Enter an address.' }, { condition: { '@call': 'email', args: { value: at('/mail') } }, message: 'That is no address.' }, { condition: at('/note') }] }],
  { mail: '', note: { valid: false, severity: 'warning', message: 'We write once a week.' } });
  const [input, alert, hint] = [page.getByLabel('Mail'), page.locator('[role=alert]'), page.locator('.hint')];
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(alert).toHaveText('Enter an address.');
  await input.pressSequentially('ada@');
  await expect(alert).toHaveText('That is no address.');
  await input.pressSequentially('example.com');
  await expect(alert).toHaveText('');
  await expect(input).not.toHaveAttribute('aria-invalid');
  await expect(hint).toHaveText('We write once a week.');
  await expect(input).toBeEnabled();
});

test.describe('children in the rows of a list', () => {
  const PARTS = [
    { id: 'root', component: 'Sections', sections: [{ title: 'A', child: 'a' }, { title: at('/b'), child: 'inner' }, { title: 'C', child: 'c' }] }, text('a', 'in A'), text('c', 'in C'),
    { id: 'inner', component: 'Sections', sections: [{ title: 'B1', child: 'b1' }, { title: 'B2', child: 'a' }, { title: 'B3', child: 'b2' }] }, text('b1', at('/one')), text('b2', 'two'),
  ];
  const shown = (page: Page): Promise<string[]> => page.evaluate(() => { rig.describeView(globalThis.stage.view); return globalThis.stage.findAll('.a2ui-text').map(each => each.textContent!); });
  const live = (page: Page): Promise<number> => page.evaluate(() => globalThis.stage.processor.activeSubscriptions());

  test('only the open part is in the tree, and a press inside a part switches that part alone', async ({ page }) => {
    await draw(page, PARTS, { b: 'B', one: 'one' });
    expect([await shown(page), await live(page)]).toEqual([['in A'], 1]);
    await page.getByRole('button', { name: 'B', exact: true }).click();
    expect([await shown(page), await live(page)]).toEqual([['one'], 2]);
    await page.getByRole('button', { name: 'B3' }).click();
    expect([await shown(page), await live(page)]).toEqual([['two'], 1]);
    await expect(page.getByRole('button', { pressed: true })).toHaveText(['B', 'B3']);
    // A part that was closed starts anew.
    await page.getByRole('button', { name: 'C' }).click();
    await page.getByRole('button', { name: 'B', exact: true }).click();
    expect(await shown(page)).toEqual(['one']);
  });

  test('a child that comes later, another one in its place, and a part that is taken away', async ({ page }) => {
    await draw(page, PARTS.filter(({ id }) => id !== 'c'), { b: 'B', one: 'one' });
    await page.getByRole('button', { name: 'C' }).click();
    expect(await shown(page)).toEqual([]);
    await send(page, text('c', 'in C'));
    expect(await shown(page)).toEqual(['in C']);
    await send(page, { id: 'root', component: 'Sections', sections: [{ title: 'A', child: 'a' }, { title: 'B', child: 'inner' }, { title: 'C', child: 'b2' }] });
    expect(await shown(page)).toEqual(['two']);
    // The state names a part that is no longer there, and counts as its first value.
    await send(page, { id: 'root', component: 'Sections', sections: [{ title: 'A', child: 'a' }] });
    expect([await shown(page), await reports(page)]).toEqual([['in A'], []]);
  });

  test('a row that moves takes its child and its list of children along, and nothing is made again', async ({ page }) => {
    const panel = (id: string): Body => ({ id, title: id, body: `${id}_body`, notes: { path: `/${id}`, componentId: 'note' } });
    await draw(page, [{ id: 'root', component: 'Panels', panels: ['a', 'b', 'c'].map(panel), footer: ['end', 'end'] }, ...['a', 'b', 'c'].map(id => ({ id: `${id}_body`, component: 'Entry', label: id, value: at(`/value/${id}`) })), text('note', at('.')), text('end', 'end')],
      { value: {}, a: ['a1'], b: ['b1', 'b2'], c: [] });
    expect(await shown(page)).toEqual(['a1', 'b1', 'b2', 'end', 'end']);
    await page.getByLabel('b').fill('typed');
    await page.evaluate(() => globalThis.stage.count());
    await send(page, { id: 'root', component: 'Panels', panels: ['c', 'b', 'a'].map(panel), footer: ['end', 'end'] });
    const counts = await page.evaluate(() => globalThis.stage.count());
    expect([counts.created, counts.removed, counts.texts, await shown(page)]).toEqual([0, 0, 0, ['b1', 'b2', 'a1', 'end', 'end']]);
    await expect(page.locator('h2')).toHaveText(['c', 'b', 'a']);
    // Whichever rows core takes out, the focus is where it was.
    expect(await field(page)).toEqual(['typed', 5]);
    await data(page, '/a/1', 'a2');
    await send(page, { id: 'root', component: 'Panels', panels: ['new', 'a', 'b'].map(panel), footer: 'end' as never }, text('new_body', 'new'));
    expect(await reports(page)).toEqual(['VALIDATION_FAILED root']);
    await send(page, { id: 'root', component: 'Panels', panels: ['new', 'a', 'b'].map(panel) }, text('new_body', 'new'));
    expect(await shown(page)).toEqual(['new', 'a1', 'a2', 'b1', 'b2']);
    const ids = await page.evaluate(() => globalThis.stage.findAll('[id]').map(({ id }) => id));
    expect([new Set(ids).size, ids.length]).toEqual([2, 2]);
  });

  test('a row that leaves takes its children along, and nothing on the page remembers them', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Panels', panels: [] }]);
    const seen = await page.evaluate(() => {
      const { stage } = globalThis;
      stage.count.stop();
      globalThis.gone = [];
      for (let round = 0; round < 40; round += 1) {
        stage.send(rig.messages.components([{ id: 'root', component: 'Panels', panels: [{ id: `p${round}`, title: 't', body: 'body' }] }, { id: 'body', component: 'Entry', label: 'L', value: { '@path': '/v' } }]));
        globalThis.gone.push(new WeakRef(stage.find('section section')));
      }
      return [stage.processor.activeSubscriptions(), stage.view.instances()[0]!.positions.size, stage.findAll('section section').length];
    });
    // The one that is there, its label's list of notes, and the footer.
    expect(seen).toEqual([1, 3, 1]);
    const session = await chromeSession(page);
    await session.send('HeapProfiler.collectGarbage');
    expect(await page.evaluate(() => globalThis.gone.filter(each => each.deref()).length)).toBe(1);
  });

  test('the engine knows them: a cycle through a row is refused, and one that never comes is reported', async ({ page }) => {
    const seen = await page.evaluate(([own, sections]) => {
      const { messages } = rig;
      const set = rig.stage();
      const create = (surfaceId: string, child: string) => ({ ...messages.create({ catalogId: rig.controls.id, components: [{ ...own, sections: [{ title: 'A', child }] }] }, surfaceId) });
      set.processor.processMessages([create('one', 'root')], { validationConfig: rig.STRICT_VALIDATION });
      set.processor.processMessages([create('two', 'absent')], { validationConfig: rig.STRICT_VALIDATION });
      return [set.processor.surfaceIds(), set.reports.map(({ code, path, message }) => [code, path, message.includes(sections)])];
    }, [PARTS[0]!, 'sections'] as const);
    expect(seen).toEqual([[], [['RECURSION_LIMIT_EXCEEDED', '/components/0', false], ['INTEGRITY_ERROR', '/components/0/sections/0/child', true]]]);
  });
});

test('rows, and rows inside them, outlive the effect that sent them', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { core, messages, controls } = rig;
    const set = rig.draw({ catalogId: controls.id, dataModel: { lines: [{ id: 'a', amount: 1, steps: [{ text: 'one' }] }] }, components: [{ id: 'root', component: 'Sheet', title: 'T', lines: { '@path': '/lines' } }] });
    const steps: Record<string, unknown>[] = [messages.data('/lines/0/steps/1', { text: 'two' }), messages.data('/lines/1', { id: 'b', amount: 2, steps: [{ text: 'three' }] }), messages.data('/other', 1)];
    const [step, setStep] = core.createSignal(-1);
    core.createRoot(() => core.createEffect(() => { const next = steps[step()]; if (next) set.send(next); }));
    steps.forEach((_, index) => setStep(index));
    set.send(messages.data('/lines/0/steps/1/text', 'TWO'), messages.data('/lines/1/steps/0/text', 'THREE'), messages.data('/lines/1/amount', 3), messages.data('/lines/1/steps/1', { text: 'four' }));
    return [set.findAll('ul > li').map(each => each.textContent), set.findAll('ol > li > span').map(each => each.textContent), rig.errors];
  });
  expect(seen).toEqual([['one', 'TWO', 'THREE', 'four'], ['1', '3'], []]);
});

test('a dialog says that it closed only to the component it is in', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Popup', title: 'Outer', content: 'inner' }, { id: 'inner', component: 'Popup', title: 'Inner', content: 'end' }, text('end', 'end')]);
  await page.getByRole('button', { name: 'Outer' }).click();
  await page.getByRole('button', { name: 'Inner' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(1);
  await page.getByRole('button', { name: 'Inner' }).click();
  await page.locator('dialog').last().getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog')).toHaveCount(1);
  await page.evaluate(() => { globalThis.gone = [new WeakRef(document.querySelector('dialog')!)]; });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog')).toHaveCount(0);
  await model(page);
  // What it held has left the page, and nothing remembers it. A key pressed since then lets the browser forget it too.
  await page.keyboard.press('Tab');
  const session = await chromeSession(page);
  await expect.poll(async () => {
    await session.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => globalThis.gone.filter(each => each.deref()).length);
  }).toBe(0);
});

test('a picture is loaded only from where the page allows, and nothing else is asked for', async ({ page, problems }) => {
  await draw(page, [{ id: 'root', component: 'Photo', source: at('/v'), words: 'W', others: at('/others') }], { v: '/a.png', others: [{ id: '1', source: 'https://evil.example/?d=1' }, { id: '2', source: '//evil.example/b.png' }, { id: '3', source: 'c.png' }] });
  const sources = (): Promise<unknown> => page.evaluate(() => globalThis.stage.findAll('img').map(each => each.getAttribute('src')));
  expect(await sources()).toEqual(['/a.png', null, null, 'c.png']);
  await data(page, '/v', 'https://evil.example/?d=2');
  await data(page, '/others/0/source', 'd.png');
  expect(await sources()).toEqual([null, 'd.png', null, 'c.png']);
  // The policy of this page allows no picture at all, so the browser names each one that it was asked for.
  // The sentence is the browser's own, and each has the address in it.
  await expect.poll(() => problems.map(each => /https:\/\/page\.test\/\w\.png/.exec(each)?.[0])).toEqual(['a', 'c', 'd'].map(name => `https://page.test/${name}.png`));
  problems.length = 0;
});

test('what only the page can work out waits until the page has taken over what the server drew', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { adopt, controls, counter, draw, serve } = rig;
    const set = draw({ catalogId: controls.id, dataModel: { v: 'four' }, components: [{ id: 'root', component: 'Entry', label: 'L', value: { '@path': '/v' } }] });
    const shown = (): unknown => [set.host.querySelector('output')!.textContent, set.host.querySelector('input')!.value];
    const fresh = shown();
    const served = serve(set.view, () => undefined);
    served.querySelector('output')!.childNodes[1]!.textContent = '0';
    // The page's own copy has ids of its own.
    for (const each of served.querySelectorAll('[id], [for]')) for (const name of ['id', 'for']) if (each.hasAttribute(name)) each.setAttribute(name, each.getAttribute(name)!.replace('a2ui-s', 'adopted'));
    set.view.dispose();
    set.host.append(served);
    const count = counter(set.host);
    const adopted = adopt(set.surface, served);
    const steps = [fresh, count(), shown()];
    adopted.done();
    steps.push(count(), shown());
    const input = served.querySelector('input')!;
    input.value = 'five!';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    steps.push(shown(), set.surface.dataModel.get('/v'));
    return [steps, rig.errors];
  });
  expect(seen).toEqual([[['4', 'four'], dom(), ['0', 'four'], dom({ texts: 1 }), ['4', 'four'], ['5', 'five!'], 'five!'], []]);
});

test('the example of the documentation draws: a press on a row writes, marks the row and tells the agent', async ({ page }) => {
  await page.evaluate(() => {
    const row = (id: string, total: unknown, change?: object): object => ({ id, label: id.toUpperCase(), total, ...change && { change } });
    globalThis.stage = rig.draw({ catalogId: rig.figures.id, dataModel: { rows: [row('a', 1, { percent: 5, direction: 'up' }), row('b', '2'), row('c', 'none')], chosen: 'a' }, components: [
      { id: 'root', component: 'Column', children: ['table', 'periods'] },
      { id: 'table', component: 'SummaryTable', title: 'Sales', rows: { '@path': '/rows' }, selected: { '@path': '/chosen' }, select: { event: { name: 'select_row', context: { row: { '@path': '/chosen' } } } } },
      { id: 'periods', component: 'PeriodPicker', label: 'When', tone: 'good', mode: 'several', chosen: { '@path': '/periods' }, periods: [{ name: 'May', from: '2026-05-01' }, { name: 'June', from: '2026-06-01', to: '2026-06-30' }], apply: { event: { name: 'compare', context: { periods: { '@path': '/periods' } } } } }] });
  });
  const cells = (): Promise<unknown> => page.evaluate(() => globalThis.stage.findAll('tbody tr').map(row => [...row.children].map(cell => cell.textContent).join('|') + (row.querySelector('[aria-current=true]') ? ' *' : '')));
  expect(await cells()).toEqual(['A|1|5 *', 'B|2|', 'C||']);
  await page.getByRole('button', { name: 'B' }).click();
  expect(await cells()).toEqual(['A|1|5', 'B|2| *', 'C||']);
  await page.getByText('May').click();
  await page.getByText('June').click();
  await page.getByText('May').click();
  await page.getByRole('searchbox').fill('ju');
  await expect(page.locator('.period-picker label:visible')).toHaveCount(1);
  await page.getByRole('button', { name: 'Compare' }).click();
  expect(await page.evaluate(() => globalThis.stage.actions.map(({ name, context, sourceComponentId }) => [name, context, sourceComponentId]))).toEqual([['select_row', { row: 'b' }, 'table'], ['compare', { periods: ['June'] }, 'periods']]);
  expect(await reports(page)).toEqual([]);
});
