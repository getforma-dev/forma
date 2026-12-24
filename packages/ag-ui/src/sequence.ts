import type { Event as AgUiEvent } from './generated/types.js';
import { lists, type EventFamily, type RunStore } from './store.js';

/** The rule of the standard's order that a stream broke. The message of the violation names the item. */
export type SequenceRule =
  | 'first-event' | 'event-after-close' | 'nested-run'
  // A message, a tool call or a step.
  | 'already-open' | 'not-open' | 'open-at-finish'
  // A chunk that opens an item without a field it needs, and one that contradicts its opener.
  | 'incomplete-chunk' | 'conflicting-chunk';

export class ProtocolViolation extends Error {
  constructor(readonly rule: SequenceRule, message: string) {
    super(message);
  }
}

/** Refuses to open an item that is open, and to continue or close one that is not. */
export function checkItem(event: AgUiEvent, item: string, isOpen: boolean, opens: boolean): void {
  if (isOpen === opens) throw new ProtocolViolation(opens ? 'already-open' : 'not-open', `${event.type}: ${item} is ${opens ? 'already' : 'not'} open`);
}

/** Refuses `RUN_FINISHED` while an item is open. */
export function checkAllClosed(open: Iterable<string>, kind: string): void {
  for (const item of open) throw new ProtocolViolation('open-at-finish', `RUN_FINISHED: ${kind} ${item} is still open`);
}

/** Checks the order of one response. A violation changes nothing. */
export interface RunSequence {
  check(event: AgUiEvent): void;
  /** Whether the last run has ended. False before the first one. */
  closed(): boolean;
}

export function createRunSequence(families: readonly EventFamily[], store: RunStore): RunSequence {
  // What closed the last run, 'open' while one is open, or nothing yet.
  let run: 'open' | 'RUN_FINISHED' | 'RUN_ERROR' | undefined;
  return {
    check(event) {
      const { type } = event;
      if (type === 'RUN_STARTED') {
        if (run === 'open') throw new ProtocolViolation('nested-run', 'RUN_STARTED: a run is still open');
      } else if (run === undefined) {
        // A run can fail before it begins.
        if (type !== 'RUN_ERROR') throw new ProtocolViolation('first-event', `${type}: a stream begins with RUN_STARTED or RUN_ERROR`);
      } else if (run !== 'open' && !(run === 'RUN_FINISHED' && type === 'RUN_ERROR')) {
        throw new ProtocolViolation('event-after-close', `${type}: the run was closed by ${run}`);
      }
      for (const family of families) if (lists(family, type)) family.check?.(event, store.state(family));
      if (type === 'RUN_STARTED') run = 'open';
      else if (type === 'RUN_FINISHED' || type === 'RUN_ERROR') run = type;
    },
    closed: () => run !== undefined && run !== 'open',
  };
}
