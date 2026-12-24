// The choice set of the Basic Catalog. FORMA-491 completes it.
import { h } from '@getforma/core';

export function Button(props: { child: string }) {
  return <button type="button" class="a2ui-button" data-a2ui-action="action">{props.child}</button>;
}

export const choice = { Button };
