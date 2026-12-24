import { h } from '@getforma/core';
import type { ImageDerive, ImageProps } from '../generated/basic-props';
import { watched } from './media-values';

// Without a picture the browser shows the description in its place.
export function Image(props: ImageProps) {
  return <img class="a2ui-image" data-variant={() => props.variant} data-fit={() => props.fit} src={() => props.url as string} alt={() => props.alt} ref={watched(() => props.url)} />;
}
export const derive: ImageDerive = { alt: props => props.description ?? '' };
