import type { State } from '../generated/types.js';
import { applyPatch } from '../json-patch.js';
import type { EventFamily, RunStore } from '../store.js';

const STATE: EventFamily<State> = {
  name: 'state',
  types: ['STATE_SNAPSHOT', 'STATE_DELTA'],
  init: () => undefined,
  reduce(event, draft) {
    if (event.type === 'STATE_SNAPSHOT') draft.state = event.snapshot;
    else if (event.type === 'STATE_DELTA') {
      // A run that was given no state starts from the empty object.
      const result = applyPatch(draft.state === undefined ? {} : draft.state, event.delta, draft.limits);
      if (result.applied) draft.state = result.value;
      else draft.warn(`patch-not-applied:STATE_DELTA: ${result.reason}`);
    }
  },
  // The request's `state` may be any value but null.
  input: state => (state === undefined || state === null ? {} : { state }),
};

/** The run state, from its snapshots and the changes to it. It goes back with the next request. */
export const state = (): EventFamily<State> => STATE;

/** The run state, or `undefined` while no event has given one. */
export const selectState = (store: RunStore): State => store.state(STATE);
