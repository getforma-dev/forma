// `from_json`: component instances against one catalog document, through the function the processor checks every message with.
import assert from 'node:assert/strict';
import { STRICT_VALIDATION, type Catalog } from '../../../src/engine.js';
import { checkMessage, refusalOf } from '../../../src/engine/check.js';
import { catalogFromDocument } from '../../../src/testing.js';
import { catalogAt } from '../catalogs.js';
import { isFields, LABELS, onlyKeys, type Case, type Fields } from '../suites.js';

/** The names that a component calls in the catalog `id`. */
function callsInto(value: unknown, id: string): string[] {
  if (value === null || typeof value !== 'object') return [];
  const inside = Object.values(value).flatMap(member => callsInto(member, id));
  return isFields(value) && value.catalogId === id ? [String(value['@call']), ...inside] : inside;
}

/** What is wrong with a component by its catalog alone. A call into another catalog is for that one to judge, so it takes any. */
function refusal(catalog: Catalog, component: Fields): unknown {
  const elsewhere = (id: string): Catalog => ({
    id, protocolVersion: '1.0', components: {},
    functions: Object.fromEntries(callsInto(component, id).map(name => [name, { returnType: 'any' as const, table: { schema: [{}], at: 0 } }])),
  });
  const message = { version: '1.0', updateComponents: { surfaceId: 's', components: [component] } };
  return refusalOf(checkMessage(message, { catalog: id => (id === catalog.id ? catalog : elsewhere(id)), surface: () => ({ catalogId: catalog.id }) }), STRICT_VALIDATION);
}

export function fromJson(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'catalogPath', 'catalog', 'expect'], 'the case');
  const expected = testCase.expect as Fields;
  onlyKeys(expected, ['catalogId', 'protocolVersion', 'components', 'selfContained', 'validComponents', 'invalidComponents'], 'expect');
  // The loader follows every reference in the document, or it throws.
  const catalog = testCase.catalog === undefined ? catalogAt(String(testCase.catalogPath)) : catalogFromDocument(testCase.catalog);
  if (expected.catalogId !== undefined) assert.equal(catalog.id, expected.catalogId);
  if (expected.protocolVersion !== undefined) assert.equal(catalog.protocolVersion, expected.protocolVersion);
  if (expected.components !== undefined) assert.deepEqual(Object.keys(catalog.components), expected.components);
  for (const component of (expected.validComponents ?? []) as Fields[]) assert.equal(refusal(catalog, component), undefined, JSON.stringify(component));
  for (const component of (expected.invalidComponents ?? []) as Fields[]) assert.notEqual(refusal(catalog, component), undefined, JSON.stringify(component));
}
