// BB-029 (review of #258): `forma info` was silent when it did not read
// admin/dist/manifest.json: a FIFO or a directory there, or a file it may not
// open, gave info: [] and pages with no built mode, with no line saying why.
// A2: a read-only command answers honestly, so every reason the bounded read
// can give for a file that exists names the file and the reason.

import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, ftruncateSync, mkdirSync, openSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand, MANIFEST_CAP, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { MINIMAL_MAIN_RS } from '../rust-fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = POSIX && process.getuid?.() === 0;

const BUILD = `import { build } from '@getforma/build';
await build({
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: ['app'] } },
  outputDir: 'dist',
  ssr: true,
  ssrEntryPoints: { home: 'src/home/app.tsx' },
});
`;

function app(): { root: string; manifest: string } {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), BUILD);
  write(path.join(root, 'src', 'main.rs'), MINIMAL_MAIN_RS);
  mkdirSync(path.join(root, 'admin', 'dist'), { recursive: true });
  return { root, manifest: path.join(root, 'admin', 'dist', 'manifest.json') };
}

function info(root: string): InfoData {
  return (infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData }).data;
}

const LINE = (why: string) => `admin/dist/manifest.json was not read: ${why}; built modes were not read`;

describe('BB-029: info says why it did not read admin/dist/manifest.json', () => {
  it.skipIf(!POSIX)('a FIFO there', () => {
    const { root, manifest } = app();
    expect(spawnSync('mkfifo', [manifest]).status).toBe(0);
    expect(info(root).info).toEqual([LINE('it is not a regular file')]);
  });

  it('a directory there', () => {
    const { root, manifest } = app();
    mkdirSync(manifest);
    const lines = info(root).info ?? [];
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^admin\/dist\/manifest\.json was not read: it (is not a regular file|could not be read); built modes were not read$/);
  });

  it.skipIf(!POSIX || ROOT_USER)('a file it may not open', () => {
    const { root, manifest } = app();
    write(manifest, '{"routes":{}}');
    chmodSync(manifest, 0o000);
    try {
      expect(info(root).info).toEqual([LINE('it could not be read')]);
    } finally {
      chmodSync(manifest, 0o644);
    }
  });

  it('a file over the cap (sparse, never read)', () => {
    const { root, manifest } = app();
    const fd = openSync(manifest, 'w');
    ftruncateSync(fd, MANIFEST_CAP + 1);
    closeSync(fd);
    expect(info(root).info).toEqual([LINE('it is larger than the CLI reads')]);
  });

  it('no manifest at all stays silent: the app was not built yet', () => {
    const { root } = app();
    expect(info(root).info ?? []).toEqual([]);
  });
});

// Round 2 review (same family): a link at admin/dist/manifest.json that leads
// nowhere, or back to itself, was reported as "is outside the app root". The
// containment check refuses a path it cannot resolve, and info gave every
// refusal that one sentence. The reason is now the true one; only a link
// that does resolve to a place outside the root is called outside.
describe.skipIf(!POSIX)('BB-029: a link at admin/dist/manifest.json that does not resolve is named as that', () => {
  const OUTSIDE = 'admin/dist/manifest.json is outside the app root; built modes were not read';

  it('a dangling link', () => {
    const { root, manifest } = app();
    symlinkSync(path.join(root, 'admin', 'dist', 'gone.json'), manifest);
    expect(info(root).info).toEqual([LINE('its path goes through a dangling link')]);
  });

  it('a link to itself', () => {
    const { root, manifest } = app();
    symlinkSync('manifest.json', manifest);
    expect(info(root).info).toEqual([LINE('its path goes through a link loop, or too many links in a row')]);
  });

  it('two links that point at each other', () => {
    const { root, manifest } = app();
    symlinkSync('other.json', manifest);
    symlinkSync('manifest.json', path.join(root, 'admin', 'dist', 'other.json'));
    expect(info(root).info).toEqual([LINE('its path goes through a link loop, or too many links in a row')]);
  });

  it('admin/dist itself a dangling link', () => {
    const { root } = app();
    rmSync(path.join(root, 'admin', 'dist'), { recursive: true });
    symlinkSync(path.join(root, 'admin', 'gone'), path.join(root, 'admin', 'dist'));
    expect(info(root).info).toEqual([LINE('its path goes through a dangling link')]);
  });

  it('control: a link that resolves outside the root is still "outside the app root"', () => {
    const { root, manifest } = app();
    const elsewhere = path.join(tempDir(), 'manifest.json');
    write(elsewhere, '{"routes":{}}');
    symlinkSync(elsewhere, manifest);
    expect(info(root).info).toEqual([OUTSIDE]);
  });

  it('control: a link that resolves inside the root is read, with no line', () => {
    const { root, manifest } = app();
    write(path.join(root, 'admin', 'real.json'), '{"routes":{}}');
    symlinkSync(path.join(root, 'admin', 'real.json'), manifest);
    expect(info(root).info ?? []).toEqual([]);
  });
});
