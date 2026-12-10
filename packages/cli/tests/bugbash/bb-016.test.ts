// BB-016 (bug bash stage 1, T2.3): when check cannot read build.ts's entries
// (a non-literal config, or a build.ts that does not parse), it must say that
// the compiler layer could not run and why, and never claim that build.ts
// declares no server-rendered entry (plan §4 entries.ts, A1: read statically).

import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand } from '../../src/commands/info.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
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
