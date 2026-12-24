// A double click is one press for a component that says so. A browser counts on for as long as each click follows the last
// one soon enough, wherever that one landed and whatever came of it, so its count alone does not tell.
import { isObject, own } from '../engine/json.js';
import type { SurfaceModel } from '../engine/surface.js';

/** What the clicks on one instance ran. */
export class DoubleClicks {
  /** The first click of what may become a double click: the action that it ran, and the click that came next on the page. */
  private first: { readonly action: unknown; next?: Event } | undefined;

  /** Whether this is the second click of a double click whose first one ran the same action here. The engine keeps the object of an action that an update repeats. */
  repeats(event: Event | undefined, action: unknown): boolean {
    const { first } = this;
    return first !== undefined && first.next === event && countOf(event) === 2 && first.action === action;
  }

  /** Notes that a click ran an action. */
  ran(event: Event | undefined, action: unknown): void {
    if (event === undefined || countOf(event) !== 1) return;
    const first: { readonly action: unknown; next?: Event } = { action };
    this.first = first;
    // On its way down, so it is known before any component hears of it.
    (event.target as Node).ownerDocument?.addEventListener('click', next => { first.next = next; }, { capture: true, once: true });
  }
}

const countOf = (event: Event | undefined): number => (event as UIEvent | undefined)?.detail ?? 0;

/**
 * Whether an action leaves the component as it was: an event is on its way to the agent, and what needs a person's
 * gesture, such as a new window, happens outside. Any other function changes something here, and counts each click.
 */
export function happensElsewhere(action: unknown, surface: SurfaceModel<unknown>): boolean {
  const call = isObject(action) ? action.functionCall : undefined;
  if (!isObject(call)) return true;
  const catalog = surface.resolveCatalog(call.catalogId as string | undefined);
  return own(catalog?.functions ?? {}, String(call['@call']))?.requiresUserActivation === true;
}
