import { expect, it } from 'vitest';
import { components, create, data, start, startSurface } from './support.js';

const NAMES = ['__proto__', 'constructor', 'prototype'];
const named = (name: string, value: unknown): Record<string, unknown> => JSON.parse(`{${JSON.stringify(name)}: ${JSON.stringify(value)}}`) as Record<string, unknown>;

it.each(NAMES)('a data path, component id or surface id named %s is refused and Object.prototype is unchanged', name => {
  const before = Reflect.ownKeys(Object.prototype);
  const { processor, surface, model, reports } = startSurface({ dataModel: { kept: 1 } });
  processor.processMessages([
    data(`/${name}/polluted`, true), data(`/kept/${name}`, true), data(name === '__proto__' ? '/__proto__' : `/a/${name}/b`, null),
    components({ id: name, component: 'Text' }),
    create(name),
  ]);
  expect(reports.map(({ code, path }) => [code, path])).toEqual([
    ['DATA_ERROR', `/${name}/polluted`], ['DATA_ERROR', `/kept/${name}`], ['DATA_ERROR', name === '__proto__' ? '/__proto__' : `/a/${name}/b`],
    ['VALIDATION_FAILED', '/components/0/id'], ['VALIDATION_FAILED', '/surfaceId'],
  ]);
  for (const read of [() => model.get(`/${name}`), () => model.subscribe(`/${name}/x`, () => {})]) expect(read).toThrow(/Forbidden path segment/);
  expect([model.get('/'), surface.componentIds(), processor.surfaceIds()]).toEqual([{ kept: 1 }, [], ['s']]);
  expect(Reflect.ownKeys(Object.prototype)).toEqual(before);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

it.each(NAMES)('a data key named %s is refused at any level, in an update and in the first data', name => {
  const { processor, model, reports } = startSurface({ dataModel: { kept: 1 } });
  processor.processMessages([data('/', named(name, { polluted: true })), data('/kept', [{ deep: named(name, 1) }])]);
  expect(reports.map(({ code, path }) => [code, path])).toEqual([['DATA_ERROR', '/'], ['DATA_ERROR', '/kept']]);
  expect(model.get('/')).toEqual({ kept: 1 });

  const other = start();
  other.processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', dataModel: named(name, { polluted: true }) } });
  expect([other.codes(), other.processor.surfaceIds()]).toEqual([[['DATA_ERROR', 's']], []]);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

it('a component property with such a name is an ordinary property, and an inherited one is not there', () => {
  const { processor, surface } = startSurface();
  processor.processMessages(components({ id: 'a', component: 'Text', ...named('__proto__', { x: 1 }) }));
  const a = surface.component('a');
  expect([a.property('__proto__'), a.has('constructor'), a.property('toString')]).toEqual([{ x: 1 }, false, undefined]);
  expect(Object.getPrototypeOf(a.definition())).toBe(Object.prototype);
});
