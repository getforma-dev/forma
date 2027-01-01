// The page that a person goes through with a screen reader does what docs/design/agent-ui/A11Y-CHECK.md says of it.
import { expect, test } from './support/engine.js';
import { audit, toldOf } from './support/accessibility.js';
import { assertBuilt, open } from './support/page.js';

test.beforeAll(assertBuilt);

test('each step of the manual check finds what it names', async ({ page }) => {
  const problems: string[] = [];
  await open(page, 'listen.ts', problems);
  await page.clock.install();
  const press = async (name: string): Promise<void> => { await page.getByRole('button', { name }).click(); };
  expect(await toldOf(page, '[data-a2ui-id=name] input')).toMatchObject({ name: 'Your name', description: 'As it is in your passport. Enter your name.' });
  expect(await toldOf(page, '[data-a2ui-id=send]')).toMatchObject({ name: 'Send', description: 'Accept the terms first.' });
  expect((await audit(page)).violations).toEqual([]);
  // With the stylesheet as it is published: what a person hears is what an application ships, and what they see too.
  expect(await page.locator('.a2ui-surface').evaluate(frame => { const { borderTopStyle, borderTopWidth } = getComputedStyle(frame); return [borderTopStyle, borderTopWidth]; })).toEqual(['solid', '1px']);

  await page.getByRole('searchbox', { name: 'City' }).fill('ber');
  await page.clock.runFor(1_000);
  await expect(page.locator('.a2ui-count')).toHaveText('2 of 12');

  await press('Paint everything again in 5 seconds');
  await page.getByLabel('Your name').fill('Ada');
  await page.clock.runFor(5_000);
  await expect(page.getByLabel('Your name')).toBeFocused();
  await expect(page.getByLabel('Your name')).toHaveValue('Ada');

  await press('Take the name away in 5 seconds');
  await page.getByLabel('Your name').click();
  await page.clock.runFor(5_000);
  await expect(page.getByRole('region', { name: 'Travel helper' })).toBeFocused();
  await press('Start again');
  // The form is new content too. It is said before the updates begin, or both may come in one breath.
  await page.clock.runFor(10_000);

  await press('Send fifty updates in 5 seconds');
  await page.clock.runFor(12_000);
  await expect(page.locator('.a2ui-surface-news')).toHaveText('All 50 trips are compared.');
  await press('Add an offer in 5 seconds');
  await page.clock.runFor(12_000);
  await expect(page.locator('.a2ui-surface-news')).toHaveText('Travel helper: new content');
  await expect(page.getByText('Porto')).toBeVisible();

  await press('Write a long answer in 5 seconds');
  await page.clock.runFor(5_000 + 12 * 2_000);
  await expect(page.locator('[data-a2ui-id=status]')).toContainText('Here is what the agent found');
  await page.clock.runFor(10_000);
  await expect(page.locator('.a2ui-surface-news')).toHaveText(/^(There is a train to \w+ every day\. ?)+$/);
  expect(problems).toEqual([]);
});
