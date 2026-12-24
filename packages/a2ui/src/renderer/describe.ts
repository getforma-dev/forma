// Reads back what a view shows, for tests: the tree of instances, held against the elements on the page.
import { ID } from './element.js';
import type { Instance, InstanceState } from './kernel.js';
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
  if (element.parentNode === null) return undefined;
  return describe(instances(), elementsIn(element))[0];
}

function describe(instances: readonly Instance[], elements: Element[]): ViewNode[] {
  // A position that its component took down keeps its last instances. They have left the page, and one that failed never was on it.
  const nodes = instances.filter(({ released, state }) => !released || state === 'failed').map(({ componentId: id, type, state, scope, positions }): ViewNode => {
    const node: ViewNode = { id, state, ...(scope.index !== undefined && { index: scope.index }), ...(type !== undefined && { type }) };
    if (state !== 'resolved') return node;
    const element = elements.shift();
    if (element?.getAttribute(ID) !== id) throw new Error(`"${id}" is not on the page where it should be`);
    if (positions.size === 0) return { ...node, element, text: element.textContent };
    return { ...node, element, children: describe([...positions.values()].flatMap(position => position()), elementsIn(element)) };
  });
  if (elements.length > 0) throw new Error(`"${elements[0]?.getAttribute(ID)}" is on the page and in no position`);
  return nodes;
}
