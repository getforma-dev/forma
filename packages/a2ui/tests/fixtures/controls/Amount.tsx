import { createShow, h } from '@getforma/core';
import type { AmountDerive, AmountHandlers, AmountProps } from './generated/types';

export function Amount(props: AmountProps) {
  return (
    <div class="amount">
      <label for={props.domId}>{() => props.label}</label>
      <input id={props.domId} type="text" value={() => props.value as number} />
      <output>{() => props.value}</output>
      {createShow(() => props.given, () => <button type="button" data-key="clear">Clear</button> as HTMLElement)}
    </div>
  );
}
export const derive: AmountDerive = { given: ({ value }) => value !== undefined };
export const on: AmountHandlers = {
  input({ event, set }) { set('value', parseFloat((event.target as HTMLInputElement).value)); },
  keydown({ event, set }) { if ((event as KeyboardEvent).key === 'Enter') set('value', NaN); },
  click({ key, set }) { if (key === 'clear') set('value', NaN); },
};
