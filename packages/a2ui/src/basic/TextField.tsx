import { createShow, h } from '@getforma/core';
import type { TextFieldDerive, TextFieldHandlers, TextFieldProps } from '../generated/basic-props';
import { numberFrom, unseen } from './text-values';
import { follow, judged } from './typed-values';

export function TextField(props: TextFieldProps) {
  return (
    <div class="a2ui-text-field">
      <label>
        <span class="a2ui-label">{() => props.label}</span>
        {createShow(() => props.multiline,
          () => <textarea placeholder={() => props.placeholder as string} aria-invalid={() => props.wrong} aria-describedby={props.domId}>{() => props.value}</textarea> as HTMLElement,
          () => createShow(() => props.secret,
            () => <input type="password" autocomplete="new-password" ref={unseen(() => props.value)} placeholder={() => props.placeholder as string} aria-invalid={() => props.wrong} aria-describedby={props.domId} /> as HTMLElement,
            () => h('input', { type: 'text', inputmode: () => props.keyboard, value: () => props.value, placeholder: () => props.placeholder, 'aria-invalid': () => props.wrong, 'aria-describedby': props.domId }) as HTMLElement))}
      </label>
      <div id={props.domId}>
        <p class="a2ui-error" aria-live="polite">{() => props.problem}</p>
        <p class="a2ui-hint" aria-live="polite">{() => props.advice}</p>
        <p class="a2ui-hint">{() => props.quiet}</p>
      </div>
    </div>
  );
}
export const derive: TextFieldDerive = judged;
// The adapter listens to whatever is named here. `focusout` is not yet in the type `Handlers`.
export const on = {
  input(gesture) {
    const { value } = gesture.event.target as HTMLInputElement;
    follow(gesture);
    gesture.set('value', gesture.props.variant === 'number' ? numberFrom(value) : value);
  },
  focusout: follow,
} as TextFieldHandlers;
