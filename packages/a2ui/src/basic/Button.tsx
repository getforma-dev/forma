import { h } from '@getforma/core';
import type { ButtonHandlers, ButtonProps } from '../generated/basic-props';

export function Button(props: ButtonProps) {
  return <button type="button" class="a2ui-button">{props.child}</button>;
}
export const on: ButtonHandlers = {
  click({ raise }) { raise('action'); },
};
