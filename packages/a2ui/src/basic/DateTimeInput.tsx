import { h } from '@getforma/core';
import type { DateTimeInputDerive, DateTimeInputHandlers, DateTimeInputProps } from '../generated/basic-props';
import { fromControl, isOutside, rangeSentence, toControl } from './date-time-values';
import { follow, judged } from './typed-values';

export function DateTimeInput(props: DateTimeInputProps) {
  return (
    <div class="a2ui-date-time-input">
      <label>
        <span class="a2ui-label">{() => props.label}</span>
        <input type={() => props.type} value={() => props.shown} min={() => props.earliest} max={() => props.latest} aria-invalid={() => props.wrong} aria-describedby={props.domId} />
      </label>
      <div id={props.domId}>
        <p class="a2ui-error" aria-live="polite">{() => props.problem}</p>
        <p class="a2ui-hint" aria-live="polite">{() => props.advice}</p>
        <p class="a2ui-hint">{() => props.quiet}</p>
      </div>
    </div>
  );
}
const outside = (props: DateTimeInputProps): boolean => props.stage !== 'typing' && isOutside(props.shown, props.earliest, props.latest, props.type);
const range = (props: DateTimeInputProps): string => (outside(props) ? rangeSentence(props.shown, props.earliest, props.latest, props.type) : '');
export const derive: DateTimeInputDerive = {
  ...judged,
  shown: ({ value = '', type }) => toControl(value, type),
  earliest: ({ min = '', type }) => toControl(min, type),
  // A browser lets a year have six digits, unless the limit has four.
  latest: ({ max = '', type }) => toControl(max, type, '23:59') || toControl('9999-12-31', type, '23:59'),
  wrong: props => judged.wrong(props) || outside(props),
  problem: props => judged.problem(props) || (props.stage === 'mending' ? '' : range(props)),
  quiet: props => judged.quiet(props) || (props.stage === 'mending' ? range(props) : ''),
};
// The adapter listens to whatever is named here. `focusout` is not yet in the type `Handlers`.
export const on = {
  input(gesture) {
    const { props, set } = gesture;
    const { value } = gesture.event.target as HTMLInputElement;
    // While a person changes one part, the control holds nothing. The value before says how the next one is written.
    const form = props.value || props.form;
    follow(gesture);
    set('value', fromControl(value, props.type, form, [props.min ?? '', props.max ?? '']));
    set('form', form);
  },
  focusout: follow,
} as DateTimeInputHandlers;
