import { h } from '@getforma/core';
import type { EntryDerive, EntryHandlers, EntryProps } from './generated/types';

export function Entry(props: EntryProps) {
  return (
    <div class="entry">
      <label for={props.domId}>{() => props.label}</label>
      <input id={props.domId} type={() => props.type} value={() => props.value as string} aria-invalid={() => props.invalid} />
      <output>{() => props.length}</output>
      <p role="alert">{() => props.error}</p>
      <p class="hint">{() => props.hint}</p>
    </div>
  );
}
export const derive: EntryDerive = { length: props => (props.value ?? '').length };
export const on: EntryHandlers = {
  input({ event, set }) { set('value', (event.target as HTMLInputElement).value); },
};
