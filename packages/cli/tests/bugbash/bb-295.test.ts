// BB-295 (3.2.7 bug hunt, B.2): a folder of the app beside admin/, whose file
// imports a package of admin/node_modules. esbuild looks for a package from the
// importing file upward, so the build stops there. check said "no findings", by
// the rule for a package that is not installed (D36); this one is installed, and
// no npm install mends it.

import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, tsconfig, type Given } from '../lint-app.js';

/** An app whose home page imports `shared/clock.ts`, a folder beside admin/, by an alias; admin/ has the package marked. */
function app(clock: string, files: Given['files'] = {}): string {
  return lintApp("import { now } from '@shared/clock';\nconsole.log(now);\n", {
    files: { 'tsconfig.json': tsconfig({ paths: { '@shared/*': ['../shared/*'], marked: ['./node_modules/marked'] } }), 'node_modules/marked/index.js': 'exports.parse = () => "";\n', '../shared/clock.ts': clock, ...files },
  });
}

describe('BB-295: a package that is installed, and that the importing file does not reach', () => {
  it.each(DOORS)('%s: CHECK-001 at the import, with where the package is', async (_door, door) => {
    const root = app("import { parse } from 'marked';\nexport const now = parse;\n");
    expect(await build(root)).toEqual({ errors: ['Could not resolve "marked"'] });
    const r = await check(root, door);
    expect(r.found).toEqual([['CHECK-001', 'shared/clock.ts', 1, 23, 'Could not resolve "marked": it is installed in admin/node_modules, which an import from shared/ does not reach']]);
    // Not to map the package in a tsconfig.json beside the file: the build takes that, and TypeScript does not.
    expect(r.data.diagnostics[0].fix).toBe('Move the file into admin/.');
  });

  it('a path in a package, and one with a scope', async () => {
    const r = await check(app("import '@acme/ui/sheet.css';\nexport const now = 1;\n", { 'node_modules/@acme/ui/sheet.css': '.a {}\n' }));
    expect(r.found.map(([code, file, line, , message]) => [code, file, line, message])).toEqual([['CHECK-001', 'shared/clock.ts', 1, 'Could not resolve "@acme/ui/sheet.css": it is installed in admin/node_modules, which an import from shared/ does not reach']]);
  });

  it('control: what the fix line says builds, and is no finding', async () => {
    const root = app('', { 'src/shared/clock.ts': "import { parse } from 'marked';\nexport const now = parse;\n", 'tsconfig.json': tsconfig({ paths: { '@shared/*': ['./src/shared/*'] } }) });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('control: a package that a tsconfig.json beside the file maps is no finding', async () => {
    const root = app("import { parse } from 'marked';\nexport const now = parse;\n", { '../shared/tsconfig.json': tsconfig({ paths: { marked: ['../admin/node_modules/marked'] } }) });
    expect(await build(root)).toEqual({ files: expect.any(Array) });
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('control: a package that package.json names and that is in no node_modules of the app stays no finding (D36)', async () => {
    const root = app("import x from 'not-installed';\nexport const now = x;\n", { 'package.json': JSON.stringify({ name: 'admin', dependencies: { 'not-installed': '^1.0.0' } }) });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "not-installed"'] });
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });
});
