import { createList, createShow, h } from '@getforma/core';
import type { ChoicePickerDerive, ChoicePickerHandlers, ChoicePickerProps } from '../generated/basic-props';
import { nameLater } from '../renderer/element';
import { counted } from './choice-values';
import { calledBy } from './words';

export function ChoicePicker(props: ChoicePickerProps) {
  return (
    <fieldset class="a2ui-choice" id={() => props.group} role={() => props.role} data-style={() => props.displayStyle} aria-invalid={() => props.invalid} aria-describedby={props.domId}>
      <legend>{() => props.label}</legend>
      {createShow(() => props.filterable, () => <input type="search" value={() => props.filter} aria-labelledby={() => props.group} ref={calledBy(props, 'filter')} /> as HTMLElement)}
      <div class="a2ui-options">
        {createList(() => props.options, option => option.value, option => (
          <label hidden={() => option.hidden}>
            <input type={() => props.type} name={props.domId} data-key={() => option.value} checked={() => option.chosen} ref={nameLater} />
            <span>{() => option.label}</span>
          </label> as HTMLElement
        ))}
      </div>
      {createShow(() => props.filterable, () => <p class="a2ui-count" role="status" ref={counted(props)}></p> as HTMLElement)}
      <div class="a2ui-notes" id={props.domId}>
        <p class="a2ui-error" aria-live="polite">{() => props.error}</p>
        <p class="a2ui-hint" aria-live="polite">{() => props.hint}</p>
      </div>
    </fieldset>
  );
}
export const derive: ChoicePickerDerive = {
  // The field above the options is named after all of them, also when the agent gives them another name.
  group: ({ domId }) => `${domId}-group`,
  picked({ options, value }) {
    const keys = new Set(options.map(option => option.value));
    return value.find(key => keys.has(key)) ?? '';
  },
  // In a group of radio buttons the Tab key of Safari goes to the one that is checked and to no other. One that the filter
  // hides is no place to go, so until it is back none of the group is checked, and the key finds the first that is there.
  'options.spare': (props, option) => props.variant === 'mutuallyExclusive' && (option.value !== props.picked || option.hidden),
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
