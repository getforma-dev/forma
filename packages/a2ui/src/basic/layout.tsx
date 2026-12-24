// The layout set of the Basic Catalog. FORMA-490 completes it.
import { h } from '@getforma/core';

export function Row(props: { children: string }) {
  return <div class="a2ui-row">{props.children}</div>;
}
export function Column(props: { children: string }) {
  return <div class="a2ui-column">{props.children}</div>;
}
export function List(props: { children: string }) {
  return <div class="a2ui-list" role="list">{props.children}</div>;
}
export function Card(props: { child: string }) {
  return <div class="a2ui-card">{props.child}</div>;
}

export const layout = { Row, Column, List, Card };
