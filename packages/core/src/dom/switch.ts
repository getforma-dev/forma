/**
 * Forma DOM - Switch (Multi-branch Conditional)
 *
 * Maps a reactive value to one of N render branches.
 * Caches previously rendered nodes for instant swap-back.
 *
 * Each cached branch gets its own reactive root (ownership scope), which only
 * this switch holds, so that:
 *  1. Inner effects survive when the switch effect re-runs (alien-signals
 *     would otherwise dispose child effects linked to the parent).
 *  2. Inner effects are explicitly disposed when the branch is evicted
 *     from the cache or the switch itself is torn down.
 *  3. The branch belongs to the switch, whoever wrote the signal that drew it
 *     (controlEffect in reactive/effect.ts).
 *
 * SolidJS equivalent: <Switch><Match when={}>
 */

import { controlEffect, untrack, createUnownedRoot } from 'forma/reactive';
import { getNamespace, insertNs, withNamespace } from './namespace.js';
import { branchNode, type Branch } from './normalize-text.js';

/** A single branch for {@link createSwitch}. */
export interface SwitchCase<T> {
  /** The value that activates this branch. */
  match: T;
  /** Factory function that renders this branch's DOM. */
  render: () => Branch;
}

/** Cached branch: the rendered DOM node + a dispose function for its root. */
interface CachedBranch {
  node: Node | null;
  dispose: () => void;
}

/**
 * Multi-branch conditional rendering with node caching.
 *
 * ```ts
 * const [tab, setTab] = createSignal('home');
 * const fragment = createSwitch(tab, [
 *   { match: 'home', render: () => h('div', null, 'Home page') },
 *   { match: 'about', render: () => h('div', null, 'About page') },
 *   { match: 'contact', render: () => h('div', null, 'Contact page') },
 * ], () => h('div', null, '404'));
 * ```
 *
 * Previously rendered branches are cached — switching back to a tab
 * re-inserts the cached node without re-rendering.
 */
export function createSwitch<T>(
  value: () => T,
  cases: SwitchCase<T>[],
  fallback?: () => Branch,
): DocumentFragment {
  const startMarker = document.createComment('forma-switch');
  const endMarker = document.createComment('/forma-switch');
  const fragment = document.createDocumentFragment();
  fragment.appendChild(startMarker);
  fragment.appendChild(endMarker);

  // Branch cache: value → { node, dispose }
  // Each branch has its own reactive root for explicit lifecycle management.
  const cache = new Map<T, CachedBranch>();
  let currentNode: Node | null = null;
  let currentMatch: T | typeof UNSET = UNSET;
  // The namespace cases are built in: the parent's content namespace once the
  // markers are in an element; for the first render, the one createSwitch was
  // called in (SVG inside svg()). A cached case keeps the namespace it was
  // built in.
  let ns = getNamespace();

  // Attach a cleanup marker so external disposal (via disposeComponent or
  // parent root teardown) can clean up all cached branches.
  (fragment as any).__switchDispose = controlEffect(() => {
    const val = value();
    if (val === currentMatch) return; // Same branch, skip

    currentMatch = val;

    const parent = startMarker.parentNode;
    if (!parent) return;
    // Verified by: src/dom/__tests__/namespace-resolution.test.ts > "createSwitch cases inside an svg are SVG, each rendered once, cached cases included"
    const into = insertNs(parent);
    if (into !== undefined) ns = into;

    // Remove current content between markers.
    // If currentNode was a DocumentFragment, its children transferred to the
    // DOM on insertion and the fragment is now detached (parentNode === null).
    // We must scoop the children BACK into the fragment so the cache stays
    // valid for re-insertion later.
    if (currentNode) {
      if (currentNode.parentNode === parent) {
        parent.removeChild(currentNode);
      } else if (currentNode.nodeType === 11 /* DOCUMENT_FRAGMENT_NODE */) {
        // Scoop DOM nodes back into the fragment for cache reuse
        while (startMarker.nextSibling && startMarker.nextSibling !== endMarker) {
          currentNode.appendChild(startMarker.nextSibling);
        }
      } else {
        // Other detached node — just clear between markers
        while (startMarker.nextSibling && startMarker.nextSibling !== endMarker) {
          parent.removeChild(startMarker.nextSibling);
        }
      }
    }

    // Find matching case
    const matchedCase = cases.find(c => c.match === val);
    if (matchedCase) {
      let entry = cache.get(val);
      if (!entry) {
        // Render inside a root of its own so child effects are tracked for
        // disposal, and inside untrack so they are NOT linked to the
        // switch effect (alien-signals disposes child effects on parent
        // re-run, which would kill reactivity in cached branches).
        let branchDispose!: () => void;
        const node = branchNode(createUnownedRoot((dispose) => {
          branchDispose = dispose;
          return untrack(() => withNamespace(ns, matchedCase.render));
        }));
        entry = { node, dispose: branchDispose };
        cache.set(val, entry);
      }
      currentNode = entry.node;
    } else {
      // Fallback — not cached, effects are owned by the switch effect
      // and correctly torn down on next re-run.
      currentNode = fallback ? branchNode(withNamespace(ns, fallback)) : null;
    }

    // The case may have taken this switch off its page while it was drawn, or
    // put it away with the case of another one: it goes to where the markers
    // are, and nowhere when they have no parent.
    if (currentNode) endMarker.before(currentNode);
  }, () => {
    // The switch ends, with the owner it was made under or by
    // __switchDispose: dispose every cached branch and drop the references.
    for (const entry of cache.values()) {
      entry.dispose();
    }
    cache.clear();
    currentNode = null;
  });

  return fragment;
}

// Sentinel value for "no match yet"
const UNSET = Symbol('unset');
