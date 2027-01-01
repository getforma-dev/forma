import { h } from '@getforma/core';
import type { CardProps } from '../generated/basic-props';

export function Card(props: CardProps) {
  return <div class="a2ui-card">{props.child}</div>;
}
