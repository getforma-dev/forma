// The form for a question of the agent, as a person uses it: with a keyboard, with a screen reader and on a small screen.
import type { Page } from '@playwright/test';
import { expect, test as plain, typeParts } from './support/engine.js';
import type { Approval } from './pages/approval.js';
import { audit, reading, toldOf } from './support/accessibility.js';
import { open } from './support/page.js';
declare const approval: Approval;

const test = plain.extend<{ problems: string[] }>({
  problems: [async ({ page }, use) => {
    const problems: string[] = [];
    await open(page, 'approval.ts', problems);
    await use(problems);
    expect(problems).toEqual([]);
  }, { auto: true }],
});

const BOOKING = {
  id: 'i', reason: 'details', message: 'Shall I book the train to Porto?',
  responseSchema: {
    type: 'object', required: ['name', 'window', 'day'],
    properties: { name: { type: 'string', title: 'Name', description: 'As in your passport' }, window: { type: 'boolean', title: 'A seat at the window' }, day: { type: 'string', format: 'date', title: 'Day' }, seats: { type: 'integer', title: 'Seats', minimum: 1, maximum: 4 } },
  },
};
const asks = (page: Page, ...questions: object[]): Promise<void> => page.evaluate(questions => approval.asks(...questions), questions);
const last = (page: Page): Promise<unknown> => page.evaluate(() => approval.answers.at(-1));
const focused = (page: Page): Promise<string> => page.evaluate(() => {
  const at = document.activeElement as HTMLInputElement;
  return at.labels?.[0]?.textContent ?? at.textContent ?? '';
});
/** Until a form takes a press: nothing on it says so. The page's own clock, so that it comes after the page's timer. */
const settled = (page: Page): Promise<unknown> => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
const sentence = (page: Page) => page.locator('.a2ui-questions-text');

test('a screen reader is told who asks, what is asked, and what is wrong', async ({ page }) => {
  await asks(page, BOOKING);
  await expect(sentence(page)).toHaveText('Reports assistant is waiting for your answer.');
  expect(await toldOf(page, '.a2ui-questions-text')).toMatchObject({ role: 'status', states: { live: 'polite' } });
  await settled(page);
  const [frame, ...inside] = await reading(page);
  expect(frame).toBe('region "Reports assistant"');
  const lines = inside.map(line => line.trim());
  for (const line of [
    'StaticText "Shall I book the train to Porto?"', 'textbox "Name" (As in your passport)', 'radiogroup "A seat at the window"', 'radio "Yes" [checked=false]', 'radio "No" [checked=false]', 'textbox "Seats (optional)"', 'button "Send"', 'button "Decline"',
  ]) expect(lines).toContain(line);
  expect(lines.some(line => line.startsWith('Date "Day"'))).toBe(true);

  await page.getByLabel('Seats (optional)').fill('9');
  await page.getByRole('button', { name: 'Send' }).click();
  // The first that is wrong has the person, and says why.
  expect(await focused(page)).toBe('Name');
  await expect(page.locator('[data-a2ui-id=field0]')).toContainText('Please answer this.');
  expect(await toldOf(page, '[data-a2ui-id=field0] input')).toMatchObject({ states: { invalid: 'true' } });
  expect(await toldOf(page, '[data-a2ui-id=field3] input')).toMatchObject({ states: { invalid: 'true' } });
  await expect(page.locator('[data-a2ui-id=field3]')).toContainText('Please enter 4 or less.');
  expect(await page.evaluate(() => approval.answers.length)).toBe(1);

  const { violations, passes } = await audit(page);
  expect(violations).toEqual([]);
  expect(passes.length).toBeGreaterThan(5);
});

test('a person with only a keyboard answers, hears that it was sent, and is where the form stood', async ({ page, browserName }) => {
  await page.getByRole('button', { name: 'Before' }).focus();
  await asks(page, BOOKING);
  // A question does not take the focus by itself.
  expect(await focused(page)).toBe('Before');
  await settled(page);
  await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('Name');
  await page.keyboard.type('Ada');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  expect(await page.getByLabel('Yes').isChecked()).toBe(true);
  await page.keyboard.press('Tab');
  await typeParts(page, browserName, '06', '12', '2027');
  const send = page.getByRole('button', { name: 'Send' });
  for (let step = 0; step < 6 && !(await send.evaluate(button => button === document.activeElement)); step += 1) await page.keyboard.press('Tab');
  await page.evaluate(() => { approval.works = 1_500; });
  await page.keyboard.press('Enter');
  await expect(sentence(page)).toHaveText('Your answer was sent.');
  await expect(sentence(page)).toBeFocused();
  await expect(page.locator('.a2ui-surface')).toHaveCount(0);
  // It goes when the agent is done, and the person stays where they are: the next Tab goes on from here.
  await expect(sentence(page)).toHaveText('');
  await expect(sentence(page)).toBeFocused();
  expect(await last(page)).toEqual([{ interruptId: 'i', status: 'resolved', payload: { name: 'Ada', window: true, day: '2027-06-12' } }]);
});

test('half a date is not left out without a word', async ({ page }) => {
  await asks(page, { ...BOOKING, responseSchema: { type: 'object', properties: { day: { type: 'string', format: 'date', title: 'Day' } } } });
  const send = page.getByRole('button', { name: 'Send' });
  await settled(page);
  await page.locator('input[type=date]').focus();
  await page.keyboard.type('06');
  await send.click();
  await expect(page.locator('input[type=date]')).toBeFocused();
  expect(await page.evaluate(() => approval.answers.length)).toBe(1);
  await page.keyboard.press('Backspace');
  await send.click();
  await expect.poll(() => last(page)).toEqual([{ interruptId: 'i', status: 'resolved', payload: {} }]);
});

test.describe('in Los Angeles', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  test('a moment that a person picks goes out with the zone of their clock', async ({ page }) => {
    await asks(page, { ...BOOKING, responseSchema: { type: 'object', required: ['at'], properties: { at: { type: 'string', format: 'date-time', title: 'At' } } } });
    await page.locator('input[type=datetime-local]').fill('2027-06-12T09:30');
    await settled(page);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect.poll(async () => JSON.stringify(await last(page))).toMatch(/"at":"2027-06-12T09:30:00-07:00"/);
  });
});

test('a double click answers one question, and not the next one that comes in its place', async ({ page }) => {
  await asks(page, { id: 'i', reason: 'approval', message: 'Rename it?' });
  await page.evaluate(() => { approval.next.push([{ id: 'j', reason: 'approval', message: 'Delete everything?' }]); });
  const approve = page.getByRole('button', { name: 'Approve' });
  await settled(page);
  const box = (await approve.boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + 5);
  await expect(page.getByText('Delete everything?')).toBeVisible();
  await page.mouse.click(box.x + 5, box.y + 5);
  expect(await page.evaluate(() => approval.answers.length)).toBe(2);
  await settled(page);
  await approve.click();
  await expect.poll(() => last(page)).toEqual([{ interruptId: 'j', status: 'resolved' }]);
});

test('a double click on an answer keeps it, and one on Change only opens the question again', async ({ page }) => {
  await asks(page, { id: 'i', reason: 'approval', message: 'Delete the spring report?' }, { id: 'j', reason: 'approval', message: 'Delete the autumn report?' });
  const first = page.getByRole('region', { name: 'question 1 of 2' });
  const twice = async (name: string): Promise<void> => {
    const button = first.getByRole('button', { name });
    await settled(page);
    const box = (await button.boundingBox())!;
    await page.mouse.dblclick(box.x + 5, box.y + 5);
  };
  await twice('Approve');
  await expect(first.getByText('Approve: this is sent when every question has its answer.')).toBeVisible();
  // Approve stands where Change stood.
  await twice('Change');
  await expect(first.getByRole('button', { name: 'Approve' })).toBeEnabled();
  await expect(first.getByText('this is sent when')).toHaveCount(0);
  await settled(page);
  await page.getByRole('region', { name: 'question 2 of 2' }).getByRole('button', { name: 'Decline' }).click();
  await settled(page);
  await first.getByRole('button', { name: 'Decline' }).click();
  await expect.poll(() => last(page)).toEqual([{ interruptId: 'i', status: 'cancelled' }, { interruptId: 'j', status: 'cancelled' }]);
});

test('the form fits a narrow screen, and after a run that failed it stands again with what was entered', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 700 });
  await asks(page, BOOKING, { id: 'j', reason: 'approval', message: 'And back?' });
  await page.getByLabel('Name').fill('Ada');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(280);
  await page.getByLabel('Yes').check();
  await page.locator('input[type=date]').fill('2027-06-12');
  await page.evaluate(() => { approval.next.push('error'); });
  await settled(page);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Send: this is sent when every question has its answer.')).toBeVisible();
  await settled(page);
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(sentence(page)).toHaveText('It is not certain that your answer arrived. Look at the page before you send it again.');
  await settled(page);
  await page.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('Ada');
  await expect(page.locator('input[type=date]')).toHaveValue('2027-06-12');
});
