import { batch, createEffect, createRoot } from '@getforma/core';
import { describe, expect, it } from 'vitest';
import { resolveDynamic } from '../../src/engine.js';
import { bind, components, data, evaluationOf, remove, startSurface } from './support.js';

const ROWS = 1_000;
const rows = (): { name: string; note: { text: string } }[] => Array.from({ length: ROWS }, (_, index) => ({ name: `row ${index}`, note: { text: 'same' } }));

/** One binding for each row, each reading `name` and `note` in the scope of its own row. */
function startRows() {
  const started = startSurface({ dataModel: { rows: rows(), other: 0 } });
  const bindings = Array.from({ length: ROWS }, (_, index) => bind(started.model, read =>
    resolveDynamic({ name: { '@path': 'name' }, note: { '@path': 'note' } }, evaluationOf(started.surface, { read, scope: { path: `/rows/${index}`, index } }))));
  /** The bindings that ran again since the last call. */
  const ran = (): number[] => bindings.flatMap((binding, index) => {
    const again = binding.runs > 0;
    binding.runs = 0;
    return again ? [index] : [];
  });
  expect(ran()).toHaveLength(ROWS);
  return { ...started, bindings, ran };
}

describe('1,000 bindings', () => {
  it('run again only where what they read changed', () => {
    const { processor, bindings, ran } = startRows();
    const after = (...messages: unknown[]): number[] => { processor.processMessages(messages); return ran(); };

    expect(after(data('/rows/7/name', 'new')), 'the path itself').toEqual([7]);
    expect(bindings[7]!.value).toEqual({ name: 'new', note: { text: 'same' } });
    expect(after(data('/rows/8/note/text', 'inside')), 'something inside what was read').toEqual([8]);
    expect(after(data('/rows/9', { name: 'row 9', note: { text: 'other' } })), 'an ancestor, with one part different').toEqual([9]);
    expect(after(data('/other', 1), data('/rows/3/unread', 1)), 'nothing that was read').toEqual([]);
    expect(after(data('/rows/7/name', 'new')), 'the same value again').toEqual([]);

    const changed = rows();
    changed[500]!.name = 'only this one';
    expect(after(data('/rows', changed)), 'the whole list, compared part by part').toEqual([7, 8, 9, 500]);
    expect(after(data('/rows/1/name', 'a'), data('/rows/1/name', 'b'), data('/rows/1/note', null)), 'three messages of one call').toEqual([1]);
    expect(bindings[1]!.value).toEqual({ name: 'b', note: undefined });
    expect(after(data('/', null)), 'everything').toHaveLength(ROWS);
  });

  it('run once each for one change of all', () => {
    const { processor, bindings } = startRows();
    processor.processMessages(Array.from({ length: ROWS }, (_, index) => data(`/rows/${index}/name`, 'x')));
    expect(bindings.map(({ runs }) => runs)).toEqual(Array(ROWS).fill(1));
  });

  it('let go of a path that they do not read again', () => {
    const { processor, model, surface } = startSurface({ dataModel: { which: 'a', a: 1, b: 2 } });
    const binding = bind(model, read => resolveDynamic({ '@path': `/${String(read('/which'))}` }, evaluationOf(surface, { read })));
    expect([binding.value, model.activeSubscriptions]).toEqual([1, 2]);
    processor.processMessages(data('/which', 'b'));
    expect([binding.value, binding.runs, model.activeSubscriptions]).toEqual([2, 2, 2]);
    processor.processMessages(data('/a', 5));
    expect(binding.runs).toBe(2);
    binding.dispose();
    expect(model.activeSubscriptions).toBe(0);
  });

  it.each([
    ['deleteSurface', (started: ReturnType<typeof startRows>) => started.processor.processMessages(remove())],
    ['dispose', (started: ReturnType<typeof startRows>) => started.processor.dispose()],
  ])('leave no subscription after %s, whoever ends them', (_name, end) => {
    const started = startRows();
    const { processor, model, bindings, ran } = started;
    expect(processor.activeSubscriptions()).toBe(2 * ROWS);
    bindings[0]!.dispose();
    expect(processor.activeSubscriptions()).toBe(2 * ROWS - 2);
    end(started);
    expect([processor.activeSubscriptions(), model.activeSubscriptions]).toEqual([0, 0]);
    // What still holds the data of a surface that is gone neither wakes nor counts.
    model.set('/rows/5/name', 'late');
    expect(ran()).toEqual([]);
    bindings.forEach(binding => binding.dispose());
    expect(model.activeSubscriptions).toBe(0);
  });
});

describe('a component', () => {
  function watch(read: () => unknown) {
    const seen = { runs: 0, value: undefined as unknown };
    createRoot(() => createEffect(() => { seen.runs += 1; seen.value = read(); }));
    return seen;
  }

  // The proof's minor: one signal for the whole definition redrew every property.
  it('wakes the readers of the one property that changed, also when it is an object', () => {
    const { processor, surface } = startSurface();
    const send = (...list: Record<string, unknown>[]): void => processor.processMessages(components(...list));
    const card = surface.component('card');
    const [type, title, style, children, extra, whole] = ['type', 'title', 'style', 'children', 'extra', 'whole'].map(name =>
      watch(() => (name === 'type' ? card.type() : name === 'whole' ? card.definition() : name === 'extra' ? card.has('extra') : card.property(name))));
    const runs = (): number[] => [type, title, style, children, extra, whole].map(seen => { const { runs } = seen!; seen!.runs = 0; return runs; });
    expect(runs()).toEqual([1, 1, 1, 1, 1, 1]);
    expect(card.definition()).toBeUndefined();

    const sent = { id: 'card', component: 'Card', title: 'A', style: { color: { '@path': '/c' } }, children: ['x', 'y'] };
    send(sent);
    expect(runs()).toEqual([1, 1, 1, 1, 0, 1]);
    const { value } = style!;
    send({ ...sent, title: 'B' });
    expect(runs()).toEqual([0, 1, 0, 0, 0, 1]);
    expect(card.property('style')).toBe(value);
    send({ ...sent, title: 'B', style: { color: { '@path': '/d' } } });
    expect(runs()).toEqual([0, 0, 1, 0, 0, 1]);
    send({ ...sent, title: 'B', style: { color: { '@path': '/d' } }, extra: null });
    expect([runs(), extra!.value]).toEqual([[0, 0, 0, 0, 1, 1], true]);
    send({ ...sent, title: 'B', style: { color: { '@path': '/d' } }, extra: null });
    expect(runs()).toEqual([0, 0, 0, 0, 0, 0]);
    // A component is replaced whole: what is not sent again is gone.
    send({ id: 'card', component: 'Card', title: 'B' });
    expect(runs()).toEqual([0, 0, 1, 1, 1, 1]);
    expect([style!.value, extra!.value]).toEqual([undefined, false]);
  });

  it('is one object before and after it arrives, and keeps its own copy', () => {
    const { processor, surface } = startSurface();
    const late = surface.component('late');
    const seen = watch(() => [late.type(), late.catalog()?.id, late.property('text')]);
    expect([seen.value, surface.componentIds()]).toEqual([[undefined, undefined, undefined], []]);
    const sent = { id: 'late', component: 'Text', text: 'hello' };
    processor.processMessages(components(sent));
    expect([seen.value, seen.runs]).toEqual([['Text', 'urn:test:catalog', 'hello'], 2]);
    sent.text = 'changed by the sender';
    expect(late.property('text')).toBe('hello');
    expect(surface.component('late')).toBe(late);
    expect(surface.componentIds()).toEqual(['late']);
  });

  it('never takes a value for a function that updates one', () => {
    const { processor, surface } = startSurface();
    const seen = watch(() => surface.component('a').property('run'));
    const run = (): string => 'called';
    batch(() => processor.processMessages(components({ id: 'a', component: 'Text', run })));
    expect(seen.value).toBe(run);
  });
});
