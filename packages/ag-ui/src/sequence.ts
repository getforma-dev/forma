import { ReaderError } from './failure.js';
import type { Event as AgUiEvent, EventType } from './generated/types.js';
import { lists, type EventFamily, type RunStore } from './store.js';

/** The rule of the standard's order that a stream broke. The message of the violation names the item. */
export type SequenceRule =
  | 'first-event' | 'event-after-close' | 'nested-run'
  // A message, a tool call or a step.
  | 'already-open' | 'not-open' | 'open-at-finish'
  // A chunk that opens an item without a field it needs, and one that contradicts its opener.
  | 'incomplete-chunk' | 'conflicting-chunk';

export class ProtocolViolation extends ReaderError {
  constructor(readonly rule: SequenceRule, message: string) {
    super({ kind: 'protocol', message, rule });
  }
}

/**
 * Holds one kind of item to the order. An event of the type `opener` needs `item` closed, any other event about an item
 * needs it open, and `RUN_FINISHED` needs all of them closed.
 */
export function checkItems(event: AgUiEvent, kind: string, open: readonly string[], opener: EventType, item: string | undefined): void {
  const { type } = event;
  if (type === 'RUN_FINISHED') {
    if (open.length > 0) throw new ProtocolViolation('open-at-finish', `${type}: ${kind} ${open[0]} is still open`);
  } else if (item !== undefined && open.includes(item) === (type === opener)) {
    throw new ProtocolViolation(type === opener ? 'already-open' : 'not-open', `${type}: ${kind} ${item} is ${type === opener ? 'already' : 'not'} open`);
  }
}

/** Gives the check of one response's order, to be called with each event. A violation changes nothing. */
export function createRunSequence(families: readonly EventFamily[], store: RunStore): (event: AgUiEvent) => void {
  /** The last event that opened or closed a run. */
  let last: 'RUN_STARTED' | 'RUN_FINISHED' | 'RUN_ERROR' | undefined;
  return event => {
    const { type } = event;
    if (type === 'RUN_STARTED') {
      if (last === type) throw new ProtocolViolation('nested-run', `${type}: a run is still open`);
    } else if (!last) {
      // A run can fail before it begins.
      if (type !== 'RUN_ERROR') throw new ProtocolViolation('first-event', `${type}: no run is open`);
    } else if (last !== 'RUN_STARTED' && !(last === 'RUN_FINISHED' && type === 'RUN_ERROR')) {
      throw new ProtocolViolation('event-after-close', `${type}: the run was closed by ${last}`);
    }
    for (const family of families) if (lists(family, type)) family.check?.(event, store.state(family));
    if (type === 'RUN_STARTED' || type === 'RUN_FINISHED' || type === 'RUN_ERROR') last = type;
  };
}
