/** The catalog "Forma Data": a figure and a table for data that an application placed. */
import { createCatalog, type Catalog, type ComponentImplementation, type RenderContext } from '@getforma/a2ui';
import { createEffect } from '@getforma/core';
import { figureValues } from './Figure.js';
import { parts } from './generated/page.js';
import { createWriter } from './said.js';
import { tableValues } from './Table.js';
import type { Words } from './words.js';

export type { Words } from './words.js';
export type { FigureComponent, TableComponent, Dataset } from './generated/types.js';

export const DATA_CATALOG_ID = parts.id;

/**
 * The catalog, with the application's words in place of its English ones. Give it to a `MessageProcessor` beside the
 * Basic Catalog, and link `@getforma/a2ui-data/data.css`.
 */
export function createDataCatalog({ words = {} }: { readonly words?: Words } = {}): Catalog<ComponentImplementation> {
  // One for both components, which write the same numbers. Its formats are kept with this catalog.
  const writer = createWriter(new Map());
  const later: Readonly<Record<string, object>> = { Figure: figureValues(words, writer), Table: tableValues(words, writer) };
  return createCatalog({ ...parts, root: weigh, components: Object.fromEntries(Object.entries(parts.components).map(([name, part]) => [name, { ...part, ...(Object.hasOwn(later, name) && { later: later[name] }) }])) });
}

/** The catalog in English. */
export const dataCatalog: Catalog<ComponentImplementation> = /* @__PURE__ */ createDataCatalog();

/** The share of the free room in a Row or a Column, as every component of the Basic Catalog has it. */
function weigh(element: Element, context: RenderContext): void {
  const weight = context.prop<number>('weight');
  let before: number | undefined;
  createEffect(() => {
    const now = weight();
    if (now !== before) (element as HTMLElement).style.flexGrow = String(now ?? '');
    before = now;
  });
}
