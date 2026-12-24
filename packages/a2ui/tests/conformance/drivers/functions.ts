// `evaluate_function`: what a function returns, and which catalog it runs in. `parse_expression_template`: the parts of a template.
import assert from 'node:assert/strict';
import { MessageProcessor, reportOf, resolveDynamic, type A2uiReport } from '../../../src/engine.js';
import { parseTemplate, type Part } from '../../../src/engine/expression.js';
import { basicCatalog, catalogAt } from '../catalogs.js';
import { assertError, evaluationOf } from '../expectations.js';
import { isFields, LABELS, onlyKeys, type Case, type Fields } from '../suites.js';

/** What `run` opens in a new window. Each must be cut off from the page. */
export function recordOpened(run: () => void): string[] {
  const opened: string[] = [];
  const scope = globalThis as { window?: unknown };
  const { window } = scope;
  scope.window = {
    open(url: string, target: string, features: string) {
      assert.deepEqual([target, features], ['_blank', 'noopener,noreferrer']);
      opened.push(url);
    },
  };
  try {
    run();
  } finally {
    if (window === undefined) delete scope.window;
    else scope.window = window;
  }
  return opened;
}

/** The arguments that a message may bind to data. The others are plain values. */
const BOUND = new Set(['value', 'values', 'url']);

/**
 * A case without a surface is about the function alone. It gives values that a message cannot hold as literals, such as a
 * text where a number belongs, so they arrive the way they do in a page: by a binding.
 */
function bound(args: Fields): Fields {
  return Object.fromEntries(Object.entries(args).map(([name, value]) => {
    if (!BOUND.has(name)) return [name, value];
    return [name, name === 'values' ? (value as unknown[]).map((_, index) => ({ '@path': `/args/values/${index}` })) : { '@path': `/args/${name}` }];
  }));
}

/** Upstream calls the function under its schema, which asks for a bound. With one the answer has to be the same. */
const WITHOUT_BOUND = 'test_evaluate_function_numeric_unparseable_string';

export function evaluateFunction(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'function', 'catalogId', 'args', 'surface', 'catalogPaths', 'dataModel', 'expect', 'expectError'], 'the case');
  const { surface: described, catalogPaths, dataModel = {}, catalogId, expect, expectError } = testCase;
  const name = String(testCase.function);
  const args: Fields = { ...(testCase.args as Fields), ...(testCase.name === WITHOUT_BOUND && { min: 0 }) };
  const alone = described === undefined;
  if (!alone) onlyKeys(described as Fields, ['catalogId'], 'surface');
  const catalogs = alone ? [basicCatalog()] : (catalogPaths as string[]).map(catalogAt);
  const processor = new MessageProcessor({ catalogs, locale: 'en-US' });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  const surfaceCatalog = alone ? basicCatalog().id : (described as Fields).catalogId;
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', ...(surfaceCatalog !== undefined && { catalogId: surfaceCatalog }), dataModel: alone ? { args } : dataModel } });
  const surface = processor.surface('s')!;
  assert.deepEqual(reports, [], 'the surface is there');

  const call = { '@call': name, ...(catalogId !== undefined && { catalogId }), args: alone ? bound(args) : args };
  let result: unknown;
  const opened = recordOpened(() => {
    result = resolveDynamic(call, evaluationOf(surface, { isUserActivated: true, failed: error => surface.report(reportOf(error, 'c')) }));
  });
  if (expectError !== undefined) {
    // The sentences here are upstream's words for the one cause, and nothing else names it.
    assertError(expectError, reports, name);
    assert.deepEqual([result, opened], [null, []]);
  } else {
    assert.deepEqual(reports, []);
    if (name === 'openUrl') assert.deepEqual(opened, [args.url]);
    // The five checks return an object with `valid` in 1.0. A case that says neither version nor `valid` is compared with that member.
    assert.deepEqual(typeof expect === 'boolean' && isFields(result) ? result.valid : result ?? null, expect);
  }
  processor.dispose();
}

/** In upstream's own notation. */
function written(part: Part): unknown {
  if (part === null || typeof part !== 'object') return part;
  if ('@path' in part) return { path: part['@path'] };
  return { call: part['@call'], args: Object.fromEntries(Object.entries(part.args).map(([name, value]) => [name, written(value)])), returnType: 'any' };
}

const joined = (parts: readonly unknown[]): unknown[] => parts.reduce<unknown[]>((all, part) => {
  if (typeof part === 'string' && typeof all.at(-1) === 'string') return [...all.slice(0, -1), `${all.at(-1) as string}${part}`];
  return part === '' ? all : [...all, part];
}, []);

export function parseExpressionTemplate(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'input', 'expect', 'expect_error'], 'the case');
  const parse = (): unknown[] => joined(parseTemplate(String(testCase.input)).map(written));
  if (testCase.expect_error === undefined) {
    assert.deepEqual(parse(), testCase.expect);
    return;
  }
  const { category, message, ...rest } = testCase.expect_error as Fields;
  onlyKeys(rest, [], 'expect_error');
  assert.equal(category, 'ParseError');
  assert(typeof message === 'string');
  const code = message === 'Max recursion depth' ? 'RECURSION_LIMIT_EXCEEDED' : 'EXPRESSION_ERROR';
  assert.throws(parse, (error: Error & { code?: string }) => error.code === code && error.message.includes(message), `${message}, as ${code}`);
}
