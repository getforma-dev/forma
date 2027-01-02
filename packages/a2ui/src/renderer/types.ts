// What a catalog gives the renderer for a component, and what a component is given to draw with.
import type { Scope } from '../engine/dynamic.js';
import type { Environment } from '../engine/surface.js';
import type { A2uiReport } from '../engine/errors.js';
import type { ValidationResult } from '../generated/types.js';
import type { Fallbacks } from './fallbacks.js';
import type { Messages } from './messages.js';

/** What a value is written in for the person in front of the page: a BCP 47 language tag, and an IANA time zone, or none for the browser's own. */
export type PageLocale = Pick<Environment, 'locale' | 'timeZone'>;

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

/**
 * Hears what a value costs that will be drawn: the length of each text, how many `values` were looked at to make it
 * where that is a list or an object, and how many `rows` a list of the component's own will draw. It throws when the
 * surface holds too much already, or when this drawing has looked at all that it may. Call it before the work is done.
 */
export type Count = (characters: number, values?: number, rows?: number) => void;

/** A setting that a person may change, where the agent bound it to the data. */
export interface WritableBinding<T> {
  /** Tracked, like what `prop` gives. */
  value(): T | undefined;
  /**
   * Writes to the data path that the setting is bound to, and says whether it did. A setting that holds a value or a
   * call is not written, and neither is a component that has left. Call it for what a person did, never for a value that
   * came in: that would send it back. Null, undefined and NaN empty the path.
   */
  set(value: T): boolean;
  /**
   * From `true` on, `value` stays what it is at that moment, whatever arrives. With `false` it follows the data again.
   * What was typed after the last action on the surface is then written once more, if an update has come since.
   * For a field that a person is typing in. Called with `true` again after a `set`, it holds what was written, unless
   * that would read other than `text`, which is what the field says: then `value` stays as it was.
   *
   * Without `text` it says whether something was written that `value` had not shown until now. Then write the field too,
   * because `value` may end where it was and wake no reader.
   */
  editing(on: boolean, text?: string): boolean;
}

/** What one instance draws with. It is good for as long as the instance is on the page. */
export interface RenderContext {
  readonly surfaceId: string;
  readonly componentId: string;
  /** Where the instance's relative paths start, and its row in a template. */
  readonly scope: Scope;
  /**
   * True where HTML takes no block: the instance stands in a component whose children are in a `button`, as those of a
   * Button are. Draw text there, with emphasis and code, and no heading, list or paragraph.
   */
  readonly phrasing: boolean | undefined;
  /**
   * True where a person answers for what they read: in the forms for an agent's questions. A text stands there as it was
   * written, with every sign, because a sign can be a part of a path or of a sum.
   */
  readonly verbatim: boolean | undefined;
  /**
   * A tracked getter for what a property stands for. `as` makes the value a component wants of what the agent sent,
   * which can be of any type. A text, number or boolean wakes a reader only when it is another one.
   *
   * Call it once for each property and keep the getter, never in a function that runs again. Each call makes another
   * getter, and its text counts and its data subscriptions stay for as long as the instance does.
   *
   * An `as` that makes text gives the length of each to `count`, inside a list too. Every row of a template may make
   * one of the same large object, and only the surface as a whole can tell that it is too much. One that reads a list
   * says how long it is, and how many rows it will draw of it.
   *
   * With `rows`, each entry of a list that the agent wrote into the property is a row that `as` will count. Such a list
   * is then counted before anything is made of it, and one that finds no room is not resolved at all.
   */
  prop<T = unknown>(name: string, as?: (value: unknown, count: Count) => T, rows?: boolean): () => T | undefined;
  /** A tracked getter: whether the agent sent the property at all. */
  has(name: string): () => boolean;
  /**
   * A tracked getter: whether the property has no value and one may still be on its way, because no run has ended since
   * the component was last sent. A component that says of something that it is missing waits until this is false.
   */
  awaited(name: string): () => boolean;
  /** The same getter as `prop` gives, with a way to write. For a property that a person changes. */
  bind<T = unknown>(name: string, as?: (value: unknown, count: Count) => T, rows?: boolean): WritableBinding<T>;
  /**
   * A tracked getter for every rule of `@checks` that failed, in order. One of severity `error` makes a control invalid,
   * and the others are advice. A rule that cannot be resolved has failed. One that has no `severity` is not known yet,
   * because the page still loads what works it out: it marks nothing, and what a person presses waits for it.
   */
  checks(): () => readonly ValidationResult[];
  /**
   * Whether `sentence` is that of a rule which asks for this property: the function `required`, or the property's own
   * path as the condition, which is how a rule says that a box must be ticked.
   */
  asks(name: string, sentence: string): boolean;
  /**
   * Keeps the one component that a property names drawn. Place it as a child of an element. For a part that comes and
   * goes, call this and `children` in the branch of a `createShow`, never in a function child: what a later run of one
   * makes has no owner, and its data subscriptions outlive the view (FORMA-558).
   *
   * A child in a list of objects has its way there for a name, such as `tabs/0/child`. When rows move, give each a name
   * of its own that stays, and in `now` a tracked getter for what the row holds.
   */
  child(name: string, now?: () => unknown): Node;
  /** Keeps a child list drawn: ids in order, or a template with one instance for each row of a list in the data. */
  children(name: string, now?: () => unknown): Node;
  /**
   * The same rows, or what they are made from, for a `createList` of the component's own. Give it a tracked getter that
   * answers with the same thing while the rows are the same. A row that comes later then lives as long as the list. Without this it would belong to
   * whichever effect sent the message, and stop when that effect runs again (FORMA-336). An effect that writes a signal
   * reads the getter you gave, not this one, or the new rows belong to that effect.
   */
  rows<T>(source: () => T): () => T;
  /**
   * A handler that runs the action a property holds: at once, and never throwing. Give it to an element, or call it in
   * the handler of the person's gesture, with the event. It does nothing when the agent left the property out.
   *
   * With `'once'`, a double click that would send one event twice, or run one function twice that needs a person's
   * gesture, does it once. Any other function runs for each click.
   */
  action(name: string): (event?: Event, how?: 'once') => void;
  /**
   * Opens a dialog of the component's own markup over the rest of the surface, and gives it the focus. The label of the
   * surface stays in sight, and nothing else of the surface can be reached until the dialog fires `close`, which it does
   * for the Escape key and for its own `close()`, or leaves the component, alone or with an element around it. Never use
   * `showModal()`: it covers the label. A page with a header that stays in sight says how high it is in `--a2ui-top`, or
   * the label is behind it.
   *
   * While it is open the dialog stands at the end of the surface, so an event in it does not reach the component's
   * element. Listen on the dialog itself. Null, for a component that has left, does nothing.
   *
   * `pressed` is where the person is again when it closes: the `target` of their press. Without it that is what has the
   * focus now, and Safari gives a button that is pressed with the mouse none.
   */
  openDialog(dialog: HTMLDialogElement | null, pressed?: Element): void;
  /**
   * The address, if the page may load a picture, a sound or a film from it: see `MountOptions.mediaOrigins`. An address
   * goes into an attribute only through here.
   */
  media(address: unknown): string | undefined;
  /** The words that the application gave in place of the package's own: `MountOptions.messages`. */
  readonly messages: Messages | undefined;
  /** The language and the time zone that the standard's functions write in on this page: `ProcessorOptions.locale` and `timeZone`. */
  readonly page: PageLocale;
  /**
   * The text of any value: nothing for null, compact JSON for an object or a list. Use it in an `as` that shows data of
   * any type: the text of an object in the data is made once for all the components that show it, until the data changes.
   */
  text(value: unknown): string;
  /**
   * An id for an element of this instance. No other instance on the page gets the same one. It holds the id of every
   * component around the instance, or a number where that would be more than 1,024 characters. An id that you make of it
   * for each row of a list is as long again, and there may be 10,000 rows.
   */
  domId(part?: string): string;
  /**
   * Tracked: true while the page takes over HTML from the server, which holds nothing that only a browser can know. Draw
   * what the server drew until it turns false.
   */
  adopting(): boolean;
  /** Tells the application what is wrong with what the component was given. `path` names the property, and `detail` is what was thrown. */
  report(report: Pick<A2uiReport, 'code' | 'level' | 'message' | 'path' | 'detail'>): void;
}

export interface MountOptions {
  /**
   * What the application calls the place where an agent draws. It stands above the surface, where no message and no
   * component can change or cover it. The default is `messages.label`, which is "Assistant".
   */
  label?: string;
  /** What stands in for a component that has not arrived or cannot be drawn. Without it: nothing, and one sentence below the surface. */
  fallbacks?: Fallbacks;
  /** The words that the package itself says to a person, in place of its English ones: all of them or some. */
  messages?: Messages;
  /**
   * Where the media of a surface may come from: origins, such as `https://media.example`. With a path that ends in "/",
   * only what is below it. The default is the page's own origin. A list replaces the default. The page's own policy
   * (`img-src`, `media-src`) still applies.
   */
  mediaOrigins?: readonly string[];
  /** What every DOM id of the surface starts with. A page that draws one surface twice gives each its own. */
  idPrefix?: string;
}

/** What `mountSurface` takes beside them. The forms for an agent's questions set it: `RenderContext.verbatim`. */
export interface Verbatim {
  verbatim?: boolean;
}

/** What `renderSurfaces` takes. */
export interface SurfacesOptions extends MountOptions {
  /** The label of one surface, by its id. Where it gives nothing, `label` holds. Two that stand beside each other are told apart by it. */
  labelOf?(surfaceId: string): string | undefined;
}
