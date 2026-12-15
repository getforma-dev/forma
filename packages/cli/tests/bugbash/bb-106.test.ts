// BB-106 (bug bash stage 1 round 4, C.4): a conditional spread in build.ts was
// read as its first branch, "the server-rendered build", whichever branch that
// was. `...(browser ? {} : { ssr: true })` read as a browser app, and check
// said "declares no server-rendered entry" of an app whose build refuses a
// page. The branch that makes pages server-rendered is the one read; where
// both or neither do, what differs is named as not read.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { verifyCommand } from '../../src/commands/verify.js';
import { parseBuildConfig, ssrEntries } from '../../src/core/entries.js';
import type { CheckData, VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const HEAD = "import { build } from '@getforma/build';\nconst on = process.argv.includes('--x');\n";
const ENTRIES = "entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }]";
const source = (options: string, before = '') => `${HEAD}${before}await build({ ${ENTRIES}, ${options} });\n`;
const read = (options: string, before = '') => parseBuildConfig(source(options, before), '/app/admin/build.ts');
const SSR_ENTRIES = "{ ssrEntryPoints: { home: 'src/home/server.tsx' } }";

describe('BB-106: the branch that makes pages server-rendered is read', () => {
  const SSR: Array<[string, string]> = [
    ['the second branch', '...(on ? {} : { ssr: true })'],
    ['the first branch', '...(on ? { ssr: true } : {})'],
    ['the second, beside ssr: false', '...(on ? { ssr: false } : { ssr: true })'],
    ['the second, beside null', '...(on ? null : { ssr: true })'],
    ['the second, beside undefined', '...(on ? undefined : { ssr: true })'],
    ['a branch of a branch', "...(on ? {} : process.env.B ? { strict: true } : { ssr: true })"],
    ['the right side of &&', '...(!on && { ssr: true })'],
    ['a value', 'ssr: on ? false : true'],
    ['an empty branch that leaves ssr on, beside one that turns it off', 'ssr: true, ...(on ? { ssr: false, entryPoints: [] } : {})'],
    ['the same after &&', 'ssr: true, ...(on && { ssr: false, entryPoints: [] })'],
  ];
  for (const [name, option] of SSR) {
    it(`${name}: ${option}`, () => {
      const config = read(option);
      expect(config.unread).toEqual([]);
      expect(ssrEntries(config).map((e) => e.page)).toEqual(['home']);
    });
  }

  it('ssrEntryPoints in either branch, spread, as a value, and as a const', () => {
    for (const config of [
      read(`ssr: !on, ...(on ? {} : ${SSR_ENTRIES})`),
      read("ssr: !on, ssrEntryPoints: on ? {} : { home: 'src/home/server.tsx' }"),
      read("ssr: !on, ssrEntryPoints: on ? undefined : { home: 'src/home/server.tsx' }"),
      read('ssr: !on, ssrEntryPoints', "const ssrEntryPoints = on ? {} : { home: 'src/home/server.tsx' };\n"),
      read('...options', `const options = on ? {} : { ssr: true, ...${SSR_ENTRIES} };\n`),
    ]) {
      expect(config.unread).toEqual([]);
      expect(config.ssrEntryPoints).toEqual({ home: 'src/home/server.tsx' });
    }
  });

  it('check reads the page: the compiler layer runs', async () => {
    const root = makeCheckApp(tempDir(), {}, source('...(on ? {} : { ssr: true })'));
    const { data } = (await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() })) as { data: CheckData };
    expect(data.layers.compiler).toBe('ran');
    expect(data.info.join('\n')).not.toContain('declares no server-rendered entry');
  });
});

describe('BB-106: where both or neither do, what differs is named as not read', () => {
  it('neither: outputDir in one branch, in both, or after &&', () => {
    for (const option of ["...(on ? { outputDir: 'a' } : {})", "...(on ? { outputDir: 'a' } : { outputDir: 'b' })", "...(on && { outputDir: 'a' })", "outputDir: on ? 'a' : 'b'"]) {
      const config = read(`outputDir: 'dist', ${option}`);
      expect(config.unread, option).toEqual(['outputDir']);
      expect(config.outputDir, option).toBeUndefined();
    }
  });

  it('both: what is the same is read, and what differs is not', () => {
    const config = read("...(on ? { ssr: true, outputDir: 'dist', routes: { '/': { js: ['home'] } } } : { ssr: true, outputDir: 'dist', routes: {} })");
    expect(config.unread).toEqual(['routes']);
    expect(config.outputDir).toBe('dist');
    expect(config.ssrMode).toBe('on');
  });

  it('a page list that differs, and diagnosticsJson', () => {
    expect(read('ssr: true, ...(on ? { entryPoints: [] } : {})').unread).toEqual(['entryPoints']);
    expect(read("ssr: true, ...(on ? { diagnosticsJson: 'd.json' } : {})").unread).toEqual(['diagnosticsJson']);
  });

  it('a branch the reader cannot read: the build call, as an unknown spread', () => {
    expect(parseBuildConfig(`${HEAD}await build({ ssr: true, ${ENTRIES}, ...(on ? { ssr: true } : shared) });\n`, '/app/admin/build.ts').unread).toEqual(['build call']);
  });

  it('control: an option the CLI does not read (strict, watch) is no reason to name anything', () => {
    expect(read('ssr: true, ...(on ? { strict: true } : {}), ...(on && { watch: true })').unread).toEqual([]);
  });
});

describe('BB-106: the diagnostics report of a branch is what the build writes, not an input', () => {
  it('verify is not stale when the build writes it', async () => {
    for (const option of ["...(on ? { diagnosticsJson: 'report.json' } : {})", "diagnosticsJson: on ? 'other.json' : 'report.json'"]) {
      const root = makeCheckApp(tempDir(), {}, source(`ssr: true, ${option}`));
      const admin = path.join(root, 'admin');
      write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
      write(path.join(admin, 'build-fake.cjs'), "const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', JSON.stringify({ routes: {}, aliases: {} }));\nfs.writeFileSync('report.json', '{}');\n");
      const env = { ...process.env };
      delete env.FORMA_CLI_NO_EXEC;
      const { data } = (await verifyCommand.run({ level: 'build' }, { cwd: root, cliVersion: ownVersion(), env })) as { data: VerifyData };
      expect(data.stale, option).toBe(false);
    }
  }, 60_000);
});
