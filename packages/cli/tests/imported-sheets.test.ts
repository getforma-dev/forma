// CHECK-104 (BB-297) is about what @getforma/build 3.2 does with a style sheet
// that a page imports. From 3.3 on the build links it on the routes of that
// page, under a name of its own (FORMA-650), so there is nothing to say.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../src/commands/check.js';
import type { CheckData } from '../src/core/render.js';
import { makeStack, write } from './fixtures.js';
import { lintApp } from './lint-app.js';

/** The codes that check has for an app of this version whose page imports a style sheet, and whose own has the name of that page. */
async function codes(version: string, ssr: boolean): Promise<string[]> {
  const root = lintApp("import '../extra.css';\n", { files: { 'src/extra.css': '.extra { color: red }\n', 'src/app.css': 'p { margin: 0 }\n' }, ssr });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", "outputDir: 'dist',\n  cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }],"));
  // Every Forma package at that version; the compiler stays the stand-in.
  const compiler = path.join(root, 'admin/node_modules/@getforma/compiler/package.json');
  const standIn = readFileSync(compiler, 'utf8');
  makeStack(root, { core: version, build: version, compiler: version }, { 'forma-server': version, 'forma-ir': version });
  write(compiler, standIn.replace('3.2.0', version));
  // By the CLI of the same version: any other refuses the app before it looks at its pages.
  const { data } = (await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: version })) as { data: CheckData };
  expect(data.layers.lint).toBe('ran');
  return data.diagnostics.map(({ code }) => code);
}

describe('a style sheet that a page imports, by the version of @getforma/build', () => {
  it.each(['3.3.0', '3.3.0-dev.1', '3.10.2', '4.0.0'])('%s: no finding', async (version) => {
    for (const ssr of [false, true]) expect(await codes(version, ssr)).toEqual([]);
  });

  it.each(['3.2.0', '3.2.9'])('%s: CHECK-104', async (version) => {
    for (const ssr of [false, true]) expect(await codes(version, ssr)).toEqual(['CHECK-104']);
  });
});
