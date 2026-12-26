// What a page tells the person of a conversation, and the one question that needs no form: a yes or a no. Both write
// text nodes and buttons into an element of the page's own, and every word of them can be replaced. A page that says
// everything itself imports neither.
import { selectAnswerable } from '@getforma/ag-ui';
import { rest } from '../renderer/focus.js';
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
  /** `NOT_FINISHED`: a surface that an earlier run began to write was taken away, because nothing on it could be used. */
  notFinished: 'The assistant did not finish its last answer. Ask again.',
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
  TOO_LARGE: 'tooMuch', BODY_TOO_LARGE: 'tooMuch', TOO_COMPLEX: 'tooMuch', STATE_UNREADABLE: 'unreadable', PRESS_REFUSED: 'pressRefused', STATE_NOT_KEPT: 'broken', NOT_FINISHED: 'notFinished',
  INTERRUPT_ANSWERED: 'closed', INTERRUPT_NOT_PENDING: 'closed', INTERRUPT_EXPIRED: 'closed',
};
/** After these a person can do nothing here but load the page again, or may want to. Not while the agent answers: that would end the answer. */
const WITH_BUTTON: readonly Word[] = ['cut', 'stopped', 'failed', 'broken', 'behind', 'missing', 'stale'];

/**
 * Gives the `tell` of `conversation`: one sentence in `element` for what became of the last thing, and nothing after
 * `done`, unless that has a code: `NOT_FINISHED`. Give it an element with `role="status"`, so that a screen reader says the sentence, and says it once: the
 * same sentence a second time changes nothing in the element. What became of a press or of words is scrolled into view.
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
    const word: Word | undefined = Object.hasOwn(BY_CODE, code) ? BY_CODE[code] : kind === 'done' ? undefined : isRefusal ? 'broken' : kind === 'refused' ? 'failed' : kind === 'failed' && result?.status === 'failed' ? 'stopped' : kind;
    // An outcome of `busy` without a result was never sent, and has no such time.
    const seconds = code !== 'TOO_MANY_RUNS' && (kind === 'failed' || kind === 'busy') && result?.failure?.retryAfter;
    const sentence = own ?? (seconds ? all.wait(seconds) : word && all[word]);
    const hasButton = own === undefined && word !== undefined && !seconds && WITH_BUTTON.includes(word);
    if (sentence === undefined) return element.replaceChildren();
    if (element.firstChild?.nodeValue !== sentence || (element.childNodes.length > 1) !== hasButton) {
      element.replaceChildren(sentence, ...(hasButton ? [button(all.reload, () => location.reload())] : []));
    }
    // A page that opens and waits stays where it is: nobody has asked for anything yet.
    if (word !== 'waiting') show(element);
  };
}

function button(textContent: string, press: () => void): HTMLButtonElement {
  return Object.assign(document.createElement('button'), { type: 'button', textContent, onclick: press });
}
/** On a screen that is taller than the window it may stand below what a person has just pressed. */
const show = (element: Element): void => element.scrollIntoView({ block: 'nearest' });

/** Something in a text that can be read, as `seen` of the forms has it: neither space, nor what shows nothing, nor the empty pattern of Braille. */
const READABLE = /[^\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u;
/** When a question has come or changed, it takes no press for this long, in milliseconds: the second click of a double click was meant for what stood there before. */
const SETTLES = 500;

/** The words of `askYesOrNo`. */
export interface YesOrNoWords {
  /** What stands there when the agent gave no message, or one in which nothing can be read. */
  question: string;
  /** What stands behind the question when its time is over. Only the no is left then. */
  expired: string;
  yes: string;
  no: string;
}

/**
 * Draws what the agent stopped to ask into `element`, with two buttons, and sends the answer: `resolved` without a
 * payload for the yes, `cancelled` for the no. For an agent that asks one thing at a time and takes a yes or a no. The
 * question is the agent's and the buttons are the page's, so an agent cannot name what a person presses. Every other
 * question needs a form: `renderInterrupts` of `@getforma/a2ui/approvals`.
 *
 * A question takes no press for half a second after it came, and only a no when its time is over. It is scrolled into
 * view and read out. The focus goes to it from a button of a surface, from the question before it, and from nowhere. It
 * stays in a field, and on everything else of the page. When the agent is done and asks nothing more, a focus that is
 * still here goes back to where the person was. Where that is gone, it stays with `element`, so keep that on the page.
 *
 * Give it an element with `role="group"` and a label. It gives the way to stop.
 */
export function askYesOrNo(talk: Pick<Conversation, 'client' | 'answer'>, element: Element, words: Partial<YesOrNoWords> = {}): () => void {
  const { question = 'The assistant asks for a yes.', expired = 'The time for this question is over.', yes = 'Approve', no = 'Decline' } = words;
  const { store } = talk.client;
  let drawn: string | undefined;
  let ends: ReturnType<typeof setTimeout> | undefined;
  /** Where the person was before the question. */
  let from: HTMLElement | null | undefined;
  element.setAttribute('aria-live', 'polite');
  const draw = (): void => {
    const open = selectAnswerable(store).find(({ lost }) => !lost);
    const isOver = open?.expired;
    const now = open && open.id + isOver;
    if (now === drawn) return;
    drawn = now;
    clearTimeout(ends);
    // Before the buttons go: whoever pressed one, or one on a surface, was sent here by it.
    const at = document.activeElement as HTMLElement | null;
    const isHere = element.contains(at);
    if (open) {
      const { id, message = '', expiresAt = '' } = open;
      const came = performance.now();
      if (!isHere) from = at;
      const answer = (text: string, status: 'resolved' | 'cancelled'): HTMLButtonElement => button(text, async () => {
        // Its time may have gone by without the timer, as on a computer that slept.
        draw();
        if (drawn !== now || performance.now() - came < SETTLES) return;
        await talk.answer([{ interruptId: id, status }]);
        // Not before the agent is done: it may ask again, and the screen may change under the focus.
        if (!drawn && element.contains(document.activeElement)) from?.focus({ preventScroll: true });
      });
      element.replaceChildren(READABLE.test(message) ? message : question, ...(isOver ? [` ${expired}`] : [answer(yes, 'resolved')]), answer(no, 'cancelled'));
      show(element);
      // Text that is no date never ends, as in the client. A little later than its end, because a timer may be early.
      const left = Date.parse(expiresAt) - Date.now();
      if (left > 0) ends = setTimeout(draw, left + 50);
    } else element.replaceChildren();
    // Without a question it is where the person was, and the next one may come. An element of SVG takes the focus too.
    if (isHere || open && at?.matches('body, section[data-a2ui-surface] button')) rest(element as HTMLElement, { preventScroll: true });
  };
  draw();
  const stop = store.subscribe(draw);
  return () => {
    clearTimeout(ends);
    stop();
  };
}
