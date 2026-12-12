// BB-015 (bug bash stage 1, T2.2): verify must prove that this run's build
// wrote admin/dist. A build script that exits 0 without writing the manifest
// leaves an older dist in place, and verify full then embeds and serves it.
// Plan §5: CLI-007 is "Stale or browser-mode dist for an SSR page".

import { statSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as verify from '../../src/commands/verify.js';
import { verifyCommand } from '../../src/commands/verify.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });

function app(script: string): string {
  const root = makeStack(tempDir());
  write(
    path.join(root, 'admin', 'package.json'),
    JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': script }, dependencies: { '@getforma/core': '=3.2.0' } }),
  );
  const manifest = path.join(root, 'admin', 'dist', 'manifest.json');
  write(manifest, MANIFEST);
  // An earlier build's output: an hour old.
  const old = new Date(Date.now() - 3600_000);
  utimesSync(manifest, old, old);
  return root;
}

async function verifyBuild(root: string): Promise<{ exit: number; data: VerifyData }> {
  const env = { ...process.env };
  delete env.FORMA_CLI_NO_EXEC;
  return (await verifyCommand.run({ level: 'build' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
}

describe('BB-015: verify proves this run wrote admin/dist', () => {
  it('a build script that exits 0 but writes no manifest is CLI-007 on a stale dist, never a pass', async () => {
    const r = await verifyBuild(app('node -e 0'));
    expect(r.data.diagnostics.map((d) => d.code)).toContain('CLI-007');
    expect(r.data.diagnostics.find((d) => d.code === 'CLI-007')).toMatchObject({ doc: { see: 'forma explain CLI-007' } });
    expect(r.data.ok).toBe(false);
    expect(r.data.done).toBe(false);
    expect(r.exit).toBe(2);
  });

  it('a build script that rewrites the manifest passes', async () => {
    const r = await verifyBuild(app(`node -e "require('fs').writeFileSync('dist/manifest.json', '${MANIFEST.replace(/"/g, '\\"')}')"`));
    expect(r.data.diagnostics.map((d) => d.code)).not.toContain('CLI-007');
    expect(r.data.steps.build).toBe('ok');
    expect(r.exit).toBe(0);
  });
});

// Round 2 (review of d4e2c98d): freshness is "the manifest changed since
// before the script ran" (mtime, size or content), not the wall clock alone.

/** A script file in admin/, so no shell quoting stands between the test and the build. */
function scripted(body: string, dist: 'old' | 'fresh' | 'none'): string {
  const root = makeStack(tempDir());
  write(
    path.join(root, 'admin', 'package.json'),
    JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }),
  );
  write(path.join(root, 'admin', 'build-fake.cjs'), `const fs = require('fs');\nconst MANIFEST = ${JSON.stringify(MANIFEST)};\n${body}\n`);
  const manifest = path.join(root, 'admin', 'dist', 'manifest.json');
  if (dist !== 'none') write(manifest, MANIFEST);
  if (dist === 'old') {
    const old = new Date(Date.now() - 3600_000);
    utimesSync(manifest, old, old);
  }
  return root;
}

const WRITE = "fs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', MANIFEST);";

describe('BB-015 round 2: freshness is a change since before the script ran', () => {
  it('a manifest this run wrote is not a false CLI-007 when its stamp is behind the clock (2 s mtimes, a remote clock)', async () => {
    // The file system keeps 2 s stamps and its clock runs behind: the stamp of
    // the file this run wrote is 10 s or more before the run started.
    const coarse = "const t = (Math.floor(Date.now() / 2000) * 2000 - 10_000) / 1000;\nfs.utimesSync('dist/manifest.json', t, t);";
    const r = await verifyBuild(scripted(`${WRITE}\n${coarse}`, 'old'));
    expect(r.data.diagnostics.map((d) => d.code)).not.toContain('CLI-007');
    expect(r.data.steps.build).toBe('ok');
    expect(r.exit).toBe(0);
  });

  it('no admin/dist before the run: a script that writes it passes', async () => {
    const r = await verifyBuild(scripted(WRITE, 'none'));
    expect(r.data.diagnostics.map((d) => d.code)).not.toContain('CLI-007');
    expect(r.data.steps.build).toBe('ok');
    expect(r.exit).toBe(0);
  });

  it('no admin/dist before or after: CLI-007 that does not speak of an earlier build', async () => {
    const r = await verifyBuild(scripted('', 'none'));
    const found = r.data.diagnostics.find((d) => d.code === 'CLI-007');
    expect(found?.message).toContain('did not write admin/dist/manifest.json in this run');
    expect(found?.message).not.toContain('earlier build');
    expect(found?.message).toContain('there is no admin/dist/manifest.json');
    expect(r.exit).toBe(2);
  });

  it('a dist something else wrote a moment before the run is still CLI-007 when the script writes nothing', async () => {
    const root = scripted('', 'fresh');
    // On a file system that keeps whole seconds a rewrite of the same bytes
    // cannot be told from no write, and the benefit of the doubt applies.
    if (statSync(path.join(root, 'admin', 'dist', 'manifest.json')).mtimeMs % 1000 === 0) return;
    const r = await verifyBuild(root);
    expect(r.data.diagnostics.map((d) => d.code)).toContain('CLI-007');
    expect(r.exit).toBe(2);
  });
});

describe('BB-015 round 2: writtenInRun over two stamps of the manifest', () => {
  // A 2 s tick of a coarse file system (FAT, exFAT), as epoch milliseconds.
  const TICK = 1_765_000_000_000;
  const stamp = (mtimeMs: number, hash = 'a', size = 55) => ({ mtimeMs, size, hash });
  const written = (before: ReturnType<typeof stamp> | null, after: ReturnType<typeof stamp> | null, started: number) =>
    verify.writtenInRun(before, after, started);

  it('2 s mtimes: a build that ran in under a second, stamped up to 2 s before the run started, was written', () => {
    // Started at TICK + 1.9 s; the write at TICK + 1.95 s is stamped TICK.
    expect(written(stamp(TICK - 3600_000), stamp(TICK), TICK + 1900)).toBe(true);
  });

  it('2 s mtimes: the same bytes rewritten inside the tick of the earlier build count as written', () => {
    expect(written(stamp(TICK), stamp(TICK), TICK + 1500)).toBe(true);
  });

  it('whole-second stamps do not excuse a dist older than the tick', () => {
    expect(written(stamp(TICK), stamp(TICK), TICK + 60_000)).toBe(false);
  });

  it('fine mtimes: an unchanged manifest is not written, however recent', () => {
    expect(written(stamp(TICK + 123.456), stamp(TICK + 123.456), TICK + 400)).toBe(false);
  });

  it('new content under the same stamp and size was written', () => {
    expect(written(stamp(TICK + 123.456, 'a'), stamp(TICK + 123.456, 'b'), TICK + 60_000)).toBe(true);
  });

  it('no manifest before the run and one after it was written, whatever its stamp says', () => {
    expect(written(null, stamp(TICK - 10_000), TICK)).toBe(true);
  });

  it('no manifest after the run was not written', () => {
    expect(written(stamp(TICK), null, TICK)).toBe(false);
    expect(written(null, null, TICK)).toBe(false);
  });

  it('fileStamp: null for a missing file, and mtime, size and a content hash for one that exists', () => {
    const dir = tempDir();
    expect(verify.fileStamp(path.join(dir, 'nope.json'))).toBeNull();
    write(path.join(dir, 'm.json'), MANIFEST);
    const s = verify.fileStamp(path.join(dir, 'm.json'));
    expect(s?.size).toBe(MANIFEST.length);
    expect(s?.hash).toMatch(/^[0-9a-f]{64}$/);
    write(path.join(dir, 'n.json'), MANIFEST.replace('ssr', 'csr'));
    expect(verify.fileStamp(path.join(dir, 'n.json'))?.hash).not.toBe(s?.hash);
  });
});

