/**
 * Stands in for `@getforma/a2ui` in the tests of a generated page, until `renderer/compiled.ts` has `component` and
 * `createCatalog`. Everything else is the package's own. The two signatures are those of DEFINITION.md section 5, and
 * `createCatalog` makes what the engine checks with, so a page's table, places and rules are tested as they will run.
 */
import type { Catalog, CatalogParts, ComponentEntry, Parts } from '../../src/index.js';

export * from '../../src/index.js';

export const component = <P>(parts: Parts<P>): Parts<P> => parts;

export const createCatalog = ({ id, schema, components, document }: CatalogParts): Catalog & Pick<CatalogParts, 'document'> => ({
  id, protocolVersion: '1.0', functions: {}, document,
  components: Object.fromEntries(Object.entries(components).map(([name, { at, allowedParents, allowedChildren, ...impl }]): [string, ComponentEntry] =>
    [name, { table: { schema, at, ...(allowedParents && { allowedParents }), ...(allowedChildren && { allowedChildren }) }, impl }])),
});
