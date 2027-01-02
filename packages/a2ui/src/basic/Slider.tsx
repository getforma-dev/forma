import { h } from '@getforma/core';
import type { SliderDerive, SliderHandlers, SliderProps } from '../generated/basic-props';
import { tellEntered } from '../renderer/focus';
import { notes } from './notes';
import { numberAt, stepOf } from './slider-values';
import { chosen, judged, under, visited } from './typed-values';

export function Slider(props: SliderProps) {
  return (
    <div class="a2ui-slider" data-empty={() => props.empty}>
      <label>
        <span>{() => props.label}</span>
        <input type="range" data-control="" min={() => props.min} max={() => props.max} step={() => props.step} value={() => props.value as number}
          aria-valuetext={() => props.said} aria-invalid={() => props.wrong} aria-describedby={props.domId} />
      </label>
      <span class="a2ui-slider-value" aria-hidden="true">{() => props.value}</span>
      {notes(props)}
    </div>
  );
}
export const derive: SliderDerive = {
  ...judged,
  step: stepOf,
  // A native slider always stands somewhere, and is read out as that number. A dash is no number in any language.
  empty: ({ value }) => value === undefined,
  said: ({ value }) => String(value ?? '\u2013'),
};
export const on: SliderHandlers = {
  ...visited,
  // At an arrow key Firefox moves a slider without steps by a whole number, which in a short range is from one end to the
  // other. So the page moves it: by a hundredth of the range as Chromium does, and from right to left the other way. Every
  // other key is the browser's own: the larger step of Page Up, and an arrow with Alt or Command, which goes back a page.
  // Here and at the `click` it is heard as what the browser does: by the field, and by whoever keeps what a person enters.
  keydown({ event, props }) {
    const pressed = event as KeyboardEvent;
    const field = event.target as HTMLInputElement;
    const { min, max } = props;
    // A range without a length has nowhere to go, and at an end nothing is written, as when the browser moves it.
    if (!/^Arrow/.test(pressed.key) || pressed.altKey || pressed.ctrlKey || pressed.metaKey || props.step !== 'any' || !(max > min)) return;
    event.preventDefault();
    const forward = getComputedStyle(field).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const to = Math.min(Math.max(field.valueAsNumber + (pressed.key === forward || pressed.key === 'ArrowUp' ? max - min : min - max) / 100, min), max);
    if (to === field.valueAsNumber) return;
    field.valueAsNumber = to;
    tellEntered(field);
  },
  // At every step and not at the end: what else shows the number follows the hand, and no agent hears of it before an action.
  // What is under way is not judged before the hand lets go.
  input(gesture) {
    under(gesture, () => gesture.set('value', numberAt(gesture.props, (gesture.event.target as HTMLInputElement).valueAsNumber)));
  },
  change: chosen,
  // Under a finger WebKit sends no `change`. Without a number nothing was moved, and the `click` is still to come.
  pointerup(gesture) { if (!gesture.props.empty) chosen(gesture); },
  // Without a number it stands in the middle, and a press there moves nothing. A press on its label is none on the slider.
  // It comes as a press on the slider too, and WebKit gives it no place within the slider, so the place on the page says which it is.
  click({ event, props }) {
    const { clientX, clientY } = event as MouseEvent;
    const field = event.target as HTMLInputElement;
    if (props.empty && field.type === 'range' && (field.getRootNode() as Document).elementFromPoint(clientX, clientY) === field) tellEntered(field);
  },
};
