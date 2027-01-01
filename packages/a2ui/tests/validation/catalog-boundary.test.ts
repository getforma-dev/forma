// What an agent may name: the catalogs the page was built with, and what is in them (AS-2).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIVE_VALIDATION, toWireError, type Catalog } from '../../src/engine.js';
import { A2UI_BASIC_SCHEMA, OPEN_URL_CALL } from '../../src/generated/basic-schema.js';
import { check } from '../../../shared/check.js';
import { basicCatalog } from '../conformance/catalogs.js';
import { box, CATALOG, create, page, text, update } from './support.js';

afterEach(() => vi.unstubAllGlobals());

it("a component type outside the surface's catalogs refuses the whole message", () => {
  const { processor, reports, send } = page();
  send(create([text('root')]), update(box('root', 'a'), { id: 'a', component: 'Script', src: 'https://example.com/x.js' }));
  expect(reports).toEqual([{ code: 'VALIDATION_FAILED', level: 'error', origin: 'message', message: "Unknown component type 'Script': catalog urn:test:tree does not have it.", path: '/components/1/component', componentId: 'a', surfaceId: 's' }]);
  expect(toWireError(reports[0]!)).toMatchObject({ code: 'VALIDATION_FAILED', surfaceId: 's', path: '/components/1/component' });
  const surface = processor.surface('s')!;
  expect([surface.componentIds(), surface.component('root').type(), surface.component('a').type()]).toEqual([['root'], 'Text', undefined]);
});

it('a catalog id the page was not built with is refused and nothing is fetched', () => {
  const fetched = vi.fn();
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Image']) vi.stubGlobal(name, fetched);
  const { processor, errors, send } = page();
  const elsewhere = 'https://example.com/catalog.json';
  send(
    create([text('root')], { catalogId: elsewhere }, 'other'),
    create([text('root')]),
    update({ ...text('a'), '@catalogId': elsewhere }),
    update(text('b', { '@call': 'shout', catalogId: elsewhere, args: { value: 'x' } })),
  );
  expect(errors()).toEqual([['CATALOG_NOT_FOUND', '/catalogId', 'other'], ['CATALOG_NOT_FOUND', '/components/0', 's'], ['CATALOG_NOT_FOUND', '/components/0/text', 's']]);
  expect([processor.surfaceIds(), processor.surface('s')!.componentIds()]).toEqual([['s'], ['root']]);
  expect(fetched).not.toHaveBeenCalled();
});

describe('a component is held to the catalog it names, and to no other', () => {
  const other: Catalog = { ...CATALOG, id: 'urn:test:other', components: { Label: CATALOG.components.Text! }, functions: {} };

  it('so the type and the function of one catalog are not there in another', () => {
    const { processor, errors, send } = page(undefined, [CATALOG, other]);
    send(create([text('root')]), update({ ...text('a'), '@catalogId': other.id }), update({ ...text('b', { '@call': 'shout', catalogId: other.id, args: { value: 1 } }) }));
    expect(errors()).toEqual([['VALIDATION_FAILED', '/components/0/component', 's'], ['VALIDATION_FAILED', '/components/0/text', 's']]);
    expect(processor.surface('s')!.componentIds()).toEqual(['root']);
  });

  it('and a name that every object has is not in it', () => {
    const { errors, send } = page();
    send(create([text('root')]), ...['constructor', 'toString', '__proto__', 'hasOwnProperty'].flatMap(name => [update({ id: 'a', component: name }), update(text('a', { '@call': name, args: {} }))]));
    expect(errors()).toEqual(Array.from({ length: 4 }, () => [['VALIDATION_FAILED', '/components/0/component', 's'], ['VALIDATION_FAILED', '/components/0/text', 's']]).flat());
  });
});

describe('a call is checked where it stands, also inside another and inside plain data', () => {
  it.each([
    ['an argument of the wrong type', { '@call': 'formatNumber', args: { value: { '@call': 'length', args: { value: 3, min: 1 } } } }, '/components/0/text/args/value/args/value'],
    ['an argument that is missing', { '@call': 'formatString', args: { value: { '@call': 'pluralize', args: { value: 1 } } } }, '/components/0/text/args/value/args/other'],
    ['a function that is not there', { '@call': 'formatString', args: { value: { '@call': 'evaluate', args: {} } } }, '/components/0/text/args/value'],
    ['an address that is none', { '@call': 'openUrl', args: { url: 'not an address' } }, '/components/0/text/args/url'],
  ])('%s', (_name, call, path) => {
    const catalog = basicCatalog();
    const { errors, send } = page(undefined, [catalog]);
    send(create([text('root')], { catalogId: catalog.id }), update(text('a', call)));
    expect(errors()).toEqual([['VALIDATION_FAILED', path, 's']]);
  });

  it.each([
    'https://de.wikipedia.org/wiki/Käse', 'https://example.com/?q={x}', 'https://example.com/a|b', 'https://example.com/%zz', 'mailto:me@example.com', 'x:',
  ])('and %s is an address, which the policy of openUrl judges when it is clicked', url => {
    const call = { '@call': 'openUrl', args: { url } };
    const catalog = basicCatalog();
    const { errors, send } = page(undefined, [catalog]);
    send(create([text('root', call)], { catalogId: catalog.id }));
    expect([errors(), check(A2UI_BASIC_SCHEMA, OPEN_URL_CALL, call)]).toEqual([[], []]);
  });

  it.each(['', 'example.com', '/a', 'https://example.com/a b', ' https://example.com', 'https://example.com\n', '1x:a'])('and %j is none', url => {
    const call = { '@call': 'openUrl', args: { url } };
    const catalog = basicCatalog();
    const { errors, send } = page(undefined, [catalog]);
    send(create([text('root', call)], { catalogId: catalog.id }));
    expect([errors(), check(A2UI_BASIC_SCHEMA, OPEN_URL_CALL, call).map(({ path }) => path)]).toEqual([[['VALIDATION_FAILED', '/components/0/text/args/url', 's']], ['/args/url']]);
  });

  it('and a function for the agent alone is refused with any settings', () => {
    const agentOnly: Catalog = { ...CATALOG, functions: { shout: { ...CATALOG.functions.shout!, allowedCallers: 'agentOnly' } } };
    const { errors, send } = page(PERMISSIVE_VALIDATION, [agentOnly]);
    send(create([text('root', [{ deep: { '@call': 'shout', args: { value: 1 } } }])]));
    expect(errors()).toEqual([['VALIDATION_FAILED', '/components/0/text/0/deep', 's']]);
  });
});

it('upstream\'s permissive settings let an unknown type and an unknown function through, and no unknown setting', () => {
  const { processor, errors, reports, send } = page(PERMISSIVE_VALIDATION);
  send(create([box('root', 'a', 'b'), { id: 'a', component: 'Script' }, text('b', { '@call': 'evaluate', args: {} })]));
  expect([reports, processor.surface('s')!.componentIds()]).toEqual([[], ['root', 'a', 'b']]);
  send(update({ ...text('b'), color: 'red' }), update({ id: 'a', component: 'Script', '@future': 1 }), update({ id: 'c', component: 'not a name' }));
  expect(errors()).toEqual([['VALIDATION_FAILED', '/components/0/color', 's'], ['INVALID_RESERVED_KEY', '/components/0/@future', 's'], ['VALIDATION_FAILED', '/components/0/component', 's']]);
});
