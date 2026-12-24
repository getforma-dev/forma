import { createShow, h } from '@getforma/core';
import type { PopupHandlers, PopupProps } from './generated/types';

export function Popup(props: PopupProps) {
  return (
    <div class="popup">
      <button type="button" data-key="open">{() => props.title}</button>
      {createShow(() => props.open, () => <dialog><button type="button" data-key="close">Close</button><div>{props.content}</div></dialog> as HTMLElement)}
    </div>
  );
}
export const on: PopupHandlers = {
  click({ event, key, set }) {
    const own = (event.currentTarget as Element);
    if (key === 'open') {
      set('open', true);
      own.querySelector('dialog')?.showModal();
    }
    if (key === 'close') own.querySelector('dialog')?.close();
  },
  close({ set }) { set('open', false); },
};
