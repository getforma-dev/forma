// scripts/bundle-knowledge.mjs (plan step 1.6, D41): the committed
// knowledge/3.2.0 is the tag's, copied whole, and --check catches any change.
// Needs tag v3.2.0 in the clone. Without it a local run skips this file and
// prints the fetch line; under CI=true it never skips, it fails with that line.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONFORMANCE, PACKAGE_DIR, REPO_ROOT, checkBundle, listFiles } from '../scripts/bundle-knowledge.mjs';
import { tempDir } from './fixtures.js';

const TAG = 'v3.2.0';
const BUNDLE = path.join(PACKAGE_DIR, 'knowledge', '3.2.0');
const SCRIPT = path.join(PACKAGE_DIR, 'scripts', 'bundle-knowledge.mjs');
const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' });
const manifest = JSON.parse(readFileSync(path.join(BUNDLE, 'manifest.json'), 'utf8'));
const FETCH_LINE = `git fetch --no-tags --depth=1 origin +refs/tags/${TAG}:refs/tags/${TAG}`;
const tagPresent =
  spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${TAG}^{commit}`], { cwd: REPO_ROOT, encoding: 'utf8' }).status === 0;
const inCi = process.env.CI === 'true';
const skip = !tagPresent && !inCi;
if (skip) console.warn(`tests/knowledge-bundle.test.ts skipped: tag ${TAG} is not in this clone. Fetch it with:\n  ${FETCH_LINE}`);

describe('knowledge bundle tag', () => {
  it.runIf(inCi)(`has tag ${TAG} under CI`, () => {
    expect(tagPresent, `tag ${TAG} is missing; fetch it with: ${FETCH_LINE}`).toBe(true);
  });
});

describe.skipIf(skip)('knowledge bundle 3.2.0', () => {
  it('names tag v3.2.0 and its full commit SHA', () => {
    expect(manifest.forma_version).toBe('3.2.0');
    expect(manifest.source_ref).toBe(TAG);
    expect(manifest.source_sha).toBe(git('rev-parse', `refs/tags/${TAG}^{commit}`).trim());
    expect(manifest.source_sha).toBe('fc76ea8531f0e3a85d0224087384e41f52040e3c');
    const diagnostics = JSON.parse(readFileSync(path.join(BUNDLE, 'diagnostics.json'), 'utf8'));
    expect([diagnostics.forma_version, diagnostics.source_ref, diagnostics.source_sha]).toEqual(['3.2.0', TAG, manifest.source_sha]);
  });

  it('lists every other file with its SHA-256', () => {
    const files = listFiles(BUNDLE).filter((rel: string) => rel !== 'manifest.json');
    expect(manifest.files.map((f: { path: string }) => f.path)).toEqual(files);
    for (const f of manifest.files) {
      const bytes = readFileSync(path.join(BUNDLE, ...f.path.split('/')));
      expect(createHash('sha256').update(bytes).digest('hex'), f.path).toBe(f.sha256);
    }
  });

  it('holds every conformance pair directory of the tag, whole', () => {
    const atTag = git('ls-tree', '-r', '--name-only', '--full-tree', TAG, '--', CONFORMANCE)
      .split('\n')
      .filter(Boolean)
      .map((file) => file.slice(CONFORMANCE.length + 1))
      .sort();
    const bundled = listFiles(path.join(BUNDLE, 'pairs'));
    expect(bundled).toEqual(atTag);
    const codes = new Set(bundled.map((rel: string) => rel.split('/')[0]));
    expect(codes.size).toBe(52);
    for (const code of codes) {
      expect(bundled.some((rel: string) => rel.startsWith(`${code}/fail/`)), code).toBe(true);
      expect(bundled.some((rel: string) => rel.startsWith(`${code}/pass/`)), code).toBe(true);
    }
  });

  it('--check passes on the committed bundle and fails on a modified file', () => {
    const clean = spawnSync(process.execPath, [SCRIPT, '--tag', TAG, '--check'], { encoding: 'utf8' });
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stdout).toContain('matches');

    const copy = path.join(tempDir(), '3.2.0');
    cpSync(BUNDLE, copy, { recursive: true });
    appendFileSync(path.join(copy, 'pairs', 'BUILD-601', 'fail', 'app.tsx'), ' ');
    const dirty = spawnSync(process.execPath, [SCRIPT, '--tag', TAG, '--check', '--dir', copy], { encoding: 'utf8' });
    expect(dirty.status).toBe(1);
    expect(dirty.stderr).toContain('pairs/BUILD-601/fail/app.tsx: differs from the regeneration');
  });

  it('--check reports missing and extra files', () => {
    const copy = path.join(tempDir(), '3.2.0');
    cpSync(BUNDLE, copy, { recursive: true });
    rmSync(path.join(copy, 'pairs', 'BUILD-701', 'pass', 'app.tsx'));
    writeFileSync(path.join(copy, 'pairs', 'BUILD-701', 'pass', 'extra.ts'), 'export {};\n');
    const result = checkBundle({ tag: TAG, dir: copy });
    expect(result.problems).toEqual(['pairs/BUILD-701/pass/app.tsx: missing', 'pairs/BUILD-701/pass/extra.ts: not produced by the regeneration']);
  });

  it('refuses a tag that is not vX.Y.Z with exit 2', () => {
    const bad = spawnSync(process.execPath, [SCRIPT, '--tag', 'main', '--check'], { encoding: 'utf8' });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('--tag must look like v3.2.0');
  });
});
