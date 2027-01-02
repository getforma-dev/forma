// What a generated catalog is made of, as types. A page's `generated/page.ts` holds these parts, `generated/types.ts`
// types a view's handlers with them, and `createCatalog` joins them to the renderer.
import type { Schema } from '../../../shared/check.js';
import type { FunctionEntry } from '../engine/catalog.js';
import type { ComponentImplementation, RenderContext } from './types.js';

export type { PageLocale } from './types.js';

type Value = string | number | boolean;

/** What a handler is given: the settings, the row the person touched, and the two things a component may do. */
export interface Gesture<P, Written, Raised extends string> {
  readonly event: Event;
  readonly props: Readonly<P>;
  /** The nearest `data-key` in the component's own markup. */
  readonly key: string | undefined;
  /**
   * Writes a setting that the agent bound to the data, or the component's own state. Where the agent gave a value and no
   * path there is no place for it, and nothing happens. NaN empties the path: it is what a number field without a number
   * gives.
   */
  set<K extends keyof Written>(name: K, value: Written[K]): void;
  /** Runs the action that the agent put in this setting. With `'once'`, a double click is one press: see `RenderContext.action`. */
  raise(name: Raised, how?: 'once'): void;
  /**
   * Opens a dialog of the component's own markup over the rest of its surface: see `RenderContext.openDialog`. The
   * handlers go on hearing what happens in it, with the dialog as `event.currentTarget`.
   */
  openDialog(dialog: HTMLDialogElement | null): void;
}
/** What a view's file exports as `on`. */
export type Handlers<P, Written, Raised extends string> = { readonly [E in 'click' | 'change' | 'input' | 'focusin' | 'focusout' | 'mousedown' | 'pointerup' | 'keydown' | 'close']?: (gesture: Gesture<P, Written, Raised>) => void };

/**
 * Whether a text is in a list, or for a list of rows in the field that tells them apart. Every row asks the same list, so
 * it is read once and not once for each row.
 */
export type Has = <T>(list: readonly T[], value: unknown, field?: keyof T) => boolean;
/** A component's place in the table, and what may be around it. Without `impl` it is checked, and drawn as the fallback. */
export interface ComponentPlace {
  readonly at: number;
  readonly allowedParents?: readonly string[];
  readonly allowedChildren?: readonly string[];
  /** Its children stand where HTML takes no block, as in a `button`: `RenderContext.phrasing` is true in them. */
  readonly phrasing?: boolean;
  /** A component written by hand. */
  readonly impl?: ComponentImplementation;
}
/** A view and what it is drawn with. A name with a dot is a field of a list's rows, or a value worked out for each row. */
export interface ComponentParts<P> extends Omit<ComponentPlace, 'impl'> {
  readonly draw: (props: P) => unknown;
  readonly on?: Handlers<P, never, never>;
  /** For each list of objects, the field that tells its rows apart, or "@index". */
  readonly keys?: Readonly<Record<string, string>>;
  readonly defaults?: Readonly<Record<string, Value>>;
  /** A setting that is one field of another's object form, by that other's name. */
  readonly inside?: Readonly<Record<string, string>>;
  readonly state?: Readonly<Record<string, Value>>;
  readonly derive?: Readonly<Record<string, (props: P, row: never, has: Has) => Value | undefined>>;
  /** What each function of `later` stands for until the page runs: a value, or what the checks say while a setting holds nothing. */
  readonly first?: Readonly<Record<string, Value | { readonly missing: string }>>;
  /** What the view's file exports as `derive`: a function for each `inPage` value, given the settings, the row or nothing, and the page's language and time zone. */
  readonly later?: object;
}
export interface CatalogParts {
  readonly id: string;
  readonly schema: Schema;
  readonly components: Readonly<Record<string, ComponentParts<never> | ComponentPlace>>;
  /** The catalog's document, loaded only when the page sends its catalog in band. */
  readonly document: () => Promise<unknown>;
  readonly functions?: Readonly<Record<string, FunctionEntry>>;
  /** Runs once for the element of each instance: for what every component of the catalog has and none draws. */
  readonly root?: (element: Element, context: RenderContext) => void;
}

/** Checks a view against its generated type. It has no code of its own. */
export const componentParts = <P>(parts: ComponentParts<P>): ComponentParts<P> => parts;
