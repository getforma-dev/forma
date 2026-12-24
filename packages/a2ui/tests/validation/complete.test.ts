// The settings rule by rule, and what is still open when a run ends.
import { describe, expect, it } from 'vitest';
import { FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION, toWireError, type ValidationConfig } from '../../src/engine.js';
import { box, create, page, rowsOf, text, update } from './support.js';

const accepted = (validation: ValidationConfig, ...messages: unknown[]): boolean => {
  const { errors, send } = page(validation);
  send(...messages);
  return errors().length === 0;
};

/** The table of ARCHITECTURE.md, section 4.5: whether each preset lets it through, in the order Forma, permissive, strict. */
it.each([
  ['an unknown type', [create([box('root', 'a'), { id: 'a', component: 'Nope' }])], [false, true, false]],
  ['an unknown function', [create([text('root', { '@call': 'nope' })])], [false, true, false]],
  ['an unknown setting', [create([{ ...text('root'), color: 'red' }])], [false, false, false]],
  ['a cycle', [create([box('root', 'a'), box('a', 'root')])], [false, true, false]],
  ['a child that has not arrived', [create([box('root', 'a')])], [true, true, false]],
  ['a component the root does not reach', [create([text('root'), text('a')])], [true, true, false]],
  ['no root', [create([text('a')])], [true, true, false]],
  ['an unknown message', [{ version: '1.0', repaint: {} }], [true, false, false]],
  ['an unknown property of a message', [create([text('root')], { newer: 1 })], [true, true, false]],
  ['one id twice', [create([text('root'), text('root')])], [false, false, false]],
  ['no components yet', [create(undefined)], [true, true, true]],
])('%s', (_name, messages, expected) => {
  expect([FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION].map(validation => accepted(validation, ...messages))).toEqual(expected);
});

it('the presets cannot be changed', () => {
  for (const preset of [FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION]) expect(Object.isFrozen(preset)).toBe(true);
});

it('a message of an unknown kind is ignored with a warning, and changes nothing', () => {
  const { processor, reports, send } = page();
  send({ version: '1.0', repaint: { surfaceId: 's' } }, create([text('root')]));
  expect(reports).toEqual([{ code: 'VALIDATION_FAILED', level: 'warning', origin: 'message', message: "action 'repaint' is not supported in protocol version 1.0.", surfaceId: 's' }]);
  expect(reports.map(toWireError)).toEqual([undefined]);
  expect(processor.surfaceIds()).toEqual(['s']);
});

describe('a Forma page takes a surface that is still arriving', () => {
  it('in any order, one component at a time', () => {
    const { processor, reports, send } = page();
    send(create(undefined), update(text('c', { '@call': '@index' })), update(rowsOf('b', 'c', '/rows')), update(box('a', 'b', 'late')), update(box('root', 'a')), update(text('late')));
    processor.complete();
    expect([reports, processor.surface('s')!.componentIds().sort()]).toEqual([[], ['a', 'b', 'c', 'late', 'root']]);
  });
});

describe('complete()', () => {
  it('reports a child that did not arrive, a component that nothing reaches and a missing root', () => {
    const { processor, reports, send } = page();
    send(create([box('root', 'a', 'b'), box('a', 'c'), text('lost'), box('lost_too', 'inside'), text('inside')]), create([text('x')], {}, 't'), create(undefined, {}, 'empty'));
    expect(reports).toEqual([]);
    processor.complete();
    expect(reports.map(({ code, level, origin, surfaceId, componentId }) => [code, level, origin, surfaceId, componentId])).toEqual([
      ...['root', 'a', 'lost', 'lost_too', 'inside'].map(id => ['INTEGRITY_ERROR', 'error', 'message', 's', id]), ['INTEGRITY_ERROR', 'error', 'message', 't', 'root'],
    ]);
    expect(reports.map(({ message }) => message)).toEqual([
      "Dangling reference: component 'root' references non-existent component 'b' in field 'children[1]'.", "Dangling reference: component 'a' references non-existent component 'c' in field 'children[0]'.",
      ...['lost', 'lost_too', 'inside'].map(id => `Component '${id}' is not reachable from 'root'.`), "Missing root component: no component has the id 'root'.",
    ]);
    expect(toWireError(reports[0]!)).toEqual({ code: 'INTEGRITY_ERROR', message: reports[0]!.message, surfaceId: 's' });
  });

  it('is silent about a component that a later message left behind, in that run or in a later one', () => {
    const { processor, reports, send } = page();
    // A placeholder that the same run replaces, with what was in it.
    send(create([box('root', 'loading'), box('loading', 'spinner'), text('spinner')]), update(box('root', 'content'), text('content')));
    processor.complete();
    send(update(box('root', 'other'), text('other')));
    processor.complete();
    expect(reports).toEqual([]);
    // Sent again, and to nowhere, it is this run's own mistake.
    send(update(text('loading')));
    processor.complete();
    expect(reports.map(({ componentId }) => componentId)).toEqual(['loading']);
  });

  it('is for one surface when it is told which, says a thing once, and says it again when the component comes again', () => {
    const { processor, reports, send } = page();
    send(create([box('root', 'a')]), create([box('root', 'a')], {}, 't'));
    processor.complete('t');
    processor.complete('none');
    expect(reports.map(({ surfaceId }) => surfaceId)).toEqual(['t']);
    processor.complete();
    processor.complete();
    expect(reports.map(({ surfaceId }) => surfaceId)).toEqual(['t', 's']);
    send(update(box('root', 'a')));
    processor.complete();
    expect(reports.map(({ surfaceId }) => surfaceId)).toEqual(['t', 's', 's']);
  });

  it('does nothing with settings that do not ask for it, and is bounded', () => {
    const open = page(PERMISSIVE_VALIDATION);
    open.send(create([box('root', 'a')]));
    open.processor.complete();
    expect(open.reports).toEqual([]);
    const { processor, reports, send } = page();
    send(create([text('root'), ...Array.from({ length: 5_000 }, (_, index) => text(`c${index}`))]));
    processor.complete();
    expect(reports).toHaveLength(100);
  });
});

it('one call may have settings of its own, and a rule it leaves out is strict', () => {
  const { processor, errors, send } = page();
  processor.processMessages(create([box('root', 'late')]), { validationConfig: {} });
  processor.processMessages(create([box('root', 'late')]), { validationConfig: { allowDanglingReferences: true } });
  expect([errors(), processor.surfaceIds()]).toEqual([[['INTEGRITY_ERROR', '/components/0/children/0', 's']], ['s']]);
  // The strict call sees the whole surface, not only what it brings.
  processor.processMessages(update(text('a')), { validationConfig: { allowOrphanComponents: true } });
  expect(errors()).toHaveLength(2);
  send(update(text('a')));
  expect(errors()).toHaveLength(2);
});
