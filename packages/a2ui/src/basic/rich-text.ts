// The Text of the Basic Catalog with its Markdown drawn, for a page that names it in `createBasicCatalog`.
import { createEffect, h } from '@getforma/core';
import { toText } from '../engine/coerce.js';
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
      let drawn: { said: string; node: Node }[] = [];
      createEffect(() => {
        if (context.adopting()) return;
        const next = (read()?.nodes ?? []).map(node => ({ said: JSON.stringify(node), node }));
        // A text that grows keeps what stands before the change, and with it what a person has selected there.
        let same = 0;
        while (same < drawn.length && drawn[same]!.said === next[same]?.said) same += 1;
        for (const { node } of drawn.splice(same)) (node as ChildNode).remove();
        drawn = [...drawn, ...next.slice(same).map(({ said, node }) => ({ said, node: place.appendChild(nodeOf(node)) }))];
      });
    };
    // A server draws the plain text, and that stands until the page has taken it over.
    return h('span', { class: 'a2ui-text', 'data-variant': () => (variant() === 'caption' ? 'caption' : 'body'), ref: fill }, () => (context.adopting() ? read()?.text ?? '' : ''));
  },
};

function nodeOf(node: MarkdownElement | string): Node {
  if (typeof node === 'string') return document.createTextNode(node);
  const element = document.createElement(node.tag);
  if (node.start !== undefined) element.setAttribute('start', String(node.start));
  for (const inner of node.nodes) element.append(nodeOf(inner));
  return element;
}
