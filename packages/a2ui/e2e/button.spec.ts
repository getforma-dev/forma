// Button of the Basic Catalog: one press is one action, and a failed rule says why nothing is sent.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { at, data, draw, expect, model, send, sent, test, text } from './support/page.js';
import { spoken } from './support/basic.js';
import { pressAndStay, pressGivesFocus } from './support/engine.js';

const button = (more = {}) => ({ id: 'root', component: 'Button', child: 'label', action: { event: { name: 'order', context: { size: at('/size') } } }, ...more });
const LABEL = text('label', 'Order');
declare const rig: Rig;
declare global { var ran: number }

/** The nth click of a row where the mouse is, as a system counts them: each soon after the last one, wherever that landed. */
async function press(page: Page, nth: number): Promise<void> {
  await page.mouse.down({ clickCount: nth });
  await page.mouse.up({ clickCount: nth });
}
const names = async (page: Page): Promise<unknown[]> => (await sent(page) as [string, unknown][]).map(([name]) => name);

test('new text, new data and a new look while the button is held down lose no press, and what is sent is what the data holds then', async ({ page, browserName }) => {
  await draw(page, [button(), text('label', at('/label'))], { size: 'small', label: 'Order small' });
  await page.getByRole('button').hover();
  await page.mouse.down();
  await data(page, '/size', 'large');
  await data(page, '/label', 'Order large');
  await send(page, button({ variant: 'primary' }));
  await page.mouse.up();
  // Safari on macOS gives a button that is pressed no focus, so there is none to keep.
  if (pressGivesFocus(browserName)) await expect(page.getByRole('button', { name: 'Order large' })).toBeFocused();
  expect(await sent(page)).toEqual([['order', { size: 'large' }]]);
  // A rule that fails in the middle of a press stops it.
  await page.mouse.down();
  await send(page, button({ '@checks': [{ condition: at('/ok'), message: 'Sold out.' }] }));
  await page.mouse.up();
  expect(await sent(page)).toHaveLength(1);
  if (pressGivesFocus(browserName)) await expect(page.getByRole('button', { name: 'Order large' })).toBeFocused();
});

test('one press sends one action: a click, a double click, Space, Enter, and Enter held down', async ({ page }) => {
  await draw(page, [button(), LABEL], { size: 's' });
  const target = page.getByRole('button', { name: 'Order' });
  const count = async (): Promise<number> => (await sent(page)).length;
  await target.click();
  expect(await count()).toBe(1);
  await target.dblclick();
  expect(await count()).toBe(2);
  // Two presses, one after the other, are two.
  await target.click();
  await pressAndStay(target);
  expect(await count()).toBe(4);
  await page.keyboard.press('Space');
  expect(await count()).toBe(5);
  for (let turn = 0; turn < 5; turn += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(await count()).toBe(6);
  await page.keyboard.press('Enter');
  expect(await count()).toBe(7);
});

test('a steady row of clicks: only the second one, which makes a double click, is dropped', async ({ page }) => {
  await draw(page, [button(), LABEL], { size: 's' });
  await page.getByRole('button').hover();
  const counts: number[] = [];
  for (let nth = 1; nth <= 6; nth += 1) {
    await press(page, nth);
    counts.push((await sent(page)).length);
  }
  expect(counts).toEqual([1, 1, 2, 3, 4, 5]);
});

test('a function that runs here counts every click', async ({ page }) => {
  await draw(page, [button({ action: { functionCall: { '@call': 'required', args: { value: 1 } } } }), LABEL]);
  await page.evaluate(() => {
    globalThis.ran = 0;
    Object.assign(rig.basicCatalog.functions.required!, { execute: () => { globalThis.ran += 1; return true; } });
  });
  await page.getByRole('button').hover();
  for (let nth = 1; nth <= 5; nth += 1) await press(page, nth);
  expect(await page.evaluate(() => globalThis.ran)).toBe(5);
});

test('a second click is sent when the first one was not this action of this button', async ({ page }) => {
  const checks = { '@checks': [{ condition: at('/ok'), message: 'Not yet.' }] };
  const other = { id: 'other', component: 'Button', child: 'label', action: { event: { name: 'other' } } };
  const stand = (child: string) => ({ id: 'root', component: 'Card', child });
  const order = { ...button(checks), id: 'order' };
  await draw(page, [stand('order'), order, other, LABEL], { size: 's', ok: true });
  await page.getByRole('button').hover();
  // Sent once, long ago. Then the first click is refused, and the second is not.
  await press(page, 1);
  await data(page, '/ok', false);
  await press(page, 1);
  await data(page, '/ok', true);
  await press(page, 2);
  expect(await names(page)).toEqual(['order', 'order']);
  // Another button takes its place.
  await press(page, 1);
  await send(page, stand('other'));
  await press(page, 2);
  expect(await names(page)).toEqual(['order', 'order', 'order', 'other']);
  // The same button with another action. An update that says the same again makes no other of it.
  await press(page, 1);
  await send(page, { ...other, action: { event: { name: 'next' } } });
  await press(page, 2);
  await press(page, 1);
  await send(page, { ...other, variant: 'primary', action: { event: { name: 'next' } } });
  await press(page, 2);
  expect((await names(page)).slice(4)).toEqual(['other', 'next', 'next']);
});

test('a click elsewhere in between: a button that was pressed before gets the second click', async ({ page }) => {
  const row = (...children: string[]) => ({ id: 'root', component: 'Row', children });
  await draw(page, [row('order'), { ...button(), id: 'order' }, LABEL, text('words', 'Some words')], { size: 's' });
  const { x, y } = (await page.getByRole('button').boundingBox())!;
  await page.mouse.move(x + 12, y + 8);
  await press(page, 1);
  // The same button stays, and the words stand where it stood when the next row of clicks starts.
  await send(page, row('words', 'order'));
  await page.mouse.move(x + 12, y + 2);
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button'), [x + 12, y + 2] as const)).toBeNull();
  await press(page, 1);
  await send(page, row('order', 'words'));
  await page.mouse.move(x + 12, y + 8);
  await press(page, 2);
  expect(await sent(page)).toHaveLength(2);
});

test('a double click opens one window', async ({ page, context }) => {
  await draw(page, [button({ action: { functionCall: { '@call': 'openUrl', args: { url: 'https://example.com/a' } } } }), LABEL]);
  const opened = context.waitForEvent('page');
  await page.getByRole('button').dblclick();
  await opened;
  await page.waitForTimeout(200);
  expect(context.pages()).toHaveLength(2);
});

test('a failed rule: nothing is sent however it is pressed, the Tab key still finds the button, and the reason is seen and read out', async ({ page }) => {
  const checks = [{ condition: at('/agreed'), message: 'Accept the terms first.' }, { condition: at('/note') }];
  await draw(page, [button({ '@checks': checks }), LABEL], { size: 's', agreed: false });
  const target = page.getByRole('button', { name: 'Order' });
  await page.keyboard.press('Tab');
  await expect(target).toBeFocused();
  await expect(target).toBeDisabled();
  await expect(page.getByText('Accept the terms first.')).toBeVisible();
  // The reason stands in the button, and is no part of its name.
  expect(await spoken(page, 'button', 'Order')).toMatchObject({ description: 'Accept the terms first.', states: { disabled: true, focusable: true } });
  await target.click({ force: true });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await target.evaluate(element => (element as HTMLElement).click());
  expect(await sent(page)).toEqual([]);
  // It lets go at once, where the person stands. A warning is said, and stops nobody.
  await data(page, '/note', { valid: false, severity: 'warning', message: 'It takes a week.' });
  await data(page, '/agreed', true);
  await expect(target).toBeFocused();
  await expect(target).toBeEnabled();
  const { description, states } = await spoken(page, 'button', 'Order');
  expect([description, states.disabled ?? false]).toEqual(['It takes a week.', false]);
  await page.keyboard.press('Enter');
  expect(await sent(page)).toEqual([['order', { size: 's' }]]);
});

test('any component may stand in it, and a control inside has its press for itself', async ({ page }) => {
  await draw(page, [button({ child: 'row' }), { id: 'row', component: 'Row', children: ['label', 'inner', 'box'] }, LABEL,
    { id: 'inner', component: 'Button', child: 'what', action: { event: { name: 'explain' } } }, text('what', 'What is this?'), { id: 'box', component: 'CheckBox', label: 'Gift', value: at('/gift') }], { size: 's' });
  await page.getByText('Order').click();
  await page.getByText('What is this?').click();
  // A browser may keep a press on a control inside a button from it, so this one is a script's.
  await page.locator('[data-a2ui-id=box] input').evaluate(input => (input as HTMLElement).click());
  expect([await sent(page), await model(page)]).toEqual([[['order', { size: 's' }], ['explain', {}]], { size: 's', gift: true }]);
});

test('its look is a word of the catalog that a stylesheet can reach', async ({ page }) => {
  await draw(page, [button(), LABEL], { size: 's' });
  const looks: unknown[] = [];
  for (const more of [{}, { variant: 'primary' }, { variant: 'borderless' }, {}]) {
    await send(page, button(more));
    looks.push(await page.getByRole('button').getAttribute('data-variant'));
  }
  expect(looks).toEqual(['default', 'primary', 'borderless', 'default']);
});
