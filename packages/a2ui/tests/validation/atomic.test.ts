// A message is applied whole or not at all, and a refused one leaves no trace (AS-3).
import { createEffect, createRoot } from '@getforma/core';
import { describe, expect, it } from 'vitest';
import { STRICT_VALIDATION, type SurfaceModel } from '../../src/engine.js';
import { checkMessage } from '../../src/engine/check.js';
import { box, CATALOG, contentsOf, create, data, page, rowsOf, text, update } from './support.js';

const FIRST = [box('root', 'a', 'grid'), text('a', { '@path': '/n' }), { id: 'grid', component: 'Grid', children: ['cell'] }, { id: 'cell', component: 'Cell', child: 'a' }];

/** One message for each rule that can refuse it. Each also holds changes that are right. */
const REFUSED: [name: string, message: unknown, code: string, path: string | undefined][] = [
  ['a setting that is missing', update(text('a', 'new'), text('new'), { id: 'x', component: 'Text' }), 'VALIDATION_FAILED', '/components/2/text'],
  ['an unknown type', update(text('a', 'new'), { id: 'x', component: 'Nope' }), 'VALIDATION_FAILED', '/components/1/component'],
  ['an id twice', update(text('a', 'new'), text('x'), text('x')), 'INTEGRITY_ERROR', '/components/2/id'],
  ['a cycle', update(text('new'), box('a', 'x'), box('x', 'a')), 'RECURSION_LIMIT_EXCEEDED', '/components/1'],
  ['a component that is its own child', update(text('new'), box('a', 'a')), 'RECURSION_LIMIT_EXCEEDED', '/components/1'],
  ['a parent that may not hold it', update(text('new'), box('root', 'a', 'grid', 'cell')), 'UNALLOWED_PARENT', '/components/1/children/2'],
  ['a type that its parent may not hold', update(text('new'), text('cell')), 'UNALLOWED_CHILD', '/components/1'],
  ['too deep a tree', update(text('new'), box('a', 'c0'), ...Array.from({ length: 50 }, (_, index) => box(`c${index}`, `c${index + 1}`))), 'RECURSION_LIMIT_EXCEEDED', undefined],
  ['too large a tree', update(text('new'), box('root', 'a', 'grid', 'l1'), rowsOf('l1', 'l2', '/rows'), rowsOf('l2', 'l3', '/rows'), text('l3')), 'RECURSION_LIMIT_EXCEEDED', '/components'],
  ['a reserved key', update(text('a', 'new'), text('x', { '@if': true })), 'INVALID_RESERVED_KEY', '/components/1/text/@if'],
  ['a path that is no path', update(text('a', 'new'), text('x', { '@path': '/a~2' })), 'VALIDATION_FAILED', '/components/1/text/@path'],
  ['a path to a prototype', update(text('a', 'new'), rowsOf('x', 'a', '/__proto__')), 'DATA_ERROR', '/components/1/children/path'],
  ['a row number outside a list', update(text('a', { '@call': '@index' })), 'VALIDATION_FAILED', '/components/0/text'],
  ['data with a prototype key', data('/m', { constructor: 1 }), 'DATA_ERROR', '/m'],
];

const BEFORE = { dataModel: { n: 1, rows: Array.from({ length: 101 }, () => 0) } };

it('a message with one invalid component leaves the surface exactly as it was', () => {
  const { processor, send, errors } = page();
  send(create(FIRST, BEFORE));
  const surface = processor.surface('s')!;
  const before = contentsOf(surface);
  const definitions = surface.componentIds().map(id => surface.component(id).definition());
  send(update(text('a', 'changed'), text('new'), box('root', 'a', 'new'), { id: 'bad', component: 'Text', text: 'x', color: 'red' }));
  expect(errors()).toEqual([['VALIDATION_FAILED', '/components/3/color', 's']]);
  expect(contentsOf(surface)).toEqual(before);
  surface.componentIds().forEach((id, index) => expect(surface.component(id).definition()).toBe(definitions[index]));
});

describe('a message that is refused for', () => {
  /** What every reader of the surface sees, and how often it looked. */
  function watch(surface: SurfaceModel) {
    const seen: string[] = [];
    createRoot(() => {
      for (const id of ['root', 'a', 'grid', 'cell', 'x', 'new']) createEffect(() => { surface.component(id).definition(); seen.push(id); });
    });
    for (const path of ['/', '/n', '/rows', '/m']) surface.dataModel.subscribe(path, () => seen.push(path));
    return seen;
  }

  it.each(REFUSED)('%s wakes nobody, gives one report, and the next message meets the surface of before', (_name, message, code, path) => {
    const { processor, reports, send } = page();
    send(create(FIRST, BEFORE));
    const surface = processor.surface('s')!;
    const before = contentsOf(surface);
    const seen = watch(surface);
    seen.length = 0;
    send(message);
    expect(reports.map(({ code, surfaceId }) => [code, surfaceId])).toEqual([[code, 's']]);
    if (path !== undefined) expect(reports[0]!.path).toBe(path);
    expect([contentsOf(surface), seen, processor.activeSubscriptions()]).toEqual([before, [], 4]);

    // The tree forgot it too: with the strictest settings what was there is complete, and has no component more.
    processor.processMessages(update(text('a', { '@path': '/n' })), { validationConfig: STRICT_VALIDATION });
    processor.complete();
    expect(reports).toHaveLength(1);
    expect(contentsOf(surface)).toEqual(before);
    send(update(text('a', 'after')));
    expect(seen).toEqual(['a']);
  });

  it.each(REFUSED.filter(([, message]) => 'updateComponents' in (message as object)))('%s makes no surface when createSurface brings it', (_name, message, code) => {
    const { processor, reports, send } = page();
    const created: string[] = [];
    processor.onSurfaceCreated(({ id }) => created.push(id));
    const { components } = (message as ReturnType<typeof update>).updateComponents;
    const ids = new Set(components.map(({ id }) => id));
    send(create([...FIRST.filter(({ id }) => !ids.has(id)), ...components], BEFORE), create([text('root')]));
    expect([reports.map(({ code }) => code), created, processor.surface('s')!.componentIds()]).toEqual([[code], ['s'], ['root']]);
  });
});

it('the messages around a refused one are applied, in one call or in several', () => {
  const messages = [create(FIRST, BEFORE), update(text('a', 'one')), update(text('a', 'two'), text('a', 'three')), data('/n', 2), update(text('late'))];
  const [together, apart] = [page(), page()];
  together.send(...messages);
  messages.forEach(message => apart.send(message));
  for (const { processor, errors } of [together, apart]) {
    const surface = processor.surface('s')!;
    expect([errors(), surface.component('a').property('text'), surface.dataModel.get('/n'), surface.component('late').type()]).toEqual([[['INTEGRITY_ERROR', '/components/1/id', 's']], 'one', 2, 'Text']);
  }
});

describe('one report for one message', () => {
  it('names the place that holds everything wrong with a component', () => {
    const { reports, send } = page();
    send(create([text('root')]), update(text('ok'), { id: 'x', component: 'Text', color: 'red', size: 3 }, { id: 'y', component: 'Text' }), update(text('x', { '@call': 'shout', args: { value: 1, more: 2 }, extra: 3 })));
    expect(reports.map(({ path, componentId }) => [path, componentId])).toEqual([['/components/1', 'x'], ['/components/0/text', 'x']]);
    expect(reports[0]!.message).toBe('components/1 has 3 problems. The first: components/1/text is required.');
  });

  it('and reading stops soon, whatever the message holds', () => {
    const { reports, send } = page();
    const wrong = update(...Array.from({ length: 5_000 }, (_, index) => ({ id: `c${index}`, component: 'Text', ...Object.fromEntries(Array.from({ length: 50 }, (_, key) => [`k${key}`, { '@if': 1 }])) })));
    send(create([text('root')]), wrong);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.message.length).toBeLessThan(200);
    const problems = checkMessage(wrong, { catalog: () => CATALOG, surface: () => ({ catalogId: CATALOG.id }) });
    expect([problems.length > 1, problems.length < 200]).toEqual([true, true]);
  });
});
