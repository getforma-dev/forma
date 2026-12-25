import { h } from '@getforma/core';
import type { ColumnProps } from '../generated/basic-props';

export function Column(props: ColumnProps) {
  return <div class="a2ui-column" data-justify={() => props.justify} data-align={() => props.align}>{props.children}</div>;
}
