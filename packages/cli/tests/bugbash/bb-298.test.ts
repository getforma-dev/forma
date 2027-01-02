// BB-298 (3.2.7 bug hunt, C.3): for a style sheet that names a font, check said
// to write it as a data: URL. The app's own server sends font-src 'self', so the
// browser does not load that one; img-src takes data:. What was tried with
// @getforma/build 3.2.0 and the server of the dashboard template: the .woff2
// files of fontDir are served at /_assets/<file>.woff2, and a style sheet of
// cssEntries keeps an @font-face rule that names one.

import { describe, expect, it } from 'vitest';
import { check, DOORS, lintApp } from '../lint-app.js';

const FACE = "@font-face { font-family: f; src: url('./f.woff2') }\n";

describe('BB-298: a font of a style sheet', () => {
  it.each(DOORS)('%s: the fix line gives fontDir and the address that the server has, and data: URLs for pictures alone', async (_door, door) => {
    for (const [home, files] of [
      ["import './page.css';\n", { 'src/home/page.css': FACE, 'src/home/f.woff2': 'x' }],
      ["import 'type/type.css';\n", { 'node_modules/type/type.css': FACE, 'node_modules/type/f.woff2': 'x' }],
    ] as const) {
      const r = await check(lintApp(home, { files }), door);
      expect(r.found).toEqual([['CHECK-001', expect.any(String), 1, expect.any(Number), expect.stringContaining('No loader is configured for ".woff2" files')]]);
      const { fix } = r.data.diagnostics[0];
      expect(fix).toContain('url("/_assets/<file>.woff2"), with the files in fontDir');
      expect(fix).toContain('pictures as data: URLs');
      expect(fix).not.toMatch(/fonts[^.,]*data:/);
      // The sheet itself is no import (BB-297).
      expect(fix).toContain("outfile: 'widget.css' } in cssEntries of build.ts");
    }
  });
});
