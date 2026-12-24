// FORMA-501: an entry marked `isolated` in build.ts, which @getforma/build
// keeps out of the shared chunks. It names its own source, so check needs no
// build first: these apps have no output folder and no generated file.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../src/commands/check.js';
import { ownVersion } from '../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from './check-fixtures.js';
import { tempDir } from './fixtures.js';

type Global = { __formaFakeCalls?: Array<{ page: string }> };
beforeEach(() => void ((globalThis as Global).__formaFakeCalls = []));
const compiled = () => ((globalThis as Global).__formaFakeCalls ?? []).map((c) => c.page);

const ABOUT = "{ entry: 'src/about/app.tsx', outfile: 'about.js' }";
const SPLIT = BUILD_TS.replace("app: 'fake',", "app: 'fake',\n  codeSplitting: true,");
const isolated = (buildTs: string, extra = '') => buildTs.replace(ABOUT, `{ entry: 'src/about/app.tsx', outfile: 'about.js', isolated: true${extra} }`);
const NAVIGATION = BUILD_TS.replace("outputDir: 'dist',", "navigationGroups: [{ id: 'main', owners: ['home', 'about'], client: 'src/about/app.tsx' }],\n  outputDir: 'dist',");

async function check(buildTs: string, about?: string) {
  const root = makeCheckApp(tempDir(), about === undefined ? {} : { about }, buildTs);
  expect(existsSync(path.join(root, 'admin', 'dist'))).toBe(false);
  const { exit, data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { exit, info: data.info.join('\n'), found: data.diagnostics.map((d) => [d.code, d.severity, `${d.file}:${d.line}:${d.column}`, d.message]) };
}

describe('an isolated entry in build.ts', () => {
  it('passes on a clean clone, and its page is compiled as any other', async () => {
    const r = await check(isolated(SPLIT));
    expect(r.found).toEqual([]);
    expect(r.exit).toBe(0);
    expect(r.info).not.toContain('is not a literal');
    expect(compiled()).toEqual(['home', 'about']);
  });

  it('passes on a clean clone as a browser entry', async () => {
    const r = await check(isolated(SPLIT, ', ssr: false'));
    expect(r.found).toEqual([]);
    expect(r.exit).toBe(0);
    expect(compiled()).toEqual(['home']);
  });

  it('its own findings are reported', async () => {
    const r = await check(isolated(SPLIT), '// report: BUILD-501 2 3 the signal\n');
    expect(r.found.map((f) => [f[0], f[2]])).toEqual([['BUILD-501', 'admin/src/about/app.tsx:2:3']]);
    expect(r.exit).toBe(2);
  });

  it('control: an entry that a separate bundling step generates is a finding until that step has run', async () => {
    const r = await check(SPLIT.replace(ABOUT, "{ entry: '.scratch/about.js', outfile: 'about.js', ssr: false }"));
    expect(r.found.map((f) => f[0])).toEqual(['CHECK-001']);
    expect(r.exit).toBe(2);
  });

  it("on a navigation group's owner, is BUILD-827 where build.ts says it, in the build's words", async () => {
    const r = await check(isolated(NAVIGATION));
    expect(r.found).toEqual([
      ['BUILD-827', 'error', 'admin/build.ts:8:66', 'navigationGroups: owner about cannot be isolated: group main is bundled as one script; remove isolated, or put the page outside the group'],
    ]);
    expect(r.exit).toBe(2);
  });

  it('beside a navigation group, or isolated: false on an owner, is no finding', async () => {
    expect((await check(isolated(NAVIGATION.replace("['home', 'about']", "['home']")))).found).toEqual([]);
    expect((await check(isolated(NAVIGATION).replace('isolated: true', 'isolated: false'))).found).toEqual([]);
  });
});
