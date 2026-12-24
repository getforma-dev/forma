import { h } from '@getforma/core';
import type { AudioPlayerProps } from '../generated/basic-props';
import { watched } from './media-values';
import { says } from './words';

export function AudioPlayer(props: AudioPlayerProps) {
  return (
    <div class="a2ui-audio-player" ref={watched(props)}>
      <div class="a2ui-label" id={props.domId}>{() => props.description}</div>
      {h('audio', { 'data-control': '', controls: true, preload: 'metadata', src: () => props.url as string, 'aria-labelledby': props.domId })}
      <p class="a2ui-media-notice" role="status"><span hidden ref={says(props, 'audio')}></span></p>
    </div>
  );
}
