// Button of the Basic Catalog: one press is one action, and a failed rule says why nothing is sent.
import { expect, test } from './support/page.js';
import { at, data, draw, model, send, sent, spoken, text } from './support/choices.js';

const button = (more = {}) => ({ id: 'root', component: 'Button', child: 'label', action: { event: { name: 'order', context: { size: at('/size') } } }, ...more });
const LABEL = text('label', 'Order');

test('an update that arrives while the button is held down loses no press, and what is sent is what the data holds then', async ({ page }) => {
  await draw(page, [button(), text('label', at('/label'))], { size: 'small', label: 'Order small' });
  await page.getByRole('button').hover();
  await page.mouse.down();
  await data(page, '/size', 'large');
  await data(page, '/label', 'Order large');
  await send(page, button({ variant: 'primary' }));
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Order large' })).toBeFocused();
  expect(await sent(page)).toEqual([['order', { size: 'large' }]]);
  // A rule that fails in the middle of a press stops it.
  await page.mouse.down();
  await send(page, button({ '@checks': [{ condition: at('/ok'), message: 'Sold out.' }] }));
  await page.mouse.up();
  expect(await sent(page)).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Order large' })).toBeFocused();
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
  await target.click();
  expect(await count()).toBe(4);
  await page.keyboard.press('Space');
  expect(await count()).toBe(5);
  for (let turn = 0; turn < 5; turn += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(await count()).toBe(6);
  await page.keyboard.press('Enter');
  expect(await count()).toBe(7);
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
