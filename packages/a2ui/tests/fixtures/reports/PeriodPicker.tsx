import { createList, createShow, h } from '@getforma/core';
import type { PeriodPickerDerive, PeriodPickerHandlers, PeriodPickerProps } from './generated/types';

export function PeriodPicker(props: PeriodPickerProps) {
  return (
    <fieldset class="period-picker" data-tone={() => props.tone} aria-invalid={() => props.invalid}>
      <legend id={props.domId}>{() => props.label}</legend>
      {createShow(() => props.searchable, () => <input type="search" aria-labelledby={props.domId} /> as HTMLElement)}
      {createList(() => props.periods, period => period.name, period => (
        <label hidden={() => period.hidden} data-mark={() => period.mark}>
          <input type={() => props.kind} name={props.domId} data-key={() => period.name} checked={() => period.picked} />
          <span>{() => period.name}</span> <time>{() => period.from}</time> <time>{() => period.to}</time>
        </label> as HTMLElement
      ))}
      <button type="button" data-key="compare">Compare</button>
      <p role="alert">{() => props.error}</p>
    </fieldset>
  );
}
export const derive: PeriodPickerDerive = { 'periods.hidden': (props, period) => !period.name.toLowerCase().includes(props.search.toLowerCase()) };
export const on: PeriodPickerHandlers = {
  input({ event, key, set }) { if (key === undefined) set('search', (event.target as HTMLInputElement).value); },
  change({ key, props, set }) {
    if (key === undefined) return;
    const others = props.chosen.filter(name => name !== key);
    set('chosen', props.mode === 'one' ? [key] : others.length < props.chosen.length ? others : [...props.chosen, key]);
  },
  click({ key, raise }) { if (key === 'compare') raise('apply'); },
};
