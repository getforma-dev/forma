import { createList, h } from '@getforma/core';
import type { ChoiceHandlers, ChoiceProps } from './generated/types';

export function Choice(props: ChoiceProps) {
  return (
    <fieldset class="desk-choice">
      <legend>{() => props.label}</legend>
      {createList(() => props.options, option => option.value, option => (
        <label><input type="radio" name={props.domId} data-key={() => option.value} checked={() => option.picked} /><span>{() => option.label}</span></label> as HTMLElement
      ))}
    </fieldset>
  );
}
export const on: ChoiceHandlers = {
  change({ key, set }) { if (key !== undefined) set('chosen', key); },
};
