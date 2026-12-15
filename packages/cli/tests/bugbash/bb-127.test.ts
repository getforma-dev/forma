// BB-127 (bug bash round 5, A.2): two entryPoints of build.ts with one
// outfile. The build refuses that config, but forma check took them for two
// pages of one name: it paired the browser entry of one with the SSR entry of
// the other, and reported a false BUILD-610 or BUILD-611 in a healthy page.
// It is one error, at the second one's outfile in build.ts, in the words
// @getforma/build refuses it in.

import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

type Global = { __formaFakeCalls?: Array<{ page: string }> };
beforeEach(() => void ((globalThis as Global).__formaFakeCalls = []));
const compiled = () => ((globalThis as Global).__formaFakeCalls ?? []).map((c) => c.page);

/** The entries of BUILD_TS and these lines after them, the first of them line 9. */
const withEntries = (...lines: string[]) => BUILD_TS.replace("outfile: 'about.js' },\n", `outfile: 'about.js' },\n${lines.join('\n')}\n`);
const SETTINGS = "    { entry: 'src/settings/app.tsx', outfile: 'about.js' },";
const DUPLICATE = "entryPoints: duplicate outfile 'about.js'";

function app(buildTs: string): string {
  const root = makeCheckApp(tempDir(), { about: '// report: BUILD-611 1 1 the wrong pair\n' }, buildTs);
  write(path.join(root, 'admin', 'src', 'settings', 'app.tsx'), '// report: BUILD-610 1 1 the wrong pair\n');
  return root;
}

async function check(root: string) {
  const { exit, data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { exit, info: data.info, found: data.diagnostics.map((d) => [d.code, d.severity, `${d.file}:${d.line}:${d.column}`, d.message]) };
}

const info = (root: string) => (infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData }).data;

describe('BB-127: two entryPoints with one outfile are a broken build.ts, not two pages', () => {
  it('check: one error, at the second outfile, and no page of that name is compiled', async () => {
    const r = await check(app(withEntries(SETTINGS)));
    expect(r.found).toEqual([['CHECK-001', 'error', 'admin/build.ts:9:47', DUPLICATE]]);
    expect(r.exit).toBe(2);
    expect(compiled()).toEqual(['home']);
  });

  it('check, when no other page is server-rendered: it does not say that there is none', async () => {
    const r = await check(app(withEntries(SETTINGS).replace("outfile: 'home.js'", "outfile: 'home.js', ssr: false")));
    expect(r.found).toEqual([['CHECK-001', 'error', 'admin/build.ts:9:47', DUPLICATE]]);
    expect(r.info.join('\n')).not.toContain('declares no server-rendered entry');
  });

  it('check, in a browser app: the same error', async () => {
    const r = await check(app(withEntries(SETTINGS).replace('ssr: true', 'ssr: false')));
    expect(r.found).toEqual([['CHECK-001', 'error', 'admin/build.ts:9:47', DUPLICATE]]);
  });

  it('the place is the outfile of the entry, not another mention of the name', async () => {
    const buildTs = withEntries("    // 'about.js' again:", "    { ...settings, outfile: 'about.js' },").replace('await build', "const settings = { entry: 'src/settings/app.tsx', outfile: 'settings.js' };\n\nawait build");
    expect((await check(app(buildTs))).found).toEqual([['CHECK-001', 'error', 'admin/build.ts:12:29', DUPLICATE]]);
  });

  it('info: the fault in one line, and the page once', () => {
    const data = info(app(withEntries(SETTINGS)));
    expect((data.info ?? []).filter((l) => l.includes('duplicate outfile'))).toEqual([`admin/build.ts:9:47: ${DUPLICATE}`]);
    expect(data.pages!.map((p) => [p.name, p.entry])).toEqual([['home', 'admin/src/home/app.tsx'], ['about', 'admin/src/about/app.tsx']]);
  });

  it('control: one entry file with two outfiles is two pages', async () => {
    const root = app(withEntries(SETTINGS.replace('about.js', 'settings.js')).replace("{ entry: 'src/about/app.tsx', outfile: 'about.js' }", "{ entry: 'src/settings/app.tsx', outfile: 'about.js' }"));
    expect((await check(root)).found.map((f) => f[0])).toEqual(['BUILD-610']);
    expect(info(root).pages!.map((p) => p.name)).toEqual(['home', 'about', 'settings']);
  });
});
