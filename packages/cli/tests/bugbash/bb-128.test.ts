// BB-128 (bug bash round 5, A.4 and D.6): in an app without @getforma/compiler
// forma check said "so no page is server-rendered", whatever build.ts says. A
// build.ts that declares server-rendered pages fails its build (BUILD-801), so
// the sentence is said only when build.ts was read and declares none (D71(f)).
// No line suggests an install (D15).

import { rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const NONE = 'compiler layer n/a: @getforma/compiler is not installed, so no page is server-rendered';
const DECLARED = 'compiler layer n/a: @getforma/compiler is not installed, so the server-rendered pages that build.ts declares were not checked';
const UNKNOWN = 'compiler layer n/a: @getforma/compiler is not installed, so any server-rendered page that build.ts declares was not checked';

/** check's compiler line, in an app with this build.ts and no compiler. */
async function line(buildTs: string): Promise<string[]> {
  const root = makeCheckApp(tempDir(), {}, buildTs);
  rmSync(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler'), { recursive: true });
  const { data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  expect(data.layers.compiler).toBe('n/a');
  expect(data.info.join('\n')).not.toMatch(/npm (i|ci|install)|install @getforma/);
  return data.info.filter((l) => l.startsWith('compiler layer'));
}

describe('BB-128: without a compiler, check says "no page is server-rendered" only when build.ts declares none', () => {
  it('build.ts declares server-rendered pages: they were not checked', async () => {
    expect(await line(BUILD_TS)).toEqual([DECLARED]);
    expect(await line(BUILD_TS.replace('ssr: true', "ssr: process.argv.includes('--ssr')"))).toEqual([DECLARED]);
    expect(await line(BUILD_TS.replace("outfile: 'home.js'", "outfile: 'home.js', ssr: false"))).toEqual([DECLARED]);
  });

  it('build.ts was read and declares none', async () => {
    expect(await line(BUILD_TS.replace('ssr: true', 'ssr: false'))).toEqual([NONE]);
    expect(await line(BUILD_TS.replaceAll(".js' },", ".js', ssr: false },"))).toEqual([NONE]);
  });

  it('build.ts was not read whole: no page is spoken of as absent', async () => {
    expect(await line(BUILD_TS.replace(/entryPoints: \[[^\]]*\]/, 'entryPoints: pages()'))).toEqual([UNKNOWN]);
    expect(await line('await build({ entryPoints: [\n')).toEqual([UNKNOWN]);
    // Two build() calls: the other one's pages are not known.
    expect(await line(`${BUILD_TS.replace('ssr: true', 'ssr: false')}await build({ ssr: false, entryPoints: [], outputDir: 'other' });\n`)).toEqual([UNKNOWN]);
  });
});
