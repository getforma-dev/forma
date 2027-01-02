// CheckBox of the Basic Catalog: a press is a yes or a no in the data.
import { at, data, draw, expect, model, reports, test, text } from './support/page.js';
import { spoken, watch, written } from './support/basic.js';

const FORM = [{ id: 'root', component: 'Column', children: ['box', 'copy'] }, { id: 'box', component: 'CheckBox', label: 'I agree', value: at('/agreed') }, text('copy', at('/agreed'))];

test('an update that arrives while the person is on it shows at once, and the next press starts from what they see', async ({ page }) => {
  await draw(page, FORM, { agreed: false });
  const box = page.getByRole('checkbox', { name: 'I agree' });
  await box.focus();
  await data(page, '/agreed', true);
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  await page.keyboard.press('Space');
  expect(await model(page)).toEqual({ agreed: false });
  // In the middle of a press.
  await box.hover();
  await page.mouse.down();
  await data(page, '/agreed', true);
  await page.mouse.up();
  await expect(box).not.toBeChecked();
  expect(await model(page)).toEqual({ agreed: false });
});

test('a press on the box, a press on its words and the Space key each write once, and whoever reads the path follows', async ({ page }) => {
  await draw(page, FORM);
  await watch(page, '/agreed');
  const box = page.getByRole('checkbox');
  const ways = [() => box.click(), async () => { await page.getByText('I agree').click(); await box.focus(); }, () => page.keyboard.press('Space'), () => page.getByText('I agree').dblclick()];
  const steps: unknown[] = [];
  for (const press of ways) {
    await press();
    steps.push([await written(page), await box.isChecked(), await page.locator('[data-a2ui-id=copy]').textContent()]);
  }
  expect(steps).toEqual([[[true], true, 'true'], [[false], false, 'false'], [[true], true, 'true'], [[false, true], true, 'true']]);
  expect(await reports(page)).toEqual([]);
});

test('what is no yes or no is read by the table of the standard, and written only by a press', async ({ page }) => {
  await draw(page, FORM);
  const box = page.getByRole('checkbox');
  const seen: unknown[] = [];
  for (const value of ['TRUE', 'false', 'yes', 1, 0, null, { valid: true }, [true]]) {
    await data(page, '/agreed', value);
    seen.push(await box.isChecked());
  }
  expect(seen).toEqual([true, false, false, true, false, false, true, false]);
  expect(await model(page)).toEqual({ agreed: [true] });
  await box.click();
  expect(await model(page)).toEqual({ agreed: true });
});

test('its rule is said with the box and beside it, as an error once the person took the tick away, and goes when the box is checked', async ({ page }) => {
  await draw(page, [{ ...FORM[1]!, id: 'root', '@checks': [{ condition: at('/agreed'), message: 'Please agree.' }] }], { agreed: false });
  expect(await spoken(page, 'checkbox', 'I agree')).toMatchObject({ description: 'Please agree.', states: { invalid: 'false', checked: 'false' } });
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('');
  await page.getByRole('checkbox').dblclick();
  expect(await spoken(page, 'checkbox', 'I agree')).toMatchObject({ description: 'Please agree.', states: { invalid: 'true', checked: 'false' } });
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('Please agree.');
  // It is still theirs to change: only an action waits for a rule.
  await page.getByRole('checkbox').click();
  expect(await spoken(page, 'checkbox', 'I agree')).toMatchObject({ description: '', states: { invalid: 'false', checked: 'true' } });
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('');
  // A warning is said too. It makes nothing invalid, and alarms nobody.
  await data(page, '/agreed', { valid: false, severity: 'warning', message: 'You agreed before.' });
  expect(await spoken(page, 'checkbox', 'I agree')).toMatchObject({ description: 'You agreed before.', states: { invalid: 'false' } });
  await expect(page.getByText('You agreed before.')).toBeVisible();
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('');
});

test('a value that is bound to nothing stays with the person, and nothing is written', async ({ page }) => {
  await draw(page, [{ ...FORM[1]!, id: 'root', value: false }], { other: 1 });
  await page.getByRole('checkbox').click();
  await expect(page.getByRole('checkbox')).toBeChecked();
  expect(await model(page)).toEqual({ other: 1 });
});
