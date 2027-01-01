import { MalformedEventError } from '../enforce.js';
import type { Interrupt, ResumeEntry } from '../generated/types.js';
import type { EventFamily, RunStore } from '../store.js';
import type { RunRequest } from '../transport.js';

/** Something the agent asked for before it goes on. The next request answers it. */
export interface PendingInterrupt extends Interrupt {
  /**
   * Whether its time is over, by this page's clock at the moment it is read. It can then only be cancelled.
   * Once a run has had its answer it is false for good: that answer was in time, and may go out again.
   * No event says when, so a page that draws it sets a timer for `expiresAt`.
   */
  readonly expired: boolean;
  /**
   * The answer went out, and the server left it out, because it does not know the question any more: after a restart, or
   * a day later. It did not count, and nothing can answer this now. Only `selectAnswerable` gives such a one, until the next run.
   */
  readonly lost?: true;
}

/** Text that is no date never expires here. The server judges it too. */
const pending = (interrupt: Interrupt): PendingInterrupt => ({
  ...interrupt,
  get expired() {
    return interrupt.expiresAt !== undefined && Date.parse(interrupt.expiresAt) <= Date.now();
  },
});

/** The first id that is there a second time. */
function repeatedIn(ids: readonly string[]): string | undefined {
  const seen = new Set<string>();
  return ids.find(id => seen.size === seen.add(id).size);
}

function refuse(id: string, why: string): never {
  throw new MalformedEventError(`request/resume: interrupt ${id} ${why}`);
}

interface InterruptsState {
  /**
   * What waits for an answer. Absent while this store cannot know that: before it has read a run, since an earlier page may
   * have left something, and once the server said that another page was faster. Then the server judges, and asks again.
   */
  readonly open?: readonly PendingInterrupt[];
  /** What the run that is open or was cut has the answers to. The same request may go out again. */
  readonly answered?: readonly PendingInterrupt[];
  /** What the answers of the last run were to, when the server left them out. */
  readonly lost?: readonly PendingInterrupt[];
}

/** The server's words for: this thread does not wait for these any more, or never did. */
const NOT_OPEN = ['INTERRUPT_ANSWERED', 'INTERRUPT_NOT_PENDING'];

/** Whether a Forma server says that it left the answers of the request out. It takes all of them or none. */
const leavesAnswersOut = (name: string, value: unknown): boolean =>
  name === 'forma.input.dropped' && ((value as { dropped?: unknown } | null)?.dropped as readonly unknown[] | undefined)?.some?.(each => (each as { kind?: unknown } | null)?.kind === 'resumeEntry') === true;

/** The thread as the server has it, and no run of the agent: nobody goes on without an answer by that. */
const isReplay = ({ forwardedProps }: RunRequest): boolean => (forwardedProps as { forma?: { replay?: unknown } } | undefined)?.forma?.replay !== undefined;

const INTERRUPTS: EventFamily<InterruptsState> = {
  name: 'interrupts',
  types: ['RUN_FINISHED', 'CUSTOM'],
  init: () => ({}),
  check(event) {
    if (event.type !== 'RUN_FINISHED' || event.outcome?.type !== 'interrupt') return;
    // One answer would count for two questions, and the person saw them as two.
    const id = repeatedIn(event.outcome.interrupts.map(interrupt => interrupt.id));
    if (id !== undefined) throw new MalformedEventError(`RUN_FINISHED/outcome/interrupts: two have the id ${id}`);
  },
  checkRequest(request, { open, answered }) {
    if (isReplay(request)) return;
    const { resume: entries = [] } = request;
    const repeated = repeatedIn(entries.map(({ interruptId }) => interruptId));
    if (repeated !== undefined) refuse(repeated, 'has two entries');
    const asked = entries.length > 0 && answered || open || [];
    const left = new Map(asked.map(each => [each.id, each]));
    for (const { interruptId: id, status } of entries) {
      if (open && !left.has(id)) refuse(id, 'is not pending');
      if (left.get(id)?.expired && status !== 'cancelled') refuse(id, 'has expired, so it can only be cancelled');
      left.delete(id);
    }
    for (const id of left.keys()) refuse(id, 'has no entry');
  },
  reduce(event, draft) {
    const { answered, lost } = draft.state;
    if (event.type === 'RUN_FINISHED') draft.state = { open: event.outcome?.type === 'interrupt' ? event.outcome.interrupts.map(pending) : [], ...(lost && { lost }) };
    if (event.type === 'CUSTOM' && answered && leavesAnswersOut(event.name, event.value)) draft.state = { ...draft.state, lost: answered.map(each => ({ ...each, lost: true })) };
  },
  // They wait until a run has started with the answers, not until a request with them is tried.
  reset(draft, at) {
    const { open = [], answered } = draft.state;
    if (at === 'run') draft.state = { open: [], answered: open.length > 0 ? open.map(each => ({ ...each, expired: false })) : answered };
  },
  failed({ kind, code = '' }, draft) {
    if (kind === 'http' && NOT_OPEN.includes(code)) draft.state = {};
  },
};

/** What the last run stopped to ask. While something is pending, a request that does not answer all of it is not sent. */
export const interrupts = (): EventFamily<InterruptsState> => INTERRUPTS;

const NONE: readonly PendingInterrupt[] = [];

/** The interrupts that wait for an answer, in the order the agent gave them. */
export const selectInterrupts = (store: RunStore): readonly PendingInterrupt[] => store.state(INTERRUPTS).open ?? NONE;

/**
 * What a form for the person shows: the interrupts that are pending, and those whose answers went out in a run that broke
 * off, until a run has finished. The same answers may go out again, and other ones are refused by the server. Those
 * whose answers the server left out are there until the next run, as `lost`: nothing can answer them.
 */
export function selectAnswerable(store: RunStore): readonly PendingInterrupt[] {
  const { open = NONE, answered = NONE, lost } = store.state(INTERRUPTS);
  return open.length > 0 ? open : lost ?? (store.status() === 'running' ? open : answered);
}

/**
 * What the request that goes on with the thread carries, beside its ids: the conversation, and one entry for
 * each pending interrupt, resolved with a payload or cancelled.
 */
export const resume = (store: RunStore, entries: readonly ResumeEntry[]): Pick<RunRequest, 'messages' | 'resume'> =>
  ({ messages: store.conversation(), resume: [...entries] });
