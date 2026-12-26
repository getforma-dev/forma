// What a page tells the person of a conversation, and the one question that needs no form: a yes or a no. Both write
// text nodes and buttons into an element of the page's own, and every word of them can be replaced. A page that says
// everything itself imports neither.
import { selectAnswerable } from '@getforma/ag-ui';
import type { Conversation, Outcome } from './index.js';

const WORDS = {
  /** A press or a sentence while the agent still answers the one before. */
  busy: 'The assistant is still answering. Try again in a moment.',
  /** A press or a sentence while the agent waits for an answer. */
  asked: 'The assistant has a question. Answer it first.',
  /** The page waits for a run of another tab, or of itself before it was loaded again. */
  waiting: 'The assistant is still working.',
  /** An answer broke off. What the agent did may be on the page already, and is on the server. */
  cut: 'The connection was lost. Look at the page before you try again.',
  /** The agent began, and stopped with an error. It may have done a part, and the page may show it. */
  stopped: 'The assistant could not finish. Look at the page before you try again.',
  /** The agent did not get it, and may get it the next time. */
  failed: 'The assistant did not get that. Try again.',
  /** In place of `busy`, `failed` and `spent` when the server says how long: its `Retry-After`, in seconds. Not after `TOO_MANY_RUNS`: nobody knows when a run ends, so that time is only the shortest there is. */
  wait: (seconds: number): string => {
    const [size, unit] = seconds > 5400 ? [3600, 'hours'] : seconds > 90 ? [60, 'minutes'] : [1, 'seconds'];
    // One is said as two: longer than it has to be is never wrong.
    return `Not right now. Try again in ${Math.max(2, Math.ceil(seconds / size))} ${unit}.`;
  },
  /** The server refuses the request as it is, so the same one again changes nothing. */
  broken: 'That cannot be done from this page right now.',
  /** The thread did not come when the page opened. */
  behind: 'This may not be everything. Load the page again to see all of it.',
  /** A surface that the server drew is not live, or the page has no thread. */
  missing: 'This cannot be used right now.',
  /** The page is of another person or another release than the server takes: `THREAD_NOT_YOURS`, `A2UI_CATALOG_MISMATCH`. */
  stale: 'This page is out of date.',
  /** `NO_OWNER`: the sign-in has ended. */
  signedOut: 'You are signed out. Sign in to go on.',
  /** `BUDGET_SPENT`. */
  spent: 'No more can be asked for now.',
  /** `TOO_LARGE`, `BODY_TOO_LARGE`, `TOO_COMPLEX`: more than a thread keeps, or a request carries. */
  tooMuch: 'That is more than fits here. Nothing was changed.',
  /** `STATE_UNREADABLE`: what the thread holds is of another release of the application. */
  unreadable: 'What was saved here cannot be read right now.',
  /** `PRESS_REFUSED`: a button that the server does not offer any more. The page has been drawn again. */
  pressRefused: 'The page was out of date. Look at it, and do that once more.',
  /** An answer to a question that is not open any more: another tab answered it, or its time is over. */
  closed: 'This question is not open any more.',
  /** The button that loads the page again. The page never does that by itself. */
  reload: 'Load the page again',
};

/** The sentences of `tellPerson`, and `codes` for a code of your own agent, such as `{ LIST_FULL: 'The list is full.' }`. */
export type PersonWords = typeof WORDS & { codes: Readonly<Record<string, string>> };

type Word = Exclude<keyof typeof WORDS, 'wait'>;
/** The codes of `forma-ag-ui` and `forma-a2ui` that have a sentence of their own. Every other one is `failed`, `stopped` when a run ended with it, or `broken` when the server will say the same again. */
const BY_CODE: Readonly<Record<string, Word>> = {
  THREAD_NOT_YOURS: 'stale', A2UI_CATALOG_MISMATCH: 'stale', NO_OWNER: 'signedOut', BUDGET_SPENT: 'spent', THREAD_CHANGED: 'busy',
  TOO_LARGE: 'tooMuch', BODY_TOO_LARGE: 'tooMuch', TOO_COMPLEX: 'tooMuch', STATE_UNREADABLE: 'unreadable', PRESS_REFUSED: 'pressRefused', STATE_NOT_KEPT: 'broken',
  INTERRUPT_ANSWERED: 'closed', INTERRUPT_NOT_PENDING: 'closed', INTERRUPT_EXPIRED: 'closed',
};
/** After these a person can do nothing here but load the page again, or may want to. */
const WITH_BUTTON: readonly Word[] = ['busy', 'cut', 'stopped', 'failed', 'broken', 'behind', 'missing', 'stale'];

/**
 * Gives the `tell` of `conversation`: one sentence in `element` for what became of the last thing, and nothing after
 * `done`. Give it an element with `role="status"`, so that a screen reader says the sentence, and says it once: the
 * same sentence a second time changes nothing in the element.
 *
 * Each code of the two crates has a sentence, and only what may work the next time says "try again". The page never
 * loads itself again: a stored script that stays old would do so without end. It offers a button.
 */
export function tellPerson(element: Element, words: Partial<PersonWords> = {}): (outcome: Outcome) => void {
  const all = { ...WORDS, ...words };
  return ({ kind, code = '', status = 0, result }) => {
    const own = Object.hasOwn(all.codes ?? {}, code) ? all.codes?.[code] : undefined;
    // The server has understood such a request and will not take it: every 4xx but a wait (408, 409, 429).
    const isRefusal = kind === 'failed' && status >= 400 && status < 500 && ![408, 409, 429].includes(status);
    const word: Word | undefined = kind === 'done' ? undefined : Object.hasOwn(BY_CODE, code) ? BY_CODE[code] : isRefusal ? 'broken' : kind === 'refused' ? 'failed' : kind === 'failed' && result?.status === 'failed' ? 'stopped' : kind;
    // An outcome of `busy` without a result was never sent, and has no such time.
    const seconds = code !== 'TOO_MANY_RUNS' && (kind === 'failed' || kind === 'busy') && result?.failure?.retryAfter;
    const sentence = own ?? (seconds ? all.wait(seconds) : word && all[word]);
    const hasButton = own === undefined && word !== undefined && !seconds && WITH_BUTTON.includes(word);
    if (element.firstChild?.nodeValue === (sentence ?? null) && (element.childNodes.length > 1) === hasButton) return;
    if (sentence === undefined) return element.replaceChildren();
    const again = Object.assign(document.createElement('button'), { type: 'button', textContent: all.reload });
    again.addEventListener('click', () => location.reload());
    element.replaceChildren(sentence, ...(hasButton ? [again] : []));
  };
}

/** The words of `askYesOrNo`. */
export interface YesOrNoWords {
  /** What stands there when the agent gave no message. */
  question: string;
  yes: string;
  no: string;
}

/**
 * Draws what the agent stopped to ask into `element`, with two buttons, and sends the answer: `resolved` without a
 * payload for the yes, `cancelled` for the no. For an agent that asks one thing at a time and takes a yes or a no. The
 * question is the agent's and the buttons are the page's, so an agent cannot name what a person presses. Every other
 * question needs a form: `renderInterrupts` of `@getforma/a2ui/approvals`.
 *
 * Give it an element with `role="group"` and a label. It gives the way to stop.
 */
export function askYesOrNo(talk: Pick<Conversation, 'client' | 'answer'>, element: Element, words: Partial<YesOrNoWords> = {}): () => void {
  const { question = 'The assistant asks for a yes.', yes = 'Approve', no = 'Decline' } = words;
  const { store } = talk.client;
  let drawn: string | undefined;
  const draw = (): void => {
    const [open] = selectAnswerable(store).filter(({ lost }) => !lost);
    if (open?.id === drawn) return;
    drawn = open?.id;
    if (open === undefined) return element.replaceChildren();
    const button = (text: string, status: 'resolved' | 'cancelled'): HTMLButtonElement => {
      const answer = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
      answer.addEventListener('click', () => void talk.answer([{ interruptId: open.id, status }]));
      return answer;
    };
    element.replaceChildren(open.message ?? question, button(yes, 'resolved'), button(no, 'cancelled'));
  };
  draw();
  return store.subscribe(draw);
}
