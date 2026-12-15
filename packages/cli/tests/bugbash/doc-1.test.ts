// DOC-1 (bug bash round 5, review): add-layout's page with a parameter gives
// `Leaf` a lifetime. Its `render` is an async fn, where rustc refuses the
// elided one (E0726), and `forma check` cannot see that: the sample followed
// word for word stopped at VERIFY-002.

import { describe, expect, it } from 'vitest';
import { recipeText } from '../recipe-code.js';

describe('DOC-1: add-layout, a page with a parameter', () => {
  it("says that render, an async fn, takes Leaf<'_> once Leaf has a lifetime", () => {
    const section = recipeText('add-layout').split(/^## /m).find((s) => s.includes("enum Leaf<'a>")) ?? '';
    expect(section).toMatch(/\brender\b.*\bleaf: Leaf<'_>/);
  });
});
