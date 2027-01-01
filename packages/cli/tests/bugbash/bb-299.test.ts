// BB-299 (3.2.7 bug hunt, round 1, C.4): for a type error inside an installed
// package's .d.ts the fix line said to fix it at its file:line, in
// node_modules, where the next npm ci undoes it (D82a; BB-205 had its own line
// for Forma's jsx.d.ts alone). It now says whose error it is, and names
// "skipLibCheck", which passes over the type errors of every .d.ts file, and
// another version of the package, the one way past a syntax error there or an
// error in source that a package ships as .ts.

import { cpSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { resetTypesSessions, typesCatalogue } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const fixOf = (code: string, file: string, mode: 'stack' | 'ts-only' = 'stack') => typesCatalogue(code, "Type 'P' does not satisfy the constraint 'Q'.", mode, file).fix;

describe("BB-299: an error inside an installed package is not the app's to fix", () => {
  it('the fix line, followed: check is clean, and finds what is wrong in the app itself', async () => {
    resetTypesSessions();
    const root = makeStack(tempDir());
    const admin = path.join(root, 'admin');
    cpSync(OWN_TS, path.join(admin, 'node_modules', 'typescript'), { recursive: true });
    const grid = path.join(admin, 'node_modules', 'grid');
    write(path.join(grid, 'package.json'), '{"name":"grid","version":"1.0.0","types":"index.d.ts"}');
    const types = "import type { JSX } from 'not-installed';\nexport declare function grid(rows: number): JSX;\n";
    write(path.join(grid, 'index.d.ts'), types);
    const page = path.join(admin, 'src', 'page.ts');
    write(page, "import { grid } from 'grid';\nexport const shown = grid(2);\n");
    const config = path.join(admin, 'tsconfig.json');
    write(config, JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] }, include: ['src'] }));
    const check = async () => (await checkCommand.run({}, { cwd: root, cliVersion: ownVersion() })).data;

    const before = await check();
    expect(before.diagnostics.map((d) => [d.code, d.file])).toEqual([['TS2307', 'admin/node_modules/grid/index.d.ts']]);
    const { fix } = before.diagnostics[0];
    expect(fix).not.toContain('file:line');
    expect(fix).toContain('"skipLibCheck": true');
    expect(fix).toContain('admin/tsconfig.json');

    const parsed = JSON.parse(readFileSync(config, 'utf8'));
    parsed.compilerOptions.skipLibCheck = true;
    write(config, JSON.stringify(parsed));
    expect((await check()).diagnostics).toEqual([]);
    write(page, "import { grid } from 'grid';\nexport const shown = grid('two');\n");
    expect((await check()).diagnostics.map((d) => [d.code, d.file])).toEqual([['TS2345', 'admin/src/page.ts']]);
    // TypeScript parses each file all the same: there the option does not help, and the line says so.
    write(path.join(grid, 'index.d.ts'), `${types}export type Cut = {\n`);
    const syntax = (await check()).diagnostics.find((d) => d.code === 'TS1005');
    expect(syntax?.file).toBe('admin/node_modules/grid/index.d.ts');
    expect(syntax?.fix).toMatch(/syntax/);
    expect(syntax?.fix).toMatch(/another version of the package/);
  }, 120_000);

  it.each(['index.d.ts', 'index.d.mts', 'index.d.cts', 'style.d.css.ts'])('%s in a package: the option, in the tsconfig.json of the app', (name) => {
    const file = path.join('node_modules', 'grid', name);
    expect(fixOf('TS2344', path.join('admin', file))).toContain('admin/tsconfig.json');
    expect(fixOf('TS2344', file, 'ts-only')).toContain('tsconfig.json');
    expect(fixOf('TS2344', file, 'ts-only')).not.toContain('admin/');
  });

  it('source that a package ships as .ts, which the option does not pass over: another version alone', () => {
    const fix = fixOf('TS2344', path.join('admin', 'node_modules', 'grid', 'src', 'index.ts'));
    expect(fix).toMatch(/another version of the package/);
    expect(fix).not.toContain('skipLibCheck');
    expect(fix).not.toContain('file:line');
  });

  it("a message that Forma's own types give in the app's code is no advice for a package's", () => {
    const known = "Type 'Element' is not assignable to type 'string | number | HTMLElement'";
    expect(typesCatalogue('TS2322', known, 'stack', path.join('admin', 'node_modules', 'grid', 'index.d.ts')).fix).toContain('skipLibCheck');
    expect(typesCatalogue('TS2322', known, 'stack', path.join('admin', 'src', 'page.tsx')).fix).toContain('createList');
  });

  it("control: Forma's jsx.d.ts keeps its own line (BB-205), and an app that stands in a node_modules folder the plain one", async () => {
    expect(fixOf('TS2430', path.join('admin', 'node_modules', '@getforma', 'core', 'dist', 'jsx.d.ts'))).toContain('admin/src/jsx.d.ts');
    expect(fixOf('TS2322', path.join('admin', 'src', 'page.ts'))).toContain('file:line');
    resetTypesSessions();
    const root = makeStack(path.join(tempDir(), 'node_modules', 'my-app'));
    cpSync(OWN_TS, path.join(root, 'admin', 'node_modules', 'typescript'), { recursive: true });
    write(path.join(root, 'admin', 'src', 'page.ts'), "export const n: number = 'x';\n");
    write(path.join(root, 'admin', 'tsconfig.json'), '{"compilerOptions":{"strict":true,"lib":["ES2022"],"types":[]},"include":["src"]}');
    const { data } = await checkCommand.run({}, { cwd: root, cliVersion: ownVersion() });
    expect(data.diagnostics.map((d) => [d.code, d.fix.includes('file:line')])).toEqual([['TS2322', true]]);
  }, 60_000);
});
