// For the `ref` of the box that a table scrolls in.

/**
 * A box that scrolls has to take the focus, or a keyboard cannot move it. One that does not scroll is no stop and no
 * region. Only a browser knows which it is, and it changes with the window and with the rows.
 */
export function reach(box: Element): void {
  // A browser without it shows the table and leaves the box as it is.
  if (typeof ResizeObserver === 'undefined') return;
  const table = box.firstElementChild;
  const look = (): void => {
    const scrolls = box.scrollWidth > box.clientWidth;
    const caption = box.querySelector('caption')?.id;
    for (const [name, value] of [['tabindex', '0'], ['role', 'region'], ['aria-labelledby', caption]] as const) {
      if (scrolls && value) box.setAttribute(name, value);
      else box.removeAttribute(name);
    }
  };
  const watch = new ResizeObserver(look);
  watch.observe(box);
  if (table) watch.observe(table);
}
