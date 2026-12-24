// The Text of the Basic Catalog with its Markdown drawn, for a page that names it in `createBasicCatalog`.
import { createEffect, h } from '@getforma/core';
import { sameStart, toText } from '../engine/coerce.js';
import type { ComponentImplementation } from '../renderer/types.js';
import { readMarkdown, type MarkdownElement } from './markdown.js';

/** A longer text is drawn as it was written. */
const MAX_READ = 100_000;
/** What an element counts for, in characters. So one surface has room for 10,000 of them, as it has for components. */
const ELEMENT = 1_000;

/**
 * Text that shows headings, lists, emphasis and code. It is made of elements and text nodes. HTML in the text is shown as
 * it is written, a picture as its description, and a link as its words, without its address.
 */
export const richText: ComponentImplementation = {
  render(context) {
    const variant = context.prop('variant');
    const read = context.prop('text', (value, count) => {
      const text = toText(value);
      count(text.length);
      return { text, nodes: text.length > MAX_READ ? [text] : readMarkdown(text, () => count(ELEMENT)) };
    });
    const fill = (place: Element): void => {
      let drawn: readonly ChildNode[] = [];
      createEffect(() => { if (!context.adopting()) drawn = redraw(place, drawn, read()?.nodes ?? []); });
    };
    // A server draws the plain text, and that stands until the page has taken it over.
    return h('span', { class: 'a2ui-text', 'data-variant': () => (variant() === 'caption' ? 'caption' : 'body'), ref: fill }, () => (context.adopting() ? read()?.text ?? '' : ''));
  },
};

type Nodes = MarkdownElement['nodes'];

/**
 * Makes `drawn`, the last nodes in `place`, into `nodes`. What stays an element of the same kind, or a text, stays the
 * same node. So in a text that grows a person keeps what they selected, and one who hears it is told what was added.
 */
function redraw(place: Element, drawn: readonly ChildNode[], nodes: Nodes): readonly ChildNode[] {
  for (const node of drawn.slice(nodes.length)) node.remove();
  return nodes.map((node, index) => {
    const now = drawn[index];
    if (typeof node === 'string' && now instanceof Text) {
      const same = sameStart(now.data, node);
      if (same < Math.max(now.length, node.length)) now.replaceData(same, now.length - same, node.slice(same));
      return now;
    }
    if (typeof node === 'object' && now instanceof Element && now.localName === node.tag && now.getAttribute('start') === startOf(node)) {
      redraw(now, [...now.childNodes], node.nodes);
      return now;
    }
    const made = nodeOf(node);
    if (now === undefined) place.append(made);
    else now.replaceWith(made);
    return made;
  });
}

const startOf = ({ start }: MarkdownElement): string | null => (start === undefined ? null : String(start));

function nodeOf(node: MarkdownElement | string): ChildNode {
  if (typeof node === 'string') return document.createTextNode(node);
  const element = document.createElement(node.tag);
  const start = startOf(node);
  if (start !== null) element.setAttribute('start', start);
  redraw(element, [], node.nodes);
  return element;
}
