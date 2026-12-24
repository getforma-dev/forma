// The one element of a component, which the renderer adds to after the component has made it.
import { isObject } from '../engine/json.js';

/** Which component an element is. The server writes it too. */
export const ID = 'data-a2ui-id';

/**
 * Adds attributes to what a component returned, and calls `ready` with the element once it is there. Throws when that is
 * not one element.
 */
export function dress(node: unknown, attributes: Readonly<Record<string, string>>, ready?: (element: Element) => void): Node {
  if (node instanceof Element) {
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    ready?.(node);
    return node;
  }
  // While core takes over a server's HTML, h() gives a description of the element. Core has no public way to add to one.
  if (isObject(node) && node.type === 'element') {
    const props = node.props as Readonly<Record<string, unknown>> | null;
    const ref = ready && ((element: Element): void => {
      if (typeof props?.ref === 'function') props.ref(element);
      ready(element);
    });
    return { ...node, props: { ...props, ...attributes, ...(ref && { ref }) } } as unknown as Node;
  }
  throw new TypeError('A component must return one element.');
}
