import { h } from '@getforma/core';
import type { VideoProps } from '../generated/basic-props';
import { watched } from './media-values';
import { says } from './words';

export function Video(props: VideoProps) {
  return (
    <div class="a2ui-video" ref={watched(props)}>
      <video data-control="" controls playsInline preload="metadata" src={() => props.url as string} poster={(() => props.posterUrl) as unknown as string}></video>
      <p class="a2ui-media-notice" role="status"><span hidden ref={says(props, 'video')}></span></p>
    </div>
  );
}
