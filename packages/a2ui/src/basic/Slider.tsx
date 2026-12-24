import { h } from '@getforma/core';
import type { SliderDerive, SliderHandlers, SliderProps } from '../generated/basic-props';
import { numberAt, stepOf } from './slider-values';

export function Slider(props: SliderProps) {
  return (
    <div class="a2ui-slider">
      <label>
        <span>{() => props.label}</span>
        <input type="range" min={() => props.min} max={() => props.max} step={() => props.step} value={() => props.value as number}
          aria-valuetext={() => props.value} aria-invalid={() => props.invalid} aria-describedby={props.domId} />
      </label>
      <span class="a2ui-slider-value" aria-hidden="true">{() => props.value}</span>
      <div class="a2ui-notes" id={props.domId}>
        <p class="a2ui-error" role="alert">{() => props.error}</p>
        <p class="a2ui-hint">{() => props.hint}</p>
      </div>
    </div>
  );
}
export const derive: SliderDerive = { step: stepOf };
export const on: SliderHandlers = {
  // At every step and not at the end: what else shows the number follows the hand, and no agent hears of it before an action.
  input({ event, props, set }) { set('value', numberAt(props, (event.target as HTMLInputElement).valueAsNumber)); },
};
