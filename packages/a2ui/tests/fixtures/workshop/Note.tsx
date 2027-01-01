import { h } from '@getforma/core';
import type { NoteProps } from './generated/types';

export function Note(props: NoteProps) {
  return <p class="desk-note" data-tone={() => props.tone}>{() => props.text}</p>;
}
