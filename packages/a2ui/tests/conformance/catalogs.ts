// The catalogs a case runs with.
import { functions } from '../../src/basic/functions.js';
import type { Catalog } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { isFields, readUpstreamJson, type Case, type Fields } from './suites.js';

const BASIC = 'catalogs/basic/v1/catalog.json';
/** The Basic Catalog of 0.9 is not vendored. The one thing a case asks of it is its id and its version. */
const NOT_VENDORED: Record<string, Fields> = {
  'catalogs/basic/v0_9/catalog.json': { catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json', protocolVersion: 'v0.9' },
};

const loaded = new Map<string, Catalog>();
export function catalogAt(path: string): Catalog {
  let catalog = loaded.get(path);
  if (catalog === undefined) {
    catalog = catalogFromDocument(NOT_VENDORED[path] ?? readUpstreamJson(path));
    // The document says what the functions are. The package says what they do.
    if (path === BASIC) catalog = { ...catalog, functions };
    loaded.set(path, catalog);
  }
  return catalog;
}

/** The Basic Catalog: the components of its published document, and the functions of the package. */
export const basicCatalog = (): Catalog => catalogAt(BASIC);

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Every catalog id that a `createSurface` in the case names. */
function idsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(idsIn);
  if (!isFields(value)) return [];
  const { createSurface } = value;
  if (isFields(createSurface) && typeof createSurface.catalogId === 'string') return [createSurface.catalogId];
  return Object.values(value).flatMap(idsIn);
}

const expectsCatalogError = (testCase: Case): boolean =>
  [testCase, ...list(testCase.steps)].some(part => isFields(part) && isFields(part.expectError) && part.expectError.category === 'CatalogError');

/**
 * What the case declares. A `createSurface` that names an id nobody declared gets the Basic Catalog under that id,
 * because upstream writes placeholders there, unless the case is about a catalog that is not found. A component or a
 * call may name it `basic`, as upstream does in two cases.
 */
export function catalogsFor(testCase: Case, messages: unknown): Catalog[] {
  const documents = [testCase.catalog, ...list(testCase.catalogs)]
    .filter(isFields)
    .map(document => (isFields(document.catalogSchema) ? { ...document, ...document.catalogSchema } : document))
    .filter(document => document.catalogId !== undefined);
  const catalogs = [...list(testCase.catalogPaths).map(path => catalogAt(String(path))), ...documents.map(catalogFromDocument)];
  if (!expectsCatalogError(testCase)) {
    const ids = [...idsIn(messages), ...(JSON.stringify(messages).includes('"catalogId":"basic"') ? ['basic'] : [])];
    for (const id of ids) if (!catalogs.some(catalog => catalog.id === id)) catalogs.push({ ...basicCatalog(), id });
  }
  return catalogs;
}
