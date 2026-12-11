// DOC-11 (bug bash round 6, review): the way out of a navigation group's 500
// was a 500 too. PageHandle::render refuses a context that has the navigation
// config (RENDER-601), and the one `ctx` that the native-router template and
// add-layout show has it. The sentence also said that `forma check` passes
// what such a page may not hold; it reports some of it (TS2322, TS2339).

import { describe, expect, it } from 'vitest';
import { recipeText } from '../recipe-code.js';

/** The sentences that render a page of a native-router app on its own. */
const OUTSIDE: [string, string][] = [
  ['add-layout', 'state.about.render('],
  ['add-page', 'state.not_found.render('],
];

describe('DOC-11: a page outside the navigation group', () => {
  it.each(OUTSIDE)('recipes/%s gives %s a context of its own, with no with_navigation', (name, call) => {
    const line = recipeText(name).split('\n').find((l) => l.includes(call)) ?? '';
    expect(line).toMatch(/\.render\(&\w+ \{\}, &RenderCtx::new\(\)\.with_title\("[^"]+"\)\)/);
    expect(line).toMatch(/no `with_navigation`/);
  });

  it('add-layout does not say that forma check passes what such a page may not hold', () => {
    const line = recipeText('add-layout').split('\n').find((l) => l.includes('RENDER-601')) ?? '';
    expect(line).not.toMatch(/`forma check` passes/);
    expect(line).toMatch(/`forma check` may not report/);
  });
});
