// A surface that goes takes everything with it.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
declare global { var gone: WeakRef<Element>[]; var kept: ReturnType<Rig['draw']>[] }

const ENDS = ['dispose', 'deleteSurface', 'the owner ends', 'the processor is disposed'] as const;

for (const end of ENDS) test(`no listener or effect is left after teardown: ${end}`, async ({ page }) => {
  const seen = await page.evaluate(async end => {
    const { core, messages, mountSurface, runs, stage } = rig;
    // Listeners on what belongs to the page. One on an element of the surface goes with that element, which the end of
    // this test shows.
    const listeners: [EventTarget, ...Parameters<typeof EventTarget.prototype.addEventListener>][] = [];
    const { addEventListener, removeEventListener } = EventTarget.prototype;
    const isCapture = (options: unknown): boolean => (typeof options === 'object' ? (options as AddEventListenerOptions | null)?.capture : options) === true;
    EventTarget.prototype.addEventListener = function (this: EventTarget, ...args: Parameters<typeof addEventListener>) {
      if (!(this instanceof Element) || this.isConnected) listeners.push([this, ...args]);
      addEventListener.apply(this, args);
    };
    EventTarget.prototype.removeEventListener = function (this: EventTarget, ...args: Parameters<typeof removeEventListener>) {
      const at = listeners.findIndex(([target, type, listener, options]) => target === this && type === args[0] && listener === args[1] && isCapture(options) === isCapture(args[2]));
      if (at >= 0) listeners.splice(at, 1);
      removeEventListener.apply(this, args);
    };

    const set = stage();
    set.send(messages.create({ dataModel: { t: 't', rows: [{ id: 'a', label: '', value: '', delta: '' }] }, components: [
      { id: 'root', component: 'Column', children: ['probe', 'list', 'table', 'button', 'reads', 'odd', 'broken', 'late'] }, { id: 'probe', component: 'Probe', text: { '@path': '/t' } },
      { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Probe', text: { '@path': 'id' } }, { id: 'table', component: 'SummaryTable', title: { '@path': '/t' }, rows: { '@path': '/rows' } },
      { id: 'button', component: 'Button', child: 'probe', action: { event: { name: 'go' } } }, { id: 'odd', component: 'NotOfThisCatalog' }, { id: 'broken', component: 'ThrowsInBody', text: 'bad' },
      // It reads its text in the handler of a press, and in no binding.
      { id: 'reads', component: 'Handles', text: { '@path': '/t' } }] }));
    const surface = set.processor.surface('s')!;
    const before = set.host.childNodes.length;
    const { view, endOwner } = core.createRoot(endOwner => ({ view: mountSurface(surface, set.host), endOwner }));
    const element = view.element;
    const button = element.querySelector('button')!;
    element.querySelector<HTMLElement>('[data-a2ui-id=reads]')!.click();
    const live = set.processor.activeSubscriptions();
    globalThis.gone = [element, button].map(each => new WeakRef(each));

    if (end === 'dispose') view.dispose();
    else if (end === 'deleteSurface') set.send(messages.remove());
    else if (end === 'the owner ends') endOwner();
    else set.processor.dispose();
    view.dispose();
    runs.clear();

    // The data, a component and an event: whatever still listened would run.
    const reports = set.reports.length;
    surface.dataModel.set('/t', 'after');
    surface.dataModel.set('/rows/0/id', 'after');
    set.send(messages.components([{ id: 'late', component: 'Text', text: 'late' }, { id: 'broken', component: 'ThrowsInBody', text: 'good' }, { id: 'row', component: 'Text', text: 'x' }]));
    button.click();
    await null;
    const after = set.reports.slice(reports).filter(({ code }) => code !== 'INTEGRITY_ERROR').map(({ code }) => code);
    // A report holds what was thrown, and in Chrome that holds on to whatever the functions on its stack could see.
    set.reports.length = 0;
    // The page goes on, and so does the surface where only its view went.
    globalThis.kept = [set as never];
    return {
      live, nodes: set.host.childNodes.length - before, subscriptions: set.processor.activeSubscriptions(), model: surface.dataModel.activeSubscriptions, ran: [...runs], actions: set.actions.length,
      listeners: listeners.length, reports: after, errors: rig.errors,
    };
  }, end);
  expect(seen).toEqual({
    live: 7, nodes: 0, subscriptions: 0, model: 0, ran: [], actions: 0, listeners: 0,
    // The two that could not be drawn were reported when the drawing was done, unless nobody listens any more.
    reports: end === 'the processor is disposed' ? [] : ['UNKNOWN_COMPONENT_TYPE', 'EXECUTION_ERROR'], errors: [],
  });

  // And nothing on the page remembers the elements.
  const session = await page.context().newCDPSession(page);
  await session.send('HeapProfiler.collectGarbage');
  expect(await page.evaluate(() => globalThis.gone.map(each => each.deref()?.nodeName ?? null))).toEqual([null, null]);
});

test('rows that leave let go of their data, and their elements, while the surface lives', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { messages } = rig;
    const set = rig.draw({ dataModel: { rows: Array.from({ length: 100 }, (_, n) => ({ t: n })) }, components: [
      { id: 'root', component: 'List', children: { path: '/rows', componentId: 'card' } }, { id: 'card', component: 'Card', child: 'text' }, { id: 'text', component: 'Text', text: { '@path': 't' } }] });
    globalThis.kept = [set];
    set.count.stop();
    const steps = [set.processor.activeSubscriptions()];
    globalThis.gone = set.findAll('.a2ui-card').slice(1).map(each => new WeakRef(each));
    set.send(messages.data('/rows', [{ t: 'one' }])); steps.push(set.processor.activeSubscriptions());
    set.send(messages.components([{ id: 'root', component: 'Text', text: 'x' }])); steps.push(set.processor.activeSubscriptions());
    return steps;
  });
  expect(seen).toEqual([101, 2, 0]);
  const session = await page.context().newCDPSession(page);
  await session.send('HeapProfiler.collectGarbage');
  expect(await page.evaluate(() => globalThis.gone.filter(each => each.deref()).length)).toBe(0);
});
