import { expect, it } from 'vitest';
import { documents, listed, nameOf, problemOf } from './conformance/documents.js';

it('accepts every valid schema fixture', () => {
  const valid = documents('valid');
  for (const each of valid) expect(problemOf(each), nameOf(each)).toBeUndefined();
  console.log(`AG-UI 1.0 schema fixtures, valid: ${valid.length} accepted of ${listed('valid')}`);
  expect(valid.length).toBeGreaterThan(100);
  expect(valid.length).toBe(listed('valid'));
});

it('refuses every invalid schema fixture for the reason upstream records', () => {
  const invalid = documents('invalid');
  for (const each of invalid) expect(problemOf(each), nameOf(each)).toBeUndefined();
  console.log(`AG-UI 1.0 schema fixtures, invalid: ${invalid.length} refused of ${listed('invalid')}`);
  expect(invalid.length).toBeGreaterThan(50);
  expect(invalid.length).toBe(listed('invalid'));
});
