// Reads back what a view shows, for tests: the tree of instances, held against the elements on the page.
import { ID } from './element.js';
import type { InstanceState, Position } from './kernel.js';
import type { SurfaceView } from './mount.js';

/** One place of a surface where a component is referenced. */
export interface ViewNode {
  id: string;
  /** `resolved` is drawn. For the others nothing is on the page that takes space. */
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

/** The instances under `parent` that are inside no other one, in the order of the page. */
function elementsIn(parent: Element): Element[] {
  return [...parent.children].flatMap(child => (child.hasAttribute(ID) ? [child] : elementsIn(child)));
}

/** The tree that a view shows, or undefined for a view that was disposed. Throws when the page does not show what the renderer holds. */
export function describeView({ element, instances }: SurfaceView): ViewNode | undefined {
  return element.parentNode === null ? undefined : describe([instances], element)[0];
}

/** What the positions of one component hold, in the order of the page, held against the elements inside it. */
function describe(positions: readonly Position[], inside: Element): ViewNode[] {
  const elements = new Set(elementsIn(inside));
  const found = positions.map(position => {
    const { start } = position;
    // A position that its component took down keeps its last instances. They have left the page, and one that failed never was on it.
    const instances = position().filter(({ released, state }) => !released || state === 'failed');
    let last = start;
    const nodes = instances.map(({ componentId: id, type, state, scope, positions }): ViewNode => {
      const node: ViewNode = { id, state, ...(scope.index !== undefined && { index: scope.index }), ...(type !== undefined && { type }) };
      if (state !== 'resolved') return node;
      do last = last?.nextSibling; while (last instanceof Comment);
      if (!(last instanceof Element) || last.getAttribute(ID) !== id) throw new Error(`"${id}" is not on the page where it should be`);
      elements.delete(last);
      if (positions.size === 0) return { ...node, element: last, text: last.textContent };
      return { ...node, element: last, children: describe([...positions.values()], last) };
    });
    return { start, nodes };
  }).filter(({ nodes }) => nodes.length > 0);
  const [extra] = elements;
  if (extra !== undefined) throw new Error(`"${extra.getAttribute(ID)}" is on the page and in no position`);
  const before = (a?: Node | null, b?: Node | null): boolean => !!a && !!b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  return found.sort((a, b) => (before(a.start, b.start) ? -1 : 1)).flatMap(({ nodes }) => nodes);
}
