// BB-107 (bug bash stage 1 round 4, C.5): only the first build() call of
// build.ts was read, in silence. A widget built before the app itself gave
// verify full a false CLI-007 on every run, and check "declares no
// server-rendered entry". The call read is the one whose output folder the
// Rust sources embed; one info line says so.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { verifyCommand } from '../../src/commands/verify.js';
import { distLink } from '../../src/core/build-report.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import type { CheckData, VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const HEAD = "import { build } from '@getforma/build';\n";
const WIDGET = "await build({ entryPoints: [{ entry: 'src/widget/app.ts', outfile: 'widget.js', ssr: false }], routes: { '/widget': { js: ['widget'], css: [] } }, outputDir: 'dist-widget' });\n";
const APP = "await build({ ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } }, outputDir: 'dist' });\n";
const OTHER = "await build({ ssr: true, entryPoints: [{ entry: 'src/about/app.tsx', outfile: 'about.js' }], outputDir: 'dist-other' });\n";
const embeds = (...folders: string[]) => `${folders.map((f, i) => `#[derive(Embed)]\n#[folder = "${f}"]\nstruct A${i};\n`).join('')}fn main() {}\n`;

function app(calls: string, mainRs: string | null): string {
  const root = makeCheckApp(tempDir(), {}, HEAD + calls);
  if (mainRs !== null) write(path.join(root, 'src', 'main.rs'), mainRs);
  return root;
}

const pages = (root: string) => readBuildConfig(findProject(root))?.entryPoints.map((e) => e.page);
const LINE = 'build.ts calls build() 2 times; forma reads the one that writes admin/dist';

describe('BB-107: the build() call that is read', () => {
  it("the one whose output folder the server embeds, wherever it stands and whatever the others are", () => {
    for (const calls of [WIDGET + APP, APP + WIDGET, OTHER + APP, APP + OTHER]) expect(pages(app(calls, embeds('admin/dist/'))), calls).toEqual(['home']);
    expect(pages(app(APP + WIDGET, embeds('admin/dist-widget/')))).toEqual(['widget']);
  });

  it('none is embedded, or several are: the first that has server-rendered pages', () => {
    expect(pages(app(WIDGET + APP + OTHER, embeds()))).toEqual(['home']);
    expect(pages(app(WIDGET + APP, null))).toEqual(['home']);
    expect(pages(app(WIDGET + APP + OTHER, embeds('admin/dist/', 'admin/dist-other/')))).toEqual(['home']);
    expect(pages(app(WIDGET + APP, embeds('admin/dist/', 'admin/dist-widget/')))).toEqual(['home']);
  });

  it('none has server-rendered pages: the first in the file, also inside an if', () => {
    const SECOND = WIDGET.replace(/widget/g, 'second');
    expect(pages(app(WIDGET + SECOND, embeds()))).toEqual(['widget']);
    expect(pages(app(`if (process.argv.includes('--w')) {\n${WIDGET}} else {\n${SECOND}}\n`, embeds()))).toEqual(['widget']);
  });

  it('a call whose outputDir was not read is not taken for the one that writes dist', () => {
    const unread = WIDGET.replace("'dist-widget'", 'process.env.OUT');
    expect(pages(app(unread + WIDGET + APP, embeds('admin/dist/')))).toEqual(['home']);
  });

  it('the dist link is that of the call read: no CLI-007', () => {
    const project = findProject(app(WIDGET + APP, embeds('admin/dist/')));
    expect(distLink(project, readBuildConfig(project))).toEqual({ state: 'same' });
  });
});

describe('BB-107: one info line says which call was read', () => {
  it('check and info', async () => {
    const root = app(WIDGET + APP, embeds('admin/dist/'));
    const check = ((await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { data: CheckData }).data;
    expect(check.layers.compiler).toBe('ran');
    expect(check.info.filter((l) => l.includes('calls build()'))).toEqual([LINE]);
    const info = (infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data;
    expect(info.info?.filter((l) => l.includes('calls build()'))).toEqual([LINE]);
    expect(info.pages?.map((p) => p.name)).toEqual(['home']);
  });

  it('verify, which reads that call’s manifest and takes the other output for no input of the run', async () => {
    const root = app(WIDGET + APP, embeds('admin/dist/'));
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
    write(
      path.join(admin, 'build-fake.cjs'),
      `const fs = require('fs');\nfor (const [dir, mode] of [['dist-widget', 'browser'], ['dist', 'ssr']]) {\n  fs.mkdirSync(dir, { recursive: true });\n  fs.writeFileSync(dir + '/manifest.json', JSON.stringify({ routes: { '/': { mode, ir: mode === 'ssr' ? 'home.ir' : undefined } }, aliases: {} }));\n}\n`,
    );
    const env = { ...process.env };
    delete env.FORMA_CLI_NO_EXEC;
    const { data } = (await verifyCommand.run({ level: 'build' }, { cwd: root, cliVersion: CLI, env })) as { data: VerifyData };
    expect(data.diagnostics).toEqual([]);
    expect(data.dist_mode).toBe('ssr');
    expect(data.info.filter((l) => l.includes('calls build()'))).toEqual([LINE]);
    expect(data.stale).toBe(false);
  }, 60_000);

  it('an outputDir that was not read: the line names the call by its place', () => {
    const root = app(`${APP.replace("'dist'", 'process.env.OUT')}${WIDGET}`, embeds());
    const info = (infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data;
    expect(info.info).toContain('build.ts calls build() 2 times; forma reads the one at line 2');
  });

  it('control: one call, no line', () => {
    const info = (infoCommand.run({}, { cwd: app(APP, embeds('admin/dist/')), cliVersion: CLI }) as { data: InfoData }).data;
    expect(info.info?.filter((l) => l.includes('calls build()'))).toEqual([]);
  });
});

// A call that was not read whole: the widget's call was picked in its place,
// which gave verify full the very CLI-007 that BB-107 is about, and check "no
// findings" with no line that the app's call could not be read.
describe('BB-107: a call that was not read whole', () => {
  const SHARED = "import { pages } from './app.options.js';\n";
  const SPREAD = "await build({ ...pages, outputDir: 'dist', routes: { '/': { js: ['home'], css: [] } } });\n";
  const options = (change: string) => `const options = { ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], outputDir: 'dist' };\n${change}\nawait build(options);\n`;
  const link = (root: string) => {
    const project = findProject(root);
    return distLink(project, readBuildConfig(project)).state;
  };

  it('its outputDir is known, and the server embeds that folder: it is the one read', async () => {
    for (const calls of [WIDGET + SHARED + SPREAD, SHARED + SPREAD + WIDGET]) {
      const root = app(calls, embeds('admin/dist/'));
      expect(readBuildConfig(findProject(root))?.unread).toContain('build call');
      expect(link(root)).toBe('same');
      const { exit, data } = (await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { exit: number; data: CheckData };
      expect(exit).toBe(0);
      expect(data.diagnostics.map((d) => d.code)).toEqual(['CHECK-103']);
      expect(data.info).toContain(LINE);
      expect(data.info.join('\n')).not.toContain('declares no server-rendered entry');
    }
    expect(pages(app(WIDGET + options('Object.assign(options, { strict: true });'), embeds('admin/dist/')))).toEqual(['home']);
  });

  it('its folder is not known, and the server embeds no folder that another call writes: it is the one read', () => {
    for (const change of ['Object.assign(options, more);', 'more(options);', 'options[key] = 1;']) {
      const root = app(WIDGET + options(change), embeds('admin/dist/'));
      const config = readBuildConfig(findProject(root));
      expect(config?.unread, change).toEqual(['build call']);
      expect(config?.calls, change).toMatchObject({ count: 2, line: 5 });
      expect(link(root), change).toBe('same');
    }
    // Two folders of the frontend: which the call writes is not known, and nothing is said of it.
    const two = app(WIDGET + options('more(options);'), embeds('admin/dist/', 'admin/public/'));
    expect(readBuildConfig(findProject(two))?.unread).toEqual(['build call']);
    expect(link(two)).not.toBe('differs');
  });

  it('nothing says which is embedded: the first with server-rendered pages, and the other is named as not read', async () => {
    for (const calls of [APP + options('more(options);'), options('more(options);') + APP]) {
      const root = app(calls, embeds());
      const config = readBuildConfig(findProject(root));
      expect(config?.entryPoints.map((e) => e.page)).toEqual(['home']);
      expect(config?.unread).toEqual(['build call']);
      const { data } = (await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { data: CheckData };
      expect(data.diagnostics.map((d) => d.code)).toContain('CHECK-103');
    }
    expect(readBuildConfig(findProject(app(WIDGET + options('more(options);'), null)))?.unread).toEqual(['build call']);
  });

  it('control: the call the server embeds was read, so the other is no matter', () => {
    const config = readBuildConfig(findProject(app(options('more(options);') + APP, embeds('admin/dist/'))));
    expect(config?.unread).toEqual([]);
    expect(config?.entryPoints.map((e) => e.page)).toEqual(['home']);
  });
});
