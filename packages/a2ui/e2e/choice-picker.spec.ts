// ChoicePicker of the Basic Catalog: one or several of a list, as a list of texts in the data.
import type { Page } from '@playwright/test';
import { at, data, draw, expect, model, reports, send, test, type Body } from './support/page.js';
import { spoken, watch, written } from './support/basic.js';
import { pressAndStay } from './support/engine.js';

const options = (...values: string[]): Body[] => values.map(value => ({ value, label: value.toUpperCase() }));
const picker = (more: Body = {}): Body => ({ id: 'root', component: 'ChoicePicker', label: 'Fruit', value: at('/fruit'), options: options('apple', 'pear', 'plum'), ...more });
const several = (more: Body = {}): Body => picker({ variant: 'multipleSelection', ...more });
/** The options that a person sees, with a star after each that is chosen. */
const seen = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll('.a2ui-options label')].filter(each => each.checkVisibility()).map(each => `${each.textContent}${each.querySelector('input')!.checked ? '*' : ''}`));

test('options that change while the person is on one: the choice and the focus stay, and a chosen one that leaves is still chosen when it is back', async ({ page }) => {
  await draw(page, [several()], { fruit: ['pear'] });
  await pressAndStay(page.getByLabel('PLUM'));
  await send(page, several({ options: options('plum', 'fig', 'pear', 'apple') }));
  expect(await seen(page)).toEqual(['PLUM*', 'FIG', 'PEAR*', 'APPLE']);
  await expect(page.getByLabel('PLUM')).toBeFocused();
  await send(page, several({ options: [{ value: 'plum', label: at('/name') }, ...options('fig')] }));
  await data(page, '/name', 'Pflaume');
  expect(await seen(page)).toEqual(['Pflaume*', 'FIG']);
  await expect(page.getByLabel('Pflaume')).toBeFocused();
  // The one that is not shown is not lost when another is pressed.
  await pressAndStay(page.getByLabel('FIG'));
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Space');
  expect(await model(page)).toEqual({ fruit: ['pear', 'fig'], name: 'Pflaume' });
  await send(page, several());
  expect(await seen(page)).toEqual(['APPLE', 'PEAR*', 'PLUM']);
});

test('one of a list: a group of radio buttons with one stop for the Tab key, and the arrow keys pick', async ({ page, browserName }) => {
  await draw(page, [{ id: 'root', component: 'Column', children: ['one', 'two'] }, { ...picker(), id: 'one' }, { ...picker({ label: 'Second' }), id: 'two' }], { fruit: [] });
  await watch(page, '/fruit');
  const [first, second] = [page.getByRole('radiogroup', { name: 'Fruit' }), page.getByRole('radiogroup', { name: 'Second' })];
  await first.getByText('APPLE').click();
  await first.getByRole('radio', { name: 'APPLE' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  // From the last one Chromium and Firefox go on to the first. WebKit stays, and the key that goes up brings a person back.
  await page.keyboard.press('ArrowDown');
  if (browserName === 'webkit') for (const _ of 'up') await page.keyboard.press('ArrowUp');
  // Each is written once, as a list of one, and the other group that reads the path follows.
  expect(await written(page)).toEqual([['apple'], ['pear'], ['plum'], ...(browserName === 'webkit' ? [['pear']] : []), ['apple']]);
  expect(await seen(page)).toEqual(['APPLE*', 'PEAR', 'PLUM', 'APPLE*', 'PEAR', 'PLUM']);
  await page.keyboard.press('Tab');
  await expect(second.getByRole('radio', { name: 'APPLE' })).toBeFocused();
  // One that is not among the options gives way.
  await data(page, '/fruit', ['quince']);
  expect(await seen(page)).toEqual(['APPLE', 'PEAR', 'PLUM', 'APPLE', 'PEAR', 'PLUM']);
  await second.getByText('PLUM').click();
  expect([await model(page), await reports(page)]).toEqual([{ fruit: ['plum'] }, []]);
});

test('several values where one can be chosen: the first that is an option is shown, and what the data says next is shown too', async ({ page }) => {
  await draw(page, [picker()], { fruit: ['quince', 'apple', 'pear'] });
  const steps = [await seen(page)];
  for (const fruit of [['apple'], ['pear', 'apple'], ['pear'], ['apple', 'plum'], []]) {
    await data(page, '/fruit', fruit);
    steps.push(await seen(page));
  }
  expect(steps).toEqual([['APPLE*', 'PEAR', 'PLUM'], ['APPLE*', 'PEAR', 'PLUM'], ['APPLE', 'PEAR*', 'PLUM'], ['APPLE', 'PEAR*', 'PLUM'], ['APPLE*', 'PEAR', 'PLUM'], ['APPLE', 'PEAR', 'PLUM']]);
  // An option that comes takes the place of a later value.
  await data(page, '/fruit', ['fig', 'pear']);
  await send(page, picker({ options: options('apple', 'pear', 'fig') }));
  expect(await seen(page)).toEqual(['APPLE', 'PEAR', 'FIG*']);
  // The data is the agent's until a person chooses.
  expect(await model(page)).toEqual({ fruit: ['fig', 'pear'] });
  await page.getByText('PEAR').click();
  expect([await model(page), await seen(page)]).toEqual([{ fruit: ['pear'] }, ['APPLE', 'PEAR*', 'FIG']]);
});

test('a picker of several becomes one of one and back: each time it shows what the data holds, and the focus stays', async ({ page }) => {
  await draw(page, [several()], { fruit: ['apple', 'plum'] });
  await page.getByLabel('PEAR').focus();
  const steps: unknown[] = [];
  for (const next of [picker(), several(), picker(), several()]) {
    await send(page, next);
    steps.push(await seen(page));
  }
  const [one, both] = [['APPLE*', 'PEAR', 'PLUM'], ['APPLE*', 'PEAR', 'PLUM*']];
  expect(steps).toEqual([one, both, one, both]);
  await expect(page.getByLabel('PEAR')).toBeFocused();
  expect(await model(page)).toEqual({ fruit: ['apple', 'plum'] });
});

test('several of a list: each press adds or takes away one, also one that the data names twice, and what is no option stays', async ({ page }) => {
  await draw(page, [several()], { fruit: ['quince', 'pear', 'pear', null, 7] });
  await watch(page, '/fruit');
  expect(await seen(page)).toEqual(['APPLE', 'PEAR*', 'PLUM']);
  await page.getByText('PLUM').click();
  await page.getByText('PEAR').click();
  await page.getByText('APPLE').dblclick();
  await page.getByText('PLUM').click();
  expect(await written(page)).toEqual([['quince', 'pear', 'pear', '7', 'plum'], ['quince', '7', 'plum'], ['quince', '7', 'plum', 'apple'], ['quince', '7', 'plum'], ['quince', '7']]);
  expect(await seen(page)).toEqual(['APPLE', 'PEAR', 'PLUM']);
  await expect(page.getByRole('group', { name: 'Fruit' }).getByRole('checkbox')).toHaveCount(3);
});

test('the filter shows what holds the typed text in any case, and changes nothing that is chosen', async ({ page }) => {
  await draw(page, [picker({ filterable: true })], { fruit: ['apple'] });
  const field = page.getByRole('searchbox', { name: 'Fruit' });
  await field.pressSequentially('Pl');
  expect(await seen(page)).toEqual(['APPLE*', 'PLUM']);
  await field.pressSequentially('u');
  expect([await seen(page), await model(page)]).toEqual([['PLUM'], { fruit: ['apple'] }]);
  // An update in the middle of a word leaves the text and the caret.
  await field.press('ArrowLeft');
  await send(page, picker({ filterable: true, options: options('plumcot', 'fig', 'apple', 'plum') }));
  expect(await seen(page)).toEqual(['PLUMCOT', 'PLUM']);
  expect(await field.evaluate(element => [(element as HTMLInputElement).value, (element as HTMLInputElement).selectionStart, element === document.activeElement])).toEqual(['Plu', 2, true]);
  // The chosen one is out of sight, and the Tab key still finds the others.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  expect(await model(page)).toEqual({ fruit: ['plumcot'] });
  await field.fill('nothing');
  expect(await seen(page)).toEqual([]);
  await field.fill('');
  expect(await seen(page)).toEqual(['PLUMCOT*', 'FIG', 'APPLE', 'PLUM']);
  // Without its field a filter could not be taken away.
  await field.fill('fig');
  await send(page, picker());
  expect(await seen(page)).toEqual(['APPLE', 'PEAR', 'PLUM']);
  await send(page, picker({ filterable: true }));
  await expect(field).toHaveValue('fig');
  expect(await seen(page)).toEqual([]);
});

test('five thousand options: pressing, filtering and choosing all of them', async ({ page }) => {
  await draw(page, [several({ filterable: true, options: options(...Array.from({ length: 5_000 }, (_, index) => `o${index}`)) })], { fruit: [] });
  await page.getByRole('searchbox').fill('o499');
  await expect(page.getByRole('checkbox')).toHaveCount(11);
  await page.getByText('O4999').click();
  expect(await model(page)).toEqual({ fruit: ['o4999'] });
  await data(page, '/fruit', Array.from({ length: 5_000 }, (_, index) => `o${index}`));
  await page.getByText('O4999').click();
  await page.getByRole('searchbox').fill('');
  expect((await seen(page)).filter(each => !each.endsWith('*'))).toEqual(['O4999']);
});

test('a value that comes twice has one option, a value may be empty, and a label may be missing', async ({ page }) => {
  await draw(page, [several({ options: [{ value: 'a', label: 'First' }, { value: 'a', label: 'Again' }, { value: '', label: 'None' }, { value: 'b', label: at('/nowhere') }] })], { fruit: [''] });
  expect(await seen(page)).toEqual(['First', 'None*', '']);
  await page.getByText('None').click();
  await page.getByText('First').click();
  await page.getByText('None').click();
  expect(await model(page)).toEqual({ fruit: ['a', ''] });
});

test('its look is a word of the catalog, and its rule is said with the group', async ({ page }) => {
  const checks = [{ condition: at('/enough'), message: 'Choose one more.' }];
  await draw(page, [picker({ displayStyle: 'chips', '@checks': checks })], { fruit: ['fig'], enough: false });
  await expect(page.locator('fieldset')).toHaveAttribute('data-style', 'chips');
  expect(await spoken(page, 'radiogroup', 'Fruit')).toMatchObject({ description: 'Choose one more.', states: { invalid: 'true' } });
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('Choose one more.');
  // A warning is said too. It makes nothing invalid, and alarms nobody.
  await data(page, '/enough', { valid: false, severity: 'warning', message: 'Plums are late.' });
  expect(await spoken(page, 'radiogroup', 'Fruit')).toMatchObject({ description: 'Plums are late.', states: { invalid: 'false' } });
  await expect(page.getByText('Plums are late.')).toBeVisible();
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('');
  await send(page, picker());
  await expect(page.locator('fieldset')).toHaveAttribute('data-style', 'checkbox');
  expect(await spoken(page, 'radiogroup', 'Fruit')).toMatchObject({ description: '', states: { invalid: 'false' } });
});
