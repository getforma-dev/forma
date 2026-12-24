// What a catalog gives the renderer for a component, and what a component is given to draw with.
import type { Scope } from '../engine/dynamic.js';

/** What a page's catalogs hold for each component: `Catalog<ComponentImplementation>`. */
export interface ComponentImplementation {
  /**
   * Describes one instance and returns its one element, as `h()` or a compiled component gives it. It runs once for an
   * instance, and nothing it reads by itself is tracked: what changes later reaches the element through the getters of
   * the context, read inside the functions the element is given.
   *
   * Use only what a server can draw too: elements, `createShow`, `createList`, and functions that return text or an
   * attribute's value.
   */
  render(context: RenderContext): unknown;
}

/** Hears the length of each text that will be drawn. It throws when the surface draws too much text already. */
export type Count = (characters: number) => void;

/** What one instance draws with. It is good for as long as the instance is on the page. */
export interface RenderContext {
  readonly surfaceId: string;
  readonly componentId: string;
  /** Where the instance's relative paths start, and its row in a template. */
  readonly scope: Scope;
  /**
   * A tracked getter for what a property stands for. `as` makes the value a component wants of what the agent sent,
   * which can be of any type. A text, number or boolean wakes a reader only when it is another one.
   *
   * Call it once for each property and keep the getter, never in a function that runs again. Each call makes another
   * getter, and its text counts and its data subscriptions stay for as long as the instance does.
   *
   * An `as` that makes text gives the length of each to `count`, inside a list too. Every row of a template may make
   * one of the same large object, and only the surface as a whole can tell that it is too much.
   */
  prop<T = unknown>(name: string, as?: (value: unknown, count: Count) => T): () => T | undefined;
  /** A tracked getter: whether the agent sent the property at all. */
  has(name: string): () => boolean;
  /**
   * Keeps the one component that a property names drawn. Place it as a child of an element. For a part that comes and
   * goes, call this and `children` in the branch of a `createShow`, never in a function child: what a later run of one
   * makes has no owner, and its data subscriptions outlive the view (FORMA-558).
   */
  child(name: string): Node;
  /** Keeps a child list drawn: ids in order, or a template with one instance for each row of a list in the data. */
  children(name: string): Node;
  /**
   * The same rows, for a `createList` of the component's own. Give it a tracked getter that answers with the same list
   * while the rows are the same. A row that comes later then lives as long as the list. Without this it would belong to
   * whichever effect sent the message, and stop when that effect runs again (FORMA-336). An effect that writes a signal
   * reads the getter you gave, not this one, or the new rows belong to that effect.
   */
  rows<T>(source: () => readonly T[]): () => readonly T[];
  /**
   * A handler that runs the action a property holds: at once, and never throwing. Give it to an element, or call it in
   * the handler of the person's gesture, with the event. It does nothing when the agent left the property out.
   */
  action(name: string): (event?: Event) => void;
  /** An id for an element of this instance. No other instance on the page gets the same one. */
  domId(part?: string): string;
}

export interface MountOptions {
  /**
   * What the application calls the place where an agent draws. It stands above the surface, where no message and no
   * component can change or cover it. The default is "Assistant".
   */
  label?: string;
  /** What every DOM id of the surface starts with. A page that draws one surface twice gives each its own. */
  idPrefix?: string;
}
