// The Basic Catalog: the tables that check all of it, and what draws the components that are built.
import type { Catalog, ComponentEntry } from '../engine/catalog.js';
import { A2UI_BASIC_SCHEMA as schema, BASIC_COMPONENT } from '../generated/basic-schema.js';
import { compiled, type CompiledComponent } from '../renderer/compiled.js';
import type { ComponentImplementation } from '../renderer/types.js';
import { choice } from './choice.js';
import { display } from './display.js';
import { layout } from './layout.js';

export const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

/** What draws each component. One that is not built yet has its table and no way to be drawn. */
const COMPONENTS: Readonly<Record<string, CompiledComponent<never>>> = { ...display, ...layout, ...choice };

/** The standard's Basic Catalog. Give it to a `MessageProcessor`, and a page can draw surfaces that name it. */
export const basicCatalog: Catalog<ComponentImplementation> = {
  id: BASIC_CATALOG_ID,
  protocolVersion: '1.0',
  components: Object.fromEntries(Object.entries(schema[BASIC_COMPONENT]?.m ?? {}).map(([name, at]): [string, ComponentEntry<ComponentImplementation>] => {
    const component = COMPONENTS[name];
    return [name, { table: { schema, at }, ...(component && { impl: compiled(component, { schema, at }) }) }];
  })),
  // FORMA-478 joins the 14 functions here.
  functions: {},
};
