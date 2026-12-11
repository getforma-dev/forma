// BB-126 (bug bash round 5, A.1 and A.5): an entry that build.ts declares and
// that names no file. For a browser page forma check said "no findings", exit
// 0, and nothing else; for the browser entry of a server-rendered page it gave
// an ENOENT at the page's other file. The build fails on exactly that path, so
// it is the page's CHECK-001 there, whichever kind of entry it is. Excepted
// (D74(b)): a server-rendered page of an app without @getforma/compiler. None
// of its pages is checked, check says so (BB-128), and the build reports the
// missing file.

import { rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';

const NAMES_NOTHING = 'build.ts names this entry, but it does not exist';

async function check(root: string): Promise<{ exit: number; data: CheckData; found: unknown[] }> {
  const { exit, data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { exit, data, found: data.diagnostics.map((d) => [d.code, d.severity, d.page, d.file, d.line, d.message]) };
}

const missing = (page: string, file: string) => ['CHECK-001', 'error', page, file, 0, NAMES_NOTHING];

describe('BB-126: an entry that names no file is the page\'s CHECK-001, at the path build.ts gives', () => {
  it('a server-rendered page: one finding, and the other page is still checked', async () => {
    const r = await check(makeCheckApp(tempDir(), { home: '// report: BUILD-501 1 1 a signal\n' }, BUILD_TS.replace('src/about/', 'src/abuot/')));
    expect(r.found).toEqual([['BUILD-501', 'error', 'home', 'admin/src/home/app.tsx', 1, 'a signal'], missing('about', 'admin/src/abuot/app.tsx')]);
    expect(r.exit).toBe(2);
  });

  it('the browser entry of a server-rendered page: at that path, not at the SSR entry (A.5)', async () => {
    const buildTs = BUILD_TS.replace('src/about/', 'src/abuot/').replace("outputDir: 'dist',", "outputDir: 'dist',\n  ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' },");
    const r = await check(makeCheckApp(tempDir(), {}, buildTs));
    expect(r.found).toEqual([missing('about', 'admin/src/abuot/app.tsx')]);
  });

  it('the SSR entry of a page: at that path', async () => {
    const buildTs = BUILD_TS.replace("outputDir: 'dist',", "outputDir: 'dist',\n  ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/ssr.tsx' },");
    const r = await check(makeCheckApp(tempDir(), {}, buildTs));
    expect(r.found).toEqual([missing('about', 'admin/src/about/ssr.tsx')]);
  });

  it('a browser page (ssr: false) among server-rendered ones', async () => {
    const r = await check(makeCheckApp(tempDir(), {}, BUILD_TS.replace("'src/about/app.tsx', outfile: 'about.js'", "'src/abuot/app.tsx', outfile: 'about.js', ssr: false")));
    expect(r.found).toEqual([missing('about', 'admin/src/abuot/app.tsx')]);
    expect(r.exit).toBe(2);
  });

  // Its server-rendered page is the exception: check-fast.test.ts has an app whose entries are not there, exit 0.
  it('a browser app with no compiler', async () => {
    const root = makeCheckApp(tempDir(), {}, BUILD_TS.replace('ssr: true', 'ssr: false').replace('src/about/', 'src/abuot/'));
    rmSync(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler'), { recursive: true });
    expect((await check(root)).found).toEqual([missing('about', 'admin/src/abuot/app.tsx')]);
  });

  it('a server-rendered page, with a compiler installed that cannot check it', async () => {
    const root = makeCheckApp(tempDir(), {}, BUILD_TS.replace('src/about/', 'src/abuot/'));
    write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), 'export {};\n');
    const r = await check(root);
    expect(r.found).toEqual([missing('about', 'admin/src/abuot/app.tsx')]);
    expect(r.data.layers.compiler).toBe('n/a');
    expect(r.exit).toBe(2);
  });

  it('a TypeScript-only app', async () => {
    const root = makeTsOnly(tempDir(), { core: '3.2.0', build: '3.2.0' });
    write(path.join(root, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ entryPoints: [{ entry: 'src/main.ts', outfile: 'app.js', ssr: false }] });\n");
    expect((await check(root)).found).toEqual([missing('app', 'src/main.ts')]);
  });

  it('control: an entry outside the app root is still not read, and said so', async () => {
    const r = await check(makeCheckApp(tempDir(), {}, BUILD_TS.replace('src/about/app.tsx', '../../gone/app.tsx')));
    expect(r.found).toEqual([]);
    expect(r.data.info.join('\n')).toContain('page about skipped: its entry');
  });
});
