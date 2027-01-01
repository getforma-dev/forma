// `validate_common_type`: a value against one definition of the standard's common types, by the table the engine checks messages with.
import assert from 'node:assert/strict';
import { check } from '../../../../shared/check.js';
import * as places from '../../../src/generated/schema.js';
import { codesFor } from '../expectations.js';
import { isFields, LABELS, onlyKeys, type Case, type Fields } from '../suites.js';

export function validateCommonType(testCase: Case): void {
  onlyKeys(testCase, [...LABELS, 'definition', 'steps'], 'the case');
  const constant = String(testCase.definition).replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toUpperCase();
  const place = (places as unknown as Record<string, unknown>)[constant];
  assert(typeof place === 'number', `no table has a place for ${String(testCase.definition)}`);
  for (const step of testCase.steps as Fields[]) {
    onlyKeys(step, ['value', 'expectError'], 'a step');
    if (step.expectError !== undefined) assert(isFields(step.expectError) && codesFor(step.expectError.category).includes('VALIDATION_FAILED'));
    assert.equal(check(places.A2UI_SCHEMA, place, step.value).length > 0, step.expectError !== undefined, JSON.stringify(step.value));
  }
}
