import { createList, createShow, h } from '@getforma/core';
import type { TabsDerive, TabsHandlers, TabsProps } from '../generated/basic-props';

export function Tabs(props: TabsProps) {
  return (
    <div class="a2ui-tabs">
      <div class="a2ui-tabs-list" role="tablist" data-control="">
        {createList(() => props.tabs, tab => tab.key, tab => (
          <button type="button" class="a2ui-tab" role="tab" id={() => tab.tab} data-key={() => tab.key} aria-controls={() => tab.panel} aria-selected={() => tab.state} tabIndex={() => tab.tabindex}>{() => tab.title}</button> as HTMLElement
        ))}
      </div>
      {createList(() => props.tabs, tab => tab.key, tab => (
        <div>{createShow(() => tab.selected, () => <div class="a2ui-tab-panel" role="tabpanel" tabIndex={0} id={() => tab.panel} aria-labelledby={() => tab.tab}>{tab.child}</div> as HTMLElement)}</div> as HTMLElement
      ))}
    </div>
  );
}
export const derive: TabsDerive = {
  'tabs.tab': ({ domId }, { key }) => `${domId}-tab-${key}`,
  'tabs.panel': ({ domId }, { key }) => `${domId}-panel-${key}`,
};
export const on: TabsHandlers = {
  click({ key, set }) { if (key !== undefined) set('open', key); },
  // One tab stop: the arrows go through the tabs, and the one they arrive at opens.
  keydown({ event, key, set }) {
    const pressed = event as KeyboardEvent;
    if (key === undefined || pressed.altKey || pressed.ctrlKey || pressed.metaKey || pressed.shiftKey) return;
    const tab = event.target as HTMLElement;
    const all = [...(tab.parentElement as Element).children] as HTMLElement[];
    const forward = getComputedStyle(tab).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const at = all.indexOf(tab);
    const next = pressed.key === 'Home' ? 0
      : pressed.key === 'End' ? all.length - 1
      : /^Arrow(?:Left|Right)$/.test(pressed.key) ? (at + (pressed.key === forward ? 1 : -1) + all.length) % all.length
      : -1;
    const chosen = all[next];
    if (chosen === undefined) return;
    event.preventDefault();
    set('open', chosen.dataset.key as string);
    chosen.focus();
  },
};
