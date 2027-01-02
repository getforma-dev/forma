// BB-309 (3.2.7 bug hunt, round 4, A.4): the advice on style sheets says that an
// entry of cssEntries with `tailwind: true` knows @apply. Tailwind stops there:
// "Cannot apply unknown utility class". Tried with the dashboard starter: the
// sheet needs an @reference to the app's own Tailwind sheet, as
// `@reference "../styles/dashboard.css";`. With `@reference "tailwindcss";` the
// colours of the app's own theme are not known.

import { describe, expect, it } from 'vitest';
import { explainOwnCode } from '../../src/commands/explain.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { check, DOORS, lintApp } from '../lint-app.js';

describe('BB-309: what @apply needs beside tailwind: true', () => {
  it.each(DOORS)('%s: the advice on a style sheet names the @reference, and is not cut', async (_door, door) => {
    const sheet = await check(lintApp("import '../card.css';\n", { files: { 'src/card.css': '.card { @apply p-4; }\n' } }), door);
    const font = await check(lintApp("import '../card.css';\n", { files: { 'src/card.css': "@font-face { src: url('./f.woff2') }\n", 'src/f.woff2': 'x' } }), door);
    expect([sheet, font].map((r) => r.found.map(([code]) => code))).toEqual([['CHECK-104'], ['CHECK-001']]);
    for (const { fix } of [...sheet.data.diagnostics, ...font.data.diagnostics, explainOwnCode(loadBundle('3.2.0'), 'CHECK-104')!]) {
      expect(fix).toContain("Only an entry with tailwind: true, of one file, follows an @import and knows @apply, after an @reference to the app's Tailwind sheet.");
      expect(fix).toMatch(/\.$/);
    }
  });
});
