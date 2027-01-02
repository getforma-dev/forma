// Everything that the package itself says to a person. What an agent or an application says is not here. Three tables, so
// that a page which draws no question of an agent, or does not call `showTalk`, does not carry the words for it.
// Verified by: packages/a2ui/tests/renderer/messages.test.ts > "no other file of the renderer or the Basic Catalog has a word for a person"
import { own } from '../engine/json.js';

const ENGLISH = {
  /** What the application calls the place where an agent draws. `MountOptions.label` goes before it. */
  label: 'Assistant',
  /** Stands where a surface will be. */
  building: 'This is being prepared.',
  /** Stands where nothing at all could be drawn. */
  failed: 'This could not be shown.',
  /** Stands below a surface of which a part is missing. */
  incomplete: 'Part of this could not be shown.',
  video: 'This video is not available.',
  audio: 'This audio is not available.',
  /** Read out when an agent has put something new into a surface. `{label}` is the name of its frame. */
  news: '{label}: new content',
  /** The name of the field that filters the options, in a ChoicePicker that has no label. */
  filter: 'Filter',
  /** Read out when a person has filtered: how many options are left, and of how many. */
  filtered: '{left} of {all}',
  /** The button that closes a dialog. */
  close: 'Close',
  /** The name of a dialog that was opened with something that has none. */
  dialog: 'Dialog',
  /** What the function `email` says when the agent gives no sentence of its own. */
  email: 'Please enter a valid email address (e.g. user@example.com).',
  /** Stands at a field whose rule could not be worked out, when the agent gives no sentence of its own. */
  unchecked: 'This could not be checked.',
};

/** The forms for the questions of an agent (`renderInterrupts`). `{label}` is what the application calls the agent's place. */
const QUESTIONS = {
  /** The name of the frame around one of several questions. That of a single one is `{label}` alone. */
  question: '{label}: question {number} of {all}',
  /** Stands above the questions, and then how it goes on. */
  asked: '{label} is waiting for your answer.',
  sending: 'Your answer is being sent.',
  /** Until the run that took the answer has ended. */
  sent: 'Your answer was sent.',
  /** The server refused the request before any run: nothing was done with the answer. Why, and what to do, is said beside it. */
  untaken: 'Your answer was not taken.',
  /** Every other failure: a network that failed, an answer that broke off, a run that failed. The agent may have the answer, and may have acted on it. */
  unsure: 'It is not certain that your answer arrived. Look at the page before you send it again.',
  answered: 'This was answered already.',
  /** Stands above a question whose answer the server left out, because it does not know the question any more. */
  lost: 'This question is not open any more, so your answer did not count.',
  /** Stands in place of the fields when the time is over. */
  expired: 'The time to answer this is over.',
  /** Stands with the message when the agent wants an answer that the form has no fields for. */
  unseen: 'More was asked for than can be shown here. Your answer goes without it.',
  /** Stands with a question that has its answer, while another one has none. `{answer}` is what the person pressed. */
  kept: '{answer}: this is sent when every question has its answer.',
  /** The buttons. `approve` says yes to a question without fields, and `send` sends what was entered. */
  approve: 'Approve',
  send: 'Send',
  decline: 'Decline',
  proceed: 'Continue without an answer',
  change: 'Change',
  optional: '{label} (optional)',
  yes: 'Yes',
  no: 'No',
  /** Picks nothing, where nothing has to be picked. */
  none: 'No answer',
  /** What is wrong with an entry. */
  needed: 'Please answer this.',
  number: 'Please enter a number.',
  whole: 'Please enter a whole number.',
  shortest: 'Please enter at least {limit} characters.',
  longest: 'Please enter at most {limit} characters.',
  least: 'Please enter {limit} or more.',
  most: 'Please enter {limit} or less.',
};

/** What `showTalk` says while the agent works: the name `working`. A constant by itself, so that it stands only in a page that calls that. */
export const WORKING = 'The assistant is working on it.';

/** What the renderer and the components say. */
export type Key = keyof typeof ENGLISH;
export type MessageKey = Key | keyof typeof QUESTIONS;

/** The words of an application, in place of the package's own. What it leaves out stays as it is, in English. */
export interface Messages extends Partial<Readonly<Record<MessageKey | 'working', string>>> {
  /** The language of these words, such as "de", if it is not that of the page around them. A screen reader needs it. */
  readonly lang?: string;
  /** What an icon says in a button that has no words, by the name of the icon: `{ shoppingCart: 'Warenkorb' }`. */
  readonly icons?: Readonly<Record<string, string>>;
}

/** Words, and the language to mark them with. Without one they are in the page's. */
export interface Words {
  readonly text: string;
  readonly lang?: string | undefined;
}

const chosen = (messages: Messages, given: string | undefined, english: string): Words => (given === undefined ? { text: english, lang: 'en' } : { text: given, lang: messages.lang });

/** What stands in the braces of a sentence, by its name. */
export type Values = Readonly<Record<string, string | number>>;

function filled(key: MessageKey, english: string, messages: Messages = {}, values: Values = {}): Words {
  const { text, lang } = chosen(messages, messages[key], english);
  return { text: text.replace(/\{(\w+)\}/g, (whole, name: string) => String(own(values, name) ?? whole)), lang };
}

/**
 * The names that an application's words leave in English, for a build that tells the developer. `messages.json` of the
 * package lists every name. `icons` are those that the page can draw. One that has no word is `icons.add`, and `icons`
 * stands for all of them.
 */
export function untold(messages: Messages, icons: readonly string[]): string[] {
  const silent = icons.filter(name => !Object.hasOwn(messages.icons ?? {}, name));
  const names = Object.keys({ ...ENGLISH, ...QUESTIONS, working: WORKING }).filter(name => !Object.hasOwn(messages, name));
  return [...(silent.length < icons.length ? silent.map(name => `icons.${name}`) : icons.length > 0 ? ['icons'] : []), ...names];
}

export const wordsFor = (key: Key, messages?: Messages, values?: Values): Words => filled(key, ENGLISH[key], messages, values);
/** The same for a form, which says some of the others too. */
export const questionWords = (key: MessageKey, messages?: Messages, values?: Values): Words => filled(key, { ...ENGLISH, ...QUESTIONS }[key], messages, values);

/** `shoppingCart` in words. An ending that only tells two drawings of one thing apart is left out. */
const inWords = (name: string): string => name.replace(/(?:Circle|Horiz|On|Today|Vert)$/, '').replace(/[A-Z]/g, ' $&').toLowerCase();

/** What an icon is called. The name is the agent's, so it is looked up as one. */
export const iconWords = (name: string, messages: Messages = {}): Words => chosen(messages, own(messages.icons ?? {}, name), inWords(name));

export const say = (element: Element, key: Key, messages?: Messages, values?: Values): void => sayWords(element, wordsFor(key, messages, values));

/** Writes a sentence, with its language where that is not the page's. */
export function sayWords(element: Element, { text, lang }: Words): void {
  element.textContent = text;
  if (lang === undefined) element.removeAttribute('lang');
  else element.setAttribute('lang', lang);
}
