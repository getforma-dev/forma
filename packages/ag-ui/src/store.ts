import type { Event as AgUiEvent, EventType, Message, Metadata, RunAgentInput, RunFinishedOutcome } from './generated/types.js';
import type { Limits } from './limits.js';
import { placeMissing } from './messages.js';
import type { SequenceRule } from './sequence.js';

/**
 * Where the last request stands. `finished` is the only status that means the stream ended in `RUN_FINISHED`
 * with no error reported. A run the agent cancelled is finished too: `outcome()` tells it apart.
 */
export type RunStatus = 'idle' | 'running' | 'finished' | 'failed' | 'rejected' | 'truncated' | 'aborted';

export interface RunFailure {
  kind: 'http' | 'network' | 'timeout' | 'limit' | 'malformed' | 'protocol' | 'run-error' | 'internal';
  message: string;
  /** The HTTP status, for `http`. */
  status?: number;
  /**
   * The code the server gave, for `http` and `run-error`. Where it gave none, `REDIRECTED` for a request that was sent
   * on to another address and got no run there: for `http` with a status below 404, as from the page of a sign-in that
   * has ended, or its 401 or 403, and for `network` where no answer came that the page may read, as from a sign-in on
   * another origin. From 404 on it has no code: the agent's route has moved.
   */
  code?: string;
  /**
   * Whole seconds until the server wants to be asked again, for `http`: its `Retry-After`. A date is read by the page's clock, and
   * one that is over is 0. Absent if the server sent none, one that cannot be read, or one of more than 23 days.
   */
  retryAfter?: number;
  /** What the server said beside the message, for `run-error`: the metadata of `RUN_ERROR`. */
  metadata?: Metadata;
  /** The rule the stream broke, for `protocol`. */
  rule?: SequenceRule;
  /** The cap that was passed, for `limit` and `timeout`. */
  limit?: keyof Limits;
}

/** What one client has read, as plain data. Made by `createRunStore`. */
export interface RunStore {
  status(): RunStatus;
  outcome(): RunFinishedOutcome | undefined;
  failure(): RunFailure | undefined;
  /** A code for each thing the reader removed, skipped or did not reduce in the last request. */
  warnings(): string[];
  /** Every message, in arrival order. A message is replaced when it changes, so its identity tells. */
  conversation(): Message[];
  /** The state of one family. Read it through the family's own selector, such as `selectMessages(store)`. */
  state<S>(family: EventFamily<S>): S;
  /** Calls the listener once after each event, and when a run starts and settles. Gives the way to stop. */
  subscribe(listener: () => void): () => void;
}

/** One family of events: what it keeps, the order it asks for, and how it reduces each event. */
export interface EventFamily<S = unknown> {
  /** The key of its state in the store. */
  readonly name: string;
  /** The events it checks and reduces. `'all'` is for a family that looks at every event, whoever reduces it. */
  readonly types: readonly EventType[] | 'all';
  init(): S;
  /**
   * For a family whose code comes to the page later: what it still has to fetch before this event is read, if anything.
   * It is asked with every event of a response, whatever its type. The stream waits for what it gives, and goes on with
   * the event. If that rejects, the run settles as `rejected`.
   */
  load?(event: AgUiEvent): Promise<unknown> | undefined;
  /** Throws `ProtocolViolation` when the event breaks the family's order. Changes nothing. */
  check?(event: AgUiEvent, state: S): void;
  reduce(event: AgUiEvent, draft: Draft<S>): void;
  /**
   * Clears what does not outlive a request, or a run inside one response. A family that also changes when no event comes
   * keeps `notify`, which tells the store's subscribers.
   */
  reset?(draft: Draft<S>, at: 'request' | 'run', notify: () => void): void;
  /** The request, as it was sent, when its first run has started: what the run's changes build on. Comes after `reset`. */
  start?(input: RunAgentInput, draft: Draft<S>): void;
  /** The request failed. Comes before the store's subscribers hear of it. */
  failed?(failure: RunFailure, draft: Draft<S>): void;
  /** Throws when the request, with every offer in it, may not be sent. The run then settles as `rejected`. */
  checkRequest?(input: RunAgentInput, state: S): void;
  /** What this family offers for the next request. */
  input?(state: S): Partial<RunAgentInput>;
}

export interface Draft<S> {
  /** Replace it rather than change it: a reader compares by identity. */
  state: S;
  readonly conversation: Conversation;
  readonly limits: Readonly<Limits>;
  warn(code: string): void;
}

export interface Conversation {
  all(): readonly Message[];
  get(id: string): Message | undefined;
  /** In place of the message with that id, else at the end. */
  put(message: Message): void;
  replace(messages: readonly Message[]): void;
}

export interface Settlement {
  status: RunStatus;
  failure?: RunFailure;
  outcome?: RunFinishedOutcome;
}

/** The client's side of a store: the only way to change one. */
export interface StoreWriter {
  begin(): void;
  /** Resets every family for a run. The first run of a response brings the request that it answers, and with it what the page sent. */
  startRun(input?: RunAgentInput): void;
  /** Lets every family that lists the event reduce it. */
  reduce(event: AgUiEvent): void;
  warn(code: string): void;
  notify(): void;
  settle(settlement: Settlement): void;
  dropListeners(): void;
}

const WRITER = Symbol('writer');
interface WritableStore extends RunStore {
  [WRITER](families: readonly EventFamily[], limits: Readonly<Limits>): StoreWriter;
}

/** Part of an agent's text can reach a warning, so a warning has a length. */
const LONGEST_WARNING = 200;
/** How the state family's warning about a change that did not apply begins. */
const STATE_LOST = 'patch-not-applied:STATE_DELTA';

/** These belong to no family. The client reads the run events, and the two others are the application's. */
const FAMILYLESS: readonly EventType[] = ['RUN_STARTED', 'RUN_FINISHED', 'RUN_ERROR', 'RAW', 'CUSTOM'];

export const lists = (family: EventFamily, type: EventType): boolean => family.types === 'all' || family.types.includes(type);

/** Runs the application's code. An error in it is reported and stops nothing. */
export function safely(call: () => void): void {
  try {
    call();
  } catch (error) {
    globalThis.reportError?.(error);
  }
}

/** Opens a store for the client that writes it. */
export function writeTo(store: RunStore, families: readonly EventFamily[], limits: Readonly<Limits>): StoreWriter {
  const open = (store as Partial<WritableStore>)[WRITER];
  if (!open) throw new TypeError('options.store must come from createRunStore()');
  return open(families, limits);
}

export function createRunStore(): RunStore {
  let current: Settlement = { status: 'idle' };
  let warnings: string[] = [];
  let messages: Message[] = [];
  const states = new Map<string, unknown>();
  const listeners = new Set<() => void>();

  const indexOf = (id: string) => messages.findIndex(message => message.id === id);
  const conversation: Conversation = {
    all: () => messages,
    get: id => messages[indexOf(id)],
    put(message) {
      const index = indexOf(message.id);
      if (index < 0) messages.push(message);
      else messages[index] = message;
    },
    replace(next) {
      messages = [...next];
    },
  };

  const store: WritableStore = {
    status: () => current.status,
    outcome: () => current.outcome,
    failure: () => current.failure,
    warnings: () => [...warnings],
    conversation: () => [...messages],
    state: <S>(family: EventFamily<S>) => (states.has(family.name) ? states.get(family.name) as S : family.init()),
    subscribe(listener) {
      // Its own entry, so that one function subscribed twice is dropped once.
      const entry = () => listener();
      listeners.add(entry);
      return () => void listeners.delete(entry);
    },
    [WRITER](families, limits) {
      const warn = (code: string) => {
        const short = code.slice(0, LONGEST_WARNING);
        if (warnings.includes(short)) return;
        // The first of these goes past the cap: the page has another state than the agent now, and must hear of it.
        const isLost = short.startsWith(STATE_LOST) && !warnings.some(warning => warning.startsWith(STATE_LOST));
        if (warnings.length < limits.maxDiagnostics || isLost) warnings.push(short);
      };
      // A family's state changes only when it returns, so one that throws leaves it as it was.
      const each = (change: (family: EventFamily, draft: Draft<unknown>) => void) => {
        for (const family of families) {
          const draft: Draft<unknown> = { state: store.state(family), conversation, limits, warn };
          change(family, draft);
          states.set(family.name, draft.state);
        }
      };
      const reset = (at: 'request' | 'run') => {
        each((family, draft) => family.reset?.(draft, at, notify));
      };
      const notify = () => {
        // One that left while the others were told, `dispose()` included, is told no more.
        for (const listener of [...listeners]) if (listeners.has(listener)) safely(listener);
      };
      return {
        begin() {
          current = { status: 'running' };
          warnings = [];
          reset('request');
          notify();
        },
        startRun(input) {
          // The request has begun to count, so what the page sent is now part of the conversation.
          if (input) messages = placeMissing(messages, input.messages);
          reset('run');
          if (input) each((family, draft) => family.start?.(input, draft));
        },
        reduce(event) {
          const { type } = event;
          // No type is a part of the word 'all', so a family that lists every event does not count.
          if (!FAMILYLESS.includes(type) && !families.some(family => family.types.includes(type))) warn(`unreduced-event:${type}`);
          each((family, draft) => { if (lists(family, type)) family.reduce(event, draft); });
        },
        warn,
        notify,
        settle(settlement) {
          current = settlement;
          const { failure } = settlement;
          if (failure) each((family, draft) => family.failed?.(failure, draft));
          notify();
        },
        dropListeners: () => listeners.clear(),
      };
    },
  };
  return store;
}
