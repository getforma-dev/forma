// BB-065, from the review of PR #268: esbuild names a module no file holds by
// its namespace (`forma-virtual:entry:1:5: ERROR: ...`, a plugin's virtual
// entry). Resolving every relative name against the npm folder turned that
// into `admin/forma-virtual:entry`, a file that does not exist; main showed
// the name as printed. A namespaced name is not a path: it stays as printed,
// and without its source line, the UTF-16 column is unknown (D81e).

import { describe, expect, it } from 'vitest';
import { placeBuildFindings } from '../../src/commands/verify.js';
import { parseBuildOutput } from '../../src/core/build-report.js';
import { stackApp, verify } from './r3-verify-app.js';

/** A build script that prints `stderr` and fails. */
const fails = (stderr: string) => `process.stderr.write(${JSON.stringify(stderr)});\nprocess.exit(1);\n`;

describe('BB-065: a name with a namespace is not a file under the npm folder', () => {
  it('verify preserves the virtual name and line with an unknown column', async () => {
    const r = await verify(stackApp(fails('forma-virtual:entry:1:5: ERROR: Could not resolve "./missing"\n')), 'build');
    expect(r.data.diagnostics.map((d) => [d.code, d.file, d.line, d.column])).toEqual([['VERIFY-001', 'forma-virtual:entry', 1, 0]]);
  }, 60_000);

  it('a namespace before a path stays; a path with a colon further in, and a drive, are still paths', () => {
    const npmDir = process.platform === 'win32' ? 'C:\\app\\admin' : '/app/admin';
    const lines = ['ns.plugin:pages/home.tsx:2:0: ERROR: a', 'src/a:b.tsx:3:4: ERROR: b', 'src/c.tsx:5:6: ERROR: c'];
    const placed = placeBuildFindings(parseBuildOutput(lines.join('\n'), true, npmDir), npmDir, 'output');
    const at = (rel: string) => (process.platform === 'win32' ? `${npmDir}\\${rel.replace(/\//g, '\\')}` : `${npmDir}/${rel}`);
    expect(placed.map((d) => [d.file, d.line, d.column])).toEqual([
      ['ns.plugin:pages/home.tsx', 2, 0],
      [at('src/a:b.tsx'), 3, 0],
      [at('src/c.tsx'), 5, 0],
    ]);
  });
});
