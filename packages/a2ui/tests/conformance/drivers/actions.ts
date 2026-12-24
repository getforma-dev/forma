// `dispatch_action`: what leaves the page when a person uses a component. `select_catalog`: which catalog a name belongs to.
import assert from 'node:assert/strict';
import { MessageProcessor, reportOf, resolveAction, type A2uiReport, type Catalog, type FunctionEntry, type UserAction } from '../../../src/engine.js';
import { basicCatalog } from '../catalogs.js';
import { assertError, evaluationOf } from '../expectations.js';
import { isFields, LABELS, onlyKeys, type Case, type Fields } from '../suites.js';
import { recordOpened } from './functions.js';

/** The local functions that the cases call and leave to the harness. Neither has a schema. */
const local = (execute: FunctionEntry['execute']): FunctionEntry => ({ returnType: 'void', table: { schema: [{}], at: 0 }, execute });
const LOCAL: Catalog['functions'] = {
  incrementCounter: local(({ path, step }, { data }) => data.set(String(path), Number(data.get(String(path))) + Number(step))),
  failingAction: local(() => { throw new Error('It always fails.'); }),
};

export function dispatchAction(testCase: Case): void {
  const { surfaceId = 's', sourceComponentId = 'c', scope = '/', dataModel = {}, actionPayload, userActivation = false, expectDispatched, expectError, metadata } = testCase;
  onlyKeys(testCase, [...LABELS, 'surfaceId', 'sourceComponentId', 'scope', 'dataModel', 'actionPayload', 'userActivation', 'expectDispatched', 'expectError', 'expectDataModel', 'metadata'], 'the case');
  // FORMA-480 gives an action the metadata of its component. Until then there is nowhere to put it.
  assert.equal(metadata, undefined, 'an action takes no metadata yet');
  const basic = basicCatalog();
  const catalog = { ...basic, functions: { ...basic.functions, ...LOCAL } };
  const processor = new MessageProcessor({ catalogs: [catalog] });
  const reports: A2uiReport[] = [];
  const actions: UserAction[] = [];
  processor.onReport(report => reports.push(report));
  processor.onAction(action => actions.push(action));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId, catalogId: catalog.id, dataModel } });
  const surface = processor.surface(String(surfaceId))!;

  // As the renderer does it: resolve, then dispatch, and report a failure on the surface.
  const use = (): void => {
    try {
      const row = /\/(\d+)$/.exec(String(scope));
      const action = resolveAction(actionPayload, String(sourceComponentId), evaluationOf(surface, {
        scope: { path: String(scope), ...(row && { index: Number(row[1]) }) }, isUserActivated: userActivation === true, inAction: true,
      }));
      if (action) surface.dispatch(action);
    } catch (error) {
      surface.report(reportOf(error, String(sourceComponentId)));
    }
  };
  const opened = recordOpened(use);
  const { functionCall } = isFields(actionPayload) ? actionPayload : {};
  const asked = isFields(functionCall) && functionCall['@call'] === 'openUrl' && expectError === undefined ? [(functionCall.args as Fields).url] : [];
  assert.deepEqual(opened, asked, 'what was opened');

  if (expectError === undefined) assert.deepEqual(reports, [], 'no error was expected');
  else {
    // Only this suite leaves out the category where it gives a code or a text.
    assertError(expectError, reports, 'the action');
    assert.equal(expectDispatched ?? null, null, 'a case that expects an error dispatches nothing');
  }
  if (isFields(expectDispatched)) {
    assert.equal(actions.length, 1, 'one action is dispatched');
    const { timestampIso8601, ...expected } = expectDispatched;
    const action = actions[0] as unknown as Fields;
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(action[key] ?? null, value, `dispatched ${key}`);
    if (timestampIso8601) assert.equal(new Date(String(action.timestamp)).toISOString(), action.timestamp);
  } else assert.deepEqual(actions, [], 'nothing is dispatched');
  if ('expectDataModel' in testCase) assert.deepEqual(surface.dataModel.get('/'), testCase.expectDataModel);
  processor.dispose();
}

/** No message carries `supportedCatalogIds`, so the list becomes the catalogs of the page. */
export function selectCatalog(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'catalog', 'args', 'expectSelected', 'expectError'], 'the case');
  const { surface: described, components, functionCall, ...rest } = testCase.args as Fields;
  onlyKeys(rest, [], 'args');
  const { id, defaultCatalogId, supportedCatalogIds, ...more } = described as Fields;
  onlyKeys(more, [], 'args.surface');
  // The case is about whose component it is, not about its settings. So every catalog has the type, with any settings.
  const types = Object.values((components ?? {}) as Record<string, Fields>).map(({ component }) => [String(component), { table: { schema: [{}], at: 0 } }]);
  const processor = new MessageProcessor({ catalogs: (supportedCatalogIds as string[]).map(id => ({ ...basicCatalog(), id, components: Object.fromEntries(types) })) });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: id, catalogId: defaultCatalogId } });
  const surface = processor.surface(String(id))!;
  let selected: string | undefined;
  if (isFields(functionCall)) selected = surface.resolveCatalog(functionCall.catalogId as string | undefined)?.id;
  else {
    const list = Object.entries(components as Record<string, Fields>).map(([id, component]) => ({ id, ...component }));
    processor.processMessages({ version: '1.0', updateComponents: { surfaceId: id, components: list } });
    selected = surface.component(list.at(-1)!.id).catalog()?.id;
  }
  if (testCase.expectError !== undefined) {
    // The case has only upstream's sentence beside the category, and the category names the one cause.
    const { message, ...expected } = testCase.expectError as Fields;
    assert(typeof message === 'string');
    assertError(expected, reports, 'the message');
  } else {
    assert.deepEqual(reports, []);
    assert.equal(selected, testCase.expectSelected);
  }
  processor.dispose();
}
