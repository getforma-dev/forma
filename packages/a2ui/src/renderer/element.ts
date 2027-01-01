// The one element of a component, which the renderer adds to after the component has made it.
import { isObject } from '../engine/json.js';

/** Which component an element is. The server writes it too. */
export const ID = 'data-a2ui-id';

/** Whether an element, or something around it, is in a set. */
export function isIn(set: { has(element: Element): boolean }, element: Element | null): boolean {
  for (let at = element; at !== null; at = at.parentElement) if (set.has(at)) return true;
  return false;
}

/**
 * Adds attributes to what a component returned, and calls `ready` with the element once it is there. Throws when that is
 * not one element.
 */
export function dress(node: unknown, attributes: Readonly<Record<string, string>>, ready?: (element: Element) => void): Node {
  if (node instanceof Element) {
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    ready?.(node);
    return node;
  }
  // While core takes over a server's HTML, h() gives a description of the element. Core has no public way to add to one.
  if (isObject(node) && node.type === 'element') {
    const props = node.props as Readonly<Record<string, unknown>> | null;
    const ref = ready && ((element: Element): void => {
      if (typeof props?.ref === 'function') props.ref(element);
      ready(element);
    });
    return { ...node, props: { ...props, ...attributes, ...(ref && { ref }) } } as unknown as Node;
  }
  throw new TypeError('A component must return one element.');
}

/**
 * What stands for a button because the agent may put a button there, or only a text or a picture. A view marks it with
 * `data-press`, directly in its element. While nothing in it can take the focus it is itself a button, for the keyboard
 * and for a screen reader. While it is empty, because what belongs there has not arrived, there is nothing to press.
 */
export function keepPressable(element: Element): void {
  const mark = element.querySelector<HTMLElement>(':scope > [data-press]');
  if (mark === null) return;
  const look = (): void => {
    const isButton = mark.querySelector(`:scope > [${ID}]`) !== null && [...mark.querySelectorAll<HTMLElement>('*')].every(({ tabIndex }) => tabIndex < 0);
    if (isButton === mark.hasAttribute('tabindex')) return;
    for (const [name, value] of [['role', 'button'], ['tabindex', '0']] as const) {
      if (isButton) mark.setAttribute(name, value);
      else mark.removeAttribute(name);
    }
  };
  look();
  // Another mark in this one may become a button after it: which of the two is looked at first is not for this one to say.
  new MutationObserver(look).observe(mark, { childList: true, subtree: true, attributeFilter: ['tabindex'] });
  mark.addEventListener('keydown', event => {
    if (event.target !== mark || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    mark.click();
  });
}

/**
 * Takes the `name` of a radio button away until the drawing is done, and by then the button is on the page. WebKit looks
 * at every node around a radio button that has a name, each time something that holds it is put into something else
 * outside the document. A drawing is built from the leaves up, so ten thousand of them took most of a minute there
 * (docs/design/agent-ui/CONFORMANCE.md, "A radio button with a name, outside the document"). A view gives it as the `ref`
 * of a button that it makes many of. A button that is on the page keeps its name, as one does that a server drew, unless
 * it is about to be moved: on the way it is outside the document too.
 */
export function nameLater(radio: HTMLInputElement, moves = false): void {
  const { name } = radio;
  if ((radio.isConnected && !moves) || !name) return;
  radio.name = '';
  // Unless it was given another one meanwhile.
  queueMicrotask(() => { radio.name ||= name; });
}

/** `nameLater` for every radio button in an element, if there is one. `moves` says that it is on the page and is about to be moved there. */
export function namesLater(element?: Element, moves?: boolean): void {
  for (const radio of element?.querySelectorAll<HTMLInputElement>('[type=radio][name]') ?? []) nameLater(radio, moves);
}

/**
 * Takes the radio buttons out of an element that is about to leave the document for good. WebKit looks at every node
 * around each that has a name when they leave in one piece. Not their names: once it has shown its own message about a
 * field, a button that gives its name up costs far more there than one that leaves. The one that has the focus leaves with
 * the rest: Chromium tells of it while it is being removed, and a listener of the page may then take it away first.
 */
export function takeRadiosOut(element?: Element): void {
  for (const radio of element?.querySelectorAll<HTMLInputElement>('[type=radio][name]:not(:focus)') ?? []) radio.remove();
}

/**
 * Keeps the controls inside an element as they were given last, where the browser changes one because of something else
 * and core writes only what is new. It moves a slider into its range, and nothing moves it back when the range changes.
 * And of two chosen checkboxes that become radio buttons it lets one go, which is not always the one that the view does.
 */
export function keepControls(element: Element): void {
  new MutationObserver(changes => {
    for (const { target } of changes) {
      if (!(target instanceof HTMLInputElement)) continue;
      if (target.type === 'range') target.value = target.getAttribute('value') ?? '';
      if (target.type === 'radio' || target.type === 'checkbox') target.checked = target.hasAttribute('checked');
    }
  }).observe(element, { subtree: true, attributeFilter: ['min', 'max', 'step', 'type'] });
}
