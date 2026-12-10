// BB-029 (review of #258): `forma info` was silent when it did not read
// admin/dist/manifest.json: a FIFO or a directory there, or a file it may not
// open, gave info: [] and pages with no built mode, with no line saying why.
// A2: a read-only command answers honestly, so every reason the bounded read
// can give for a file that exists names the file and the reason.

import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, ftruncateSync, mkdirSync, openSync } from 'node:fs';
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
