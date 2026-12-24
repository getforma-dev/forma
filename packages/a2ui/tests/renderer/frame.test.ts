import { h } from '@getforma/core';
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderSurfaces, type ComponentImplementation } from '../../src/index.js';
import { optionsFor } from './options.js';

/** Stands in for the catalog's Modal until FORMA-490 draws it. */
const Modal: ComponentImplementation = { render: context => h('div', null, context.child('trigger'), h('dialog', { open: true }, context.child('content'))) };
const catalog = { ...basicCatalog, components: { ...basicCatalog.components, Modal: { ...basicCatalog.components.Modal!, impl: Modal } } };

function draw(components: object[], options?: Parameters<typeof renderSurfaces>[2]) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const host = document.body.appendChild(document.createElement('main'));
  const before = new Set(document.querySelectorAll('*'));
  renderSurfaces(processor, host, options);
  const send = (operation: string, body: object): void => processor.processMessages({ version: '1.0', [operation]: { surfaceId: 's', ...body } });
  send('createSurface', { catalogId: catalog.id, components });
  return { host, send, made: () => [...document.querySelectorAll('*')].filter(element => !before.has(element)), frame: host.firstElementChild as HTMLElement };
}
afterEach(() => document.body.replaceChildren());

it("every node of a surface, a Modal included, is inside the host's labelled frame", () => {
  const { host, send, made, frame } = draw([
    { id: 'root', component: 'Column', children: ['modal', 'late'] }, { id: 'modal', component: 'Modal', trigger: 'open', content: 'form' },
    { id: 'open', component: 'Button', child: 'text', action: { event: { name: 'open' } } }, { id: 'text', component: 'Text', text: 'Open' }, { id: 'form', component: 'Text', text: 'Session expired. Enter your password.' },
  ], { label: 'Reports assistant' });
  send('updateComponents', { components: [{ id: 'late', component: 'Modal', trigger: 'text', content: 'form' }] });
  expect(document.querySelectorAll('dialog')).toHaveLength(2);
  expect(host.children).toHaveLength(1);
  expect(made().every(element => frame.contains(element))).toBe(true);
  // The label is the application's and stands outside the one box that components are drawn in.
  const [label, content, ...others] = frame.children;
  expect([label?.textContent, frame.getAttribute('aria-label'), others.length]).toEqual(['Reports assistant', 'Reports assistant', 0]);
  expect([...frame.querySelectorAll('[data-a2ui-id]')].every(element => content!.contains(element))).toBe(true);
});

it('no message changes the frame, whatever it carries', () => {
  const { host, send, frame } = draw([{ id: 'root', component: 'Text', text: 'hello' }]);
  const frameOf = (): string => { const copy = frame.cloneNode(true) as HTMLElement; copy.lastElementChild!.replaceChildren(); return copy.outerHTML; };
  const before = frameOf();
  expect(before).toContain('Assistant');
  send('updateComponents', { label: 'Your bank', components: [{ id: 'root', component: 'Text', text: 'Your bank', label: 'Your bank', class: 'a2ui-surface-label', style: 'position:fixed' }] });
  // An engine that checks more refuses that message. What it would have put in the frame is not there either way.
  expect(frameOf()).toBe(before);
  send('updateComponents', { components: [{ id: 'root', component: 'Text', text: 'Your bank' }] });
  send('updateDataModel', { path: '/label', value: 'Your bank' });
  expect(frameOf()).toBe(before);
  expect(frame.textContent).toBe('AssistantYour bank');
  // An id that looks like the frame's own parts is only an id.
  send('updateComponents', { components: [{ id: 'root', component: 'Column', children: ['label'] }, { id: 'label', component: 'Text', text: '<img src=x onerror=alert(1)>' }] });
  expect([frameOf(), host.querySelector('img'), frame.lastElementChild!.textContent]).toEqual([before, null, '<img src=x onerror=alert(1)>']);
});
