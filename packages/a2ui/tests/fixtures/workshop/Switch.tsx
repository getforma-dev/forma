import { h } from '@getforma/core';
import type { SwitchHandlers, SwitchProps } from './generated/types';

export function Switch(props: SwitchProps) {
  return <div class="desk-switch"><label><input type="checkbox" role="switch" checked={() => props.on} /><span>{() => props.label}</span></label></div>;
}
export const on: SwitchHandlers = {
  change({ event, set }) { set('on', (event.target as HTMLInputElement).checked); },
};
