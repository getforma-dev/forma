// The sentences under a field, the same for the five of them. `typed-values.ts` says which line has one.
// With `h` and not as TSX: each file of that kind in this folder is the view of a component.
import { h } from '@getforma/core';

export function notes(props: { domId: string; problem: string; advice: string; quiet: string }) {
  return h('div', { class: 'a2ui-notes', id: props.domId },
    h('p', { class: 'a2ui-error', 'aria-live': 'polite' }, () => props.problem),
    h('p', { class: 'a2ui-hint', 'aria-live': 'polite' }, () => props.advice),
    h('p', { class: 'a2ui-hint' }, () => props.quiet));
}
