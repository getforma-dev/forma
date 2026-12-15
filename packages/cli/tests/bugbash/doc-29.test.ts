// DOC-29 (bug bash round 11, H1.4): recipes/browser-page's "post, then
// refetch" never said that a row whose key stays the same keeps its old
// content after a refetch unless createList gets updateOnItemChange.

import { describe, expect, it } from 'vitest';
import { recipeText } from '../recipe-code.js';

describe('DOC-29: browser-page, an edited row with the same key', () => {
  it("section 5 gives createList's rerender option", () => {
    const section = recipeText('browser-page').split('## 5.')[1]?.split('\n## ')[0] ?? '';
    expect(section).toContain("updateOnItemChange: 'rerender'");
  });
});
