// BB-301 (3.2.7 bug hunt, D): `import 'leaflet/dist/leaflet.css'` before anybody
// ran npm i leaflet was "no findings", and the build stopped. check is silent
// about a package that is not installed, since TypeScript says it (D36); of an
// import without names, of one in a .js file and of one in a style sheet
// TypeScript says nothing. The silence is now for a package that the app's
// package.json names, which an install brings.

import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, tsconfig, type Given } from '../lint-app.js';
import { forma } from '../scaffold-app.js';

const HOME = 'admin/src/home/app.tsx';
const MISSING = (name: string, pkg: string) => `Could not resolve "${name}": ${pkg} is not installed, and admin/package.json does not name it`;
const LEAFLET = "import 'leaflet/dist/leaflet.css';\n";
/** An admin/package.json that names these packages in this field. */
const names = (pkg: string, field = 'dependencies') => JSON.stringify({ name: 'admin', private: true, [field]: { [pkg]: '^1.0.0' } });
const quiet = async (home: string, given: Given = {}) => {
  const root = lintApp(home, given);
  expect(await build(root)).toEqual({ errors: [expect.stringContaining('Could not resolve')] });
  const r = await check(root);
  expect(r.found).toEqual([]);
  expect(r.data.info.join('\n')).not.toMatch(/leaflet|left-pad/);
};

describe('BB-301: a package that is not installed, and that package.json does not name', () => {
  it.each(DOORS)('%s: CHECK-001 at the import, and the line that installs it', async (_door, door) => {
    for (const ssr of [false, true]) {
      const root = lintApp(LEAFLET, { ssr });
      expect(await build(root)).toEqual({ errors: ['Could not resolve "leaflet/dist/leaflet.css"'] });
      const r = await check(root, door);
      expect(r.found).toEqual([['CHECK-001', HOME, 1, 8, MISSING('leaflet/dist/leaflet.css', 'leaflet')]]);
      expect(r.data.diagnostics[0].fix).toBe('Correct the name, or install it: npm --prefix admin i leaflet');
    }
  });

  it('in a .js file, in a style sheet, by a name with a scope, and in an import()', async () => {
    const r = await check(lintApp("import './part.js';\nimport './page.css';\nvoid import('@acme/chart/core');\n", { files: { 'src/home/part.js': "import pad from 'left-pad';\nconsole.log(pad);\n", 'src/home/page.css': "@import 'leaflet/dist/leaflet.css';\n" } }));
    expect(r.found).toEqual([
      ['CHECK-001', HOME, 3, 13, MISSING('@acme/chart/core', '@acme/chart')],
      ['CHECK-001', 'admin/src/home/part.js', 1, 17, MISSING('left-pad', 'left-pad')],
      ['CHECK-001', 'admin/src/home/page.css', 1, 9, MISSING('leaflet/dist/leaflet.css', 'leaflet')],
    ]);
    expect(r.data.diagnostics[0].fix).toMatch(/npm --prefix admin i @acme\/chart$/);
  });

  it.each([
    ['admin/', 'admin', {}, 'npm i leaflet'],
    ['the app root, installed by pnpm', '', { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'node_modules/.modules.yaml': '' }, 'cd admin && pnpm add leaflet'],
  ])('the line is for the folder that the command runs in, and for who installed the app: %s', async (_where, cwd, files, line) => {
    const root = lintApp(LEAFLET, { files });
    const { diagnostics } = JSON.parse((await forma(path.join(root, cwd), ['check', '--json', '--no-types'])).out);
    expect(diagnostics).toMatchObject([{ code: 'CHECK-001', fix: `Correct the name, or install it: ${line}` }]);
  });

  it('once: not where the types layer reports that import', async () => {
    const given = (options: object): Given => ({ files: { 'tsconfig.json': tsconfig({ module: 'esnext', moduleResolution: 'bundler', noEmit: true, types: [], jsx: 'preserve', ...options }, { include: ['src'] }), 'src/home/part.js': "import pad from 'left-pad';\nconsole.log(pad);\n" } });
    const home = `import names from 'not-there';\n${LEAFLET}import './part.js';\nconsole.log(names);\n`;
    const app = (options: object) => {
      const root = lintApp(home, given(options));
      cpSync(path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')), path.join(root, 'admin/node_modules/typescript'), { recursive: true });
      return root;
    };
    const said = async (options: object) => (await check(app(options), DOORS[0][1], { noTypes: false })).found.filter(([, , line]) => line !== 0).map(([code, file, line]) => [code, file, line]);
    expect(await said({})).toEqual([['CHECK-001', HOME, 2], ['CHECK-001', 'admin/src/home/part.js', 1], ['TS2307', HOME, 1]]);
    expect(await said({ noUncheckedSideEffectImports: true })).toEqual([['CHECK-001', 'admin/src/home/part.js', 1], ['TS2307', HOME, 1], ['TS2307', HOME, 2]]);
  }, 60_000);

  it("Forma's old name is not one to install, and stays silent where package.json names it", async () => {
    const home = "import { h } from 'formajs';\nconsole.log(h);\n";
    const r = await check(lintApp(home));
    expect(r.found).toEqual([['CHECK-001', HOME, 1, 19, 'Could not resolve "formajs"']]);
    expect(r.data.diagnostics[0].fix).not.toContain('npm');
    await quiet(home, { files: { 'package.json': names('formajs') } });
  });
});

describe('BB-301: what stays without a finding and without a line (D36)', () => {
  it.each(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'])('a package that package.json names in %s', async (field) => {
    await quiet(LEAFLET, { files: { 'package.json': names('leaflet', field) } });
  });

  it('a package that the nearest package.json above the file names, in a workspace package of the app', async () => {
    const files = { '../packages/ui/index.ts': "import pad from 'left-pad';\nconsole.log(pad);\n" };
    const home = "import '../../../packages/ui';\n";
    await quiet(home, { files: { ...files, '../packages/ui/package.json': names('left-pad') } });
    // One above that is not the nearest.
    const r = await check(lintApp(home, { files: { ...files, '../packages/ui/package.json': '{ "name": "ui" }', '../package.json': names('left-pad') } }));
    expect(r.found).toEqual([['CHECK-001', 'packages/ui/index.ts', 1, 17, MISSING('left-pad', 'left-pad')]]);
  });

  it('where a package.json is not read, it may name the package', async () => {
    const r = await check(lintApp("import '../../../packages/ui';\n", { files: { '../packages/ui/index.ts': "import 'left-pad';\n", '../packages/ui/package.json': `{ "dependencies": { "left-pad": "1.3.0", } }\n` } }));
    expect(r.found.map(([, file, , , message]) => [file, message])).not.toContainEqual(['packages/ui/index.ts', expect.stringContaining('left-pad')]);
  });
});
