// BB-305 (3.2.7 bug hunt, round 2, H1.5): a person who imports a picture in a
// page read what to do with a style sheet, and no document said how a page gets
// a picture. Tried with the servers of the minimal and the native-router
// template, and a browser: a folder of its own, embedded and served as Assets
// is, gives the file with its type; a page of a navigation group takes no
// <img>, and draws it as a background.

import { describe, expect, it } from 'vitest';
import { check, DOORS, lintApp } from '../lint-app.js';

const ROUTE = '.route("/pictures/{*filename}", get(assets::serve_asset::<Pictures>))';

describe('BB-305: a picture that a page imports', () => {
  it.each(DOORS)('%s: the fix line says how the server gives it and how a page shows it, and nothing of style sheets', async (_door, door) => {
    for (const ssr of [false, true]) {
      for (const name of ['carrot.png', 'Photo.JPG', 'logo.svg']) {
        const r = await check(lintApp(`import picture from './${name}';\nconsole.log(picture);\n`, { files: { [`src/home/${name}`]: 'x' }, ssr }), door);
        expect(r.found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 21, expect.stringContaining('No loader is configured for ')]]);
        const { fix } = r.data.diagnostics[0];
        for (const part of ['#[derive(Embed)] #[folder = "admin/src/pictures/"] struct Pictures;', ROUTE, '<img src="/pictures/<file>">', 'navigation group']) expect(fix).toContain(part);
        expect(fix).not.toContain('cssEntries');
      }
    }
  }, 60_000);

  it('control: one that a style sheet names, and another kind of file, have the line that they had', async () => {
    for (const [home, files] of [
      ["import './page.css';\n", { 'src/home/page.css': ".a { background: url('./carrot.png') }\n", 'src/home/carrot.png': 'x' }],
      ["import 'map/map.css';\n", { 'node_modules/map/map.css': ".a { background: url('./pin.png') }\n", 'node_modules/map/pin.png': 'x' }],
      ["import 'widget';\n", { 'node_modules/widget/index.js': "import './pin.png';\n", 'node_modules/widget/pin.png': 'x' }],
      ["import words from './words.md';\nconsole.log(words);\n", { 'src/home/words.md': 'x' }],
    ] as const) {
      for (const ssr of [false, true]) {
        const [found, ...more] = (await check(lintApp(home, { files, ssr }))).data.diagnostics;
        expect([found.code, more]).toEqual(['CHECK-001', []]);
        expect(found.fix).toContain('in cssEntries of build.ts');
        expect(found.fix).not.toContain('/pictures/');
      }
    }
  }, 60_000);
});
