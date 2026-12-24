// The words that the package's own views say, out of the one table for all of them (renderer/messages.ts). A server
// writes none: what holds them is hidden or closed in its HTML.
import { messagesOf } from '../renderer/compiled.js';
import { say, wordsFor, type MessageKey } from '../renderer/messages.js';

/** For the `ref` of an element that holds nothing else. */
export const says = (props: object, key: MessageKey) => (element: Element): void => say(element, key, messagesOf(props));

export const wordOf = (props: object, key: MessageKey): string => wordsFor(key, messagesOf(props)).text;

/** For the `ref` of an element that has no other name. */
export const calledBy = (props: object, key: MessageKey) => (element: Element): void => element.setAttribute('aria-label', wordOf(props, key));
