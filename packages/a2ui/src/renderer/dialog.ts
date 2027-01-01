// A dialog over the rest of its surface. `showModal()` is not for a surface: what it opens is in the browser's top layer,
// which covers everything, also the label that tells a person who drew it (AS-12). So the dialog is moved into the
// content box of the frame, which it cannot leave, and what the browser would do for it is done here.
//
// A server has nothing to draw for it. No dialog is open before a person opens one.
// Verified by: packages/a2ui/e2e/modal.spec.ts > "the label stays in sight and uncovered, whatever the size of the window, the zoom and the dialog"
import { namesLater } from './element.js';
import { rest } from './focus.js';
import type { Held } from './kernel.js';

/** The class of the box in the frame that holds everything a surface draws. */
export const CONTENT = 'a2ui-surface-content';
/** The class of the box around an open dialog. Each stands at the end of the content box, the one opened last at the very end. */
export const LAYER = 'a2ui-surface-layer';
/** How much of the top of the window the page covers itself, with a header that stays there. Only the application knows. */
const TOP = 'var(--a2ui-top, 0px)';

/** `pressed` is what the person pressed for it. Safari gives a button that is pressed with the mouse no focus. */
export function openDialog(instance: Held, dialog: HTMLDialogElement, pressed?: Element): void {
  const owner = dialog.parentElement;
  const box = owner?.closest<HTMLElement>(`.${CONTENT}`);
  if (instance.released || dialog.open || !owner || !box) return;
  const root = box.getRootNode() as Document | ShadowRoot;
  const before = pressed ?? root.activeElement;

  /** Where the dialog was. Whoever drew it takes this away in its place. */
  const place = document.createComment('');
  dialog.replaceWith(place);
  const layer = document.createElement('div');
  layer.className = LAYER;
  layer.append(guard(dialog, true), dialog, guard(dialog, false));
  // Set here and not in a stylesheet, which a page can leave out. The label has a place above this in any case.
  Object.assign(layer.style, { position: 'absolute', inset: '0', zIndex: '1' });
  Object.assign(dialog.style, { position: 'sticky', boxSizing: 'border-box', maxWidth: '100%', overflow: 'auto' });
  dialog.tabIndex = -1;
  dialog.open = true;
  box.append(layer);

  /** Whether the focus is in the dialog, or was before it went to nothing or to something around the dialog. */
  let inside = false;
  const over = new AbortController();
  const { signal } = over;
  const sizes = new ResizeObserver(() => arrange(box));
  const left = new MutationObserver(() => {
    if (!box.contains(place)) return end();
    // What an agent hides cannot be used, and the dialog does not stand in it.
    if (dialog.open && box.contains(place.parentElement?.closest('[aria-hidden=true]') ?? null)) dialog.close();
  });

  const end = (): void => {
    if (signal.aborted) return;
    over.abort();
    sizes.disconnect();
    left.disconnect();
    instance.releases.delete(end);
    dialog.open = false;
    namesLater(dialog, true);
    // A page that took over a server's HTML keeps what was in the place, and shows it again the next time.
    place.replaceWith(dialog);
    layer.remove();
    arrange(box);
    // When the message that took the dialog away is done: a page may answer the focus with another one.
    queueMicrotask(() => {
      const { activeElement: now } = root;
      if (!inside || (now !== null && !around(box).includes(now))) return;
      // What was pressed may be a word on the button.
      for (let at = before; at !== null && owner.contains(at); at = at.parentElement) if (focusOn(at)) return;
      if (focusAmong(owner)) return;
      const next = box.querySelector<HTMLElement>(`:scope > .${LAYER}:last-child > dialog`) ?? box.parentElement;
      if (next !== null) rest(next);
    });
  };

  // The page hears of each focus first, but not of one that moves within a shadow root. A click on the label, or on what is
  // inert, gives the focus to whatever around it takes one, such as a <main> that a skip link leads to.
  const move = ({ target }: Event): void => { if (!around(dialog).some(each => each === target && takesFocus(each, dialog))) inside = false; };
  // `focus` on its way down, and not `focusin`, which WebKit does not send for a date or a time that the Tab key goes to.
  for (const each of around(dialog)) if (each.parentNode === null) each.addEventListener('focus', move, { signal, capture: true });
  dialog.addEventListener('focus', () => { inside = true; }, { signal, capture: true });
  const press = (event: Event): void => {
    const { key, isComposing, defaultPrevented } = event as KeyboardEvent;
    if (key !== 'Escape' || isComposing || defaultPrevented || !inside || !dialog.open) return;
    // Not also for a dialog of the page that the surface is in.
    event.preventDefault();
    dialog.close();
  };
  // The page's own is for when what had the focus has left, and nothing has it.
  for (const target of [dialog, document]) target.addEventListener('keydown', press, { signal });
  dialog.addEventListener('close', end, { signal });
  // An element around the dialog may leave. One that only moves is back when this is heard.
  left.observe(box, { childList: true, subtree: true, attributeFilter: ['aria-hidden'] });
  instance.releases.add(end);
  arrange(box);
  sizes.observe(dialog);
  if (box.previousElementSibling !== null) sizes.observe(box.previousElementSibling);
  dialog.focus();
  inside = dialog.contains(root.activeElement);
}

/** Puts the open dialogs of a surface in order: the last one can be used, the box is as high as they need, and the label stays in sight. */
export function arrange(box: HTMLElement): void {
  const dialogs = [...box.querySelectorAll<HTMLElement>(`:scope > .${LAYER} > dialog`)];
  const isOpen = dialogs.length > 0;
  // What arrives in the meantime arrives in one of these.
  for (const child of box.children) child.toggleAttribute('inert', child.getAttribute('aria-hidden') === 'true' || (isOpen && child !== box.lastElementChild));

  const label = box.previousElementSibling as HTMLElement | null;
  if (label !== null) {
    Object.assign(label.style, isOpen ? { position: 'sticky', top: TOP, zIndex: '1' } : { position: '', top: '', zIndex: '', color: '', backgroundColor: '' });
    // The dialog passes behind it.
    if (isOpen && getComputedStyle(label).backgroundColor === 'rgba(0, 0, 0, 0)') Object.assign(label.style, { color: 'CanvasText', backgroundColor: 'Canvas' });
  }
  const above = label?.offsetHeight ?? 0;
  for (const { style } of dialogs) Object.assign(style, { top: `calc(${TOP} + ${above}px)`, maxHeight: `max(50dvh, 100dvh - ${TOP} - ${above}px)` });
  // As high as the highest dialog and the box's own padding around it, also on a page that counts the padding in every height.
  Object.assign(box.style, isOpen ? { boxSizing: 'content-box', minHeight: `${Math.max(...dialogs.map(({ offsetHeight }) => offsetHeight))}px` } : { boxSizing: '', minHeight: '' });
}

/** Everything around a node as it is drawn, out of each shadow root and up to the page. */
function around(node: Node): Node[] {
  const next = (node as Element).assignedSlot ?? node.parentNode ?? (node as Partial<ShadowRoot>).host;
  return next ? [next, ...around(next)] : [];
}

/**
 * Whether the focus of an element around the dialog can be its own. A component of the page with a closed shadow root is
 * named for a field in it too, and that field is the page's. Where the dialog is in the shadow root itself, that root
 * hears more. A closed component that has a `tabindex` as well cannot be told apart, and counts as having it itself.
 */
function takesFocus(element: Node, dialog: Node): boolean {
  return (element as Element).matches('dialog, [tabindex], [contenteditable]') || around(dialog).some(each => (each as Partial<ShadowRoot>).host === element);
}

/** Where the Tab key arrives when it leaves the dialog, or comes to it from the page around the surface. It passes the focus on. */
function guard(dialog: HTMLElement, first: boolean): HTMLElement {
  const element = document.createElement('span');
  element.tabIndex = 0;
  element.setAttribute('aria-hidden', 'true');
  element.addEventListener('focus', ({ relatedTarget }) => { if (!focusAmong(dialog, first === dialog.contains(relatedTarget as Node | null))) dialog.focus(); });
  return element;
}

function focusOn(element: Element | null): boolean {
  (element as HTMLElement | null)?.focus();
  return element !== null && (element.getRootNode() as Document | ShadowRoot).activeElement === element;
}

/** Gives the focus to the first element inside that the Tab key reaches, or to the last. The browser knows best which one takes it, so it is asked. */
function focusAmong(inside: Element, last = false): boolean {
  const all = [...inside.querySelectorAll<HTMLElement>('*')].filter(({ tabIndex }) => tabIndex >= 0);
  // Of a group of radio buttons it reaches the one that is chosen.
  const chosen = new Set(all.filter(each => each.matches('[type=radio]:checked')).map(each => (each as HTMLInputElement).name));
  return (last ? all.reverse() : all).some(each => !(each.matches('[type=radio]:not(:checked)') && chosen.has((each as HTMLInputElement).name)) && focusOn(each));
}
