import { h } from '@getforma/core';
import type { AmountHandlers, AmountProps } from './generated/types';

export function Amount(props: AmountProps) {
  return (
    <div class="amount">
      <label for={props.domId}>{() => props.label}</label>
      <input id={props.domId} type="text" value={() => props.value as number} />
      <output>{() => props.value}</output>
    </div>
  );
}
export const on: AmountHandlers = {
  input({ event, set }) { set('value', parseFloat((event.target as HTMLInputElement).value)); },
};
