import { h } from '@getforma/core';
import type { ButtonHandlers, ButtonProps } from '../generated/basic-props';

// A failed rule leaves the button where the Tab key finds it, so the reason is read out there. It stands inside the
// button, which is the one element of the component, and is hidden there because it is no part of the button's name.
export function Button(props: ButtonProps) {
  return (
    <button type="button" class="a2ui-button" data-variant={() => props.variant} aria-disabled={() => props.invalid} aria-describedby={props.domId}>
      {props.child}
      <span class="a2ui-notes" id={props.domId} aria-hidden="true">
        <span class="a2ui-error">{() => props.error}</span>
        <span class="a2ui-hint">{() => props.hint}</span>
      </span>
    </button>
  );
}
export const on: ButtonHandlers = {
  click({ event, props, raise }) {
    const { target, currentTarget } = event;
    // A control inside the button has the press for itself.
    if (!props.invalid && (target as Element).closest('a, audio, button, input, label, select, textarea, video, [role=button]') === currentTarget) raise('action', 'once');
  },
  keydown({ event }) {
    // A browser presses a button again and again while Enter is held down.
    const { key, repeat } = event as KeyboardEvent;
    if (repeat && key === 'Enter') event.preventDefault();
  },
};
