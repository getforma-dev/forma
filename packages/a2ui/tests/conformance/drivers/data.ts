// `data_model` and `resolve_path`: the data model on its own.
import assert from 'node:assert/strict';
import { A2uiError, DataModel, resolvePath, type Json, type Subscription } from '../../../src/engine.js';
import { codesFor } from '../expectations.js';
import { isFields, LABELS, onlyKeys, type Case, type Fields } from '../suites.js';

/** Changes an object the harness handed over earlier, to see that the model kept a copy. */
function mutate(target: unknown, path: string, value: unknown): void {
  const segments = path.split('/').filter(segment => segment !== '');
  const last = segments.pop();
  const holder = segments.reduce<unknown>((node, segment) => (isFields(node) ? node[segment] : undefined), target);
  assert(last !== undefined && isFields(holder), `mutate_input: nothing at ${path}`);
  holder[last] = value;
}

export function dataModel(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'catalog', 'initial', 'watch', 'steps'], 'a data_model case');
  const model = new DataModel((testCase.initial ?? {}) as Json);
  const told: string[] = [];
  const watches = (testCase.watch as string[] ?? []).map((path): [string, Subscription] => [path, model.subscribe(path, () => told.push(path))]);
  let input: unknown;

  for (const [index, step] of (testCase.steps as Fields[]).entries()) {
    const where = `step ${index} (${String(step.op)} ${String(step.path)})`;
    onlyKeys(step, ['op', 'path', 'value', 'expect', 'expect_absent', 'expect_type', 'expect_error', 'expect_notified', 'expect_values'], where);
    const path = String(step.path ?? '');
    told.length = 0;
    const run = (): unknown => {
      switch (step.op) {
        case 'get': return model.get(path);
        case 'set': return model.set(path, (input = structuredClone(step.value)) as Json);
        case 'delete': return model.set(path, undefined);
        case 'mutate_input': return mutate(input, path, step.value);
        case 'dispose': return model.dispose();
        default: throw new Error(`the harness does not know the op ${String(step.op)}`);
      }
    };

    if (isFields(step.expect_error)) {
      const { category, message = '', ...rest } = step.expect_error;
      onlyKeys(rest, [], `${where} expect_error`);
      assert.throws(run, (error: unknown) => error instanceof A2uiError && codesFor(category).includes(error.code) && error.message.includes(String(message)), where);
    } else {
      assert.equal(step.expect_error, undefined, `${where}: expect_error must be an object`);
      const value = run();
      if ('expect' in step) assert.deepEqual(value, step.expect, where);
      if ('expect_absent' in step) assert.equal(value === undefined, step.expect_absent, where);
      if ('expect_type' in step) assert.equal(Array.isArray(value) ? 'list' : typeof value, step.expect_type, where);
    }
    if ('expect_notified' in step) assert.deepEqual([...told].sort(), [...step.expect_notified as string[]].sort(), `${where}: who was told`);
    for (const [watched, expected] of Object.entries((step.expect_values ?? {}) as Fields)) {
      const matching = watches.filter(([path]) => path === watched);
      assert(matching.length > 0, `${where}: ${watched} is not watched`);
      for (const [, subscription] of matching) assert.deepEqual(subscription.value, expected, `${where}: the value at ${watched}`);
    }
  }
}

export function resolvePathCase(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'catalog', 'args', 'expect'], 'a resolve_path case');
  const args = testCase.args as Fields;
  onlyKeys(args, ['path', 'contextPath'], 'args');
  assert.equal(resolvePath(String(args.path), String(args.contextPath ?? '/')), testCase.expect);
}
