// BB-105 and the output folder: when build.ts does not say for certain which
// folder it writes, verify looked in dist as if it did, and refused a healthy
// app on every run: CLI-007, "npm run build:ssr passed but did not write
// admin/dist/manifest.json", with a next line that could never fix it. It
// looks in the folder the server embeds, when there is one, says so, and
// makes no finding out of a folder it guessed.

import { utimesSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { distLink, outputFolder } from '../../src/core/build-report.js';
import { CliRefusal } from '../../src/core/codes.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { verifyText, type VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

const HEAD = "import { build } from '@getforma/build';\nimport { shared } from './shared.js';\n";
const OPTIONS = "const options = { ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } }, outputDir: 'build' };\n";
const CALL = 'await build(options);\n';
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr', ir: 'home.ir' } }, aliases: {} });

/** An app whose build writes admin/build in the run, with an hour-old admin/dist, or admin/<old>, beside it. */
function app(buildTs: string, embeds: string[], old = 'dist'): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('build', { recursive: true });\nfs.writeFileSync('build/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), HEAD + buildTs);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), `${embeds.map((f, i) => `#[derive(Embed)]\n#[folder = "${f}"]\nstruct A${i};\n`).join('')}fn main() {}\n`);
  const stale = path.join(admin, old, 'manifest.json');
  write(stale, MANIFEST);
  const hour = new Date(Date.now() - 3600_000);
  utimesSync(stale, hour, hour);
  return root;
}

/** verify, with no cargo on PATH: the answer, or null when the run reached the cargo step. */
async function verify(root: string, level: 'build' | 'full'): Promise<{ exit: number; data: VerifyData } | null> {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
  delete env.FORMA_CLI_NO_EXEC;
  delete env.Path;
  try {
    return (await verifyCommand.run({ level }, { cwd: root, cliVersion: ownVersion(), env })) as { exit: number; data: VerifyData };
  } catch (err) {
    if (err instanceof CliRefusal && err.code === 'CLI-003' && err.message === 'cargo was not found on PATH') return null;
    throw err;
  }
}

const UNKNOWN: string[] = [
  `${OPTIONS}options[process.env.KEY ?? 'strict'] = true;\n${CALL}`,
  `${OPTIONS}shared(options);\n${CALL}`,
  `${OPTIONS}await build({ ...options, ...shared });\n`,
  `${OPTIONS}options.outputDir = process.env.OUT ?? 'build';\n${CALL}`,
  `await build(shared);\n`,
];

const LITERAL: string[] = [
  `${OPTIONS}if (process.argv.includes('--strict')) options.strict = true;\n${CALL}`,
  `import { rmSync } from 'node:fs';\n${OPTIONS}rmSync(options.outputDir, { recursive: true, force: true });\n${CALL}`,
  `${OPTIONS}shared(options.outputDir);\n${CALL}`,
  `${OPTIONS}await build({ ...shared, ...options });\n`,
];

describe('BB-105: the folder build.ts writes', () => {
  it('options that change elsewhere keep their outputDir', () => {
    for (const buildTs of LITERAL) {
      const project = findProject(app(buildTs, ['admin/dist/']));
      const config = readBuildConfig(project);
      expect(outputFolder(project, config), buildTs).toBe(path.join(project.npmDir, 'build'));
      expect(distLink(project, config).state, buildTs).toBe('differs');
    }
  });

  it('not known: the one folder of the frontend that the server embeds, else dist; and never that they differ', () => {
    for (const buildTs of UNKNOWN) {
      for (const [embeds, folder] of [
        [['admin/build/'], 'build'],
        [['admin/build/', 'migrations/'], 'build'],
        [['admin/build/', 'admin/public/'], 'dist'],
        [['migrations/'], 'dist'],
        [[], 'dist'],
      ] as Array<[string[], string]>) {
        const project = findProject(app(buildTs, embeds));
        const config = readBuildConfig(project);
        // Where `shared` may override it, the outputDir that is written is the guess before dist is.
        const guess = folder === 'dist' && buildTs.includes('...shared') ? 'build' : folder;
        expect(outputFolder(project, config), `${buildTs}${embeds}`).toBe(path.join(project.npmDir, guess));
        expect(distLink(project, config).state, `${buildTs}${embeds}`).not.toBe('differs');
      }
    }
  });
});

describe.skipIf(process.platform === 'win32')('BB-105: verify, on a build whose folder is not known', () => {
  it('verify full passes the dist step, where the server embeds the folder', async () => {
    for (const buildTs of [...LITERAL, ...UNKNOWN]) expect(await verify(app(buildTs, ['admin/build/']), 'full'), buildTs).toBeNull();
  }, 120_000);

  it('verify build says where it looked', async () => {
    const r = await verify(app(UNKNOWN[0], ['admin/build/']), 'build');
    expect(r?.data.diagnostics).toEqual([]);
    expect(r?.data.dist_mode).toBe('ssr');
    expect(r?.data.info.join('\n')).toContain('it looked for the build in admin/build');
  }, 60_000);

  it('nothing there of this run: no finding and no page checked, and not done', async () => {
    const root = app(UNKNOWN[1], []);
    const r = await verify(root, 'build');
    expect(r?.exit).toBe(0);
    expect(r?.data.diagnostics).toEqual([]);
    expect(r?.data.steps).toEqual({ build: 'ok', dist: 'skipped' });
    // admin/dist/manifest.json is there, from an earlier build.
    expect(r?.data.dist_mode).toBe('unknown');
    expect(verifyText(r!.data)).toContain('forma verify build: dist not checked\n');
    expect(verifyText(r!.data)).not.toMatch(/: passed|absent/);
    expect(r?.data.info.join('\n')).toContain('it looked for the build in admin/dist');
    expect(r?.data.info.join('\n')).not.toContain('did not write');
    expect(await verify(root, 'full')).toBeNull();
  }, 60_000);

  // That the run did not write the folder the server embeds needs no word of build.ts.
  it('CLI-007 and exit 2 for a folder that the server embeds and this run did not write', async () => {
    for (const buildTs of UNKNOWN) {
      for (const embeds of [['admin/dist/'], ['admin/dist/', 'migrations/'], ['admin/dist/', 'admin/public/']]) {
        for (const level of ['build', 'full'] as const) {
          const r = await verify(app(buildTs, embeds), level);
          const at = `${level} ${embeds} ${buildTs}`;
          expect(r?.exit, at).toBe(2);
          expect(r?.data.steps, at).toEqual({ build: 'ok', dist: 'failed' });
          expect(r?.data.diagnostics, at).toMatchObject([
            {
              code: 'CLI-007',
              file: 'src/main.rs',
              line: 2,
              message: 'npm run build:ssr passed but did not write admin/dist/manifest.json in this run, and the server embeds admin/dist; the dist there is from an earlier build',
            },
          ]);
        }
      }
    }
  }, 120_000);

  it('of several folders that the server embeds, one that this run wrote is enough', async () => {
    expect(await verify(app(UNKNOWN[3], ['admin/dist/', 'admin/build/']), 'full')).toBeNull();
  }, 60_000);

  it('a folder the server may embed, in sources that were not read whole: not checked, and no finding', async () => {
    for (const embeds of [['admin/dist/', '$OUT_DIR/pages/'], ['$CARGO_MANIFEST_DIR/admin/dist/']]) {
      const r = await verify(app(UNKNOWN[3], embeds), 'build');
      expect(r?.data.diagnostics).toEqual([]);
      expect(r?.data.steps).toEqual({ build: 'ok', dist: 'skipped' });
      expect(r?.data.dist_mode).toBe('unknown');
    }
  }, 60_000);

  it('verify full exits 0 for done alone: a dist that was not checked is exit 2', async () => {
    const root = makeTsOnly(tempDir());
    write(path.join(root, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
    write(path.join(root, 'build-fake.cjs'), '');
    write(path.join(root, 'build.ts'), `${HEAD}${UNKNOWN[3]}`);
    const r = await verify(root, 'full');
    expect(r?.data).toMatchObject({ done: false, steps: { build: 'ok', dist: 'skipped' }, diagnostics: [] });
    expect(r?.exit).toBe(2);
    expect(verifyText(r!.data)).toContain('forma verify full: dist not checked\n');
    expect(r?.data.next.join('\n')).toContain('Write outputDir as a literal string');
  }, 60_000);

  // With no server, no embed says which folder it is: the one that is written in options which a call may change.
  describe('a TypeScript-only app whose options are handed to another function', () => {
    const tsOnly = (buildTs: string, script: string) => {
      const root = makeTsOnly(tempDir());
      write(path.join(root, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
      write(path.join(root, 'build-fake.cjs'), script);
      write(path.join(root, 'build.ts'), HEAD + buildTs);
      return root;
    };
    const HANDED = [`${OPTIONS}shared(options);\n${CALL}`, `${OPTIONS}shared(options);\nawait build({ ...options, strict: true });\n`];

    it('the folder is the literal, and a manifest this run wrote there is the dist', async () => {
      for (const buildTs of HANDED) {
        const root = tsOnly(buildTs, `const fs = require('fs');\nfs.mkdirSync('build', { recursive: true });\nfs.writeFileSync('build/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
        const r = await verify(root, 'full');
        expect(r?.data, buildTs).toMatchObject({ done: true, dist_mode: 'ssr', stale: false, steps: { build: 'ok', dist: 'ok' }, diagnostics: [] });
        expect(r?.exit, buildTs).toBe(0);
      }
    }, 60_000);

    it('not there: the line check and info print for that call, and no word of a literal', async () => {
      for (const buildTs of HANDED) {
        const r = await verify(tsOnly(buildTs, ''), 'full');
        expect(r?.data, buildTs).toMatchObject({ done: false, dist_mode: 'unknown', steps: { build: 'ok', dist: 'skipped' }, diagnostics: [] });
        expect(r?.exit, buildTs).toBe(2);
        expect(r?.data.info, buildTs).toContain('the call at line 4 of build.ts is given a list or object that it may change: give it a copy (structuredClone) to have that read');
        expect(r?.data.info.join('\n'), buildTs).toContain('this run wrote no build/manifest.json');
        expect(r?.data.next, buildTs).toEqual(['Give the call at line 4 of build.ts a copy of its list or object (structuredClone), then run forma verify full']);
      }
    }, 60_000);

    it('the line that says where verify looked says which call may change the literal', async () => {
      const line = 'build.ts: outputDir is a literal, but the call at line 4 is given a list or object that it may change, so verify could not rely on it; it looked for the build in build';
      // The call may be given another object than the one outputDir is in: one that is spread after it, or the list of another key.
      const given = [
        ...HANDED,
        `const extra = { strict: true };\nshared(extra);\n${OPTIONS}await build({ ...options, ...extra });\n`,
        `${OPTIONS}const cssEntries = []; shared(cssEntries);\nshared(options);\nawait build({ ...options, cssEntries });\n`,
      ];
      for (const buildTs of given) expect((await verify(tsOnly(buildTs, ''), 'build'))?.data.info, buildTs).toContain(line);
      // The others keep the sentence.
      for (const buildTs of [UNKNOWN[0], UNKNOWN[3], UNKNOWN[4], `${OPTIONS.replace("outputDir: 'build' ", '')}shared(options);\n${CALL}`]) {
        expect((await verify(tsOnly(buildTs, ''), 'build'))?.data.info.join('\n'), buildTs).toContain('build.ts: outputDir is not a literal verify can read without running build.ts; it looked for the build in dist');
      }
    }, 60_000);

    it('an outputDir that is no literal, or that build.ts assigns, is still asked for', async () => {
      for (const buildTs of [UNKNOWN[3], `${OPTIONS.replace("'build'", 'process.env.OUT')}shared(options);\n${CALL}`]) {
        const r = await verify(tsOnly(buildTs, ''), 'full');
        expect(r?.data.next.join('\n'), buildTs).toContain('Write outputDir as a literal string');
      }
    }, 60_000);
  });

  it('control: a folder that build.ts names is still held to', async () => {
    const r = await verify(app(`${OPTIONS.replace("'build'", "'dist'")}${CALL}`, ['admin/dist/']), 'full');
    expect(r?.data.diagnostics.map((d) => d.code)).toEqual(['CLI-007']);
    expect(r?.exit).toBe(2);
  }, 60_000);
});
