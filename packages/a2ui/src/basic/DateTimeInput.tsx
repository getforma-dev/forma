import { h } from '@getforma/core';
import type { DateTimeInputDerive, DateTimeInputHandlers, DateTimeInputProps } from '../generated/basic-props';
import { fromControl, isOutside, limitOf, rangeSentence, toControl } from './date-time-values';
import { notes } from './notes';
import { follow, judge, MENDING, stageOf, TYPING } from './typed-values';

export function DateTimeInput(props: DateTimeInputProps) {
  return (
    <div class="a2ui-date-time-input">
      <label>
        <span class="a2ui-label">{() => props.label}</span>
        <input data-control="" type={() => props.type} value={() => props.shown} min={() => props.earliest} max={() => props.latest} aria-invalid={() => props.wrong} aria-describedby={props.domId} />
      </label>
      {notes(props)}
    </div>
  );
}
/** A value outside of the limits has the browser's own sentence, but while they type it. */
const range = (props: DateTimeInputProps): string =>
  (stageOf(props) !== TYPING && isOutside(props.shown, props.earliest, props.latest, props.type) ? rangeSentence(props.shown, props.earliest, props.latest, props.type) : '');
export const derive: DateTimeInputDerive = {
  ...judge(range),
  // While a person changes one part, the control holds nothing. The view goes on giving what it gave: Firefox empties
  // every part of a control whose `value` attribute is written anew, and the person would type all of them again.
  shown: props => toControl(props.value || ([TYPING, MENDING].includes(stageOf(props)) ? props.form : ''), props.type),
  earliest: props => limitOf(props, 'min', props.type),
  // A browser lets a year have six digits, unless the limit has four.
  latest: props => limitOf(props, 'max', props.type, '23:59') || toControl('9999-12-31', props.type, '23:59'),
};
export const on: DateTimeInputHandlers = {
  input(gesture) {
    const { props, set } = gesture;
    const { value } = gesture.event.target as HTMLInputElement;
    // While a person changes one part, the control holds nothing. The value before says how the next one is written.
    const form = props.value || props.form;
    follow(gesture, () => {
      set('form', form);
      set('value', fromControl(value, props.type, form, [props.min ?? '', props.max ?? '']));
    });
  },
  change: follow,
  focusout: follow,
};
