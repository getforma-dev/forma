// The dialog of a surface, for a person with a mouse, with a keyboard only and with a screen reader, and against an agent
// that means harm.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
import { boxStyle, chromeSession, pressGivesFocus } from './support/engine.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']>; var gone: WeakRef<Element>[] }

type Body = Record<string, unknown>;
const at = (path: string): Body => ({ '@path': path });
const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });
const column = (id: string, ...children: string[]): Body => ({ id, component: 'Column', children });
const field = (id: string, label = id): Body => ({ id, component: 'Entry', label, value: at(`/${id}`) });
const button = (id: string, label = id): Body[] => [{ id, component: 'Button', child: `${id}_label`, action: { event: { name: id } } }, text(`${id}_label`, label)];
const modal = (id: string, trigger: string, content: string): Body => ({ id, component: 'Modal', trigger, content });

/** Fields around a dialog that has two of its own, and a page around the surface. */
const FORM = [column('root', 'before', 'modal', 'after'), field('before'), field('after'), modal('modal', 'open', 'inside'), ...button('open', 'Open details'), column('inside', 'first', 'second'), field('first'), field('second')];
async function draw(page: Page, components: Body[] = FORM, label?: string): Promise<void> {
  await page.evaluate(([components, label]) => {
    const [above, below] = ['Above', 'Below'].map(name => Object.assign(document.createElement('button'), { textContent: name, type: 'button' }));
    document.body.append(above!);
    globalThis.stage = rig.draw({ catalogId: rig.controls.id, components }, label === undefined ? {} : { label });
    document.body.append(below!);
  }, [components, label] as const);
}
const send = (page: Page, ...components: Body[]): Promise<void> => page.evaluate(components => globalThis.stage.send(rig.messages.components(components)), components);
/** What has the focus, by its name. And the page still shows what the renderer holds. */
const focused = (page: Page): Promise<string> => page.evaluate(() => {
  rig.describeView(globalThis.stage.view);
  const now = document.activeElement as HTMLInputElement;
  return now.labels?.[0]?.textContent || (now.localName === 'button' ? now.textContent : '') || `<${now.localName}>`;
});
const tab = async (page: Page, times: number, key = 'Tab'): Promise<string[]> => {
  const seen: string[] = [];
  for (let step = 0; step < times; step += 1) {
    await page.keyboard.press(key);
    seen.push(await focused(page));
  }
  return seen;
};
/** What Chrome tells a screen reader, as role and name. */
const heard = async (page: Page): Promise<string[]> => {
  const session = await chromeSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  return nodes.filter(({ ignored }) => !ignored).map(({ role, name }) => `${String(role?.value)} ${String(name?.value ?? '')}`.trim());
};
const dialogs = (page: Page) => page.locator('dialog');
const openByMouse = (page: Page, name = 'Open details'): Promise<void> => page.getByRole('button', { name }).click();

test('a person with only a keyboard opens it, goes round in it, closes it, and is where they were', async ({ page }) => {
  await draw(page);
  expect(await tab(page, 3)).toEqual(['Above', 'before', 'Open details']);
  await page.keyboard.press('Enter');
  // The dialog itself has the focus, so its name is read out, and a key that is held down does not close it again.
  expect(await focused(page)).toBe('<dialog>');
  await expect(page.getByRole('dialog', { name: 'Open details' })).toBeFocused();
  expect(await tab(page, 4)).toEqual(['Close', 'first', 'second', 'Close']);
  expect(await tab(page, 4, 'Shift+Tab')).toEqual(['second', 'first', 'Close', 'second']);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  expect(await focused(page)).toBe('Open details');
  // Backwards from the dialog itself, and out by its own button.
  await page.keyboard.press('Space');
  expect(await tab(page, 1, 'Shift+Tab')).toEqual(['second']);
  expect(await tab(page, 1)).toEqual(['Close']);
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog')).toHaveCount(0);
  expect(await focused(page)).toBe('Open details');
  expect(await tab(page, 2)).toEqual(['after', 'Below']);
  expect(await page.evaluate(() => [globalThis.stage.actions.map(({ name }) => name), globalThis.stage.codes(), document.querySelectorAll('[inert]').length, globalThis.stage.find('.a2ui-surface-content').getAttribute('style'), globalThis.stage.find('.a2ui-surface-label').getAttribute('style')]))
    .toEqual([['open', 'open'], [], 0, await boxStyle(page), '']);
});

test('a press that is held down opens it once and does not close it', async ({ page }) => {
  await draw(page);
  await page.getByRole('button', { name: 'Open details' }).focus();
  await page.keyboard.down('Enter');
  for (let times = 0; times < 5; times += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(dialogs(page)).toHaveCount(1);
  expect(await page.evaluate(() => globalThis.stage.actions.length)).toBe(1);
});

test('the rest of the surface cannot be reached, what arrives meanwhile included, and the page around it can', async ({ page }) => {
  await draw(page);
  await openByMouse(page);
  await send(page, column('root', 'before', 'late', 'modal', 'after', 'late_form'), ...button('late', 'Late'), column('late_form', 'late_field'), field('late_field'));
  const reach = await page.evaluate(() => globalThis.stage.findAll('button, input').map(each => {
    const { left, top, width, height } = each.getBoundingClientRect();
    each.focus();
    return [(each as HTMLInputElement).labels?.[0]?.textContent || each.textContent, document.activeElement === each, document.elementFromPoint(left + width / 2, top + height / 2) === each];
  }));
  expect(Object.fromEntries(reach.map(([name, ...how]) => [name, how]))).toEqual({
    before: [false, false], Late: [false, false], 'Open details': [false, false], after: [false, false], late_field: [false, false], Close: [true, true], first: [true, true], second: [true, true],
  });
  // A screen reader is told of the dialog, of the label, and of the page around the surface.
  const tree = await heard(page);
  for (const there of ['button Above', 'button Below', 'region Assistant', 'StaticText Assistant', 'dialog Open details', 'button Close', 'textbox first']) expect(tree).toContain(there);
  expect(tree.filter(each => /before|Late|after|late_field|button Open/.test(each))).toEqual([]);

  // The page: by pointer, and then the keys are its own.
  await page.getByRole('button', { name: 'Below' }).click();
  expect(await focused(page)).toBe('Below');
  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(1);
  // From the page a person comes in at the end they come from.
  expect(await tab(page, 1, 'Shift+Tab')).toEqual(['second']);
  await page.getByRole('button', { name: 'Above' }).focus();
  expect(await tab(page, 1)).toEqual(['Close']);
  await page.keyboard.press('Escape');
  await expect(page.locator('[inert]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Late' }).click();
  expect(await focused(page)).toBe('Late');
});

test('an update while a person types in the dialog leaves them there, and one that takes the dialog away puts them in a sensible place', async ({ page, browserName }) => {
  await draw(page);
  await openByMouse(page);
  await page.getByLabel('first').click();
  await page.keyboard.type('half a wo');
  await send(page, column('inside', 'note', 'second', 'first'), text('note', 'new'), column('root', 'modal', 'before'));
  await page.evaluate(() => globalThis.stage.send(rig.messages.data('/first', 'from the agent')));
  await page.keyboard.type('rd');
  expect([await focused(page), await page.getByLabel('first').inputValue()]).toEqual(['first', 'half a word']);

  // What had the focus goes. The keys are still the dialog's.
  await send(page, column('inside', 'note'));
  expect(await page.evaluate(() => [document.activeElement?.matches('dialog .a2ui-column'), document.activeElement?.getAttribute('data-a2ui-id')])).toEqual([true, 'inside']);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  expect(await focused(page)).toBe('Open details');

  // The button that opened it is another one by now.
  await openByMouse(page);
  await send(page, modal('modal', 'other', 'inside'), ...button('other', 'Another'));
  await page.keyboard.press('Escape');
  await expect.poll(() => focused(page)).toBe('Another');

  // Of two buttons, the one that was pressed.
  await send(page, modal('modal', 'both', 'inside'), column('both', 'open', 'other'), ...button('open', 'Open details'));
  await openByMouse(page, 'Another');
  await page.keyboard.press('Escape');
  // Safari on macOS gives a button that is pressed no focus, so nothing says which of the two it was. Both open the same
  // dialog, and the person is at the first of them.
  await expect.poll(() => focused(page)).toBe(pressGivesFocus(browserName) ? 'Another' : 'Open details');

  // The whole component goes, and the dialog with it.
  await openByMouse(page, 'Another');
  await send(page, column('root', 'before'));
  await expect(page.locator('dialog, .a2ui-surface-layer, [inert]')).toHaveCount(0);
  await expect(page.locator('.a2ui-surface')).toBeFocused();
  expect(await tab(page, 1)).toEqual(['before']);

  // Something that contains the surface has the focus after a click on the label, so that is nowhere.
  await page.evaluate(() => { document.querySelector('main')!.tabIndex = -1; });
  await send(page, column('root', 'before', 'modal'));
  await openByMouse(page, 'Another');
  await page.locator('main').focus();
  expect(await focused(page)).toBe('<main>');
  await send(page, column('root', 'before'));
  await expect(page.locator('.a2ui-surface')).toBeFocused();

  // And nobody is taken away from the page around the surface.
  await send(page, column('root', 'before', 'modal'));
  await openByMouse(page, 'Another');
  await page.getByRole('button', { name: 'Below' }).focus();
  await send(page, column('root', 'before'));
  await expect(page.locator('dialog, [inert]')).toHaveCount(0);
  expect(await focused(page)).toBe('Below');
});

test('a dialog in a dialog: the inner one alone can be used, and each closes back to the one before', async ({ page }) => {
  await draw(page, [column('root', 'outer', 'last'), field('last'), modal('outer', 'open_outer', 'outer_body'), ...button('open_outer', 'Outer'), column('outer_body', 'outer_field', 'inner'), field('outer_field'),
    modal('inner', 'open_inner', 'inner_body'), ...button('open_inner', 'Inner'), column('inner_body', 'inner_field'), field('inner_field')]);
  await openByMouse(page, 'Outer');
  await openByMouse(page, 'Inner');
  await expect(dialogs(page)).toHaveCount(2);
  expect(await tab(page, 3)).toEqual(['Close', 'inner_field', 'Close']);
  expect((await heard(page)).filter(each => /^(dialog|button|textbox) /.test(each)).sort()).toEqual(['button Above', 'button Below', 'button Close', 'dialog Inner', 'textbox inner_field']);
  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(1);
  expect(await focused(page)).toBe('Inner');
  expect(await tab(page, 2)).toEqual(['Close', 'outer_field']);
  // The agent takes the inner one away while it is open.
  await openByMouse(page, 'Inner');
  await send(page, column('outer_body', 'outer_field'));
  await expect(dialogs(page)).toHaveCount(1);
  await expect(dialogs(page)).toBeFocused();
  expect(await tab(page, 2)).toEqual(['Close', 'outer_field']);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog, [inert]')).toHaveCount(0);
  expect(await focused(page)).toBe('Outer');
});

test('Escape closes one dialog: of two surfaces the one a person is in, and none of the page that the surface stands in', async ({ page }) => {
  await page.evaluate(() => {
    const body = { components: [{ id: 'root', component: 'Modal', trigger: 'open', content: 'text' }, { id: 'open', component: 'Button', child: 'text', action: { event: { name: 'open' } } }, { id: 'text', component: 'Text', text: 'Open' }] };
    const { host, processor, send } = rig.stage();
    send(rig.messages.create(body, 'one'), rig.messages.create(body, 'two'));
    const around = document.body.appendChild(document.createElement('dialog'));
    around.id = 'page';
    around.append(host);
    // One of them where no selector and no event says what is in it.
    const inShadow = host.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' }).appendChild(document.createElement('div'));
    const [one, two] = [rig.mountSurface(processor.surface('one')!, host), rig.mountSurface(processor.surface('two')!, inShadow)];
    around.showModal();
    Object.assign(globalThis, { open: () => [one, two].map(({ element }) => element.querySelectorAll('dialog[open]').length).concat(Number(around.open)), press: (which: number) => { const button = [one, two][which]!.element.querySelector('button')!; button.focus(); button.click(); }, held: () => two.element.getRootNode() === inShadow.getRootNode() && (inShadow.getRootNode() as ShadowRoot).activeElement?.localName });
  });
  const call = (code: string): Promise<unknown> => page.evaluate(code);
  await call('press(0)');
  await call('press(1)');
  expect(await call('open()')).toEqual([1, 1, 1]);
  await page.keyboard.press('Escape');
  await expect.poll(() => call('open()')).toEqual([1, 0, 1]);
  await expect.poll(() => call('held()')).toBe('button');
  await page.getByRole('dialog', { name: 'Open' }).focus();
  await page.keyboard.press('Escape');
  await expect.poll(() => call('open()')).toEqual([0, 0, 1]);
  await expect(page.locator('main > section [data-a2ui-id=open]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect.poll(() => call('open()')).toEqual([0, 0, 0]);
  // A key that comes while the dialog is on its way out is the page's.
  expect(await page.evaluate(() => {
    globalThis.stage = rig.draw({ components: [{ id: 'root', component: 'Modal', trigger: 'text', content: 'text' }, { id: 'text', component: 'Text', text: 'Open' }] });
    globalThis.stage.find('.a2ui-modal-trigger').click();
    return [1, 2].map(() => { const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); document.body.dispatchEvent(event); return event.defaultPrevented; });
  })).toEqual([true, false]);
});

test('Escape closes it after a click on the label or on the dimmed surface, whatever around it takes the focus', async ({ page }) => {
  await draw(page);
  const [label, dimmed] = [page.locator('.a2ui-surface-label'), page.locator('.a2ui-surface-content')];
  const steps = async (takes: string): Promise<void> => {
    for (const [where, at] of [['label', label], ['surface', dimmed]] as const) {
      await openByMouse(page);
      await expect(dialogs(page)).toBeFocused();
      // The dialog has a size of its own, so the corner at the far end is what is under it.
      const { width, height } = (await at.boundingBox())!;
      await at.click({ position: { x: width - 2, y: height - 2 } });
      expect(await focused(page), `${where}, ${takes}`).toBe(takes);
      await page.keyboard.press('Escape');
      await expect(dialogs(page), `${where}, ${takes}`).toHaveCount(0);
      await expect.poll(() => focused(page)).toBe('Open details');
    }
  };
  await steps('<body>');
  // The surface itself gets the focus when an open dialog is taken away, and only then.
  await openByMouse(page);
  await send(page, column('root', 'before', 'after'));
  await expect(page.locator('.a2ui-surface')).toBeFocused();
  await send(page, column('root', 'before', 'modal', 'after'));
  await openByMouse(page);
  await expect(page.locator('.a2ui-surface')).not.toHaveAttribute('tabindex');
  await page.keyboard.press('Escape');
  await steps('<body>');
  // Where a skip link leads.
  await page.evaluate(() => { document.querySelector('main')!.tabIndex = -1; });
  await steps('<main>');
});

test('Escape is the dialog\'s for a person who went to a date in it, and the page\'s for one who went to a date of the page', async ({ page }) => {
  // WebKit sends `focus` for a date that a script or the Tab key goes to, and no `focusin`.
  await draw(page, [{ id: 'root', component: 'Modal', trigger: 'open', content: 'day' }, ...button('open', 'Open details'), { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: at('/day') }]);
  await page.evaluate(() => {
    const label = Object.assign(document.createElement('label'), { textContent: 'Day of the page' });
    label.append(Object.assign(document.createElement('input'), { type: 'date' }));
    document.body.append(label);
  });
  const [inside, outside] = [page.getByLabel('Day', { exact: true }), page.getByLabel('Day of the page')];
  await openByMouse(page);
  await outside.focus();
  await inside.focus();
  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(0);
  await openByMouse(page);
  await inside.focus();
  await outside.focus();
  await page.keyboard.press('Escape');
  // Longer than the event that would have closed it.
  await page.evaluate(() => new Promise(done => setTimeout(done, 50)));
  await expect(dialogs(page)).toHaveCount(1);
  // And in again, with the Tab key.
  await page.getByRole('button', { name: 'Below' }).focus();
  expect(await tab(page, 1, 'Shift+Tab')).toEqual(['Day']);
  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(0);
});

test('Escape in a field of the page is the page\'s, also in the shadow root that the surface is in', async ({ page }) => {
  // A panel of the page: the surface is in its slot, or in its shadow root beside the page's own field.
  await page.evaluate(() => {
    const catalogId = rig.controls.id;
    const components = [{ id: 'root', component: 'Modal', trigger: 'open', content: 'text' }, { id: 'open', component: 'Button', child: 'text', action: { event: { name: 'open' } } }, { id: 'text', component: 'Text', text: 'Open' }];
    const { host, processor, send } = rig.stage();
    host.tabIndex = -1;
    const panels = ['slot', 'beside'].map(where => {
      send(rig.messages.create({ catalogId, components }, where));
      const panel = host.appendChild(document.createElement('div'));
      const inside = panel.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'));
      const [field, slot] = [document.createElement('input'), document.createElement('slot')];
      inside.append(field, slot);
      const around = where === 'slot' ? slot : inside;
      if (where === 'slot') inside.tabIndex = -1;
      const { element } = rig.mountSurface(processor.surface(where)!, where === 'slot' ? panel : around);
      const root = element.getRootNode() as Document | ShadowRoot;
      return { open: () => element.querySelector<HTMLElement>('[data-a2ui-id=open]')!.click(), field: () => field.focus(), inside: () => inside.focus(), page: () => host.focus(), dialog: () => element.querySelector('dialog')?.focus(), count: () => root.querySelectorAll('dialog').length };
    });
    Object.assign(globalThis, { panels });
  });
  type Step = 'open' | 'field' | 'inside' | 'page' | 'dialog' | 'count';
  const step = (panel: number, name: Step): Promise<unknown> => page.evaluate(([panel, name]) => (globalThis as unknown as { panels: Record<Step, () => unknown>[] }).panels[panel]![name](), [panel, name] as const);
  for (const panel of [0, 1]) {
    await step(panel, 'open');
    expect(await step(panel, 'count')).toBe(1);
    await step(panel, 'field');
    await page.keyboard.press('Escape');
    // Longer than the event that would have closed it.
    await page.evaluate(() => new Promise(done => setTimeout(done, 50)));
    expect(await step(panel, 'count'), `field of panel ${panel}`).toBe(1);
    // What is only around the surface does not take the key away, wherever it is. The second one's div cannot take the focus.
    for (const around of ['inside', 'page'] as const) {
      await step(panel, 'dialog');
      await step(panel, around);
      await page.keyboard.press('Escape');
      await expect.poll(() => step(panel, 'count'), { message: `${around} of panel ${panel}` }).toBe(0);
      await step(panel, 'open');
    }
    await page.keyboard.press('Escape');
    await expect.poll(() => step(panel, 'count')).toBe(0);
  }
});

test('a page\'s dialog or editor around the surface leaves Escape with the open dialog, and a field in a closed component around it keeps the key and the focus', async ({ page }) => {
  await draw(page);
  const label = page.locator('.a2ui-surface-label');
  const inner = page.locator('.a2ui-surface dialog');
  const wrap = (kind: string): Promise<void> => page.evaluate(kind => {
    const around = document.createElement(kind === 'dialog' ? 'dialog' : 'div');
    around.id = 'around';
    const surface = document.querySelector('.a2ui-surface')!;
    const old = document.querySelector('#around');
    (old ?? surface).replaceWith(around);
    around.append(surface);
    if (kind === 'editor') around.contentEditable = 'true';
    if (kind === 'dialog') (around as HTMLDialogElement).showModal();
    if (kind !== 'closed') return;
    const field = document.createElement('input');
    around.attachShadow({ mode: 'closed' }).append(field, document.createElement('slot'));
    Object.assign(globalThis, { field, typed: () => field.matches(':focus') });
  }, kind);
  for (const kind of ['dialog', 'editor']) {
    await wrap(kind);
    await openByMouse(page);
    await label.click();
    await expect(page.locator('#around'), kind).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(inner, kind).toHaveCount(0);
    if (kind === 'dialog') await expect(page.locator('#around')).toHaveAttribute('open');
  }

  await wrap('closed');
  const toField = (): Promise<void> => page.evaluate('field.focus()');
  await openByMouse(page);
  await toField();
  await page.keyboard.press('Escape');
  // Longer than the event that would have closed it.
  await page.evaluate(() => new Promise(done => setTimeout(done, 50)));
  await expect(inner).toHaveCount(1);
  // Back in the dialog, the key is the dialog's again.
  await inner.focus();
  await page.keyboard.press('Escape');
  await expect(inner).toHaveCount(0);
  // The agent takes the dialog away while the person types in the field.
  await openByMouse(page);
  await toField();
  await send(page, column('root', 'before', 'after'));
  await expect(inner).toHaveCount(0);
  await page.keyboard.type('still here');
  expect(await page.evaluate('[typed(), field.value]')).toEqual([true, 'still here']);
});

test('a dialog ends with an element around it that leaves, and stays open when that only moves', async ({ page }) => {
  await page.evaluate(() => {
    globalThis.stage = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['drawer', 'text'] }, { id: 'drawer', component: 'Drawer', text: 'here' }, { id: 'text', component: 'Text', text: 'text' }] });
  });
  await openByMouse(page, 'Open drawer');
  await expect(page.getByRole('dialog', { name: 'Drawer' })).toBeFocused();
  await send(page, column('root', 'text', 'drawer'));
  await expect(dialogs(page)).toHaveCount(1);
  await send(page, { id: 'drawer', component: 'Drawer', text: 'gone' });
  await expect(page.locator('dialog, .a2ui-surface-layer, [inert]')).toHaveCount(0);
  await expect(page.locator('.a2ui-surface')).toBeFocused();
});

test('a dialog that grows while it is open stays in its surface, and what is below on the page stays free', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await draw(page, [column('root', 'modal'), modal('modal', 'open', 'body'), ...button('open', 'Open'), column('body', 'line'), text('line', 'short')]);
  await openByMouse(page, 'Open');
  const look = (): Promise<unknown> => page.evaluate(() => {
    const [box, dialog] = ['.a2ui-surface-content', 'dialog'].map(each => globalThis.stage.find(each).getBoundingClientRect()) as [DOMRect, DOMRect];
    const below = [...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Below')!;
    const { left, top } = below.getBoundingClientRect();
    return { inside: dialog.bottom <= box.bottom + 1, below: document.elementFromPoint(left + 2, top + 2) === below, tall: dialog.height > 200 };
  });
  await expect.poll(look).toEqual({ inside: true, below: true, tall: false });
  // What was measured for the opening is over by then, so that only the growth itself can be what is noticed.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await send(page, text('line', 'Enter your password. '.repeat(30)));
  await expect.poll(look).toEqual({ inside: true, below: true, tall: true });
});

test('forty dialogs in one another cost no more than their number, and each one closes', async ({ page }) => {
  const depth = 40;
  await draw(page, [modal('root', 'open0', 'modal1'), ...Array.from({ length: depth }, (_, n) => [...button(`open${n}`, `Open ${n}.`), modal(`modal${n + 1}`, `open${n + 1}`, n + 2 > depth ? 'end' : `modal${n + 2}`)]).flat(), ...button(`open${depth}`, 'Last'), text('end', 'end')]);
  for (let n = 0; n < depth; n += 1) await page.getByRole('button', { name: `Open ${n}.` }).press('Enter');
  await expect(dialogs(page)).toHaveCount(depth);
  expect(await page.evaluate(() => {
    const [label, box] = [globalThis.stage.find('.a2ui-surface-label'), globalThis.stage.find('.a2ui-surface-content')];
    const { left, top } = label.getBoundingClientRect();
    return [document.elementFromPoint(left + 1, top + 1) === label, box.querySelectorAll(':scope > :not([inert])').length, globalThis.stage.codes()];
  })).toEqual([true, 1, []]);
  for (let n = depth - 1; n >= 0; n -= 1) {
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(n);
  }
  expect(await focused(page)).toBe('Open 0.');
  await expect(page.locator('[inert]')).toHaveCount(0);
});

test('a dialog of a row that moves stays open and stays with its row', async ({ page }) => {
  await page.evaluate(() => {
    const rows = ['a', 'b', 'c'].map(id => ({ id, note: '' }));
    globalThis.stage = rig.draw({ catalogId: rig.controls.id, dataModel: { rows }, components: [
      { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' }, '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } },
      { id: 'row', component: 'Modal', trigger: 'open', content: 'note' }, { id: 'open', component: 'Button', child: 'label', action: { event: { name: 'open' } } }, { id: 'label', component: 'Text', text: { '@path': 'id' } }, { id: 'note', component: 'Entry', label: 'Note', value: { '@path': 'note' } }] });
  });
  await openByMouse(page, 'b');
  await page.getByLabel('Note').click();
  await page.keyboard.type('for');
  await page.evaluate(() => globalThis.stage.send(rig.messages.data('/rows', ['c', 'a', 'new', 'b'].map(id => ({ id, note: '' })))));
  await page.keyboard.type(' b');
  expect(await page.evaluate(() => globalThis.stage.surface.dataModel.get('/rows'))).toEqual([{ id: 'c', note: '' }, { id: 'a', note: '' }, { id: 'new', note: '' }, { id: 'b', note: 'for b' }]);
  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'b', exact: true })).toBeFocused();
  // And a row that goes takes its dialog along.
  await openByMouse(page, 'b');
  await page.evaluate(() => globalThis.stage.send(rig.messages.data('/rows', [{ id: 'a', note: '' }])));
  await expect(page.locator('dialog, [inert]')).toHaveCount(0);
});

test('a surface that is deleted while a dialog in a dialog is open leaves nothing behind', async ({ page }) => {
  await draw(page, [modal('root', 'open_outer', 'inner'), ...button('open_outer', 'Outer'), modal('inner', 'open_inner', 'body'), ...button('open_inner', 'Inner'), field('body')]);
  // With the keys, because the browser remembers where the mouse was last.
  for (const name of ['Outer', 'Inner']) await page.getByRole('button', { name }).press('Enter');
  const seen = await page.evaluate(async () => {
    const { stage } = globalThis;
    globalThis.gone = stage.findAll('dialog, .a2ui-surface-layer').map(each => new WeakRef(each));
    let heard = 0;
    stage.count.stop();
    stage.send(rig.messages.remove());
    await null;
    // The view holds its frame. What must not hold it is the page, and the processor that goes on.
    globalThis.stage = { processor: stage.processor } as never;
    document.addEventListener('keydown', event => { heard += Number(event.defaultPrevented); });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    return [document.querySelectorAll('dialog, [inert], main > *').length, stage.processor.activeSubscriptions(), heard, rig.errors, stage.codes()];
  });
  expect(seen).toEqual([0, 0, 0, [], []]);
  await page.keyboard.press('Tab');
  const session = await chromeSession(page);
  await expect.poll(async () => {
    await session.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => globalThis.gone.filter(each => each.deref()).length);
  }).toBe(0);
});

test('Tab goes round where the ends are a group of radio buttons, a closed part or a player with controls of its own', async ({ page, browserName }) => {
  await draw(page);
  await openByMouse(page);
  // An application's own components may have any of these.
  const end = (kind: 'radios' | 'details' | 'audio'): Promise<void> => page.evaluate(kind => {
    const make = (name: string, set: object): HTMLElement => Object.assign(document.createElement(name), set);
    const part = make(kind === 'radios' ? 'fieldset' : kind, { id: 'end' });
    if (kind === 'radios') for (const value of ['one', 'two', 'three']) part.append(make('input', { type: 'radio', name: 'end', value, checked: value === 'two' }));
    if (kind === 'details') part.append(make('summary', { textContent: 'More' }), make('button', { textContent: 'in the closed part' }));
    if (part instanceof HTMLAudioElement) part.controls = true;
    document.querySelector('#end')?.remove();
    document.querySelector('.a2ui-modal-content')!.append(part, ...(kind === 'radios' ? [make('button', { disabled: true }), make('button', { hidden: true })] : []));
  }, kind);
  const value = (): Promise<unknown> => page.evaluate(() => (document.activeElement as HTMLInputElement).value || document.activeElement!.textContent || document.activeElement!.localName);
  for (const [kind, last] of [['radios', 'two'], ['details', 'More'], ['audio', 'audio']] as const) {
    // WebKit gives a player that has no sound no stop for the Tab key, so there it is no end of the round.
    if (kind === 'audio' && browserName === 'webkit') continue;
    await end(kind);
    await page.getByRole('button', { name: 'Close' }).focus();
    await page.keyboard.press('Shift+Tab');
    expect(await value(), kind).toBe(last);
    // A player may have several controls, and the page sees one element.
    await expect(async () => {
      await page.keyboard.press('Tab');
      expect(await value(), kind).not.toBe(last);
    }).toPass({ intervals: [0] });
    expect(await value(), kind).toBe('Close');
    await page.keyboard.press('Shift+Tab');
    expect(await value(), kind).toBe(last);
  }
});

test('the label stays in sight and uncovered, whatever the size of the window, the zoom and the dialog', async ({ page }) => {
  const long = Array.from({ length: 60 }, (_, n) => text(`line${n}`, `Your session has expired. Enter your password. ${n}`));
  const components = (above: number): Body[] => [column('root', ...long.slice(0, above).map(({ id }) => `above_${String(id)}`), 'modal'), ...long.map(({ id }) => ({ ...field(`above_${String(id)}`, 'x') })), modal('modal', 'open', 'body'), ...button('open', 'Sign in again')];
  for (const { above = 60, lines, size, label, header = 0 } of [
    // A surface that is nothing but the button.
    { above: 0, lines: 1, size: [1280, 720], label: 'Assistant' }, { above: 0, lines: 60, size: [640, 400], label: 'Assistant' },
    { lines: 1, size: [1280, 720], label: 'Assistant' }, { lines: 60, size: [1280, 720], label: 'Assistant' }, 
    // What a window of 1280 by 720 is at a zoom of 400 %.
    { lines: 60, size: [320, 180], label: 'The assistant of Example Company' },
    { lines: 60, size: [320, 256], label: 'The assistant of Example Company, which can be wrong' }, { lines: 1, size: [200, 100], label: 'Assistant' },
    // A page with a header that stays at the top of the window, and says so.
    { lines: 60, size: [800, 500], label: 'Assistant', header: 64 }, { above: 0, lines: 1, size: [640, 400], label: 'Assistant', header: 64 },
  ] as { above?: number; lines: number; size: [number, number]; label: string; header?: number }[]) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await page.evaluate(header => {
      document.body.replaceChildren();
      document.documentElement.style.setProperty('--a2ui-top', header ? `${header}px` : null);
      const bar = document.createElement('header');
      bar.append('Example Bank');
      Object.assign(bar.style, { position: 'sticky', top: '0', height: `${header}px`, zIndex: '10', background: 'Canvas' });
      if (header) document.body.append(bar);
    }, header);
    await draw(page, [...components(above), column('body', 'last', ...long.slice(0, lines).map(({ id }) => String(id))), field('last'), ...long], label);
    await openByMouse(page, 'Sign in again');
    const where = JSON.stringify({ above, lines, size, header });
    const look = (): Promise<Record<string, unknown>> => page.evaluate(header => {
      const [label, box, dialog] = ['.a2ui-surface-label', '.a2ui-surface-content', 'dialog'].map(each => globalThis.stage.find(each)) as [HTMLElement, HTMLElement, HTMLElement];
      const [name, around, own] = [label, box, dialog].map(each => each.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect];
      // Every corner of it is seen, and the middle.
      const points = [[name.left + 1, name.top + 1], [name.right - 1, name.top + 1], [name.left + 1, name.bottom - 1], [name.right - 1, name.bottom - 1], [name.left + name.width / 2, name.top + name.height / 2]] as const;
      return {
        label: points.map(([x, y]) => document.elementFromPoint(x, y) === label),
        inside: own.top >= around.top - 1 && own.bottom <= around.bottom + 1 && own.left >= around.left - 1 && own.right <= around.right + 1,
        fits: own.height <= Math.max(innerHeight / 2, innerHeight - header - name.height) + 1,
        opaque: getComputedStyle(label).backgroundColor !== 'rgba(0, 0, 0, 0)',
      };
    }, header);
    const well = { label: [true, true, true, true, true], inside: true, fits: true, opaque: true };
    expect(await look(), where).toEqual(well);
    // The close button is there and is not behind the label.
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
    for (const key of ['Tab', 'End', 'PageDown', 'Home']) {
      await page.keyboard.press(key);
      expect(await look(), `${where} ${key}`).toEqual(well);
    }
    // With the top of the surface at the top of the window, the dialog begins where the label ends.
    expect(await page.evaluate(() => {
      globalThis.stage.find('.a2ui-surface').scrollIntoView();
      const [name, own] = ['.a2ui-surface-label', 'dialog'].map(each => globalThis.stage.find(each).getBoundingClientRect()) as [DOMRect, DOMRect];
      return own.top >= name.bottom - 1;
    }), where).toBe(true);
    expect(await look(), `${where}, at the top`).toEqual(well);
    await page.evaluate(() => scrollTo(0, 0));
    await page.setViewportSize({ width: Math.max(180, size[0] / 2), height: size[1] });
    await page.getByRole('button', { name: 'Close' }).focus();
    await expect.poll(look, { message: `${where}, narrower` }).toEqual(well);
    // The label may take more lines now, and the button is still in front of it.
    expect(await page.getByRole('button', { name: 'Close' }).evaluate(close => { close.scrollIntoView({ block: 'center' }); const { left, top, height } = close.getBoundingClientRect(); return document.elementFromPoint(left + 2, top + height / 2) === close; }), where).toBe(true);
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('dialog')).toHaveCount(0);
  }
});

test('no audit rule is broken while a dialog is open', async ({ page }) => {
  await draw(page, [column('root', 'modal', 'tabs'), modal('modal', 'open', 'body'), ...button('open', 'Open'), field('body'), { id: 'tabs', component: 'Tabs', tabs: [{ title: 'A', child: 'a' }, { title: 'B', child: 'a' }] }, text('a', 'a')]);
  await openByMouse(page, 'Open');
  await page.evaluate(() => { document.querySelector('main')!.setAttribute('aria-label', 'Page'); });
  const session = await chromeSession(page);
  await session.send('Runtime.evaluate', { expression: readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8') });
  const audit = (): Promise<unknown> => page.evaluate(async () => {
    const { violations } = await (globalThis as unknown as { axe: { run(where: Element): Promise<{ violations: { id: string; impact: string; nodes: { html: string }[] }[] }> } }).axe.run(document.querySelector('.a2ui-surface')!);
    return violations.map(({ id, impact, nodes }) => [id, impact, nodes.map(({ html }) => html)]);
  });
  expect(await audit()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  expect(await audit()).toEqual([]);
});

test('a trigger that is no button is one for the keyboard, for as long as it is none', async ({ page }) => {
  await draw(page, [modal('root', 'open', 'body'), text('open', 'Read more'), text('body', 'All of it')]);
  const trigger = page.getByRole('button', { name: 'Read more' });
  await expect(trigger).toHaveCount(1);
  for (const key of ['Enter', 'Space']) {
    await trigger.focus();
    await page.keyboard.press(key);
    await expect(page.getByRole('dialog', { name: 'Read more' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  await send(page, ...button('open', 'A button now'));
  await expect(page.locator('.a2ui-modal-trigger')).not.toHaveAttribute('role');
  expect(await page.evaluate(() => globalThis.stage.findAll('[tabindex], button').length)).toBe(1);
  await send(page, text('open', 'Read more'));
  await expect(trigger).toHaveAttribute('tabindex', '0');
  // And while it has not arrived there is nothing to press.
  await send(page, modal('root', 'later', 'body'));
  await expect(page.locator('.a2ui-modal-trigger')).not.toHaveAttribute('role');
  await expect(page.locator('.a2ui-modal-trigger')).not.toHaveAttribute('tabindex');
  await send(page, text('later', 'Read on'));
  await expect(page.getByRole('button', { name: 'Read on' })).toHaveAttribute('tabindex', '0');
});

test('the name of a dialog that a text opens has the words of its blocks apart, as it has them for a button', async ({ page }) => {
  await draw(page, [modal('root', 'open', 'body'), text('open', '## Details\n\nSee what\nis *in* it\n\n- one\n- two'), text('body', 'All of it')]);
  await expect(page.locator('.a2ui-modal-trigger :is(h2, p, li)')).toHaveCount(4);
  await page.locator('.a2ui-modal-trigger').click();
  await expect(page.locator('dialog')).toHaveAttribute('aria-label', 'Details See what is in it one two');
  await page.keyboard.press('Escape');
  await send(page, ...button('open', '## Details\n\nSee it'));
  await page.getByRole('button', { name: 'Details See it' }).click();
  await expect(page.locator('dialog')).toHaveAttribute('aria-label', 'Details See it');
});

test('a dialog that is opened by what opens another dialog is one thing to press, whichever of the two was looked at first', async ({ page }) => {
  await draw(page, [modal('root', 'inner', 'body'), text('body', 'All of it')]);
  const triggers = (): Promise<(string | null)[]> => page.evaluate(() => globalThis.stage.findAll('.a2ui-modal-trigger').map(each => each.getAttribute('role')));
  // The inner one comes later, so the outer one hears first of what arrives in both, and has to look again.
  await send(page, modal('inner', 'open', 'body'));
  await expect.poll(triggers).toEqual(['button', null]);
  await send(page, text('open', 'Read more'));
  await expect.poll(triggers).toEqual([null, 'button']);
  expect(await page.evaluate(() => globalThis.stage.findAll('[tabindex]').length)).toBe(1);
  await send(page, modal('inner', 'later', 'body'));
  await expect.poll(triggers).toEqual(['button', null]);
});

test('a dialog never has the name of the frame, whatever the words are that open it', async ({ page }) => {
  await draw(page, [modal('root', 'open', 'body'), text('open', 'ASSISTANT\u200b!'), text('body', 'All of it')]);
  await page.locator('.a2ui-modal-trigger').click();
  await expect(page.locator('dialog')).toHaveAttribute('aria-label', 'Dialog');
  await page.keyboard.press('Escape');
  await send(page, text('open', 'Assistants'));
  await page.locator('.a2ui-modal-trigger').click();
  await expect(page.locator('dialog')).toHaveAttribute('aria-label', 'Assistants');
});

test('a page that took over what a server drew opens it, closes it and opens it again', async ({ page }) => {
  const steps = await page.evaluate(async () => {
    const { adopt, counter, serve } = rig;
    const set = rig.draw({ components: [{ id: 'root', component: 'Modal', trigger: 'open', content: 'body' }, { id: 'open', component: 'Button', child: 'label', action: { event: { name: 'open' } } }, { id: 'label', component: 'Text', text: 'Open' }, { id: 'body', component: 'Text', text: 'All of it' }] });
    const served = serve(set.view, () => undefined);
    set.view.dispose();
    set.host.append(served);
    const count = counter(set.host);
    const adopted = adopt(set.surface, served);
    adopted.done();
    const steps: unknown[] = [count(), served.querySelector('dialog')];
    for (let round = 0; round < 3; round += 1) {
      served.querySelector<HTMLElement>('[data-a2ui-id=open]')!.click();
      const dialog = served.querySelector('dialog')!;
      steps.push([served.lastElementChild!.contains(dialog), dialog.open, dialog.textContent, served.querySelectorAll(':scope > [inert]').length, document.activeElement === dialog]);
      dialog.querySelector('button')!.click();
      await new Promise(done => dialog.addEventListener('close', () => setTimeout(done)));
      steps.push([served.querySelector('dialog'), served.querySelectorAll('[inert]').length]);
    }
    adopted.dispose();
    return [steps, rig.errors];
  });
  const [open, closed] = [[true, true, 'CloseAll of it', 1, true], [null, 0]];
  const counts: Counts = { created: 0, removed: 0, moved: 0, texts: 0, attributes: 0 };
  expect(steps).toEqual([[counts, null, open, closed, open, closed, open, closed], []]);
});
