import type { Catalog, SurfaceModel, ValidationConfig } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { start } from '../engine/support.js';

const children = { $ref: 'common_types.json#/$defs/ChildList' };
const child = { $ref: 'common_types.json#/$defs/ComponentId' };
const value = { $ref: 'common_types.json#/$defs/DynamicValue' };

/** `Box` holds a list or one child, `Text` a value, and `Cell` goes only into a `Grid`, which takes nothing else. */
export const CATALOG: Catalog = catalogFromDocument({
  catalogId: 'urn:test:tree', protocolVersion: '1.0',
  components: {
    Box: { type: 'object', properties: { component: { const: 'Box' }, children, child, title: value } },
    Text: { type: 'object', properties: { component: { const: 'Text' }, text: value }, required: ['component', 'text'] },
    Grid: { type: 'object', allowedChildren: ['Cell'], properties: { component: { const: 'Grid' }, children } },
    Cell: { type: 'object', allowedParents: ['Grid'], properties: { component: { const: 'Cell' }, child } },
  },
  functions: { shout: { type: 'object', returnType: 'string', properties: { '@call': { const: 'shout' }, args: { type: 'object', properties: { value }, required: ['value'], additionalProperties: false } }, required: ['@call', 'args'] } },
});

export type Sent = Record<string, unknown> & { id: string; component: string };
export const text = (id: string, value: unknown = id): Sent => ({ id, component: 'Text', text: value });
export const box = (id: string, ...children: string[]): Sent => ({ id, component: 'Box', children });
export const rowsOf = (id: string, componentId: string, path: string): Sent => ({ id, component: 'Box', children: { componentId, path } });
export const create = (components: Sent[] | undefined, body: Record<string, unknown> = {}, surfaceId = 's') => ({ version: '1.0', createSurface: { surfaceId, catalogId: CATALOG.id, ...(components && { components }), ...body } });
export const update = (...components: Sent[]) => ({ version: '1.0', updateComponents: { surfaceId: 's', components } });
export const data = (path: string, value: unknown) => ({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } });

/** A processor with these settings, by default those of a Forma app. */
export function page(validation?: ValidationConfig, catalogs: readonly Catalog[] = [CATALOG]) {
  const started = start({ catalogs, validation });
  const errors = () => started.reports.filter(({ level }) => level === 'error').map(({ code, path, surfaceId }) => [code, path, surfaceId]);
  return { ...started, errors, send: (...messages: unknown[]) => started.processor.processMessages(messages) };
}

/** Everything that can be read from a surface. */
export const contentsOf = (surface: SurfaceModel) => structuredClone({ components: surface.componentIds().map(id => surface.component(id).definition()), data: surface.dataModel.get('/') });
