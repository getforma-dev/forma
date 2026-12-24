import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { createShow, createSignal, h } from '@getforma/core';
import { expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type ComponentImplementation, type RenderContext } from '../../src/index.js';
import { catalog as controls } from '../fixtures/controls/generated/page.js';
import { optionsFor } from './options.js';

it('a list in a createShow lets go of what it follows each time it closes, also while the component stays', () => {
  const [open, setOpen] = createSignal(false);
  const impl: ComponentImplementation = { render: context => h('div', null, createShow(open, () => h('section', null, context.children('children')))) };
  const catalog = { ...basicCatalog, components: { ...basicCatalog.components, Row: { ...basicCatalog.components.Row!, impl } } };
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const components = [{ id: 'root', component: 'Row', children: { componentId: 'text', path: '/rows' } }, { id: 'text', component: 'Text', text: { '@path': 'name' } }];
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: { rows: [{ name: 'Ada' }, { name: 'Bob' }] }, components } });
  const view = mountSurface(processor.surface('s')!, document.createElement('main'));
  /** The kernel's own record of the component, which has nothing to let go of but its list. */
  const [root] = view.instances() as unknown as [{ releases: Set<unknown> }];
  const seen = () => [[...view.element.querySelectorAll('.a2ui-text')].map(({ textContent }) => textContent).join(), processor.activeSubscriptions(), root.releases.size];
  for (let time = 0; time < 10; time += 1) {
    setOpen(true);
    // The list, and the name in each of its rows.
    expect(seen()).toEqual(['Ada,Bob', 3, 1]);
    setOpen(false);
    expect(seen()).toEqual(['', 0, 0]);
  }
  setOpen(true);
  processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/rows/2', value: { name: 'Cy' } } });
  expect(seen()).toEqual(['Ada,Bob,Cy', 4, 1]);
  view.dispose();
  expect(processor.activeSubscriptions()).toBe(0);
});

it('a list whose rows move lets go of what it follows when it closes, also when a row that has left is asked where it was', async () => {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  const [open, setOpen] = createSignal(false);
  /** What each list was made with. Whatever still follows the component holds on to it. */
  const made: WeakRef<object>[] = [];
  const list = (context: RenderContext): Node => {
    const now = (): object => ({ componentId: 'row', path: '/rows' });
    made.push(new WeakRef(now));
    return h('section', null, context.children('children', now));
  };
  let rows: RenderContext[] = [];
  const row: ComponentImplementation = { render: context => { rows.push(context); return h('p', null, context.prop('text')); } };
  const { Row, Text } = basicCatalog.components;
  const impl: ComponentImplementation = { render: context => h('div', null, createShow(open, () => list(context))) };
  const catalog = { ...basicCatalog, components: { ...basicCatalog.components, Row: { ...Row!, impl }, Text: { ...Text!, impl: row } } };
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const components = [{ id: 'root', component: 'Row', children: [], '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } }, { id: 'row', component: 'Text', text: { '@path': 'id' } }];
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: { rows: [] }, components } });
  const { dataModel } = processor.surface('s')!;
  const view = mountSurface(processor.surface('s')!, document.createElement('main'));
  const places = (): string[] => rows.map(({ scope }) => scope.path);
  for (let time = 0; time < 100; time += 1) {
    dataModel.set('/rows', ['a', 'b', 'c'].map(id => ({ id })));
    setOpen(true);
    dataModel.set('/rows', ['c', 'a'].map(id => ({ id })));
    expect([view.element.querySelector('section')!.textContent, places()]).toEqual(['ca', ['/rows/1', '/rows/1', '/rows/0']]);
    setOpen(false);
    dataModel.set('/rows', []);
    expect(places()).toEqual(['/rows/1', '/rows/1', '/rows/0']);
    rows = [];
  }
  expect([made.length, processor.activeSubscriptions()]).toEqual([100, 0]);
  // A WeakRef holds on to what it refers to until the end of the task that made it.
  // And one collection need not find all: what a finished task still refers to goes with the next one.
  const held = (): number => made.filter(each => each.deref()).length;
  for (let time = 0; time < 10; time += 1) {
    await new Promise(resolve => setTimeout(resolve));
    collect();
    // To look at one keeps it until the end of the task too.
    await new Promise(resolve => setTimeout(resolve));
    if (held() < 2) break;
  }
  // The last one may still be in use.
  expect(held()).toBeLessThan(2);
  view.dispose();
});

it.each<[string, object, (context: RenderContext) => Node]>([
  ['Card', { child: 'text' }, context => context.child('child')],
  ['Row', { children: ['text'] }, context => context.children('children')],
])('a part of a %s in a createShow lets go of its data each time it closes', (type, properties, part) => {
  const [open, setOpen] = createSignal(false);
  // As the comment on RenderContext.child tells a component to draw a part that comes and goes.
  const impl: ComponentImplementation = { render: context => h('div', null, createShow(open, () => part(context))) };
  const catalog = { ...basicCatalog, components: { ...basicCatalog.components, [type]: { ...basicCatalog.components[type]!, impl } } };
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const components = [{ id: 'root', component: type, ...properties }, { id: 'text', component: 'Text', text: { '@path': '/name' } }];
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: { name: 'Ada' }, components } });
  const view = mountSurface(processor.surface('s')!, document.createElement('main'));
  const drawn = () => [view.element.querySelector('.a2ui-text')?.textContent, processor.activeSubscriptions()];

  expect(drawn()).toEqual([undefined, 0]);
  for (let time = 0; time < 3; time += 1) {
    setOpen(true);
    expect(drawn()).toEqual(['Ada', 1]);
    setOpen(false);
    expect(drawn()).toEqual([undefined, 0]);
  }
  setOpen(true);
  view.dispose();
  expect(processor.activeSubscriptions()).toBe(0);
});

it('a field in a row under a key with half of a character has its id, and its label finds it', () => {
  const catalog = { ...controls, components: { ...basicCatalog.components, ...controls.components } };
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const reports: string[] = [];
  processor.onReport(({ message }) => reports.push(message));
  const components = [{ id: 'root', component: 'Column', children: { componentId: 'field', path: '/a\ud800' } }, { id: 'field', component: 'Entry', label: 'l', value: { '@path': 'x' } }];
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: { 'a\ud800': [{ x: '1' }, { x: '2' }] }, components } });
  const view = mountSurface(processor.surface('s')!, document.createElement('main'));
  const ids = [...view.element.querySelectorAll('input')].map(({ id }) => id);
  expect([ids.length, new Set(ids).size, reports]).toEqual([2, 2, []]);
  expect([...view.element.querySelectorAll('label')].map(label => label.getAttribute('for'))).toEqual(ids);
  view.dispose();
});
