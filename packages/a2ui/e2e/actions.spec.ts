// What a person does: the action runs inside the gesture and knows which component it came from, and for which row.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']>; var heard: unknown[] }

const SURFACE = {
  dataModel: { rows: [{ id: 'a', tags: [{ t: 'x' }, { t: 'y' }] }, { id: 'b', tags: [{ t: 'z' }] }] },
  components: [
    { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Card', child: 'tags' }, { id: 'tags', component: 'List', children: { path: 'tags', componentId: 'open' } },
    { id: 'open', component: 'Button', child: 'label', action: { event: { name: 'open', context: { tag: { '@path': 't' }, first: { '@path': '/rows/0/id' }, number: { '@call': '@index' } } } } }, { id: 'label', component: 'Text', text: { '@path': 't' } },
  ],
};

test('an action runs before the click is over, with the component and the row it was pressed in', async ({ page }) => {
  await page.evaluate(surface => {
    globalThis.stage = rig.draw(surface);
    globalThis.heard = [];
    const { stage, heard } = globalThis;
    stage.host.addEventListener('click', () => heard.push('listener below the frame'));
    stage.processor.onAction(({ sourceComponentId, context, surfaceId }) => heard.push({ sourceComponentId, context, surfaceId, active: navigator.userActivation.isActive }));
    document.addEventListener('click', () => heard.push('end of the click'));
  }, SURFACE);
  await page.locator('[data-a2ui-scope="/rows/0/tags/1"] >> text=y').first().click();
  expect(await page.evaluate(() => globalThis.heard)).toEqual([
    { sourceComponentId: 'open', surfaceId: 's', context: { tag: 'y', first: 'a', number: 1 }, active: true }, 'listener below the frame', 'end of the click',
  ]);
  // The keyboard presses a button too, and what stands around a button is no part of it.
  await page.evaluate(() => { globalThis.heard.length = 0; });
  await page.locator('[data-a2ui-id=open]').last().focus();
  await page.keyboard.press('Enter');
  await page.evaluate(() => document.querySelector<HTMLElement>('.a2ui-card')!.click());
  expect(await page.evaluate(() => globalThis.heard.filter(each => typeof each === 'object'))).toMatchObject([{ context: { tag: 'z', number: 0 } }]);
});

test('an action reads the data and the component as they are at that moment', async ({ page }) => {
  const seen = await page.evaluate(surface => {
    const { messages } = rig;
    const set = rig.draw(surface);
    set.send(messages.data('/rows/1/tags/0/t', 'later'), messages.components([{ ...surface.components[3], action: { event: { name: 'renamed', context: { tag: { '@path': 't' } } } } } as Record<string, unknown>]));
    set.findAll('button').at(-1)!.click();
    return set.actions.map(({ name, context }) => [name, context]);
  }, SURFACE);
  expect(seen).toEqual([['renamed', { tag: 'later' }]]);
});

test('what goes wrong in an action is reported, and a missing action does nothing', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const set = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['bad', 'none'] },
      { id: 'bad', component: 'Button', child: 'x', action: { event: { name: 'go', context: { v: { '@call': 'noSuchFunction' } } } } }, { id: 'none', component: 'Handles' }] });
    set.findAll('button').forEach(button => button.click());
    return { reports: set.codes(), actions: set.actions, errors: rig.errors };
  });
  expect(seen).toEqual({ reports: ['EXPRESSION_ERROR bad'], actions: [], errors: [] });
});

test('a component written by hand gets the same action, and ids that no other instance has', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { core, messages, mountSurface } = rig;
    void core;
    const handles = { id: 'h', component: 'Handles', press: { event: { name: 'pressed', context: { n: { '@call': '@index' } } } } };
    const set = rig.draw({ dataModel: { rows: [0, 0], 'rows/0': 0 }, components: [
      { id: 'root', component: 'Column', children: ['h', 'h', 'list', 'h_0'] }, { ...handles, press: { event: { name: 'pressed' } } }, { ...handles, id: 'h_0', press: { event: { name: 'other' } } },
      { id: 'list', component: 'List', children: { path: '/rows', componentId: 'h' } }] });
    mountSurface(set.surface, set.host, { idPrefix: 'second' });
    const buttons = set.findAll('button');
    const ids = buttons.map(button => button.id);
    buttons[0]!.click();
    const [text] = [buttons[0]!.textContent];
    set.send(messages.components([{ ...handles, text: '' }]));
    const pressed = set.actions.map(({ name, sourceComponentId }) => [name, sourceComponentId]);
    set.view.dispose();
    // The element is off the page, and somebody kept it.
    buttons[0]!.click();
    return { ids, unique: new Set(ids).size, spaces: ids.filter(id => /\s/.test(id)), hint: buttons[0]!.getAttribute('aria-describedby'), text, later: buttons[0]!.textContent, pressed, after: set.actions.length };
  });
  expect(seen).toMatchObject({ unique: 10, spaces: [], hint: 'a2ui-s:h:%2F::hint', text: 'no text', later: 'has text', pressed: [['pressed', 'h']], after: 1 });
  expect(seen.ids.slice(0, 5)).toEqual(['a2ui-s:h:%2F::', 'a2ui-s:h:%2F:%231:', 'a2ui-s:h:%2Frows%2F0:%3A%2Frows%2F0:', 'a2ui-s:h:%2Frows%2F1:%3A%2Frows%2F1:', 'a2ui-s:h_0:%2F::']);
});

test('a surface may be deleted while its action is handled', async ({ page }) => {
  await page.evaluate(surface => {
    globalThis.stage = rig.draw(surface);
    const { stage } = globalThis;
    stage.processor.onAction(() => stage.send(rig.messages.remove(), rig.messages.create({ components: [{ id: 'root', component: 'Text', text: 'another' }] })));
  }, SURFACE);
  await page.locator('button').first().click();
  expect(await page.evaluate(() => {
    const { stage } = globalThis;
    return { nodes: stage.host.childNodes.length, subscriptions: stage.processor.activeSubscriptions(), actions: stage.actions.length, reports: stage.codes(), errors: rig.errors, surfaces: stage.processor.surfaceIds() };
  })).toEqual({ nodes: 0, subscriptions: 0, actions: 1, reports: [], errors: [], surfaces: ['s'] });
});

test('a surface inside a component of another one keeps its presses to itself', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const button = (name: string, child: string): object[] => [{ id: 'root', component: 'Button', child, action: { event: { name } } }, { id: 'x', component: 'Text', text: name }];
    const [outer, inner] = [rig.draw({ components: button('outer', 'x') }), rig.draw({ components: button('inner', 'x') })];
    outer.find('.a2ui-text').append(inner.host);
    inner.find('.a2ui-text').click();
    inner.find('.a2ui-surface-label').click();
    return [outer.actions.map(({ name }) => name), inner.actions.map(({ name }) => name)];
  });
  // The label of the inner frame is not in the inner button. It is in the outer one, which was pressed there.
  expect(seen).toEqual([['outer'], ['inner']]);
});
