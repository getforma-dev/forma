// The Basic Catalog: the generated parts with the catalog's functions, and what an application puts in place of a part.
import { createEffect } from '@getforma/core';
import type { Catalog } from '../engine/catalog.js';
import { own } from '../engine/json.js';
import { parts } from '../generated/basic-page.js';
import { compiled, createCatalog } from '../renderer/compiled.js';
import type { ComponentParts } from '../renderer/parts.js';
import type { ComponentImplementation, RenderContext } from '../renderer/types.js';
import { functions } from './functions.js';
import { richText } from './rich-text.js';

export const BASIC_CATALOG_ID = parts.id;

/** What an application draws in its own way: a whole component, or the values that a view works out in the page. */
export type BasicReplacement = { readonly impl: ComponentImplementation } | { readonly later: object };

/**
 * Text as it is written, with its `#` and `*`: for `createBasicCatalog({ components: { Text: { impl: plainText } } })`.
 * A server that draws for such a page is told the same: `Views::plain("Text")` of `forma-a2ui`.
 */
export const plainText: ComponentImplementation = /* @__PURE__ */ compiled(parts.schema, parts.components.Text as ComponentParts<never>);

/**
 * The standard's Basic Catalog, with `components` laid over the parts of the same name. What an agent may send stays as
 * the catalog says. Throws for a name that is not one of the 18.
 *
 * Text draws the Markdown that an agent wrote in it, unless `components` has another Text.
 */
export function createBasicCatalog({ components = {} }: { readonly components?: Readonly<Record<string, BasicReplacement>> } = {}): Catalog<ComponentImplementation> {
  const unknown = Object.keys(components).find(name => !Object.hasOwn(parts.components, name));
  if (unknown !== undefined) throw new Error(`"${unknown}" is not a component of the Basic Catalog. There is ${Object.keys(parts.components).join(', ')}.`);
  return createCatalog({
    ...parts, functions, root: weigh,
    components: Object.fromEntries(Object.entries(parts.components).map(([name, part]) => [name, { ...part, ...own({ Text: { impl: richText }, ...components }, name) }])),
  });
}

/** The standard's Basic Catalog. Give it to a `MessageProcessor`, and the page can draw the surfaces that name it. */
export const basicCatalog: Catalog<ComponentImplementation> = /* @__PURE__ */ createBasicCatalog();

/** Every component has a weight, which is its share of the free room in a Row or a Column, and no view draws it. */
function weigh(element: Element, context: RenderContext): void {
  const weight = context.prop<number>('weight');
  let before: number | undefined;
  createEffect(() => {
    const now = weight();
    if (now !== before) (element as HTMLElement).style.flexGrow = String(now ?? '');
    before = now;
  });
}
