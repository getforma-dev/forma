// BB-084 (bug bash round 3, T4.4): the add-island recipe claimed its steps for
// native-router pages, where its `await activateIslands({ Toggle })` is
// BUILD-611. It now says what differs there. The slow suite compiles both
// forms on the scaffolded templates (tests/slow/recipe-code.test.ts).

import { describe, expect, it } from 'vitest';
import { RECIPE_TEMPLATE, TEMPLATES } from '../../scripts/check-recipes.mjs';
import { islandPageForNativeRouter, nativeRouterRegistration, recipeText, tsxBlocks } from '../recipe-code.js';

describe('BB-084: add-island says what is true on each template it names', () => {
  const text = recipeText('add-island');

  it('does not claim its steps, as printed, for native-router pages', () => {
    expect(text).not.toContain('the same steps work on any SSR page');
  });

  it('keeps the await form for minimal (the template\'s own) and gives the form without await for native-router', () => {
    expect(tsxBlocks(text)).toContain('\nawait activateIslands({ Toggle });\nmount(() => About(), \'#app\');\n');
    expect(nativeRouterRegistration(text)).toBe('activateIslands({ Toggle });');
    const page = islandPageForNativeRouter(text);
    expect(page).toContain('\nactivateIslands({ Toggle });\nmount(');
    expect(page).not.toMatch(/await/);
    // It names the finding an agent gets from the other form.
    expect(text.split('\n').find((l) => l.includes('native-router') && l.includes('activateIslands'))).toContain('BUILD-611');
  });

  it('the class: no code recipe claims, on its Template line, another template for its steps', () => {
    for (const [name, target] of Object.entries(RECIPE_TEMPLATE as Record<string, string>)) {
      const line = /^Template: .*$/m.exec(recipeText(name))![0];
      const claim = /^Template: [a-z-]+ \(([^)]*)\)/.exec(line)?.[1] ?? '';
      for (const other of (TEMPLATES as readonly string[]).filter((t) => t !== target)) expect(claim, `${name}: ${claim}`).not.toContain(other);
    }
  });
});
