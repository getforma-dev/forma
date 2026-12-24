// The dialog of a surface, for a person with a mouse, with a keyboard only and with a screen reader, and against an agent
// that means harm.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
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
  const session = await page.context().newCDPSession(page);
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
    .toEqual([['open', 'open'], [], 0, 'contain: layout;', '']);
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

test('an update while a person types in the dialog leaves them there, and one that takes the dialog away puts them in a sensible place', async ({ page }) => {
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
  expect(await focused(page)).toBe('<body>');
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
  await expect.poll(() => focused(page)).toBe('Another');

  // The whole component goes, and the dialog with it.
  await openByMouse(page, 'Another');
  await send(page, column('root', 'before'));
  await expect(page.locator('dialog, .a2ui-surface-layer, [inert]')).toHaveCount(0);
  await expect(page.locator('.a2ui-surface')).toBeFocused();
  expect(await tab(page, 1)).toEqual(['before']);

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
  const session = await page.context().newCDPSession(page);
  await expect.poll(async () => {
    await session.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => globalThis.gone.filter(each => each.deref()).length);
  }).toBe(0);
});

/** The first and the last thing that Tab reaches inside, whatever it is. */
test('Tab goes round where the ends are a group of radio buttons, a closed part or a player with controls of its own', async ({ page }) => {
  await draw(page);
  await openByMouse(page);
  await page.evaluate(() => {
    // An application's own components may have any of these.
    const end = document.createElement('fieldset');
    for (const value of ['one', 'two', 'three']) end.append(Object.assign(document.createElement('input'), { type: 'radio', name: 'end', value, checked: value === 'two' }));
    end.append(Object.assign(document.createElement('button'), { disabled: true }), Object.assign(document.createElement('button'), { hidden: true }));
    document.querySelector('.a2ui-modal-content')!.append(end);
  });
  const value = (): Promise<unknown> => page.evaluate(() => (document.activeElement as HTMLInputElement).value || document.activeElement!.textContent);
  await page.keyboard.press('Shift+Tab');
  expect(await value()).toBe('two');
  await page.keyboard.press('Tab');
  expect(await value()).toBe('Close');
  await page.keyboard.press('Shift+Tab');
  expect(await value()).toBe('two');
});

test('the label stays in sight and uncovered, whatever the size of the window, the zoom and the dialog', async ({ page }) => {
  const long = Array.from({ length: 60 }, (_, n) => text(`line${n}`, `Your session has expired. Enter your password. ${n}`));
  const components = (above: number): Body[] => [column('root', ...long.slice(0, above).map(({ id }) => `above_${String(id)}`), 'modal'), ...long.map(({ id }) => ({ ...field(`above_${String(id)}`, 'x') })), modal('modal', 'open', 'body'), ...button('open', 'Sign in again')];
  for (const { above = 60, lines, size, label } of [
    // A surface that is nothing but the button.
    { above: 0, lines: 1, size: [1280, 720], label: 'Assistant' }, { above: 0, lines: 60, size: [640, 400], label: 'Assistant' },
    { lines: 1, size: [1280, 720], label: 'Assistant' }, { lines: 60, size: [1280, 720], label: 'Assistant' }, 
    // What a window of 1280 by 720 is at a zoom of 400 %.
    { lines: 60, size: [320, 180], label: 'The assistant of Example Company' },
    { lines: 60, size: [320, 256], label: 'The assistant of Example Company, which can be wrong' }, { lines: 1, size: [200, 100], label: 'Assistant' },
  ] as { above?: number; lines: number; size: [number, number]; label: string }[]) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await page.evaluate(() => document.body.replaceChildren());
    await draw(page, [...components(above), column('body', 'last', ...long.slice(0, lines).map(({ id }) => String(id))), field('last'), ...long], label);
    await openByMouse(page, 'Sign in again');
    const where = JSON.stringify({ above, lines, size });
    const look = (): Promise<Record<string, unknown>> => page.evaluate(() => {
      const [label, box, dialog] = ['.a2ui-surface-label', '.a2ui-surface-content', 'dialog'].map(each => globalThis.stage.find(each)) as [HTMLElement, HTMLElement, HTMLElement];
      const [name, around, own] = [label, box, dialog].map(each => each.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect];
      // Every corner of it is seen, and the middle.
      const points = [[name.left + 1, name.top + 1], [name.right - 1, name.top + 1], [name.left + 1, name.bottom - 1], [name.right - 1, name.bottom - 1], [name.left + name.width / 2, name.top + name.height / 2]] as const;
      return {
        label: points.map(([x, y]) => document.elementFromPoint(x, y) === label),
        inside: own.top >= around.top - 1 && own.bottom <= around.bottom + 1 && own.left >= around.left - 1 && own.right <= around.right + 1,
        fits: own.height <= Math.max(innerHeight / 2, innerHeight - name.height) + 1,
        opaque: getComputedStyle(label).backgroundColor !== 'rgba(0, 0, 0, 0)',
      };
    });
    const well = { label: [true, true, true, true, true], inside: true, fits: true, opaque: true };
    expect(await look(), where).toEqual(well);
    // The close button is there and is not behind the label.
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
    for (const key of ['Tab', 'End', 'PageDown', 'Home']) {
      await page.keyboard.press(key);
      expect(await look(), `${where} ${key}`).toEqual(well);
    }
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
  const session = await page.context().newCDPSession(page);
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
