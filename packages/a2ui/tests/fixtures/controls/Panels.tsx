import { createList, h } from '@getforma/core';
import type { PanelsProps } from './generated/types';

export function Panels(props: PanelsProps) {
  return (
    <div class="panels">
      {createList(() => props.panels, panel => panel.id, panel => (
        <section><h2>{() => panel.title}</h2><div>{panel.body}</div><footer>{panel.notes}</footer></section> as HTMLElement
      ))}
      <footer>{props.footer}</footer>
    </div>
  );
}
