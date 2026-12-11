// BB-102 (bug bash round 4, B.4): a props type declared in another file. The
// compiler names that file relative to the folder of the page's entry
// (`types.ts`, `../shared/types.ts`); the CLI matched it against the entries
// only, and otherwise took it as relative to the app root: a file that does
// not exist, or `<outside-root>/types.ts` for a file inside the app.

import { symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { parseServerOutput, resolveTsFile, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const context = (root: string): ResolveContext => ({ manifest: null, config: readBuildConfig(findProject(root)), root });
const line = (file: string, route = '/') => `BIND-101 route ${route} props count: TypeScript declares "count", but Rust has no such field (Rust fields: ["total"]); TypeScript ${file}:2:3; Rust src/main.rs:20:8\n`;

async function shown(root: string, log: string): Promise<string[]> {
  writeFileSync(path.join(root, 'server.log'), log);
  const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return result.data.diagnostics.map((d) => `${d.file}:${d.line}:${d.column} ${d.ts?.file}`);
}

describe("a props type in another file is found from the page's entry (BB-102)", () => {
  it.each([
    ['types.ts', 'admin/src/home/types.ts'],
    ['props/home.ts', 'admin/src/home/props/home.ts'],
    ['../shared/types.ts', 'admin/src/shared/types.ts'],
    ['../../../shared/types.ts', 'shared/types.ts'],
  ])('%s is %s, in check --log and in verify full', async (named, want) => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, ...want.split('/')), 'export interface HomeProps {\n  count: number;\n}\n');
    expect(await shown(root, line(named))).toEqual([`${want}:2:3 ${want}`]);
    expect(parseServerOutput('', line(named), context(root))[0].ts).toEqual({ file: path.join(root, ...want.split('/')), line: 2, col: 3 });
  });

  it("it is the route's own page: the file beside another page's entry is not taken", async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'admin', 'src', 'about', 'types.ts'), '');
    expect(await shown(root, line('types.ts', '/about'))).toEqual(['admin/src/about/types.ts:2:3 admin/src/about/types.ts']);
    expect(await shown(root, line('types.ts', '/'))).toEqual(['types.ts:2:3 types.ts']);
  });

  it('a page with an SSR entry of its own is looked in first', () => {
    const build = BUILD_TS.replace("outputDir: 'dist',", "outputDir: 'dist',\n  ssrEntryPoints: { home: 'src/home/server/app.tsx' },");
    const root = makeCheckApp(tempDir(), {}, build);
    write(path.join(root, 'admin', 'src', 'home', 'types.ts'), '');
    write(path.join(root, 'admin', 'src', 'home', 'server', 'types.ts'), '');
    expect(resolveTsFile('types.ts', '/', context(root))).toBe(path.join(root, 'admin', 'src', 'home', 'server', 'types.ts'));
  });

  it('an entry is still found by its name, and a file that does not exist, or is outside the app, is as it was', async () => {
    const app = path.join(tempDir(), 'app');
    const root = makeCheckApp(app);
    write(path.join(root, '..', 'types.ts'), '');
    expect(await shown(root, line('app.tsx'))).toEqual(['admin/src/home/app.tsx:2:3 admin/src/home/app.tsx']);
    expect(await shown(root, line('gone.ts'))).toEqual(['gone.ts:2:3 gone.ts']);
    expect(await shown(root, line('../../../../types.ts'))).toEqual(['<outside-root>/types.ts:2:3 <outside-root>/types.ts']);
  });

  it.skipIf(process.platform === 'win32')('a link that leads out of the app is not followed', () => {
    const app = path.join(tempDir(), 'app');
    const root = makeCheckApp(app);
    write(path.join(root, '..', 'secret.ts'), '');
    symlinkSync(path.join(root, '..', 'secret.ts'), path.join(root, 'admin', 'src', 'home', 'types.ts'));
    expect(resolveTsFile('types.ts', '/', context(root))).toBeNull();
  });
});
