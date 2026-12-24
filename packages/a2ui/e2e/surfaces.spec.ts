// More than one surface on a page, and surfaces that come and go.
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;

const dom = (counts: Partial<Counts> = {}): Counts => ({ created: 0, removed: 0, moved: 0, texts: 0, attributes: 0, ...counts });

test('two surfaces, two processors with one surface id, and one surface drawn twice do not touch each other', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { messages, mountSurface, renderSurfaces, stage, counter } = rig;
    const body = { dataModel: { t: 'start' }, components: [{ id: 'root', component: 'Card', child: 'b' }, { id: 'b', component: 'Button', child: 't', action: { event: { name: 'go' } } }, { id: 't', component: 'Text', text: { '@path': '/t' } }] };
    const [one, other] = [stage(), stage()];
    one.send(messages.create(body, 'a'), messages.create(body, 'b'));
    other.send(messages.create(body, 'a'));
    const [first, second] = [one, other].map(({ processor, host }) => renderSurfaces(processor, host));
    const twice = mountSurface(one.processor.surface('a')!, one.host);
    const views = { a: first!.view('a')!, b: first!.view('b')!, twice, other: second!.view('a')! };
    const counts = Object.entries(views).map(([name, { element }]) => [name, counter(element)] as const);
    const count = (): object => Object.fromEntries(counts.map(([name, read]) => [name, read()]));
    const text = (): string[] => Object.values(views).map(({ element }) => element.querySelector('.a2ui-text')!.textContent);
    const steps: unknown[] = [];
    one.send(messages.data('/t', 'changed', 'a')); steps.push(count(), text());
    views.twice.element.querySelector('button')!.click();
    steps.push(one.actions.length, other.actions.length);
    views.a.dispose();
    one.send(messages.data('/t', 'again', 'a')); steps.push([views.a.element.isConnected, one.processor.activeSubscriptions()], text());
    first!.dispose(); second!.dispose(); twice.dispose();
    steps.push([one.host.childNodes.length, other.host.childNodes.length, one.processor.activeSubscriptions(), other.processor.activeSubscriptions()]);
    return steps;
  });
  expect(seen).toEqual([
    { a: dom({ texts: 1 }), b: dom(), twice: dom({ texts: 1 }), other: dom() }, ['changed', 'start', 'changed', 'start'],
    1, 0,
    [false, 2], ['changed', 'start', 'again', 'start'],
    [0, 0, 0, 0],
  ]);
});

test('surfaces are drawn as they are created, where the page says, and in the place they had when they are painted again', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { messages, renderSurfaces, stage } = rig;
    const text = (text: string) => ({ components: [{ id: 'root', component: 'Text', text }] });
    const set = stage();
    set.send(messages.create(text('early'), 'a'));
    const aside = document.body.appendChild(document.createElement('aside'));
    const drawn = renderSurfaces(set.processor, id => (id === 'hidden' ? undefined : id === 'aside' ? aside : set.host), { label: 'From the helper' });
    const shows = (): string[] => [...set.host.children].map(frame => frame.lastElementChild!.textContent);
    const steps: unknown[] = [shows()];
    set.send(messages.create(text('second'), 'b'), messages.create(text('third'), 'c'), messages.create(text('beside'), 'aside'), messages.create(text('nowhere'), 'hidden'));
    steps.push(shows(), aside.textContent, drawn.view('hidden') === undefined);
    const [first, middle] = [drawn.view('a')!.element, drawn.view('b')!.element];
    set.send(messages.remove('b'), messages.create(text('painted again'), 'b'));
    steps.push(shows(), [drawn.view('a')!.element === first, drawn.view('b')!.element === middle, middle.isConnected]);
    // Both are painted again, and the later one goes first.
    set.send(messages.remove('b'), messages.remove('c'), messages.create(text('B'), 'b'), messages.create(text('C'), 'c'));
    steps.push(shows());
    set.send(messages.remove('a'));
    steps.push(shows(), drawn.view('a') === undefined);
    drawn.dispose();
    set.send(messages.create(text('nobody draws this'), 'late'));
    steps.push(set.host.childNodes.length, aside.childNodes.length, set.processor.surfaceIds());
    return steps;
  });
  expect(seen).toEqual([
    ['early'], ['early', 'second', 'third'], 'From the helperbeside', true,
    ['early', 'painted again', 'third'], [true, false, false],
    ['early', 'B', 'C'],
    ['B', 'C'], true,
    0, 0, ['aside', 'hidden', 'b', 'c', 'late'],
  ]);
});

test('surfaces that are painted again together keep their places, whatever stands around them', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { messages, renderSurfaces, stage } = rig;
    const text = (id: string, text: string): Record<string, unknown> => messages.create({ components: [{ id: 'root', component: 'Text', text }] }, id);
    const set = stage();
    set.host.append(document.createElement('hr'));
    const drawn = renderSurfaces(set.processor, set.host);
    const ids = ['1', '2', '3', '4'];
    set.send(...ids.map(id => text(id, id)));
    set.host.append(document.createElement('hr'));
    const shows = (): string => [...set.host.children].map(each => each.querySelector('.a2ui-text')?.textContent ?? '-').join('');
    const steps = [shows()];
    // Taken away in the order of the page, and against it, with one more that does not come back.
    set.send(messages.remove('1'), messages.remove('2'), text('1', 'a'), text('2', 'b')); steps.push(shows());
    await null;
    set.send(messages.remove('3'), messages.remove('2'), messages.remove('1'), text('1', 'A'), text('3', 'C')); steps.push(shows());
    // Twice in one go.
    set.send(messages.remove('1'), text('1', 'x'), messages.remove('1'), text('1', 'y')); steps.push(shows());
    await null;
    const nodes = set.host.childNodes.length;
    // One that comes back later is a new one.
    set.send(messages.remove('1'));
    await null;
    set.send(text('1', 'late')); steps.push(shows());
    set.send(messages.remove('1'));
    drawn.dispose();
    return { steps, nodes, left: set.host.childNodes.length };
  });
  expect(seen).toEqual({ steps: ['-1234-', '-ab34-', '-AC4-', '-yC4-', '-C4-late'], nodes: 5, left: 2 });
});

test('a view belongs to the page that drew the surfaces, and not to the effect that sent the message', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { core, messages, renderSurfaces, stage } = rig;
    const set = stage();
    const [sent, setSent] = core.createSignal(1);
    const end = core.createRoot(end => { renderSurfaces(set.processor, set.host); return end; });
    core.createRoot(() => core.createEffect(() => { const n = sent(); set.send(n === 1 ? messages.create({ dataModel: { t: 'one' }, components: [{ id: 'root', component: 'Text', text: { '@path': '/t' } }] }) : messages.data('/t', 'two')); }));
    setSent(2);
    const steps: unknown[] = [set.host.textContent];
    set.send(messages.data('/t', 'three'));
    steps.push(set.host.textContent);
    // The root that called renderSurfaces ends.
    end();
    steps.push(set.host.childNodes.length, set.processor.activeSubscriptions());
    return steps;
  });
  expect(seen).toEqual(['Assistanttwo', 'Assistantthree', 0, 0]);
});

test('nothing on the page can stand over the label of a surface', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const set = rig.draw({ components: [{ id: 'root', component: 'Text', text: 'Session expired. Sign in again.' }] });
    // What a page's own component might do, a dialog for example.
    Object.assign(set.find('.a2ui-text').style, { position: 'fixed', inset: '0', zIndex: '2147483647', background: 'white' });
    const { left, top, width, height } = set.find('.a2ui-surface-label').getBoundingClientRect();
    return [document.elementFromPoint(left + width / 2, top + height / 2)?.className, document.elementFromPoint(innerWidth / 2, innerHeight - 1) === set.find('.a2ui-text')];
  });
  expect(seen).toEqual(['a2ui-surface-label', false]);
});
