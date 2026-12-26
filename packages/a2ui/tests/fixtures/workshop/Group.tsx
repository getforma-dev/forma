import { h } from '@getforma/core';
import type { GroupProps } from './generated/types';

export function Group(props: GroupProps) {
  return <section class="desk-group" data-across={() => props.across}><h2>{() => props.title}</h2><div class="desk-body">{props.children}</div></section>;
}
