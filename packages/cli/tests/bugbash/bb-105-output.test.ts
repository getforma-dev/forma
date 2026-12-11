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
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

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
    expect(r?.data.dist_mode).toBe('absent');
    expect(r?.data.info.join('\n')).toContain('it looked for the build in admin/dist');
    expect(r?.data.info.join('\n')).not.toContain('did not write');
    expect(await verify(root, 'full')).toBeNull();
  }, 60_000);

  it('control: a folder that build.ts names is still held to', async () => {
    const r = await verify(app(`${OPTIONS.replace("'build'", "'dist'")}${CALL}`, ['admin/dist/']), 'full');
    expect(r?.data.diagnostics.map((d) => d.code)).toEqual(['CLI-007']);
    expect(r?.exit).toBe(2);
  }, 60_000);
});
