import { h } from '@getforma/core';
import type { PageProps } from './generated/types';

export function Page(props: PageProps) {
  return <main class="desk-page"><h1>{() => props.title}</h1><div class="desk-body">{props.children}</div></main>;
}
