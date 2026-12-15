// DOC-2 (bug bash round 5, review): add-page said that a not-found route with
// `js: []` stops the server. In a minimal app, the recipe's own template, it
// becomes a browser route instead: the server starts, verify full is done, and
// every unknown address is a blank page.

import { describe, expect, it } from 'vitest';
import { recipeText } from '../recipe-code.js';

describe('DOC-2: add-page, a not-found route with js: []', () => {
  it('names the blank page in a minimal app and BIND-107 in a native-router app', () => {
    const section = recipeText('add-page').split(/^## /m).find((s) => s.startsWith('6. A not-found page')) ?? '';
    expect(section).not.toMatch(/refuses to start/);
    expect(section).toMatch(/`js: \[\]`[^)]*blank page[^)]*BIND-107[^)]*native-router/);
  });
});
