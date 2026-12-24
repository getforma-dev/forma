import { createList, createShow, h } from '@getforma/core';
import type { ChoicePickerDerive, ChoicePickerHandlers, ChoicePickerProps } from '../generated/basic-props';

export function ChoicePicker(props: ChoicePickerProps) {
  return (
    <fieldset class="a2ui-choice" role={() => props.role} data-style={() => props.displayStyle} aria-invalid={() => props.invalid} aria-describedby={props.domId}>
      <legend>{() => props.label}</legend>
      {createShow(() => props.filterable, () => <input type="search" value={() => props.filter} aria-label={() => props.label} /> as HTMLElement)}
      <div class="a2ui-options">
        {createList(() => props.options, option => option.value, option => (
          <label hidden={() => option.hidden}>
            <input type={() => props.type} name={props.domId} data-key={() => option.value} checked={() => option.chosen} />
            <span>{() => option.label}</span>
          </label> as HTMLElement
        ))}
      </div>
      <div class="a2ui-notes" id={props.domId}>
        <p class="a2ui-error" role="alert">{() => props.error}</p>
        <p class="a2ui-hint">{() => props.hint}</p>
      </div>
    </fieldset>
  );
}
export const derive: ChoicePickerDerive = {
  picked({ options, value }) {
    const keys = new Set(options.map(option => option.value));
    return value.find(key => keys.has(key)) ?? '';
  },
  'options.spare': (props, option) => props.variant === 'mutuallyExclusive' && option.value !== props.picked,
  // Without the field nobody could take the filter away again.
  'options.hidden': (props, option) => props.filterable && !(option.label ?? '').toLowerCase().includes(props.filter.toLowerCase()),
};
export const on: ChoicePickerHandlers = {
  input({ event, key, set }) { if (key === undefined) set('filter', (event.target as HTMLInputElement).value); },
  change({ event, key, props, set }) {
    if (key === undefined) return;
    // Of several, one that is not among the options stays: the agent put it there, and nobody has taken it away.
    const others = props.variant === 'multipleSelection' ? props.value.filter(value => value !== key) : [];
    set('value', (event.target as HTMLInputElement).checked ? [...others, key] : others);
  },
};
