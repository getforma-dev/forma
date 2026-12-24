// The one way an instance reads its component and the data, so that a change wakes only what read it (D12).
import { createComputed, createEffect, createSignal, runWithOwner } from '@getforma/core';
import type { Subscription } from '../engine/data-model.js';
import type { Read } from '../engine/dynamic.js';
import type { Held, View } from './kernel.js';

/** Only a value that cannot change in place can say that nothing changed: data is written in place. */
const unchanged = (before: unknown, now: unknown): boolean => Object.is(before, now) && (now === null || typeof now !== 'object');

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
 * reported, and the value is then undefined.
 *
 * It holds its data subscriptions itself: a cleanup inside a computed would go to whatever reads it (FORMA-560).
 */
export function tracked<T>(view: View, instance: Held, compute: (read: Read) => T, same: (before: T | undefined, now: T | undefined) => boolean = unchanged): Tracked<T> {
  let held: Map<string, Subscription> | undefined;
  let over = false;
  let version: ReturnType<typeof createSignal<number>> | undefined;
  const cell = createComputed<{ readonly value: T | undefined }>(before => {
    version?.[0]();
    if (over || instance.released || !isOwn(view, instance)) return before ?? { value: undefined };
    let reading: Map<string, Subscription> | undefined;
    const read: Read = path => {
      version ??= createSignal(0);
      const [track, changed] = version;
      track();
      let subscription = reading?.get(path);
      if (subscription === undefined) {
        subscription = held?.get(path) ?? view.surface.dataModel.subscribe(path, () => changed(count => count + 1));
        (reading ??= new Map()).set(path, subscription);
      }
      return subscription.value;
    };
    let value: T | undefined;
    try {
      value = compute(read);
    } catch (error) {
      view.report(error, instance);
    }
    held?.forEach((subscription, path) => { if (!reading?.has(path)) subscription.unsubscribe(); });
    held = reading;
    return before !== undefined && same(before.value, value) ? before : { value };
  });
  const release = (): void => {
    over = true;
    instance.releases.delete(release);
    held?.forEach(subscription => subscription.unsubscribe());
    // A signal holds on to a computed until its last reader ends, and one that was read outside a binding never had a
    // reader. So it gets one, which ends at once.
    runWithOwner(null, () => createEffect(() => { cell(); }))();
  };
  instance.releases.add(release);
  const getter: Tracked<T> = () => cell().value;
  getter.release = release;
  return getter;
}
