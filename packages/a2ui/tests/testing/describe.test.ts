import { createShow, createSignal, h } from '@getforma/core';
import { expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type ComponentImplementation, type Instance } from '../../src/index.js';
import { catalogFromDocument, describeView, type ViewNode } from '../../src/testing.js';
import { optionsFor } from '../renderer/options.js';

const [open, setOpen] = createSignal(true);
const own: Record<string, ComponentImplementation> = {
  Throws: { render: () => { throw new Error('no'); } },
  // A child position in a part that comes and goes.
  Folds: { render: context => h('div', null, createShow(open, () => h('p', null, context.child('content')))) },
};
const OWN = { catalogId: 'urn:own', components: Object.fromEntries(Object.keys(own).map(name => [name, { type: 'object', properties: { component: { const: name }, content: { $ref: 'common_types.json#/$defs/Child' } } }])) };
const tables = catalogFromDocument(OWN).components;
const catalog = { ...basicCatalog, components: { ...basicCatalog.components, ...Object.fromEntries(Object.entries(own).map(([name, impl]) => [name, { ...tables[name]!, impl }])) } };

function draw(...components: object[]) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: { rows: [1, 2] }, components } });
  // A host that is on no page.
  return mountSurface(processor.surface('s')!, document.createElement('main'));
}
const plain = (node: ViewNode | undefined): unknown => node && JSON.parse(JSON.stringify(node, (key, value: unknown) => (key === 'element' ? undefined : value)));
const text = (id: string) => ({ id, component: 'Text', text: id });

it('gives every instance in order, drawn or not', () => {
  const view = draw({ id: 'root', component: 'Column', children: ['a', 'late', 'bad', 'odd', 'list'] }, text('a'), { id: 'bad', component: 'Throws' }, { id: 'odd', component: 'Odd' }, { id: 'list', component: 'List', children: { path: '/rows', componentId: 'a' } });
  const resolved = { state: 'resolved', type: 'Text', text: 'a' };
  expect(plain(describeView(view))).toEqual({ id: 'root', state: 'resolved', type: 'Column', children: [
    { id: 'a', ...resolved }, { id: 'late', state: 'pending' }, { id: 'bad', state: 'failed', type: 'Throws' }, { id: 'odd', state: 'unknown-type', type: 'Odd' },
    { id: 'list', state: 'resolved', type: 'List', children: [{ id: 'a', index: 0, ...resolved }, { id: 'a', index: 1, ...resolved }] }] });
  expect(describeView(view)?.children?.[0]?.element).toBe(view.element.querySelector('.a2ui-text'));
  view.dispose();
  expect(describeView(view)).toBeUndefined();
});

it('leaves out what stood in a part that its component took down', () => {
  setOpen(true);
  const view = draw({ id: 'root', component: 'Folds', content: 'a' }, text('a'));
  const shown = { id: 'root', state: 'resolved', type: 'Folds', children: [{ id: 'a', state: 'resolved', type: 'Text', text: 'a' }] };
  expect(plain(describeView(view))).toEqual(shown);
  setOpen(false);
  expect(plain(describeView(view))).toEqual({ ...shown, children: [] });
  setOpen(true);
  expect(plain(describeView(view))).toEqual(shown);
});

it('finds what is in a dialog that is open under the component it belongs to, and nothing else there', () => {
  const view = draw({ id: 'root', component: 'Row', children: ['modal', 'a'] }, { id: 'modal', component: 'Modal', trigger: 'a', content: 'b' }, text('a'), text('b'));
  view.element.querySelector<HTMLElement>('.a2ui-modal-trigger')!.click();
  const [a, b] = ['a', 'b'].map(id => ({ id, state: 'resolved', type: 'Text', text: id }));
  expect(plain(describeView(view))).toEqual({ id: 'root', state: 'resolved', type: 'Row', children: [{ id: 'modal', state: 'resolved', type: 'Modal', children: [a, b] }, a] });
  const content = view.element.querySelector('dialog [data-a2ui-id=b]')!;
  const extra = view.element.querySelector('dialog')!.appendChild(content.cloneNode(true)) as Element;
  expect(() => describeView(view)).toThrow('"b" is on the page and in no position');
  extra.remove();
  content.remove();
  expect(() => describeView(view)).toThrow('"b" is not on the page where it should be');
});

it('gives a page the instances to read and not to write', () => {
  const view = draw({ id: 'root', component: 'Row', children: ['a'] }, text('a'));
  const root = view.instances()[0] as Instance;
  // The type check is the test: it fails when one of these is allowed.
  const writes = [
    // @ts-expect-error -- only the kernel says what became of an instance
    () => { root.state = 'failed'; },
    // @ts-expect-error
    () => { root.released = true; },
    // @ts-expect-error
    () => root.positions.clear(),
    // @ts-expect-error -- the kernel's own
    () => root.releases,
  ];
  expect(writes).toHaveLength(4);
  expect([root.key, root.state, [...root.positions.keys()], root.positions.get('children')?.()[0]?.parent === root]).toEqual(['Row:root', 'resolved', ['children'], true]);
});

it('throws when the page shows something else', () => {
  const view = draw({ id: 'root', component: 'Row', children: ['a', 'b'] }, text('a'), text('b'));
  const [a, b] = view.element.querySelectorAll('.a2ui-text');
  a!.before(b!);
  expect(() => describeView(view)).toThrow('"a" is not on the page where it should be');
  a!.after(b!);
  a!.after(a!.cloneNode(true));
  expect(() => describeView(view)).toThrow('is not on the page where it should be');
  a!.remove();
  b!.after(b!.cloneNode(true));
  expect(() => describeView(view)).toThrow('"b" is on the page and in no position');
});
