// Slider of the Basic Catalog: a number on a scale, written while the person moves it.
import type { Page } from '@playwright/test';
import { at, data, draw, expect, model, reports, send, test, text, type Body } from './support/page.js';
import { spoken, watch, written } from './support/basic.js';
import { pressGivesFocus } from './support/engine.js';
/** Whether the page kept each key from the browser. */
declare global { var prevented: boolean[] }

const slider = (more: Body = {}): Body => ({ id: 'level', component: 'Slider', label: 'Level', max: 100, value: at('/level'), ...more });
const start = (page: Page, more: Body = {}, level: unknown = 0): Promise<void> => draw(page, [{ id: 'root', component: 'Column', children: ['level', 'copy'] }, slider(more), text('copy', at('/level'))], { level });
const shown = async (page: Page): Promise<unknown> => [Number(await page.getByRole('slider').inputValue()), await page.locator('.a2ui-slider-value').textContent()];

/** Takes hold of the slider, and gives a way to move the hand to a part of its width. */
async function hold(page: Page): Promise<(part: number) => Promise<void>> {
  const { x, y, width, height } = (await page.getByRole('slider').boundingBox())!;
  // The middle of the thumb goes from half its width to half its width before the end.
  const move = (part: number): Promise<void> => page.mouse.move(x + 8 + (width - 16) * part, y + height / 2);
  await move(0);
  await page.mouse.down();
  return move;
}

test('an update that arrives in the middle of a drag shows at once, and the next move of the hand goes on from the hand', async ({ page }) => {
  await start(page, { steps: 10 });
  const move = await hold(page);
  await move(0.3);
  expect(await model(page)).toEqual({ level: 30 });
  await data(page, '/level', 90);
  expect(await shown(page)).toEqual([90, '90']);
  // So does another range.
  await send(page, slider({ max: 200, steps: 10 }));
  await move(0.6);
  expect([await model(page), await shown(page)]).toEqual([{ level: 120 }, [120, '120']]);
  await page.mouse.up();
  expect(await model(page)).toEqual({ level: 120 });
});

test('each step of a drag is written once, and whoever reads the path follows the hand', async ({ page }) => {
  await start(page, { steps: 4 });
  await watch(page, '/level');
  const move = await hold(page);
  const copies: unknown[] = [];
  for (const part of [0.05, 0.25, 0.3, 0.5, 0.75, 1, 0.5]) {
    await move(part);
    copies.push(await page.locator('[data-a2ui-id=copy]').textContent());
  }
  await page.mouse.up();
  expect(copies).toEqual(['0', '25', '25', '50', '75', '100', '50']);
  expect(await written(page)).toEqual([25, 50, 75, 100, 50]);
});

test('without steps the numbers are short, and both ends are reached', async ({ page }) => {
  await start(page, { min: 0.12345, max: 1 }, 0.5);
  await watch(page, '/level');
  const move = await hold(page);
  for (let part = 0; part < 1; part += 0.09) await move(part);
  await page.mouse.up();
  // Where a slider that was moved with the mouse has no focus, a person goes to it first.
  await page.getByRole('slider').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  const numbers = await written(page) as number[];
  expect(numbers.length).toBeGreaterThan(8);
  expect(numbers.slice(-2)).toEqual([1, 0.12345]);
  expect(numbers.slice(0, -1).filter(each => each !== 0.12345 && String(each).length > 6)).toEqual([]);
});

test('without steps an arrow key moves it by a hundredth of the range, however short that is, and from right to left the other way', async ({ page }) => {
  // By itself Firefox moves such a slider by a whole number: between zero and one there are the two ends, and nothing else.
  await start(page, { min: 0, max: 1 }, 0.35);
  await watch(page, '/level');
  await page.getByRole('slider').focus();
  for (const key of ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(key);
  expect([await written(page), await shown(page)]).toEqual([[0.36, 0.37, 0.36, 0.35, 0.34], [0.34, '0.34']]);
  // It stops at the ends, and the keys that go to them are the browser's own.
  await data(page, '/level', 0.995);
  await written(page);
  for (const key of ['ArrowRight', 'ArrowRight', 'Home', 'ArrowLeft', 'End']) await page.keyboard.press(key);
  expect(await written(page)).toEqual([1, 0, 1]);
  // A range of another size, where the page runs from right to left: the slider is turned, and so are the two keys along it.
  await page.evaluate(() => { globalThis.stage.host.dir = 'rtl'; });
  await send(page, slider({ min: -5, max: 5 }));
  await data(page, '/level', 0);
  await written(page);
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) await page.keyboard.press(key);
  expect(await written(page)).toEqual([0.1, 0.2, 0.1, 0.2, 0.1]);
});

test('without steps every key but the four arrows by themselves is left to the browser', async ({ page, browserName }) => {
  await start(page, {}, 50);
  await page.evaluate(() => { globalThis.prevented = []; document.addEventListener('keydown', ({ defaultPrevented }) => globalThis.prevented.push(defaultPrevented)); });
  await watch(page, '/level');
  await page.getByRole('slider').focus();
  // Ten hundredths in every browser.
  for (const key of ['PageUp', 'PageDown', 'PageDown', 'PageUp']) await page.keyboard.press(key);
  expect(await written(page)).toEqual([60, 50, 40, 50]);
  // The sound of the machine, whose keys have the names of a way too.
  for (const key of ['AudioVolumeUp', 'AudioVolumeDown']) await page.keyboard.press(key);
  expect(await written(page)).toEqual([]);
  // An arrow with one of these is a command, such as a page back. Chromium and WebKit move a slider by it as well.
  for (const key of ['Alt+ArrowLeft', 'Alt+ArrowRight', 'Control+ArrowLeft', 'Control+ArrowRight', 'Meta+ArrowLeft', 'Meta+ArrowRight']) await page.keyboard.press(key);
  expect(await written(page)).toEqual(browserName === 'firefox' ? [] : [49, 50, 49, 50, 49, 50]);
  expect(await page.evaluate(() => globalThis.prevented.includes(true))).toBe(false);
  // With the Shift key it is an arrow like any other.
  await page.keyboard.press('Shift+ArrowRight');
  expect([await written(page), await page.evaluate(() => globalThis.prevented.at(-1))]).toEqual([[51], true]);
});

test('steps that no decimal number has: the arrow keys reach each of them, the end too, and the reader hears the number beside it', async ({ page }) => {
  for (const [scale, numbers] of [
    [{ max: 100, steps: 3 }, [33.3333333333333, 66.6666666666667, 100]], [{ max: 10, steps: 3 }, [3.33333333333333, 6.66666666666667, 10]],
    [{ min: 0.1, max: 0.7, steps: 6 }, [0.2, 0.3, 0.4, 0.5, 0.6, 0.7]], [{ min: -1, max: 1, steps: 7 }, [-0.714285714285714, -0.428571428571429, -0.142857142857143, 0.142857142857143, 0.428571428571429, 0.714285714285714, 1]],
  ] as const) {
    await start(page, scale, scale.max);
    // The place of the slider is a hair away from the number, and the number is what is read out.
    await expect(page.getByRole('slider', { name: 'Level' })).toHaveAttribute('aria-valuetext', String(scale.max));
    await watch(page, '/level');
    await page.getByRole('slider').focus();
    await page.keyboard.press('Home');
    for (const _ of numbers) await page.keyboard.press('ArrowRight');
    expect(await written(page)).toEqual(['min' in scale ? scale.min : 0, ...numbers]);
    await page.evaluate(() => { globalThis.stage.view.dispose(); globalThis.stage.host.remove(); });
  }
});

test('a number outside the range, none, and a range without a length: the data stays as it was sent', async ({ page }) => {
  await start(page, { steps: 100 }, 150);
  expect([await shown(page), await model(page)]).toEqual([[100, '150'], { level: 150 }]);
  await page.getByRole('slider').focus();
  await page.keyboard.press('ArrowLeft');
  expect(await model(page)).toEqual({ level: 99 });
  await data(page, '/level', null);
  await expect(page.locator('.a2ui-slider-value')).toHaveText('');
  for (const range of [{ min: 100, max: 0, steps: 5 }, { min: 5, max: 5, steps: 5 }, { min: 5, max: 5 }]) {
    await send(page, slider(range));
    await data(page, '/level', 7);
    for (const key of ['ArrowRight', 'End', 'Home', 'ArrowLeft']) await page.keyboard.press(key);
    const move = await hold(page);
    await move(0.7);
    await page.mouse.up();
    expect([await model(page), await shown(page)]).toEqual([{ level: 7 }, [range.min, '7']]);
  }
  expect(await reports(page)).toEqual([]);
  // Zero steps are refused with the message, as the catalog says.
  await send(page, slider({ steps: 0 }));
  expect(await reports(page)).toEqual(['VALIDATION_FAILED level']);
});

test('its rule is said with the slider and beside it', async ({ page }) => {
  await start(page, { '@checks': [{ condition: at('/ok'), message: 'Too loud.' }] }, 80);
  expect(await spoken(page, 'slider', 'Level')).toMatchObject({ value: 80, description: 'Too loud.', states: { invalid: 'true', valuemin: 0, valuemax: 100 } });
  // A warning is said too. It makes nothing invalid, and alarms nobody.
  await data(page, '/ok', { valid: false, severity: 'warning', message: 'The neighbours sleep.' });
  expect(await spoken(page, 'slider', 'Level')).toMatchObject({ description: 'The neighbours sleep.', states: { invalid: 'false' } });
  await expect(page.getByText('The neighbours sleep.')).toBeVisible();
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('');
  await data(page, '/ok', true);
  expect(await spoken(page, 'slider', 'Level')).toMatchObject({ description: '', states: { invalid: 'false' } });
  await expect(page.locator('.a2ui-error[aria-live=polite]')).toHaveText('');
});

test('without a number it says so, to a stylesheet and to a reader, and a press where it stands writes that number', async ({ page, browserName }) => {
  await start(page, { steps: 10 }, null);
  await watch(page, '/level');
  const [level, target] = [page.locator('.a2ui-slider'), page.getByRole('slider', { name: 'Level' })];
  // What a reader says in place of the number. Chrome's own tree gives the number there, whatever stands in the attribute.
  const said = async (): Promise<unknown> => [await level.getAttribute('data-empty'), await target.getAttribute('aria-valuetext'), await page.locator('.a2ui-slider-value').textContent()];
  expect(await said()).toEqual(['true', '\u2013', '']);
  // A press on the label gives it the focus, and is no choice of a number.
  await page.locator('.a2ui-slider label span').click();
  // In Safari on macOS a slider gets no focus from a press, nor from one on its label.
  if (pressGivesFocus(browserName)) await expect(target).toBeFocused();
  expect(await written(page)).toEqual([]);
  await target.click();
  expect([await written(page), await said()]).toEqual([[50], [null, '50', '50']]);
  // With a number, a press there writes nothing again, and one elsewhere writes once.
  await target.click();
  expect(await written(page)).toEqual([]);
  await data(page, '/level', null);
  expect(await said()).toEqual(['true', '\u2013', '']);
  expect(await written(page)).toEqual([null]);
  const move = await hold(page);
  await page.mouse.up();
  await move(0);
  expect(await written(page)).toEqual([0]);
});
