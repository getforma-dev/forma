import { batch } from '@getforma/core';
import { afterEach, expect, it, vi } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderSurfaces, type ComponentImplementation } from '../../src/index.js';
import { optionsFor } from './options.js';

function draw(components: object[], options?: Parameters<typeof renderSurfaces>[2]) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog], ...optionsFor('permissive') });
  const host = document.body.appendChild(document.createElement('main'));
  const before = new Set(document.querySelectorAll('*'));
  renderSurfaces(processor, host, options);
  const send = (operation: string, body: object): void => processor.processMessages({ version: '1.0', [operation]: { surfaceId: 's', ...body } });
  send('createSurface', { catalogId: basicCatalog.id, components });
  return { host, send, made: () => [...document.querySelectorAll('*')].filter(element => !before.has(element)), frame: host.firstElementChild as HTMLElement };
}
afterEach(() => document.body.replaceChildren());

it("every node of a surface, a Modal included, is inside the host's labelled frame", () => {
  const { host, send, made, frame } = draw([
    { id: 'root', component: 'Column', children: ['modal', 'late'] }, { id: 'modal', component: 'Modal', trigger: 'open', content: 'form' },
    { id: 'open', component: 'Button', child: 'text', action: { event: { name: 'open' } } }, { id: 'text', component: 'Text', text: 'Open' }, { id: 'form', component: 'Text', text: 'Session expired. Enter your password.' },
  ], { label: 'Reports assistant' });
  send('updateComponents', { components: [{ id: 'late', component: 'Modal', trigger: 'text', content: 'form' }] });
  frame.querySelectorAll<HTMLElement>('.a2ui-modal-trigger').forEach(trigger => trigger.click());
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(2);
  expect(host.children).toHaveLength(1);
  expect(made().every(element => frame.contains(element))).toBe(true);
  // The label is the application's and stands outside the one box that components are drawn in.
  const [label, content, ...others] = frame.children;
  expect([label?.textContent, frame.getAttribute('aria-label'), others.length]).toEqual(['Reports assistant', 'Reports assistant', 0]);
  expect([...frame.querySelectorAll('[data-a2ui-id]')].every(element => content!.contains(element))).toBe(true);
  expect([...frame.querySelectorAll('dialog')].every(element => content!.contains(element))).toBe(true);
});

it('a surface stands in its host when the call that brings it is over, or the batch around that call', () => {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog] });
  const host = document.body.appendChild(document.createElement('main'));
  renderSurfaces(processor, host);
  const seen: [string, number][] = [];
  const look = (when: string): void => { seen.push([when, host.childElementCount]); };
  processor.onSurfaceCreated(() => look('created'));
  const create = (surfaceId: string): void => {
    processor.processMessages({ version: '1.0', createSurface: { surfaceId, catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Text', text: 'hello' }] } });
    look('called');
  };
  create('a');
  batch(() => create('b'));
  look('batched');
  expect(seen).toEqual([['created', 0], ['called', 1], ['created', 1], ['called', 1], ['batched', 2]]);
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

it('two surfaces of one page have the names that the application gives them, on their frames and when there is news', async () => {
  vi.useFakeTimers();
  try {
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog] });
    const host = document.body.appendChild(document.createElement('main'));
    renderSurfaces(processor, host, { labelOf: id => `Reports: ${id}` });
    for (const surfaceId of ['March', 'April']) {
      processor.processMessages({ version: '1.0', createSurface: { surfaceId, catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Text', text: surfaceId }] } });
      await vi.advanceTimersByTimeAsync(7_000);
      expect(host.querySelector('.a2ui-surface-news')?.textContent).toBe(`Reports: ${surfaceId}: new content`);
    }
    expect([...host.children].map(frame => [frame.getAttribute('aria-label'), frame.querySelector('.a2ui-surface-label')?.textContent])).toEqual([['Reports: March', 'Reports: March'], ['Reports: April', 'Reports: April']]);
  } finally {
    vi.useRealTimers();
  }
});

it('whoever hears of a surface after the page draws it finds that the view has let go when the surface ends', () => {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog] });
  const host = document.body.appendChild(document.createElement('main'));
  const drawn = renderSurfaces(processor, host);
  const held: unknown[] = [];
  processor.onSurfaceCreated(surface => { surface.onDisposed(() => held.push([surface.id, surface.dataModel.activeSubscriptions, host.childElementCount])); });
  const create = { version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, dataModel: { t: 't' }, components: [{ id: 'root', component: 'Text', text: { '@path': '/t' } }] } };
  const remove = { version: '1.0', deleteSurface: { surfaceId: 's' } };
  processor.processMessages(create);
  expect([processor.surface('s')?.dataModel.activeSubscriptions, host.textContent]).toEqual([1, 'Assistantt']);
  processor.processMessages([remove, create, remove, create]);
  expect(held.splice(0)).toEqual([['s', 0, 0], ['s', 0, 0]]);
  expect([host.childElementCount, drawn.view('s')?.element]).toEqual([1, host.firstElementChild]);
  // One that is not drawn yet when the page lets go of all is not drawn at all.
  processor.onSurfaceCreated(() => drawn.dispose());
  processor.processMessages({ ...create, createSurface: { ...create.createSurface, surfaceId: 'late' } });
  expect(host.childNodes).toHaveLength(0);
  processor.dispose();
});
