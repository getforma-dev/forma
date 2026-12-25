// What a case expects, compared with what the engine did.
import assert from 'node:assert/strict';
import { coerce, evaluateChecks, newBudget, resolveDynamic, toWireError, type A2uiReport, type Evaluation, type MessageProcessor, type ReportCode, type Scope, type SurfaceModel } from '../../src/engine.js';
import { isFields, onlyKeys, type Fields } from './suites.js';

/** Upstream's language-neutral categories. Its harness guide makes integrity and recursion failures kinds of validation failure. */
const CATEGORIES: Record<string, ReportCode[]> = {
  DataError: ['DATA_ERROR'],
  CatalogError: ['CATALOG_NOT_FOUND', 'CATALOG_ERROR'],
  ExpressionError: ['EXPRESSION_ERROR'],
  RecursionError: ['RECURSION_LIMIT_EXCEEDED'],
  IntegrityError: ['INTEGRITY_ERROR', 'RECURSION_LIMIT_EXCEEDED'],
  ValidationError: ['VALIDATION_FAILED', 'UNALLOWED_PARENT', 'UNALLOWED_CHILD', 'INVALID_RESERVED_KEY', 'INTEGRITY_ERROR', 'RECURSION_LIMIT_EXCEEDED'],
};

/**
 * Cases that a refusal for another cause would satisfy, because upstream gives them no path. In each the component names
 * its catalog, and it is a call inside it that cannot be resolved. So the report must point into the component.
 */
export const REFUSES_THE_CALL: ReadonlySet<string> = new Set([
  'test_v10_function_call_without_catalog_id_on_surface_without_default_errors',
  'test_v10_nested_call_in_args_on_surface_without_default_errors',
  'test_v10_call_in_index_args_on_surface_without_default_errors',
  'test_v10_call_without_catalog_id_on_surface_without_default_errors_without_strict_mode',
]);

/**
 * A component that names a catalog by the older bare `catalogId` belongs to that catalog, and does not keep the key as a
 * property. What upstream expects is there wherever the component went, so every step that refuses nothing is checked.
 * Where the case expects the component to have a `catalogId`, its schema declares one, and the key names no catalog.
 */
export function assertRoutes(messages: unknown, expect: unknown, processor: Pick<MessageProcessor, 'surface'>, where: string): void {
  const surfaces = isFields(expect) && isFields(expect.surfaces) ? expect.surfaces : {};
  for (const message of [messages].flat()) {
    const body = isFields(message) ? message.updateComponents ?? message.createSurface : undefined;
    if (!isFields(body) || !Array.isArray(body.components)) continue;
    const surfaceId = String(body.surfaceId);
    const expected = Object.entries((surfaces[surfaceId] as Fields | undefined)?.components ?? {}) as [string, Fields][];
    for (const { id, catalogId } of body.components as Fields[]) {
      // A list names its components by their id, an object by its key.
      if (catalogId === undefined || expected.some(([key, properties]) => (properties.id ?? key) === id && 'catalogId' in properties)) continue;
      const component = processor.surface(surfaceId)?.component(String(id));
      assert.equal(component?.catalog()?.id, catalogId, `${where}: the catalog of component ${String(id)}`);
      assert.equal(component?.has('catalogId'), false, `${where}: component ${String(id)} keeps catalogId as a property`);
    }
  }
}

export function codesFor(category: unknown): ReportCode[] {
  const codes = CATEGORIES[String(category)];
  assert(codes, `the harness knows no error category ${JSON.stringify(category)}`);
  return codes;
}

/**
 * The expected error must be the only error of its step: a second one means that the engine also refused something else.
 * Its wording is upstream's, so it is matched only where nothing else in the case names the cause.
 */
export function assertError(expected: unknown, reports: readonly A2uiReport[], where: string): void {
  const error: Fields = typeof expected === 'string' ? { message: expected } : (expected as Fields);
  assert(isFields(error), `${where}: an expected error must be a text or an object`);
  onlyKeys(error, ['category', 'code', 'path', 'surfaceId', 'message', 'details', 'rendererError'], `${where} expectError`);
  const errors = reports.filter(({ level }) => level === 'error');
  assert.equal(errors.length, 1, `${where}: expected one error, got ${JSON.stringify(errors)}`);
  const report = errors[0] as A2uiReport;
  assert.equal(report.origin === 'host', false, `${where}: a callback failed`);

  // `rendererError` is the whole message for the agent, so it is read from what toWireError would send.
  const sent = isFields(error.rendererError) ? error.rendererError : undefined;
  if (sent) onlyKeys(sent, ['version', 'error'], `${where} rendererError`);
  const body = sent?.error as Fields | undefined;
  if (body) onlyKeys(body, ['code', 'surfaceId', 'path', 'message'], `${where} rendererError.error`);

  const code = error.code ?? body?.code;
  const path = error.path ?? body?.path;
  assert(error.category !== undefined || code !== undefined || error.message !== undefined, `${where}: the expected error names nothing to check`);
  if (error.category === 'ValidationError' && code === undefined && path === undefined && error.message === undefined) {
    // Nothing but the kind is given, so a surface that is not there must not pass for a value that is wrong.
    assert(report.code !== 'INTEGRITY_ERROR' && report.code !== 'RECURSION_LIMIT_EXCEEDED', `${where}: refused for another cause: ${JSON.stringify(report)}`);
  }
  if (error.category !== undefined) assert(codesFor(error.category).includes(report.code), `${where}: expected a ${String(error.category)}, got ${JSON.stringify(report)}`);
  if (code !== undefined) assert.equal(report.code, code, `${where}: code`);
  if (path !== undefined) assert.equal(report.path, path, `${where}: path`);
  for (const surfaceId of [error.surfaceId, body?.surfaceId]) if (surfaceId !== undefined) assert.equal(report.surfaceId, surfaceId, `${where}: surface id`);
  if (body) {
    const wire = toWireError(report) as Fields | undefined;
    for (const key of ['code', 'surfaceId', 'path']) if (key in body) assert.equal(wire?.[key], body[key], `${where}: the ${key} sent to the agent`);
  }
  if (code === undefined && path === undefined && error.message !== undefined) {
    assert(report.message.includes(String(error.message)), `${where}: "${report.message}" does not say "${String(error.message)}"`);
  }
}

export const evaluationOf = (surface: SurfaceModel, more: Partial<Omit<Evaluation, 'scope'>> & { scope?: Scope } = {}): Evaluation => ({
  surface, scope: { path: '/' }, read: path => surface.dataModel.get(path), isUserActivated: false, inAction: false, budget: newBudget(), ...more,
});

interface Place { id: string; scope: Scope }

/**
 * The component that a name stands for, and where it is drawn. Upstream names the row 2 of a repeated component
 * `row_2`. The engine draws nothing, so the row is found by the list whose template holds the component.
 */
function placeOf(surface: SurfaceModel, name: string): Place | undefined {
  if (surface.component(name).has('component')) return { id: name, scope: { path: '/' } };
  const row = /^(.+)_(\d+)$/.exec(name);
  if (row === null) return undefined;
  const [, id = '', index] = row;
  const holds = (parent: string): boolean => {
    const children = surface.component(parent).property('children');
    return parent === id || (Array.isArray(children) && children.some(child => holds(String(child))));
  };
  for (const list of surface.componentIds()) {
    const template = surface.component(list).property('children');
    if (!isFields(template) || !holds(String(template.componentId))) continue;
    const rows = surface.dataModel.get(String(template.path));
    if (Array.isArray(rows) && Number(index) < rows.length) return { id, scope: { path: `${String(template.path)}/${index}`, index: Number(index) } };
  }
  return undefined;
}

/** The property as it was sent, or what it stands for in its place, in the type its catalog asks for: the suites that test functions expect the second. */
function assertProperty(surface: SurfaceModel, { id, scope }: Place, name: string, expected: unknown, where: string): void {
  const component = surface.component(id);
  const type = component.type();
  const sent = name === 'component' ? type : component.property(name);
  try {
    // Upstream writes `null` for what is not there.
    assert.deepEqual(sent ?? null, expected);
  } catch {
    const table = component.catalog()?.components[String(type)]?.table;
    assert(table, `${where}: component ${id}, ${name}: ${JSON.stringify(sent)} is not ${JSON.stringify(expected)}`);
    assert.deepEqual(coerce(table, { [name]: resolveDynamic(sent, evaluationOf(surface, { scope })) })[name], expected, `${where}: component ${id}, ${name}`);
  }
}

/** What the checks of a component say, by upstream's names. */
export const CHECK_RESULTS = ['isValid', 'validationErrors', 'validationResults', 'validationResult'];

function assertChecks(surface: SurfaceModel, expected: Fields, where: string): void {
  for (const kind of CHECK_RESULTS) for (const [id, value] of Object.entries((expected[kind] ?? {}) as Fields)) {
    assert(surface.component(id).has('@checks'), `${where}: component ${id} has no checks`);
    const failures: unknown[] = [];
    const results = evaluateChecks(surface.component(id).property('@checks'), evaluationOf(surface, { failed: error => failures.push(error) }));
    assert.deepEqual(failures, [], `${where}: the checks of ${id}`);
    const at = `${where}: ${kind} of ${id}`;
    if (kind === 'isValid') assert.equal(results.isValid, value, at);
    else if (kind === 'validationErrors') assert.deepEqual(results.validationErrors, value, at);
    else {
      // A result is compared by the members the case names. In the list, every result has to be there.
      const wanted = (kind === 'validationResult' ? [value] : value) as Fields[];
      if (kind === 'validationResults') assert.equal(results.validationResults.length, wanted.length, at);
      wanted.forEach((result, index) => assert.partialDeepStrictEqual(results.validationResults[index], result, at));
    }
  }
}

export function assertSurfaces(expect: unknown, processor: MessageProcessor, where: string): void {
  assert(isFields(expect) && isFields(expect.surfaces), `${where}: expect must hold surfaces`);
  onlyKeys(expect, ['surfaces'], `${where} expect`);
  for (const [id, expected] of Object.entries(expect.surfaces)) {
    assert(isFields(expected));
    onlyKeys(expected, ['exists', 'sendDataModel', 'dataModel', 'metadata', 'components', ...CHECK_RESULTS], `${where} surface ${id}`);
    const surface = processor.surface(id);
    assert.equal(surface !== undefined, expected.exists ?? true, `${where}: surface ${id} exists`);
    if (surface === undefined) continue;
    if ('sendDataModel' in expected) assert.equal(surface.sendDataModel, expected.sendDataModel, `${where}: ${id} sendDataModel`);
    if ('dataModel' in expected) assert.deepEqual(surface.dataModel.get('/'), expected.dataModel, `${where}: ${id} data`);
    if ('metadata' in expected) assert.deepEqual(surface.metadata(), expected.metadata, `${where}: ${id} metadata`);
    assertChecks(surface, expected, where);
    if (!('components' in expected)) continue;

    // A list names every component of the surface. An object names some of them.
    const { components } = expected;
    const entries = Array.isArray(components) ? (components as Fields[]).map(({ id, ...rest }) => [String(id), rest] as const) : Object.entries(components as Record<string, Fields>);
    if (Array.isArray(components)) assert.deepEqual(surface.componentIds().sort(), entries.map(([id]) => id).sort(), `${where}: the components of ${id}`);
    for (const [component, properties] of entries) {
      const place = placeOf(surface, component);
      assert(place, `${where}: ${id} has no component ${component}`);
      for (const [name, value] of Object.entries(properties)) assertProperty(surface, place, name, value, where);
    }
  }
}
