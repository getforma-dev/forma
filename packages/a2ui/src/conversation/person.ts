// What a page tells the person of a conversation, what the agent asks: every kind of question, as forms that come with
// the first one, or the one question that needs no form, a yes or a no. And what stands beside the screens of the agent:
// what was said, that it works, and the field to talk. Each writes into elements of the page's own, and every word can be
// replaced. A page that says everything itself imports none of them, and docs/agent-ui/conversation.md shows how.
import { selectAnswerable, type PendingInterrupt, type ResumeEntry } from '@getforma/ag-ui';
import type { Catalog } from '../engine/catalog.js';
import { own } from '../engine/json.js';
import { rest } from '../renderer/focus.js';
import { KIT } from '../renderer/forms-kit.js';
import { WORKING } from '../renderer/messages.js';
import type { ComponentImplementation, MountOptions } from '../renderer/types.js';
import type { Conversation, Outcome } from './index.js';

const WORDS = {
  /** A press or a sentence while the agent still answers the one before. */
  busy: 'The assistant is still answering. Try again in a moment.',
  /** A press or a sentence while the agent waits for an answer. */
  asked: 'The assistant has a question. Answer it first.',
  /** The page opens, and waits for a run of another tab, for one of its own from before it was loaded again, or for a server that was asked too often. Also for a press or a sentence meanwhile, which is not sent. */
  waiting: 'One moment. This page is not ready yet.',
  /** An answer broke off. What the agent did may be on the page already, and is on the server. */
  cut: 'The connection was lost. Look at the page before you try again.',
  /** The agent began, and stopped with an error, or the page could not read its answer to the end, or the agent had called a tool of the page and the request with the results came to nothing, whatever the reason. It may have done a part, or all of it, and the page may show it. */
  stopped: 'The assistant could not finish. Look at the page before you try again.',
  /** The agent did not get it, and may get it the next time. */
  failed: 'The assistant did not get that. Try again.',
  /** The agent got it and said no, with a code that has no sentence here. No button, and no "try again": the same again is refused again. */
  refused: 'That was not done.',
  /** In place of `failed` when the request did not leave the page and the browser says that it has no network. No button: to load the page again would lose what was typed. */
  offline: 'There is no network connection. What you typed is still here.',
  /** In place of `busy`, `failed` and `spent` when the server says how long: its `Retry-After`, in seconds. Not after `TOO_MANY_RUNS`: nobody knows when a run ends, so that time is only the shortest there is. */
  wait: (seconds: number): string => {
    const [size, unit] = seconds > 5400 ? [3600, 'hours'] : seconds > 90 ? [60, 'minutes'] : [1, 'seconds'];
    // One is said as two: longer than it has to be is never wrong.
    return `Not right now. Try again in ${Math.max(2, Math.ceil(seconds / size))} ${unit}.`;
  },
  /** The server refuses the request as it is, so the same one again changes nothing. */
  broken: 'That cannot be done from this page right now.',
  /** The thread or the screen did not come when the page opened. */
  behind: 'This may not be everything. Load the page again to see all of it.',
  /** A surface that the server drew is not live, or the page has no thread. */
  missing: 'This cannot be used right now.',
  /** The page is of another person or another release than the server takes: `THREAD_NOT_YOURS`, `A2UI_CATALOG_MISMATCH`. */
  stale: 'This page is out of date.',
  /** The sign-in has ended: the status 401 with or without a code, `NO_OWNER`, and `REDIRECTED`, which is a request that was sent on to another address and got no run there, as from the page of a sign-in, on this origin or another. */
  signedOut: 'You are signed out. Sign in to go on.',
  /** `BUDGET_SPENT`. */
  spent: 'No more can be asked for now.',
  /** `TOO_LARGE`, `BODY_TOO_LARGE`, `TOO_COMPLEX`: more than a thread keeps, or a request carries. */
  tooMuch: 'That is more than fits here. Nothing was changed.',
  /** `STATE_UNREADABLE`: what the thread holds is of another release of the application. */
  unreadable: 'What was saved here cannot be read right now.',
  /** `PRESS_REFUSED`: a button that the server does not offer any more. The page has been drawn again, and another tab may have done it. */
  pressRefused: 'The page was out of date. Look at it before you go on.',
  /** `NOT_FINISHED`: an earlier answer never came to its end. What it had said stands there, and a surface that it began to write was taken away. */
  notFinished: 'An earlier answer was not finished. Ask again if you still need it.',
  /** An answer to a question that is not open any more: another tab answered it, or its time is over. The page may show what stood there before that answer, so it has the button. */
  closed: 'This question is not open any more.',
  /** The button that loads the page again. The page never does that by itself. */
  reload: 'Load the page again',
};

/** The sentences of `tellPerson`, and `codes` for a code of your own agent, such as `{ LIST_FULL: 'The list is full.' }`. */
export type PersonWords = typeof WORDS & { codes: Readonly<Record<string, string>> };

type Word = Exclude<keyof typeof WORDS, 'wait'>;
/** The codes of `forma-ag-ui` and `forma-a2ui` that have a sentence of their own. Every other one is `refused` when the agent said no, `failed`, `stopped` when a run ended with it or the page could not read its answer to the end, or `broken` when the server will say the same again. */
const BY_CODE: Readonly<Record<string, Word>> = {
  THREAD_NOT_YOURS: 'stale', A2UI_CATALOG_MISMATCH: 'stale', NO_OWNER: 'signedOut', REDIRECTED: 'signedOut', BUDGET_SPENT: 'spent',
  TOO_LARGE: 'tooMuch', BODY_TOO_LARGE: 'tooMuch', TOO_COMPLEX: 'tooMuch', STATE_UNREADABLE: 'unreadable', PRESS_REFUSED: 'pressRefused', STATE_NOT_KEPT: 'broken', NOT_FINISHED: 'notFinished',
  INTERRUPT_ANSWERED: 'closed', INTERRUPT_NOT_PENDING: 'closed', INTERRUPT_EXPIRED: 'closed',
};
/** What is still true once a tool of the page has run. Every other sentence speaks of the request with the results alone: that nothing was done, or to ask again. */
const AFTER_TOOL: readonly Word[] = ['cut', 'asked', 'signedOut', 'stale', 'spent', 'unreadable'];
/** After these a person can do nothing here but load the page again, or may want to. Not while the agent answers: that would end the answer. And not after a `failed` that no server answered. */
const WITH_BUTTON: readonly Word[] = ['cut', 'stopped', 'failed', 'broken', 'behind', 'missing', 'stale', 'closed'];

/**
 * Gives the `tell` of `conversation`: one sentence in `element` for what became of the last thing, and nothing after
 * `done`, unless that has a code: `NOT_FINISHED`. The sentence goes when the next request goes out. Two go before that,
 * when they are not true any more and still stand there: that there is no network, when the browser says that it is
 * back, and how long to wait, when that time is over. A page that was told `behind` or `missing`, and got no whole
 * answer since, then says that again. A button that would load the page again comes when the network is back. Give it an
 * element with `role="status"`, so that a screen reader says the sentence, and says it once: the same sentence a second
 * time changes nothing in the element. What became of a press or of words is scrolled into view.
 *
 * Each code of the two crates has a sentence, and only what may work the next time says "try again". After a tool of
 * the page has run (`afterTool`) nothing does, and nothing says that nothing was done. A sentence of
 * your own for a code goes first. Whoever is signed out reads that, whatever way the application signs people in: after
 * the status 401, and after a redirect to a page, on this origin or another. The page never loads itself again: a stored
 * script that stays old would do so without end. It offers a button.
 */
export function tellPerson(element: Element, words: Partial<PersonWords> = {}): (outcome: Outcome) => void {
  const all = { ...WORDS, ...words };
  /** Ends the sentence that says how long to wait. */
  let over: ReturnType<typeof setTimeout> | undefined;
  /** What the sentence that stands there waits for, when it was told without a network. One listener, for the last one. */
  let back: (() => void) | undefined;
  /** What a page was told that did not get its thread, its screen or a part of it, until an answer came to its end: it may lack something all the while. */
  let behind: Outcome | undefined;
  const tell = (outcome: Outcome): void => {
    const { kind, code = '', status = 0, result, afterTool } = outcome;
    const lacks = kind === 'behind' || kind === 'missing';
    if (kind === 'done') behind = undefined;
    const theirs = own(all.codes ?? {}, code);
    // The server has understood such a request and will not take it: every 4xx but a wait (408, 409, 429).
    const isRefusal = kind === 'failed' && status >= 400 && status < 500 && ![408, 409, 429].includes(status);
    // Only these two say that nothing of the agent came. After every other failure it may have done what it was asked.
    const hasBegun = kind === 'failed' && result && !/^(?:http|network)$/.test(result.failure?.kind ?? '');
    // Whatever way the application signs people in: its own 401 has no code of the crates, or none at all.
    const found: Word | undefined = status === 401 ? 'signedOut' : own(BY_CODE, code) ?? (kind === 'done' || kind === 'sent' ? undefined : isRefusal ? 'broken' : hasBegun ? 'stopped' : kind === 'failed' && !status && !code && isCutOff() ? 'offline' : kind);
    // All of this is said of the last request. Once the agent has called a tool of the page, that is the one with the
    // results, and the agent had the person's words before it.
    // And a page that did not open, or is not whole, is helped by loading it again, whatever code came with that: but
    // not where the person has to do something else, and not where the same would come again.
    const instead = afterTool ? 'stopped' : lacks ? kind : found;
    const word = found && !AFTER_TOOL.includes(found) && (afterTool || found !== 'tooMuch') ? instead : found;
    // An outcome of `busy` without a result was never sent, and has no such time.
    const seconds = theirs === undefined && !afterTool && code !== 'TOO_MANY_RUNS' && (kind === 'failed' || kind === 'busy') && result?.failure?.retryAfter;
    const sentence = theirs ?? (seconds ? all.wait(seconds) : word && all[word]);
    // No server answered, so most likely there is none to load the page from: what was typed would be gone.
    const wantsButton = theirs === undefined && !seconds && (word !== 'failed' || status > 0) && WITH_BUTTON.includes(word as Word);
    clearTimeout(over);
    if (back) removeEventListener('online', back);
    if (sentence === undefined) return element.replaceChildren();
    const stands = (): boolean => element.firstChild?.nodeValue === sentence;
    const draw = (): void => {
      const hasButton = wantsButton && !isCutOff();
      if (!stands() || (element.childNodes.length > 1) !== hasButton) element.replaceChildren(sentence, ...(hasButton ? [button(all.reload, () => location.reload())] : []));
    };
    draw();
    // Neither is true for long. Each goes only while it is what stands there: another sentence may have come since. What is
    // still true of the page is said in its place.
    const goes = (): void => { if (stands()) if (behind) tell(behind); else element.replaceChildren(); };
    // One second is said as two.
    if (seconds) over = setTimeout(goes, Math.max(2, seconds) * 1000);
    // The network is back: that there is none is over. Every other sentence stays as it is, and a button that waited comes.
    else if (isCutOff()) addEventListener('online', back = () => { if (word === 'offline') goes(); else if (stands()) draw(); }, { once: true });
    // A page that opens and waits stays where it is: nobody has asked for anything yet. Whoever did has no `result`. And
    // so does one that says again that it is behind.
    if (outcome !== behind && (word !== 'waiting' || !result)) show(element);
    if (lacks) behind = outcome;
  };
  return tell;
}

/**
 * Whether the browser says that it has no network. To load the page would then give its error page, and lose what was
 * typed. A browser can say that it has a network when it has none, so nothing but that offer and one sentence rests on it.
 */
const isCutOff = (): boolean => navigator.onLine === false;

function button(textContent: string, press: () => void): HTMLButtonElement {
  return Object.assign(document.createElement('button'), { type: 'button', textContent, onclick: press });
}
/** On a screen that is taller than the window it may stand below what a person has just pressed. */
const show = (element: Element): void => element.scrollIntoView({ block: 'nearest' });

/** Something in a text that can be read, as `seen` of the forms has it: neither space, nor what shows nothing, nor the empty pattern of Braille. */
const READABLE = /[^\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u;
/** When a question has come or changed, it takes no press for this long, in milliseconds: the second click of a double click was meant for what stood there before. */
const SETTLES = 500;

/** How long the forms may take before the person is told that they are on their way, and before they are given up, in milliseconds. */
const SOON = 500;
const PATIENCE = 10_000;
/** How long the forms' own sentence stands on the page empty, in milliseconds. A reader hears what comes into an element that is live already, and may miss what came with it. */
const LIVE = 150;

/**
 * What a question does to the page around it, in one place for both ways of asking. Call `change` before a question is
 * drawn, changed or taken away, and what it gives after that. The question comes into view. The focus goes to `element`
 * from a button of a surface, from nowhere, and from a part of `element` that is gone. It stays in a field, and on
 * everything else of the page. `back` is for the moment the agent is done and asks nothing more: a focus that is still
 * here goes to where the person was. Where that is gone, it stays.
 */
function attend(element: HTMLElement): [change: (isAsked: boolean) => () => void, back: () => void] {
  /** Where the person was before the question. */
  let from: HTMLElement | null | undefined;
  return [
    isAsked => {
      // Before anything goes: whoever pressed a button here, or one on a surface, was sent here by it.
      const at = document.activeElement as HTMLElement | null;
      const isHere = element.contains(at);
      if (isAsked && !isHere) from = at;
      return () => {
        if (isAsked) show(element);
        // Without a question it is where the person was, and the next one may come. An element of SVG takes the focus too.
        if (isHere ? !element.contains(document.activeElement) : isAsked && at?.matches('body, section[data-a2ui-surface] button')) rest(element, { preventScroll: true });
      };
    },
    () => { if (element.contains(document.activeElement)) from?.focus({ preventScroll: true }); },
  ];
}

/** The words of `askYesOrNo`. */
export interface YesOrNoWords {
  /** What stands there when the agent gave no message, or one in which nothing can be read. */
  question: string;
  /** What stands behind the question when its time is over. Only the no is left then. */
  expired: string;
  yes: string;
  no: string;
  /** The name of `element`, where the page gave it none. Without it, the label of the conversation. */
  label: string;
}

/**
 * Draws what the agent stopped to ask into `element`, with two buttons, and sends the answer: `resolved` without a
 * payload for the yes, `cancelled` for the no. For an agent that asks one thing at a time and takes a yes or a no. The
 * question is the agent's and the buttons are the page's, so an agent cannot name what a person presses. It is there
 * at once and needs no file. Every other question needs a form: `askPerson`. Both show the message as it was written.
 *
 * A question takes no press for half a second after it came, and only a no when its time is over. It is scrolled into
 * view and read out. The focus goes to it from a button of a surface, from the question before it, and from nowhere. It
 * stays in a field, and on everything else of the page. When the agent is done and asks nothing more, a focus that is
 * still here goes back to where the person was. Where that is gone, it stays with `element`, so keep that on the page.
 *
 * Give it an element with `role="group"`. One that has no name is named with `label`, or else with the label of the
 * conversation. It gives the way to stop.
 */
export function askYesOrNo(talk: Pick<Conversation, 'client' | 'answer' | 'label'>, element: Element, words: Partial<YesOrNoWords> = {}): () => void {
  const { question = 'The assistant asks for a yes.', expired = 'The time for this question is over.', yes = 'Approve', no = 'Decline', label = talk.label } = words;
  const { store } = talk.client;
  const [change, back] = attend(element as HTMLElement);
  let drawn: string | undefined;
  let ends: ReturnType<typeof setTimeout> | undefined;
  element.setAttribute('aria-live', 'polite');
  // Beside `aria-labelledby` it does nothing: that one names the element.
  if (label && !element.hasAttribute('aria-label')) element.setAttribute('aria-label', label);
  const draw = (): void => {
    const open = selectAnswerable(store).find(({ lost }) => !lost);
    const isOver = open?.expired;
    const now = open && open.id + isOver;
    if (now === drawn) return;
    drawn = now;
    clearTimeout(ends);
    const after = change(!!open);
    if (open) {
      const { id, message = '', expiresAt = '' } = open;
      const came = performance.now();
      const answer = (text: string, status: 'resolved' | 'cancelled'): HTMLButtonElement => button(text, async () => {
        // Its time may have gone by without the timer, as on a computer that slept.
        draw();
        if (drawn !== now || performance.now() - came < SETTLES) return;
        await talk.answer([{ interruptId: id, status }]);
        // Not before the agent is done: it may ask again, and the screen may change under the focus.
        if (!drawn) back();
      });
      element.replaceChildren(READABLE.test(message) ? message : question, ...(isOver ? [` ${expired}`] : [answer(yes, 'resolved')]), answer(no, 'cancelled'));
      // Text that is no date never ends, as in the client. A little later than its end, because a timer may be early.
      const left = Date.parse(expiresAt) - Date.now();
      if (left > 0) ends = setTimeout(draw, left + 50);
    } else element.replaceChildren();
    after();
  };
  draw();
  const stop = store.subscribe(draw);
  return () => {
    clearTimeout(ends);
    stop();
  };
}

/** The words of `askPerson`. Those of the forms themselves are `messages`. */
export interface AskWords {
  /** Stands there while the forms are on their way, when that takes longer than half a second. */
  coming: string;
  /** Stands there when the forms did not come. The question stays open, and nothing is answered. */
  missing: string;
  /** The button beside `missing`, which loads the page again. Not there while the browser says that it has no network. */
  reload: string;
}

/** `label` and `messages` are the name of the forms and their words, in place of those of the conversation. */
export interface AskOptions extends Pick<MountOptions, 'label' | 'messages'> {
  /** What the forms are drawn with. Without it, the first catalog of the conversation that has every component of a form. */
  catalog?: Catalog<ComponentImplementation>;
  words?: Partial<AskWords>;
}

/**
 * Draws what the agent stopped to ask into `element`, whatever it asks: a yes, a detail, several questions at once. The
 * forms are `renderInterrupts` of `@getforma/a2ui/approvals`, in a file of their own, which the page asks for when the
 * first question is open. A page that is never asked loads nothing of them. An agent that asks one thing at a time and
 * takes a yes or a no needs no file: `askYesOrNo`.
 *
 * The forms are drawn with `catalog`, or else with the first catalog of the conversation that has every component of a
 * form, in the words that the conversation was given as `messages`, and in a frame with its label. While the file is on its way for more than half a second, `element` says that the assistant has a question.
 * When it does not come, or no catalog can draw a form, it says that the question cannot be shown, with a button that
 * loads the page again: a browser may keep a failed import, so nothing asks a second time. Without a network the button
 * comes when the network is back. Nothing is answered for the person, the question stays open, and a file that comes
 * late is still used.
 *
 * The question is scrolled into view, and a screen reader says that the assistant waits for an answer. The focus goes
 * to it and back as for `askYesOrNo`. Between two questions the forms keep it where the last one stood. No form takes a
 * press for half a second after it came, and one whose time is over can only be left without an answer.
 *
 * Give it an element with `role="group"` and a label. It gives the way to stop.
 */
export function askPerson(talk: Pick<Conversation, 'client' | 'answer' | 'processor' | 'messages' | 'label'>, element: Element, { words = {}, ...options }: AskOptions = {}): () => void {
  const { coming = 'The assistant has a question.', missing = 'The question cannot be shown right now.', reload = WORDS.reload } = words;
  const { store } = talk.client;
  const [change, back] = attend(element as HTMLElement);
  // On the page before it says something, or a screen reader may miss that. The forms have a sentence of their own.
  const sentence = element.appendChild(document.createElement('div'));
  sentence.setAttribute('role', 'status');
  let asked: readonly PendingInterrupt[] = [];
  /** The forms, once their file is here. */
  let forms: { show(now: readonly PendingInterrupt[]): void; end(): void } | undefined;
  /** What runs while the file is on its way. There from the first question on. */
  let timers: ReturnType<typeof setTimeout>[] | undefined;
  /** Whether the forms show what is asked. A moment after they are here: `LIVE`. */
  let isDrawn = false;
  /** What stands in the place of the forms while something is asked: 1 that they are on their way, 2 that they did not come. `shown` is 3 for that without a network, and so without the button. */
  let says = 0;
  let shown = 0;
  let isOver = false;
  const tell = (now = says): void => {
    says = now;
    const before = shown;
    shown = isDrawn || asked.length === 0 ? 0 : now === 2 && isCutOff() ? 3 : now;
    // The same sentence again would be read out again.
    if (shown === before) return;
    sentence.replaceChildren(...(shown === 0 ? [] : [shown === 1 ? coming : missing]));
    if (shown === 2) sentence.append(button(reload, () => location.reload()));
  };
  const online = (): void => tell();
  const answer = async (entries: ResumeEntry[]): Promise<Outcome['result']> => {
    const { result } = await talk.answer(entries);
    // Not before the agent is done: it may ask again, and the screen may change under the focus.
    if (asked.length === 0) back();
    return result;
  };
  const load = (): void => {
    timers = [setTimeout(tell, SOON, 1), setTimeout(tell, PATIENCE, 2)];
    void import('../approvals/forms.js').finally(() => timers?.forEach(clearTimeout)).then(async ({ openForms }) => {
      if (isOver) return;
      // Throws when no catalog has what a form is made of.
      forms = openForms(KIT, talk.processor.catalogs, element, { label: talk.label, messages: talk.messages, ...options, answer });
      await new Promise(done => setTimeout(done, LIVE));
      if (isOver) return;
      const after = change(asked.length > 0);
      forms.show(asked);
      isDrawn = true;
      tell();
      after();
    }).catch((error: unknown) => {
      // The developer hears why. The person can do nothing here but load the page again.
      globalThis.reportError?.(error);
      tell(2);
    });
  };
  const draw = (): void => {
    const now = selectAnswerable(store);
    // This hears of every event of a run, and the questions are the same ones after most of them.
    if (now.length === asked.length && now.every((each, at) => each === asked[at])) return;
    const after = change(now.length > 0);
    asked = now;
    if (isDrawn) forms?.show(now);
    else if (!timers) load();
    tell();
    after();
  };
  draw();
  const stop = store.subscribe(draw);
  addEventListener('online', online);
  return () => {
    isOver = true;
    timers?.forEach(clearTimeout);
    stop();
    removeEventListener('online', online);
    forms?.end();
    sentence.remove();
  };
}

/** Writes only what is another text: a screen reader may say again what is written again. */
const write = <K extends string>(node: Record<K, string | null>, name: K, text: string): void => { if (node[name] !== text) node[name] = text; };

/** The elements of `showTalk`. Each may be left out. Give what `querySelector` gave. */
export interface TalkParts {
  /**
   * Gets one child for each message that has a text, in order, with the role of whoever said it as its class: an `li` in a list, and a
   * `p` elsewhere. It holds these and nothing else, so send it empty, and without a role: once it has what the page
   * opened with, which is no news, it gets `role="log"`, and a screen reader says what is new from then on.
   */
  said?: Element | null;
  /**
   * Has a sentence while a request is on its way, and not while the page opens: nobody has asked for anything then. With
   * `role="status"` a screen reader says it. When the agent calls a tool of the page the sentence goes while that runs, and
   * comes again with the request that carries the results.
   */
  working?: Element | null;
  /** Its first field for text, an `input` or a `textarea`, and its submit button. Send the button disabled: it works only from this call on. */
  form?: HTMLFormElement | null;
}

/** The words of `showTalk`. They go before those of the conversation's `messages`, where the sentence has the same name. */
export interface TalkWords {
  /** Stands in `working`. */
  working: string;
}

/**
 * Shows what was said and that the agent works, and sends what a person writes, in elements of the page's own. What is
 * said is text and never HTML, and a message without a text has no line. The same words again change nothing, so a
 * screen reader says each once, and a message that grows while it comes changes its one text. What arrives together is
 * shown together, in a microtask after it: a subscriber of your own on the store does not find the lines yet.
 *
 * The words of the person stay in the field until the agent has them, and after that too when they typed on meanwhile.
 * A field without words sends nothing. `tell` of the conversation hears what became of them.
 *
 * It gives the way to stop: what was said stays, the sentence goes, and the button is disabled again, so that no
 * browser sends the form by itself. A page that wants another look than this writes its own.
 */
export function showTalk({ client: { store }, say, opened, messages }: Pick<Conversation, 'client' | 'messages' | 'opened' | 'say'>, { said, working, form }: TalkParts, words?: Partial<TalkWords>): () => void {
  const controls = [...form?.elements ?? []] as HTMLInputElement[];
  const field = controls.find(({ type }) => /text/.test(type));
  const button = controls.find(({ type }) => /submit/.test(type));
  if (process.env.NODE_ENV !== 'production') {
    const missing = Object.entries({ said, working, form }).flatMap(([name, element]) => (element === null ? [`\`${name}\` is no element`] : []));
    if (form && !field) missing.push('`form` has no field for text');
    if (form && !button) missing.push('`form` has no submit button');
    if (missing.length > 0) console.warn(`[forma] showTalk: ${missing.join(', ')}. The page goes without it.`);
  }
  /** What the page asks for while it opens is for itself, and nobody waits for an answer. */
  let isOpen = false;
  const draw = (): void => {
    // What `selectMessages` of `@getforma/ag-ui` gives, without what that keeps for a page that asks more of a message.
    // And without those that have no text, as one in which the agent only calls a tool has none, or an activity.
    const all = said ? store.conversation().filter(({ role, content }) => typeof content === 'string' && content && !/tool|reason/.test(role)) : [];
    all.forEach(({ role, content }, at) => {
      const line = said!.children[at] ?? said!.appendChild(document.createElement(said!.matches('ol,ul') ? 'li' : 'p'));
      write(line, 'className', role);
      write(line.firstChild ?? line, 'textContent', content as string);
    });
    if (working) write(working, 'textContent', isOpen && store.status() === 'running' ? words?.working ?? messages?.working ?? WORKING : '');
    while (said?.children[all.length]) said.children[all.length]?.remove();
  };
  draw();
  // Once for all that comes in one piece. A drawing looks at every line, so one for each event would take the messages times the events.
  let heard = 0;
  const stop = store.subscribe(() => {
    if (!heard++) queueMicrotask(() => { heard = 0; draw(); });
  });
  void opened.then(() => {
    isOpen = true;
    draw();
    // A list that is live already is read out when it is filled with what was said before. So it is none until a little
    // after that, whatever comes meanwhile: a browser may tell of a change a moment after it.
    setTimeout(() => { if (said) said.role ||= 'log'; }, 150);
  });
  const send = async (event: Event): Promise<void> => {
    event.preventDefault();
    const sent = field?.value.trim();
    if (sent && (await say(sent)).kind === 'done' && field?.value.trim() === sent) field.value = '';
  };
  form?.addEventListener('submit', send);
  if (button) button.disabled = false;
  return () => {
    stop();
    form?.removeEventListener('submit', send);
    if (button) button.disabled = true;
    isOpen = false;
    draw();
    // A page that opens only after this changes them no more.
    working = said = null;
  };
}
