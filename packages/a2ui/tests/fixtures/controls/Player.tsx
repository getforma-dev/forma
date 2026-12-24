import { h } from '@getforma/core';
import type { PlayerProps } from './generated/types';

export function Player(props: PlayerProps) {
  return (
    <div class="player">
      <video controls src={() => props.film as string} poster={(() => props.still) as unknown as string} tabIndex={() => props.stop}></video>
      {h('audio', { controls: true, src: () => props.sound as string })}
    </div>
  );
}
