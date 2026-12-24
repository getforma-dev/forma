import { MalformedEventError } from '../enforce.js';
import type { Interrupt, ResumeEntry } from '../generated/types.js';
import type { EventFamily, RunStore } from '../store.js';
import type { RunRequest } from '../transport.js';

/** Something the agent asked for before it goes on. The next request answers it. */
export interface PendingInterrupt extends Interrupt {
  /**
   * Whether its time is over, by this page's clock at the moment it is read. It can then only be cancelled.
   * No event says when, so a page that draws it sets a timer for `expiresAt`.
   */
  readonly expired: boolean;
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

/** The server's words for: this thread does not wait for these any more, or never did. */
const NOT_OPEN = ['INTERRUPT_ANSWERED', 'INTERRUPT_NOT_PENDING'];

// `undefined` while this store cannot know what is open: before it has read a run, since an earlier page may have left
// something, and once the server said that another page was faster. Then the server judges, and asks again what is open.
const INTERRUPTS: EventFamily<readonly PendingInterrupt[] | undefined> = {
  name: 'interrupts',
  types: ['RUN_FINISHED'],
  init: () => undefined,
  check(event) {
    if (event.type !== 'RUN_FINISHED' || event.outcome?.type !== 'interrupt') return;
    // One answer would count for two questions, and the person saw them as two.
    const id = repeatedIn(event.outcome.interrupts.map(interrupt => interrupt.id));
    if (id !== undefined) throw new MalformedEventError(`RUN_FINISHED/outcome/interrupts: two have the id ${id}`);
  },
  checkRequest({ resume: entries = [] }, open) {
    const repeated = repeatedIn(entries.map(({ interruptId }) => interruptId));
    if (repeated !== undefined) refuse(repeated, 'has two entries');
    if (!open) return;
    const ids = new Set(open.map(({ id }) => id));
    for (const { interruptId } of entries) if (!ids.has(interruptId)) refuse(interruptId, 'is not pending');
    const statuses = new Map(entries.map(({ interruptId, status }) => [interruptId, status]));
    for (const { id, expired } of open) {
      const status = statuses.get(id);
      if (!status) refuse(id, 'has no entry');
      if (expired && status !== 'cancelled') refuse(id, 'has expired, so it can only be cancelled');
    }
  },
  reduce(event, draft) {
    if (event.type === 'RUN_FINISHED' && event.outcome?.type === 'interrupt') draft.state = event.outcome.interrupts.map(pending);
  },
  // They wait until a run has started with the answers, not until a request with them is tried.
  reset(draft, at) {
    if (at === 'run') draft.state = [];
  },
  failed({ kind, code = '' }, draft) {
    if (kind === 'http' && NOT_OPEN.includes(code)) draft.state = undefined;
  },
};

/** What the last run stopped to ask. While something is pending, a request that does not answer all of it is not sent. */
export const interrupts = (): EventFamily<readonly PendingInterrupt[] | undefined> => INTERRUPTS;

const NONE: readonly PendingInterrupt[] = [];

/** The interrupts that wait for an answer, in the order the agent gave them. */
export const selectInterrupts = (store: RunStore): readonly PendingInterrupt[] => store.state(INTERRUPTS) ?? NONE;

/**
 * What the request that goes on with the thread carries, beside its ids: the conversation, and one entry for
 * each pending interrupt, resolved with a payload or cancelled.
 */
export const resume = (store: RunStore, entries: readonly ResumeEntry[]): Pick<RunRequest, 'messages' | 'resume'> =>
  ({ messages: store.conversation(), resume: [...entries] });
