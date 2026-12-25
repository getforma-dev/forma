// The names without "@" that early drafts of 1.0 gave the envelope of a component.
import { describe, expect, it } from 'vitest';
import { FORMA_VALIDATION, STRICT_VALIDATION } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { page, type Sent } from './support.js';

const label = { $ref: 'common_types.json#/$defs/DynamicString' };
const checkable = { allOf: [{ $ref: 'common_types.json#/$defs/Checkable' }] };
const catalog = (catalogId: string, components: Record<string, Record<string, unknown>>) => catalogFromDocument({
  catalogId, protocolVersion: '1.0', functions: {},
  components: Object.fromEntries(Object.entries(components).map(([name, { allOf, ...properties }]) => [name, { type: 'object', ...(allOf !== undefined && { allOf }), properties: { component: { const: name }, ...properties } }])),
});
const CATALOGS = [
  catalog('one', { Label: { label }, Field: { label, ...checkable }, Pager: { metadata: { type: 'string' }, catalogId: {}, checks: { type: 'number' }, accessibility: { type: 'boolean' } } }),
  catalog('two', { Label: { label, metadata: { type: 'string' } }, Other: { catalogId: { type: 'integer' } } }),
];
const metadata = { extensions: { com_a: { '@path': '/not/read' } } };
const checks = [{ condition: { '@path': '/ok' }, message: 'm' }];

/** What a component is stored as, or the refusal. */
function sent(component: Omit<Sent, 'id'>, { inUpdate = true, validation = STRICT_VALIDATION, catalogId = 'one' as string | undefined } = {}) {
  const { errors, processor, send } = page(validation, CATALOGS);
  const list = [{ id: 'root', ...component }];
  const create = (components?: unknown[]) => ({ version: '1.0', createSurface: { surfaceId: 's', ...(catalogId !== undefined && { catalogId }), ...(components && { components }) } });
  send(...(inUpdate ? [create(), { version: '1.0', updateComponents: { surfaceId: 's', components: list } }] : [create(list)]));
  const { id: _, ...stored } = processor.surface('s')?.component('root').definition() ?? { id: 'root', component: '' };
  return errors().length > 0 ? errors() : [stored, processor.surface('s')?.component('root').catalog()?.id];
}

describe.each([['an update', true], ['a new surface', false]])('in %s', (_, inUpdate) => {
  it.each([
    ['all four are read', { component: 'Field', metadata, checks, accessibility: { label: 'l' } }, { component: 'Field', '@metadata': metadata, '@checks': checks, '@accessibility': { label: 'l' } }, 'one'],
    ['a catalog is named, and reads the others: there `metadata` is a setting', { component: 'Label', catalogId: 'two', metadata: 'page-2', accessibility: {} }, { component: 'Label', '@catalogId': 'two', metadata: 'page-2', '@accessibility': {} }, 'two'],
    ['the default catalog reads `catalogId`, also when the one it names has such a setting', { component: 'Other', catalogId: 'two' }, { component: 'Other', '@catalogId': 'two' }, 'two'],
    ['a setting of that name stays one', { component: 'Pager', metadata: 'p', catalogId: 'nowhere', checks: 1, accessibility: true }, { component: 'Pager', metadata: 'p', catalogId: 'nowhere', checks: 1, accessibility: true }, 'one'],
    ['a setting stands beside the envelope', { component: 'Pager', metadata: 'p', '@metadata': metadata }, { component: 'Pager', metadata: 'p', '@metadata': metadata }, 'one'],
  ] as const)('%s', (_, component, stored, from) => {
    expect(sent(component, { inUpdate })).toEqual([stored, from]);
  });

  it('a surface without a default catalog has it named by the older key', () => {
    expect(sent({ component: 'Label', catalogId: 'one' }, { inUpdate, catalogId: undefined })).toEqual([{ component: 'Label', '@catalogId': 'one' }, 'one']);
  });

  it.each([
    ['both names at once', { component: 'Label', metadata, '@metadata': metadata }, ['VALIDATION_FAILED', '/components/0/metadata']],
    ['a catalog under both names', { component: 'Label', catalogId: 'one', '@catalogId': 'one' }, ['VALIDATION_FAILED', '/components/0/catalogId']],
    ['a catalog that is not here', { component: 'Label', catalogId: 'nowhere' }, ['CATALOG_NOT_FOUND', '/components/0']],
    ['a catalog id that is no text', { component: 'Label', catalogId: 7 }, ['VALIDATION_FAILED', '/components/0/@catalogId']],
    ['metadata that is none', { component: 'Label', metadata: 'text' }, ['VALIDATION_FAILED', '/components/0/@metadata']],
    ['checks on a component that takes none', { component: 'Label', checks }, ['INVALID_RESERVED_KEY', '/components/0/@checks']],
    ['a type that is no text', { component: { toString: 1 }, metadata }, ['VALIDATION_FAILED', '/components/0/component']],
    ['a type named like a member of every object', { component: 'constructor', metadata }, ['VALIDATION_FAILED', '/components/0/component']],
  ])('%s is refused', (_, component, [code, path]) => {
    for (const validation of [STRICT_VALIDATION, FORMA_VALIDATION]) expect(sent(component as unknown as Sent, { inUpdate, validation })).toEqual([[code, path, 's']]);
  });
});

it('only the envelope has older names: inside a setting they are data', () => {
  const { reports, send, processor } = page(STRICT_VALIDATION, [catalog('one', { Label: { label: {} } })]);
  const value = { metadata, catalogId: 'x', checks: 1 };
  send({ version: '1.0', createSurface: { surfaceId: 's', catalogId: 'one', components: [{ id: 'root', component: 'Label', label: { ...value, metadata: {} } }] } });
  expect(reports).toEqual([]);
  expect(processor.surface('s')!.component('root').property('label')).toEqual({ ...value, metadata: {} });
});

it('what the caller sent is not changed', () => {
  const component = { id: 'root', component: 'Label', metadata };
  const { send, reports } = page(STRICT_VALIDATION, CATALOGS);
  send({ version: '1.0', createSurface: { surfaceId: 's', catalogId: 'one', components: [component] } });
  expect([reports, component]).toEqual([[], { id: 'root', component: 'Label', metadata }]);
});
