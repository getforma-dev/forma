import { h } from '@getforma/core';

export function List(props: { children: string }) {
  return <div class="a2ui-list" role="list">{props.children}</div>;
}
