// BB-165 (bug bash round 6, A.11): a build() call that holds no entryPoints (a
// misspelt 'entrypoints') was read as one that declares no page: `forma check`
// said "build.ts declares no server-rendered entry" and no findings, and
// `forma info` "pages: 0", with two pages in ssrEntryPoints. It is a page list
// that was not read, and nothing is said to be absent (D71(f)).

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { checkText } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const TABLE = "ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' },\n";
const MISSPELT = BUILD_TS.replace('entryPoints:', `${TABLE}  entrypoints:`);

async function ask(buildTs: string) {
  const root = makeCheckApp(tempDir(), {}, buildTs);
  write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
  const at = { cwd: root, cliVersion: ownVersion() };
  const { exit, data } = await checkCommand.run({ noTypes: true }, at);
  const info = (infoCommand.run({}, at) as { data: InfoData }).data;
  return { exit, data, check: checkText(data), info, infoText: infoCommand.text(info) };
}

describe('BB-165: a build() call in which no entryPoints was found is a page list that was not read', () => {
  it.each([
    ['misspelt, beside ssrEntryPoints', MISSPELT],
    ['misspelt, in a build that is not server-rendered', BUILD_TS.replace('entryPoints:', 'entrypoints:').replace('ssr: true', 'ssr: false')],
    ['left out', "import { build } from '@getforma/build';\nawait build({ app: 'fake', ssr: true, outputDir: 'dist' });\n"],
  ])('%s: check and info say so', async (_what, buildTs) => {
    const r = await ask(buildTs);
    expect(r.check).not.toContain('declares no server-rendered entry');
    expect(r.check).not.toContain('not a literal');
    expect(r.data.info).toContain('build.ts: no entryPoints was found in its build() call, so the check cannot say what its pages are');
    expect(r.data.info).toContain('compiler layer n/a: it could not run, because no entryPoints was found in the build() call of build.ts; forma verify build runs the real build');
    expect(r.data.diagnostics.map((d) => [d.code, d.severity, d.file, d.message])).toEqual([
      ['CHECK-103', 'note', 'admin/build.ts', 'check could not find the pages statically: no entryPoints was found in the build() call of build.ts, so no page was checked; forma verify build runs the real build'],
    ]);
    expect(r.exit).toBe(0);
    expect(r.infoText).toMatch(/^pages: unknown$/m);
    expect(r.info.pages_unread).toBe(true);
    expect(r.info.info).toEqual(['build.ts: no entryPoints was found in its build() call, so info cannot say what its pages are']);
  });

  it('control: an empty list was read, and is no page', async () => {
    const r = await ask("import { build } from '@getforma/build';\nawait build({ ssr: true, entryPoints: [] });\n");
    expect(r.data.info).toContain('compiler layer n/a: build.ts declares no server-rendered entry');
    expect(r.infoText).toMatch(/^pages: 0$/m);
  });

  it('control: options that may hold the list keep the sentence they had', async () => {
    const r = await ask("import { build } from '@getforma/build';\nawait build({ ssr: true, ...options() });\n");
    expect(r.info.info).toEqual(['build.ts: build call is not a literal info can read without running build.ts; it was skipped']);
  });
});
