import { h } from '@getforma/core';
import type { RowProps } from '../generated/basic-props';

export function Row(props: RowProps) {
  return <div class="a2ui-row" data-justify={() => props.justify} data-align={() => props.align}>{props.children}</div>;
}
