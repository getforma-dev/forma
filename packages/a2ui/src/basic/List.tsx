import { h } from '@getforma/core';
import type { ListProps } from '../generated/basic-props';

export function List(props: ListProps) {
  return <div class="a2ui-list" role="list">{props.children}</div>;
}
