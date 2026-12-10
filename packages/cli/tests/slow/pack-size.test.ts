// Slow suite: the packed @getforma/cli tarball (`npm pack --dry-run --json`,
// after `npm run build`) ships the docs bundle and stays within its budget.
//
// Recorded for step 3.1 (FORMA-376), on 2026-12-10 with npm 11 and Node 24:
//   before the docs bundle  52,307 bytes packed, 204,975 unpacked, 123 entries
//   with the docs bundle   265,372 bytes packed, 862,900 unpacked, 151 entries
// The budget leaves room for the recipes (step 3.4) and later bundles.

import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_DIR } from '../../scripts/bundle-knowledge.mjs';

/**
 * The most bytes the packed tarball may take.
 *
 * Raised from 400,000 to 600,000 in the wave 5-7 integration (D58.1): verify
 * (#242) plus the MCP door with its bundled SDK (D38) packed 400,750 bytes,
 * and wave 7's recipes and skill add more. FORMA-398 revisits this (for
 * example by minifying the bundled SDK chunk) before 3.3.0.
 */
const PACKED_BUDGET = 600_000;

function npmPack(): { size: number; unpackedSize: number; entryCount: number; files: Array<{ path: string }> } {
  const cli = process.env.npm_execpath;
  const args = ['pack', '--dry-run', '--json', '--ignore-scripts'];
  const r =
    cli && /\.[cm]?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, ...args], { cwd: PACKAGE_DIR, encoding: 'utf8', timeout: 120_000 })
      : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: PACKAGE_DIR, encoding: 'utf8', timeout: 120_000, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`npm pack failed: ${r.stderr}`);
  return JSON.parse(r.stdout)[0];
}

describe('the packed tarball', () => {
  it(`ships every docs bundle file and stays within ${PACKED_BUDGET} bytes`, () => {
    const pack = npmPack();
    const shipped = new Set(pack.files.map((f) => f.path));
    const docs = readdirSync(path.join(PACKAGE_DIR, 'knowledge', '3.2.0', 'docs'));
    expect(docs.length).toBe(28);
    for (const name of docs) expect(shipped.has(`knowledge/3.2.0/docs/${name}`), name).toBe(true);
    expect(shipped.has('dist/cli.js')).toBe(true);
    console.log(`npm pack --dry-run: ${pack.size} bytes packed, ${pack.unpackedSize} unpacked, ${pack.entryCount} entries`);
    expect(pack.size).toBeLessThanOrEqual(PACKED_BUDGET);
  });
});
