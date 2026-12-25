// What a person is told of a surface as a whole: that one is being made, that one failed, or that a part of one is missing.
// Never that all is well, because nobody here can know it.
import { createEffect, createRoot } from '@getforma/core';
import { placeholder } from './fallbacks.js';
import type { View } from './kernel.js';
import { say, type Key, type Messages } from './messages.js';

/** An activity that has a status in place of a surface, as the bridge gives it. */
export interface Status {
  readonly messageId: string;
  readonly status: 'building' | 'retrying' | 'failed';
}

/** How high the room is that is kept for a surface. Nobody has said how high it will be. */
const SURFACE_LINES = 6;

/** The class of the element that `renderStatuses` makes, and of the one around the questions of an agent. */
export const STATUS = 'a2ui-status';
export const QUESTIONS = 'a2ui-questions';

/**
 * Where something new comes in `host`: at the end, but before what stands there of these classes. So in one element the
 * surfaces are first, then what is being made, and then what the agent asks, in whichever order they were asked for.
 */
export function endOf(host: Element, behind: readonly string[] = [STATUS, QUESTIONS]): Element | null {
  let before: Element | null = null;
  for (let last = host.lastElementChild; last && behind.some(name => last?.classList.contains(name)); last = last.previousElementSibling) before = last;
  return before;
}

/** An empty sentence. It is on the page before it says something, or a screen reader may miss that. */
function sentence(className: string): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  element.setAttribute('role', 'status');
  return element;
}

/**
 * Says at the end of `host`, under its surfaces and over the questions of an agent, how those stand that are not there yet. However many there are, it is one sentence
 * with one box, which stay while any of them is being made. After that it is one sentence if one of them failed, and
 * otherwise nothing. Gives the function that takes it away, which also happens when the root or effect it was called in ends.
 */
export function renderStatuses(statuses: () => readonly Status[], host: Element, { messages }: { readonly messages?: Messages } = {}): () => void {
  return createRoot(end => {
    const element = document.createElement('div');
    element.className = STATUS;
    const words = sentence('a2ui-status-text');
    const room = placeholder(SURFACE_LINES);
    room.setAttribute('aria-busy', 'true');
    element.append(words);
    host.insertBefore(element, endOf(host, [QUESTIONS]));
    let before: Key | undefined;
    createEffect(() => {
      const all = statuses();
      const now = all.some(({ status }) => status !== 'failed') ? 'building' : all.length > 0 ? 'failed' : undefined;
      if (now === before) return;
      before = now;
      if (now === undefined) words.replaceChildren();
      else say(words, now, messages);
      if (now === 'building') element.append(room);
      else room.remove();
    });
    createEffect(() => () => element.remove());
    return end;
  });
}

/**
 * Keeps one sentence at the end of the frame while something in the surface cannot be shown and nobody has said so,
 * or is left out because the surface holds as much as it may.
 * Outside the box that components are drawn in, so none of them can cover it, and none of its words are the agent's.
 */
export function watchAbsent(view: View, frame: Element, messages?: Messages): void {
  let words: HTMLElement | undefined;
  let before: Key | undefined;
  view.told = () => {
    const { absent, bounds: { isShort } } = view;
    const all = [...absent];
    // While a component may still arrive nothing is said. What found no room will not arrive by itself. The root is the one without a parent.
    const now = !isShort && all.every(({ state }) => state === 'pending') ? undefined : all.some(({ parent }) => parent === undefined) ? 'failed' : 'incomplete';
    if (absent.size === 0 && !isShort) {
      words?.remove();
      words = before = undefined;
      return;
    }
    if (words === undefined) frame.append(words = sentence('a2ui-surface-notice'));
    if (now === before) return;
    before = now;
    if (now === undefined) words.replaceChildren();
    else say(words, now, messages);
  };
}
