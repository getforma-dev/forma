import { describe, expect, it } from 'vitest';
import { ACTION_MESSAGE, A2UI_RENDERER_TO_AGENT_SCHEMA } from '../../src/generated/renderer-to-agent-schema.js';
import { resolveAction, resolveDynamic, type Catalog } from '../../src/engine.js';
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
