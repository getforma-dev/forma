// The end of a run, as whoever draws the surface hears of it.
import { createEffect, createRoot } from '@getforma/core';
import { expect, it } from 'vitest';
import { FORMA_VALIDATION } from '../../src/engine.js';
import { box, create, page, text, update } from './support.js';

it('marks what did not arrive, also a root that nobody named, until it arrives', () => {
  const { processor, send } = page();
  send(create([box('root', 'late')]), create(undefined, {}, 'empty'));
  const [surface, empty] = [processor.surface('s')!, processor.surface('empty')!];
  const seen: boolean[] = [];
  createRoot(() => createEffect(() => { seen.push(surface.isUnresolved('late')); }));
  processor.settle();
  processor.settle('s');
  expect([['late', 'root', 'unheard of'].map(id => surface.isUnresolved(id)), empty.isUnresolved('root'), seen]).toEqual([[true, false, false], true, [false, true]]);
  // Another run has begun, and nobody has said that this one brings it.
  send(update(text('other'), box('root', 'late', 'other', 'next')));
  expect(['late', 'next'].map(id => surface.isUnresolved(id))).toEqual([true, false]);
  send(update(text('late')));
  expect([surface.isUnresolved('late'), seen]).toEqual([false, [false, true, false]]);
});

it('is for one surface or for all, and reports nothing; a run that is complete does both', () => {
  const { processor, errors, send } = page(FORMA_VALIDATION);
  send(create([box('root', 'late')], {}, 'a'), create([box('root', 'late')], {}, 'b'));
  const missing = (): boolean[] => ['a', 'b'].map(id => processor.surface(id)!.isUnresolved('late'));
  processor.settle('a');
  processor.settle('nowhere');
  expect([missing(), errors()]).toEqual([[true, false], []]);
  processor.complete();
  expect([missing(), errors().map(([code, , surfaceId]) => [code, surfaceId])]).toEqual([[true, true], [['INTEGRITY_ERROR', 'a'], ['INTEGRITY_ERROR', 'b']]]);
});

it('knows whether a run has ended since a component became what it is', () => {
  const { processor, send } = page();
  send(create([box('root', 'late')]));
  const surface = processor.surface('s')!;
  const seen: boolean[] = [];
  createRoot(() => createEffect(() => { seen.push(surface.isSettled('root')); }));
  processor.settle();
  // The same once more is no news. Another one may be bound to what is yet to come.
  send(update(box('root', 'late')), update(text('late')));
  expect([surface.isSettled('late'), surface.isSettled('unheard of'), seen]).toEqual([false, false, [false, true]]);
  send(update(box('root', 'late', 'next')));
  processor.complete();
  expect([surface.isSettled('late'), seen]).toEqual([true, [false, true, false, true]]);
});

it('counts a component that is sent again as it was from then on, and leaves the others', () => {
  const { processor, send } = page();
  send(create([box('root', 'a', 'b'), text('a'), text('b')]));
  const surface = processor.surface('s')!;
  const settled = (): boolean[] => ['a', 'b'].map(id => surface.isSettled(id));
  for (let run = 0; run < 3; run += 1) {
    processor.settle();
    expect(settled()).toEqual([true, true]);
    send(update(text('a')));
    expect(settled()).toEqual([false, true]);
  }
});
