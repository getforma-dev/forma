import { createEffect, createRoot } from '@getforma/core';
import { describe, expect, it } from 'vitest';
import { check } from '../../../shared/check.js';
import { resolveAction, type Metadata } from '../../src/engine.js';
import { formaExtension } from '../../src/engine/metadata.js';
import { ACTION_MESSAGE, A2UI_RENDERER_TO_AGENT_SCHEMA } from '../../src/generated/renderer-to-agent-schema.js';
import { basicCatalog } from '../conformance/catalogs.js';
import { components, create, evaluationOf, start, startSurface } from './support.js';

/** Nothing in here may be read as a binding, a call, a reserved key or a prototype. */
const STRANGE = JSON.parse(`{ "dev_getforma_key": { "version": 1, "path": "id" }, "com_unknown": { "@path": "/secret", "@if": 1, "a/b~c": [null, { "@call": "nope" }], "__proto__": { "x": 1 } },
  "__proto__": { "polluted": true }, "constructor": 1, "größe": null, "a2ui_trace": "" }`) as Record<string, unknown>;
const text = (more: Record<string, unknown> = {}) => ({ id: 'root', component: 'Text', text: 'x', ...more });

describe('metadata of a message', () => {
  it('a Forma extension travels through an upstream-shaped message unchanged, beside extensions that nobody knows', () => {
    const { processor, reports } = start({ catalogs: [basicCatalog()], validation: undefined });
    const metadata = { extensions: STRANGE };
    processor.processMessages([create('s', { catalogId: basicCatalog().id, metadata }), components(text({ '@metadata': metadata }))]);
    expect(reports).toEqual([]);
    const surface = processor.surface('s')!;
    const kept = [surface.metadata(), surface.component('root').property('@metadata'), surface.component('root').definition()!['@metadata']];
    // As text, because a matcher passes over a key that is called __proto__.
    for (const each of kept) expect(JSON.stringify(each)).toBe(JSON.stringify(metadata));
    expect(formaExtension(surface.component('root').property('@metadata') as Metadata, 'key')).toEqual({ version: 1, path: 'id' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('is replaced as a whole and cleared, and wakes nobody who reads a setting', () => {
    const { processor, surface } = startSurface();
    const seen: unknown[] = [];
    let texts = 0;
    createRoot(() => {
      createEffect(() => { seen.push(surface.component('root').property('@metadata')); });
      createEffect(() => { surface.component('root').property('text'); texts += 1; });
    });
    const [a, b] = [{ extensions: { com_a: 1, com_b: 1 } }, { extensions: { com_b: 2 } }];
    for (const metadata of [a, a, b, undefined]) processor.processMessages(components(text(metadata && { '@metadata': metadata })));
    expect(seen).toEqual([undefined, a, b, undefined]);
    expect(texts).toBe(2);
  });

  it.each([
    ['a name that is no identifier', { extensions: { 'com-example': 1 } }, '/extensions/com-example'], ['an empty name', { extensions: { '': 1 } }, '/extensions/'],
    ['a name with characters of a path', { extensions: { 'a/b~c': 1 } }, '/extensions/a~1b~0c'], ['a key beside the extensions', { owner: 'me' }, '/owner'],
    ['extensions that are a list', { extensions: [] }, '/extensions'], ['nothing', null, ''],
  ])('with %s is refused, on a surface and on a component, and what was there stays', (_, metadata, path) => {
    const { processor, surface, reports } = startSurface({ metadata: { extensions: { com_a: 1 } } }, { validation: undefined });
    const before = { extensions: { com_b: 1 } };
    processor.processMessages([create('two', { metadata }), components({ id: 'a', component: 'Text', '@metadata': metadata })]);
    expect(reports.map(({ code, level, path }) => [code, level, path])).toEqual([['VALIDATION_FAILED', 'error', `/metadata${path}`], ['VALIDATION_FAILED', 'error', expect.stringMatching(/^\/components\/0/)]]);
    expect([processor.surfaceIds(), surface.metadata()]).toEqual([['s'], { extensions: { com_a: 1 } }]);
    const known = startSurface();
    known.processor.processMessages([components(text({ '@metadata': before })), components(text({ '@metadata': metadata }))]);
    expect([known.codes(), known.surface.component('root').property('@metadata')]).toEqual([[['VALIDATION_FAILED', 's']], before]);
    expect(known.reports[0]!.path).toBe(`/components/0/@metadata${path}`);
  });
});

describe('metadata of an action', () => {
  const action = { event: { name: 'go' } };

  it('is what the page attaches, as a copy, and never what the component was sent with', () => {
    const { processor, surface } = startSurface();
    processor.processMessages(components(text({ '@metadata': { extensions: { com_sent: 1 } } })));
    expect(resolveAction(action, 'root', evaluationOf(surface))).not.toHaveProperty('metadata');
    const extensions = { com_example_signature: { by: ['me'] } };
    const sent = resolveAction(action, 'root', evaluationOf(surface), { extensions });
    expect(check(A2UI_RENDERER_TO_AGENT_SCHEMA, ACTION_MESSAGE, { version: '1.0', action: sent })).toEqual([]);
    extensions.com_example_signature.by.push('you');
    expect(sent!.metadata).toEqual({ extensions: { com_example_signature: { by: ['me'] } } });
  });

  it.each([[{ extensions: { 'com-example': 1 } }, '/metadata/extensions/com-example'], [{ signature: 1 }, '/metadata/signature'], [null, '/metadata']])('that is %j is refused, and nothing is sent', (metadata, path) => {
    const { surface } = startSurface();
    expect(() => resolveAction(action, 'b', evaluationOf(surface), metadata as Metadata)).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', path, componentId: 'b' }));
  });
});

it('an extension of Forma is read by its version, and any other is passed over', () => {
  const read = (extension: unknown) => formaExtension({ extensions: { dev_getforma_key: extension } }, 'key');
  expect(read({ version: 1, path: 'id' })).toEqual({ version: 1, path: 'id' });
  for (const other of [{ version: 2, path: 'id' }, { path: 'id' }, 'id', null, [1]]) expect(read(other)).toBeUndefined();
  expect([formaExtension(undefined, 'key'), formaExtension({}, 'key'), formaExtension({ extensions: { key: { version: 1 } } }, 'key')]).toEqual([undefined, undefined, undefined]);
});
