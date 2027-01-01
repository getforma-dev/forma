// A tree of a page as plain data, and the HTML that a server writes of it. Nothing here needs a browser.

/** A part of a tree as plain data: a text, a mark that a server writes as a comment, or an element. */
export type Plain = string | { readonly mark: string } | Box;
export interface Box { readonly tag: string; readonly attributes: Record<string, string>; readonly children: Plain[] }
export const isBox = (part: Plain | undefined): part is Box => typeof part === 'object' && 'tag' in part;

/** Rule 1 of docs/parity-rules.md: what HTML has no way to write. */
export const clean = (value: unknown): string => String(value).replace(/\r\n?/g, '\n').replaceAll('\0', '\ufffd');

const escape = (value: unknown): string => clean(value).replaceAll('&', '&amp;');
export const asText = (value: unknown): string => escape(value).replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const asAttribute = (value: unknown): string => escape(value).replaceAll('"', '&quot;');

export const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** The tree as a server writes it. */
export function htmlOf(tree: readonly Plain[]): string {
  return tree.map(part => {
    if (typeof part === 'string') return asText(part);
    if (!isBox(part)) return `<!--${part.mark}-->`;
    const { tag, attributes, children } = part;
    const open = `<${tag}${Object.entries(attributes).map(([name, value]) => ` ${name}="${asAttribute(value)}"`).join('')}>`;
    if (VOID.has(tag)) return open;
    // A parser drops the first line end in a text area.
    const start = tag === 'textarea' && typeof children[0] === 'string' && children[0].startsWith('\n') ? '\n' : '';
    return `${open}${start}${htmlOf(children)}</${tag}>`;
  }).join('');
}
