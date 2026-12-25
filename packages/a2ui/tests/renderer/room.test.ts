// What finds no room, comes back and is told of, on a surface that holds little: SECURITY.md section 6.
import { createEffect, createShow, h } from '@getforma/core';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../src/engine/limits.js', async original => ({ ...(await original<object>()), MAX_TEXT: 50, MAX_NODES: 20 }));
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type A2uiReport, type ComponentImplementation, type RenderContext } from '../../src/index.js';
import type { Tracked } from '../../src/renderer/tracked.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

const turn = (): Promise<void> => new Promise(resolve => setTimeout(resolve));
const rows = (count: number): number[] => Array.from({ length: count }, () => 0);
const at = (path: string): object => ({ '@path': path });

/** A surface in which the component `gate` is drawn by the application, as `render` says. Its settings are those of a TextField. */
function stage(render: (context: RenderContext) => Node, gate: object, components: object[], dataModel: object) {
  const impl: ComponentImplementation = { render };
  const catalog = { ...basicCatalog, components: { ...basicCatalog.components, TextField: { ...basicCatalog.components.TextField!, impl } } };
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  const send = (message: object): void => processor.processMessages({ version: '1.0', ...message });
  send({ createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel, components: [{ id: 'gate', component: 'TextField', value: '', ...gate }, ...components] } });
  const surface = processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(reports));
  const { element } = mountSurface(surface, document.body);
  return {
    data: async (values: Record<string, unknown>) => {
      for (const [path, value] of Object.entries(values)) surface.dataModel.set(path, value as never);
      await turn();
    },
    send: async (component: object) => { send({ updateComponents: { surfaceId: 's', components: [component] } }); await turn(); },
    count: (selector: string) => element.querySelectorAll(selector).length,
    text: (selector: string) => element.querySelector(selector)?.textContent ?? null,
    isTold: () => element.querySelector('.a2ui-surface-notice')?.textContent === 'Part of this could not be shown.',
  };
}

const BIG = { id: 'big', component: 'Text', text: at('/big') };

it('a setting that comes back and closes a part of its component makes room for a list that was tried before it', async () => {
  const set = stage(
    context => { const mode = context.prop<string>('label'); return h('div', null, createShow(() => mode() !== 'the end of it', () => h('section', null, ...rows(10).map((_, index) => context.child(`part${index}`, () => 'x'))))); },
    { label: at('/mode') },
    [{ id: 'root', component: 'Column', children: ['big', 'gate', 'list'] }, BIG, { id: 'list', component: 'List', children: { path: '/list', componentId: 'y' } }, { id: 'x', component: 'Divider' }, { id: 'y', component: 'Icon', name: 'add' }],
    { big: '', mode: 'a', list: rows(2) },
  );
  const seen = (): unknown[] => [set.count('.a2ui-divider'), set.count('.a2ui-icon'), set.isTold()];
  await turn();
  expect(seen()).toEqual([10, 2, false]);
  await set.data({ '/list': rows(15) });
  // Twenty components: the root, the three in it, ten and six.
  expect(seen()).toEqual([10, 6, true]);
  await set.data({ '/big': 'x'.repeat(45), '/mode': 'the end of it' });
  expect(seen()).toEqual([10, 6, true]);
  // The large text goes, so the mode fits, and the ten leave after the list was tried.
  await set.data({ '/big': '' });
  expect(seen()).toEqual([0, 15, false]);
});

it('and so does a getter that ends with that part', async () => {
  const set = stage(
    context => {
      const mode = context.prop<string>('label');
      return h('div', null, createShow(() => mode() !== 'end', () => {
        const long = context.prop<string>('placeholder');
        // As the kernel ends the getter of a list of components.
        createEffect(() => () => (long as Tracked<string>).release?.());
        return h('section', null, () => long());
      }));
    },
    { label: at('/mode'), placeholder: 'p'.repeat(20) },
    [{ id: 'root', component: 'Column', children: ['big', 'late', 'gate'] }, BIG, { id: 'late', component: 'Text', text: at('/late') }],
    { big: '', late: '', mode: 'a' },
  );
  const seen = (): unknown[] => [set.text('[data-a2ui-id=late]')?.length, set.text('section')?.length, set.isTold()];
  await set.data({ '/big': 'x'.repeat(29) });
  await set.data({ '/late': 'l'.repeat(40) });
  await set.data({ '/mode': 'end' });
  expect(seen()).toEqual([0, 20, true]);
  await set.data({ '/big': '' });
  expect(seen()).toEqual([40, undefined, false]);
});

it('a person is no longer told of a setting that fits, also when the part that shows it is closed', async () => {
  const gate = { label: at('/open'), placeholder: at('/note') };
  const closed = async (): Promise<ReturnType<typeof stage>> => {
    const set = stage(
      context => { const open = context.prop<string>('label'); const note = context.prop<string>('placeholder'); return h('div', null, createShow(() => open() === 'y', () => h('section', null, () => note()))); },
      gate, [{ id: 'root', component: 'Column', children: ['gate', 'big'] }, BIG], { big: '', open: 'n', note: 'n'.repeat(9) },
    );
    await set.data({ '/big': 'x'.repeat(45) });
    expect(set.isTold()).toBe(false);
    await set.data({ '/open': 'y' });
    expect([set.text('section'), set.isTold()]).toEqual(['', true]);
    await set.data({ '/open': 'n' });
    expect([set.text('section'), set.isTold()]).toEqual([null, true]);
    return set;
  };
  // Something else leaves, the setting itself gets short, or the component comes again with a short one.
  for (const [what, change, note] of [
    ['room', set => set.data({ '/big': '' }), 'n'.repeat(9)],
    ['data', set => set.data({ '/note': 'n' }), 'n'],
    ['component', set => set.send({ id: 'gate', component: 'TextField', value: '', ...gate, placeholder: 'm' }), 'm'],
  ] as [string, (set: ReturnType<typeof stage>) => Promise<void>, string][]) {
    const set = await closed();
    await change(set);
    expect(set.isTold(), what).toBe(false);
    await set.data({ '/open': 'y' });
    expect([set.text('section'), set.isTold()], what).toEqual([note, false]);
    document.body.replaceChildren();
  }
});

it('a list is whole when what it takes the place of had much below it', async () => {
  const names = Array.from({ length: 10 }, (_, index) => `t${index}`);
  const set = stage(
    () => h('div'), { label: '' }, [{ id: 'root', component: 'Column', children: ['large'] }, { id: 'large', component: 'List', children: { path: '/list', componentId: 'x' } }, { id: 'x', component: 'Divider' }, ...names.map(id => ({ id, component: 'Icon', name: 'add' }))],
    { list: rows(16) },
  );
  await turn();
  expect([set.count('.a2ui-divider'), set.isTold()]).toEqual([16, false]);
  // There was room for two more. The one that leaves makes room for sixteen others.
  await set.send({ id: 'root', component: 'Column', children: names });
  expect([set.count('.a2ui-divider'), set.count('.a2ui-icon'), set.isTold()]).toEqual([0, 10, false]);
});

it('and one whose rows cannot be drawn for the length of their id is not asked for without end', async () => {
  const real = globalThis.queueMicrotask;
  let turns = 0;
  // Without an end, a fault here would hold the test for good.
  const queue = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation(run => { if ((turns += 1) < 1_000) real(run); });
  const long = 'x'.repeat(1_100);
  const set = stage(() => h('div'), { label: '' }, [{ id: 'root', component: 'List', children: { path: '/list', componentId: long } }, { id: long, component: 'Divider' }], { list: [] });
  await set.data({ '/list': rows(40) });
  await turn();
  queue.mockRestore();
  expect([set.count('.a2ui-divider'), turns < 100]).toEqual([0, true]);
});
