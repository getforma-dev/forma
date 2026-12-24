// The one way an instance reads its component and the data, so that a change wakes only what read it (D12).
import { createComputed, createEffect, createSignal, runWithOwner } from '@getforma/core';
import type { Subscription } from '../engine/data-model.js';
import { newBudget, type Budget, type Read } from '../engine/dynamic.js';
import { A2uiError, reportOf } from '../engine/errors.js';
import { MAX_PATH } from '../engine/limits.js';
import { readable } from '../engine/pointer.js';
import type { Held, View } from './kernel.js';

/** Only a value that cannot change in place can say that nothing changed: data is written in place. */
const unchanged = (before: unknown, now: unknown): boolean => Object.is(before, now) && (now === null || typeof now !== 'object');

/**
 * What a subscription counts for. The data model keeps its path, and something for each part of it, and in each row of a
 * list both may be the row's own. Two parts take about as much as a whole subscription by a short path. So one by a path
 * of up to four parts is one, and from there on each two parts are one more, and so are each 128 characters.
 */
const weightOf = (path: string): number => Math.max(1, (path.split('/').length - 2) >> 1) + (path.length >> 7);

/**
 * Whether the component still is what the instance was drawn for. When its type changes, the bindings of the instance
 * may run once more before it leaves, and they must not read the properties of what comes next.
 */
export function isOwn({ surface }: View, { componentId, type, catalog }: Held): boolean {
  const model = surface.component(componentId);
  return model.type() === type && model.catalog() === catalog;
}

/** A tracked getter, and how to end it before its instance does. */
export interface Tracked<T> {
  (): T | undefined;
  release?: () => void;
}

/**
 * A getter for what `compute` makes of the instance's component and the data. It computes again when a property or a
 * path that it read last time changes, and wakes its readers unless the result is the `same`. What `compute` throws is
 * reported, and the value is then undefined. When that was a limit of the surface, it computes again once something else
 * has left the surface, and it is reported if that did not help. `release` ends it before its instance does: it gives
 * back what it holds, and what waits for room is tried.
 *
 * What `compute` spends of the `budget` it is given is the drawing's. When it runs again in the same drawing it first
 * gives back what it spent before: so many small writes to one long list do not add up.
 *
 * It holds its data subscriptions itself: a cleanup inside a computed would go to whatever reads it (FORMA-560).
 */
export function tracked<T>(view: View, instance: Held, compute: (read: Read, budget: Budget) => T, same: (before: T | undefined, now: T | undefined) => boolean = unchanged): Tracked<T> {
  const { bounds } = view;
  let held: Map<string, Subscription> | undefined;
  let over = false;
  let version: ReturnType<typeof createSignal<number>> | undefined;
  /** Made for a getter that was left out. */
  let again: (() => void) | undefined;
  /** What reads a getter that was left out. The page may not, where it is in a part that is closed, and then nobody would hear that it fits. */
  let reader: (() => void) | undefined;
  /** The limit that the last run met. */
  let short: unknown;
  let spent: { readonly of: Budget; readonly all: Budget; readonly input: number; readonly values: number } | undefined;
  const readIt = (): (() => void) => runWithOwner(null, () => createEffect(() => { cell(); }));
  const cell = createComputed<{ readonly value: T | undefined }>(before => {
    version?.[0]();
    if (over || instance.released || !isOwn(view, instance)) return before ?? { value: undefined };
    let reading: Map<string, Subscription> | undefined;
    const read: Read = path => {
      // Not kept: each row has a text of its own for it.
      if (path.length > MAX_PATH) readable(path);
      version ??= createSignal(0);
      const [track, changed] = version;
      track();
      let subscription = reading?.get(path);
      if (subscription === undefined) {
        subscription = held?.get(path);
        if (subscription === undefined) {
          bounds.take('subscriptions', weightOf(path), instance.holds);
          subscription = view.surface.dataModel.subscribe(path, () => changed(count => count + 1));
        }
        (reading ??= new Map()).set(path, subscription);
      }
      return subscription.value;
    };
    const { budget, bounds: { shared: { budget: all } } } = view;
    for (const each of [budget, all]) if (spent && (spent.of === each || spent.all === each)) {
      each.input += spent.input;
      each.values += spent.values;
    }
    const [input, values] = [Math.min(budget.input, all.input), Math.min(budget.values, all.values)];
    // Its own, because another getter may compute while this one does.
    const own = newBudget(input, values);
    let value: T | undefined;
    short = undefined;
    try {
      value = compute(read, own);
    } catch (error) {
      if (error instanceof A2uiError && error.code === 'RECURSION_LIMIT_EXCEEDED') {
        // Read here, so that this run is one that the signal wakes.
        (version ??= createSignal(0))[0]();
        bounds.wait(again ??= () => version?.[1](count => count + 1));
        short = error;
        bounds.after(() => {
          if (!over) reader ??= readIt();
          if (short !== undefined) view.surface.report(reportOf(short, instance.componentId));
        });
      } else view.report(error, instance);
    }
    if (again !== undefined && short === undefined) bounds.fits(again);
    spent = own.input === input && own.values === values ? undefined : { of: budget, all, input: input - own.input, values: values - own.values };
    if (spent !== undefined) for (const each of [budget, all]) {
      each.input -= spent.input;
      each.values -= spent.values;
    }
    const had = instance.holds.subscriptions;
    held?.forEach((subscription, path) => {
      if (reading?.has(path)) return;
      subscription.unsubscribe();
      bounds.take('subscriptions', -weightOf(path), instance.holds);
    });
    if (instance.holds.subscriptions < had) bounds.freed();
    held = reading;
    return before !== undefined && same(before.value, value) ? before : { value };
  });
  const release = (): void => {
    over = true;
    instance.releases.delete(release);
    // An instance that has left gave back what it counted for them.
    const isAlone = !instance.released;
    held?.forEach((subscription, path) => {
      subscription.unsubscribe();
      if (isAlone) bounds.take('subscriptions', -weightOf(path), instance.holds);
    });
    if (again !== undefined) bounds.fits(again);
    // A signal holds on to a computed until its last reader ends, and one that was read outside a binding never had a
    // reader. So it gets one, which ends at once.
    (reader ?? readIt())();
    if (isAlone) bounds.freed(true);
  };
  instance.releases.add(release);
  const getter: Tracked<T> = () => cell().value;
  getter.release = release;
  return getter;
}
