// What a component's `@accessibility` is on the page: one table for all components, those of an application too. A server
// writes the same attributes, from the rows of tests/fixtures/accessibility.json.
import { createEffect, runWithOwner, untrack } from '@getforma/core';
import { toBoolean, toText } from '../engine/coerce.js';
import { isObject } from '../engine/json.js';
import type { Context } from './context.js';
import { ID } from './element.js';
import type { Held, View } from './kernel.js';
import type { Count } from './types.js';

/**
 * A view puts it on the element that a person uses, where that is not the element of the component: the `<input>` in its
 * label, the `<video>` in its box. It has the name and the description. Only one of a component is there at a time.
 */
export const CONTROL = 'data-control';

export interface Settings {
  readonly label?: string | undefined;
  readonly description?: string | undefined;
  readonly live?: string | undefined;
  readonly hidden?: boolean | undefined;
}
/** Attributes to write over those of the view. Null takes one away, and one that is not named stays as the view has it. */
export type Attributes = Record<string, string | null>;

/** Elements that have no role, or one that takes no name. */
const NAMELESS = /^(?:b|code|del|div|em|i|ins|mark|p|pre|s|small|span|strong|sub|sup|time|u)$/;

/** The table. `tag`, `role` and `alt` are those that the view gives the element that is named. */
export function attributesOf({ label, description, live, hidden }: Settings, tag: string, role: string | null, alt: string | null): { element: Attributes; control: Attributes } {
  const isNamed = label !== undefined;
  const given = role ?? (isNamed && /^(?:img|svg)$/.test(tag) ? 'img' : (isNamed || description !== undefined) && NAMELESS.test(tag) ? 'group' : null);
  return {
    control: {
      ...(isNamed && { 'aria-label': label, 'aria-labelledby': null, 'aria-hidden': null }),
      // An empty one says that the picture is decoration.
      ...(isNamed && alt === '' && { alt: label }),
      // A browser that finds `aria-describedby` does not look at this one, also when nothing stands there.
      ...(description !== undefined && { 'aria-description': description, 'aria-describedby': null }),
      ...(given !== role && { role: given }),
    },
    element: {
      ...(live !== undefined && { 'aria-live': live }),
      // What is kept from some is kept from all. With the first alone a person arrives, by the Tab key, at a button that
      // is not there, or presses one that others are never told of.
      ...(hidden && { 'aria-hidden': 'true', inert: '' }),
    },
  };
}

/** What is left of a text for the question whether two say the same. */
const fold = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** A word, and not a sign such as the "X" on a button that closes something. */
const WORD = /\p{L}{2}|(?!\p{Script=Latin})\p{L}/u;
const INLINE = 'b, code, em, i, small, strong';
/** The text in an element that is seen and read out, without what a person enters. In a server's HTML an empty text is a space of no width. */
export const wordsIn = (node: Node): string => Array.from(node.childNodes, child =>
  (child instanceof Text ? child.data : !(child instanceof Element) || child.matches('[aria-hidden=true], [hidden], input, select, textarea') ? '' : child.matches(INLINE) ? wordsIn(child) : ` ${wordsIn(child)} `)).join('').replace(/[\s\u200b]+/g, ' ').trim();

/** The words that stand on a control, or beside it as its label. */
function shownOn(control: Element): string {
  const around = control.closest('label') ?? [...control.children].find(({ localName }) => localName === 'legend');
  const sources = control.matches('button, [role=button]') ? [control] : around ? [around] : (control as Partial<HTMLInputElement>).labels ?? [];
  return Array.from(sources, wordsIn).join(' ');
}

/** Keeps the settings of an instance on its element, and on its control. */
export function keepAccessible(view: View, instance: Held, context: Context, element: Element): void {
  const model = view.surface.component(instance.componentId);
  // Few components have any, and a surface has thousands of others, so this one line is all that they cost.
  let apply: (() => (() => void) | undefined) | undefined;
  createEffect(() => (apply === undefined && model.property('@accessibility') === undefined ? undefined : (apply ??= settle(view, instance, context, element))()));
  if (process.env.NODE_ENV !== 'production') warnOfNoName(instance, context, element);
}

/** What writes the settings, for the effect that follows them. */
function settle(view: View, instance: Held, context: Context, element: Element): () => (() => void) | undefined {
  // Made in no owner, because it ends with the instance and not when the effect runs again.
  const settings = untrack(() => runWithOwner(null, () => context.prop('@accessibility', (value, count) => read(value, count, view.label))));
  const isServed = untrack(() => context.adopting());
  /** What the view had, where something else is written over it. */
  const over = new Map<Element, Map<string, { readonly before: string | null; readonly now: string | null }>>();

  /** What the view gives an attribute. It may have written it again since. */
  const given = (on: Element, name: string): string | null => {
    const [value, ours] = [on.getAttribute(name), over.get(on)?.get(name)];
    // A region is silent for a while when it changes often: see `calm`.
    return ours && (value === ours.now || name === 'aria-live') ? ours.before : value;
  };

  const write = (on: Element, attributes: Attributes): void => {
    const next = new Map(Object.entries(attributes).map(([name, now]) => {
      const before = given(on, name);
      // A server wrote it already, and it is not the view's.
      return [name, { before: isServed && !over.has(on) && before === now ? null : before, now }];
    }));
    for (const name of over.get(on)?.keys() ?? []) if (!next.has(name)) put(on, name, given(on, name));
    for (const [name, { now }] of next) put(on, name, now);
    over.set(on, next);
  };

  const apply = (now: Settings): void => {
    const control = controlOf(element);
    const had = (name: string): string | null => given(control, name);
    // One of the two that the table gives may be from the server.
    const role = isServed && !over.has(control) && /^(?:group|img)$/.test(had('role') ?? '') ? null : had('role');
    // A name wins over the words on a button, because the standard says so. So that it cannot say something else than
    // what a person who sees would press, words that it leaves out are read after it.
    const { label, description } = now;
    const shown = label === undefined ? '' : shownOn(control).slice(0, 200);
    const words = WORD.test(shown) && !fold(`${label} ${description ?? ''}`).includes(fold(shown)) ? shown : undefined;
    // The error of a field stays a part of what is said of it.
    const notes = description === undefined && words === undefined ? [] : (had('aria-describedby') ?? '').split(' ').flatMap(id => {
      const note = id && element.querySelector(`#${CSS.escape(id)}`);
      return note ? wordsIn(note) : [];
    });
    const said = [words, description, ...notes].filter(Boolean).map((each, index, all) => (index < all.length - 1 && /[\p{L}\p{N}]$/u.test(String(each)) ? `${each}.` : each)).join(' ') || undefined;
    const { element: around, control: named } = attributesOf({ ...now, description: said }, control.localName, role, had('alt'));
    for (const each of over.keys()) if (each !== element && each !== control) over.delete(each);
    if (control === element) return write(element, { ...named, ...around });
    write(control, named);
    write(element, around);
  };

  instance.releases.push(() => { view.regions.delete(element); });
  return () => {
    const now = settings() ?? {};
    apply(now);
    if (now.live === 'polite' || now.live === 'assertive') view.regions.set(element, now.live);
    else view.regions.delete(element);
    // The control may be another one later, and so may its error and the words on it.
    const isWatched = (now.label ?? now.description) !== undefined && (controlOf(element) !== element || over.get(element)?.has('aria-describedby') === true || element.matches('button, fieldset'));
    if (!isWatched) return undefined;
    const watch = new MutationObserver(() => { if (!instance.released) apply(now); });
    watch.observe(element, { subtree: true, childList: true, characterData: true });
    return () => watch.disconnect();
  };
}

/** Tells the application of a control that ends up without a name. */
function warnOfNoName(instance: Held, context: Context, element: Element): void {
  // Not at once: its text may be on its way.
  const timer = setTimeout(() => {
    const control = controlOf(element);
    if (instance.released || element.closest('[inert]') || !control.matches('audio, button, fieldset, input, select, textarea, video')) return;
    if (control.getAttribute('aria-label') || control.hasAttribute('aria-labelledby') || shownOn(control) !== '' || control.querySelector('[aria-label], img[alt]:not([alt=""])') !== null) return;
    context.report({ code: 'DATA_ERROR', level: 'warning', path: '/@accessibility/label', message: `Component "${instance.componentId}" has no name for a screen reader. Give it a label.` });
  }, 1_000);
  instance.releases.push(() => clearTimeout(timer));
}

/** The element that is named: the one that the view marks, else the component's own. */
export function controlOf(element: Element): Element {
  return [...element.querySelectorAll(`[${CONTROL}]`)].find(mark => mark.closest(`[${ID}]`) === element) ?? element;
}

function put(element: Element, name: string, value: string | null): void {
  if (element.getAttribute(name) === value) return;
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

/** The settings as the table takes them. An empty text is none, and so is the name that the application gave the frame: nothing in a surface can say that it is one. */
function read(value: unknown, count: Count, frame: string): Settings {
  if (!isObject(value)) return {};
  const text = (value: unknown): string | undefined => {
    const text = toText(value).trim();
    count(text.length);
    return text || undefined;
  };
  const { live, hidden } = value;
  const label = text(value.label);
  return {
    label: label !== undefined && fold(label) !== '' && fold(label) === fold(frame) ? undefined : label,
    description: text(value.description),
    live: live === 'off' || live === 'polite' || live === 'assertive' ? live : undefined,
    hidden: toBoolean(hidden),
  };
}

declare const process: { readonly env: { readonly NODE_ENV?: string } };
