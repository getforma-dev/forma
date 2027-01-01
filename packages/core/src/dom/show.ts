/**
 * Forma DOM - Show (Conditional Rendering)
 *
 * Surgically swaps a single DOM node based on a boolean signal.
 * Uses comment markers (like createList) for zero-wrapper rendering.
 * When condition changes, only ONE node is removed and ONE inserted.
 *
 * Each branch is rendered inside a root that only this show holds, and inside
 * untrack, so that:
 *  1. Inner effects survive when the show effect re-runs (alien-signals
 *     would otherwise dispose child effects linked to the parent).
 *  2. Inner effects are explicitly disposed when the branch changes.
 *  3. The branch belongs to the show, whoever wrote the signal that drew it
 *     (controlEffect in reactive/effect.ts).
 *
 * SolidJS equivalent: <Show when={} fallback={}>
 */

import { controlEffect, untrack, createUnownedRoot } from 'forma/reactive';
import { describingAdoption } from './adoption-description.js';
import { getNamespace, insertNs, withNamespace } from './namespace.js';
import { branchNode, type Branch } from './normalize-text.js';

/**
 * Conditionally render content based on a reactive boolean.
 *
 * ```ts
 * const [show, setShow] = createSignal(true);
 * const fragment = createShow(
 *   show,
 *   () => h('div', null, 'Visible!'),
 *   () => h('div', null, 'Hidden fallback'),
 * );
 * container.appendChild(fragment);
 * ```
 *
 * Returns a DocumentFragment with comment markers. The content between
 * markers is swapped reactively when `when()` changes.
 */
export function createShow(
  when: () => unknown,
  thenFn: () => Branch,
  elseFn: () => Branch = () => null,
): DocumentFragment {
  if (describingAdoption) {
    return { type: 'show', condition: when, whenTrue: thenFn, whenFalse: elseFn } as unknown as DocumentFragment;
  }

  const startMarker = document.createComment('forma-show');
  const endMarker = document.createComment('/forma-show');
  const fragment = document.createDocumentFragment();
  fragment.appendChild(startMarker);
  fragment.appendChild(endMarker);

  let currentNode: Node | null = null;
  let lastTruthy: boolean | null = null;
  let currentDispose: (() => void) | null = null;
  // The namespace the branch is built in: its parent's content namespace once
  // the markers are in an element; for the first render, into this fragment,
  // the one being built in when createShow was called (SVG inside svg()).
  let ns = getNamespace();

  // Attach cleanup so external disposal can clean up the branch and effect.
  (fragment as any).__showDispose = controlEffect(() => {
    const truthy = !!when();

    if (truthy === lastTruthy) return;
    lastTruthy = truthy;

    const parent = startMarker.parentNode;
    if (!parent) return;
    // Verified by: src/dom/__tests__/namespace-resolution.test.ts > "a createShow inside an svg renders each branch once, in SVG, inside svg() from its first render and on every toggle"
    const into = insertNs(parent);
    if (into !== undefined) ns = into;

    // Dispose previous branch's inner effects
    if (currentDispose) {
      currentDispose();
      currentDispose = null;
    }

    // Remove current node. If it was a DocumentFragment, its children
    // transferred to the DOM on insertion and the fragment is now detached.
    // In that case, clear everything between the markers, wherever they are
    // now: a cleanup of the branch may have taken this show off its page.
    if (currentNode) {
      if (currentNode.parentNode === parent) {
        parent.removeChild(currentNode);
      } else {
        while (startMarker.nextSibling && startMarker.nextSibling !== endMarker) {
          startMarker.parentNode!.removeChild(startMarker.nextSibling);
        }
      }
    }

    // Render inside a root of its own so child effects are tracked for
    // disposal, and inside untrack so they are NOT linked to the show effect
    // (alien-signals disposes child effects on parent re-run, which would
    // kill reactivity in branches whose condition stays the same).
    const branchFn = truthy ? thenFn : elseFn;
    if (branchFn) {
      let branchDispose!: () => void;
      currentNode = branchNode(createUnownedRoot((dispose) => {
        branchDispose = dispose;
        return untrack(() => withNamespace(ns, branchFn));
      }));
      currentDispose = branchDispose;
    } else {
      currentNode = null;
    }

    // The branch may have taken this show off its page while it was drawn, or
    // put it away with the case of a switch: it goes to where the markers
    // are, and nowhere when they have no parent.
    if (currentNode) endMarker.before(currentNode);
  }, () => {
    // The show ends, with the owner it was made under or by __showDispose:
    // dispose the branch and drop the references to it.
    if (currentDispose) {
      currentDispose();
      currentDispose = null;
    }
    currentNode = null;
  });

  return fragment;
}
