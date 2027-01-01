// Counts what a call did to the page: which components have new elements, which were changed in place, and how many
// were left alone. It only watches the DOM, because to read the renderer in the middle of a call would make it compute
// earlier than without the inspector.
import { ID } from '../renderer/element.js';

/** A component, and how many of its places on the page it is about: a component in a template has one for each row. */
export interface Named { readonly surfaceId: string; readonly id: string; readonly places: number }

/** What a call did. The numbers count places on the page. */
export interface Drawn {
  readonly built: number;
  readonly changed: number;
  readonly left: number;
  readonly gone: number;
  /** The first components of each kind. */
  readonly builtNames: readonly Named[];
  readonly changedNames: readonly Named[];
}

/** Where a surface is on the page. */
export type FrameOf = (surfaceId: string) => Element | undefined;

const MOST_NAMES = 200;
const SURFACE = 'data-a2ui-surface';
const FIELDS = 'input, textarea, select';
/** What the renderer itself switches, for a screen reader and around a dialog. It says nothing about a component. */
const NOISE = new Set(['aria-live', 'inert']);

const componentsIn = (node: Node): Element[] =>
  (node instanceof Element ? [...(node.hasAttribute(ID) ? [node] : []), ...node.querySelectorAll(`[${ID}]`)] : []);
/** What is on the page only while a component is not. */
const isStandIn = (node: Node): boolean => node.nodeType === Node.COMMENT_NODE || (node instanceof Element && node.classList.contains('a2ui-placeholder'));
const ownerOf = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement)?.closest(`[${ID}]`) ?? null;
/** What a field holds, which is in no attribute. */
const heldBy = (field: Element): string => {
  const { value, checked } = field as HTMLInputElement;
  return `${String(checked)} ${value}`;
};

function namesOf(elements: ReadonlySet<Element>): Named[] {
  const names = new Map<string, Named>();
  for (const element of elements) {
    const id = element.getAttribute(ID) ?? '';
    const surfaceId = element.closest(`[${SURFACE}]`)?.getAttribute(SURFACE) ?? '';
    const key = JSON.stringify([surfaceId, id]);
    const places = (names.get(key)?.places ?? 0) + 1;
    if (places > 1 || names.size < MOST_NAMES) names.set(key, { surfaceId, id, places });
  }
  return [...names.values()];
}

export class Meter {
  readonly #frameOf: FrameOf;
  readonly #surfaceIds: () => readonly string[];
  readonly #observer = new MutationObserver(records => this.#add(records));
  #records: MutationRecord[] = [];
  readonly #known = new WeakSet<Element>();
  /** By surface, its frame and how many components it holds. */
  readonly #frames = new Map<string, { readonly frame: WeakRef<Element>; count: number }>();
  readonly #held = new WeakMap<Element, string>();
  #isOpen = false;
  /** Whether a component came or went while no call was open, as in a dialog that a person opened. */
  #isStale = false;

  constructor(surfaceIds: () => readonly string[], frameOf: FrameOf) {
    this.#surfaceIds = surfaceIds;
    this.#frameOf = frameOf;
    // Also what a server drew and the page has yet to take over: the page does not build it.
    for (const component of componentsIn(document.documentElement)) this.#known.add(component);
    this.#find(new Set());
  }

  /** A call begins. What happened to the page before it does not count. */
  begin(): void {
    this.#add(this.#observer.takeRecords());
    if (this.#isStale) for (const known of this.#frames.values()) {
      const components = componentsIn(known.frame.deref() ?? document.createComment(''));
      known.count = components.length;
      for (const component of components) this.#known.add(component);
    }
    this.#isStale = false;
    this.#settle(new Set(), new Set());
    this.#isOpen = true;
    for (const field of this.#fields()) this.#held.set(field, heldBy(field));
  }

  /** What happened since `begin`. */
  end(): Drawn {
    this.#add(this.#observer.takeRecords());
    const [built, changed] = [new Set<Element>(), new Set<Element>()];
    const gone = this.#settle(built, changed);
    for (const field of this.#fields()) {
      const [owner, held] = [ownerOf(field), this.#held.get(field)];
      // Nothing is known of a field in a surface that was found just now.
      if (owner !== null && held !== undefined && !built.has(owner) && held !== heldBy(field)) changed.add(owner);
    }
    this.#records = [];
    this.#isOpen = false;
    let all = 0;
    for (const { count } of this.#frames.values()) all += count;
    return { built: built.size, changed: changed.size, left: all - built.size - changed.size, gone, builtNames: namesOf(built), changedNames: namesOf(changed) };
  }

  stop(): void {
    this.#observer.disconnect();
    this.#records = [];
    this.#frames.clear();
  }

  /** The records between two calls are let go of at once: each holds on to the nodes it is about. */
  #add(records: readonly MutationRecord[]): void {
    if (this.#isOpen) for (const record of records) this.#records.push(record);
    else this.#isStale ||= records.some(({ type }) => type === 'childList');
  }

  *#fields(): Generator<Element> {
    for (const { frame } of this.#frames.values()) yield* frame.deref()?.querySelectorAll(FIELDS) ?? [];
  }

  /** Reads the records, finds the surfaces that came and went, and gives how many components left the page. */
  #settle(built: Set<Element>, changed: Set<Element>): number {
    let gone = 0;
    for (const { type, target, attributeName, addedNodes, removedNodes } of this.#records) {
      if (!target.isConnected || (type === 'attributes' && NOISE.has(attributeName ?? ''))) continue;
      const owner = ownerOf(target);
      if (type !== 'childList') {
        if (owner !== null) changed.add(owner);
        continue;
      }
      for (const node of [...addedNodes, ...removedNodes]) {
        const components = componentsIn(node);
        for (const component of components) {
          if (!component.isConnected) continue;
          // One that was there before has moved.
          (this.#known.has(component) ? changed : built).add(component);
        }
        // A component that comes or goes is no change of the one around it. A text or an element of its own is.
        if (components.length === 0 && owner !== null && !isStandIn(node)) changed.add(owner);
      }
    }
    for (const [id, { frame, count }] of this.#frames) {
      const element = frame.deref();
      if (element?.isConnected) continue;
      gone += count;
      this.#frames.delete(id);
    }
    for (const known of this.#frames.values()) {
      const element = known.frame.deref();
      if (element === undefined) continue;
      let fresh = 0;
      for (const component of built) if (element.contains(component)) fresh += 1;
      const now = this.#records.length === 0 ? known.count : element.querySelectorAll(`[${ID}]`).length;
      gone += known.count + fresh - now;
      known.count = now;
    }
    this.#find(built);
    for (const element of built) this.#known.add(element);
    for (const element of changed) if (built.has(element) || !element.isConnected) changed.delete(element);
    return Math.max(0, gone);
  }

  /** Follows the surfaces that are drawn since the last look. What is in them is new, unless it stood on the page before. */
  #find(built: Set<Element>): void {
    for (const id of this.#surfaceIds()) {
      const frame = this.#frameOf(id);
      if (frame === undefined || !frame.isConnected || this.#frames.get(id)?.frame.deref() === frame) continue;
      const components = componentsIn(frame);
      this.#frames.set(id, { frame: new WeakRef(frame), count: components.length });
      for (const component of components) if (!this.#known.has(component)) {
        this.#known.add(component);
        built.add(component);
      }
      this.#observer.observe(frame, { subtree: true, childList: true, characterData: true, attributes: true });
    }
  }
}
