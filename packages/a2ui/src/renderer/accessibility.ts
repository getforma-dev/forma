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

/** The table. `tag` and `role` are those of the element that is named. */
export function attributesOf({ label, description, live, hidden }: Settings, tag: string, role: string | null): { element: Attributes; control: Attributes } {
  const isNamed = label !== undefined;
  const given = role ?? (isNamed && /^(?:img|svg)$/.test(tag) ? 'img' : (isNamed || description !== undefined) && NAMELESS.test(tag) ? 'group' : null);
  return {
    control: {
      ...(isNamed && { 'aria-label': label, 'aria-labelledby': null, 'aria-hidden': null }),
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
/** The text in an element that is seen and read out, without what a person enters. */
const wordsIn = (node: Node): string => Array.from(node.childNodes, child =>
  (child instanceof Text ? child.data : !(child instanceof Element) || child.matches('[aria-hidden=true], [hidden], input, select, textarea') ? '' : child.matches(INLINE) ? wordsIn(child) : ` ${wordsIn(child)} `)).join('').replace(/\s+/g, ' ').trim();

/** The words that stand on a control, or beside it as its label. */
function shownOn(control: Element): string {
  const legend = [...control.children].find(({ localName }) => localName === 'legend');
  const sources = control.matches('button, [role=button]') ? [control] : legend ? [legend] : (control as Partial<HTMLInputElement>).labels ?? [];
  return Array.from(sources, wordsIn).join(' ');
}

/** Keeps the settings of an instance on its element, and on its control. */
export function keepAccessible(view: View, instance: Held, context: Context, element: Element): void {
  const model = view.surface.component(instance.componentId);
  /** What the view had, where something else is written over it. */
  const over = new Map<Element, Map<string, string | null>>();
  let settings: (() => Settings | undefined) | undefined;
  let watch: MutationObserver | undefined;

  const write = (on: Element, attributes: Attributes): void => {
    const before = over.get(on) ?? new Map<string, string | null>();
    for (const [name, value] of before) if (!(name in attributes)) {
      put(on, name, value);
      before.delete(name);
    }
    for (const [name, value] of Object.entries(attributes)) {
      if (!before.has(name)) before.set(name, on.getAttribute(name));
      put(on, name, value);
    }
    over.set(on, before);
  };

  const apply = (now: Settings): void => {
    const control = controlOf(element);
    const had = (name: string): string | null => { const before = over.get(control); return before?.has(name) ? before.get(name) as string | null : control.getAttribute(name); };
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
    const said = [words, description, ...notes].filter(Boolean).join(' ') || undefined;
    const { element: around, control: named } = attributesOf({ ...now, description: said }, control.localName, had('role'));
    for (const each of over.keys()) if (each !== element && each !== control) over.delete(each);
    if (control === element) return write(element, { ...named, ...around });
    write(control, named);
    write(element, around);
  };

  createEffect(() => {
    if (settings === undefined && model.property('@accessibility') === undefined) return;
    // Made when it is needed first: few components have any. It ends with the instance.
    settings ??= untrack(() => runWithOwner(null, () => context.prop('@accessibility', (value, count) => read(value, count, view.label))));
    const now = settings() ?? {};
    apply(now);
    const isLive = now.live === 'polite' || now.live === 'assertive';
    view.regions[isLive ? 'add' : 'delete'](element);
    // The control may be another one later, and so may its error and the words on it.
    const isWatched = (now.label ?? now.description) !== undefined && (controlOf(element) !== element || over.get(element)?.has('aria-describedby') === true || element.matches('button, fieldset'));
    if (!isWatched) return;
    watch ??= new MutationObserver(() => { if (!instance.released) apply(settings?.() ?? {}); });
    watch.observe(element, { subtree: true, childList: true, characterData: true });
    return () => watch?.disconnect();
  });
  instance.releases.push(() => { view.regions.delete(element); });

  if (process.env.NODE_ENV !== 'production') {
    const say = (message: string): void => context.report({ code: 'DATA_ERROR', level: 'warning', path: '/@accessibility/label', message: `Component "${instance.componentId}" ${message}` });
    // Not at once: its text may be on its way.
    const timer = setTimeout(() => {
      const control = controlOf(element);
      if (instance.released || element.closest('[inert]') || !control.matches('audio, button, fieldset, input, select, textarea, video')) return;
      if (!control.getAttribute('aria-label') && !control.hasAttribute('aria-labelledby') && shownOn(control) === '' && control.querySelector('[aria-label], img[alt]:not([alt=""])') === null) say('has no name for a screen reader. Give it a label.');
    }, 1_000);
    instance.releases.push(() => clearTimeout(timer));
  }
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
