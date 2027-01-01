// `get_renderer_capabilities` and `get_renderer_data_model`: what the page tells the agent about itself.
import assert from 'node:assert/strict';
import { MessageProcessor, type A2uiReport } from '../../../src/engine.js';
import { catalogsFor } from '../catalogs.js';
import { LABELS, onlyKeys, type Case, type Fields } from '../suites.js';

/** The one version this engine speaks: a case for another one would ask for something else. */
function argsOf(testCase: Case, known: readonly string[]): Fields {
  const args = testCase.args as Fields;
  onlyKeys(args, ['version', ...known], 'args');
  assert.equal(args.version, '1.0');
  return args;
}

export async function rendererCapabilitiesCase(testCase: Case): Promise<void> {
  onlyKeys(testCase, [...LABELS, 'catalogs', 'args', 'expect'], 'the case');
  const { includeInlineCatalogs } = argsOf(testCase, ['includeInlineCatalogs']);
  assert.equal(typeof includeInlineCatalogs, 'boolean');
  const processor = new MessageProcessor({ catalogs: catalogsFor(testCase, []) });
  assert.deepEqual(await processor.getRendererCapabilities({ includeInlineCatalogs: includeInlineCatalogs === true }), testCase.expect);
}

export function rendererDataModelCase(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'catalogPaths', 'messages', 'args', 'expect'], 'the case');
  argsOf(testCase, []);
  const processor = new MessageProcessor({ catalogs: catalogsFor(testCase, testCase.messages) });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  processor.processMessages(testCase.messages);
  assert.deepEqual(reports, []);
  assert.deepEqual(processor.getRendererDataModel(), testCase.expect);
}
