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
  click({ event, key, set, openDialog }) {
    const own = event.currentTarget as Element;
    if (key === 'open') {
      set('open', true);
      openDialog(own.querySelector('dialog'));
    }
    // A view may take its dialog away without closing it. For the Escape key it hears `close`.
    if (key === 'close') set('open', false);
  },
  close({ set }) { set('open', false); },
};
