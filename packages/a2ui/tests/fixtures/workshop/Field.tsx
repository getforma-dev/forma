import { h } from '@getforma/core';
import type { FieldHandlers, FieldProps } from './generated/types';

export function Field(props: FieldProps) {
  return <div class="desk-field"><label><span>{() => props.label}</span><input type={() => props.type} value={() => props.value as string} /></label></div>;
}
export const on: FieldHandlers = {
  input({ event, set }) { set('value', (event.target as HTMLInputElement).value); },
};
