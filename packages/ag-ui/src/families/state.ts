import { countValues } from '../../../shared/json.js';
import type { State } from '../generated/types.js';
import { adopt, applyPatch, type DocumentSizes } from '../json-patch.js';
import { keepWithin } from '../limits.js';
import type { EventFamily, RunStore } from '../store.js';

interface SharedState {
  readonly value: State;
  readonly sizes: DocumentSizes;
}

const STATE: EventFamily<SharedState> = {
  name: 'state',
  types: ['STATE_SNAPSHOT', 'STATE_DELTA'],
  init: () => ({ value: undefined, sizes: new WeakMap() }),
  reduce(event, draft) {
    const { value, sizes } = draft.state;
    // Adopted whatever was skipped before it: that is how a page and an agent that drifted apart agree again.
    if (event.type === 'STATE_SNAPSHOT') {
      // It goes back with every request, and a server takes no larger one. A page that kept it could say nothing more.
      keepWithin(draft.limits, 'maxPatchedValues', countValues(event.snapshot));
      draft.state = { value: adopt(value, event.snapshot), sizes };
    } else if (event.type === 'STATE_DELTA') {
      const result = applyPatch(value === undefined ? {} : value, event.delta, draft.limits, sizes);
      if (result.applied) draft.state = { value: result.value, sizes };
      else draft.warn(`patch-not-applied:STATE_DELTA: ${result.reason}`);
    }
  },
  // The agent computes its changes against the state the request carried. Without one it starts from the empty object.
  start(input, draft) {
    const { value, sizes } = draft.state;
    draft.state = { value: adopt(value, input.state), sizes };
  },
  // The request's `state` may be any value but null.
  input: ({ value }) => (value === undefined || value === null ? {} : { state: value }),
};

/** The run state, from its snapshots and the changes to it. It goes back with the next request. */
export const state = (): EventFamily => STATE;

/**
 * The run state, or `undefined` while neither a request nor an event has given one. Read it, never change it.
 * A change replaces the objects and lists on its way and leaves the others, so what is the same object did not change.
 * A snapshot, or the state of a request, that says the same leaves them all. One that differs replaces them all.
 */
export const selectState = (store: RunStore): State => store.state(STATE).value;
