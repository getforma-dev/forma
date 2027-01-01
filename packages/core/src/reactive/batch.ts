/**
 * Forma Reactive - Batch
 *
 * Groups multiple signal updates and defers effect execution until the
 * outermost batch completes. Prevents intermediate re-renders.
 * Backed by alien-signals.
 *
 * TC39 Signals: no built-in batch — this is a userland optimization.
 */

import { startBatch, endBatch } from 'alien-signals';
import { runWithoutRoot } from './root.js';

/**
 * Group multiple signal updates so that effects only run once after all
 * updates have been applied.
 *
 * ```ts
 * batch(() => {
 *   setA(1);
 *   setB(2);
 *   // effects that depend on A and B won't run yet
 * });
 * // effects run here, once
 * ```
 *
 * Batches are nestable — only the outermost batch triggers the flush.
 *
 * The flush runs every effect that waits, not only those of the signals
 * written here, and it runs them inside whoever closed the batch. A batch
 * that closes in a running effect therefore draws other people's rows and
 * branches inside that effect, even when it wrote nothing (FORMA-659). Nothing
 * is lost in the engine's `endBatch`: what was lost was the owner, and a
 * second look by the list, show or switch that was drawing. Both are kept by
 * `controlEffect` in effect.ts.
 *
 * Verified by: src/__tests__/flush-ownership.test.ts > "rows.replace() in the effect: the text inside the createShow follows the signal"
 * Verified by: src/__tests__/flush-ownership.test.ts > "a batch in which nothing is written"
 */
export function batch(fn: () => void): void {
  startBatch();
  try {
    fn();
  } finally {
    endBatch();
  }
}

/** @internal Open a batch that {@link closeBatchWithoutRoot} closes (strict adoption ownership). */
export function openBatch(): void {
  startBatch();
}

/**
 * @internal Close a batch with no current owner: the effects it flushes run as
 * a re-run outside any root does, so what they create is owned by no caller.
 * Strict adoption closes its held seed batch through this boundary.
 *
 * Verified by: src/dom/__tests__/list-adoption-count.test.ts > "another root's batch flush cannot own a list row created by the flush"
 * Verified by: src/__tests__/flush-ownership.test.ts > "a batch closed with no owner hands nothing of what a function child builds to the root that closed it"
 */
export function closeBatchWithoutRoot(): void {
  runWithoutRoot(endBatch);
}
