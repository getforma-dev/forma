// What a component's `@accessibility` is on the page: one table for all components, those of an application too. A server
// writes the same attributes, from the rows of tests/fixtures/accessibility.json.
import { createEffect, runWithOwner, untrack } from '@getforma/core';
import { toBoolean, toText } from '../engine/coerce.js';
import { isObject } from '../engine/json.js';
import type { Context } from './context.js';
import { arrange, CONTENT } from './dialog.js';
import { ID } from './element.js';
import { ownerOf } from './focus.js';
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

const plain = (text: string): string => text.normalize('NFKC').toLowerCase();
/**
 * To normalize puts a run of marks in order, which takes the square of its length: of a hundred thousand, three seconds.
 * No language has more than thirty (UAX 15, stream-safe text), so of a name what is behind them is not looked at. The
 * two signs are marks once they are written plainly. It takes a short run too, or it would look at each mark of one up to
 * thirty times.
 */
const MARKS = /([\p{M}\uff9e\uff9f]{1,30})[\p{M}\uff9e\uff9f]*/gu;
/**
 * Whether two names have the same letters and digits, and any. What is not seen is taken out of the agent's first: some of
 * it counts as letters, and some keeps a letter and its accent apart. It reads on only while they agree, because every
 * row may have a long name of its own, and one character may stand for eighteen.
 */
export function isAlike(text: string, name: string): boolean {
  const wanted = plain(name).replace(/[^\p{L}\p{N}]/gu, '');
  let at = 0;
  if (wanted !== '') for (const [sign] of plain(text.replace(/\p{DI}/gu, '').replace(MARKS, '$1')).matchAll(/[\p{L}\p{N}]/gu)) {
    if (!wanted.startsWith(sign, at)) return false;
    at += sign.length;
  }
  return at > 0 && at === wanted.length;
}
/** A word or a number, and not a sign such as the "X" on a button that closes something. */
const WORD = /\p{L}{2}|\p{N}|(?!\p{Script=Latin})\p{L}/u;
const INLINE = 'b, code, em, i, small, strong';
/** What a person presses. A name that they do not see must not hide what stands on it. */
const BUTTON = 'button, [role=button]';
/**
 * How much of a button is read to tell what stands on it, where a node is one and a character is one. An agent can put
 * ten thousand rows into one button and that button into fifty others, and each of them looks again when one row changes.
 */
const READ = 1_000;
/**
 * The text in an element, without what a person enters: what is read out, or with another `left` what else is left out.
 * `name` may give an element other words. In a server's HTML an empty text is a space of no width. With `room` it reads
 * no more nodes and characters than that, and takes them from it.
 */
export function wordsIn(node: { readonly childNodes: ArrayLike<Node> }, left = '[aria-hidden=true]', name?: (element: Element) => string | undefined, room = { more: Infinity }): string {
  let words = '';
  for (let index = 0; index < node.childNodes.length && room.more > 0; index += 1) {
    const child = node.childNodes[index];
    room.more -= 1;
    if (child instanceof Text) {
      words += child.data.slice(0, room.more);
      room.more -= child.length;
    } else if (child instanceof Element && !child.matches(`${left}, [hidden], input, select, textarea`)) {
      const named = name?.(child)?.slice(0, room.more);
      room.more -= named?.length ?? 0;
      const inner = named ?? wordsIn(child, left, name, room);
      words += child.matches(INLINE) ? inner : ` ${inner} `;
    }
  }
  return words.replace(/[\s\u200b]+/g, ' ').trim();
}
/** What a view hides is the view's business. What an agent hides is still drawn, so a person sees it: only that is `inert` too. */
const UNSEEN = '[aria-hidden=true]:not([inert])';
export const nameOf = (element: Element): string | undefined => element.getAttribute('aria-label') || element.getAttribute('alt') || undefined;

/** The attributes that change what `wordsIn` reads or what is a button. A view may write each of them late. */
const NAMING = ['alt', 'aria-hidden', 'aria-label', 'hidden', 'role'];

/** The words that stand on a control, or beside it as its label: the first of them, see `READ`. */
function shownOn(control: Element, left?: string): string {
  const around = control.closest('label') ?? [...control.children].find(({ localName }) => localName === 'legend');
  const sources = control.matches(BUTTON) ? [control] : around ? [around] : (control as Partial<HTMLInputElement>).labels ?? [];
  const room = { more: READ };
  return Array.from(sources, source => wordsIn(source, left, undefined, room)).join(' ');
}

/** How much of the words on a control is read after its name, and how much of a text is looked at for that. */
const SAID = 200;
/**
 * Whether a reader says these words, one after the other. Whole ones: there is no "no" in "I know". To find the words
 * takes long, and every row may ask. So of a longer name only the start counts, and of longer words on a control it is
 * not known. Something is then read twice at worst.
 */
function says(told: string, shown: string): boolean {
  if (told === shown) return true;
  const words = (text: string): { isWhole: boolean; line: string } => {
    const all = plain(text.slice(0, SAID + 1)).replace(/\p{Cf}/gu, '');
    const isWhole = text.length <= SAID && all.length <= SAID;
    const found = Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(all.slice(0, SAID)), ({ segment, isWordLike }) => (isWordLike ? segment : '')).filter(Boolean);
    // It may be a part of a word.
    if (!isWhole) found.pop();
    return { isWhole, line: ` ${found.join(' ')} ` };
  };
  const needed = words(shown);
  return needed.isWhole && words(told).line.includes(needed.line);
}

/** Keeps the settings of an instance on its element, and on its control. */
export function keepAccessible(view: View, instance: Held, context: Context, element: Element): void {
  const model = view.surface.component(instance.componentId);
  // Few components have any, and a surface has thousands of others, so these two lines are all that they cost.
  let settled: ReturnType<typeof settle> | undefined;
  instance.recheck = button => (settled ??= settle(view, instance, context, element)).recheck(button);
  createEffect(() => { if (settled !== undefined || model.property('@accessibility') !== undefined) (settled ??= settle(view, instance, context, element)).follow(); });
  if (process.env.NODE_ENV !== 'production') warnOfNoName(instance, context, element);
}

/** What writes the settings: `follow` for the effect that follows them, `recheck` when something in a button of the component's own markup has another name. */
function settle(view: View, instance: Held, context: Context, element: Element): { follow(): void; recheck(button: Element): void } {
  // Made in no owner, because it ends with the instance and not when the effect runs again.
  const settings = untrack(() => runWithOwner(null, () => context.prop('@accessibility', (value, count) => settingsOf(value, view.label, count, view.text))));
  const isServed = untrack(() => context.adopting());
  /** What the view had, where something else is written over it. */
  const over = new Map<Element, Map<string, { readonly before: string | null; readonly now: string | null }>>();
  /** The buttons in the component's own markup that hold something with settings. */
  const pressed = new Set<Element>();
  let now: Settings = {};
  let isDue = false;

  /** What the view gives an attribute. It may have written it again since. */
  const given = (on: Element, name: string): string | null => {
    const value = (name === 'aria-live' && view.silent?.get(on)) || on.getAttribute(name);
    const ours = over.get(on)?.get(name);
    return ours && value === ours.now ? ours.before : value;
  };
  const put = (on: Element, name: string, value: string | null): void => {
    if (name === 'aria-live' && view.silent) {
      // Nothing is read out now: see `calm`.
      if (value === 'polite' || value === 'assertive') {
        view.silent.set(on, value);
        value = 'off';
      } else view.silent.delete(on);
    }
    if (on.getAttribute(name) === value) return;
    if (value === null) on.removeAttribute(name);
    else on.setAttribute(name, value);
  };

  const write = (on: Element, attributes: Attributes): void => {
    const before = over.get(on);
    const next = new Map(Object.entries(attributes).map(([name, now]) => {
      const value = given(on, name);
      // A server wrote it already, and it is not the view's.
      return [name, { before: isServed && !before && value === now ? null : value, now }];
    }));
    for (const name of before?.keys() ?? []) if (!next.has(name)) put(on, name, given(on, name));
    for (const [name, { now }] of next) put(on, name, now);
    over.set(on, next);
    // The root is inert behind an open dialog too, and that is neither ours nor the view's.
    const box = boxOf(on);
    if (box && (before?.has('inert') || next.has('inert'))) arrange(box);
  };

  const attributesFor = (on: Element, now: Settings): ReturnType<typeof attributesOf> => {
    const had = (name: string): string | null => given(on, name);
    // One of the two that the table gives may be from the server.
    const role = isServed && !over.has(on) && /^(?:group|img)$/.test(had('role') ?? '') ? null : had('role');
    // A name wins over the words on a button, because the standard says so. So that it cannot say something else than
    // what a person who sees would press, words that it leaves out are read after it, and before the agent's
    // description, which could turn them around. The name may also be that of something in the button.
    // Where the agent gave none of the two, neither here nor in the button, the button is as it is without settings.
    const { label, description } = now;
    const isRead = label !== undefined || (on.matches(BUTTON) && (description !== undefined || pressed.has(on)));
    const shown = isRead ? shownOn(on, UNSEEN) : '';
    const name = (label ?? (had('aria-label') || wordsIn(on, undefined, nameOf, { more: READ }))).slice(0, READ);
    const words = shown !== '' && WORD.test(shown) && !says(name, shown) ? shown.slice(0, SAID) : undefined;
    // The error of a field stays a part of what is said of it.
    const notes = description === undefined && words === undefined ? [] : (had('aria-describedby') ?? '').split(' ').flatMap(id => {
      const note = id && element.querySelector(`#${CSS.escape(id)}`);
      return note ? wordsIn(note) : [];
    });
    const said = [words, description, ...notes].filter(Boolean).map((each, index, all) => (index < all.length - 1 && /[\p{L}\p{N}]$/u.test(String(each)) ? `${each}.` : each)).join(' ') || undefined;
    return attributesOf({ ...now, description: said }, on.localName, role, had('alt'));
  };

  const watch = new MutationObserver(changes => {
    // What stands in place of the view's own is no news. Somebody else on the page, such as a translator, may write it
    // too, and the two would never end. But a new role may make a button of it.
    if (changes.some(({ target, attributeName: name }) => name === null || name === 'role' || !over.get(target as Element)?.has(name))) look();
  });
  const look = (): void => {
    if (instance.released) return;
    const control = controlOf(element);
    for (const each of pressed) if (!element.contains(each)) pressed.delete(each);
    for (const each of over.keys()) if (each !== element && each !== control && !pressed.has(each)) over.delete(each);
    for (const each of pressed) if (each !== element && each !== control) write(each, attributesFor(each, {}).control);
    const { element: around, control: named } = attributesFor(control, now);
    if (control === element) write(element, { ...named, ...around });
    else {
      write(control, named);
      write(element, around);
    }
    // The control may be another one later, and so may its error and the words on it. A sentence that was hidden is one of them.
    const isWatched = pressed.size > 0 || ((now.label ?? now.description) !== undefined && (control !== element || over.get(element)?.has('aria-describedby') === true || element.matches('button, fieldset')));
    if (isWatched) watch.observe(element, { subtree: true, childList: true, characterData: true, attributeFilter: NAMING });
    else watch.disconnect();
  };

  instance.releases.add(() => watch.disconnect());
  return {
    follow() {
      now = settings() ?? {};
      look();
      // It may be a part of the name of a button around it, once it stands there. What stands for one may become one yet.
      queueMicrotask(() => {
        // Every one, because a button can stand in a button, and the outer one is the first that the Tab key reaches.
        const around = (inner: Element): Element | null | undefined => inner.parentElement?.closest(`${BUTTON}, [data-press]`);
        for (let button = around(element); button; button = around(button)) ownerOf(view, button)?.recheck?.(button);
      });
    },
    recheck(button) {
      pressed.add(button);
      if (isDue) return;
      // Once for all the thousands that may stand in it.
      isDue = true;
      queueMicrotask(() => {
        isDue = false;
        look();
      });
    },
  };
}

/** Tells the application of a control that ends up without a name. */
function warnOfNoName(instance: Held, context: Context, element: Element): void {
  const control = controlOf(element);
  if (!control.matches('audio, button, fieldset, input, select, textarea, video')) return;
  // Not at once: its text may be on its way.
  const timer = setTimeout(() => {
    if (instance.released || element.closest('[inert]')) return;
    if (control.getAttribute('aria-label') || control.hasAttribute('aria-labelledby') || shownOn(control) !== '' || control.querySelector('[aria-label], img[alt]:not([alt=""])') !== null) return;
    context.report({ code: 'DATA_ERROR', level: 'warning', path: '/@accessibility/label', message: `Component "${instance.componentId}" has no name for a screen reader. Give it a label.` });
  }, 1_000);
  instance.releases.add(() => clearTimeout(timer));
}

/**
 * The element that is named: the one that the view marks, else the component's own. Only the component's own markup is
 * looked through: a button may hold ten thousand fields, and stand in fifty other buttons that each ask.
 */
export function controlOf(element: Element): Element {
  const walk = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT, node => ((node as Element).hasAttribute(ID) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  while (walk.nextNode()) if ((walk.currentNode as Element).hasAttribute(CONTROL)) return walk.currentNode as Element;
  return element;
}

/** The content box, for an element that stands directly in it. */
const boxOf = ({ parentElement }: Element): HTMLElement | undefined => (parentElement?.classList.contains(CONTENT) ? parentElement : undefined);

/**
 * The settings as the table takes them. An empty text is none, and so is the name that the application gave the frame:
 * nothing in a surface can say that it is one. `textOf` is `View.text`: every row may name itself by the same object.
 */
export function settingsOf(value: unknown, frame: string, count: Count = () => {}, textOf: (value: unknown) => string = toText): Settings {
  if (!isObject(value)) return {};
  // Both are counted, as they came, before either is looked at: a row that finds no room for them does no work on them.
  const [label = '', description = ''] = [value.label, value.description].map(value => {
    const text = textOf(value);
    count(text.length);
    return text;
  });
  const { live, hidden } = value;
  return {
    label: isAlike(label, frame) ? undefined : label.trim() || undefined,
    description: description.trim() || undefined,
    live: live === 'off' || live === 'polite' || live === 'assertive' ? live : undefined,
    hidden: toBoolean(hidden),
  };
}

declare const process: { readonly env: { readonly NODE_ENV?: string } };
