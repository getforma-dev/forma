// BB-063, the class (every freshness test by mtime): the build's diagnostics
// JSON was taken for this run's when its mtime was within a second of the
// build's start. One an earlier build wrote just before verify ran was read
// as this build's, so a build that passed was reported with the earlier
// build's error. It is now told as the manifest is (BB-015): by its stamp
// before the script ran and after it.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { buildTs, stackApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const REPORT = JSON.stringify({
  version: 1,
  strict: true,
  diagnostics: [{ code: 'BUILD-610', severity: 'error', file: 'src/home/app.tsx', line: 28, column: 8, message: 'missing declared island input label' }],
});

/** An app whose build.ts names a diagnostics JSON, with one an earlier build wrote a moment ago. */
function app(buildJs: string): string {
  const root = stackApp(buildJs);
  writeFileSync(path.join(root, 'admin', 'build.ts'), buildTs().replace("outputDir: 'dist',", "outputDir: 'dist',\n  diagnosticsJson: 'dist/diagnostics.json',"));
  write(path.join(root, 'admin', 'dist', 'diagnostics.json'), REPORT);
  return root;
}

describe("BB-063: the diagnostics JSON is this run's only when this run wrote it", () => {
  it('a report an earlier build wrote a moment ago is not read for a build that passed', async () => {
    const r = await verify(app(WRITES_MANIFEST()), 'build');
    expect(r.data.diagnostics).toEqual([]);
    expect(r.exit).toBe(0);
  }, 60_000);

  it('a report this run wrote is read, also with the same bytes as the earlier one', async () => {
    const r = await verify(app(`${WRITES_MANIFEST()}fs.writeFileSync('dist/diagnostics.json', ${JSON.stringify(REPORT)});\nprocess.exit(1);\n`), 'build');
    expect(r.data.diagnostics.map((d) => [d.code, d.file, d.line, d.column])).toEqual([['BUILD-610', 'admin/src/home/app.tsx', 28, 8]]);
    expect(r.exit).toBe(2);
  }, 60_000);
});
