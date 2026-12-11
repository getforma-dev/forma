// BB-051 (bug bash stage 1 round 2, T2.6): a build.ts option the reader cannot
// read was dropped without a word. With `build({ ...shared, ssr: true })` and
// `shared` imported, check said "no findings" and "build.ts declares no
// server-rendered entry", and info said "pages: 0", while forma verify build
// found a BUILD-610 on the page. D62(b): a build.ts that parses but whose
// entries are not a plain literal gets the CHECK-103 note (exit 0). The reader
// now says what it dropped: an unknown spread, a computed key it cannot name
// and a method all leave the keys before them unknown.

import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { parseBuildConfig } from '../../src/core/entries.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const CLI = ownVersion();
const HEAD = "import { build } from '@getforma/build';\nimport { shared, makeConfig, KEY, cond } from './shared.js';\n";
const ENTRIES = "[{ entry: 'src/home/app.tsx', outfile: 'home.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }]";

/** Each drops the pages (or may override them) and gave no CHECK-103 before the fix. */
const OPEN: ReadonlyArray<[string, string]> = [
  ['(a) an imported spread before ssr: true', 'await build({ ...shared, ssr: true });'],
  ['(b) literal entryPoints overridden by a later imported spread', `await build({ ssr: true, entryPoints: ${ENTRIES}, ...shared });`],
  ['(c) a spread of a call', 'await build({ ...makeConfig() });'],
  ['(d) a computed key the reader cannot name', `await build({ ssr: true, [KEY]: ${ENTRIES} });`],
  ['(e) a conditional spread whose first branch is imported', 'await build({ ssr: true, ...(cond ? shared : {}) });'],
  ['(f) a spread of `imported || {}`', 'await build({ ssr: true, ...(shared || {}) });'],
  ['(f2) a spread of `imported ?? {}`', 'await build({ ssr: true, ...(shared ?? {}) });'],
  ['(h) a computed method', `await build({ ssr: true, entryPoints: ${ENTRIES}, [KEY]() { return 1; } });`],
  ['(i) a readable spread that itself holds an unknown spread', `const base = { ...shared };\nawait build({ ssr: true, entryPoints: ${ENTRIES}, ...base });`],
];

async function check(buildTs: string): Promise<{ exit: number; data: CheckData }> {
  const root = makeCheckApp(tempDir(), {}, buildTs);
  return checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI });
}

function info(buildTs: string): InfoData {
  const root = makeCheckApp(tempDir(), {}, buildTs);
  return (infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data;
}

describe('BB-051: an option the reader dropped is reported, never read as absent', () => {
  for (const [name, call] of OPEN) {
    it(`${name}: unread holds "build call", check gives the CHECK-103 note (exit 0), info says so`, async () => {
      const source = `${HEAD}${call}\n`;
      expect(parseBuildConfig(source, '/app/admin/build.ts').unread).toContain('build call');
      const r = await check(source);
      expect(r.exit).toBe(0);
      const notes = r.data.diagnostics.filter((d) => d.code === 'CHECK-103');
      expect(notes).toHaveLength(1);
      expect(notes[0].message).toContain('(build call)');
      expect(r.data.info.join('\n')).not.toContain('declares no server-rendered entry');
      expect(info(source).info?.join('\n')).toContain('build.ts: build call is not a literal info can read without running build.ts');
    });
  }

  it('(g) entryPoints as a method: the key itself is unread, with the same note', async () => {
    const source = `${HEAD}await build({ ssr: true, entryPoints() { return []; } });\n`;
    expect(parseBuildConfig(source, '/app/admin/build.ts').unread).toContain('entryPoints');
    const r = await check(source);
    expect(r.exit).toBe(0);
    expect(r.data.diagnostics.filter((d) => d.code === 'CHECK-103')).toHaveLength(1);
    expect(r.data.info.join('\n')).not.toContain('declares no server-rendered entry');
  });

  it('a literal written after the unknown spread wins: the pages are read, and still checked', async () => {
    const source = `${HEAD}await build({ ...shared, ssr: true, entryPoints: ${ENTRIES}, ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' } });\n`;
    const config = parseBuildConfig(source, '/app/admin/build.ts');
    expect(config.unread.filter((k) => ['build call', 'entryPoints', 'entryPoints[]', 'ssrEntryPoints'].includes(k))).toEqual([]);
    expect(config.entryPoints.map((e) => e.page)).toEqual(['home', 'about']);
    const r = await check(source);
    expect(r.data.diagnostics.filter((d) => d.code === 'CHECK-103')).toEqual([]);
    expect(r.data.layers.compiler).toBe('ran');
  });

  it('literal entries before an unknown spread are still checked, beside the note', async () => {
    const r = await check(`${HEAD}await build({ ssr: true, entryPoints: ${ENTRIES}, ...shared });\n`);
    expect(r.data.layers.compiler).toBe('ran');
  });

  it('the stock conditional spread and a const-bound spread stay readable', () => {
    const stock = `import { build } from '@getforma/build';
const isSsr = process.argv.includes('--ssr');
const more = { outputDir: 'dist' };
await build({
  entryPoints: ${ENTRIES},
  routes: { '/': { js: ['home'], css: ['app'] } },
  ssr: isSsr,
  ...more,
  ...(isSsr ? { ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' } } : {}),
});
`;
    const config = parseBuildConfig(stock, '/app/admin/build.ts');
    expect(config.unread).toEqual([]);
    expect(config.entryPoints.map((e) => e.page)).toEqual(['home', 'about']);
    expect(config.ssrEntryPoints).toEqual({ home: 'src/home/app.tsx', about: 'src/about/app.tsx' });
    expect(config.outputDir).toBe('dist');
  });
});

describe('BB-051 class: nested values the reader dropped without a word', () => {
  const read = (options: string) => parseBuildConfig(`${HEAD}await build(${options});\n`, '/app/admin/build.ts');

  it('an unknown spread inside ssrEntryPoints names ssrEntryPoints', () => {
    expect(read(`{ ssr: true, entryPoints: ${ENTRIES}, ssrEntryPoints: { home: 'src/home/app.tsx', ...shared } }`).unread).toEqual(['ssrEntryPoints']);
  });

  it('an ssrEntryPoints value that is not a string names ssrEntryPoints, and the strings are kept', () => {
    const config = read(`{ ssr: true, entryPoints: ${ENTRIES}, ssrEntryPoints: { home: 'src/home/app.tsx', about: makeConfig() } }`);
    expect(config.unread).toEqual(['ssrEntryPoints']);
    expect(config.ssrEntryPoints).toEqual({ home: 'src/home/app.tsx' });
  });

  it('an unknown spread inside routes, or a route whose js is not a literal list, names routes', () => {
    expect(read(`{ entryPoints: ${ENTRIES}, routes: { '/': { js: ['home'] }, ...shared } }`).unread).toEqual(['routes']);
    expect(read(`{ entryPoints: ${ENTRIES}, routes: { '/': { js: makeConfig() } } }`).unread).toEqual(['routes']);
    expect(read(`{ entryPoints: ${ENTRIES}, routes: { '/': { js: ['home', KEY] } } }`).unread).toEqual(['routes']);
    expect(read(`{ entryPoints: ${ENTRIES}, routes: { '/': { ...shared } } }`).unread).toEqual(['routes']);
    // A route with no js key at all is a literal with no page, as before.
    expect(read(`{ entryPoints: ${ENTRIES}, routes: { '/': { css: ['app'] } } }`).unread).toEqual([]);
  });

  it('a navigation group owner that is not a string names navigationGroups[]', () => {
    const config = read(`{ entryPoints: ${ENTRIES}, navigationGroups: [{ id: 'main', owners: ['home', KEY] }] }`);
    expect(config.unread).toEqual(['navigationGroups[]']);
    expect(config.navigationGroups).toEqual([{ id: 'main', owners: ['home'] }]);
  });

  it('an entry object with an unknown spread after its keys names entryPoints[]', () => {
    const config = read(`{ ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js', ...shared }, { ...shared, entry: 'src/about/app.tsx', outfile: 'about.js' }] }`);
    expect(config.unread).toEqual(['entryPoints[]']);
    expect(config.entryPoints.map((e) => e.page)).toEqual(['about']);
  });
});
