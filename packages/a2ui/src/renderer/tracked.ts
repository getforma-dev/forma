// The one way an instance reads its component and the data, so that a change wakes only what read it (D12).
import { createComputed, createEffect, createSignal, runWithOwner } from '@getforma/core';
import type { Subscription } from '../engine/data-model.js';
import type { Read } from '../engine/dynamic.js';
import { A2uiError } from '../engine/errors.js';
import { MAX_PATH } from '../engine/limits.js';
import { readable } from '../engine/pointer.js';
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

/**
 * A getter for what `compute` makes of the instance's component and the data. It computes again when a property or a
 * path that it read last time changes, and wakes its readers unless the result is the `same`. What `compute` throws is
 * reported, and the value is then undefined. When that was a limit of the surface, it computes again once something else
 * has left the surface.
 *
 * It holds its data subscriptions itself: a cleanup inside a computed would go to whatever reads it (FORMA-560).
 */
export function tracked<T>(view: View, instance: Held, compute: (read: Read) => T, same: (before: T | undefined, now: T | undefined) => boolean = unchanged): () => T | undefined {
  const { bounds } = view;
  let held: Map<string, Subscription> | undefined;
  let version: ReturnType<typeof createSignal<number>> | undefined;
  /** Made for a getter that was left out. */
  let again: (() => void) | undefined;
  const cell = createComputed<{ readonly value: T | undefined }>(before => {
    version?.[0]();
    if (instance.released || !isOwn(view, instance)) return before ?? { value: undefined };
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
          bounds.take('subscriptions', 1, instance.holds);
          subscription = view.surface.dataModel.subscribe(path, () => changed(count => count + 1));
        }
        (reading ??= new Map()).set(path, subscription);
      }
      return subscription.value;
    };
    let value: T | undefined;
    try {
      value = compute(read);
    } catch (error) {
      if (error instanceof A2uiError && error.code === 'RECURSION_LIMIT_EXCEEDED') {
        // Read here, so that this run is one that the signal wakes.
        (version ??= createSignal(0))[0]();
        bounds.wait(again ??= () => version?.[1](count => count + 1));
      }
      view.report(error, instance);
    }
    const had = instance.holds.subscriptions;
    held?.forEach((subscription, path) => {
      if (reading?.has(path)) return;
      subscription.unsubscribe();
      bounds.take('subscriptions', -1, instance.holds);
    });
    if (instance.holds.subscriptions < had) bounds.freed();
    held = reading;
    return before !== undefined && same(before.value, value) ? before : { value };
  });
  instance.releases.push(() => {
    // The instance has left, and gave back what it counted for them.
    held?.forEach(subscription => subscription.unsubscribe());
    // A signal holds on to a computed until its last reader ends, and one that was read outside a binding never had a
    // reader. So it gets one, which ends at once.
    runWithOwner(null, () => createEffect(() => { cell(); }))();
  });
  return () => cell().value;
}
