// @vitest-environment node
// The harness itself: each way it can turn red does.
import { describe, expect, it } from 'vitest';
import { answerFor, firstPending, judgeRun, suitesFor } from '../../../../scripts/agent-ui-profile.mjs';
import type { A2uiReport, MessageProcessor } from '../../src/engine.js';
import { DRIVERS } from './drivers/index.js';
import { assertError, assertRoutes } from './expectations.js';
import { checksLittle, runCase, runSuites } from './harness.js';
import { engineSuites, parseSuite, type Case } from './suites.js';

const DELETION = 'conformance/core/data_deletion.yaml';
const suite = (path: string) => engineSuites().find(each => each.path === path)!;
const named = (path: string, name: string): Case => structuredClone(suite(path).cases.find(testCase => testCase.name === name)!);
const run = (testCase: Case): Promise<string | undefined> => runCase(testCase, DRIVERS[testCase.action], 'strict');

describe('a case', () => {
  it('that throws, rejects or never ends has failed', async () => {
    const testCase = { name: 'x', action: 'x' };
    expect(await runCase(testCase, () => {})).toBeUndefined();
    expect(await runCase(testCase, async () => {})).toBeUndefined();
    expect(await runCase(testCase, () => { throw new Error('thrown'); })).toBe('thrown');
    expect(await runCase(testCase, async () => { throw new Error('rejected'); })).toBe('rejected');
    expect(await runCase(testCase, () => { const deep = (): number => deep() + 1; deep(); })).toMatch(/call stack/);
    expect(await runCase(testCase, () => { for (;;); }, undefined, 50)).toMatch(/timed out after 50ms/);
    expect(await runCase(testCase, () => new Promise(() => {}), undefined, 50)).toBe('no answer after 50 ms');
    expect(await runCase(testCase, undefined)).toBe('no driver for x');
  });

  it('fails when its expectation is changed, and on a key that is not known at any level', async () => {
    const good = named(DELETION, 'test_data_deletion_nested_pointer_sibling_preservation');
    expect(await run(good)).toBeUndefined();
    const surfaces = (testCase: Case) => (testCase.expect as { surfaces: Record<string, Record<string, unknown>> }).surfaces;
    const changes: [string, (testCase: Case) => void][] = [
      ['the data', testCase => { surfaces(testCase).s1!.dataModel = {}; }],
      ['whether the data model is sent', testCase => { surfaces(testCase).s1!.sendDataModel = true; }],
      ['the metadata', testCase => { surfaces(testCase).s1!.metadata = { extensions: { other: 1 } }; }],
      ['a surface', testCase => { surfaces(testCase).other = { exists: true }; }],
      ['a component that is not there', testCase => { surfaces(testCase).s1!.components = [{ id: 'root', component: 'Text' }]; }],
      ['an error', testCase => { testCase.expectError = { category: 'DataError' }; }],
      ['a key of the case', testCase => { testCase.expectNothing = true; }],
      ['a key of a step', testCase => { (testCase.steps as Record<string, unknown>[])[0]!.wait = 1; }],
      ['a key of a surface', testCase => { surfaces(testCase).s1!.theme = {}; }],
    ];
    for (const [name, change] of changes) {
      const testCase = structuredClone(good);
      change(testCase);
      expect(await run(testCase), name).toMatch(name.startsWith('a key') ? /the harness does not know/ : /./);
    }
  });

  it('that lists its components lists all of them', async () => {
    const path = 'conformance/core/message_processor_v1_0.yaml';
    const testCase = named(path, 'test_v10_create_surface_inline_initialization');
    expect(await run(testCase)).toBeUndefined();
    const { components } = (testCase.expect as { surfaces: { s_v10: { components: unknown[] } } }).surfaces.s_v10;
    components.pop();
    expect(await run(testCase)).toMatch(/the components of s_v10/);
  });
});

describe('an expected error', () => {
  const report = (more: Partial<A2uiReport> = {}): A2uiReport => ({ code: 'VALIDATION_FAILED', level: 'error', origin: 'message', message: 'text must be a string.', surfaceId: 's', path: '/components/0/text', ...more });
  const expected = { category: 'ValidationError', surfaceId: 's', path: '/components/0/text', rendererError: { version: '1.0', error: { code: 'VALIDATION_FAILED', surfaceId: 's', path: '/components/0/text', message: 'upstream says it so' } } };

  it('is the only error of its step, for the right reason', () => {
    expect(() => assertError(expected, [report()], 'x')).not.toThrow();
    expect(() => assertError(expected, [report(), report({ level: 'warning' })], 'x')).not.toThrow();
    const wrong: Record<string, A2uiReport[]> = {
      none: [], two: [report(), report()], warning: [report({ level: 'warning' })], code: [report({ code: 'INTEGRITY_ERROR' })], category: [report({ code: 'DATA_ERROR' })],
      path: [report({ path: '/components/0' })], surface: [report({ surfaceId: 't' })], host: [report({ origin: 'host' })],
    };
    for (const [name, reports] of Object.entries(wrong)) expect(() => assertError(expected, reports, 'x'), name).toThrow();
  });

  it('is wrong if any one thing it names is', () => {
    const { category, surfaceId, path, rendererError: { error } } = expected;
    const named = { category, code: error.code, surfaceId, path };
    const wrong = { category: 'DataError', code: 'DATA_ERROR', surfaceId: 't', path: '/components/0' };
    const sent = (more: object): object => ({ ...named, rendererError: { version: '1.0', error: { ...error, ...more } } });
    expect(() => assertError(sent({}), [report()], 'x')).not.toThrow();
    for (const [key, value] of Object.entries(wrong)) {
      expect(() => assertError({ ...named, [key]: value }, [report()], 'x'), key).toThrow();
      if (key !== 'category') expect(() => assertError(sent({ [key]: value }), [report()], 'x'), `${key}, as sent`).toThrow();
    }
  });

  it('is matched by its wording only where nothing else names the cause', () => {
    expect(() => assertError({ category: 'ValidationError', message: 'must be a string' }, [report()], 'x')).not.toThrow();
    expect(() => assertError({ category: 'ValidationError', message: 'is not reachable' }, [report()], 'x')).toThrow(/does not say/);
    expect(() => assertError('is not reachable', [report()], 'x')).toThrow(/does not say/);
    expect(() => assertError({ category: 'ValidationError' }, [report({ code: 'INTEGRITY_ERROR' })], 'x')).toThrow(/another cause/);
  });

  it('must name something the harness checks', () => {
    expect(() => assertError({}, [report()], 'x')).toThrow(/names nothing/);
    expect(() => assertError({ category: 'OddError' }, [report()], 'x')).toThrow(/no error category/);
    expect(() => assertError({ category: 'ValidationError', hint: 'x' }, [report()], 'x')).toThrow(/does not know "hint"/);
  });
});

it('checks the catalog of a component that names one by the older key, unless the case expects the key as a property', () => {
  const components = [{ id: 'root', component: 'Badge', catalogId: 'custom' }];
  const stored = (catalogId: string, kept = false) => ({ surface: () => ({ component: () => ({ catalog: () => ({ id: catalogId }), has: () => kept }) }) }) as unknown as MessageProcessor;
  const surfaces = (expected: unknown) => ({ surfaces: { s: { exists: true, components: expected } } });
  for (const message of [{ updateComponents: { surfaceId: 's', components } }, { createSurface: { surfaceId: 's', components } }]) {
    for (const expected of [undefined, surfaces(undefined), surfaces({ root: { component: 'Badge' } }), surfaces([{ id: 'other', catalogId: 'custom' }])]) {
      expect(() => assertRoutes([message], expected, stored('custom'), 'x')).not.toThrow();
      expect(() => assertRoutes([message], expected, stored('basic'), 'x')).toThrow(/the catalog of component root/);
      expect(() => assertRoutes(message, expected, stored('custom', true), 'x')).toThrow(/keeps catalogId as a property/);
    }
    for (const expected of [{ root: { catalogId: 'custom' } }, [{ id: 'root', catalogId: 'custom' }]]) {
      expect(() => assertRoutes([message], surfaces(expected), stored('basic', true), 'x')).not.toThrow();
    }
  }
});

describe('the run', () => {
  it('needs a case in every suite file', () => {
    expect(engineSuites().map(({ path }) => path)).toEqual(suitesFor('engine').map(({ path }) => path));
    for (const text of ['', '[]', 'tests: []', 'other: 1']) expect(() => parseSuite('conformance/core/x.yaml', text)).toThrow(/yields no cases/);
  });

  it('is red for a failure that is not pending, for a pass that is, and for a list that names a wrong case', async () => {
    const suites = [suite(DELETION)];
    const only = { suites: [DELETION] };
    const name = suites[0]!.cases[0]!.name;
    const { outcomes } = await runSuites(suites);
    expect(judgeRun('engine', outcomes, {}, only)).toEqual([]);
    expect(judgeRun('engine', outcomes, { 'FORMA-1': { [DELETION]: [name] } }, only).join()).toMatch(/passes, so take it off/);
    expect(judgeRun('engine', outcomes, { 'FORMA-1': { [DELETION]: ['no_such_case'] } }, only).join()).toMatch(/does not run it/);

    const broken = await runSuites(suites, {});
    expect(judgeRun('engine', broken.outcomes, {}, only)).toHaveLength(7);
    expect(judgeRun('engine', broken.outcomes, { 'FORMA-1': { [DELETION]: suites[0]!.cases.map(testCase => testCase.name) } }, only)).toEqual([]);
    expect(judgeRun('engine', broken.outcomes, { 'FORMA-1': { [DELETION]: [name] }, 'FORMA-2': { [DELETION]: [name] } }, only).join()).toMatch(/pending twice/);
    expect([broken.failures.size, broken.thin]).toEqual([7, []]);
  });

  it('runs only what the profile runs, and the timing cases last', async () => {
    const order: string[] = [];
    const spy = (testCase: Case): void => { order.push(testCase.action); };
    const { outcomes } = await runSuites(engineSuites(), Object.fromEntries(engineSuites().flatMap(({ cases }) => cases.map(({ action }) => [action, spy]))));
    expect(order.slice(-3)).toEqual(Array(3).fill('measure_growth'));
    expect(order.indexOf('measure_growth')).toBe(order.length - 3);
    const expected = suitesFor('engine').flatMap(({ path, cases }) => cases.filter(name => answerFor('engine', path, name).answer === 'run'));
    expect(order).toHaveLength(expected.length);
    expect(judgeRun('engine', outcomes)).toEqual([]);
    expect(Object.values(firstPending('engine')).flatMap(suites => Object.values(suites).flat())).toHaveLength(order.length);
  });
});

it('tells a pass that checks little from one that checks something', () => {
  const sent = [{ version: '1.0', createSurface: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text: { '@call': 'f' } }] } }];
  const testCase = (more: object): Case => ({ name: 'x', action: 'validate', steps: [{ messages: sent }], ...more });
  const component = (properties: object): object => ({ expect: { surfaces: { s: { exists: true, components: { root: properties } } } } });
  expect([testCase({}), testCase(component({ component: 'Text', text: { '@call': 'f' } })), testCase({ expect: { surfaces: { s: { exists: true } } } }), { name: 'x', action: 'schema', valid: true }].map(checksLittle)).toEqual([true, true, true, true]);
  expect([
    testCase(component({ text: 'computed' })), testCase({ expectError: { category: 'DataError' } }), testCase({ expect: { surfaces: { s: { dataModel: {} } } } }),
    testCase({ expect: { surfaces: { s: { exists: false } } } }), { name: 'x', action: 'schema', valid: false }, { name: 'x', action: 'data_model' },
    testCase({ expect: { surfaces: { s: { isValid: { root: true } } } } }),
    // Gone, even where a step has no `payload` or a message sends a null of its own.
    testCase(component({ '@metadata': null })), testCase({ ...component({ '@metadata': null }), steps: [{ messages: [...sent, { version: '1.0', updateDataModel: { surfaceId: 's', value: null } }] }] }),
  ].map(checksLittle)).toEqual(Array(9).fill(false));
});

it('a case about functions, templates, checks or rows fails when what it expects is wrong', async () => {
  const FUNCTIONS = 'conformance/core/functions.yaml', EXPRESSIONS = 'conformance/core/expressions.yaml', CHECKS = 'conformance/core/validation_result.yaml';
  const wrong: [string, string, (testCase: Case) => void][] = [
    [FUNCTIONS, 'test_evaluate_function_email_valid', testCase => { testCase.expect = false; }],
    [FUNCTIONS, 'test_evaluate_function_format_currency_usd', testCase => { testCase.expect = '$99.9'; }],
    [FUNCTIONS, 'test_evaluate_function_open_url_disallowed_scheme', testCase => { testCase.args = { url: 'https://example.com' }; }],
    [FUNCTIONS, 'test_evaluate_function_regex_v10_rejects_nested_quantifier_plus', testCase => { testCase.expectError = { category: 'ExpressionError', message: 'ADJACENT_OVERLAP' }; }],
    [EXPRESSIONS, 'test_expr_absolute_path', testCase => { testCase.expect = [{ path: '/user' }]; }],
    [EXPRESSIONS, 'test_expr_error_unclosed_interpolation', testCase => { testCase.input = 'hello ${world}'; }],
    [EXPRESSIONS, 'test_expression_parser_data_type_coercion_matrix', testCase => { (testCase.expect as { surfaces: { main: { components: { root: { text: string } } } } }).surfaces.main.components.root.text += '.'; }],
    [CHECKS, 'test_validation_result_boolean_fallback', testCase => { (testCase.expect as { surfaces: { form_surface: { isValid: object } } }).surfaces.form_surface.isValid = { root: true }; }],
    [CHECKS, 'test_validation_result_multiple_rules_preserve_order', testCase => { (testCase.expect as { surfaces: { form_surface: { validationResults: { root: unknown[] } } } }).surfaces.form_surface.validationResults.root.reverse(); }],
    [CHECKS, 'test_validation_result_multiple_rules_preserve_order', testCase => { (testCase.expect as { surfaces: { form_surface: { validationResults: { root: unknown[] } } } }).surfaces.form_surface.validationResults.root.pop(); }],
    [CHECKS, 'test_validation_result_multiple_rules_preserve_order', testCase => { (testCase.expect as { surfaces: { form_surface: { validationErrors: { root: unknown[] } } } }).surfaces.form_surface.validationErrors.root.reverse(); }],
    ['conformance/core/index_function.yaml', 'test_index_function_with_offset', testCase => { (testCase.expect as { surfaces: { main: { components: object } } }).surfaces.main.components = { text_1: { text: '1' } }; }],
    ['conformance/core/index_function.yaml', 'test_index_function_with_offset', testCase => { (testCase.expect as { surfaces: { main: { components: object } } }).surfaces.main.components = { text_2: { text: '3' } }; }],
  ];
  // Read once: a case is found in all the suites.
  const cases = new Map(engineSuites().flatMap(({ path, cases }) => cases.map(testCase => [`${path} > ${testCase.name}`, testCase] as const)));
  for (const [path, name, spoil] of wrong) {
    const testCase = structuredClone(cases.get(`${path} > ${name}`)!);
    expect(await run(testCase), name).toBeUndefined();
    spoil(testCase);
    expect(await run(testCase), `${name}, spoiled`).toBeTypeOf('string');
  }
});
