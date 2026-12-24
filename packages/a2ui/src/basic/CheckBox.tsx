import { h } from '@getforma/core';
import type { CheckBoxHandlers, CheckBoxProps } from '../generated/basic-props';

export function CheckBox(props: CheckBoxProps) {
  return (
    <div class="a2ui-checkbox">
      <label>
        <input type="checkbox" checked={() => props.value} aria-invalid={() => props.invalid} aria-describedby={props.domId} />
        <span>{() => props.label}</span>
      </label>
      <div class="a2ui-notes" id={props.domId}>
        <p class="a2ui-error" role="alert">{() => props.error}</p>
        <p class="a2ui-hint">{() => props.hint}</p>
      </div>
    </div>
  );
}
export const on: CheckBoxHandlers = {
  change({ event, set }) { set('value', (event.target as HTMLInputElement).checked); },
};
