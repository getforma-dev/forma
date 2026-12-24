import { h } from '@getforma/core';
import type { RowProps } from '../generated/basic-props';

export function Row(props: RowProps) {
  return <div class="a2ui-row">{props.children}</div>;
}
