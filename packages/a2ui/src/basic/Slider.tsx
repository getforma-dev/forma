import { h } from '@getforma/core';
import type { SliderDerive, SliderHandlers, SliderProps } from '../generated/basic-props';
import { numberAt, stepOf } from './slider-values';

export function Slider(props: SliderProps) {
  return (
    <div class="a2ui-slider" data-empty={() => props.empty}>
      <label>
        <span>{() => props.label}</span>
        <input type="range" data-control="" min={() => props.min} max={() => props.max} step={() => props.step} value={() => props.value as number}
          aria-valuetext={() => props.said} aria-invalid={() => props.invalid} aria-describedby={props.domId} />
      </label>
      <span class="a2ui-slider-value" aria-hidden="true">{() => props.value}</span>
      <div class="a2ui-notes" id={props.domId}>
        <p class="a2ui-error" aria-live="polite">{() => props.error}</p>
        <p class="a2ui-hint" aria-live="polite">{() => props.hint}</p>
      </div>
    </div>
  );
}
export const derive: SliderDerive = {
  step: stepOf,
  // A native slider always stands somewhere, and is read out as that number. A dash is no number in any language.
  empty: ({ value }) => value === undefined,
  said: ({ value }) => String(value ?? '\u2013'),
};
export const on: SliderHandlers = {
  // At every step and not at the end: what else shows the number follows the hand, and no agent hears of it before an action.
  input({ event, props, set }) { set('value', numberAt(props, (event.target as HTMLInputElement).valueAsNumber)); },
  // Without a number it stands in the middle, and a press there moves nothing. A press on its label is none on the slider.
  click({ event, props, set }) {
    const { target, offsetX, offsetY } = event as MouseEvent;
    const { type, offsetWidth, offsetHeight, valueAsNumber } = target as HTMLInputElement;
    if (props.empty && type === 'range' && offsetX >= 0 && offsetX <= offsetWidth && offsetY >= 0 && offsetY <= offsetHeight) set('value', numberAt(props, valueAsNumber));
  },
};
