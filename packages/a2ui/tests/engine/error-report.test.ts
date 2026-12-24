import { createEffect, createRoot, createSignal } from '@getforma/core';
import { describe, expect, it } from 'vitest';
import { A2UI_RENDERER_TO_AGENT_SCHEMA, RENDERER_ERROR } from '../../src/generated/renderer-to-agent-schema.js';
import { A2uiError, reportOf, resolveDynamic, toWireError, type A2uiReport, type ReportCode } from '../../src/engine.js';
import { check } from '../../../shared/check.js';
import { local, withFunctions } from '../functions/support.js';
import { bind, components, create, data, evaluationOf, remove, start, startSurface } from './support.js';

const SECRET = 'account 4711';

it('an error report names the path and never a value from the data model', () => {
  const { processor, surface, reports } = startSurface({ dataModel: { user: SECRET, list: [SECRET] } });
  processor.processMessages([
    data('/user/name', SECRET), data('/list/first', SECRET), data('/list/90000', SECRET), data('/x', { constructor: SECRET }), data('/a~b', SECRET),
    data('/deep', Array.from({ length: 45 }).reduce<unknown>(value => ({ value }), SECRET)), data('/a/b/c/d/e/f', Array.from({ length: 45 }).reduce<unknown>(value => ({ value }), SECRET)),
    components({ id: 'a', component: 'Text', '@metadata': { extensions: SECRET } }), components({ id: 'a', component: 'Text', '@accessibility': { live: SECRET } }),
    { version: '1.0', updateDataModel: { surfaceId: 's', path: { secret: SECRET }, value: 1 } },
  ]);
  for (const value of [{ '@path': '/user/~2' }, { '@call': '@index' }, { '@path': { secret: SECRET } }]) {
    try {
      resolveDynamic(value, evaluationOf(surface));
    } catch (error) {
      surface.report(reportOf(error));
    }
  }
  surface.report(reportOf(new Error(SECRET)));
  expect(reports.map(({ code, path }) => [code, path])).toEqual([
    ['DATA_ERROR', '/user/name'], ['DATA_ERROR', '/list/first'], ['DATA_ERROR', '/list/90000'], ['DATA_ERROR', '/x'], ['VALIDATION_FAILED', '/path'],
    ['RECURSION_LIMIT_EXCEEDED', '/a/b/c/d/e/f'],
    ['VALIDATION_FAILED', '/components/0/@metadata/extensions'], ['VALIDATION_FAILED', '/components/0/@accessibility/live'], ['VALIDATION_FAILED', '/path'],
    ['DATA_ERROR', '/user/~2'], ['EXPRESSION_ERROR', undefined], ['EXPRESSION_ERROR', undefined], ['EXECUTION_ERROR', undefined],
  ]);
  for (const report of reports) {
    const sent = toWireError(report);
    expect(JSON.stringify(sent)).not.toContain('4711');
    expect(check(A2UI_RENDERER_TO_AGENT_SCHEMA, RENDERER_ERROR, sent)).toEqual([]);
  }
  // On the page the thrown value is kept, for whoever has to find the cause.
  expect(reports.at(-1)?.detail).toEqual(new Error(SECRET));
});

it('a template or a path made from the data fails without a word of it', () => {
  const typed = 'hunter2';
  const from = (template: string): Record<string, unknown> => ({ '@call': 'formatString', args: { value: template } });
  // An application's function that takes a template out of the data itself.
  const own = local((_, { data: held, resolve }) => resolve({ '@path': `x~${String(held.get('/form/password'))}` }));
  // And some that make a path from it: from an argument, from what they read, and from a part they resolved.
  const get = local(({ code: made }, { data: held }) => held.get(`/prices/${String(made)}`));
  const set = local(({ code: made }, { data: held }) => held.set(`/prices/${String(made)}`, 1));
  const getRead = local((_, { data: held }) => held.get(`x~${String(held.get('/form/password'))}`));
  const getResolved = local((_, { data: held, resolve }) => held.get(`x~${String(resolve({ '@path': '/form/password' }))}`));
  const resolveResolved = local((_, { resolve }) => resolve({ '@path': `x~${String(resolve({ '@path': '/form/password' }))}` }));
  const { surface } = startSurface({ dataModel: { form: { password: typed, code: `x~${typed}`, whole: `\${x~${typed}}` } } }, {
    catalogs: [withFunctions({ own, get, set, getRead, getResolved, resolveResolved })],
  });
  const code = { '@path': '/form/code' };
  const templates: [value: unknown, expected: string][] = [
    [from({ ...from('\\${x~${/form/password}}') } as never), 'DATA_ERROR'],
    [from({ ...from('\\${${/form/password}()}') } as never), 'EXPRESSION_ERROR'],
    [from({ ...from('\\${formatNumber(value: 1, ${/form/password}: 1, decimals: x~${/form/password})}') } as never), 'DATA_ERROR'],
    [from({ '@path': '/form/whole' } as never), 'DATA_ERROR'],
    [from('${formatString(value: /form/whole)}'), 'DATA_ERROR'],
    [{ '@call': 'own', args: {} }, 'DATA_ERROR'],
    [{ '@call': 'get', args: { code } }, 'DATA_ERROR'],
    [{ '@call': 'set', args: { code } }, 'DATA_ERROR'],
    [{ '@call': 'getRead', args: {} }, 'DATA_ERROR'],
    [{ '@call': 'getResolved', args: {} }, 'DATA_ERROR'],
    [{ '@call': 'resolveResolved', args: {} }, 'DATA_ERROR'],
  ];
  for (const [value, expected] of templates) {
    let failure: unknown;
    resolveDynamic(value, evaluationOf(surface, { inAction: true, failed: error => { failure = error; } }));
    const report = { surfaceId: 's', ...reportOf(failure) };
    expect(report, JSON.stringify(value)).toMatchObject({ code: expected, level: 'error', origin: 'message' });
    for (let length = 3; length <= typed.length; length += 1) expect(JSON.stringify(toWireError(report)), JSON.stringify(value)).not.toContain(typed.slice(-length));
    expect(toWireError(report)).not.toHaveProperty('path');
  }
  // Nor does a function repeat what it was given.
  expect(() => resolveDynamic({ '@call': 'formatDate', args: { value: '2026-01-06', format: { '@path': '/form/password' } } }, evaluationOf(surface)))
    .toThrow(/^The format of a date has no field that starts at character 1\./);
  // The page keeps the original.
  let failure: unknown;
  resolveDynamic(templates[0]![0], evaluationOf(surface, { failed: error => { failure = error; } }));
  expect(reportOf(failure)).toMatchObject({ message: 'A part of a template failed.', detail: { path: 'x~hunter2' } });
  // What the agent wrote itself it hears about in full.
  for (const value of [from('${/a~b}'), from('${/form/code} ${/a~b}')]) expect(() => resolveDynamic(value, evaluationOf(surface))).toThrow(expect.objectContaining({ path: '/a~b' }));
  for (const name of ['get', 'set']) {
    expect(() => resolveDynamic({ '@call': name, args: { code: 'a~b' } }, evaluationOf(surface, { inAction: true }))).toThrow(expect.objectContaining({ path: '/prices/a~b' }));
  }
});

describe('what the agent is told', () => {
  const report = (more: Partial<A2uiReport>): A2uiReport => ({ code: 'INTEGRITY_ERROR', level: 'error', origin: 'message', message: 'm', surfaceId: 's', ...more });

  it('is every error that is not the application\'s own, in the shape of the standard', () => {
    expect(toWireError(report({ path: '/x', componentId: 'c', detail: 'local' }))).toEqual({ code: 'INTEGRITY_ERROR', message: 'm', surfaceId: 's', path: '/x' });
    expect(toWireError(report({ origin: 'renderer', code: 'EXECUTION_ERROR' }))).toEqual({ code: 'EXECUTION_ERROR', message: 'm', surfaceId: 's' });
    expect(toWireError(report({ level: 'warning' }))).toBeUndefined();
    expect(toWireError(report({ origin: 'host' }))).toBeUndefined();
  });

  it.each(['VALIDATION_FAILED', 'UNALLOWED_PARENT', 'UNALLOWED_CHILD', 'CATALOG_NOT_FOUND', 'UNKNOWN_COMPONENT_TYPE', 'CYCLIC_REFERENCE'] satisfies ReportCode[])('is a valid message for %s, with a path or without', code => {
    for (const path of ['/components/0', undefined]) {
      const sent = toWireError(report({ code, ...(path !== undefined && { path }) }));
      expect(check(A2UI_RENDERER_TO_AGENT_SCHEMA, RENDERER_ERROR, sent)).toEqual([]);
      expect(sent?.code).toBe(code);
    }
  });
});

describe('a surface', () => {
  // The proof's minor: reports were kept apart by place, so one component in a list reported once for every row.
  it('reports one component and code once, until that component is sent again', () => {
    const { processor, surface, reports } = startSurface({ components: [{ id: 'a', component: 'Text' }, { id: 'b', component: 'Text' }] });
    const fail = (componentId: string | undefined, code: ReportCode): void => surface.report(reportOf(new A2uiError(code, `${componentId} failed`, { componentId })));
    const said = (): string[] => reports.splice(0).map(({ code, componentId }) => `${componentId} ${code}`);
    fail('a', 'EXPRESSION_ERROR');
    fail('a', 'EXPRESSION_ERROR');
    fail('a', 'DATA_ERROR');
    fail('b', 'EXPRESSION_ERROR');
    expect(said()).toEqual(['a EXPRESSION_ERROR', 'a DATA_ERROR', 'b EXPRESSION_ERROR']);
    processor.processMessages(components({ id: 'a', component: 'Text' }));
    fail('a', 'EXPRESSION_ERROR');
    fail('b', 'EXPRESSION_ERROR');
    expect(said()).toEqual(['a EXPRESSION_ERROR']);
    // Without a component there is nothing to tell two reports apart by.
    fail(undefined, 'DATA_ERROR');
    fail(undefined, 'DATA_ERROR');
    expect(said()).toHaveLength(2);
  });

  it('reports a binding that fails on every change once, with its component', () => {
    const { processor, surface, model, reports } = startSurface({ dataModel: { n: 0 }, components: [{ id: 'a', component: 'Text' }] });
    const binding = bind(model, read => {
      read('/n');
      return resolveDynamic([{ '@path': '/a~2' }, { '@path': '/n' }], evaluationOf(surface, { read, failed: error => surface.report(reportOf(error, 'a')) }));
    });
    for (let n = 1; n <= 20; n += 1) processor.processMessages(data('/n', n));
    expect([binding.runs, binding.value]).toEqual([21, [null, 20]]);
    expect(reports).toEqual([{ code: 'DATA_ERROR', level: 'error', origin: 'message', message: expect.any(String), surfaceId: 's', path: '/a~2', componentId: 'a' }]);
    expect(reportOf(new Error('x'), 'a')).toMatchObject({ code: 'EXECUTION_ERROR', componentId: 'a' });
    expect(reportOf(new A2uiError('DATA_ERROR', 'x', { componentId: 'inner' }), 'a')).toMatchObject({ componentId: 'inner' });
    expect(reportOf(new Error('x'))).not.toHaveProperty('componentId');
    binding.dispose();
  });

  it('does not make the effect that reports depend on what a listener reads', () => {
    const { processor, surface } = startSurface();
    const [shown, setShown] = createSignal(0);
    processor.onReport(() => { shown(); });
    let runs = 0;
    createRoot(() => createEffect(() => { runs += 1; surface.report(reportOf(new A2uiError('DATA_ERROR', 'x'))); }));
    setShown(1);
    expect(runs).toBe(1);
  });
});

// The proof's minor: a throw of the application was filed as a message that failed validation.
describe('a callback of the application that throws', () => {
  const thrown = new Error('from the application');
  const host = (surfaceId: string): A2uiReport => ({ code: 'EXECUTION_ERROR', level: 'error', origin: 'host', message: 'A callback of the application threw.', surfaceId, detail: thrown });
  const boom = (): never => { throw thrown; };

  it('is reported as the application\'s, and what was applied stays', () => {
    const { processor, reports } = start();
    const seen: string[] = [];
    processor.onSurfaceCreated(boom);
    processor.onSurfaceCreated(({ id, dataModel }) => { seen.push(id); dataModel.subscribe('/a', boom); });
    processor.onSurfaceDeleted(boom);
    processor.onSurfaceDeleted(id => seen.push(`${id} is gone`));
    processor.processMessages([create('s', { dataModel: { a: 1 } }), data('/a', 2)]);
    const surface = processor.surface('s')!;
    expect(surface.dataModel.get('/a')).toBe(2);
    surface.onDisposed(boom);
    processor.processMessages([remove(), create('t')]);
    expect(processor.surfaceIds()).toEqual(['t']);
    expect(seen).toEqual(['s', 's is gone', 't']);
    expect(reports).toEqual([host('s'), host('s'), host('s'), host('s'), host('t')]);
    expect(reports.map(toWireError)).toEqual(Array(5).fill(undefined));
  });

  it('is reported for an action too, and the other listeners still get it', () => {
    const { processor, surface, reports, actions } = startSurface();
    processor.onAction(boom);
    surface.dispatch({ name: 'go', surfaceId: 's', sourceComponentId: 'b', timestamp: '', context: {} });
    expect([actions.length, reports]).toEqual([1, [host('s')]]);
  });

  it('while it listens to reports is told to the others once, and does not go round', () => {
    const { processor, reports } = start();
    processor.onReport(boom);
    expect(() => processor.processMessages('nonsense')).not.toThrow();
    expect(reports.map(({ code, origin }) => [code, origin])).toEqual([['VALIDATION_FAILED', 'message'], ['EXECUTION_ERROR', 'host']]);
  });
});
