// On 3.2.0 a second visit to the same standalone page through a grouped
// link can stop at "Recovery stopped". Let the browser own these visits.
import { expect, it } from 'vitest';
import { recipeText } from '../recipe-code.js';

it('shows how to leave the native layout for a standalone document', () => {
  const guidance = recipeText('add-layout').split(/^## /m)[0];
  expect(guidance).toMatch(/<a\b[^>]*\bdata-no-router=""[^>]*>/);
});
