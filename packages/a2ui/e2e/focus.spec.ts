// What a person was doing stays as it was when something else on the surface changes. A field that is itself built
// again is FORMA-495.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']> }

test('focus, caret and typed text stay while the surface changes around the field, and when the field moves', async ({ page }) => {
  await page.evaluate(() => {
    globalThis.stage = rig.draw({ dataModel: { title: 'before', name: 'Ada' }, components: [
      { id: 'root', component: 'Column', children: ['title', 'name', 'other'] }, { id: 'title', component: 'Text', text: { '@path': '/title' } },
      { id: 'name', component: 'Card', child: 'field' }, { id: 'field', component: 'Field', label: 'Name', value: { '@path': '/name' } }, { id: 'other', component: 'Text', text: 'o' }] });
  });
  await page.locator('input').click();
  await page.evaluate(() => (document.activeElement as HTMLInputElement).setSelectionRange(1, 1));
  await page.keyboard.type('XY');
  const state = (): Promise<unknown> => page.evaluate(() => {
    const field = document.activeElement as HTMLInputElement;
    return [field === globalThis.stage.find('input'), field.value, field.selectionStart, field.selectionEnd, globalThis.stage.findAll('.a2ui-column > *').map(each => each.dataset.a2uiId).join()];
  });
  const send = (children: string[], title: string): Promise<void> => page.evaluate(([children, title]) => {
    const { stage } = globalThis;
    stage.send(rig.messages.components([{ id: 'root', component: 'Column', children }]), rig.messages.data('/title', title));
  }, [children, title] as const);

  await send(['title', 'late', 'name', 'other'], 'text and a new sibling');
  expect(await state()).toEqual([true, 'AXYda', 3, 3, 'title,name,other']);
  // Whichever rows core takes out and puts back: each order moves the field or moves what is around it.
  for (const order of [['name', 'title', 'other'], ['other', 'title', 'name'], ['title', 'other', 'name'], ['name', 'other', 'title'], ['title', 'name', 'other']]) {
    await send(order, order.join());
    expect(await state()).toEqual([true, 'AXYda', 3, 3, order.join()]);
  }
  await page.keyboard.type('Z');
  expect(await state()).toEqual([true, 'AXYZda', 4, 4, 'title,name,other']);
});

test('a selection keeps its direction when the field moves', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const set = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['a', 'b', 'c'] }, { id: 'a', component: 'Text', text: 'a' }, { id: 'b', component: 'Field', label: 'b', value: 'long text' }, { id: 'c', component: 'Text', text: 'c' }] });
    const field = set.find('input') as HTMLInputElement;
    field.focus();
    // Whichever of the rows core moves, one of the two orders moves the field.
    return (['backward', 'forward'] as const).flatMap(direction => {
      field.setSelectionRange(1, 4, direction);
      return [['b', 'c', 'a'], ['c', 'a', 'b'], ['a', 'b', 'c']].map(children => {
        set.send(rig.messages.components([{ id: 'root', component: 'Column', children }]));
        return [document.activeElement === field, field.selectionStart, field.selectionEnd, field.selectionDirection].join();
      });
    });
  });
  expect(seen).toEqual(['backward', 'backward', 'backward', 'forward', 'forward', 'forward'].map(direction => `true,1,4,${direction}`));
});

test('the focus is not taken from wherever it went', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const set = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['a', 'b'] }, { id: 'a', component: 'Field', label: 'a', value: '' }, { id: 'b', component: 'Field', label: 'b', value: '' }] });
    const outside = document.body.appendChild(document.createElement('input'));
    const [a, b] = set.findAll('input');
    const reorder = (children: string[]): void => set.send(rig.messages.components([{ id: 'root', component: 'Column', children }]));
    outside.focus();
    reorder(['b', 'a']);
    const steps = [document.activeElement === outside];
    // The page answers the loss of focus by moving on, for a field that core takes out and for one that it does not.
    for (const field of [a!, b!]) {
      field.focus();
      field.addEventListener('blur', () => outside.focus(), { once: true });
      reorder(['a', 'b']); reorder(['b', 'a']);
      steps.push([field, outside].includes(document.activeElement as HTMLInputElement));
      field.blur();
    }
    return steps;
  });
  expect(seen).toEqual([true, true, true]);
});
