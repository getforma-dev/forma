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

const BUTTON = 'button, [role=button]', WATCHED = Symbol(), SAID = Symbol();

/**
 * An icon is decoration beside the words it goes with. In a button that has no words it is all there is, and says its
 * name. Words may come or go later, with the data. All icons of a button share one watch over it, which goes when the
 * button goes: to look means to read the whole button, and an agent can put thousands of icons in one.
 */
export const named = (icon: Element): void => queueMicrotask(() => {
  // Now it has its place on the page.
  const button = icon.closest<Element & { [WATCHED]?: true }>(BUTTON);
  if (button === null || button[WATCHED]) return;
  button[WATCHED] = true;
  const look = (): void => {
    const hidden = [...button.querySelectorAll('[aria-hidden=true]')].map(({ textContent }) => textContent).join('');
    const alone = button.textContent.trim().length === hidden.trim().length;
    for (const each of button.querySelectorAll<Element & { [SAID]?: string }>('.a2ui-icon')) {
      // One of a button inside this one is not its own.
      if (each.closest(BUTTON) !== button) continue;
      // What the agent said of an icon stands: another name, or that nobody hears of it.
      const given = each.getAttribute('aria-label');
      if (each.hasAttribute('inert') || (given !== null && given !== each[SAID])) continue;
      const name = alone ? each.getAttribute('data-name') : null;
      if (name !== null) each[SAID] = inWords(name);
      for (const [attribute, value] of name === null ? [['aria-hidden', 'true'], ['role'], ['aria-label']] as const : [['aria-hidden'], ['role', 'img'], ['aria-label', inWords(name)]] as const) {
        if (value === undefined) each.removeAttribute(attribute);
        else each.setAttribute(attribute, value);
      }
    }
  };
  look();
  new MutationObserver(look).observe(button, { subtree: true, childList: true, characterData: true, attributeFilter: ['data-name'] });
});
