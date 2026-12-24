import { createShow, createSignal, h } from '@getforma/core';
import { expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type ComponentImplementation, type RenderContext } from '../../src/index.js';
import { optionsFor } from './options.js';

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
