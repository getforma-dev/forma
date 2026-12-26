import { createShow, h } from '@getforma/core';
import type { ModalHandlers, ModalProps } from '../generated/basic-props';
import { says, titleOf } from './words';

export function Modal(props: ModalProps) {
  return (
    <div class="a2ui-modal">
      <div class="a2ui-modal-trigger" data-key="open" data-press="">{props.trigger}</div>
      {createShow(() => props.open, () => (
        <dialog class="a2ui-modal-dialog" aria-label={() => props.title}>
          <button type="button" class="a2ui-modal-close" data-key="close" ref={says(props, 'close')}></button>
          <div class="a2ui-modal-content">{props.content}</div>
        </dialog> as HTMLElement
      ))}
    </div>
  );
}
export const on: ModalHandlers = {
  click({ event, key, props, set, openDialog }) {
    const own = event.currentTarget as Element;
    // While the dialog is open, it is the element that the handlers hear.
    if (key === 'close') (own as HTMLDialogElement).close();
    if (key !== 'open') return;
    // Its name is the label that the agent gave it, or else what the person pressed. Not by `aria-labelledby`: Chrome reads nothing out of what cannot be reached. `innerText` keeps the words of two blocks apart, and `textContent`, for a DOM without layout such as jsdom, does not.
    const trigger = own.querySelector(':scope > .a2ui-modal-trigger') as HTMLElement;
    set('title', titleOf(props, own, own.getAttribute('aria-label') || trigger.querySelector('[aria-label]')?.getAttribute('aria-label') || (trigger.innerText ?? trigger.textContent).trim().replace(/\s+/g, ' ').slice(0, 200) || trigger.querySelector('img')?.alt));
    set('open', true);
    openDialog(own.querySelector(':scope > dialog'));
  },
  close({ set }) { set('open', false); },
};
