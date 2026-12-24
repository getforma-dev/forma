import { h } from '@getforma/core';
import type { ColumnProps } from '../generated/basic-props';

export function Column(props: ColumnProps) {
  return <div class="a2ui-column">{props.children}</div>;
}
