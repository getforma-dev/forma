/**
 * The run store as Forma signals. This is the only entry that needs
 * `@getforma/core`; the base entry stays free of dependencies.
 */
import { createComputed, createSignal, getOwner, trackDisposer } from '@getforma/core';
import type { RunStore } from './store.js';

/** The same value, or two lists of the same items: a selector makes a new list each time. */
const isSame = (a: unknown, b: unknown): boolean => Object.is(a, b)
  || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => Object.is(item, b[index])));

/**
 * A tracked getter over what `select` reads from the store: `mirror(store, selectMessages)`. What reads it runs again only
 * when the selected value changed, and the store keeps the identity of what did not. So select one message to follow one
 * message. In a list, let each row follow its own: `createComputed(() => messages().find(item => item.id === id))`.
 * `select` may read signals too.
 *
 * It follows the store until the component, effect or root it is made in is gone. Made outside of them all, it follows
 * for as long as the store lives.
 * An effect that reads two mirrors may run once for each. One mirror that selects both runs it once.
 */
export function mirror<T>(store: RunStore, select: (store: RunStore) => T): () => T {
  const [version, setVersion] = createSignal(0);
  const leave = store.subscribe(() => setVersion(count => count + 1));
  // A component is not an owner, so each is told. Leaving twice does nothing.
  getOwner()?.disposers.push(leave);
  trackDisposer(leave);
  return createComputed<T>(last => {
    version();
    const next = select(store);
    return isSame(last, next) ? last as T : next;
  });
}
