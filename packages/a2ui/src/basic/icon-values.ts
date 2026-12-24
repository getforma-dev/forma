// Where the drawing of an icon comes from, and when it says what it is.
import { createEffect } from '@getforma/core';

/** Draws a name that has no path from the default set. The set is a file of its own, which the first such icon asks for. */
export const fromSet = (icon: { readonly name?: string; readonly path: string }) => (place: Element): void => {
  createEffect(() => {
    const { name, path } = icon;
    if (name === undefined || path) return place.removeAttribute('d');
    let over = false;
    // Without the set the icon stays empty, and the browser has said why.
    import('./icons').then(({ icons, FILLED }) => {
      if (over) return;
      place.setAttribute('d', icons[name] ?? '');
      place.setAttribute('fill', FILLED.includes(name) ? 'currentColor' : 'none');
    }, () => {});
    return () => { over = true; };
  });
};

/** `shoppingCart` in words. An ending that only tells two drawings of one thing apart is left out. */
const inWords = (name: string): string => name.replace(/(?:Circle|Horiz|On|Today|Vert)$/, '').replace(/[A-Z]/g, ' $&').toLowerCase();

/**
 * An icon is decoration beside the words it goes with. In a button that has no words it is all there is, and says its
 * name. Words may come or go later, with the data.
 */
export const named = (name: () => string | undefined) => (icon: Element): void => {
  createEffect(() => {
    const now = name();
    let changes: MutationObserver | undefined;
    let over = false;
    // It gets its place on the page after it is made.
    queueMicrotask(() => {
      const button = icon.closest('button, [role=button]');
      if (over || button === null) return;
      const look = (): void => {
        const hidden = [...button.querySelectorAll('[aria-hidden=true]')].map(({ textContent }) => textContent).join('');
        const alone = now !== undefined && button.textContent.trim().length === hidden.trim().length;
        for (const [attribute, value] of [['aria-hidden', alone ? null : 'true'], ['role', alone ? 'img' : null], ['aria-label', alone ? inWords(now) : null]] as const) {
          if (value === null) icon.removeAttribute(attribute);
          else icon.setAttribute(attribute, value);
        }
      };
      look();
      changes = new MutationObserver(look);
      changes.observe(button, { subtree: true, childList: true, characterData: true });
    });
    return () => {
      over = true;
      changes?.disconnect();
    };
  });
};
