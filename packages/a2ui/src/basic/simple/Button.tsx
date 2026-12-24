import { h } from '@getforma/core';

export function Button(props: { child: string }) {
  return <button type="button" class="a2ui-button">{props.child}</button>;
}
