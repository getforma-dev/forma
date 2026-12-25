// What the inspector keeps of a page's runs. Everything from outside is kept as JSON text, made when it was seen: a text
// holds on to no surface and no run, it cannot change afterwards, and its length is what the caps count.
import type { ReportCode } from '../engine/errors.js';
import { isObject } from '../engine/json.js';
import type { Action } from './engine.js';
import type { Drawn } from './meter.js';

/** Events that are kept, which is as many as `@getforma/ag-ui` takes in one response. */
export const MAX_EVENTS = 10_000;
/** Messages and other steps that are kept. What is older is folded into the state that the rest starts from. */
export const MAX_STEPS = 10_000;
/** Characters of the events, and of the steps. */
export const MAX_CHARACTERS = 32_000_000;
export const MAX_RUNS = 200;
export const MAX_REPORTS = 1_000;
/** Names that the page gave to surfaces. */
const MAX_LABELS = 1_000;

/** What everything that is kept has: a number that grows, and the milliseconds since the inspector was mounted. */
interface Numbered { readonly seq: number; readonly at: number }

export interface LoggedRun extends Numbered {
  id?: string;
  /** As `RunResult.status`, `open`, or `refused` when another run was open on the client. */
  status: string;
  /** When it ended. */
  ended?: number;
  failure?: Readonly<Record<string, unknown>>;
  warnings: readonly string[];
  /** The request as it was sent. */
  text?: string;
  bytes: number;
  /** Events that came, whether they are still kept or not. */
  events: number;
}

export interface LoggedEvent extends Numbered {
  readonly run: number;
  readonly type: string;
  readonly text: string;
}

/** One message, or something else that changes a surface. */
export interface LoggedStep extends Numbered {
  /** Steps of one number were drawn at once. */
  readonly call: number;
  readonly by: 'agent' | 'person' | 'page';
  /** The event that carried it. */
  readonly event?: number;
  /** The message. Absent for the end of a run, and for a message that is no JSON. */
  text?: string;
  readonly end?: 'complete' | 'settle';
  /** For `end`, the one surface it is about. For what a person changed, where: the text says it too. */
  readonly surfaceId?: string;
  readonly path?: string;
  /** The surface that the message names. */
  about?: string;
  /** The page refused the message, so it changed nothing. */
  refused?: boolean;
  /** On the last step of a call: what that call did to the page. */
  drawn?: Drawn;
}

export interface LoggedReport extends Numbered {
  /** The step during which it came. For what came while the page drew, the one that it was most likely drawn for. */
  readonly step?: number;
  readonly code: ReportCode;
  readonly level: 'error' | 'warning';
  readonly origin: string;
  readonly message: string;
  readonly surfaceId: string;
  readonly path?: string;
  readonly componentId?: string;
  /** What was thrown, as text: an error holds on to whatever the functions on its stack could see. */
  readonly detail?: string;
}

/** The last items of a list, by number and by length. */
export class Kept<T extends { readonly seq: number; readonly text?: string }> {
  items: T[] = [];
  /** How many were let go of. */
  dropped = 0;
  #characters = 0;
  readonly #most: number;
  readonly #letGo: ((items: readonly T[]) => void) | undefined;

  constructor(most: number, letGo?: (items: readonly T[]) => void) {
    this.#most = most;
    this.#letGo = letGo;
  }

  add(item: T): T {
    this.items.push(item);
    this.#characters += item.text?.length ?? 0;
    // A tenth more than may be kept, so that a full list is not moved for each item.
    if (this.items.length > this.#most * 1.1 || this.#characters > MAX_CHARACTERS) this.#trim();
    return item;
  }

  /** In place of the last item's text. */
  rewrite(item: T, text: string): void {
    this.#characters += text.length - (item.text?.length ?? 0);
    (item as { text?: string }).text = text;
  }

  /** The item of a number, by halves: the numbers only grow. */
  find(seq: number | undefined): T | undefined {
    if (seq === undefined) return undefined;
    let [low, high] = [0, this.items.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.items[middle] as T).seq < seq) low = middle + 1;
      else high = middle;
    }
    return this.items[low]?.seq === seq ? this.items[low] : undefined;
  }

  #trim(): void {
    let count = Math.max(0, this.items.length - this.#most);
    for (let index = 0; index < count; index += 1) this.#characters -= this.items[index]?.text?.length ?? 0;
    // The newest stays, however long it is.
    while (this.#characters > MAX_CHARACTERS * 0.9 && count < this.items.length - 1) {
      this.#characters -= this.items[count]?.text?.length ?? 0;
      count += 1;
    }
    this.dropped += count;
    const gone = this.items.slice(0, count);
    // A new list, and never a shorter one: the rows of a tab read the old one until it is drawn again.
    this.items = this.items.slice(count);
    this.#letGo?.(gone);
  }
}

/** JSON as text, or undefined for what is none: a list inside itself, a getter that throws. */
export function textOf(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/** What a message asks for: the first of its members that is an object. */
export const bodyOf = (message: unknown): Record<string, unknown> | undefined => (isObject(message) ? Object.values(message).find(isObject) : undefined);

export const valueOf = (text: string | undefined): unknown => (text === undefined ? undefined : JSON.parse(text));

export const actionOf = ({ text, end, surfaceId, refused }: LoggedStep): Action => ({
  ...(text !== undefined && { message: valueOf(text) }), ...(end && { end }), ...(surfaceId !== undefined && { surfaceId }), ...(refused && { refused }),
});

export class Log {
  /** The page's clock when the log began. */
  readonly startedAt = Date.now();
  readonly #from = performance.now();
  readonly runs = new Kept<LoggedRun>(MAX_RUNS);
  readonly events = new Kept<LoggedEvent>(MAX_EVENTS);
  readonly steps: Kept<LoggedStep>;
  readonly reports = new Kept<LoggedReport>(MAX_REPORTS);
  /** What brings an empty page to the state in which the first kept step found it. */
  before: readonly Action[] = [];
  /** What each frame was called, by surface, the latest at the end. */
  readonly labels = new Map<string, string>();
  /** Called after each change. */
  changed: () => void = () => {};
  #seq = 0;

  /** `fold` gives what stands for `before` and the actions after it. */
  constructor(fold: (actions: readonly Action[]) => readonly Action[]) {
    this.steps = new Kept(MAX_STEPS, gone => { this.before = fold([...this.before, ...gone.map(actionOf)]); });
  }

  name(surfaceId: string, label: string): void {
    this.labels.delete(surfaceId);
    this.labels.set(surfaceId, label);
    const [oldest] = this.labels.keys();
    if (oldest !== undefined && this.labels.size > MAX_LABELS) this.labels.delete(oldest);
  }

  /**
   * What belongs to a run: all that happened from its start to the start of the next one. So the end that a page gives a
   * run, and what a person does after it, are that run's. Without a run, everything does.
   */
  isOf(run: LoggedRun | undefined): (item: { readonly seq: number }) => boolean {
    if (run === undefined) return () => true;
    const next = this.runs.items.find(({ seq, status }) => seq > run.seq && status !== 'refused')?.seq ?? Infinity;
    return ({ seq }) => seq >= run.seq && seq < next;
  }

  /** The number and the time of something that happens now. */
  stamp(): { seq: number; at: number } {
    this.#seq += 1;
    return { seq: this.#seq, at: performance.now() - this.#from };
  }
}
