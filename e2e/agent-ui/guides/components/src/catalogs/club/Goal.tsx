// src/catalogs/club/Goal.tsx
import { createShow, h } from '@getforma/core';
import type { GoalDerive, GoalHandlers, GoalProps } from './generated/types';

export function Goal(props: GoalProps) {
  return (
    <div class="goal">
      <strong>{() => props.label}</strong>
      <svg class="goal-bar" viewBox="0 0 100 4" aria-hidden="true">
        <rect width={() => props.filled} height="4" />
      </svg>
      <p>{() => props.raised} of {() => props.target} {() => props.unit}</p>
      {createShow(() => props.give, () => (
        <p class="goal-give">
          <input type="number" min="1" step={() => props.step} value={() => props.amount as number} aria-label="Gift" data-control />
          <button type="button">Give</button>
        </p> as HTMLElement
      ))}
      {props.note}
    </div>
  );
}
export const derive: GoalDerive = {
  filled: ({ raised = 0, target }) => Math.min(100, (100 * raised) / target),
};
export const on: GoalHandlers = {
  input({ event, set }) { set('amount', (event.target as HTMLInputElement).valueAsNumber); },
  click({ event, raise }) { if ((event.target as Element).closest('button')) raise('give', 'once'); },
};
