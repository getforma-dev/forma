import { h } from '@getforma/core';
import type { ReferenceHandlers, ReferenceProps } from './generated/types';

export function Reference(props: ReferenceProps) {
  return (
    <p class="reference" data-named={() => props.named}>
      <textarea aria-label="Name" data-key="name">{() => props.name}</textarea>
      <input aria-label="Link" data-key="link" value={() => props.link as string} />
    </p>
  );
}
export const on: ReferenceHandlers = {
  input({ event, key, set }) {
    const { value } = event.target as HTMLInputElement;
    if (key === 'link') return set('link', value);
    set('name', value.trim());
    set('named', value.trim() !== '');
    set('copy', value.trim());
  },
  keydown({ event, set }) {
    if ((event as KeyboardEvent).key !== 'Escape') return;
    set('named', false);
    set('copy', '');
  },
};
