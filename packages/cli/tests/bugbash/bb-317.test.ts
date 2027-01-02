// BB-317 (3.2.8 bug hunt, round 1, C.1): the advice on style sheets had uPlot as
// its example. A server-rendered page with uPlot does not build: BUILD-819 counts
// a part of the package as Forma's own code (FORMA-685). Who took the example
// for an offer got a page that stops. flatpickr builds, and stops in the browser
// at the starters' Trusted Types. So the line names no package: it has words for
// one, and for the sheet. Followed with flatpickr's sheet, in headless Chrome: its
// rules are on a server-rendered page of minimal and on a browser page of dashboard.

import { describe, expect, it } from 'vitest';
import { explainOwnCode } from '../../src/commands/explain.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { check, DOORS, lintApp } from '../lint-app.js';

const ENTRY = "put { input: 'node_modules/<package>/<file>.css', outfile: 'widget.css' } in cssEntries of build.ts, and 'widget' in the css list of its routes.";

describe('BB-317: the advice on a style sheet names no package', () => {
  it.each(DOORS)('%s: for a sheet that is imported and for one that the build refuses, whole', async (_door, door) => {
    const files = { 'node_modules/type/type.css': "@font-face { src: url('./f.woff2') }\n", 'node_modules/type/plain.css': 'p {}\n', 'node_modules/type/f.woff2': 'x' };
    const imported = await check(lintApp("import 'type/plain.css';\n", { files }), door);
    const refused = await check(lintApp("import 'type/type.css';\n", { files }), door);
    expect([imported, refused].map((r) => r.found.map(([code]) => code))).toEqual([['CHECK-104'], ['CHECK-001']]);
    const fixes = [...imported.data.diagnostics, ...refused.data.diagnostics, explainOwnCode(loadBundle('3.2.0'), 'CHECK-104')!].map(({ fix }) => fix);
    for (const fix of fixes) {
      expect(fix).toContain(ENTRY);
      expect(fix).not.toMatch(/uplot/i);
    }
    // Each ends with its own last words: the limit of 700 characters cuts none.
    expect(fixes.map((fix) => /[^.]+\.$/.exec(fix!)?.[0])).toEqual([
      " Where a package's script imports the sheet, give the app's own another outfile.",
      ' Fix the error the message names; forma verify build reports the same failure from the real build.',
      " Where a package's script imports the sheet, give the app's own another outfile.",
    ]);
  });
});
