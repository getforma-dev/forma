import { h } from '@getforma/core';
import type { CommandHandlers, CommandProps } from './generated/types';

export function Command(props: CommandProps) {
  return <button type="button" class="desk-command" data-look={() => props.look}>{() => props.label}</button>;
}
export const on: CommandHandlers = {
  click({ raise }) { raise('run', 'once'); },
};
