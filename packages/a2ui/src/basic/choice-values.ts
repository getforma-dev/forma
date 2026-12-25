// How many options a filter leaves, for a person who does not see them go.
import { createEffect } from '@getforma/core';
import { messagesOf } from '../renderer/compiled.js';
import { say } from '../renderer/messages.js';

/** Nobody is told at each key. */
const PAUSE = 700;
/** While the person filters by the same words, an agent that changes the options is not heard more often than this. */
const GAP = 5_000;

interface Filtered { readonly filterable: boolean; readonly filter: string; readonly options: readonly { readonly hidden: boolean }[] }

/** Writes it into a live region when the person stops typing, and nothing while there is no filter. */
export const counted = (picker: Filtered) => (place: Element): void => {
  let asked = '';
  let next = 0;
  createEffect(() => {
    const { filterable, filter, options } = picker;
    const left = options.filter(({ hidden }) => !hidden).length;
    if (!filterable || filter === '') {
      place.textContent = '';
      return;
    }
    if (filter !== asked) [asked, next] = [filter, 0];
    const timer = setTimeout(() => {
      next = performance.now() + GAP;
      say(place, 'filtered', messagesOf(picker), { left, all: options.length });
    }, Math.max(PAUSE, next - performance.now()));
    return () => clearTimeout(timer);
  });
};
