// A page that stays open while its thread is said to it again: a second tab at the head of its next run, and a page
// that asks for its thread. What a person typed stays where a surface says what it said, a surface that says something
// else is made anew, and one that the thread has no more goes. The steps are tests/fixtures/second-tab.json, which the
// test page of `forma-a2ui` is held to as well (crates/forma-a2ui/tests/testing.rs, `SurfacePage` in src/testing.rs):
// a test of an agent then sees in a field what a person has in it. Here the page is a real one, with a client, the
// bridge and the surfaces, and a person who types on a keyboard.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/engine.js';
import type { Conversation } from './pages/conversation.js';
import { open } from './support/page.js';
declare const conversation: Conversation;

interface Step {
  what: string;
  events: Record<string, unknown>[];
  has: { titles: Record<string, string>; fields: Record<string, string>; in?: string };
  types: { field: string; text: string; leaves?: boolean }[];
}
const file = JSON.parse(readFileSync(resolve(import.meta.dirname, '../tests/fixtures/second-tab.json'), 'utf8')) as { fields: Record<string, unknown>; steps: Step[] };

/** The label of the field that the person is in. */
const isIn = (page: Page): Promise<string | null> => page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.labels?.[0]?.textContent ?? null);

test('a page that is sent its thread again keeps what a person typed where the thread says the same', async ({ page }) => {
  const problems: string[] = [];
  await open(page, 'conversation.ts', problems);
  await page.evaluate(() => { conversation.current = conversation.start(); });
  expect(file.steps).toHaveLength(10);
  let keptWhatWasTyped = 0;

  for (const { what, events, has, types } of file.steps) {
    await page.evaluate(events => conversation.current!.run({ events, pause: 0, bytes: 1_000_000 }), events);

    // One frame for each surface that the step names, with its title, and no other.
    await expect(page.locator('main .a2ui-surface-content'), what).toHaveCount(Object.keys(has.titles).length);
    for (const title of Object.values(has.titles)) await expect(page.getByText(title, { exact: true }), what).toBeVisible();
    for (const label of Object.keys(file.fields)) {
      const field = page.getByLabel(label, { exact: true });
      if (label in has.fields) {
        await expect(field, `${what}: ${label}`).toHaveValue(has.fields[label]!);
        keptWhatWasTyped += Number(has.fields[label] !== '');
      } else await expect(field, `${what}: ${label}`).toHaveCount(0);
    }
    // The person who was typing is still in the field, with the cursor behind what they typed.
    if (has.in !== undefined) {
      expect(await isIn(page), what).toBe(has.in);
      const length = has.fields[has.in]!.length;
      expect(await page.evaluate(() => [(document.activeElement as HTMLInputElement).selectionStart, (document.activeElement as HTMLInputElement).selectionEnd]), what).toEqual([length, length]);
    }

    for (const { field, text, leaves } of types) {
      // A person who is in the field goes on where they were. Anybody else goes to its end first.
      if (await isIn(page) !== field) {
        await page.getByLabel(field, { exact: true }).click();
        await page.keyboard.press('End');
      }
      await page.keyboard.type(text);
      // Away from the field, to nothing that takes the focus.
      if (leaves) await page.locator('body').click({ position: { x: 1, y: 1 } });
    }
  }
  // As many as the test page of the crate finds.
  expect(keptWhatWasTyped).toBe(11);
  expect([problems, await page.evaluate(() => [conversation.current!.errors, conversation.current!.reports])]).toEqual([[], [[], []]]);
});
