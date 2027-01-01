// A person types into a TextField of the Basic Catalog, and an agent sends updates meanwhile.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
import { chromeSession, LINE_END } from './support/engine.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']>; var heard: string[] }

type Body = Record<string, unknown>;
const at = (path: string): Body => ({ '@path': path });
const field = (more: Body = {}): Body => ({ id: 'one', component: 'TextField', label: 'One', value: at('/one'), ...more });
const OTHER = { id: 'two', component: 'TextField', label: 'Two', value: at('/two') };

async function draw(page: Page, dataModel: Body, ...components: Body[]): Promise<void> {
  const all = [{ id: 'root', component: 'Column', children: components.map(({ id }) => id).filter(id => id !== 'word') }, ...components];
  await page.evaluate(body => { globalThis.stage = rig.draw({ catalogId: rig.basicCatalog.id, ...body }); }, { components: all, dataModel });
}
/** Something to press. By a script, the press leaves the focus where it is, as one on a touch screen does. */
const ADD = [{ id: 'add', component: 'Button', child: 'word', action: { event: { name: 'add', context: { one: at('/one') } } } }, { id: 'word', component: 'Text', text: 'Add' }] as const;
const press = (page: Page): Promise<void> => page.evaluate(() => globalThis.stage.find('[data-a2ui-id=add]').click());
/** What each action told the agent of the field. */
const sent = (page: Page): Promise<unknown> => page.evaluate(() => globalThis.stage.actions.map(({ context }) => context.one));
const data = (page: Page, path: string, value: unknown): Promise<void> => page.evaluate(([path, value]) => globalThis.stage.send(rig.messages.data(path, value)), [path, value] as const);
const model = (page: Page): Promise<unknown> => page.evaluate(() => { rig.describeView(globalThis.stage.view); return globalThis.stage.surface.dataModel.get('/'); });
const focused = (page: Page): Promise<unknown> => page.evaluate(() => { const { value, selectionStart, selectionEnd } = document.activeElement as HTMLInputElement; return [value, selectionStart, selectionEnd]; });
const select = (page: Page, from: number, to = from): Promise<void> => page.evaluate(([from, to]) => (document.activeElement as HTMLInputElement).setSelectionRange(from, to), [from, to] as const);
/** What each line under the first field says: the two that are read out, and the one that is only seen. */
const lines = (page: Page): Promise<unknown> => page.evaluate(() => [...globalThis.stage.findAll('.a2ui-text-field')[0]!.querySelectorAll('p')].map(({ textContent }) => textContent));
const invalid = (page: Page): Promise<string | null> => page.getByLabel('One').getAttribute('aria-invalid');
/** Keeps what a screen reader is told from here on: each text that comes into a live line. */
const listen = (page: Page): Promise<void> => page.evaluate(() => {
  globalThis.heard = [];
  new MutationObserver(() => {
    const now = globalThis.stage.findAll('[aria-live=polite]').map(({ textContent }) => textContent).join('|');
    if (now !== globalThis.heard.at(-1)) globalThis.heard.push(now);
  }).observe(globalThis.stage.host, { subtree: true, childList: true, characterData: true });
});
const heard = (page: Page): Promise<string[]> => page.evaluate(() => globalThis.heard.map(text => text.replace(/^\|+|\|+$/g, '')).filter(text => text !== ''));

for (const variant of ['shortText', 'longText', 'number', 'obscured']) test.describe(`an update that arrives while a person is in a field: ${variant}`, () => {
  const start = async (page: Page): Promise<void> => {
    await draw(page, { one: '1234', two: '' }, field({ variant }), OTHER);
    await page.getByLabel('One').click();
    await select(page, 2);
  };

  test('in the middle of a word it leaves the text and the caret alone, and their words are in the data when they leave', async ({ page }) => {
    await start(page);
    await page.keyboard.type('5');
    await data(page, '/one', '77');
    expect(await focused(page)).toEqual(['12534', 3, 3]);
    await page.keyboard.type('6');
    expect([await focused(page), await model(page)]).toEqual([['125634', 4, 4], { one: '125634', two: '' }]);
    await data(page, '/one', '88');
    await data(page, '/one', '99');
    expect(await focused(page)).toEqual(['125634', 4, 4]);
    await page.getByLabel('Two').click();
    await expect(page.getByLabel('One')).toHaveValue('125634');
    expect(await model(page)).toEqual({ one: '125634', two: '' });
    // Now nobody is typing in it, so the next one shows at once.
    await data(page, '/one', '100');
    await expect(page.getByLabel('One')).toHaveValue('100');
  });

  // Three ways to press Add: with the mouse, with the keyboard, and without leaving the field.
  const PRESSES = {
    mouse: (page: Page) => page.getByRole('button', { name: 'Add' }).click(),
    keyboard: async (page: Page) => { await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); },
    touch: press,
  };
  for (const [name, pressAdd] of Object.entries(PRESSES)) test(`words typed after the last press win, those that were sent do not, and without any the agent's value stands: ${name}`, async ({ page }) => {
    await draw(page, { one: '', two: '' }, field({ variant }), OTHER, ...ADD);
    const one = page.getByLabel('One');
    await one.click();
    await page.keyboard.type('12');
    await press(page);
    // Typed after the press, and then the agent empties the field with its answer to it.
    await select(page, 0, 2);
    await page.keyboard.type('34');
    await data(page, '/one', '');
    await expect(one).toHaveValue('34');
    await pressAdd(page);
    expect([await sent(page), await model(page)]).toEqual([['12', '34'], { one: '34', two: '' }]);
    // They typed nothing since, so the field is as the agent leaves it.
    await data(page, '/one', '');
    await page.getByLabel('Two').click();
    await expect(one).toHaveValue('');
    expect(await model(page)).toEqual({ one: '', two: '' });
    // Sent, and answered while they are still in the field.
    await one.click();
    await page.keyboard.type('56');
    await press(page);
    await data(page, '/one', '78');
    await page.keyboard.press('Tab');
    await expect(one).toHaveValue('78');
    // In the field, and not a key.
    await one.click();
    await data(page, '/one', '9');
    await page.keyboard.press('Tab');
    await expect(one).toHaveValue('9');
    // Typed, answered, and left with no press at all.
    await one.click();
    await page.keyboard.press(LINE_END);
    await page.keyboard.type('0');
    await data(page, '/one', '');
    await page.keyboard.press('Tab');
    await expect(one).toHaveValue('90');
    expect([await sent(page), await model(page)]).toEqual([['12', '34', '56'], { one: '90', two: '' }]);
  });

  test('after a paste and an undo too, and the undo still knows the way back', async ({ page, browserName }) => {
    await start(page);
    await page.keyboard.insertText('999');
    await data(page, '/one', '77');
    expect(await focused(page)).toEqual(['1299934', 5, 5]);
    await select(page, 1, 4);
    await page.keyboard.press('Backspace');
    await data(page, '/one', '78');
    expect([await focused(page), await model(page)]).toEqual([['1934', 1, 1], { one: '78', two: '' }]);
    await page.keyboard.press('ControlOrMeta+z');
    await data(page, '/one', '79');
    // One step back in Chromium and Firefox. WebKit takes what was pasted and what was taken out for one step, in any field.
    expect((await focused(page) as unknown[])[0]).toBe(browserName === 'webkit' ? '1234' : '1299934');
    await page.keyboard.press('ControlOrMeta+z');
    // WebKit has nothing more to take back, so nothing was typed since the agent's last value, and that is in the data.
    expect([(await focused(page) as unknown[])[0], await model(page)]).toEqual(['1234', { one: browserName === 'webkit' ? '79' : '1234', two: '' }]);
  });

  // An input method does not compose in a password.
  if (variant !== 'obscured') test('in the middle of a composition', async ({ page }) => {
    await start(page);
    const session = await chromeSession(page);
    await session.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
    await data(page, '/one', '77');
    await session.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
    await data(page, '/one', '78');
    expect(await focused(page)).toEqual(['12にほ34', 4, 4]);
    await session.send('Input.insertText', { text: '日本' });
    expect([await focused(page), await model(page)]).toEqual([['12日本34', 4, 4], { one: '12日本34', two: '' }]);
  });
});

test('a page that puts the surface elsewhere takes a person out of a field without a word of it, and they have left it when they are in a date', async ({ page }) => {
  await draw(page, { one: '', day: '' }, field(), { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: at('/day') });
  await page.getByLabel('One').click();
  await page.keyboard.type('half');
  await data(page, '/one', 'from the agent');
  // Firefox and WebKit send no event for a field with the focus that is taken off the page.
  await page.evaluate(() => { const { host } = globalThis.stage; host.remove(); document.body.append(host); });
  await page.getByLabel('Day').focus();
  // Their words are in the data, and what the agent sends from here on shows at once.
  await expect.poll(() => model(page)).toEqual({ one: 'half', day: '' });
  await data(page, '/one', 'and once more');
  await expect(page.getByLabel('One')).toHaveValue('and once more');
});

test('several lines keep their breaks, and Enter in one line sends nothing', async ({ page }) => {
  await draw(page, { one: 'a\nb', two: '' }, field({ variant: 'longText' }), OTHER);
  await page.getByLabel('One').click();
  await select(page, 3);
  await page.keyboard.press('Enter');
  await page.keyboard.type('c');
  await page.getByLabel('Two').click();
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  expect(await model(page)).toEqual({ one: 'a\nb\nc', two: 'x' });
  await expect(page.getByLabel('One')).toHaveValue('a\nb\nc');
});

test.describe('a number', () => {
  test('is written with a point, whichever a person types, and the field shows that when they leave', async ({ page }) => {
    await draw(page, { one: '', two: '' }, field({ variant: 'number', '@checks': [{ condition: { '@call': 'numeric', args: { value: at('/one'), min: 0 } }, message: 'A number, please.' }] }), OTHER);
    await page.getByLabel('One').click();
    for (const [key, shows, written] of [['1', '1', '1'], [',', '1,', '1.'], ['5', '1,5', '1.5'], ['0', '1,50', '1.50']] as const) {
      await page.keyboard.type(key);
      expect([(await focused(page) as unknown[])[0], await model(page)]).toEqual([shows, { one: written, two: '' }]);
    }
    await page.getByLabel('Two').click();
    await expect(page.getByLabel('One')).toHaveValue('1.50');
    expect(await invalid(page)).toBeNull();
    await page.getByLabel('One').fill('1,5 kg');
    await page.getByLabel('Two').click();
    await expect(page.getByLabel('One')).toHaveValue('1,5 kg');
    expect([await invalid(page), await lines(page)]).toEqual(['true', ['A number, please.', '', '']]);
  });

  for (const [locale, written] of [['en-US', '1,234'], ['de-DE', '1.234']] as const) test.describe(locale, () => {
    test.use({ locale });
    test(`1,234 is written as ${written}`, async ({ page }) => {
      await draw(page, {}, field({ variant: 'number' }));
      await page.getByLabel('One').pressSequentially('1,234');
      expect(await model(page)).toEqual({ one: written });
    });
  });
});

test('a secret is in the data and nowhere in the markup, while it is typed, changed by the agent and after they left', async ({ page }) => {
  await draw(page, { one: 'hunter2', two: '' }, field({ variant: 'obscured' }), OTHER, ...ADD);
  const markup = (): Promise<string> => page.evaluate(() => globalThis.stage.host.innerHTML);
  await page.getByLabel('One').click();
  await page.keyboard.press(LINE_END);
  for (const key of 'XYZ') {
    await page.keyboard.type(key);
    expect(await markup()).not.toContain('hunter2');
  }
  expect(await model(page)).toEqual({ one: 'hunter2XYZ', two: '' });
  // The agent's change waits, and what they typed takes its place.
  await data(page, '/one', '');
  await page.getByLabel('Two').click();
  await expect(page.getByLabel('One')).toHaveValue('hunter2XYZ');
  expect(await markup()).not.toContain('hunter2');
  await page.getByLabel('One').click();
  await page.keyboard.press(LINE_END);
  await page.keyboard.type('!');
  await press(page);
  await data(page, '/one', '');
  await page.getByLabel('Two').click();
  await expect(page.getByLabel('One')).toHaveValue('');
  expect([await markup(), JSON.stringify(await page.evaluate(() => globalThis.stage.reports))].join()).not.toContain('hunter2');
});

for (const variant of ['shortText', 'longText', 'obscured']) test(`a text that the application changes as it is written is in the field when they leave: ${variant}`, async ({ page }) => {
  await draw(page, { one: '', two: '' }, field({ variant }), OTHER);
  await page.evaluate(() => {
    const { dataModel } = globalThis.stage.surface;
    dataModel.subscribe('/one', value => { if (typeof value === 'string' && value !== value.toUpperCase()) dataModel.set('/one', value.toUpperCase()); });
  });
  await page.getByLabel('One').click();
  await page.keyboard.type('abc');
  await expect(page.getByLabel('One')).toHaveValue('abc');
  await page.getByLabel('Two').click();
  await expect(page.getByLabel('One')).toHaveValue('ABC');
  expect(await model(page)).toEqual({ one: 'ABC', two: '' });
  if (variant === 'obscured') expect((await page.evaluate(() => globalThis.stage.host.innerHTML)).toLowerCase()).not.toContain('abc');
});

test.describe('a rule that failed', () => {
  const EMAIL = { condition: { '@call': 'email', args: { value: at('/one') } }, message: 'That is no address.' };
  const NEEDED = { condition: { '@call': 'required', args: { value: at('/one') } }, message: 'We need this.' };

  test('is shown and not held against a person who has not typed yet, and is at once for a value that came wrong', async ({ page }) => {
    await draw(page, {}, field({ '@checks': [NEEDED] }), OTHER);
    expect([await invalid(page), await lines(page)]).toEqual([null, ['', '', 'We need this.']]);
    await expect(page.getByLabel('One')).toHaveAccessibleDescription('We need this.');
    // Passing through is no answer either.
    await page.getByLabel('One').click();
    await page.getByLabel('Two').click();
    expect([await invalid(page), await lines(page)]).toEqual([null, ['', '', 'We need this.']]);
    // To type and take it back is one, once they leave.
    await page.getByLabel('One').pressSequentially('A');
    await page.keyboard.press('Backspace');
    expect(await invalid(page)).toBe(null);
    await page.getByLabel('Two').click();
    expect([await invalid(page), await lines(page)]).toEqual(['true', ['We need this.', '', '']]);
    await draw(page, { one: 'nobody' }, field({ '@checks': [EMAIL] }));
    expect(await page.evaluate(() => { const own = globalThis.stage.find('.a2ui-text-field'); return [own.querySelector('input')!.getAttribute('aria-invalid'), ...[...own.querySelectorAll('p')].map(({ textContent }) => textContent)]; })).toEqual(['true', 'That is no address.', '', '']);
  });

  test('is told once, when they leave, and never while they type', async ({ page }) => {
    await draw(page, {}, field({ '@checks': [NEEDED, EMAIL] }), OTHER);
    await listen(page);
    await page.getByLabel('One').click();
    for (const key of 'ada@') {
      await page.keyboard.type(key);
      expect([await invalid(page), await lines(page)]).toEqual([null, ['', '', 'That is no address.']]);
    }
    expect(await heard(page)).toEqual([]);
    await page.getByLabel('Two').click();
    expect([await invalid(page), await lines(page), await heard(page)]).toEqual(['true', ['That is no address.', '', ''], ['That is no address.']]);
    // Back in it, it stays until it is right, goes at that key, and is not said again for the next wrong one.
    await page.getByLabel('One').click();
    await page.keyboard.press(LINE_END);
    await page.keyboard.type('b.c');
    expect(await invalid(page)).toBe('true');
    await page.keyboard.type('o');
    expect([await invalid(page), await lines(page)]).toEqual([null, ['', '', '']]);
    await page.keyboard.press('Backspace');
    expect([await invalid(page), await heard(page)]).toEqual([null, ['That is no address.']]);
    await page.getByLabel('Two').click();
    expect([await invalid(page), await heard(page)]).toEqual(['true', ['That is no address.', 'That is no address.']]);
  });

  test('is not read out while they correct it, also when another rule is the next to fail', async ({ page }) => {
    const rule = (pattern: string, message: string): Body => ({ condition: { '@call': 'regex', args: { value: at('/one'), pattern } }, message });
    await draw(page, {}, field({ '@checks': [rule('.{8}', 'Too short.'), rule('[0-9]', 'Needs a digit.')] }), OTHER);
    await listen(page);
    await page.getByLabel('One').click();
    await page.keyboard.type('abc');
    await page.getByLabel('Two').click();
    expect(await heard(page)).toEqual(['Too short.']);
    await page.getByLabel('One').click();
    await page.keyboard.press(LINE_END);
    await page.keyboard.type('defg');
    expect([await invalid(page), await lines(page)]).toEqual(['true', ['', '', 'Too short.']]);
    await page.keyboard.type('h');
    expect([await invalid(page), await lines(page)]).toEqual(['true', ['', '', 'Needs a digit.']]);
    await expect(page.getByLabel('One')).toHaveAccessibleDescription('Needs a digit.');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('h');
    expect(await heard(page)).toEqual(['Too short.']);
    await page.getByLabel('Two').click();
    expect([await invalid(page), await lines(page), await heard(page)]).toEqual(['true', ['Needs a digit.', '', ''], ['Too short.', 'Needs a digit.']]);
    await page.getByLabel('One').fill('abcdefg1');
    expect([await invalid(page), await lines(page)]).toEqual([null, ['', '', '']]);
  });

  test('marks a field of several lines too', async ({ page }) => {
    await draw(page, { one: 'nobody' }, field({ variant: 'longText', '@checks': [EMAIL] }), OTHER);
    expect([await invalid(page), await lines(page)]).toEqual(['true', ['That is no address.', '', '']]);
    await expect(page.getByLabel('One')).toHaveAccessibleDescription('That is no address.');
    await page.getByLabel('One').fill('ada@b.co');
    expect([await invalid(page), await lines(page)]).toEqual([null, ['', '', '']]);
  });

  test('waits until they leave in a shadow root too', async ({ page }) => {
    await draw(page, {}, field({ '@checks': [EMAIL] }), OTHER);
    await page.evaluate(() => { document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' }).append(globalThis.stage.host); });
    await page.getByLabel('One').click();
    await page.keyboard.type('ada');
    expect([await invalid(page), await lines(page), await model(page)]).toEqual([null, ['', '', 'That is no address.'], { one: 'ada' }]);
    await page.getByLabel('Two').click();
    expect([await invalid(page), await lines(page)]).toEqual(['true', ['That is no address.', '', '']]);
  });

  test('is not judged when only the window loses the focus', async ({ page }) => {
    await draw(page, {}, field({ '@checks': [EMAIL] }), OTHER);
    await page.getByLabel('One').click();
    await page.keyboard.type('ada');
    await page.evaluate(() => { document.activeElement!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(await invalid(page)).toBeNull();
  });

  test('is judged at once in a field that a browser fills in by itself', async ({ page }) => {
    await draw(page, {}, field({ '@checks': [EMAIL] }), OTHER);
    await page.evaluate(() => {
      const input = globalThis.stage.find('input') as HTMLInputElement;
      input.value = 'ada';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([await invalid(page), await lines(page), await model(page)]).toEqual(['true', ['That is no address.', '', ''], { one: 'ada' }]);
  });

  test('is a hint, and no error, when it is a warning', async ({ page }) => {
    await draw(page, { result: { valid: false, severity: 'warning', message: 'Short, but fine.' } }, field({ '@checks': [{ condition: at('/result') }] }), OTHER);
    await listen(page);
    await page.getByLabel('One').click();
    await page.keyboard.type('al');
    expect([await invalid(page), await lines(page), await heard(page)]).toEqual([null, ['', '', 'Short, but fine.'], []]);
    await page.getByLabel('Two').click();
    expect([await invalid(page), await lines(page), await heard(page)]).toEqual([null, ['', 'Short, but fine.', ''], ['Short, but fine.']]);
  });
});

/** The same numbers on every run. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return below => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor(state / 2_147_483_648 * below); };
}

for (const variant of ['shortText', 'longText', 'number', 'obscured']) test(`whatever a person and an agent do in turn, the field, the caret and the data are those of a plain model: ${variant}`, async ({ page }) => {
  const random = numbers(variant.length);
  await draw(page, { one: '', two: '' }, field({ variant }), OTHER, ...ADD);
  await page.getByLabel('One').click();
  /** `agent` is what the data holds. `typed` says that they typed since they came, and `isTheirs` that they did since the last press. */
  let [text, from, to, agent, typed, isTheirs] = ['', 0, 0, '', false, false];
  const written = (): string => (variant === 'number' ? text.replace(/^(\d*),(\d*)$/, (all, whole: string, part: string) => (whole + part === '' || /^[1-9]\d{0,2},\d{3}$/.test(all) ? all : `${whole}.${part}`)) : text);
  const put = (piece: string): void => { text = text.slice(0, from) + piece + text.slice(to); from = to = from + piece.length; agent = written(); typed = isTheirs = true; };
  for (let step = 0; step < 120; step += 1) {
    const action = random(9);
    if (action < 3) {
      const key = '0123456789,'[random(11)]!;
      await page.keyboard.type(key);
      put(key);
    } else if (action === 3) {
      const paste = String(random(1e6));
      await page.keyboard.insertText(paste);
      put(paste);
    } else if (action === 4) {
      if (from === to && from === 0) continue;
      await page.keyboard.press('Backspace');
      if (from === to) from -= 1;
      put('');
    } else if (action === 5) {
      [from, to] = [random(text.length + 1), random(text.length + 1)].sort((a, b) => a - b) as [number, number];
      await select(page, from, to);
    } else if (action === 6) {
      agent = String(random(1e6));
      await data(page, '/one', agent);
      // Nothing is held before the first key, and a browser puts the caret behind a new text.
      if (!typed) { text = agent; from = to = await page.evaluate(() => (document.activeElement as HTMLInputElement).selectionStart!); }
    } else if (action === 7) {
      await press(page);
      if (isTheirs) agent = written();
      isTheirs = false;
      expect((await sent(page) as unknown[]).at(-1)).toBe(agent);
    } else {
      await page.getByLabel('Two').focus();
      await page.getByLabel('One').focus();
      if (isTheirs) agent = written();
      [text, typed, isTheirs] = [agent, false, false];
      [from, to] = [text.length, text.length];
      await select(page, from);
    }
    expect([await focused(page), await model(page)], `step ${step}, action ${action}`).toEqual([[text, from, to], { one: agent, two: '' }]);
  }
});
