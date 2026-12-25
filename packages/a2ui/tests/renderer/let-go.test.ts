// What a part of a component gives back when it ends before the component does: SECURITY.md section 6. The counts are
// those of the view itself, so nothing here depends on how long a page takes.
import { createEffect, createRoot, createShow, createSignal, h } from '@getforma/core';
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MAX_TEXT } from '../../src/engine/limits.js';
import { MessageProcessor, type A2uiReport, type ComponentImplementation, type RenderContext } from '../../src/index.js';
import { createView, drawRoot } from '../../src/renderer/kernel.js';
import type { Tracked } from '../../src/renderer/tracked.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

/** A surface whose root has the settings of a `type` of the Basic Catalog. It draws `part` in a `createShow`, and the component `other` next to it. */
function stage(type: string, part: (context: RenderContext) => Node[], settings: object, components: object[], dataModel: object) {
  const [open, setOpen] = createSignal(false);
  const impl: ComponentImplementation = { render: context => h('div', null, createShow(open, () => h('section', null, ...part(context))), context.child('beside', () => (components.some(each => (each as { id: string }).id === 'other') ? 'other' : undefined))) };
  const catalog = { ...basicCatalog, components: { ...basicCatalog.components, [type]: { ...basicCatalog.components[type]!, impl } } };
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel, components: [{ id: 'root', component: type, ...settings }, ...components] } });
  const surface = processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(reports));
  const [view, dispose] = createRoot(dispose => {
    const view = createView(surface, 'p');
    document.body.append(drawRoot(view).node);
    return [view, dispose] as const;
  });
  return {
    setOpen, dispose, processor,
    /** Everything that the view counts, and what the data model and the root still hold on to. */
    counts: () => ({ ...view.bounds.holds, listening: processor.activeSubscriptions() }),
    codes: async () => { await new Promise(resolve => setTimeout(resolve)); return reports.map(({ code, componentId }) => `${code} ${componentId}`); },
    isShort: () => view.bounds.isShort,
  };
}

const text = (id: string, path: string): object => ({ id, component: 'Text', text: { '@path': path } });
const CHECKED = { id: 'field', component: 'TextField', label: 'Name', value: { '@path': '/name' }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Say who you are.' }] };

it('a list, a text and a checked field in a createShow leave every count where it was, a thousand times', () => {
  const set = stage(
    'Row', context => [context.children('children'), context.child('note', () => 'note'), context.child('entry', () => 'field')],
    { children: { componentId: 'item', path: '/rows' } }, [text('item', 'name'), text('note', '/note'), CHECKED],
    { rows: [{ name: 'Ada' }, { name: 'Bob' }, { name: 'Cy' }], note: 'a note', name: '' },
  );
  const closed = set.counts();
  expect(closed).toEqual({ nodes: 1, characters: 0, rows: 0, subscriptions: 0, listening: 0 });
  set.setOpen(true);
  const open = set.counts();
  // The root, three rows, the note and the field. The list listens, and so does each row, the note, and the field with its rule.
  expect([open.nodes, open.subscriptions, open.listening, document.body.querySelectorAll('.a2ui-text').length, document.body.querySelectorAll('input').length]).toEqual([6, 7, 7, 4, 1]);
  // The names, the note, the label, and what the rule found: one for the result and its sentence.
  expect(open.characters).toBe('AdaBobCy'.length + 'a note'.length + 'Name'.length + 1 + 'Say who you are.'.length);
  for (let time = 0; time < 1000; time += 1) {
    set.setOpen(false);
    expect(set.counts()).toEqual(closed);
    set.setOpen(true);
    expect(set.counts()).toEqual(open);
  }
  set.dispose();
  expect(set.processor.activeSubscriptions()).toBe(0);
});

it('a getter that ends before its instance gives back its text, its rows and what it listens to, and what waited for that room is drawn', async () => {
  /** As the kernel ends the list of a position: `Tracked.release`. */
  const ending = <T>(getter: () => T | undefined): (() => T | undefined) => {
    createEffect(() => () => (getter as Tracked<T>).release?.());
    return getter;
  };
  const set = stage(
    'ChoicePicker', context => [h('p', null, ending(context.prop<string>('label'))), h('p', null, ending(context.prop('options', (value, count) => { const { length } = value as unknown[]; count(length, length, length); return String(length); })))],
    { label: { '@path': '/long' }, options: Array.from({ length: 50 }, (_, index) => ({ label: '', value: `${index}` })), value: [] }, [text('other', '/other')],
    { long: 'x'.repeat(MAX_TEXT - 300), other: 'y'.repeat(200) },
  );
  const closed = set.counts();
  expect([closed, document.body.querySelector('.a2ui-text')!.textContent!.length, set.isShort()]).toEqual([{ nodes: 2, characters: 200, rows: 0, subscriptions: 1, listening: 1 }, 200, false]);
  // The long text, an entry of the list for each of its rows, and the text beside them: fifty characters fewer than a surface holds.
  const part = { nodes: 2, characters: MAX_TEXT - 300 + 50, rows: 50, subscriptions: 2, listening: 2 };
  set.setOpen(true);
  expect(set.counts()).toEqual({ ...part, characters: part.characters + 200 });
  set.setOpen(false);
  expect(set.counts()).toEqual(closed);

  // Now the text beside the part grows while the part is there, and finds no room.
  set.setOpen(true);
  set.processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/other', value: 'z'.repeat(400) } });
  expect([document.body.querySelector('.a2ui-text')!.textContent, set.counts(), set.isShort()]).toEqual(['', part, true]);
  expect(await set.codes()).toEqual(['RECURSION_LIMIT_EXCEEDED other']);
  for (let time = 0; time < 1000; time += 1) {
    set.setOpen(false);
    set.setOpen(true);
  }
  // Each time something left, so the text was tried, and each time it had to give way again.
  await set.codes();
  expect([document.body.querySelector('.a2ui-text')!.textContent, set.counts(), set.isShort()]).toEqual(['', part, true]);
  set.setOpen(false);
  expect([document.body.querySelector('.a2ui-text')!.textContent, set.isShort()]).toEqual(['', true]);
  // It is tried once the drawing is done.
  expect(await set.codes()).toEqual(['RECURSION_LIMIT_EXCEEDED other']);
  expect([document.body.querySelector('.a2ui-text')!.textContent, set.counts(), set.isShort()]).toEqual(['z'.repeat(400), { ...closed, characters: 400 }, false]);
  set.dispose();
  expect(set.processor.activeSubscriptions()).toBe(0);
});
