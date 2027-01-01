import { createList, h } from '@getforma/core';
import type { PhotoProps } from './generated/types';

export function Photo(props: PhotoProps) {
  return (
    <figure>
      <img src={() => props.source as string} alt={() => props.words as string} />
      {createList(() => props.others, other => other.id, other => <img src={() => other.source as string} alt="" /> as HTMLElement)}
    </figure>
  );
}
