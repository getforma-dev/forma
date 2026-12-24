// How many options a filter leaves, for a person who does not see them go.
import { createEffect } from '@getforma/core';

/** Nobody is told at each key. */
const PAUSE = 700;

interface Filtered { readonly filterable: boolean; readonly filter: string; readonly options: readonly { readonly hidden: boolean }[] }

/** Writes it into a live region when the person stops typing, and nothing while there is no filter. */
export const counted = (picker: Filtered) => (place: Element): void => {
  createEffect(() => {
    const { filterable, filter, options } = picker;
    const left = options.filter(({ hidden }) => !hidden).length;
    if (!filterable || filter === '') {
      place.textContent = '';
      return;
    }
    const timer = setTimeout(() => { place.textContent = `${left} of ${options.length}`; }, PAUSE);
    return () => clearTimeout(timer);
  });
};
