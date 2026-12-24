import { h } from '@getforma/core';
import type { DividerProps } from '../generated/basic-props';

// A screen reader and the stylesheet read the axis in the same place.
export function Divider(props: DividerProps) {
  return <hr class="a2ui-divider" aria-orientation={() => props.axis} />;
}
