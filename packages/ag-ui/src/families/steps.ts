import type { Metadata } from '../generated/types.js';
import { checkAllClosed, checkItem } from '../sequence.js';
import type { EventFamily, RunStore } from '../store.js';

/** One step of the current run. It stays open when the stream is cut, because its end never came. */
export interface Step {
  readonly name: string;
  readonly open: boolean;
  readonly metadata?: Metadata;
}

const openNames = (steps: readonly Step[]): string[] => steps.filter(step => step.open).map(step => step.name);

const STEPS: EventFamily<readonly Step[]> = {
  name: 'steps',
  types: ['STEP_STARTED', 'STEP_FINISHED', 'RUN_FINISHED', 'RUN_ERROR'],
  init: () => [],
  check(event, state) {
    const open = openNames(state);
    if (event.type === 'RUN_FINISHED') checkAllClosed(open, 'step');
    else if ('stepName' in event) checkItem(event, `step ${event.stepName}`, open.includes(event.stepName), event.type === 'STEP_STARTED');
  },
  reduce(event, draft) {
    if (event.type === 'STEP_STARTED') {
      const { stepName: name, metadata } = event;
      draft.state = [...draft.state, { name, open: true, ...(metadata && { metadata }) }];
    } else if (event.type === 'STEP_FINISHED' || event.type === 'RUN_ERROR') {
      // The end of a run that failed closes every step.
      const closes = (step: Step) => step.open && (event.type === 'RUN_ERROR' || step.name === event.stepName);
      draft.state = draft.state.map(step => (closes(step) ? { ...step, open: false } : step));
    }
  },
  reset(draft) {
    draft.state = [];
  },
};

/** The phases of a run. */
export const steps = (): EventFamily<readonly Step[]> => STEPS;

/** The steps of the current run, in the order they started. */
export const selectSteps = (store: RunStore): readonly Step[] => store.state(STEPS);
