import { createList, createShow, h } from '@getforma/core';
import type { SectionsHandlers, SectionsProps } from './generated/types';

export function Sections(props: SectionsProps) {
  return (
    <div class="sections">
      <nav>{createList(() => props.sections, section => section.key, section => (
        <button type="button" data-key={() => section.key} aria-pressed={() => section.selected}>{() => section.title}</button> as HTMLElement
      ))}</nav>
      {createList(() => props.sections, section => section.key, section => (
        <div>{createShow(() => section.selected, () => <section>{section.child}</section> as HTMLElement)}</div> as HTMLElement
      ))}
    </div>
  );
}
export const on: SectionsHandlers = {
  click({ key, set }) { if (key !== undefined) set('open', key); },
};
