// What a person does to a compiled component: which part of it was touched, and what its handler may do about it.
import { runWithOwner, untrack } from '@getforma/core';
import type { Self } from './compiled.js';
import { ID } from './element.js';
import { isActive, PICKED, tellEntered } from './focus.js';
import type { Gesture, Handlers } from './parts.js';

type Handler = (gesture: Gesture<object, Record<string, unknown>, string>) => void;

/** Listens to the events that the handlers name: on the element of an instance, and on a dialog of its own that is open. */
export function listen(on: Handlers<never, never, never>, { context, props, bindings }: Self): (element: Element) => void {
  /** The settings that a person is typing in, each with its field. The binding knows what of it was sent (`Typing` in context.ts). */
  const typing = new Map<string, HTMLInputElement>();

  const write = (event: Event, name: string, value: unknown): void => {
    // A setting that no view has read yet has its binding from here on.
    untrack(() => props[name]);
    const binding = bindings.get(name);
    if (binding === undefined) return;
    const target = event.target as HTMLInputElement;
    // What is picked has no half-written text to spare, and follows the data at once.
    const typed = event.type === 'input' && hasFocus(target) && !PICKED.test(target.type);
    if (typed && !typing.has(name)) {
      typing.set(name, target);
      binding.editing(true);
      whenLeft(target, () => {
        typing.delete(name);
        if (binding.editing(false)) target.value = given(target);
      });
    }
    const field = typing.get(name);
    if (!binding.set(value) || field === undefined) return;
    // What was written may say less than what was typed: "1." is on its way to "1.5", and the view must not make it "1".
    // What another event writes, such as Enter to clear, is the component's own doing, and the field shows it at once.
    // One field may write several settings. The first is the one that it shows: the others say nothing about the field.
    if (binding.editing(true, typed ? target.value : undefined) && [...typing].find(([, each]) => each === field)?.[0] === name) field.value = given(field);
  };

  // One function for each event, so that a dialog which is opened again does not hear it twice.
  const heard = (Object.entries(on) as [string, Handler][]).map(([type, handle]) => [type, (event: Event): void => {
    const { own, key } = touched(event.target as Element | null, event.currentTarget as Element);
    // It is heard on the way down, because it does not bubble. So whoever is around the dialog hears it too.
    if (type === 'close' && !own) return;
    // What a handler opens must outlive it, and what it reads is no reason to run anything again.
    untrack(() => runWithOwner(null, () => handle({
      event, props, key,
      set: (name, value) => write(event, name, value),
      raise: (name, how) => context.action(name)(event, how),
      openDialog(dialog) {
        if (dialog !== null) hear(dialog);
        context.openDialog(dialog, event.target as Element);
      },
    })));
  }] as const);
  const hear = (element: Element): void => { for (const [type, listener] of heard) element.addEventListener(type, listener, type === 'close'); };
  return hear;
}

/** Whether an event came from the component's own markup, and the nearest `data-key` there. A mark in a component inside it is that one's. */
function touched(target: Element | null, element: Element): { own: boolean; key: string | undefined } {
  let own = true;
  let key: string | undefined;
  for (let at = target; at !== null; at = at.parentElement) {
    key ??= at.getAttribute('data-key') ?? undefined;
    if (at === element) break;
    if (at.hasAttribute(ID)) {
      own = false;
      key = undefined;
    }
  }
  return { own, key };
}

/**
 * What the view gave a field last. The view may have had that value since before the person typed, and core writes only
 * what changes, so the field is told again. Core keeps it in the attribute, or in a `<textarea>` as its text.
 */
const given = (field: HTMLInputElement): string => field.getAttribute('value') ?? field.defaultValue;

/**
 * Whether a person is in a field. While Firefox reports what was typed into a part of a date or a time, it names the
 * page as what has the focus, and the field only as what the focus is within.
 */
export const hasFocus = (field: Element): boolean => isActive(field) || field.matches(':focus-within');

/**
 * Keeps what a person has entered into a field, and gives the function that enters it again, as if the person did it now.
 * With `isLost`, only where something else stands there.
 */
export function keepEntry(field: HTMLInputElement | HTMLTextAreaElement): (isLost?: boolean) => void {
  const { type, inputMode } = field;
  const key = /checkbox|radio/.test(type) ? 'checked' : 'value';
  const its = field as unknown as Record<string, unknown>;
  const value = its[key];
  return isLost => {
    // A field that asks for something else by now is the agent's. A text and a number are typed into the same `type`.
    if (!field.isConnected || field.type !== type || field.inputMode !== inputMode) return;
    const given = its[key];
    if (isLost && given === value) return;
    // A date of which a part is missing has no value, and would lose the other parts.
    if (given !== value) its[key] = value;
    // A slider of another range may not take it. What the agent gave stands then.
    if (its[key] !== value) its[key] = given;
    // A tick is whole. What is typed is whole once they have left the field, and a number once they let go of the slider, which has no focus in Safari.
    else tellEntered(field, key === 'checked' || (!field.matches('[data-held]') && (type === 'range' || !hasFocus(field))));
  };
}

/**
 * Calls `then` once when the focus has gone from a field. Not when the window loses it, or when a list moves the field and
 * the renderer puts the focus back: that is over in the microtask. A field that is taken off the page may not say that
 * it lost the focus, so the next one that gets it tells.
 */
function whenLeft(field: Element, then: () => void): void {
  const root = field.getRootNode();
  const over = new AbortController();
  const look = (): void => queueMicrotask(() => {
    if (over.signal.aborted || hasFocus(field)) return;
    over.abort();
    then();
  });
  // On their way down: WebKit sends no `focusin` for a date or a time that the Tab key goes to, and it does send `focus`.
  for (const type of ['focusout', 'focus']) root.addEventListener(type, look, { signal: over.signal, capture: true });
}
