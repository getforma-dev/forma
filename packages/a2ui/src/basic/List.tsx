import { h } from '@getforma/core';
import type { ListProps } from '../generated/basic-props';

// It is no `role="list"`: that takes nothing but list items, and a child may be a button or a field with a role of its own.
export function List(props: ListProps) {
  return <div class="a2ui-list" data-direction={() => props.direction} data-align={() => props.align}>{props.children}</div>;
}
