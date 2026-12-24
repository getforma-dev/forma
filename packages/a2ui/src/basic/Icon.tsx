import { h } from '@getforma/core';
import type { IconDerive, IconProps } from '../generated/basic-props';
import { fromSet, named } from './icon-values';

// The first path is the agent's or the application's, and is filled. The second is drawn with a pen, from the default
// set, where the first is empty. The size is in the unit of the text around it, and is there before any path.
export function Icon(props: IconProps) {
  return (
    <svg class="a2ui-icon" data-name={() => props.name} viewBox="0 0 24 24" width="1.5em" height="1.5em" fill="currentColor" aria-hidden="true" ref={named(() => props.name)}>
      <path d={() => props.path} />
      <path stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ref={fromSet(props)} />
    </svg>
  );
}
export const derive: IconDerive = { path: props => props.svgPath ?? '' };
