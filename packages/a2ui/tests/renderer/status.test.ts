// What a person is told of the surfaces that are not there yet, and of a surface that is not whole.
import { createRoot, createSignal } from '@getforma/core';
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface, renderStatuses, renderSurfaces, type ComponentImplementation, type Messages, type MountOptions } from '../../src/index.js';
import type { Status } from '../../src/renderer/status.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

type Kind = Status['status'];
function statusLine(messages?: Messages) {
  const host = document.body.appendChild(document.createElement('div'));
  const [statuses, set] = createSignal<readonly Status[]>([]);
  const end = renderStatuses(statuses, host, { ...(messages && { messages }) });
  const line = host.querySelector('.a2ui-status-text')!;
  return {
    host, line, end,
    put: (...kinds: Kind[]) => set(kinds.map((status, index) => ({ messageId: String(index), status }))),
    shows: () => [line.textContent, host.querySelectorAll('.a2ui-placeholder').length],
  };
}

it('one sentence and one box stand for every surface that is being made, and neither is written again while that lasts', async () => {
  const { host, line, put, shows } = statusLine();
  expect(shows()).toEqual(['', 0]);
  put('building');
  expect(shows()).toEqual(['This is being prepared.', 1]);
  expect([line.getAttribute('role'), line.getAttribute('lang'), host.querySelector('.a2ui-placeholder')!.getAttribute('aria-busy')]).toEqual(['status', 'en', 'true']);
  const changes: MutationRecord[] = [];
  const observer = new MutationObserver(records => changes.push(...records));
  observer.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
  put('retrying');
  put('building', 'retrying', 'building');
  // One that failed waits for its turn: the others may still go well.
  put('failed', 'building');
  await Promise.resolve();
  expect([changes, shows()]).toEqual([[], ['This is being prepared.', 1]]);
});

it('says once that something failed, and never that all is well', () => {
  const { put, shows } = statusLine();
  const seen = new Set<unknown>();
  for (const kinds of [['building'], ['failed'], ['failed', 'failed'], []] as Kind[][]) { put(...kinds); seen.add(JSON.stringify(shows())); }
  expect([...seen]).toEqual(['["This is being prepared.",1]', '["This could not be shown.",0]', '["",0]']);
});

it('takes its words from the application, and leaves with whoever asked for it', () => {
  const { host, put, line, shows, end } = statusLine({ lang: 'de', building: 'Wird vorbereitet.' });
  put('building');
  expect([shows(), line.getAttribute('lang')]).toEqual([['Wird vorbereitet.', 1], 'de']);
  put('failed');
  expect([shows(), line.getAttribute('lang')]).toEqual([['This could not be shown.', 0], 'en']);
  end();
  expect(host.childNodes).toHaveLength(0);
  createRoot(dispose => {
    renderStatuses(() => [], host);
    expect(host.childNodes).toHaveLength(1);
    dispose();
  });
  expect(host.childNodes).toHaveLength(0);
});

it('stays under the surfaces that come after it into its place, and is not moved for them', async () => {
  const { host, put } = statusLine();
  const status = host.querySelector('.a2ui-status')!;
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog], ...optionsFor('permissive') });
  const views = renderSurfaces(processor, host);
  const create = (surfaceId: string): object => ({ version: '1.0', createSurface: { surfaceId, catalogId: basicCatalog.id, components: [text('root')] } });
  const order = (): unknown[] => [...host.children].map(each => (each === status ? 'status' : each.getAttribute('data-a2ui-surface')));
  const removed: Node[] = [];
  const observer = new MutationObserver(records => removed.push(...records.flatMap(({ removedNodes }) => [...removedNodes])));
  observer.observe(host, { childList: true });
  processor.processMessages(create('a') as never);
  put('building');
  processor.processMessages(create('b') as never);
  expect(order()).toEqual(['a', 'b', 'status']);
  // Painted again, a surface has the place that it had.
  processor.processMessages([{ version: '1.0', deleteSurface: { surfaceId: 'a' } }, create('a')] as never);
  await Promise.resolve();
  expect(order()).toEqual(['a', 'b', 'status']);
  // A screen reader follows the element, so it never leaves the page.
  expect([removed.length > 0, removed.includes(status)]).toEqual([true, false]);

  // What the application put after it is newer than the status, and a surface is newer still.
  const own = host.appendChild(document.createElement('p'));
  processor.processMessages(create('c') as never);
  expect(order()).toEqual(['a', 'b', 'status', null, 'c']);
  expect(own.nextElementSibling).toBe(views.view('c')!.element);
  views.dispose();
});

// ---- a surface

const column = (...children: string[]): object => ({ id: 'root', component: 'Column', children });
const text = (id: string): object => ({ id, component: 'Text', text: id });

function draw(components: object[], options?: MountOptions) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog], ...optionsFor('permissive') });
  const send = (...components: object[]): void => processor.processMessages({ version: '1.0', updateComponents: { surfaceId: 's', components } });
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, ...(components.length > 0 && { components }) } });
  const { element } = mountSurface(processor.surface('s')!, document.body, options);
  /** What stands below the box of the components. */
  const notice = async (): Promise<string[]> => { await Promise.resolve(); return [...element.children].slice(2).map(({ textContent }) => textContent); };
  return { processor, send, element, notice };
}

it('a part that is missing when the run ends is said once below the surface, until it comes', async () => {
  const { processor, send, notice } = draw([column('a', 'b', 'c'), text('a')]);
  // The place for the sentence is there before it, or a screen reader may miss it.
  expect(await notice()).toEqual(['']);
  processor.complete();
  expect(await notice()).toEqual(['Part of this could not be shown.']);
  // The next run may bring something else first.
  send(text('a2'), column('a', 'b', 'c', 'd'));
  processor.complete();
  expect(await notice()).toEqual(['Part of this could not be shown.']);
  send(text('b'), text('c'));
  expect(await notice()).toEqual(['Part of this could not be shown.']);
  send(text('d'));
  expect(await notice()).toEqual([]);
});

it('says of what cannot be drawn at once, and of a surface without a root that there is nothing', async () => {
  const unknown = draw([column('a', 'x', 'y'), text('a'), { id: 'x', component: 'Chart' }, { id: 'y', component: 'Card', child: 'root' }]);
  expect(await unknown.notice()).toEqual(['Part of this could not be shown.']);
  unknown.send(text('x'), text('y'));
  expect(await unknown.notice()).toEqual([]);

  const empty = draw([]);
  expect(await empty.notice()).toEqual(['']);
  empty.processor.settle('s');
  expect(await empty.notice()).toEqual(['This could not be shown.']);
  expect((await draw([{ id: 'root', component: 'Chart' }]).notice())).toEqual(['This could not be shown.']);
});

it('says nothing where the application has its own word for it, or wants none', async () => {
  const cannot = [column('x'), { id: 'x', component: 'Chart' }];
  const own = draw(cannot, { fallbacks: { error: () => Object.assign(document.createElement('i'), { textContent: 'My own word' }) } });
  expect([await own.notice(), own.element.textContent]).toEqual([[], 'AssistantMy own word']);
  const none = draw(cannot, { fallbacks: { error: () => null } });
  expect([await none.notice(), none.element.textContent]).toEqual([[], 'Assistant']);
  // Its word for what may still come is none for what did not.
  const pending = draw([column('x')], { fallbacks: { pending: () => document.createElement('i') } });
  pending.processor.complete();
  expect([await pending.notice(), pending.element.querySelector('i')]).toEqual([['Part of this could not be shown.'], null]);
});
