// The words that the package's own views say, out of the one table for all of them (renderer/messages.ts). A server
// writes none: what holds them is hidden or closed in its HTML.
import { isAlike } from '../renderer/accessibility.js';
import { messagesOf } from '../renderer/compiled.js';
import { say, wordsFor, type Key } from '../renderer/messages.js';

/** For the `ref` of an element that holds nothing else. */
export const says = (props: object, key: Key) => (element: Element): void => say(element, key, messagesOf(props));

export const wordOf = (props: object, key: Key): string => wordsFor(key, messagesOf(props)).text;

/** What a dialog is called: these words of the agent, unless they are none or the name of the frame, which nothing in a surface has. */
export const titleOf = (props: object, own: Element, words: string | null | undefined): string =>
  (words && !isAlike(words, own.closest('.a2ui-surface')?.getAttribute('aria-label') ?? '') ? words : wordOf(props, 'dialog'));

/** For the `ref` of an element that has no other name. */
export const calledBy = (props: object, key: Key) => (element: Element): void => element.setAttribute('aria-label', wordOf(props, key));
