// The Basic Catalog: the table that checks each of its components, and what draws those that are built. FORMA-488 writes
// the tables and the views together, and FORMA-489 to FORMA-492 complete the views.
import type { Catalog, ComponentEntry } from '../engine/catalog.js';
import { own } from '../engine/json.js';
import { A2UI_BASIC_SCHEMA as schema, BASIC_COMPONENT } from '../generated/basic-schema.js';
import { compiled, type CompiledParts } from '../renderer/compiled.js';
import type { ComponentImplementation } from '../renderer/types.js';
import { Button } from './Button.js';
import { Card } from './Card.js';
import { Column } from './Column.js';
import { List } from './List.js';
import { Row } from './Row.js';
import { Text } from './Text.js';

export const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

const PARTS: Readonly<Record<string, CompiledParts>> = {
  Text: { draw: Text }, Row: { draw: Row }, Column: { draw: Column }, List: { draw: List }, Card: { draw: Card }, Button: { draw: Button, press: 'action' },
};

/** The standard's Basic Catalog. Give it to a `MessageProcessor`, and the page can draw the surfaces that name it. */
export const basicCatalog: Catalog<ComponentImplementation> = {
  id: BASIC_CATALOG_ID,
  protocolVersion: '1.0',
  components: Object.fromEntries(Object.entries(schema[BASIC_COMPONENT]?.m ?? {}).map(([name, at]): [string, ComponentEntry<ComponentImplementation>] => {
    const parts = own(PARTS, name);
    return [name, { table: { schema, at }, ...(parts && { impl: compiled(parts, { schema, at }) }) }];
  })),
  // The 14 standard functions join here with FORMA-478.
  functions: {},
};
