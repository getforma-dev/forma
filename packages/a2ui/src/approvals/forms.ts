// What an agent stopped to ask, as forms that a person answers. Each is a surface that this file writes, in a processor
// that no message of the agent reaches: the question is the agent's, and the buttons and every other word are ours.
import type { PendingInterrupt, ResumeEntry, RunResult } from '@getforma/ag-ui';
import { createEffect, createRoot, createUnownedRoot, untrack } from '@getforma/core';
import type { Catalog } from '../engine/catalog.js';
import { isPrototypeKey, jsonEquals, type Json } from '../engine/json.js';
import { MAX_ROWS, MAX_SURFACES } from '../engine/limits.js';
import { MessageProcessor } from '../engine/processor.js';
import type { UserAction } from '../generated/types.js';
import { byChance } from '../renderer/context.js';
import { ID } from '../renderer/element.js';
import { rest } from '../renderer/focus.js';
import { lateFile } from '../renderer/late-file.js';
import { questionWords, sayWords, type MessageKey } from '../renderer/messages.js';
import { mountSurface, type SurfaceView } from '../renderer/mount.js';
import { QUESTIONS } from '../renderer/status.js';
import type { ComponentImplementation, MountOptions } from '../renderer/types.js';
import type { Form, Page } from './response-schema.js';

export interface InterruptOptions extends Pick<MountOptions, 'label' | 'messages'> {
  /** What the forms are drawn with: the Basic Catalog, or one with parts of your own in it. */
  catalog: Catalog<ComponentImplementation>;
  /** Sends the answers to all questions: `client.run` with `resume(client.store, entries)`. Gives what came of the run, or nothing when none was started. */
  answer(entries: ResumeEntry[]): Promise<RunResult | undefined>;
}

/** What a person can press in a form. */
type Press = 'approve' | 'send' | 'decline' | 'proceed' | 'change';

interface Question {
  /** Its surface. */
  readonly id: string;
  /** More than one only when there are too many to show, and then they can only be declined. */
  readonly interrupts: readonly PendingInterrupt[];
  /** What the agent says: its message, or else its reason. */
  readonly said: string | undefined;
  readonly form: Form | undefined;
  /** Whether there are words that a person could agree to. A reason is a code, such as "tool_call", and does not count. */
  readonly isAsked: boolean;
  isOver?: boolean;
  /** Whether what is wrong with the entries is shown. */
  isTried?: boolean;
  /** Its answer, which goes out when every question has one. */
  given?: { readonly press: Press; readonly entries: readonly ResumeEntry[] } | undefined;
  view?: SurfaceView | undefined;
}

/** When a form has come or changed, none takes a press for this long, in milliseconds: the second click of a double click was meant for what stood there before. */
const SETTLES = 500;
/** So long after the start of a run it has the answer, in milliseconds, unless its server said otherwise. */
const HEARD = 200;
/** The longest time that a timer can wait. */
const LONGEST = 2 ** 31 - 1;
/** The server's words for: another page was faster. */
const ELSEWHERE = /^INTERRUPT_(?:ANSWERED|NOT_PENDING)$/;

/** Of a longer text only the start is compared. */
const MAX_SEEN = 1_000;

/**
 * What a person can tell two texts apart by: without what shows nothing, and without the ways to write one letter. The
 * empty pattern of Braille is a sign to Unicode. Letters of two scripts that look alike, as the Latin and the Cyrillic a,
 * are still two. Of a longer text only the start counts: to normalize a run of marks takes the square of its length, and a
 * message may have a million of them.
 */
export const seen = (text: string): string => text.slice(0, MAX_SEEN).normalize('NFKC').toLowerCase().replace(/[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu, '');

/**
 * `formOf` of response-schema.ts: what makes a form of a schema. A plain yes or no needs none of it, so a page loads it
 * with the first question that has a schema. Without it a schema has no form, as one that is outside of the subset.
 */
const [formReader, loadFormReader] = /* @__PURE__ */ lateFile(() => import('./response-schema').then(file => file.formOf));
export { loadFormReader };

const at = (path: string): { '@path': string } => ({ '@path': path });
const isNamed = (text: string | undefined): boolean => text !== undefined && seen(text) !== '';

/**
 * Draws what the agent asks at the end of `host`, one form for each question, and one sentence above them that says how
 * it stands. Give it `mirror(client.store, selectAnswerable)`. The answers go to `answer` together, when a person has
 * answered the last one. A form leaves when a run has its answer, and stands again as it was when that run breaks off.
 * Gives the function that takes all of it away, which also happens when the root or effect it was called in ends.
 */
export function renderInterrupts(questions: () => readonly PendingInterrupt[], host: Element, { catalog, answer, label, messages }: InterruptOptions): () => void {
  const name = label ?? questionWords('label', messages).text;
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog] });
  const element = document.createElement('div');
  element.className = QUESTIONS;
  const sentence = document.createElement('p');
  sentence.className = 'a2ui-questions-text';
  sentence.setAttribute('role', 'status');

  /** What the DOM ids of the forms start with: by chance, because a page may hold the questions of two agents. */
  const idPrefix = `forma-${byChance()}`;
  let asked: readonly PendingInterrupt[] = [];
  let shown: Question[] = [];
  let count = 0;
  let isSending = false;
  let isReady = false;
  let isGone = false;
  let settles: ReturnType<typeof setTimeout> | undefined;
  let ends: ReturnType<typeof setTimeout> | undefined;

  let told: MessageKey | undefined;
  const tell = (key: MessageKey | undefined): void => {
    // A reader would say the same sentence again.
    if (key === told) return;
    told = key;
    if (key) sayWords(sentence, questionWords(key, messages, { label: name }));
    else sentence.replaceChildren();
  };
  const words: Page['say'] = (key, values) => questionWords(key, messages, values).text;
  const write = ({ id }: Question, path: string, value: Json): void => processor.surface(id)?.dataModel.set(path, value);

  /** The form as it stands now. */
  const componentsOf = ({ said, form, isAsked, interrupts, isOver, given }: Question): object[] => {
    const texts = [...(said === undefined ? [] : [said]), ...(isAsked ? [] : [words('failed')]), ...(form?.notes ?? [])];
    const inputs: { readonly id: string }[] = [];
    let presses: Press[] = ['decline'];
    // What was asked stands there, and nothing that would say yes or no to it.
    if (interrupts[0]?.lost) presses = [];
    else if (given) {
      texts.push(words('kept', { answer: words(given.press) }));
      presses = ['change'];
    } else if (isOver) {
      texts.push(words('expired'));
      presses = ['proceed'];
    } else if (isAsked) {
      if (!form && interrupts[0]?.responseSchema) texts.push(words('unseen'));
      presses = [form?.fields.length ? 'send' : 'approve', 'decline'];
      form?.fields.forEach(({ description, control }, index) => {
        inputs.push({ id: `field${index}`, ...control, value: at(`/entered/${index}`), '@checks': [{ condition: at(`/checked/${index}`) }], ...(description && { '@accessibility': { description } }) } as { id: string });
        if (description) inputs.push({ id: `about${index}`, ...{ component: 'Text', variant: 'caption', text: description } });
      });
    }
    const lines = texts.map((text, index) => ({ id: `text${index}`, component: 'Text', text }));
    return [
      { id: 'root', component: 'Column', children: [...lines, ...inputs, ...presses.slice(0, 1).map(() => ({ id: 'buttons' }))].map(({ id }) => id) }, ...lines, ...inputs,
      { id: 'buttons', component: 'Row', children: presses },
      ...presses.flatMap(press => [
        { id: press, component: 'Button', child: `${press}_text`, action: { event: { name: press } }, '@checks': [{ condition: at('/isOpen') }] },
        { id: `${press}_text`, component: 'Text', text: words(press) },
      ]),
    ];
  };
  /**
   * Keeps the answer to a question, or takes it back, and draws the form for that. Another button then stands under the
   * pointer, in this form or in one below that moved, so no form takes the second click of a double click.
   */
  const keep = (question: Question, given?: Question['given']): void => {
    question.given = given;
    processor.processMessages({ version: '1.0', updateComponents: { surfaceId: question.id, components: componentsOf(question) } });
    arm();
  };

  /**
   * Takes no press until the forms have stood for a moment, and none while an answer is on its way. Only the second looks
   * like it: buttons that go grey for a moment at each press are a flicker, and say to a reader that they do nothing.
   */
  const arm = (): void => {
    clearTimeout(settles);
    isReady = false;
    shown.forEach(question => write(question, '/isOpen', !isSending));
    if (!isSending) settles = setTimeout(() => { isReady = true; }, SETTLES);
  };

  /** Ends the questions whose time is over, and says whether there was one. An answer on its way may be in time: that is known once its run began, or failed to. */
  const expire = (): boolean => {
    clearTimeout(ends);
    if (isSending) return false;
    const now = Date.now();
    const open = untrack(questions);
    const late = new Set(open.filter(({ expired }) => expired).map(({ id }) => id));
    const over = shown.filter(({ isOver, interrupts }) => !isOver && interrupts.some(({ id }) => late.has(id)));
    for (const question of over) {
      question.isOver = true;
      keep(question);
    }
    // Text that is no date never ends, as in the client, and a time that is over and did not count needs no timer.
    const next = Math.min(...open.map(({ expiresAt = '' }) => Date.parse(expiresAt)).filter(end => end > now));
    if (next < Infinity) ends = setTimeout(expire, Math.min(next - Date.now(), LONGEST));
    return over.length > 0;
  };

  /** What was entered, if it fits the schema. If not, each input says what is wrong with it, and `wrong` is the first one. */
  const check = (question: Question): { readonly payload: Record<string, Json>; readonly wrong: number } => {
    const { fields = [] } = question.form ?? {};
    const entered = processor.surface(question.id)?.dataModel;
    const read = fields.map((field, index) => field.read(entered?.get(`/entered/${index}`)));
    read.forEach(({ problem }, index) => write(question, `/checked/${index}`, problem === undefined ? true : { valid: false, message: problem }));
    return {
      payload: Object.fromEntries(fields.flatMap(({ name }, index) => (read[index]?.value === undefined ? [] : [[name, read[index].value]]))),
      wrong: read.findIndex(({ problem }) => problem !== undefined),
    };
  };
  /** The answer to a question, or undefined when an input is not right. The person is then taken to it. */
  const entriesOf = (question: Question): ResumeEntry[] | undefined => {
    const { form, interrupts, view } = question;
    question.isTried = true;
    const { payload, wrong } = check(question);
    // A field that nobody has touched is not marked as wrong before it hears that its value counts. A browser says that with `change`.
    const inputOf = (index: number): HTMLElement | null | undefined => view?.element.querySelector<HTMLElement>(`[${ID}=field${index}] :is(input, textarea)`);
    form?.fields.forEach(({ control }, index) => {
      // A choice is marked by itself, and would take this for a choice.
      if (!control.options) inputOf(index)?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // Half a date is no value, so only the browser knows of it. It says so, in the language of the person.
    const half = view?.element.querySelector<HTMLInputElement>('input:invalid');
    if (half) half.reportValidity();
    else if (wrong >= 0) inputOf(wrong)?.focus();
    if (half || wrong >= 0) return undefined;
    // Without a form there is no payload: the person agreed to the message, and nothing claims to fit the schema.
    return interrupts.map(({ id }) => ({ interruptId: id, status: 'resolved', ...(form && { payload }) }));
  };

  const send = async (last: Question): Promise<void> => {
    isSending = true;
    arm();
    tell('sending');
    const entries = shown.flatMap(({ given, interrupts }) => given?.entries ?? interrupts.map(cancelled));
    let result: RunResult | undefined;
    try {
      result = await answer(entries);
    } catch (error) {
      globalThis.reportError?.(error);
    }
    if (isGone) return;
    isSending = false;
    const isDone = result?.status === 'finished';
    const { code = '' } = result?.failure ?? {};
    // The run may have asked something else since, and that is not to be written over.
    for (const question of shown) if (isDone || question === last) keep(question);
    const isLate = expire() || code === 'INTERRUPT_EXPIRED';
    const open = untrack(questions);
    if (open.length > 0) tell(isDone || open[0]?.lost ? waits(open) : isLate ? 'expired' : 'unsent');
    else tell(isDone ? 'sent' : ELSEWHERE.test(code) ? 'answered' : undefined);
    arm();
  };

  // Such as a catalog without a component that a form needs. It is the application's, so the agent hears nothing of it.
  processor.onReport(({ level, message }) => { if (level === 'error') globalThis.reportError?.(new Error(message)); });
  processor.onAction(({ surfaceId, name: pressed }: UserAction) => {
    const question = shown.find(({ id }) => id === surfaceId);
    // The time may have gone by without the timer, as on a computer that slept.
    if (!question || !isReady || expire()) return;
    const press = pressed as Press;
    if (press === 'change') return keep(question);
    const entries = press === 'approve' || press === 'send' ? entriesOf(question) : question.interrupts.map(cancelled);
    if (!entries) return;
    if (shown.some(other => other !== question && !other.given && !other.isOver)) return keep(question, { press, entries });
    question.given = { press, entries };
    void send(question);
  });

  /** Makes the questions anew. Nothing of an earlier one is kept, however alike it looks. */
  const ask = (now: readonly PendingInterrupt[]): void => {
    for (const { id } of shown) processor.processMessages({ version: '1.0', deleteSurface: { surfaceId: id } });
    asked = timeless(now);
    let inputs = 0;
    shown = (now.length > MAX_SURFACES ? [now] : now.map(each => [each])).map((interrupts): Question => {
      const [first, second] = interrupts;
      const one = second ? undefined : first;
      let form = one?.responseSchema === undefined ? undefined : formReader()?.(one.responseSchema, { say: words, seen, isPrototypeKey });
      // Each form is small, and 32 of them need not be. One that finds no room is what any schema is that has no form.
      const all = inputs + (form?.fields.flatMap(({ control }) => control.options ?? 0).length ?? 0);
      if (all > MAX_ROWS) form = undefined;
      else inputs = all;
      return { id: `question-${(count += 1)}`, interrupts, said: [one?.message, one?.reason].find(isNamed), form, isAsked: isNamed(one?.message) || form?.isNamed === true };
    });
    for (const question of shown) {
      const { id, form } = question;
      const fields = form?.fields ?? [];
      processor.processMessages({ version: '1.0', createSurface: {
        surfaceId: id, catalogId: catalog.id, components: componentsOf(question),
        dataModel: { isOpen: true, entered: fields.map(({ start }) => start), checked: fields.map(() => true) },
      } });
      processor.surface(id)?.dataModel.subscribe('/entered', () => { if (question.isTried) check(question); });
    }
  };

  /** Shows what the store says is open now. */
  const follow = (now: readonly PendingInterrupt[]): void => {
    const isThere = element.contains((element.getRootNode() as Document | ShadowRoot).activeElement);
    if (now.length === 0) {
      for (const question of shown) {
        question.view?.dispose();
        question.view = undefined;
      }
      clearTimeout(settles);
      // The run has begun, and a server that left the answer out says so with its next words.
      if (isSending) settles = setTimeout(tell, HEARD, 'sent');
      else tell(undefined);
    } else if (!jsonEquals(timeless(now), asked)) ask(now);
    // Where the form stood that the person was in, and never on a button of the next one.
    if (isThere && !element.contains((element.getRootNode() as Document | ShadowRoot).activeElement)) rest(sentence);
    if (now.length === 0) return;
    shown.forEach((question, index) => {
      const surface = processor.surface(question.id);
      if (surface) question.view ??= createUnownedRoot(() => mountSurface(surface, element, {
        ...(messages && { messages }), label: questionWords('question', messages, { label: name, number: index + 1, all: shown.length }).text, idPrefix: `${idPrefix}-${question.id}`,
      }));
    });
    expire();
    tell(waits(now));
    arm();
  };

  return createRoot(end => {
    element.append(sentence);
    host.append(element);
    createEffect(() => {
      const now = questions();
      // Questions stand there together, so none does before all can. Meanwhile the page is as it was: the agent took
      // its time, and this is one request more, for the first schema of the page.
      if (now.some(({ responseSchema }) => responseSchema !== undefined) && loadFormReader()) return;
      untrack(() => follow(now));
    });
    createEffect(() => () => {
      isGone = true;
      clearTimeout(settles);
      clearTimeout(ends);
      processor.dispose();
      element.remove();
    });
    return end;
  });
}

/** To tell whether two are the same question. Whether its time counts changes with the clock, and when a run has its answer. */
const timeless = (interrupts: readonly PendingInterrupt[]): PendingInterrupt[] => interrupts.map(each => ({ ...each, expired: false }));
/** How it stands with what is open. The server takes all answers of a request or none, so they are lost together. */
const waits = ([first]: readonly PendingInterrupt[]): MessageKey => (first?.lost ? 'lost' : 'asked');
const cancelled = ({ id }: PendingInterrupt): ResumeEntry => ({ interruptId: id, status: 'cancelled' });
