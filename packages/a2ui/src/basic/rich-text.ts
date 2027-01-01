// The Text of the Basic Catalog, with the Markdown that an agent wrote in it drawn.
import { createEffect, h } from '@getforma/core';
import { sameStart } from '../engine/coerce.js';
import type { ComponentImplementation } from '../renderer/types.js';
import { append, readMarkdown, type MarkdownElement } from './markdown.js';

/** A longer text is drawn as it was written. */
const MAX_READ = 100_000;
/** What an element counts for, in characters. So one surface has room for 10,000 of them, as it has for components. */
const ELEMENT = 1_000;

type Nodes = MarkdownElement['nodes'];

/**
 * Text that shows headings, lists, emphasis and code. It is made of elements and text nodes. HTML in the text is shown as
 * it is written, a picture as its description, and a link as its words, without its address. A text that is one
 * paragraph of words is one text in the `span`, and where HTML takes no block every text is its words on lines. In a
 * question to a person nothing is read: they agree to what was written.
 */
export const richText: ComponentImplementation = {
  render(context) {
    const variant = context.prop('variant');
    const read = context.prop('text', (value, count): Nodes | undefined => {
      // Nothing was sent, or the data has nothing there.
      if (value == null) return undefined;
      // As core writes a text, so that what a server wrote of it is what stands here.
      const text = context.text(value).replaceAll('\0', '\ufffd');
      count(text.length);
      if (context.verbatim || text.length > MAX_READ) return [text];
      // The first element is counted when it is drawn: a paragraph that is alone and has only words is none.
      let made = 0;
      const blocks = readMarkdown(text, () => { if (made++) count(ELEMENT); });
      const words = inLine(blocks);
      if (context.phrasing || (!blocks[1] && (blocks[0] as MarkdownElement | undefined)?.tag === 'p' && isText(words))) return words;
      if (made) count(ELEMENT);
      return blocks;
    });
    // A text without words is one empty text, and a text that is not there is none, as in the view.
    const nodes = (): Nodes => { const now = read(); return now ? (now.length ? now : ['']) : []; };
    // A server writes one text into a place of its own, as it does for the view, or the elements as they stand
    // (docs/design/agent-ui/SSR.md section 2). The page describes the same, and goes on from those nodes.
    const served = context.adopting() ? nodes() : undefined;
    const held = served && isText(served);
    const fill = (place: Element): void => {
      let drawn: readonly ChildNode[] = held ? [] : [...place.childNodes];
      createEffect(() => { if (!context.adopting()) drawn = redraw(place, drawn, held && isText(nodes()) ? [] : nodes()); });
    };
    return h('span', { class: 'a2ui-text', 'data-variant': () => (variant() === 'caption' ? 'caption' : 'body'), ref: fill },
      ...(held ? [() => (isText(nodes()) ? nodes()[0] ?? '' : '')] : (served ?? []).map(made)));
  },
};

/** Whether it is one text, or nothing: what stands in an element without an element of its own. */
const isText = (nodes: Nodes): boolean => !nodes[1] && typeof (nodes[0] ?? '') === 'string';

/** The words of each block on a line of their own, with their emphasis and their code: what stands where HTML takes no block. */
function inLine(nodes: Nodes, into: Nodes = []): Nodes {
  for (const node of nodes) {
    if (typeof node === 'string' || /^[esc]/.test(node.tag)) append(into, [node]);
    else {
      // A list is no line: its items are.
      if (into[0] !== undefined && !/l$/.test(node.tag)) append(into, ['\n']);
      inLine(node.nodes, into);
    }
  }
  return into;
}

/** An element with what stands in it: what core holds a server's node against, and on a page that draws, the node. */
const made = (node: MarkdownElement | string): unknown => (typeof node === 'string' ? node : h(node.tag, { start: node.start }, ...node.nodes.map(made)));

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
    // A list that begins at 1 says no number, and no other element has one.
    if (typeof node === 'object' && now instanceof Element && now.localName === node.tag && ((now as HTMLOListElement).start ?? 1) === (node.start ?? 1)) {
      redraw(now, [...now.childNodes], node.nodes);
      return now;
    }
    const next = (typeof node === 'string' ? document.createTextNode(node) : made(node)) as ChildNode;
    if (now === undefined) place.append(next);
    else now.replaceWith(next);
    return next;
  });
}
