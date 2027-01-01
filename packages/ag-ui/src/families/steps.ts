import type { Metadata, StepFinishedEvent, StepStartedEvent } from '../generated/types.js';
import { present } from '../json.js';
import { checkItems } from '../sequence.js';
import type { EventFamily, RunStore } from '../store.js';

/** One step of the current run. It stays open when the stream is cut, because its end never came. */
export interface Step {
  readonly name: string;
  /** The subagent whose step it is. The agent's own steps have none. */
  readonly subagentRunId?: string;
  readonly open: boolean;
  /** The run failed before this step had finished. Every step that was open then has it, also one that did not cause the failure. */
  readonly unfinished?: true;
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
    const item = 'stepName' in event ? event : undefined;
    const open = state.filter(step => step.open && (!item || isOf(step, item)));
    checkItems(event, 'step', open.map(step => step.name), 'STEP_STARTED', item?.stepName);
  },
  reduce(event, draft) {
    if (event.type === 'STEP_STARTED') {
      const { stepName: name, subagentRunId, metadata } = event;
      draft.state = [...draft.state, present({ name, subagentRunId, open: true, metadata })];
    } else if (event.type === 'STEP_FINISHED') {
      draft.state = draft.state.map(step => (step.open && isOf(step, event) ? { ...step, open: false } : step));
    } else if (event.type === 'RUN_ERROR') {
      // The end of a run that failed closes every step.
      draft.state = draft.state.map(step => (step.open ? { ...step, open: false, unfinished: true } : step));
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
