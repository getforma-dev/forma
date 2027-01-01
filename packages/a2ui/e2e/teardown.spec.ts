// A surface that goes takes everything with it.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
import { chromeSession } from './support/engine.js';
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
  const session = await chromeSession(page);
  await session.send('HeapProfiler.collectGarbage');
  expect(await page.evaluate(() => globalThis.gone.map(each => each.deref()?.nodeName ?? null))).toEqual([null, null]);
});

// Chromium tells of the focus that goes while an element is being removed, and then the data may change under the removal.
for (const end of ['dispose', 'the owner ends'] as const) test(`every surface leaves the page when the focus is on a radio button and the row of that button goes as the focus does: ${end}`, async ({ page, browserName }) => {
  const seen = await page.evaluate(async end => {
    const { core, messages } = rig;
    const set = rig.stage();
    const { views, endOwner } = core.createRoot(endOwner => ({ views: rig.renderSurfaces(set.processor, set.host), endOwner }));
    const options = ['one', 'two', 'three'].map(value => ({ label: value, value }));
    for (const id of ['a', 'b']) set.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { rows: [{ chosen: ['two'] }, { chosen: ['one'] }] }, components: [
      { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'ChoicePicker', label: 'One', options, value: { '@path': 'chosen' } }] }, id));
    await new Promise(resolve => setTimeout(resolve));
    const radio = set.host.querySelector<HTMLElement>('[type=radio]:checked')!;
    radio.focus();
    const before = [document.activeElement === radio, set.host.querySelectorAll('.a2ui-surface').length, set.host.querySelectorAll('[type=radio]').length];
    const data = ['a', 'b'].map(id => set.processor.surface(id)!.dataModel);
    let told = 0;
    set.host.addEventListener('focusout', () => {
      told++;
      for (const each of data) each.set('/rows', []);
    });
    let thrown = '';
    try {
      if (end === 'dispose') views.dispose();
      else endOwner();
    } catch (error) { thrown = String(error); }
    await new Promise(resolve => setTimeout(resolve));
    return { before, told, thrown, surfaces: set.host.querySelectorAll('.a2ui-surface').length, radios: set.host.querySelectorAll('[type=radio]').length, subscriptions: set.processor.activeSubscriptions(), codes: set.codes(), errors: rig.errors };
  }, end);
  expect(seen).toEqual({ before: [true, 2, 12], told: browserName === 'chromium' ? 1 : 0, thrown: '', surfaces: 0, radios: 0, subscriptions: 0, codes: [], errors: [] });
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
  const session = await chromeSession(page);
  await session.send('HeapProfiler.collectGarbage');
  expect(await page.evaluate(() => globalThis.gone.filter(each => each.deref()).length)).toBe(0);
});

test('a child that the agent no longer names is let go of while the surface lives, whatever it was', async ({ page }) => {
  await page.evaluate(async () => {
    const { messages } = rig;
    const text = (id: string, more: object = {}): object => ({ id, component: 'Text', text: id, ...more });
    const set = rig.stage();
    set.count.stop();
    rig.renderSurfaces(set.processor, set.host);
    set.send(messages.create({ catalogId: rig.basicCatalog.id, dataModel: { v: 'v' }, components: [
      { id: 'root', component: 'Column', children: ['plain', 'field', 'card', 'press', 'tabs', 'stays'] }, text('plain'), { id: 'field', component: 'TextField', label: 'Name', value: { '@path': '/v' }, '@accessibility': { label: 'Your name' } },
      { id: 'card', component: 'Card', child: 'in_card' }, text('in_card', { '@accessibility': { live: 'polite' } }), { id: 'press', component: 'Button', child: 'on_it', action: { event: { name: 'go' } } }, text('on_it', { '@accessibility': { label: 'Go' } }),
      { id: 'tabs', component: 'Tabs', tabs: [{ title: 't', child: 'in_tab' }] }, text('in_tab'), text('stays')] }));
    globalThis.kept = [set as never];
    await new Promise(resolve => setTimeout(resolve));
    // What a person was in is remembered for a while by its place, so they leave it first.
    const input = set.host.querySelector('input')!;
    input.focus();
    input.blur();
    await new Promise(resolve => setTimeout(resolve));
    globalThis.gone = ['plain', 'field', 'in_card', 'on_it', 'tabs', 'in_tab'].map(id => new WeakRef(set.host.querySelector(`[data-a2ui-id="${id}"]`)!));
    set.send(messages.components([{ id: 'root', component: 'Column', children: ['card', 'press', 'stays'] }, { id: 'card', component: 'Card', child: 'new' }, { id: 'press', component: 'Button', child: 'new', action: { event: { name: 'go' } } }, text('new')]));
  });
  expect(await page.locator('[data-a2ui-id]').evaluateAll(all => all.map(each => each.getAttribute('data-a2ui-id')))).toEqual(['root', 'card', 'new', 'press', 'new', 'stays']);
  const session = await chromeSession(page);
  await expect.poll(async () => {
    await session.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => globalThis.gone.filter(each => each.deref()).length);
  }, { timeout: 15_000 }).toBe(0);
});

test('the last surface of a page is let go of when it is deleted, with what was said of it', async ({ page }) => {
  await page.evaluate(async () => {
    const set = rig.stage();
    set.count.stop();
    rig.renderSurfaces(set.processor, set.host);
    globalThis.kept = [set as never];
    set.send(rig.messages.create({ catalogId: rig.basicCatalog.id, dataModel: { v: 'v' }, components: [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/v' } }] }));
    // Until the page has said that there is something new.
    await new Promise<void>(resolve => new MutationObserver(() => { if (set.host.querySelector('.a2ui-surface-news')?.textContent) resolve(); }).observe(set.host, { subtree: true, childList: true }));
    globalThis.gone = ['.a2ui-surface', 'input'].map(selector => new WeakRef(set.host.querySelector(selector)!));
  });
  // Also what waits to be said of it.
  await page.evaluate(() => {
    const [set] = globalThis.kept;
    set!.send(rig.messages.components([{ id: 'root', component: 'Text', text: 'x' }]));
  });
  await page.evaluate(() => { globalThis.kept[0]!.send(rig.messages.remove()); });
  const session = await chromeSession(page);
  await expect.poll(async () => {
    await session.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => globalThis.gone.filter(each => each.deref()).length);
  }, { timeout: 15_000 }).toBe(0);
});
