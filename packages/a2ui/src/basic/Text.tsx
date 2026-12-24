import { h } from '@getforma/core';
import type { TextProps } from '../generated/basic-props';

export function Text(props: TextProps) {
  return <span class="a2ui-text">{() => props.text}</span>;
}
