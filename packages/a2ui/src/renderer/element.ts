// The one element of a component, which the renderer adds to after the component has made it.
import { isObject } from '../engine/json.js';

/** Which component an element is. The server writes it too. */
export const ID = 'data-a2ui-id';

/**
 * Adds attributes, and listeners under names such as `onClick`, to what a component returned. Throws when that is not
 * one element.
 */
export function dress(node: unknown, props: Readonly<Record<string, string | ((event: Event) => void)>>): Node {
  if (node instanceof Element) {
    for (const [name, value] of Object.entries(props)) {
      if (typeof value === 'string') node.setAttribute(name, value);
      else node.addEventListener(name.slice(2).toLowerCase(), value);
    }
    return node;
  }
  // While core takes over a server's HTML, h() gives a description of the element. Core has no public way to add to one.
  if (isObject(node) && node.type === 'element') return { ...node, props: { ...(node.props as object | null), ...props } } as unknown as Node;
  throw new TypeError('A component must return one element.');
}
