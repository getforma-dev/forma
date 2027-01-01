import { describe, expect, it } from 'vitest';
import { worked } from '../../../ag-ui/tests/processor-time.js';
import { ACTION_MESSAGE, A2UI_RENDERER_TO_AGENT_SCHEMA } from '../../src/generated/renderer-to-agent-schema.js';
import { resolveAction, resolveDynamic, type Catalog } from '../../src/engine.js';
import { MAX_ACTION_BYTES } from '../../src/engine/limits.js';
import { check } from '../../../shared/check.js';
import { CATALOG, components, evaluationOf, startSurface } from './support.js';

const NOW = new Date('2026-12-18T10:11:12.345Z');
const other: Catalog = { ...CATALOG, id: 'urn:test:other' };
const started = () => startSurface({ dataModel: { rows: [{ id: 'first' }, { id: 'second' }], note: 'from the data' } }, { now: () => NOW, catalogs: [CATALOG, other] });

it('a plain property named event is data', () => {
  const { surface } = started();
  const evaluation = evaluationOf(surface);
  // As upstream's `event_property_is_not_an_action` has it: a text, an item of a list, and an object with something beside the event.
  for (const value of ['picked', [{ label: 'Red', event: 'red' }, 'Blue'], { event: { name: 'go' }, label: 'Go' }]) {
    expect(resolveDynamic(value, evaluation)).toEqual(value);
    expect(() => resolveAction(value, 'select', evaluation)).toThrow(/must be an object with one property/);
  }
  expect(resolveAction({ event: { name: 'go' } }, 'select', evaluation)).toMatchObject({ name: 'go' });
});

describe('an event', () => {
  it('has its context read from the data when it happens, in the scope of its row', () => {
    const { surface, model } = started();
    const evaluation = evaluationOf(surface, { scope: { path: '/rows/1', index: 1 } });
    const action = { event: { name: 'select_row', context: { id: { '@path': 'id' }, n: 1, row: { '@path': '' }, at: { '@call': '@index' }, gone: { '@path': '/nothing' }, tags: [{ '@path': 'id' }] } } };
    const first = resolveAction(action, 'open', evaluation);
    expect(first).toEqual({
      name: 'select_row', surfaceId: 's', sourceComponentId: 'open', timestamp: '2026-12-18T10:11:12.345Z',
      context: { id: 'second', n: 1, row: { id: 'second' }, at: 1, tags: ['second'] },
    });
    expect(Object.keys(first!.context)).not.toContain('gone');
    expect(check(A2UI_RENDERER_TO_AGENT_SCHEMA, ACTION_MESSAGE, { version: '1.0', action: first })).toEqual([]);
    // What was sent is a copy.
    model.set('/rows/1/id', 'renamed');
    expect(first!.context.row).toEqual({ id: 'second' });
    expect(resolveAction(action, 'open', evaluation)!.context.id).toBe('renamed');
  });

  it('may carry a sentence, and names the catalog of its component when it is not the surface\'s', () => {
    const { processor, surface } = started();
    processor.processMessages(components({ id: 'own', component: 'Button' }, { id: 'foreign', component: 'Button', '@catalogId': other.id }));
    const action = { event: { name: 'explain', userMessage: { '@path': '/note' } } };
    expect(resolveAction(action, 'own', evaluationOf(surface))).toEqual({ name: 'explain', userMessage: 'from the data', surfaceId: 's', sourceComponentId: 'own', timestamp: NOW.toISOString(), context: {} });
    expect(resolveAction(action, 'foreign', evaluationOf(surface))).toMatchObject({ catalogId: other.id });
  });

  it('goes without its sentence when that is null, nothing or empty', () => {
    const { surface } = startSurface({ dataModel: { note: null, empty: '' } });
    for (const userMessage of [{ '@path': '/note' }, { '@path': '/missing' }, { '@path': '/empty' }, '']) {
      const action = resolveAction({ event: { name: 'go', userMessage } }, 'b', evaluationOf(surface));
      expect(action).toMatchObject({ name: 'go' });
      expect(action).not.toHaveProperty('userMessage');
    }
  });

  it('resolves its context in order and then its sentence, so the first failure is the one that is told', () => {
    const { surface } = started();
    const failing = (name: string): unknown => ({ '@call': name });
    const event = { name: 'go', userMessage: failing('sentence'), context: { a: failing('first'), b: failing('second') } };
    expect(() => resolveAction({ event }, 'b', evaluationOf(surface))).toThrow(/"first"/);
    expect(() => resolveAction({ event: { ...event, context: {} } }, 'b', evaluationOf(surface))).toThrow(/"sentence"/);
  });

  it('holds 50,000 values and 1 MiB, counted before they are copied', () => {
    const { surface, model } = started();
    const evaluation = evaluationOf(surface);
    const send = (context: Record<string, unknown>, userMessage?: unknown) => resolveAction({ event: { name: 'go', context, userMessage } }, 'b', evaluation);
    const tooLarge = expect.objectContaining({ code: 'RECURSION_LIMIT_EXCEEDED' });
    const bound = (count: number, path: string) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, { '@path': path }]));
    // The context, each list and the sentence count too.
    model.set('/list', Array.from({ length: 9_998 }, () => 0));
    expect(JSON.stringify(send(bound(5, '/list'))!.context).length).toBeLessThan(MAX_ACTION_BYTES);
    model.set('/list/9998', 0);
    expect(() => send(bound(5, '/list'))).toThrow(tooLarge);
    // A list of a list costs one copy of what it holds: 5,000 times 20,000 values would be 100 million.
    const begun = worked();
    expect(() => send(bound(5_000, '/list'))).toThrow(tooLarge);
    expect(worked() - begun).toBeLessThan(2_000);

    // What it carries is never more than its bytes as JSON, in any script and with every escape.
    for (const [character, bytes] of [['x', 1], ['"', 2], ['\u20ac', 3], ['\u{1F600}', 4]] as const) {
      const text = (length: number) => { model.set('/text', character.repeat(length)); return { text: { '@path': '/text' } }; };
      const fits = Math.floor((MAX_ACTION_BYTES - 50) / bytes);
      const sent = JSON.stringify(send(text(fits))!.context);
      expect(new TextEncoder().encode(sent).length, character).toBeLessThanOrEqual(MAX_ACTION_BYTES);
      expect(() => send(text(fits + 50)), character).toThrow(tooLarge);
      // The sentence counts with the context.
      expect(() => send(text(Math.ceil(fits / 2) + 50), { '@path': '/text' }), character).toThrow(tooLarge);
    }
  });

  it.each([
    [undefined, 'INVALID_ACTION'], ['go', 'INVALID_ACTION'], [{}, 'INVALID_ACTION'], [{ name: 'x' }, 'INVALID_ACTION'], [{ event: 'x' }, 'INVALID_ACTION'], [{ event: { name: 5 } }, 'INVALID_ACTION'],
    [{ event: { name: 'x', context: ['a'] } }, 'INVALID_ACTION'], [{ event: { name: 'x', userMessage: { '@path': '/rows' } } }, 'INVALID_ACTION'],
    [{ event: { name: 'x', context: { a: { '@path': '/~2' } } } }, 'DATA_ERROR'], [{ event: { name: 'x', context: { a: { '@call': 'nothing' } } } }, 'EXPRESSION_ERROR'],
    [{ functionCall: { '@call': 'openUrl', args: {} } }, 'EXPRESSION_ERROR'],
  ])('that is %j fails as %s', (action, code) => {
    const { surface } = started();
    expect(() => resolveAction(action, 'b', evaluationOf(surface))).toThrow(expect.objectContaining({ code }));
  });
});
