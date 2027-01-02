// When a rule that failed is held against the person, in each of the five fields of the Basic Catalog (FORMA-672).
// What is particular to typing is in text-field.spec.ts and date-time-input.spec.ts.
import type { Locator, Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { spoken } from './support/basic.js';
import { pressGivesFocus } from './support/engine.js';
import { at, data, draw, expect, model, send, test, text, type Body } from './support/page.js';
import { arrive, start, write } from './support/served.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']>; var heard: string[]; var taken: ReturnType<Rig['take']> }

const needs = (path: string, message: string, more: Body = {}): Body => ({ '@checks': [{ condition: { '@call': 'required', args: { value: at(path) } }, message }], ...more });
const isTrue = (path: string, message: string): Body => ({ '@checks': [{ condition: at(path), message }] });
const FIELDS: readonly Body[] = [
  { id: 'name', component: 'TextField', label: 'Name', value: at('/name'), ...needs('/name', 'Say who comes.') },
  { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: at('/day'), ...needs('/day', 'Pick a day.') },
  { id: 'way', component: 'ChoicePicker', label: 'Way', options: [{ label: 'Train', value: 'train' }, { label: 'Bus', value: 'bus' }], value: at('/way'), '@checks': [{ condition: { '@call': 'regex', args: { value: at('/way/0'), pattern: '^train$' } }, message: 'Take the train.' }] },
  { id: 'terms', component: 'CheckBox', label: 'Terms', value: at('/terms'), ...isTrue('/terms', 'Accept the terms.') },
  { id: 'bags', component: 'Slider', label: 'Bags', min: 0, max: 10, steps: 10, value: at('/bags'), '@checks': [{ condition: { '@call': 'numeric', args: { value: at('/bags'), min: 3 } }, message: 'Three bags at least.' }] },
];
const IDS = FIELDS.map(({ id }) => String(id));
const SENTENCES = ['Say who comes.', 'Pick a day.', 'Take the train.', 'Accept the terms.', 'Three bags at least.'];
const EMPTY = { name: '', day: '', way: [], terms: false };
const FULL = { name: 'Ada', day: '2027-02-03', way: ['train'], terms: true, bags: 4 };
const FORM: Body[] = [
  { id: 'root', component: 'Column', children: [...IDS, 'send'] }, ...FIELDS,
  { id: 'send', component: 'Button', child: 'word', action: { event: { name: 'send' } } }, text('word', 'Send'),
];
const form = (page: Page, values: Body = EMPTY): Promise<void> => draw(page, FORM, values);

/** Of each field, in order: whether it is marked, and the lines that are read out as they come and the one that is only seen. */
const states = (page: Page): Promise<Record<string, unknown>> => page.evaluate(ids => Object.fromEntries(ids.map(id => {
  const field = document.querySelector(`[data-a2ui-id=${id}]`)!;
  const marked = field.matches('[aria-invalid=true]') || field.querySelector('[aria-invalid=true]') !== null;
  return [id, [marked, ...[...field.querySelectorAll('.a2ui-notes p')].map(({ textContent }) => textContent!.replaceAll('\u200b', ''))]];
})), IDS);
const hint = (sentence: string): unknown[] => [false, '', '', sentence];
const error = (sentence: string): unknown[] => [true, sentence, '', ''];
const RIGHT = [false, '', '', ''];
const all = (each: (sentence: string) => unknown[]): Record<string, unknown> => Object.fromEntries(IDS.map((id, index) => [id, each(SENTENCES[index]!)]));
const stateOf = async (page: Page, id: string): Promise<unknown> => (await states(page))[id];
const sentenceOf = (id: string): string => SENTENCES[IDS.indexOf(id)]!;

/** Keeps each text that comes into a live line from here on. The page itself says those that come together (announce.spec.ts). */
const listen = (page: Page): Promise<void> => page.evaluate(() => {
  globalThis.heard = [];
  new MutationObserver(records => { for (const { target } of records) {
    const line = (target.nodeType === 1 ? target as Element : target.parentElement)?.closest('.a2ui-notes [aria-live]');
    if (line?.textContent && globalThis.heard.at(-1) !== line.textContent) globalThis.heard.push(line.textContent);
  } }).observe(document.body, { subtree: true, childList: true, characterData: true });
});
const heard = (page: Page): Promise<string[]> => page.evaluate(() => globalThis.heard.splice(0));

const way = (page: Page, name: string): Locator => page.getByRole('radio', { name });
const terms = (page: Page): Locator => page.getByRole('checkbox', { name: 'Terms' });
const bags = (page: Page): Locator => page.getByRole('slider', { name: 'Bags' });
const button = (page: Page): Locator => page.getByRole('button', { name: 'Send' });
/** The three fields in which a person chooses. Of the other two, who only passes through has typed nothing. */
const CHOSEN = ['way', 'terms', 'bags'];
/** Every field as before anybody was in it, by two values of the agent's. */
const unused = async (page: Page): Promise<void> => { await data(page, '/', FULL); await data(page, '/', EMPTY); };
const first = (page: Page, id: string): Locator => page.locator(`[data-a2ui-id=${id}] input`).first();

test('five empty fields say their rule as a hint and none is marked, until a person was in them', async ({ page }) => {
  await form(page);
  await listen(page);
  expect(await states(page)).toEqual(all(hint));
  for (const id of IDS) await expect(id === 'way' ? page.getByRole('radiogroup') : first(page, id)).toHaveAccessibleDescription(sentenceOf(id));
  expect(await heard(page)).toEqual([]);
});

test('by the Tab key: a choice, a box and a slider that are passed are marked as they are left, each is said once, and one that is filled in is right at once', async ({ page }) => {
  await form(page);
  await listen(page);
  await first(page, 'day').focus();
  await way(page, 'Train').focus();
  expect([await states(page), await heard(page)]).toEqual([all(hint), []]);
  for (const [id, next] of [['way', terms(page)], ['terms', bags(page)], ['bags', button(page)]] as const) {
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();
    expect([await stateOf(page, id), await heard(page)], id).toEqual([error(sentenceOf(id)), [sentenceOf(id)]]);
  }
  // Nothing but the three: nobody typed in the other two.
  expect(await states(page)).toEqual({ ...all(error), name: hint(SENTENCES[0]!), day: hint(SENTENCES[1]!) });
  // Back again, and each put right with the keyboard.
  await page.keyboard.press('Shift+Tab');
  expect(await stateOf(page, 'bags')).toEqual(error(sentenceOf('bags')));
  for (const _ of 'four') await page.keyboard.press('ArrowRight');
  expect(await stateOf(page, 'bags')).toEqual(RIGHT);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Space');
  expect(await stateOf(page, 'terms')).toEqual(RIGHT);
  await way(page, 'Train').focus();
  await page.keyboard.press('Space');
  expect([await stateOf(page, 'way'), await model(page)]).toEqual([RIGHT, { ...EMPTY, way: ['train'], terms: true, bags: 9 }]);
});

test('from one option to the next nobody has left the field, and neither has who goes from the filter to an option', async ({ page }) => {
  const several = { ...FIELDS[2]!, id: 'way', variant: 'multipleSelection', filterable: true };
  await draw(page, [{ id: 'root', component: 'Column', children: ['way', 'terms'] }, several, FIELDS[3]!], EMPTY);
  const now = (): Promise<unknown> => page.evaluate(() => { const field = document.querySelector('[data-a2ui-id=way]')!; return [field.getAttribute('aria-invalid'), ...[...field.querySelectorAll('.a2ui-notes p')].map(({ textContent }) => textContent)]; });
  await listen(page);
  await page.getByRole('searchbox').click();
  await page.keyboard.type('t');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('checkbox', { name: 'Train' })).toBeFocused();
  await page.getByRole('searchbox').fill('');
  await page.getByRole('checkbox', { name: 'Train' }).focus();
  await page.getByRole('searchbox').click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.getByRole('checkbox', { name: 'Train' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('checkbox', { name: 'Bus' })).toBeFocused();
  expect([await now(), await heard(page)]).toEqual([[null, '', '', 'Take the train.'], []]);
  // A press on the words of an option takes the focus away before it chooses.
  await page.getByText('Train', { exact: true }).hover();
  await page.mouse.down();
  expect([await now(), await heard(page)]).toEqual([[null, '', '', 'Take the train.'], []]);
  await page.mouse.up();
  expect([await now(), await heard(page)]).toEqual([[null, '', '', ''], []]);
  await page.getByRole('checkbox', { name: 'Train' }).click();
  await page.keyboard.press('Tab');
  expect(await now()).toEqual(['true', 'Take the train.', '', '']);
});

test('a press on the legend, or on the sentence under a field, leaves it as one outside does, and the mark comes', async ({ page }) => {
  await form(page);
  await listen(page);
  for (const [id, words] of [['way', 'legend'], ...CHOSEN.map(id => [id, '.a2ui-notes'])] as const) {
    await first(page, id!).focus();
    expect([await states(page), await heard(page)], id).toEqual([all(hint), []]);
    await page.locator(`[data-a2ui-id=${id}] ${words}`).click();
    await button(page).focus();
    expect([await states(page), await heard(page)], `${id} ${words}`).toEqual([{ ...all(hint), [id!]: error(sentenceOf(id!)) }, [sentenceOf(id!)]]);
    await unused(page);
  }
});

test('who presses on an option and lets go beside it is in the field on what they pressed, and is judged when they go', async ({ page }) => {
  await form(page);
  await listen(page);
  // On the words, and on the control itself. Of a slider the words alone: a press on the other moves it.
  const presses = (['span', 'input'] as const).flatMap(part => [['way', 'label:last-child', part], ['terms', 'label', part]] as const);
  for (const [id, label, part] of [...presses, ['bags', 'label', 'span']] as const) {
    const before = await model(page);
    await first(page, id).focus();
    const pressed = page.locator(`[data-a2ui-id=${id}] ${label}`);
    await pressed.locator(part).hover();
    await page.mouse.down();
    await button(page).hover();
    await page.mouse.up();
    await expect(pressed.locator('input')).toBeFocused();
    expect([await model(page), await states(page), await heard(page)], `${id} ${part}`).toEqual([before, all(hint), []]);
    await button(page).focus();
    expect([await states(page), await heard(page)], `${id} ${part}`).toEqual([{ ...all(hint), [id]: error(sentenceOf(id)) }, [sentenceOf(id)]]);
    await unused(page);
  }
  // Who was somewhere else did not come in by that.
  await page.getByLabel('Name').focus();
  await page.getByText('Bus', { exact: true }).hover();
  await page.mouse.down();
  await button(page).hover();
  await page.mouse.up();
  await expect(way(page, 'Bus')).not.toBeFocused();
  await button(page).focus();
  expect([await states(page), await heard(page)]).toEqual([all(hint), []]);
});

test('a choice that fails is marked at once, and so is a box whose tick is taken back. What is put right is right at once', async ({ page }) => {
  await form(page);
  await listen(page);
  await page.getByText('Bus', { exact: true }).click();
  expect([await stateOf(page, 'way'), await heard(page)]).toEqual([error('Take the train.'), ['Take the train.']]);
  await page.getByText('Train', { exact: true }).click();
  expect(await stateOf(page, 'way')).toEqual(RIGHT);
  await terms(page).click();
  expect([await stateOf(page, 'terms'), await heard(page)]).toEqual([RIGHT, []]);
  await terms(page).click();
  expect([await stateOf(page, 'terms'), await heard(page)]).toEqual([error('Accept the terms.'), ['Accept the terms.']]);
  await terms(page).click();
  expect(await stateOf(page, 'terms')).toEqual(RIGHT);
});

test('a choice counts for a reader that moves without the focus', async ({ page }) => {
  await form(page);
  // As a screen reader presses: a click, and the focus stays where it was.
  await way(page, 'Bus').evaluate(input => (input as HTMLInputElement).click());
  for (const _ of 'on and off'.split(' and ')) await terms(page).evaluate(input => (input as HTMLInputElement).click());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  expect(await states(page)).toEqual({ ...all(hint), way: error('Take the train.'), terms: error('Accept the terms.') });
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });
  test('nothing is marked until they chose, a tap that fails is marked at once, and one that puts it right takes the mark away', async ({ page }) => {
    await form(page);
    await listen(page);
    await page.getByText('Terms', { exact: true }).tap();
    await terms(page).tap();
    expect([await states(page), await heard(page)]).toEqual([{ ...all(hint), terms: error('Accept the terms.') }, ['Accept the terms.']]);
    await terms(page).tap();
    await page.getByText('Bus', { exact: true }).tap();
    expect([await stateOf(page, 'way'), await heard(page)]).toEqual([error('Take the train.'), ['Take the train.']]);
    await page.getByText('Train', { exact: true }).tap();
    expect(await states(page)).toEqual({ ...all(hint), terms: RIGHT, way: RIGHT });
  });

  test('a slider is judged when the finger lifts', async ({ page }) => {
    await form(page);
    await listen(page);
    const { x, y, width, height } = (await bags(page).boundingBox())!;
    const tap = (part: number): Promise<void> => page.touchscreen.tap(x + 8 + (width - 16) * part, y + height / 2);
    const now = async (): Promise<unknown> => [(await model(page) as Body).bags, await stateOf(page, 'bags'), await heard(page)];
    await tap(0.1);
    expect(await now()).toEqual([1, error('Three bags at least.'), ['Three bags at least.']]);
    await tap(0.8);
    expect(await now()).toEqual([8, RIGHT, []]);
    await tap(0.2);
    expect(await now()).toEqual([2, error('Three bags at least.'), ['Three bags at least.']]);
  });
});

test('a slider is judged when the hand lets go, and by each key', async ({ page, browserName }) => {
  await form(page);
  await listen(page);
  const { x, y, width, height } = (await bags(page).boundingBox())!;
  const move = (part: number): Promise<void> => page.mouse.move(x + 8 + (width - 16) * part, y + height / 2);
  await move(0.5);
  await page.mouse.down();
  for (const part of [0.9, 0.1, 0.6, 0.2]) {
    await move(part);
    expect([(await stateOf(page, 'bags') as unknown[])[0], await heard(page)], String(part)).toEqual([false, []]);
  }
  await page.mouse.up();
  expect([await stateOf(page, 'bags'), await heard(page), (await model(page) as Body).bags]).toEqual([error('Three bags at least.'), ['Three bags at least.'], 2]);
  if (pressGivesFocus(browserName)) expect(await states(page)).toEqual({ ...all(hint), bags: error('Three bags at least.') });
  // Nor for who was in it before they took hold of it.
  await data(page, '/', EMPTY);
  await bags(page).focus();
  await move(0.5);
  await page.mouse.down();
  for (const part of [0.5, 0.9, 0.1]) {
    await move(part);
    expect([(await stateOf(page, 'bags') as unknown[])[0], await heard(page)], `again ${part}`).toEqual([false, []]);
  }
  await page.mouse.up();
  expect([await stateOf(page, 'bags'), await heard(page)]).toEqual([error('Three bags at least.'), ['Three bags at least.']]);
  // By the keys that the page moves it with itself, where it has no steps.
  await draw(page, [{ ...FIELDS[4]!, id: 'root', steps: undefined } as Body], {});
  const own = (): Promise<unknown> => page.evaluate(() => globalThis.stage.find('input').getAttribute('aria-invalid'));
  await page.evaluate(() => globalThis.stage.find('input').focus());
  expect(await own()).toBe(null);
  await page.keyboard.press('ArrowLeft');
  expect(await own()).toBe(null);
  for (const _ of 'x'.repeat(25)) await page.keyboard.press('ArrowLeft');
  expect(await own()).toBe('true');
});

test('a press on a slider without a number, where it stands, is judged by the number that it writes', async ({ page }) => {
  for (const [least, marked, said] of [[3, null, []], [6, 'true', ['More.']]] as const) {
    await draw(page, [{ ...FIELDS[4]!, id: 'root', '@checks': [{ condition: { '@call': 'numeric', args: { value: at('/bags'), min: least } }, message: 'More.' }] }], {});
    await listen(page);
    const slider = page.getByRole('slider').last();
    await slider.focus();
    await slider.click();
    expect([await model(page), await slider.getAttribute('aria-invalid'), await heard(page)], String(least)).toEqual([{ bags: 5 }, marked, said]);
  }
});

test('a form that is filled in, sent and emptied by the agent has no mark, and a new mistake is marked again', async ({ page }) => {
  await form(page);
  await listen(page);
  await page.getByLabel('Name').fill('Ada');
  await page.getByLabel('Day').fill('2027-02-03');
  await page.getByText('Train', { exact: true }).click();
  await terms(page).click();
  await bags(page).focus();
  for (const _ of 'four') await page.keyboard.press('ArrowRight');
  await button(page).click();
  expect([await model(page), await states(page)]).toEqual([{ ...FULL, bags: 9 }, all(() => RIGHT)]);
  await data(page, '/', EMPTY);
  expect([await states(page), await heard(page)]).toEqual([all(hint), []]);
  // And once more, as after a second answer.
  await data(page, '/', FULL);
  await data(page, '/', EMPTY);
  expect(await states(page)).toEqual(all(hint));
  await page.getByLabel('Name').fill('A');
  await page.getByLabel('Name').fill('');
  await terms(page).focus();
  await page.getByText('Bus', { exact: true }).click();
  await bags(page).focus();
  await button(page).focus();
  expect(await states(page)).toEqual({ ...all(error), day: hint('Pick a day.') });
});

test('what a person left wrong stays marked when the agent sends the same again, and the next value of the agent takes the mark away for good', async ({ page }) => {
  await form(page);
  for (const id of CHOSEN) await first(page, id).focus();
  await button(page).focus();
  await page.getByLabel('Name').fill('A');
  await page.getByLabel('Name').fill('');
  await button(page).focus();
  const left = { ...all(error), day: hint('Pick a day.') };
  expect(await states(page)).toEqual(left);
  await data(page, '/', EMPTY);
  await send(page, ...FORM);
  await send(page, { ...FIELDS[2]!, label: 'Which way' }, { ...FIELDS[3]!, label: 'The terms' });
  expect(await states(page)).toEqual(left);
  await data(page, '/', FULL);
  expect(await states(page)).toEqual(all(() => RIGHT));
  // The same as at first, and it is the agent's now.
  await data(page, '/', EMPTY);
  expect(await states(page)).toEqual(all(hint));
});

test('a value of the agent that fails is marked at once, whoever was there before', async ({ page }) => {
  const WRONG = { ...EMPTY, way: ['bus'], bags: 1 };
  await form(page, WRONG);
  const wrong = { ...all(hint), way: error('Take the train.'), bags: error('Three bags at least.') };
  expect(await states(page)).toEqual(wrong);
  await data(page, '/', EMPTY);
  expect(await states(page)).toEqual(all(hint));
  // 0 is a number that the agent gave.
  await data(page, '/bags', 0);
  expect(await stateOf(page, 'bags')).toEqual(error('Three bags at least.'));
  await data(page, '/', FULL);
  await data(page, '/', WRONG);
  expect(await states(page)).toEqual(wrong);
});

test('an agent that empties a field while the person is in it leaves no mark when they go, and one that they then use is judged', async ({ page }) => {
  await form(page);
  await listen(page);
  for (const [id, path, filled, emptied] of [['terms', '/terms', true, false], ['way', '/way', ['train'], []], ['bags', '/bags', 5, null]] as const) {
    await first(page, id).focus();
    await data(page, path, filled);
    await data(page, path, emptied);
    expect(await stateOf(page, id)).toEqual(hint(sentenceOf(id)));
    await button(page).focus();
    expect([await stateOf(page, id), await heard(page)], id).toEqual([hint(sentenceOf(id)), []]);
    await first(page, id).focus();
    await button(page).focus();
    expect(await stateOf(page, id)).toEqual(error(sentenceOf(id)));
    expect(await heard(page)).toEqual([sentenceOf(id)]);
  }
  // Typed, sent without leaving the field, as on a touch screen, and emptied by the answer: it shows when they go.
  const name = page.getByLabel('Name');
  await name.focus();
  await page.keyboard.type('Ada');
  await page.evaluate(() => globalThis.stage.find('[data-a2ui-id=send]').click());
  await data(page, '/name', '');
  await expect(name).toHaveValue('Ada');
  await page.keyboard.press('Tab');
  await expect(name).toHaveValue('');
  expect([await stateOf(page, 'name'), await heard(page)]).toEqual([hint('Say who comes.'), []]);
  // Typed and not sent: their words win, and so does what they left.
  await name.focus();
  await page.keyboard.type('A');
  await page.keyboard.press('Backspace');
  await data(page, '/name', 'from the agent');
  await terms(page).focus();
  expect([await stateOf(page, 'name'), (await model(page) as Body).name]).toEqual([error('Say who comes.'), '']);
});

test('a row that moves while the person is in it is not left by that', async ({ page }) => {
  const rows = (...names: string[]): unknown => names.map(name => ({ name, ok: false }));
  await draw(page, [
    { id: 'root', component: 'Column', children: { path: '/rows', componentId: 'row' } },
    { id: 'row', component: 'CheckBox', label: at('name'), value: at('ok'), '@checks': [{ condition: at('ok'), message: 'Tick it.' }] },
  ], { rows: rows('a', 'b', 'c') });
  await page.getByRole('checkbox', { name: 'c' }).focus();
  await data(page, '/rows', rows('c', 'a', 'b', 'd'));
  expect(await page.evaluate(() => document.querySelectorAll('[aria-invalid=true]').length)).toBe(0);
});

test('a warning is a hint like any other, and is read out once a person was there', async ({ page }) => {
  const warn = { '@checks': [{ condition: at('/result') }] };
  const result = { valid: false, severity: 'warning', message: 'Trains are late.' };
  await draw(page, [{ id: 'root', component: 'Column', children: CHOSEN }, ...FIELDS.slice(2).map(field => ({ ...field, ...warn }))], { ...EMPTY, result });
  const now = (): Promise<unknown> => page.evaluate(ids => ids.map(id => [...document.querySelectorAll(`[data-a2ui-id=${id}] .a2ui-notes p`)].map(({ textContent }) => textContent)), CHOSEN);
  await listen(page);
  expect(await now()).toEqual(CHOSEN.map(() => ['', '', 'Trains are late.']));
  await way(page, 'Train').click();
  await terms(page).focus();
  await bags(page).focus();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect([await now(), await page.evaluate(() => document.querySelectorAll('[aria-invalid=true]').length)]).toEqual([CHOSEN.map(() => ['', 'Trains are late.', '']), 0]);
});

test('what Chrome tells a screen reader: the rule with the field from the start, and that it is invalid once they left it', async ({ page }) => {
  await form(page);
  const told = async (): Promise<unknown> => Promise.all(([['radiogroup', 'Way'], ['checkbox', 'Terms'], ['slider', 'Bags']] as const).map(async ([role, name]) => { const { description, states } = await spoken(page, role, name); return [description, states.invalid]; }));
  expect(await told()).toEqual(SENTENCES.slice(2).map(sentence => [sentence, 'false']));
  for (const id of CHOSEN) await first(page, id).focus();
  await button(page).focus();
  expect(await told()).toEqual(SENTENCES.slice(2).map(sentence => [sentence, 'true']));
});

test.describe('on a page that a server drew', () => {
  const paint = (values: Body): object => ({ version: '1.0', createSurface: { surfaceId: 's', catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', components: FORM, dataModel: values } });
  const taking = (page: Page): Promise<unknown> => page.evaluate(() => { globalThis.taken = rig.take(); return { served: taken.served.length, errors: [...rig.errors] }; });

  test('no field is marked in the first HTML, after the takeover and after the agent painted it again', async ({ page }) => {
    await arrive(page, await write(page, [[paint(EMPTY)]]));
    // What the three ask for that only look whether there is a value is there already. The pattern and the range come with the page.
    expect(await states(page)).toEqual({ ...all(() => RIGHT), name: hint('Say who comes.'), day: hint('Pick a day.'), terms: hint('Accept the terms.') });
    await listen(page);
    expect(await taking(page)).toEqual({ served: 1, errors: [] });
    await expect.poll(() => states(page)).toEqual(all(hint));
    for (const id of CHOSEN) await first(page, id).focus();
    await button(page).focus();
    expect([await states(page), await heard(page)]).toEqual([{ ...all(error), name: hint(SENTENCES[0]!), day: hint(SENTENCES[1]!) }, SENTENCES.slice(2)]);
    await page.evaluate(paint => taken.send(rig.messages.remove(), paint), paint(EMPTY) as Record<string, unknown>);
    expect(await states(page)).toEqual(all(hint));
  });

  test('five fields that are required and empty say so in the first HTML, and the page that takes it over writes nothing under them', async ({ page }) => {
    const asked = FORM.map(each => ('value' in each ? { ...each, ...needs((each.value as Body)['@path'] as string, sentenceOf(String(each.id))) } : each));
    const create = { version: '1.0', createSurface: { surfaceId: 's', catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', components: asked, dataModel: { way: [] } } };
    await arrive(page, await write(page, [[create]]));
    expect(await states(page)).toEqual(all(hint));
    await page.evaluate(() => {
      globalThis.heard = [];
      new MutationObserver(records => { for (const { target } of records) if ((target.nodeType === 1 ? target as Element : target.parentElement)?.closest('.a2ui-hint:last-child')) globalThis.heard.push(target.textContent ?? ''); })
        .observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    expect(await taking(page)).toEqual({ served: 1, errors: [] });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect([await states(page), await heard(page)]).toEqual([all(hint), []]);
    // And it is the field that the page knows: who passes through one is told.
    await first(page, 'bags').focus();
    await button(page).focus();
    expect(await stateOf(page, 'bags')).toEqual(error(sentenceOf('bags')));
  });

  test('what a person chose before the scripts load is judged as what they choose afterwards, and a box that they did not touch is not', async ({ page }) => {
    await arrive(page, await write(page, [[paint(EMPTY)]]), { script: false });
    await page.getByText('Bus', { exact: true }).click();
    await start(page);
    expect(await taking(page)).toEqual({ served: 1, errors: [] });
    await expect.poll(() => states(page)).toEqual({ ...all(hint), way: error('Take the train.') });
  });

  test('what the agent filled in wrong is marked when the page has taken over, and not in the first HTML', async ({ page }) => {
    await arrive(page, await write(page, [[paint({ ...FULL, way: ['bus'], bags: 1 })]]));
    expect(await states(page)).toEqual(all(() => RIGHT));
    await taking(page);
    await expect.poll(() => states(page)).toEqual({ ...all(() => RIGHT), way: error(SENTENCES[2]!), bags: error(SENTENCES[4]!) });
  });
});
