// Reads back what a view shows, for tests: the tree of instances, held against the elements on the page.
import { LAYER } from './dialog.js';
import { ID } from './element.js';
import type { InstanceState, Position } from './kernel.js';
import type { SurfaceView } from './mount.js';

/** One place of a surface where a component is referenced. */
export interface ViewNode {
  id: string;
  /** `resolved` is drawn. For the others nothing is on the page that takes space, unless something stands in for them. */
  state: InstanceState;
  /** The row, for a component in a template. */
  index?: number;
  /** For a component that has arrived. */
  type?: string;
  /** For a component that is drawn. */
  element?: Element;
  /** The text of a component that has no child position. */
  text?: string;
  /** What its child positions hold, in order. */
  children?: ViewNode[];
}

const isLayer = (element: Element): boolean => element.classList.contains(LAYER);

/** The instances under `parent` that are inside no other one, in the order of the page. Without those in a dialog that is open: it stands apart from the component it belongs to. */
function elementsIn(parent: Element): Element[] {
  return [...parent.children].flatMap(child => (child.hasAttribute(ID) ? [child] : isLayer(child) ? [] : elementsIn(child)));
}

/** The tree that a view shows, or undefined for a view that was disposed. Throws when the page does not show what the renderer holds. */
export function describeView({ element, instances }: SurfaceView): ViewNode | undefined {
  if (element.parentNode === null) return undefined;
  const inDialogs = new Set([...element.querySelectorAll('*')].filter(isLayer).flatMap(elementsIn));
  const [root] = describe([instances], element, inDialogs);
  refuse(inDialogs);
  return root;
}

/** Whatever no position has claimed is there without a reason. */
function refuse([extra]: ReadonlySet<Element>): void {
  if (extra !== undefined) throw new Error(`"${extra.getAttribute(ID)}" is on the page and in no position`);
}

/** What the positions of one component hold, in the order of the page, held against the elements inside it and those in the open dialogs. */
function describe(positions: readonly Position[], inside: Element, inDialogs: Set<Element>): ViewNode[] {
  const elements = new Set(elementsIn(inside));
  const found = positions.map(position => {
    let { start } = position;
    // A position that its component took down keeps its last instances. They have left the page, and one that failed never was on it.
    const instances = position().filter(({ released, state }) => !released || state === 'failed');
    let last = start;
    const nodes = instances.map(({ componentId: id, type, state, scope, positions }): ViewNode => {
      const node: ViewNode = { id, state, ...(scope.index !== undefined && { index: scope.index }), ...(type !== undefined && { type }) };
      if (state !== 'resolved') return node;
      // A tree that took over a server's nodes knows no comment to start from, because core hands none out. Its first
      // component is then the first one of that id that no position has claimed yet.
      if (start == null) last = start = [...elements, ...inDialogs].find(element => element.getAttribute(ID) === id);
      // Over comments, and what stands in for the others.
      else do last = last?.nextSibling; while (last && !(last instanceof Element && last.hasAttribute(ID)));
      if (!(last instanceof Element) || last.getAttribute(ID) !== id) throw new Error(`"${id}" is not on the page where it should be`);
      if (!elements.delete(last) && !inDialogs.delete(last)) throw new Error(`"${id}" is on the page in another component`);
      if (positions.size === 0) return { ...node, element: last, text: last.textContent };
      return { ...node, element: last, children: describe([...positions.values()], last, inDialogs) };
    });
    return { start, nodes };
  }).filter(({ nodes }) => nodes.length > 0);
  refuse(elements);
  const before = (a?: Node | null, b?: Node | null): boolean => !!a && !!b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  return found.sort((a, b) => (before(a.start, b.start) ? -1 : 1)).flatMap(({ nodes }) => nodes);
}
