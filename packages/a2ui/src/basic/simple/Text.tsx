import { h } from '@getforma/core';

export function Text(props: { text: string }) {
  return <span class="a2ui-text">{() => props.text}</span>;
}
