// BB-138 (bug bash round 5, D.2): a wrong import path, or a module that does
// not parse, gave the page a false BUILD-610 beside esbuild's own error: the
// compiler had judged a page it could not read whole. The build prints
// esbuild's error alone, and so does forma check: it is the page's one finding.
//
// The real esbuild, with a compiler that reports what a page's comments say
// (check-fixtures.ts). The real compiler is in slow/check-templates.test.ts.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { ownVersion } from '../../src/core/versions.js';
import { write } from '../fixtures.js';
import { realEsbuildApp } from './r2-fixtures.js';

const FALSE_610 = '// report: BUILD-610 4 1 Invalid declared page props\n// note: BUILD-205 5 1 a note\n';

/** What check finds, with these files under admin/src. */
async function found(files: Record<string, string>): Promise<unknown[]> {
  const root = realEsbuildApp();
  for (const [file, text] of Object.entries(files)) write(path.join(root, 'admin', 'src', file), text);
  const { exit, data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  expect(exit).toBe(2);
  return data.diagnostics.map((d) => [d.code, d.page, `${d.file}:${d.line}:${d.column}`, d.message]);
}

const HELLO = 'export function Hello() { return null; }\n';
const home = (from: string) => `${FALSE_610}import { Hello } from '${from}';\nHello();\n`;

describe('BB-138: a module of a page that esbuild could not resolve or parse is the only finding of that page', () => {
  it('an import that does not resolve', async () => {
    expect(await found({ 'home/app.tsx': home('../Helo'), 'Hello.tsx': HELLO })).toEqual([['CHECK-001', 'home', 'admin/src/home/app.tsx:3:23', 'Could not resolve "../Helo"']]);
  });

  it('an imported module that does not parse', async () => {
    expect(await found({ 'home/app.tsx': home('../Hello'), 'Hello.tsx': `${HELLO}<<<<<<< HEAD\n` })).toEqual([['CHECK-001', 'home', 'admin/src/Hello.tsx:2:1', 'Unexpected "<<"']]);
  });

  it('two such modules: each of them, and the next page keeps what the compiler said', async () => {
    const files = { 'home/app.tsx': `${home('../Helo')}import '../gone';\n`, 'about/app.tsx': '// report: BUILD-501 1 1 a signal\n' };
    expect((await found(files)).map((f) => (f as string[]).slice(0, 3))).toEqual([
      ['CHECK-001', 'home', 'admin/src/home/app.tsx:3:23'],
      ['CHECK-001', 'home', 'admin/src/home/app.tsx:5:8'],
      ['BUILD-501', 'about', 'admin/src/about/app.tsx:1:1'],
    ]);
  });

  it('control: a page whose modules all read keeps what the compiler said', async () => {
    expect((await found({ 'home/app.tsx': home('../Hello'), 'Hello.tsx': HELLO })).map((f) => (f as string[])[0])).toEqual(['BUILD-610', 'BUILD-205']);
  });

  it("control: the compiler's own failure, uncoded too, is beside what it said", async () => {
    const files = { 'home/app.tsx': `// pageerror: the plugin failed\n${home('../Hello')}`, 'Hello.tsx': HELLO };
    expect((await found(files)).map((f) => (f as string[])[0])).toEqual(['BUILD-610', 'BUILD-205', 'CHECK-001']);
  });
});
