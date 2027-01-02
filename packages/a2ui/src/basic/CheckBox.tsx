import { h } from '@getforma/core';
import type { CheckBoxDerive, CheckBoxHandlers, CheckBoxProps } from '../generated/basic-props';
import { notes } from './notes';
import { chosen, judged, visited } from './typed-values';

export function CheckBox(props: CheckBoxProps) {
  return (
    <div class="a2ui-checkbox">
      <label>
        <input type="checkbox" data-control="" checked={() => props.value} aria-invalid={() => props.wrong} aria-describedby={props.domId} />
        <span>{() => props.label}</span>
      </label>
      {notes(props)}
    </div>
  );
}
export const derive: CheckBoxDerive = judged;
export const on: CheckBoxHandlers = {
  ...visited,
  change(gesture) {
    chosen(gesture, () => gesture.set('value', (gesture.event.target as HTMLInputElement).checked));
  },
};
