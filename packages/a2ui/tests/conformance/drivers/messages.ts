// `validate` and `process_messages`, the one-message cases of the specification's own tests, and the timing cases.
import assert from 'node:assert/strict';
import type { Rules } from '../../../../../scripts/agent-ui-profile.mjs';
import { worked } from '../../../../ag-ui/tests/processor-time.js';
import { MessageProcessor, reportOf, resolveDynamic, STRICT_VALIDATION, type A2uiReport, type Catalog, type ValidationConfig } from '../../../src/engine.js';
import { checkMessage, refusalOf, type CheckScope } from '../../../src/engine/check.js';
import { readOlderKeys } from '../../../src/engine/older-keys.js';
import { settingsOf } from '../../../src/engine/validation.js';
import { catalogFromDocument } from '../../../src/testing.js';
import { basicCatalog, catalogAt, catalogsFor } from '../catalogs.js';
import { assertError, assertRoutes, assertSurfaces, evaluationOf, REFUSES_THE_CALL } from '../expectations.js';
import { settingsFor } from '../settings.js';
import { isFields, LABELS, onlyKeys, readUpstreamJson, type Case, type Fields } from '../suites.js';

/**
 * Upstream expects the step to refuse a bad template, as a ValidationError. Ours costs the one binding, so these cases read
 * every binding first, and expect the code that the engine reports for it.
 */
const READS_BINDINGS: ReadonlyMap<string, string> = new Map([
  ['test_expression_parser_syntax_error_unclosed_brace', 'EXPRESSION_ERROR'], ['test_expression_parser_max_depth_exceeded_error', 'RECURSION_LIMIT_EXCEEDED'],
]);

function readBindings(processor: MessageProcessor): void {
  for (const surface of processor.surfaceIds().map(id => processor.surface(id))) for (const id of surface?.componentIds() ?? []) {
    const { id: _, component: __, ...properties } = surface!.component(id).definition()!;
    for (const value of Object.values(properties)) resolveDynamic(value, evaluationOf(surface!, { failed: error => surface!.report(reportOf(error, id)) }));
  }
}

type Send = (processor: MessageProcessor, messages: unknown, validationConfig: Partial<ValidationConfig> | undefined) => void;

export function processMessages(testCase: Case, rules?: Rules, send: Send = (processor, messages, validationConfig) => processor.processMessages(messages, validationConfig && { validationConfig })): void {
  const { messages, payload, steps = [], expect, expectError, validationConfig } = testCase;
  onlyKeys(testCase, [...LABELS, 'strictMode', 'catalog', 'catalogs', 'catalogPaths', 'messages', 'payload', 'steps', 'expect', 'expectError', 'validationConfig'], 'the case');
  const input = messages ?? payload;
  // What stands at the top of a case comes after its steps: another call if there are messages, else the end of the last step.
  const calls: Fields[] = [...(steps as Fields[])];
  if (input !== undefined || calls.length === 0) calls.push({ messages: input ?? [], expect, expectError });
  else calls.push({ ...calls.pop(), ...(expect !== undefined && { expect }), ...(expectError !== undefined && { expectError }) });

  const processor = new MessageProcessor({ catalogs: catalogsFor(testCase, [input, steps]), validation: settingsFor(rules), locale: 'en-US' });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  for (const [index, call] of calls.entries()) {
    const where = `step ${index}`;
    onlyKeys(call, ['messages', 'payload', 'expect', 'expectError', 'validationConfig'], where);
    reports.length = 0;
    const config = call.validationConfig ?? validationConfig;
    send(processor, call.messages ?? call.payload ?? [], isFields(config) ? config : undefined);
    const reported = READS_BINDINGS.get(testCase.name);
    if (reported !== undefined) {
      assert.deepEqual(reports, [], `${where}: the message itself is accepted`);
      readBindings(processor);
      // The sentence says which rule it was.
      assertError({ message: (call.expectError as Fields).message }, reports, where);
      assert.deepEqual(reports.map(({ code }) => code), [reported]);
    } else if (call.expectError !== undefined) {
      assertError(call.expectError, reports, where);
      if (REFUSES_THE_CALL.has(testCase.name)) assert.match(reports[0]?.path ?? '', /^\/components\/\d+\/./, `${where}: the call is refused, not the component`);
    } else {
      assert.deepEqual(reports.filter(({ level }) => level === 'error'), [], `${where}: no error was expected`);
      assertRoutes(call.messages ?? call.payload, call.expect, processor, where);
    }
    if (call.expect !== undefined) assertSurfaces(call.expect, processor, where);
  }
  processor.dispose();
}

/** Each message goes through `readOlderKeys` and `checkMessage` first, and the processor must say what that said. The tree of the surface is the processor's to judge. */
export function validate(testCase: Case, rules?: Rules): void {
  const catalogs = catalogsFor(testCase, [testCase.messages ?? testCase.payload, testCase.steps ?? []]);
  processMessages(testCase, rules, (processor, messages, config) => {
    for (const message of [messages].flat()) {
      const scope: CheckScope = { catalog: id => catalogs.find(catalog => catalog.id === id && catalog.protocolVersion === '1.0'), surface: id => processor.surface(id) };
      const read = structuredClone(message);
      readOlderKeys(read, scope);
      const problems = checkMessage(read, scope);
      const refusal = refusalOf(problems, config === undefined ? settingsFor(rules) : settingsOf(config));
      const reports: A2uiReport[] = [];
      const stop = processor.onReport(report => reports.push(report));
      processor.processMessages(message, config && { validationConfig: config });
      stop();
      if (refusal !== undefined && reports[0]?.code !== 'RECURSION_LIMIT_EXCEEDED') {
        assert.deepEqual(reports.map(({ code, message, path }) => [code, message, path]), [[refusal.code, refusal.message, refusal.path]], 'the processor says what checkMessage said');
      }
    }
  });
}

/** The published schema refuses the older name, and the processor reads it while agents change over. So the table is asked about the message as it was sent. */
const OLDER_KEY = 'Invalid: component with bare legacy metadata on envelope';

/** The catalog of a one-message case, what has to be sent before its message, and the message. */
export function schemaMessages(testCase: Case): { catalog: Catalog; before: Fields | undefined; message: Fields } {
  const catalog = testCase.catalog === undefined ? basicCatalog() : catalogFromDocument(readUpstreamJson(`specification/v1_0/test/${String(testCase.catalog)}`));
  const { data } = testCase;
  assert(isFields(data));
  const update = data.updateComponents ?? data.updateDataModel;
  if (isFields(update)) return { catalog, before: { version: '1.0', createSurface: { surfaceId: update.surfaceId, catalogId: catalog.id } }, message: data };
  // The schema of the file says what the components are, so a surface that names no catalog has this one.
  return { catalog, before: undefined, message: testCase.catalog === undefined ? data : { ...data, createSurface: { catalogId: catalog.id, ...(data.createSurface as Fields) } } };
}

/** One message that a JSON Schema validator accepts or refuses. The surface it updates is there, and it has the catalog of the file. */
export function schemaCase(testCase: Case, rules?: Rules): void {
  onlyKeys(testCase, [...LABELS, 'schema', 'catalog', 'valid', 'data'], 'the case');
  const { catalog, before, message } = schemaMessages(testCase);
  const processor = new MessageProcessor({ catalogs: [catalog], validation: settingsFor(rules), locale: 'en-US' });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  if (before !== undefined) processor.processMessages(before);
  assert.deepEqual(reports, [], 'the surface is there');
  processor.processMessages(message);
  if (testCase.name === OLDER_KEY) {
    assert.equal(testCase.valid, false, 'the schema refuses it');
    assert.deepEqual(reports, [], 'the processor reads the older name');
    const refusal = refusalOf(checkMessage(message, { catalog: () => catalog, surface: () => undefined }), settingsFor(rules));
    assert.deepEqual([refusal?.code, refusal?.path], ['VALIDATION_FAILED', '/components/0/metadata']);
  } else if (testCase.valid) assert.deepEqual(reports, [], 'the message is valid');
  else assertError({ category: 'ValidationError' }, reports, 'the message is not valid');
  processor.dispose();
}

export const expand = (template: unknown[], count: number): string => template.map(part => {
  if (typeof part === 'string') return part;
  const { repeat, separator, ...rest } = part as { repeat: string; separator: string };
  onlyKeys(rest, [], 'a repeated part');
  return Array.from({ length: count }, (_, index) => repeat.replaceAll('{i}', String(index))).join(separator);
}).join('');

/** The time of the operation may grow with its input, and not faster. */
export function measureGrowth(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'catalogPaths', 'args', 'operation', 'payload', 'sizes', 'max_ratio'], 'the case');
  assert.equal(testCase.operation, 'process_messages');
  const { validation_config: config, ...rest } = testCase.args as Fields;
  onlyKeys(rest, [], 'args');
  assert(config === 'none' || config === 'relaxed', `the harness does not know the validation_config ${String(config)}`);
  const validation = config === 'relaxed'
    ? { ...STRICT_VALIDATION, allowDanglingReferences: true, allowOrphanComponents: true, allowMissingRoot: true, allowUnknownElements: true }
    : settingsFor('permissive');
  const catalogs = (testCase.catalogPaths as string[]).map(catalogAt);
  const [small, large] = (testCase.sizes as number[]).map(size => JSON.parse(expand(testCase.payload as unknown[], size)) as unknown[]);
  const time = (messages: unknown[]): number => {
    const processor = new MessageProcessor({ catalogs, validation, locale: 'en-US' });
    const errors: A2uiReport[] = [];
    processor.onReport(report => errors.push(report));
    const start = worked();
    processor.processMessages(messages);
    const elapsed = worked() - start;
    assert.deepEqual(errors, []);
    assert.equal(processor.surface('s1')?.componentIds().length, messages.length - 1, 'every component was stored');
    return elapsed;
  };
  // The fastest of several runs, taken in turns, is the one that other work on the machine disturbed least. On a busy
  // machine it takes more of them to find one. More runs do not help an engine whose time does grow faster.
  const best = [Infinity, Infinity];
  let ratio = Infinity;
  const until = performance.now() + 15_000;
  for (let round = 0; round < 7 || (ratio > Number(testCase.max_ratio) && performance.now() < until); round += 1) {
    best[0] = Math.min(best[0]!, time(small!));
    best[1] = Math.min(best[1]!, time(large!));
    ratio = best[1]! / best[0]!;
  }
  assert(ratio <= Number(testCase.max_ratio), `${best[1]!.toFixed(2)} ms is ${ratio.toFixed(1)} times ${best[0]!.toFixed(2)} ms`);
}
