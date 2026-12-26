// Tabs, for a person with a mouse, with a keyboard only and with a screen reader, while the agent changes them.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']> }

type Body = Record<string, unknown>;
const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });
const tabs = (id: string, ...children: string[]): Body => ({ id, component: 'Tabs', tabs: children.map(child => ({ title: `Tab ${child}`, child })) });
const PARTS = [tabs('root', 'a', 'b', 'c'), text('a', 'in a'), { id: 'b', component: 'Entry', label: 'Note', value: { '@path': '/note' } }, text('c', 'in c')];
const draw = (page: Page, components: Body[] = PARTS): Promise<void> => page.evaluate(components => { globalThis.stage = rig.draw({ catalogId: rig.controls.id, components }); }, components);
const send = (page: Page, ...components: Body[]): Promise<void> => page.evaluate(components => globalThis.stage.send(rig.messages.components(components)), components);
/** The tab that is open and the one that has the focus, by title, and what is in the panels. The page shows what the renderer holds. */
const state = (page: Page): Promise<unknown[]> => page.evaluate(() => {
  rig.describeView(globalThis.stage.view);
  const { stage } = globalThis;
  return [stage.findAll('[role=tab][aria-selected=true]').map(({ textContent }) => textContent).join(), document.activeElement?.getAttribute('role') === 'tab' ? document.activeElement.textContent : document.activeElement?.localName, stage.findAll('[role=tabpanel]').map(({ textContent }) => textContent).join()];
});

test('the arrows, Home and End open a tab and go to it, and Tab goes past the others', async ({ page }) => {
  await draw(page);
  expect(await state(page)).toEqual(['Tab a', 'body', 'in a']);
  await page.keyboard.press('Tab');
  const go = async (...keys: string[]): Promise<unknown[]> => {
    const open: unknown[] = [];
    for (const key of keys) {
      await page.keyboard.press(key);
      const [selected, focus] = await state(page);
      expect(focus, key).toBe(selected);
      open.push(selected);
    }
    return open.map(each => String(each).slice(4));
  };
  expect(await go('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'Home', 'End', 'Home')).toEqual(['b', 'c', 'a', 'c', 'b', 'a', 'c', 'a']);
  // Other keys, and those of the browser, are not the tabs'.
  expect(await go('ArrowDown', 'ArrowUp', 'Shift+ArrowRight', 'Control+ArrowRight', 'x')).toEqual(['a', 'a', 'a', 'a', 'a']);
  // On the root: Firefox warns of a direction that only the body has.
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  expect(await go('ArrowLeft', 'ArrowRight', 'ArrowRight')).toEqual(['b', 'a', 'c']);
  await go('Home', 'ArrowLeft');
  // One stop for all of them, then the panel, then what is in it. There the arrows are the field's.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('tabpanel', { name: 'Tab b' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Tab');
  await page.keyboard.type('xy');
  for (const key of ['ArrowRight', 'Home', 'End']) await page.keyboard.press(key);
  await expect(page.getByLabel('Note')).toBeFocused();
  expect(await state(page)).toEqual(['Tab b', 'input', 'Note2']);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await state(page)).toEqual(['Tab b', 'Tab b', 'Note2']);
});

test('a screen reader hears tabs, which one is open, and what each one shows', async ({ page }) => {
  await draw(page);
  await page.getByRole('tab', { name: 'Tab c' }).click();
  await expect(page.locator('.a2ui-surface-content')).toMatchAriaSnapshot(`
    - tablist:
      - tab "Tab a"
      - tab "Tab b"
      - tab "Tab c" [selected]
    - tabpanel "Tab c": in c
  `);
  expect(await page.evaluate(() => {
    const [tab, panel] = [globalThis.stage.find('[aria-selected=true]'), globalThis.stage.find('[role=tabpanel]')];
    return [tab.getAttribute('aria-controls') === panel.id, panel.getAttribute('aria-labelledby') === tab.id, new Set(globalThis.stage.findAll('[id]').map(({ id }) => id)).size, globalThis.stage.findAll('[role=tab]').map(each => each.getAttribute('aria-selected'))];
  })).toEqual([true, true, 4, ['false', 'false', 'true']]);
});

test('an update while a person is in the tabs leaves the open one open, and one that takes it away opens the first', async ({ page }) => {
  await draw(page);
  await page.getByRole('tab', { name: 'Tab b' }).click();
  await page.getByLabel('Note').click();
  await page.keyboard.type('half a wo');
  await send(page, { id: 'root', component: 'Tabs', tabs: [{ title: 'First', child: 'a' }, { title: 'Second', child: 'b' }, { title: 'Third', child: 'c' }, { title: 'Fourth', child: 'a' }] }, text('a', 'new'));
  await page.keyboard.type('rd');
  expect([await state(page), await page.getByLabel('Note').inputValue()]).toEqual([['Second', 'input', 'Note11'], 'half a word']);
  // The focus stays on a tab whose title changes.
  await page.getByRole('tab', { name: 'Fourth' }).click();
  await send(page, tabs('root', 'a', 'b', 'c', 'a'));
  expect(await state(page)).toEqual(['Tab a', 'Tab a', 'new']);
  // The open one goes, and with it the only one that Tab reached.
  await send(page, tabs('root', 'a', 'b'));
  expect(await state(page)).toEqual(['Tab a', 'section', 'new']);
  expect(await page.evaluate(() => globalThis.stage.findAll('[role=tab]').map(({ tabIndex }) => tabIndex))).toEqual([0, -1]);
  await page.getByRole('tab', { name: 'Tab a' }).focus();
  await page.keyboard.press('ArrowRight');
  expect(await state(page)).toEqual(['Tab b', 'Tab b', 'Note11']);
  expect(await page.evaluate(() => globalThis.stage.codes())).toEqual([]);
});

test('tabs in a tab are their own', async ({ page }) => {
  await draw(page, [tabs('root', 'inner', 'c'), tabs('inner', 'a', 'c', 'last'), text('a', 'in a'), text('c', 'in c'), text('last', 'in last')]);
  await page.getByRole('tab', { name: 'Tab a' }).focus();
  await page.keyboard.press('End');
  expect(await state(page)).toEqual(['Tab inner,Tab last', 'Tab last', expect.stringContaining('in last')]);
  await page.keyboard.press('ArrowRight');
  expect(await state(page)).toEqual(['Tab inner,Tab a', 'Tab a', expect.stringContaining('in a')]);
});
