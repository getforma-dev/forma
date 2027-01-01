import { h } from '@getforma/core';
import type { FactProps } from './generated/types';

export function Fact(props: FactProps) {
  return <dl class="desk-fact" data-tone={() => props.tone}><dt>{() => props.label}</dt><dd>{() => props.value}</dd></dl>;
}
