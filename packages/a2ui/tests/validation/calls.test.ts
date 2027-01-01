// One judge for a call: what a message may bring and what the page may run (engine/check.ts, checkCall).
import { describe, expect, it, vi } from 'vitest';
import { newBudget, resolveDynamic, type Catalog } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { create, page, text, update, type Sent } from './support.js';

const types = 'common_types.json#/$defs/';
const mode = { enum: ['home', 'help'] };
/** An object of settings that says nothing of other names, as most catalogs write one. */
const open = { type: 'object', properties: { mode } };
const settings = {
  open, closed: { ...open, additionalProperties: false }, list: { type: 'array', items: open }, words: { type: 'object', additionalProperties: { type: 'string' } },
  either: { anyOf: [{ type: 'string' }, open] }, label: { $ref: `${types}DynamicString` }, any: {},
};
const go = vi.fn((args: unknown) => args);
const declared = catalogFromDocument({
  catalogId: 'urn:test:calls', protocolVersion: '1.0',
  components: {
    Text: { type: 'object', properties: { component: { const: 'Text' }, text: { $ref: `${types}DynamicValue` } }, required: ['component'] },
    Panel: { type: 'object', properties: { component: { const: 'Panel' }, action: { $ref: `${types}Action` }, ...settings }, required: ['component'] },
  },
  functions: {
    go: { type: 'object', returnType: 'any', properties: { '@call': { const: 'go' }, args: { type: 'object', properties: settings, additionalProperties: false } }, required: ['@call', 'args'] },
    agent: { type: 'object', returnType: 'any', allowedCallers: 'agentOnly', properties: { '@call': { const: 'agent' }, args: {} }, required: ['@call'] },
  },
});
const catalog: Catalog = { ...declared, functions: Object.fromEntries(Object.entries(declared.functions).map(([name, entry]) => [name, { ...entry, execute: go }])) };
const DATA = { o: { mode: 'admin' }, s: 'text' };
const o = { '@path': '/o' };
const call = (args?: unknown, more: Record<string, unknown> = {}): Record<string, unknown> => ({ '@call': 'go', ...(args !== undefined && { args }), ...more });

function surface() {
  const { processor, errors, reports, send } = page(undefined, [catalog]);
  send(create([text('root')], { catalogId: catalog.id, dataModel: DATA }));
  return { errors, reports, send, surface: processor.surface('s')! };
}

/** The place of what is wrong with a call in a message, from the call. */
function refusedAt(value: unknown): string | undefined {
  const { errors, send } = surface();
  send(update(text('a', value)));
  expect(errors().length).toBeLessThan(2);
  return errors()[0]?.[1]?.replace('/components/0/text', '');
}

/** The sentence of the failure when it runs. */
function failsWith(value: unknown): string | undefined {
  const { surface: model } = surface();
  let failure: string | undefined;
  resolveDynamic(value, { surface: model, scope: { path: '/' }, read: path => model.dataModel.get(path), isUserActivated: false, inAction: false, budget: newBudget(), failed: error => { failure = (error as Error).message; } });
  return failure;
}

describe('a call is judged alike in a message and when it runs', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['a setting of a wrong value', call({ open: { mode: 'bad' } }), '/args/open/mode'],
    ['a binding for an open object', call({ open: o }), '/args/open/@path'],
    ['a call for an open object', call({ open: call({}) }), '/args/open/@call'],
    ['a binding for a closed object', call({ closed: o }), '/args/closed/@path'],
    ['a binding for an item of a list', call({ list: [{}, o] }), '/args/list/1/@path'],
    ['a binding for an object of words', call({ words: o }), '/args/words/@path'],
    ['a binding for the object of a union', call({ either: o }), '/args/either/@path'],
    ['a binding for all arguments', call(o), '/args/@path'],
    ['a call for all arguments', call(call({})), '/args'],
    ['a list for all arguments', call([]), '/args'],
    ['no arguments', call(), '/args'],
    ['an argument that is no name', call({ 'a b': 1 }), '/args/a b'],
    ['a function that its catalog does not have', call({}, { '@call': 'nothing' }), ''],
    ['a function for the agent', call({}, { '@call': 'agent' }), ''],
    ['a system function that is not there', call({}, { '@call': '@foo' }), '/@call'],
    ['a function without a name', call({}, { '@call': '' }), '/@call'],
    ['a catalog that the page does not have', call({}, { catalogId: 'urn:none' }), ''],
    ['a catalog that is no text', call({}, { catalogId: 3 }), '/catalogId'],
  ])('%s is refused', (_name, value, place) => {
    expect(refusedAt(value)).toBe(place);
    go.mockClear();
    expect(failsWith(value)).toBeTypeOf('string');
    expect(go).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>, unknown]>([
    ['settings as they are declared', call({ open: { mode: 'home', newer: 1 }, closed: {}, list: [{ mode: 'help' }], words: { a: 'b' }, either: 'a' }), { open: { mode: 'home', newer: 1 }, closed: {}, list: [{ mode: 'help' }], words: { a: 'b' }, either: 'a' }],
    ['a binding where the table has one, or says nothing', call({ label: { '@path': '/s' }, any: o }), { label: 'text', any: { mode: 'admin' } }],
    ['a call where the table has a binding', call({ label: call({ any: 1 }) }), { label: '{"any":1}' }],
  ])('%s are taken', (_name, value, result) => {
    expect([refusedAt(value), failsWith(value)]).toEqual([undefined, undefined]);
    go.mockClear();
    failsWith(value);
    expect(go.mock.lastCall?.[0]).toEqual(result);
  });

  it('and differently in one point: a name that the table does not have refuses a message, and is passed over when the call runs', () => {
    const value = call({ closed: { newer: 1 }, newer: 2 });
    expect([refusedAt(value), failsWith(value)]).toEqual(['/args', undefined]);
  });
});

describe('a binding where a component has an object of settings', () => {
  const panel = (more: Record<string, unknown>): Sent => ({ id: 'a', component: 'Panel', ...more });
  it.each<[string, Record<string, unknown>, string]>([
    ['an open object', { open: o }, 'open/@path'], ['an open object, by a call', { open: call({}) }, 'open/@call'], ['a closed object', { closed: o }, 'closed/@path'],
    ['an item of a list', { list: [{}, o] }, 'list/1/@path'], ['an object of words', { words: o }, 'words/@path'], ['with a path that is none', { words: { '@path': '/a~b' } }, 'words/@path'], ['the object of a union', { either: o }, 'either/@path'],
    ['the context of an event', { action: { event: { name: 'x', context: o } } }, 'action/event/context/@path'],
  ])('is refused, whatever the settings let through: %s', (_name, more, place) => {
    const { errors, reports, send, surface: model } = surface();
    send(update(panel(more)));
    expect(errors()).toEqual([['INVALID_RESERVED_KEY', `/components/0/${place}`, 's']]);
    expect(reports[0]!.message).toBe(`Component "a" has a binding where its schema has none: components/0/${place.slice(0, -6)}`);
    expect(model.componentIds()).toEqual(['root']);
  });

  it('is taken where the table has one or says nothing', () => {
    const { reports, send, surface: model } = surface();
    const more = { open: { mode: 'home', newer: o }, any: o, label: o, action: { event: { name: 'x', context: { a: o } } } };
    send(update(panel(more)), update({ ...panel({ action: { functionCall: call({}) } }), id: 'b' }));
    expect([reports, model.component('a').definition(), model.componentIds()]).toEqual([[], panel(more), ['root', 'a', 'b']]);
  });
});

it('an id, a name or a surface that is no text is refused as such, also one that cannot be made a text', () => {
  const none = { toString: 1 };
  const { reports, send } = surface();
  send(update({ ...text('a'), id: none as unknown as string }), update({ id: 'a', component: none as unknown as string }), update(text('a', call({}, { '@call': none }))), { version: '1.0', updateComponents: { surfaceId: none, components: [text('a')] } });
  expect(reports.map(({ code, path }) => [code, path])).toEqual([['VALIDATION_FAILED', '/components/0/id'], ['VALIDATION_FAILED', '/components/0/component'], ['VALIDATION_FAILED', '/components/0/text/@call'], ['VALIDATION_FAILED', '/surfaceId']]);
});
