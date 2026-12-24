import type { Metadata, StepFinishedEvent, StepStartedEvent } from '../generated/types.js';
import { checkAllClosed, checkItem } from '../sequence.js';
import type { EventFamily, RunStore } from '../store.js';

/** One step of the current run. It stays open when the stream is cut, because its end never came. */
export interface Step {
  readonly name: string;
  /** The subagent whose step it is. The agent's own steps have none. */
  readonly subagentRunId?: string;
  readonly open: boolean;
  readonly metadata?: Metadata;
}

/** Whether the event is about this step. Two owners may each have a step of one name open. */
const isOf = (step: Step, event: StepStartedEvent | StepFinishedEvent): boolean =>
  step.name === event.stepName && step.subagentRunId === event.subagentRunId;

const STEPS: EventFamily<readonly Step[]> = {
  name: 'steps',
  types: ['STEP_STARTED', 'STEP_FINISHED', 'RUN_FINISHED', 'RUN_ERROR'],
  init: () => [],
  check(event, state) {
    const open = state.filter(step => step.open);
    if (event.type === 'RUN_FINISHED') checkAllClosed(open.map(step => step.name), 'step');
    else if (event.type === 'STEP_STARTED' || event.type === 'STEP_FINISHED') {
      checkItem(event, `step ${event.stepName}`, open.some(step => isOf(step, event)), event.type === 'STEP_STARTED');
    }
  },
  reduce(event, draft) {
    if (event.type === 'STEP_STARTED') {
      const { stepName: name, subagentRunId, metadata } = event;
      draft.state = [...draft.state, { name, ...(subagentRunId !== undefined && { subagentRunId }), open: true, ...(metadata && { metadata }) }];
    } else if (event.type === 'STEP_FINISHED' || event.type === 'RUN_ERROR') {
      // The end of a run that failed closes every step.
      const closes = (step: Step) => step.open && (event.type === 'RUN_ERROR' || isOf(step, event));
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
