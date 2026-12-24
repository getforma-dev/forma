import { describe, expect, it } from 'vitest';
import { evaluateChecks, reportOf, resolveDynamic } from '../../src/engine.js';
import { bind, evaluationOf } from '../engine/support.js';
import { call, local, page, withFunctions } from './support.js';

const DATA = { email: 'not one', warning: { valid: false, message: 'Weak.', severity: 'warning' }, info: { valid: false, severity: 'info' }, passed: { valid: true, message: 'Fine.', severity: 'error' }, bare: { valid: false, code: 'X', fix: 'y' }, odd: { valid: false, message: { a: 1 }, severity: 'fatal' }, no: false, yes: true };
const at = (path: string, message?: string): Record<string, unknown> => ({ condition: { '@path': path }, ...(message !== undefined && { message }) });
const email = call('email', { value: { '@path': '/email' } });

function results(...rules: unknown[]) {
  const { surface } = page(DATA);
  return evaluateChecks(rules, evaluationOf(surface));
}

describe('the checks of a component', () => {
  it('stop what depends on them when one fails as an error, and only then', () => {
    expect(results().isValid).toBe(true);
    expect(results(at('/yes'), at('/passed'))).toEqual({ isValid: true, validationErrors: [], validationResults: [] });
    expect(results(at('/warning'), at('/info'))).toEqual({ isValid: true, validationErrors: [], validationResults: [DATA.warning, DATA.info] });
    expect(results(at('/warning'), at('/no', 'No.'))).toEqual({ isValid: false, validationErrors: ['No.'], validationResults: [DATA.warning, { valid: false, message: 'No.', severity: 'error' }] });
  });

  it('take the sentence of the rule over that of a function, and that of the data over the rule', () => {
    expect(results({ condition: email, message: 'Your address, please.' }).validationErrors).toEqual(['Your address, please.']);
    expect(results({ condition: email }).validationErrors).toEqual(['Please enter a valid email address (e.g. user@example.com).']);
    expect(results(at('/warning', 'From the rule.')).validationResults[0]!.message).toBe('Weak.');
    expect(results(at('/bare', 'From the rule.')).validationResults).toEqual([{ valid: false, code: 'X', fix: 'y', message: 'From the rule.', severity: 'error' }]);
  });

  it('fail for anything that is not true, and an error without a sentence is still an error', () => {
    expect(results(at('/missing'), at('/bare'))).toEqual({ isValid: false, validationErrors: [], validationResults: [{ valid: false, severity: 'error' }, { valid: false, code: 'X', fix: 'y', severity: 'error' }] });
    // A severity that is not one of the three is an error, and a message that is no text is none.
    expect(results(at('/odd')).validationResults).toEqual([{ valid: false, severity: 'error' }]);
    // A rule that is no rule has not passed.
    expect(results(null, 'x', {}).isValid).toBe(false);
    expect([undefined, null, 'x'].map(rules => evaluateChecks(rules, evaluationOf(page().surface)).isValid)).toEqual([true, true, true]);
  });

  it('fail when the condition cannot be worked out, which is reported, and the others go on', () => {
    const { surface, reports } = page(DATA, { catalogs: [withFunctions({ broken: local(() => { throw new Error('a secret'); }) })] });
    const rules = [{ condition: call('nothing'), message: 'Not now.' }, { condition: call('nothing') }, { condition: call('broken') }, at('/no', 'No.')];
    const found = evaluateChecks(rules, evaluationOf(surface, { failed: error => surface.report(reportOf(error)) }));
    expect(found.validationErrors).toEqual(['Not now.', 'Function "nothing" is not in catalog urn:test:catalog.', 'A component or a function threw.', 'No.']);
    expect(reports.map(({ code }) => code)).toEqual(['EXPRESSION_ERROR', 'EXPRESSION_ERROR', 'EXECUTION_ERROR']);
  });

  it('are worked out again when the data they read changes, and not for other data', () => {
    const { surface, model } = page(DATA);
    const binding = bind(model, read => evaluateChecks([{ condition: email }, at('/warning')], evaluationOf(surface, { read })));
    expect(binding.value!.isValid).toBe(false);
    model.set('/yes', false);
    expect(binding.runs).toBe(1);
    model.set('/email', 'ada@example.com');
    expect([binding.runs, binding.value]).toEqual([2, { isValid: true, validationErrors: [], validationResults: [DATA.warning] }]);
    binding.dispose();
  });

  it('share the characters that their functions may work on, and so do the bindings of one value', () => {
    const { surface } = page({ text: 'x'.repeat(1_000_000), short: 'x' });
    const length = (path = '/text') => call('length', { value: { '@path': path }, min: 1 });
    const rules = (count: number) => Array.from({ length: count }, () => ({ condition: length() }));
    const failures: unknown[] = [];
    const failed = (error: unknown): void => { failures.push((error as { code: string }).code); };
    expect(evaluateChecks(rules(10), evaluationOf(surface, { failed })).isValid).toBe(true);
    expect(failures).toEqual([]);
    expect(evaluateChecks(rules(12), evaluationOf(surface, { failed })).validationResults).toHaveLength(2);
    expect(failures.splice(0)).toEqual(['RECURSION_LIMIT_EXCEEDED', 'RECURSION_LIMIT_EXCEEDED']);
    const passed = { valid: true };
    expect(resolveDynamic(Array.from({ length: 12 }, () => length()), evaluationOf(surface, { failed }))).toEqual([...Array.from({ length: 10 }, () => passed), null, null]);
    expect(failures.splice(0)).toEqual(['RECURSION_LIMIT_EXCEEDED', 'RECURSION_LIMIT_EXCEEDED']);
    // The next component starts anew.
    expect(evaluateChecks([{ condition: length('/short') }], evaluationOf(surface, { failed })).isValid).toBe(true);
  });

  it('make no more text of a large object once they have read as much as one drawing may', () => {
    const { surface } = page({ yes: true });
    let made = 0;
    const large = { toJSON: () => { made += 1; return 'x'.repeat(1_000_000); } };
    const conditions = (path: string): object[] => [call('length', { value: { '@path': path }, min: 1 }), ...[`\${${path}}`, { '@path': path }].map(value => call('formatString', { value }))];
    const evaluation = evaluationOf(surface, { read: path => (path === '/large' ? large as never : surface.dataModel.get(path)) });
    // One budget for all of them, as for the rows of a template. The limit is reached with the tenth text.
    for (let row = 0; row < 50; row += 1) for (const condition of conditions('/large')) evaluateChecks([{ condition }], evaluation);
    expect(made).toBe(10);
    // What asks for no such text is still worked out.
    expect(evaluateChecks([{ condition: { '@path': '/yes' } }, { condition: call('not', { value: false }) }], evaluation).isValid).toBe(true);
  });

  it('do not share one budget', () => {
    const { surface } = page({ text: 'x'.repeat(9000) });
    const rule = { condition: call('length', { value: call('formatString', { value: { '@path': '/text' } }), max: 9000 }) };
    expect(evaluateChecks([rule, rule, rule], evaluationOf(surface))).toMatchObject({ isValid: true });
    expect(resolveDynamic(rule.condition, evaluationOf(surface))).toEqual({ valid: true });
  });
});
