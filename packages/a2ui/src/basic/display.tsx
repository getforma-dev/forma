// The display set of the Basic Catalog. FORMA-489 completes it.
import { h } from '@getforma/core';

export function Text(props: { text: string }) {
  return <span class="a2ui-text">{() => props.text}</span>;
}

export const display = { Text };
