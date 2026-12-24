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
      const result = applyPatch(draft.state === undefined ? {} : draft.state, event.delta, draft.limits);
      if (result.applied) draft.state = result.value;
      else draft.warn(`patch-not-applied:STATE_DELTA: ${result.reason}`);
    }
  },
  // The agent computes its changes against the state the request carried. Without one it starts from the empty object.
  start(input, draft) {
    draft.state = input.state;
  },
  // The request's `state` may be any value but null.
  input: state => (state === undefined || state === null ? {} : { state }),
};

/** The run state, from its snapshots and the changes to it. It goes back with the next request. */
export const state = (): EventFamily<State> => STATE;

/** The run state, or `undefined` while neither a request nor an event has given one. */
export const selectState = (store: RunStore): State => store.state(STATE);
