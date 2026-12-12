// BB-016 (bug bash stage 1, T2.3): when check cannot read build.ts's entries
// (a non-literal config, or a build.ts that does not parse), it must say that
// the compiler layer could not run and why, and never claim that build.ts
// declares no server-rendered entry (plan §4 entries.ts, A1: read statically).

import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand } from '../../src/commands/info.js';
import { LINT_CATALOGUE } from '../../src/core/lint.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const CLI = ownVersion();

const CONST_OBJECT_BUILD_TS = `import { build } from '@getforma/build';

const pages = { home: 'src/home/app.tsx', about: 'src/about/app.tsx' } as const;

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [
    { entry: pages.home, outfile: 'home.js' },
    { entry: pages.about, outfile: 'about.js' },
  ],
  outputDir: 'dist',
});
`;

const BROKEN_BUILD_TS = "import { build } from '@getforma/build';\nawait build({ entryPoints: [ { entry: \n";

async function check(buildTs: string): Promise<CheckData> {
  const root = makeCheckApp(tempDir(), {}, buildTs);
  return (await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })).data;
}

describe('BB-016: check never claims build.ts has no SSR entry when it could not read them', () => {
  it('entries named through a const object: the compiler layer could not run, and says why', async () => {
    const data = await check(CONST_OBJECT_BUILD_TS);
    expect(data.layers.compiler).toBe('n/a');
    expect(data.info.join('\n')).not.toContain('declares no server-rendered entry');
    expect(data.info.some((l) => l.includes('compiler layer') && l.includes('could not run') && l.includes('entryPoints[]'))).toBe(true);
  });

  it('a build.ts that does not parse: the parse error at its line:col, and no garbled "is not a literal" line', async () => {
    const data = await check(BROKEN_BUILD_TS);
    const info = data.info.join('\n');
    expect(info).not.toContain('declares no server-rendered entry');
    expect(info).not.toContain('(does not parse) is not a literal');
    expect(info).toMatch(/build\.ts \(does not parse\) at 3:\d+: /);
    expect(info).toContain('skipped');
    expect(data.info.some((l) => l.includes('compiler layer') && l.includes('could not run') && l.includes('does not parse'))).toBe(true);
  });

  it('info words a parse failure the same way', () => {
    const root = makeCheckApp(tempDir(), {}, BROKEN_BUILD_TS);
    const r = infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: { info?: string[] } };
    const info = (r.data.info ?? []).join('\n');
    expect(info).not.toContain('(does not parse) is not a literal');
    expect(info).toMatch(/build\.ts \(does not parse\) at 3:\d+: /);
  });
});

// Round 2 (D62b): CHECK-103, layer lint. A build.ts that parses but whose
// entries are not a plain literal is a note (exit 0): check says it could not
// find the pages statically and points to forma verify build.

const CALLED_ENTRIES_BUILD_TS = `import { build } from '@getforma/build';
import { pagesFromDisk } from './pages.js';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: pagesFromDisk(),
  outputDir: 'dist',
});
`;

const OPAQUE_OPTIONS_BUILD_TS = `import { build } from '@getforma/build';
import { options } from './options.js';

await build(options());
`;

const BROWSER_BUILD_TS = `import { build } from '@getforma/build';
import { pagesFromDisk } from './pages.js';

await build({ app: 'fake', entryPoints: pagesFromDisk(), outputDir: 'dist' });
`;

async function run(buildTs?: string): Promise<{ exit: number; data: CheckData }> {
  const root = makeCheckApp(tempDir(), {}, buildTs);
  return checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI });
}

const where = (data: CheckData) => data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`);

describe('BB-016 round 2 (D62b): CHECK-103 when check cannot find the pages statically', () => {
  it.each([
    [BROKEN_BUILD_TS, 3, 1],
    ["const app = 'one';\nconst app = 'two';", 2, 7],
  ] as const)('a syntax error in build.ts is an error finding at the parser location', async (source, line, column) => {
    const { data, exit } = await run(source);
    expect(exit).toBe(2);
    expect(data.diagnostics).toEqual([expect.objectContaining({
      code: 'CHECK-103', severity: 'error', file: 'admin/build.ts', line, column,
    })]);
    expect(data.diagnostics[0].message).toMatch(/parse|syntax/i);
  });

  it('reads angle-bracket assertions in build.ts as TypeScript', async () => {
    const root = makeCheckApp(tempDir(), {}, "const office = <string>'community';\n" + BUILD_TS);
    const ctx = { cwd: root, cliVersion: CLI };
    const { exit, data } = await checkCommand.run({ noTypes: true }, ctx);
    expect(exit).toBe(0);
    expect(data.diagnostics).toEqual([]);
    const info = await infoCommand.run({}, ctx);
    expect(info.data.pages?.map((p) => p.name)).toEqual(['home', 'about']);
  });

  it('reports JSX markup in a .ts configuration as a syntax error', async () => {
    const { exit, data } = await run("const markup = <section />;\n" + BUILD_TS);
    expect(exit).toBe(2);
    expect(data.diagnostics).toEqual([expect.objectContaining({ code: 'CHECK-103', file: 'admin/build.ts', line: 1 })]);
  });

  it('entries named through a const object: a lint note at entryPoints in build.ts, exit 0', async () => {
    const r = await run(CONST_OBJECT_BUILD_TS);
    expect(where(r.data)).toEqual(['CHECK-103 admin/build.ts:8:3']);
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'lint', severity: 'note', title: 'Pages not found without running build.ts' });
    expect(r.data.diagnostics[0].message).toContain('check could not find the pages statically');
    expect(r.data.diagnostics[0].message).toContain('entryPoints[]');
    expect(r.data.diagnostics[0].message).toContain('forma verify build');
    // D45: a note is listed but does not fail the check.
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ ok: true, done: false, total: 1 });
  });

  it('entryPoints from a call: the same note, naming entryPoints', async () => {
    const r = await run(CALLED_ENTRIES_BUILD_TS);
    expect(where(r.data)).toEqual(['CHECK-103 admin/build.ts:7:3']);
    expect(r.data.diagnostics[0].message).toContain('(entryPoints)');
    expect(r.exit).toBe(0);
  });

  it('options the reader cannot follow: the note is at the build call', async () => {
    const r = await run(OPAQUE_OPTIONS_BUILD_TS);
    expect(where(r.data)).toEqual(['CHECK-103 admin/build.ts:4:7']);
    expect(r.data.diagnostics[0].message).toContain('(build call)');
    expect(r.exit).toBe(0);
  });

  it('a browser-only build.ts whose entries are not a literal gets the note too: lint could not see its pages', async () => {
    const r = await run(BROWSER_BUILD_TS);
    expect(where(r.data)).toEqual(['CHECK-103 admin/build.ts:4:28']);
    expect(r.exit).toBe(0);
  });

  it('a build.ts whose entries are a plain literal has no CHECK-103', async () => {
    const r = await run();
    expect(r.data.diagnostics.filter((d) => d.code === 'CHECK-103')).toEqual([]);
  });

  it('CHECK-103 is in the lint catalogue, and its fix points to forma verify build', () => {
    const entry = LINT_CATALOGUE['CHECK-103'];
    expect(entry?.title).toBe('Pages not found without running build.ts');
    expect(entry?.why).toContain('without running it');
    expect(entry?.fix).toContain('forma verify build');
  });
});

