// Everything that the package itself says to a person, but for the sentences of the forms for an agent's questions: those
// come with the forms. What an agent or an application says is not here. A page that does not call `showTalk` does not
// carry its sentence.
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

/**
 * The names of what the forms for the questions of an agent say (`renderInterrupts`, `askPerson`). Their sentences come
 * with the forms, in `approvals/response-schema.ts`: a page has them from its first question on, and one that is never
 * asked anything never loads them. The names are here for `Messages`, and for `untold`.
 */
const QUESTIONS = [
  'question', 'asked', 'sending', 'sent', 'untaken', 'unsure', 'answered', 'lost', 'expired', 'unseen', 'kept',
  'approve', 'send', 'decline', 'proceed', 'change', 'optional', 'yes', 'no', 'none',
  'needed', 'number', 'whole', 'shortest', 'longest', 'least', 'most',
] as const;

/** What `showTalk` says while the agent works: the name `working`. A constant by itself, so that it stands only in a page that calls that. */
export const WORKING = 'The assistant is working on it.';

/** What the renderer and the components say. */
export type Key = keyof typeof ENGLISH;
export type QuestionKey = (typeof QUESTIONS)[number];
export type MessageKey = Key | QuestionKey;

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
  const names = [...Object.keys(ENGLISH), ...QUESTIONS, 'working'].filter(name => !Object.hasOwn(messages, name));
  return [...(silent.length < icons.length ? silent.map(name => `icons.${name}`) : icons.length > 0 ? ['icons'] : []), ...names];
}

export const wordsFor = (key: Key, messages?: Messages, values?: Values): Words => filled(key, ENGLISH[key], messages, values);
/** The same for a form, which says some of these and has sentences of its own: `own` is their table. */
export const formWords = (own: Readonly<Record<QuestionKey, string>>) => (key: MessageKey, messages?: Messages, values?: Values): Words => filled(key, { ...ENGLISH, ...own }[key], messages, values);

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
