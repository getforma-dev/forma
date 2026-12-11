// BB-065 (bug bash round 3, T4.2; decision D68(g)): verify's VERIFY-001 for an
// esbuild error named the file relative to admin/ (where the script ran) with
// esbuild's 0-based column: `src/about/app.tsx:6:26` for what forma check
// reports as `admin/src/about/app.tsx:6:27`. From the app root that path does
// not exist, and the next line says "Fix each finding at its file:line".
//
// The place is corrected where verify takes the build's findings (the parser's
// own output is pinned on main): every relative file is resolved against the
// npm folder, and esbuild's column gets 1 added.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { stackApp, tsOnlyApp, verify } from './r3-verify-app.js';

/** A build script that prints `stderr` and fails. */
const fails = (stderr: string) => `process.stderr.write(${JSON.stringify(stderr)});\nprocess.exit(1);\n`;
const places = (r: { data: { diagnostics: Array<{ code: string; file: string; line: number; column: number }> } }) =>
  r.data.diagnostics.map((d) => [d.code, d.file, d.line, d.column]);

const ESBUILD = `✘ [ERROR] Expected ">" but found "<"

    src/about/app.tsx:6:26:
      6 │       <a href="/">Home</a
        ╵                           ^

src/about/app.tsx:6:26: ERROR: Expected ">" but found "<"
`;

describe('BB-065: the place of a build finding is root-relative and 1-based', () => {
  it("an esbuild error is at the app-root path with check's column", async () => {
    const r = await verify(stackApp(fails(ESBUILD)), 'build');
    expect(places(r)).toEqual([['VERIFY-001', 'admin/src/about/app.tsx', 6, 27]]);
    expect(r.exit).toBe(2);
  }, 60_000);

  it('in a TypeScript-only app the npm folder is the root, so only the column moves', async () => {
    const r = await verify(tsOnlyApp(fails('src/main.ts:3:11: ERROR: Unexpected "}"\n')), 'build');
    expect(places(r)).toEqual([['VERIFY-001', 'src/main.ts', 3, 12]]);
  }, 60_000);

  it('a coded line with a relative file is resolved the same way, its column as printed', async () => {
    const r = await verify(stackApp(fails('src/home/app.tsx:28:8  BUILD-610  missing declared island input label\n  IR: BUILD-601 src/about/app.tsx:4:2: island has no root\n')), 'build');
    expect(places(r)).toEqual([
      ['BUILD-610', 'admin/src/home/app.tsx', 28, 8],
      ['BUILD-601', 'admin/src/about/app.tsx', 4, 2],
    ]);
  }, 60_000);

  it('an absolute file, as the build prints its own findings today, is unchanged', async () => {
    const root = stackApp('');
    const abs = path.join(root, 'admin', 'src', 'home', 'app.tsx');
    writeFileSync(path.join(root, 'admin', 'build-fake.cjs'), fails(`${abs}:28:8  BUILD-610  missing declared island input label\n`));
    const r = await verify(root, 'build');
    expect(places(r)).toEqual([['BUILD-610', 'admin/src/home/app.tsx', 28, 8]]);
  }, 60_000);
});
