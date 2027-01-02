// Where a person is in a surface: the focus, the place of the cursor and how far a box is scrolled. When an agent takes
// that element away and brings the same component again, in the same paint or soon after, the person is there again. When
// it does not come, the focus rests on what was around it. Never on another control, which would take the next key.
//
// Core looks after an element that only moves: see `focusIn` in kernel.ts.
// Verified by: packages/a2ui/e2e/repaint-focus.spec.ts
import { ID, isIn } from './element.js';
import type { Held, View } from './kernel.js';

/** How long a component that has left may take to come back and still get the focus. */
const SOON = 5_000;

/** An element of a component's own markup, so that it can be found again in another drawing of the surface. */
interface Mark {
  /** The type and the id of the component, without its place. */
  readonly component: string;
  /** The name of the component, then of each one around it. */
  readonly way: readonly (readonly [id: string, row: string])[];
  readonly kind: string;
  readonly key: string | null;
  /** Of those with the same kind and key. */
  readonly index: number;
}
interface At {
  readonly mark: Mark;
  /** What the person used. It knows its selection also when it is off the page. */
  readonly field: Element;
  /** What has the focus: the field, or what stands in for it. */
  readonly place: Element;
  /** The open dialog that it is in. */
  readonly dialog: Element | null;
  /** Until when the field is waited for. */
  readonly until?: number;
}
interface Scrolled { readonly mark: Mark; top: number; left: number }

/** What a full paint takes along from the drawing before it. */
export interface Kept { readonly at: At | undefined; readonly scrolled: ReadonlyMap<Element, Scrolled> }

/** Whether an element has the focus itself. */
export const isActive = (element: Element): boolean => (element.getRootNode() as Document | ShadowRoot).activeElement === element;

/** Gives the focus to something that takes none by itself, for as long as it is there. With a `tabindex` that stayed, each later click in it would do the same. */
export function rest(element: HTMLElement, options?: FocusOptions): void {
  if (!element.hasAttribute('tabindex')) {
    element.tabIndex = -1;
    // A list that moves it takes the focus away for a moment, and the kernel gives it back at once.
    const look = (): void => queueMicrotask(() => {
      if (isActive(element)) return;
      element.removeAttribute('tabindex');
      element.removeEventListener('blur', look);
    });
    element.addEventListener('blur', look);
  }
  element.focus(options);
}

/** Where the cursor is in a field, or what is selected. A field that has no such place says null, and any other element nothing. */
export type Selected = { readonly [name in 'selectionStart' | 'selectionEnd' | 'selectionDirection']?: HTMLInputElement[name] | undefined };

/** Puts the cursor where it was, in a field that stays as far scrolled as it is when this turn is over. */
export function select(field: HTMLElement, { selectionStart, selectionEnd, selectionDirection }: Selected): void {
  const input = field as HTMLInputElement;
  if (typeof selectionStart !== 'number' || typeof input.selectionStart !== 'number') return;
  input.setSelectionRange(selectionStart, selectionEnd ?? selectionStart, selectionDirection ?? undefined);
  // Firefox brings the cursor into view at the start of the next frame, also for a person who had scrolled away from it.
  queueMicrotask(() => {
    const { scrollTop, scrollLeft } = field;
    requestAnimationFrame(() => Object.assign(field, { scrollTop, scrollLeft }));
  });
}

/** One that is open: see dialog.ts. */
const DIALOG = '.a2ui-surface-layer > dialog';

/** What a person presses or picks rather than types, by its `type`. */
export const PICKED = /^(?:button|checkbox|color|file|image|radio|range|reset|select|submit)/;
/** A field stays a field when it gets more lines, or hides what is typed. */
const kindOf = (element: Element): string => {
  const { type = '' } = element as Partial<HTMLInputElement>;
  return element.matches('input, textarea') && !PICKED.test(type) ? 'text' : `${element.localName} ${type}`;
};
const typeOf = ({ type, componentId }: Held): string => `${type}:${componentId}`;
/** The row that the data of a component is in. One that moves has a name for good. */
const rowOf = ({ scope }: Held): string => (scope as { readonly name?: string }).name ?? scope.path;
const isGone = (element: Element): boolean => !element.isConnected || element.closest('[inert], [hidden]') !== null;

/** The instance that an element belongs to, also one that is only a part of its markup. */
export function ownerOf({ owners }: View, element: Element): Held | undefined {
  for (let at: Element | null = element; at !== null; at = at.parentElement) if (owners.has(at)) return owners.get(at);
  return undefined;
}

export function keepFocus(view: View, frame: HTMLElement, kept?: Kept): { seen(changes: readonly MutationRecord[]): void; leave(): Kept } {
  const { owners } = view;
  let at = kept?.at;
  const scrolled = new Map(kept?.scrolled);
  /** What has the focus on the page, or nothing if that is the page as a whole. */
  const active = (): Element | undefined => {
    const inside = (frame.getRootNode() as Document | ShadowRoot).activeElement ?? document.activeElement;
    return inside === null || inside === document.body ? undefined : inside;
  };

  /** The elements of an instance's own markup that are of this kind and have this key. What stands in for a component is not a part of it: the next one would take the place of one that gave way. */
  const alike = (inside: Element, owner: Held, kind: string, key: string | null): Element[] =>
    [inside, ...inside.querySelectorAll('*')].filter(each => kindOf(each) === kind && each.getAttribute('data-key') === key && ownerOf(view, each) === owner && !isIn(view.standIns, each));
  const markOf = (element: Element): Mark => {
    const owner = ownerOf(view, element);
    const way: [string, string][] = [];
    for (let each = owner; each !== undefined; each = each.parent) way.push([each.componentId, rowOf(each)]);
    const [kind, key] = [kindOf(element), element.getAttribute('data-key')];
    let root = element;
    while (!owners.has(root) && root.parentElement !== null) root = root.parentElement;
    return { component: owner ? typeOf(owner) : '', way, kind, key, index: owner ? alike(root, owner, kind, key).indexOf(element) : 0 };
  };
  const drawnAs = ([id, row]: readonly [string, string]): Element | undefined =>
    [...frame.querySelectorAll(`[${ID}="${CSS.escape(id)}"]`)].find(element => { const owner = owners.get(element); return owner !== undefined && rowOf(owner) === row && !isGone(element); });
  /** The same element, in what is drawn now. */
  const again = ({ component, way: [first], kind, key, index }: Mark): Element | undefined => {
    const element = first && drawnAs(first);
    const owner = element && owners.get(element);
    return owner && typeOf(owner) === component ? alike(element, owner, kind, key)[index] : undefined;
  };
  /** The nearest thing around it that is still there. The root is the whole surface, and that has a name in its frame. */
  const near = ({ way }: Mark): HTMLElement => {
    for (const name of way) {
      const element = drawnAs(name);
      if (element && owners.get(element)?.parent && element instanceof HTMLElement && !element.matches('a, audio, button, input, select, textarea, video, [tabindex]')) return element;
    }
    // What is around an open dialog cannot take the focus.
    return [...frame.querySelectorAll<HTMLElement>(DIALOG)].at(-1) ?? frame;
  };

  const settle = (): void => {
    if (at === undefined || !frame.isConnected) return;
    const { mark, field, place, dialog, until } = at;
    const isLost = isGone(place);
    const now = active();
    // Whoever has the focus now was given it on purpose. And a dialog that closed knows where the person was before.
    if ((now !== place && (!isLost || now !== undefined)) || (dialog !== null && !(dialog.isConnected && dialog.matches(DIALOG)))) {
      at = undefined;
      return;
    }
    // The browser would take it from something inert too, only later.
    if (isLost && now !== undefined) (now as HTMLElement).blur();
    const back = until === undefined || performance.now() < until ? again(mark) : undefined;
    if (back !== undefined && back !== place && !isGone(back)) {
      (back as HTMLElement).focus({ preventScroll: true });
      select(back as HTMLElement, field as Selected);
    } else if (isLost) {
      const around = near(mark);
      at = { mark, field, place: around, dialog, until: until ?? performance.now() + SOON };
      rest(around, { preventScroll: true });
    }
  };

  // On its way down, and not `focusin`: WebKit sends none for a date or a time that the Tab key or a script goes to.
  frame.addEventListener('focus', event => {
    const target = event.target as Element;
    if (target !== at?.place) at = { mark: markOf(target), field: target, place: target, dialog: target.closest(DIALOG) };
  }, true);
  frame.addEventListener('focusout', ({ target }) => queueMicrotask(() => {
    // Taken off the page it has not been left. Neither has it when the window loses the focus.
    if (target === at?.place && !isGone(target as Element) && active() !== target) at = undefined;
  }));
  frame.addEventListener('scroll', ({ target }) => {
    if (!(target instanceof Element)) return;
    const { scrollTop: top, scrollLeft: left } = target;
    const known = scrolled.get(target);
    if (known) Object.assign(known, { top, left });
    else scrolled.set(target, { mark: markOf(target), top, left });
  }, { capture: true, passive: true });

  /** A browser forgets how far a box was scrolled that is taken off the page, also when it is put back. */
  const scrollAgain = (isMoved: (element: Element) => boolean): void => {
    // A copy: what is found again goes back in.
    for (const [element, known] of [...scrolled]) {
      if (!isMoved(element)) continue;
      const now = element.isConnected ? element : again(known.mark);
      scrolled.delete(element);
      if (now === undefined) continue;
      scrolled.set(now, known);
      Object.assign(now, { scrollTop: known.top, scrollLeft: known.left });
    }
  };
  if (kept !== undefined) queueMicrotask(() => {
    scrollAgain(element => !frame.contains(element));
    settle();
  });

  return {
    seen(changes) {
      if (scrolled.size > 0) {
        const removed = changes.flatMap(({ removedNodes }) => [...removedNodes]);
        scrollAgain(element => removed.some(node => node.contains(element)));
      }
      // Whoever hears of the change too, such as a dialog that has to close, is done by then.
      if (at !== undefined && (at.until !== undefined || isGone(at.place))) queueMicrotask(settle);
    },
    leave: () => ({ at: at && { ...at, dialog: null }, scrolled }),
  };
}

/** Says of a field what a browser says when a person enters something, and, when they are done with that, that they are. In this file, which every entry that says it has already. */
export function tellEntered(field: Element, isOver = true): void {
  const tell = (type: string): boolean => field.dispatchEvent(new Event(type, { bubbles: true }));
  tell('input');
  if (isOver) tell('change');
}
