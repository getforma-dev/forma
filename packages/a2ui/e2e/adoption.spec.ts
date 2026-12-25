// The kernel's tree can take over what a server drew. FORMA-511 makes an entry of this; here it guards the tree itself.
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;

const dom = (counts: Partial<Counts> = {}): Counts => ({ created: 0, removed: 0, moved: 0, texts: 0, attributes: 0, ...counts });

test('the same tree adopts server HTML without making or writing a node, and then keeps it in step', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { adopt, counter, messages, serve } = rig;
    const row = (id: string): object => ({ id, label: id, value: '1', delta: '2' });
    const set = rig.draw({ dataModel: { t: 'Title', list: [{ n: 'a' }, { n: 'b' }], rows: [row('x'), row('y')] }, components: [
      { id: 'root', component: 'Card', child: 'main' }, { id: 'main', component: 'Column', children: ['title', 'list', 'late', 'table', 'button', 'title', 'odd'] },
      { id: 'title', component: 'Text', text: { '@path': '/t' } }, { id: 'list', component: 'List', children: { path: '/list', componentId: 'item' } }, { id: 'item', component: 'Row', children: ['name'] }, { id: 'name', component: 'Text', text: { '@path': 'n' } },
      { id: 'table', component: 'SummaryTable', title: 'T', rows: { '@path': '/rows' } }, { id: 'button', component: 'Button', child: 'label', action: { event: { name: 'go' } } }, { id: 'label', component: 'Text', text: 'Press' }, { id: 'odd', component: 'NotOfThisCatalog' }] });
    const served = serve(set.view, tr => (tr.localName === 'tr' ? tr.firstElementChild!.textContent : undefined));
    set.view.dispose();
    await null;
    set.host.append(served);
    const count = counter(set.host);
    const adopted = adopt(set.surface, served);
    const steps: unknown[] = [count(), [...rig.errors]];
    const step = (message: Record<string, unknown>): void => { set.send(message); steps.push(count()); };
    step(messages.data('/t', 'New'));
    step(messages.data('/list/2', { n: 'c' }));
    step(messages.data('/list/2/n', 'd'));
    step(messages.data('/rows/1/value', '9'));
    step(messages.components([{ id: 'late', component: 'Text', text: 'late' }]));
    served.querySelector('button')!.click();
    step(messages.components([{ id: 'main', component: 'Column', children: ['title', 'late', 'table'] }]));
    const text = served.textContent;
    adopted.dispose();
    return { steps, text, actions: set.actions.map(({ name }) => name), errors: rig.errors, subscriptions: set.processor.activeSubscriptions() };
  });
  expect(seen.steps.slice(0, 2)).toEqual([dom(), []]);
  expect(seen.steps.slice(2)).toMatchObject([dom({ texts: 2 }), { created: 5, removed: 0, texts: 0 }, dom({ texts: 1 }), dom({ texts: 1 }), dom({ created: 2 }), { created: 0, texts: 0 }]);
  expect(seen).toMatchObject({ text: 'NewlateTx12y92', actions: ['go'], errors: [], subscriptions: 0 });
});

test('the settings of @accessibility that a server wrote are not written again, and go when the agent takes them back', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { adopt, counter, messages, serve } = rig;
    const say = (label: string): object => ({ '@accessibility': { label, description: 'From the agent.', live: 'polite' } });
    const all = (said: boolean): Record<string, unknown>[] => [
      { id: 'root', component: 'Card', child: 'go', ...(said && say('Your trip')) }, { id: 'go', component: 'Button', child: 'word', action: { event: { name: 'go' } }, ...(said && say('Go there')) }, { id: 'word', component: 'Text', text: 'Go' }];
    const set = rig.draw({ catalogId: rig.basicCatalog.id, components: all(true) });
    const served = serve(set.view, () => undefined);
    const [card, button] = ['.a2ui-card', 'button'].map(selector => served.querySelector(selector)!) as [Element, Element];
    // A server adds attributes to those of the view, and takes none away.
    button.setAttribute('aria-describedby', button.querySelector('.a2ui-notes')!.id);
    set.view.dispose();
    set.host.append(served);
    const count = counter(set.host);
    const adopted = adopt(set.surface, served);
    adopted.done();
    const spoken = (): unknown[] => [card, button].map(each => ['role', 'aria-label', 'aria-description', 'aria-live', 'aria-describedby'].map(name => each.getAttribute(name)?.replace(/^adopted.*/, 'its notes') ?? null));
    const steps: unknown[] = [count(), spoken()];
    set.send(messages.components(all(false)));
    steps.push(spoken(), [served.querySelector('.a2ui-card') === card, served.querySelector('button') === button]);
    adopted.dispose();
    return { steps, errors: rig.errors };
  });
  expect(seen).toEqual({
    steps: [
      dom({ attributes: 1 }), [['group', 'Your trip', 'From the agent.', 'polite', null], [null, 'Go there', 'From the agent.', 'polite', null]],
      [[null, null, null, null, null], [null, null, null, null, 'its notes']], [true, true],
    ], errors: [],
  });
});

test('no fallback is asked for while the page takes over what the server drew, which has none', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { adopt, counter, messages, serve } = rig;
    const column = (...children: string[]): Record<string, unknown> => messages.components([{ id: 'root', component: 'Column', children }]);
    const set = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['a', 'late', 'odd'] }, { id: 'a', component: 'Text', text: 'A' }, { id: 'odd', component: 'NotOfThisCatalog' }] });
    const served = serve(set.view, () => undefined);
    set.view.dispose();
    set.host.append(served);
    const count = counter(set.host);
    const asked: string[] = [];
    const stand = ({ componentId }: { componentId: string }): Element => { asked.push(componentId); return document.createElement('i'); };
    const adopted = adopt(set.surface, served, { fallbacks: { pending: stand, error: stand } });
    const before = [[...asked], count(), served.textContent];
    adopted.done();
    set.send(column('late', 'a', 'odd'));
    const after = [[...asked], served.querySelectorAll('i').length, served.textContent];
    adopted.dispose();
    return { before, after, errors: rig.errors };
  });
  expect(seen).toEqual({ before: [[], dom(), 'A'], after: [['late', 'odd'], 2, 'A'], errors: [] });
});
