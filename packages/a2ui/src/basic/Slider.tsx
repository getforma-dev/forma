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
  // At an arrow key Firefox moves a slider without steps by a whole number, which in a short range is from one end to the
  // other. So the page moves it: by a hundredth of the range as Chromium does, and from right to left the other way. Every
  // other key is the browser's own: the larger step of Page Up, and an arrow with Alt or Command, which goes back a page.
  keydown({ event, props, set }) {
    const { key, target, altKey, ctrlKey, metaKey } = event as KeyboardEvent;
    const field = target as HTMLInputElement;
    const { min, max } = props;
    const way = /^Arrow(Up|Right)$/.test(key) ? 1 : /^Arrow(Down|Left)$/.test(key) ? -1 : 0;
    // A range without a length has nowhere to go, and at an end nothing is written, as when the browser moves it.
    if (way === 0 || altKey || ctrlKey || metaKey || props.step !== 'any' || !(max > min)) return;
    event.preventDefault();
    const to = Math.min(Math.max(field.valueAsNumber + (way * (/t$/.test(key) && field.matches(':dir(rtl)') ? -1 : 1) * (max - min)) / 100, min), max);
    if (to !== field.valueAsNumber) set('value', numberAt(props, to));
  },
  // At every step and not at the end: what else shows the number follows the hand, and no agent hears of it before an action.
  input({ event, props, set }) { set('value', numberAt(props, (event.target as HTMLInputElement).valueAsNumber)); },
  // Without a number it stands in the middle, and a press there moves nothing. A press on its label is none on the slider.
  // It comes as a press on the slider too, and WebKit gives it no place within the slider, so the place on the page says which it is.
  click({ event, props, set }) {
    const { target, clientX, clientY } = event as MouseEvent;
    const field = target as HTMLInputElement;
    if (!props.empty || field.type !== 'range') return;
    const { left, right, top, bottom } = field.getBoundingClientRect();
    if (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom) set('value', numberAt(props, field.valueAsNumber));
  },
};
